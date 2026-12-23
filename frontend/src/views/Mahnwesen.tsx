/** Mahnwesen — Kandidaten mit Brief-Vorschau, Bestätigung, Stufen-Zeitleiste, Warteschlange. */
import { useEffect, useState } from "react";
import { BellRing, Check, FileText, Printer } from "lucide-react";
import { api } from "../api";
import { datum, money, ueberfaelligText } from "../format";
import {
  BestaetigungsDialog,
  Button,
  Skeleton,
  StatusPill,
  cx,
  useToast,
  Leerzustand,
} from "../ui";
import { Rechnungsliste } from "./Rechnungsliste";
import type { AnsichtProps } from "./types";

interface Kandidat {
  rechnungId: number;
  nummer: string | null;
  kunde: string;
  brutto: number;
  faellig: string;
  tageUeberfaellig: number;
  stufe: number;
  textVorschlag: string;
}

interface Mahnung {
  id: number;
  rechnung_id: number;
  nummer: string | null;
  kunde_name: string;
  stufe: number;
  status: string;
  frist_ab: string;
  datum: string;
  gedruckt_am?: string | null;
  versuche?: number;
}

interface Auftrag {
  id: number;
  mahnung_id: number;
  ziel: string;
  status: string;
  versuche: number;
  gedruckt_am: string | null;
  stufe: number;
  nummer: string | null;
}

