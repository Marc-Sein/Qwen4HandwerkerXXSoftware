/** Mahnwesen — Rechnungsliste mit Mahn-Knopf, "Mahnung erhalten"-Übersicht, Mahnungen-Register. */
import { useEffect, useMemo, useState } from "react";
import { BellRing, Check, Printer } from "lucide-react";
import { api } from "../api";
import { datum, money } from "../format";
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

interface Mahnung {
  id: number;
  rechnung_id: number;
  nummer: string | null;
  kunde_name: string;
  stufe: number;
  status: string;
  frist_ab: string;
  datum: string;
  brutto?: number;
}

export default function Mahnwesen({ query, admin }: AnsichtProps) {
  const toast = useToast();
  const [mahnungen, setMahnungen] = useState<Mahnung[]>([]);
  const [laden, setLaden] = useState(true);
  const [bestaetigung, setBestaetigung] = useState<{ id: number; label: string } | null>(null);
  const [lade, setLade] = useState(false);
  const [mahnungAktion, setMahnungAktion] = useState<{ rechnungId: number; label: string } | null>(null);

  const neuLaden = () => {
    setLaden(true);
    api<{ mahnungen: Mahnung[] }>("/api/mahnwesen")
      .then((m) => setMahnungen(m.mahnungen ?? []))
      .catch((e) => toast(e instanceof Error ? e.message : "Mahnwesen konnte nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, []);

  /**
   * "Mahnung erhalten": die Liste der Rechnungen/Kunden, die bereits eine
   * Mahnung bekommen haben (bestätigt oder erledigt) — pro Rechnung die
   * neueste Mahnung plus Anzahl bisheriger Mahnungen.
   */
  const mahnungErhalten = useMemo(() => {
    const verschickt = mahnungen.filter((m) => m.status === "BESTAETIGT" || m.status === "ERLEDIGT");
    const zaehlt = new Map<number, number>();
    const neueste = new Map<number, Mahnung>();
    for (const m of verschickt) {
      zaehlt.set(m.rechnung_id, (zaehlt.get(m.rechnung_id) ?? 0) + 1);
      const alt = neueste.get(m.rechnung_id);
      if (!alt || m.datum > alt.datum || (m.datum === alt.datum && m.id > alt.id)) {
        neueste.set(m.rechnung_id, m);
      }
    }
    return [...neueste.values()]
      .sort((a, b) => b.datum.localeCompare(a.datum) || b.id - a.id)
      .map((m) => ({ mahnung: m, anzahl: zaehlt.get(m.rechnung_id) ?? 1 }));
  }, [mahnungen]);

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

      {/* "Mahnung erhalten" — welche Rechnungen/Kunden haben schon eine Mahnung bekommen */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="px-4 pt-4 text-[15px] font-semibold tracking-tight">
          Mahnung erhalten ({mahnungErhalten.length})
        </h2>
        <div className="p-4 pt-3">
          {laden ? (
            <Skeleton anzahl={1} hoehe="h-16" />
          ) : mahnungErhalten.length === 0 ? (
            <Leerzustand
              icon={BellRing}
              titel="Noch keine Mahnung erhalten"
              text="Sobald eine Mahnung bestätigt und gedruckt oder per E-Mail verschickt wurde, erscheint hier, welche Rechnung bzw. welcher Kunde sie bekommen hat."
            />
          ) : (
            <ul className="flex flex-col gap-1.5">
              {mahnungErhalten.map(({ mahnung: m, anzahl }) => (
                <li key={m.rechnung_id} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-soft px-3 py-2">
                  <span className="text-[13.5px] font-semibold">{m.kunde_name}</span>
                  <span className="text-[12.5px] text-muted">{m.nummer ?? `Rechnung #${m.rechnung_id}`}</span>
                  <StatusPill status={m.status} />
                  <StufenZeile stufe={m.stufe} />
                  <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] text-muted">
                    Mahnung am {datum(m.datum)}
                  </span>
                  {anzahl > 1 && (
                    <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] text-muted">
                      {anzahl} Mahnungen bisher
                    </span>
                  )}
                  <span className="flex-1" />
                  <span className="text-[13px] font-semibold tabular-nums">{money(m.brutto ?? 0)}</span>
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
                        onClick={() => setBestaetigung({ id: m.id, label: `Mahnung ${m.nummer ?? ""} Stufe ${m.stufe} (${m.kunde_name})` })}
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
                            const r = await api<{ verarbeitet: number; fehler: number }>("/api/druck/arbeiten", "POST");
                            toast(r.fehler > 0 ? `Druckauftrag angelegt — ${r.fehler} Fehler beim Drucken.` : "Mahnung gedruckt.");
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

      <BestaetigungsDialog
        offen={bestaetigung !== null}
        titel="Mahnung bestätigen?"
        text={
          bestaetigung
            ? `Wirklich bestätigen: ${bestaetigung.label}? Die Mahnung wird bestätigt und kann danach gedruckt werden.`
            : ""
        }
        bestaetigenLabel="Bestätigen"
        lade={lade}
        onAbbrechen={() => setBestaetigung(null)}
        onBestaetige={async () => {
          if (!bestaetigung) return;
          setLade(true);
          try {
            await api(`/api/mahnwesen/${bestaetigung.id}/bestaetigen`, "POST");
            toast("Mahnung bestätigt.");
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