export default function Mahnwesen({ query, admin }: AnsichtProps) {
  const toast = useToast();
  const [kandidaten, setKandidaten] = useState<Kandidat[]>([]);
  const [mahnungen, setMahnungen] = useState<Mahnung[]>([]);
  const [auftraege, setAuftraege] = useState<Auftrag[]>([]);
  const [laden, setLaden] = useState(true);
  const [bestaetigung, setBestaetigung] = useState<{ kind: "vorschlag" | "mahnung"; id: number; label: string } | null>(null);
  const [lade, setLade] = useState(false);
  const [mahnungAktion, setMahnungAktion] = useState<{ rechnungId: number; label: string } | null>(null);

  const neuLaden = () => {
    setLaden(true);
    Promise.all([
      api<{ kandidaten: Kandidat[] }>("/api/mahnwesen/vorschlaege"),
      api<{ mahnungen: Mahnung[] }>("/api/mahnwesen"),
      api<{ auftraege: Auftrag[] }>("/api/mahnwesen/druckauftraege"),
    ])
      .then(([k, m, a]) => {
        setKandidaten(k.kandidaten ?? []);
        setMahnungen(m.mahnungen ?? []);
        setAuftraege(a.auftraege ?? []);
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Mahnwesen konnte nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, []);

  /**
   * Die Knopf-Kette hinter jeder überfälligen Rechnung:
   * 1) Mahnvorschlag anlegen (liegt einer offen vor, wird er verwendet),
   * 2) bestätigen (der Mensch hat über den Dialog bestätigt),
   * 3) Druckauftrag anlegen + Warteschlange abarbeiten (drucken),
   * 4) E-Mail: hat der Kunde eine Adresse, wird ein Entwurf angelegt und
   *    per SMTP versendet — sonst ehrlich melden, dass nur gedruckt wurde.
   */
  const mahnungKette = async (rechnungId: number) => {
    let mahnungId = 0;
    let stufe = 0;
    try {
      const v = await api<{ mahnungId: number; stufe: number }>(
        `/api/mahnwesen/vorschlaege/${rechnungId}`,
        "POST",
        {},
      );
      mahnungId = v.mahnungId;
      stufe = v.stufe;
    } catch {
      // 409: schon ein Vorschlag liegt vor — dann den offenen verwenden
      const m = await api<{
        mahnungen: Array<{ id: number; rechnung_id: number; status: string; stufe: number }>;
      }>("/api/mahnwesen");
      const offen = m.mahnungen.find((x) => x.rechnung_id === rechnungId && x.status === "VORGESCHLAGEN");
      if (!offen) {
        throw new Error("Rechnung ist nicht mahnällig (1-Monats-Regel) oder die Mahnung ist schon weiter.");
      }
      mahnungId = offen.id;
      stufe = offen.stufe;
    }

    await api(`/api/mahnwesen/${mahnungId}/bestaetigen`, "POST");
    await api(`/api/mahnwesen/${mahnungId}/druckauftrag`, "POST");
    const d = await api<{ verarbeitet: number; fehler: number }>("/api/druck/arbeiten", "POST");
    const druckHinweis = d.fehler > 0 ? ` · Druck: ${d.fehler} Fehler` : "";

    let mailHinweis = "";
    try {
      const detail = await api<Record<string, Record<string, unknown>>>(`/api/rechnungen/${rechnungId}`);
      const email = String((detail.kunde as Record<string, unknown> | undefined)?.email ?? "").trim();
      if (!email) {
        mailHinweis = " · Kunde ohne E-Mail-Adresse — nur gedruckt.";
      } else {
        const mahnungen = await api<{
          mahnungen: Array<{ id: number; text: string; stufe: number; nummer: string | null }>;
        }>("/api/mahnwesen");
        const m = mahnungen.mahnungen.find((x) => x.id === mahnungId);
        const betreff = `Mahnung Stufe ${m?.stufe ?? stufe}${m?.nummer ? ` — Rechnung ${m.nummer}` : ""}`;
        const s = await api<{ id: number }>("/api/email/sendungen", "POST", {
          an: email,
          betreff,
          body: m?.text ?? "",
        });
        await api(`/api/email/sendungen/${s.id}/senden`, "POST");
        mailHinweis = " · E-Mail verschickt.";
      }
    } catch (e) {
      mailHinweis = ` · E-Mail nicht verschickt (${e instanceof Error ? e.message : "Fehler"}) — Entwurf liegt bereit.`;
    }

    toast(`Mahnung Stufe ${stufe} bestätigt, gedruckt${druckHinweis}${mailHinweis}.`);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Die Rechnungsliste lebt jetzt hier im Mahnwesen — jede überfällige
          Rechnung bekommt einen "Mahnung"-Knopf (bestätigen, drucken, senden) */}
      <Rechnungsliste
        initialFokus={query.get("fokus") ? Number(query.get("fokus")) : null}
        initialFilter={query.get("status") ?? ""}
        onMahnung={
          admin
            ? (r) =>
                setMahnungAktion({
                  rechnungId: r.id,
                  label: `${r.nummer ?? `Rechnung #${r.id}`} — ${r.kunde_vorname} ${r.kunde_nachname}`,
                })
            : undefined
        }
      />

      {/* Kandidaten */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="px-4 pt-4 text-[15px] font-semibold tracking-tight">
          Mahnkandidaten ({kandidaten.length})
        </h2>
        <div className="p-4 pt-3">
          {laden ? (
            <Skeleton anzahl={1} hoehe="h-16" />
          ) : kandidaten.length === 0 ? (
            <Leerzustand icon={BellRing} titel="Keine Mahnkandidaten" text="Die 1-Monats-Regel läuft im Hintergrund — Kandidaten erscheinen hier automatisch." />
          ) : (
            <ul className="flex flex-col gap-3">
              {kandidaten.map((k) => (
                <li key={k.rechnungId} className="rounded-xl border border-line bg-surface-soft p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[13.5px]">{k.nummer ?? "—"}</span>
                    <span className="text-[12.5px] text-muted">{k.kunde}</span>
                    <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11.5px] font-medium text-danger">
                      {ueberfaelligText(k.tageUeberfaellig)} · fällig {datum(k.faellig)}
                    </span>
                    <span className="flex-1" />
                    <span className="font-semibold tabular-nums">{money(k.brutto)}</span>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[12.5px] font-medium text-accent">
                      Mahnschreiben (Stufe {k.stufe}) ansehen
                    </summary>
                    <pre className="mt-2 whitespace-pre-wrap rounded-xl border border-line bg-surface p-3 text-[12.5px] text-ink-soft">
                      {k.textVorschlag}
                    </pre>
                  </details>
                  {admin && (
                    <div className="mt-2 flex justify-end">
                      <Button
                        klein
                        icon={FileText}
                        onClick={() => setBestaetigung({ kind: "vorschlag", id: k.rechnungId, label: `Mahnstufe ${k.stufe} für ${k.nummer ?? "Rechnung"} (${k.kunde})` })}
                      >
                        Mahnung vorschlagen
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Mahnungen */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="px-4 pt-4 text-[15px] font-semibold tracking-tight">Mahnungen ({mahnungen.length})</h2>
        <div className="p-4 pt-3">
          {laden ? (
            <Skeleton anzahl={1} hoehe="h-16" />
          ) : mahnungen.length === 0 ? (
            <p className="text-[13px] text-muted">Noch keine Mahnungen.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {mahnungen.map((m) => (
                <li key={m.id} className="rounded-xl border border-line bg-surface-soft p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[13.5px]">{m.nummer ?? "—"}</span>
                    <StatusPill status={m.status} />
                    <StufenZeile stufe={m.stufe} />
                    <span className="text-[12.5px] text-muted">{m.kunde_name} · Frist {datum(m.frist_ab)}</span>
                    <span className="flex-1" />
                    <a href={`/api/druck/mahnung/${m.id}/pdf`} className="rounded-xl border border-line bg-surface px-3 py-1.5 text-[12.5px] font-medium">
                      PDF
                    </a>
                    {admin && m.status === "VORGESCHLAGEN" && (
                      <Button
                        klein
                        icon={Check}
                        onClick={() => setBestaetigung({ kind: "mahnung", id: m.id, label: `Mahnung ${m.nummer ?? ""} Stufe ${m.stufe} (${m.kunde_name})` })}
                      >
                        Bestätigen
                      </Button>
                    )}
                    {admin && m.status !== "ERLEDIGT" && (
                      <Button
                        klein
                        variante="bernstein"
                        icon={Printer}
                        onClick={async () => {
                          try {
                            await api(`/api/mahnwesen/${m.id}/druckauftrag`, "POST");
                            toast("In Druckwarteschlange gelegt.");
                            neuLaden();
                          } catch (e) {
                            toast(e instanceof Error ? e.message : "Fehler", true);
                          }
                        }}
                      >
                        Druckauftrag
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Warteschlange */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="flex items-center justify-between px-4 pt-4 text-[15px] font-semibold tracking-tight">
          Druckwarteschlange
          {admin && auftraege.length > 0 && (
            <Button
              klein
              variante="sekundaer"
              icon={Printer}
              onClick={async () => {
                try {
                  const r = await api<{ verarbeitet: number; fehler: number }>("/api/druck/arbeiten", "POST");
                  toast(`Warteschlange: ${r.verarbeitet} gedruckt, ${r.fehler} Fehler.`);
                  neuLaden();
                } catch (e) {
                  toast(e instanceof Error ? e.message : "Fehler", true);
                }
              }}
            >
              Abarbeiten
            </Button>
          )}
        </h2>
        <div className="p-4 pt-3">
          {auftraege.length === 0 ? (
            <p className="text-[13px] text-muted">Warteschlange leer.</p>
          ) : (
            <ul className="divide-y divide-line">
              {auftraege.map((a) => (
                <li key={a.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                  <Printer size={14} className="text-muted" />
                  <span className="flex-1">
                    {a.nummer ?? "—"} · Ziel: {a.ziel} · Mahnung {a.mahnung_id} (Stufe {a.stufe})
                  </span>
                  <StatusPill status={a.status} />
                  <span className="text-[12px] text-muted">
                    {a.gedruckt_am ? `gedruckt ${datum(a.gedruckt_am)}` : `Versuche ${a.versuche}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <BestaetigungsDialog
        offen={bestaetigung !== null}
        titel={bestaetigung?.kind === "mahnung" ? "Mahnung bestätigen?" : "Mahnvorschlag anlegen?"}
        text={
          bestaetigung
            ? `Wirklich ausführen für: ${bestaetigung.label}? Die Mahnung wird${bestaetigung.kind === "mahnung" ? " bestätigt und kann gedruckt werden." : " als Vorschlag angelegt."}`
            : ""
        }
        bestaetigenLabel={bestaetigung?.kind === "mahnung" ? "Bestätigen" : "Anlegen"}
        lade={lade}
        onAbbrechen={() => setBestaetigung(null)}
        onBestaetige={async () => {
          if (!bestaetigung) return;
          setLade(true);
          try {
            if (bestaetigung.kind === "vorschlag") {
              await api(`/api/mahnwesen/vorschlaege/${bestaetigung.id}`, "POST", {});
              toast("Mahnvorschlag angelegt.");
            } else {
              await api(`/api/mahnwesen/${bestaetigung.id}/bestaetigen`, "POST");
              toast("Mahnung bestätigt.");
            }
            setBestaetigung(null);
            neuLaden();
          } catch (e) {
            toast(e instanceof Error ? e.message : "Fehler", true);
          } finally {
            setLade(false);
          }
        }}
      />

      {/* Knopf-Kette: Mahnung für eine überfällige Rechnung drucken und senden */}
      <BestaetigungsDialog
        offen={mahnungAktion !== null}
        titel="Mahnung drucken und senden?"
        text={
          mahnungAktion
            ? `Mahnung für ${mahnungAktion.label}: wird bestätigt, in die Druckwarteschlange gelegt und abgearbeitet. Hat der Kunde eine E-Mail-Adresse, wird die Mahnung zusätzlich per E-Mail verschickt.`
            : ""
        }
        bestaetigenLabel="Drucken & senden"
        lade={lade}
        onAbbrechen={() => setMahnungAktion(null)}
        onBestaetige={async () => {
          if (!mahnungAktion) return;
          setLade(true);
          try {
            await mahnungKette(mahnungAktion.rechnungId);
            setMahnungAktion(null);
            neuLaden();
          } catch (e) {
            toast(e instanceof Error ? e.message : "Mahnung fehlgeschlagen.", true);
          } finally {
            setLade(false);
          }
        }}
      />
    </div>
  );
}

function StufenZeile({ stufe }: { stufe: number }) {
  return (
    <span className="flex items-center gap-1" aria-label={`Mahnstufe ${stufe} von 3`}>
      {[1, 2, 3].map((s) => (
        <span
          key={s}
          className={cx("h-1.5 w-6 rounded-full", s <= stufe ? "bg-amber" : "bg-line")}
        />
      ))}
      <span className="ml-1 text-[11px] text-muted">Stufe {stufe}</span>
    </span>
  );
}