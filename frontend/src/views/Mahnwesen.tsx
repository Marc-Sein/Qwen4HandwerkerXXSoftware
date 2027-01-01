/**
 * Mahnwesen — Rechnungsliste (Pool überfällener/offener Rechnungen), eine
 * Mahnkandidaten-Arbeitsliste ("Liste der Schande": Mahnung eskalieren),
 * "Beim Anwalt" (Festgefahrne ab Stufe 3 + Mahnfrist) und das Mahnungen-Register.
 *
 *EFFIZIENZ: pro Rechnung EINE Zeile statt mehrfacher Redundanz. Der Knopf
 * "Mahnung" eskaliert auf die nächste Stufe (bestätigen, drucken, senden);
 * "Fall für Anwalt" geht erst, wenn die dritte Mahnung older ist.
 */
import { useEffect, useMemo, useState } from "react";
import { BellRing, Check, Gavel, Printer } from "lucide-react";
import { api, ladeBase64 } from "../api";
import { datum, money } from "../format";
import {
  BestaetigungsDialog,
  Button,
  DruckauswahlDialog,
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
  offener_betrag?: number;
  zahlungsstatus?: string;
}

const MAX_STUFE = 3;

/** Aggregierte Lage einer Rechnung mit Mahn-Historie. */
interface Mahnfall {
  rechnungId: number;
  kundeName: string;
  nummer: string | null;
  brutto: number;
  offenerBetrag: number;
  mahnstufe: number;
  letzteDatum: string;
  reif: boolean;
  handlungsbereit: boolean;
  anwaltKandidat: boolean;
  mahnungId: number;
}

export default function Mahnwesen({ query, admin }: AnsichtProps) {
  const toast = useToast();
  const [mahnungen, setMahnungen] = useState<Mahnung[]>([]);
  const [mahnfristTage, setMahnfristTage] = useState(30);
  const [mahnanwaltEmail, setMahnanwaltEmail] = useState("");
  const [laden, setLaden] = useState(true);
  const [bestaetigung, setBestaetigung] = useState<{ id: number; label: string } | null>(null);
  const [lade, setLade] = useState(false);
  const [mahnungAktion, setMahnungAktion] = useState<{ rechnungId: number; label: string } | null>(null);
  const [anwaltAktion, setAnwaltAktion] = useState<{ rechnungId: number; mahnungId: number; label: string } | null>(null);
  const [druckAktion, setDruckAktion] = useState<{ mahnungId: number; rechnungId: number; label: string } | null>(null);
  const [druckLade, setDruckLade] = useState(false);

  const neuLaden = () => {
    setLaden(true);
    Promise.all([
      api<{ mahnungen: Mahnung[]; mahnfrist_tage: number }>("/api/mahnwesen"),
      api<Record<string, string>>("/api/einstellungen"),
    ])
      .then(([m, einst]) => {
        setMahnungen(m.mahnungen ?? []);
        const frist = Number(m.mahnfrist_tage);
        setMahnfristTage(Number.isFinite(frist) && frist > 0 ? frist : 30);
        setMahnanwaltEmail(String(einst.mahnanwalt_email ?? "").trim());
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Mahnwesen konnte nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, [toast]);

  /** Ganze Tage seit einem ISO-Datum (lokal, ohne Zeitzonen-Falle). */
  const tageSeither = (iso: string): number => {
    if (!iso) return 0;
    const d = new Date(`${iso}T00:00:00`);
    const jetzt = new Date();
    jetzt.setHours(0, 0, 0, 0);
    return Math.max(0, Math.floor((jetzt.getTime() - d.getTime()) / 86400000));
  };

  /** ISO-Datum, ab wann die Mahnfrist nach der letzten Mahnung abläuft. */
  const abIso = (iso: string): string => {
    const d = new Date(`${iso}T00:00:00`);
    d.setDate(d.getDate() + mahnfristTage);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };

  /**
   * Mahnfälle: pro Rechnung die aktuelle Lage —Stage, letzte Mahnung, ob die
   * Mahnung jetzt eskalieren kann (handlungsbereit) oder beim Anwalt ist
   * (Stufe 3 + Mahnfrist abgelaufen). Sortiert: älteste letzte Mahnung zuerst.
   */
  const maehnfaelle = useMemo(() => {
    const byRechnung = new Map<number, Mahnung[]>();
    for (const m of mahnungen) {
      const list = byRechnung.get(m.rechnung_id) ?? [];
      list.push(m);
      byRechnung.set(m.rechnung_id, list);
    }
    const heute = new Date();
    heute.setHours(0, 0, 0, 0);
    const faelle: Mahnfall[] = [];
    for (const [rechnungId, list] of byRechnung) {
      // Vollständig bezahlte Rechnung: aus den aktiven Mahnlisten nehmen (das Register bleibt der Verlauf).
      if (list.some((m) => m.zahlungsstatus === "BEZAHLT")) continue;
      const bestaetigt = list.filter((m) => m.status === "BESTAETIGT" || m.status === "ERLEDIGT");
      const letzte = bestaetigt.reduce<Mahnung | null>((max, m) => (!max || m.datum > max.datum ? m : max), null);
      const offener = list.find((m) => m.status === "VORGESCHLAGEN") ?? null;
      const mahnstufe = letzte?.stufe ?? 0;
      let reif = false;
      if (letzte) {
        const d = new Date(`${letzte.datum}T00:00:00`);
        reif = Math.floor((heute.getTime() - d.getTime()) / 86400000) >= mahnfristTage;
      }
      const handlungsbereit = offener !== null || (reif && mahnstufe < MAX_STUFE);
      const anwaltKandidat = mahnstufe >= MAX_STUFE && reif;
      const referenz = letzte ?? offener;
      if (!referenz) continue;
      faelle.push({
        rechnungId,
        kundeName: referenz.kunde_name,
        nummer: referenz.nummer,
        brutto: referenz.brutto ?? 0,
        offenerBetrag: referenz.offener_betrag ?? referenz.brutto ?? 0,
        mahnstufe,
        letzteDatum: referenz.datum,
        reif,
        handlungsbereit,
        anwaltKandidat,
        mahnungId: letzte?.id ?? offener?.id ?? 0,
      });
    }
    faelle.sort((a, b) => a.letzteDatum.localeCompare(b.letzteDatum) || a.rechnungId - b.rechnungId);
    return faelle;
  }, [mahnungen, mahnfristTage]);

  const mahnkandidaten = maehnfaelle.filter((f) => !f.anwaltKandidat);
  const beimAnwalt = maehnfaelle.filter((f) => f.anwaltKandidat);

  /**
   * Mahn-Kette: offenen Vorschlag verwenden oder nächsten erzeugen, bestätigen,
   * drucken und (wenn der Kunde eine E-Mail hat) senden. Eskaliert auf die
   * nächste Stufe — das ist der reale Mahnweg, nicht " dieselbe erneut".
   */
  const mahnungKette = async (rechnungId: number) => {
    if (lade) return; // Idempotenz: Doppelklick ignorieren.
    setLade(true);
    let mahnungId = 0;
    let stufe: number;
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

    try {
      await api(`/api/mahnwesen/${mahnungId}/bestaetigen`, "POST");
      await api(`/api/mahnwesen/${mahnungId}/druckauftrag`, "POST");
      const d = await api<{ verarbeitet: number; fehler: number }>("/api/druck/arbeiten", "POST");
      const druckHinweis = d.fehler > 0 ? ` · Druck: ${d.fehler} Fehler` : "";

      let mailHinweis: string;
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
    } finally {
      setLade(false);
    }
  };

  /** Akte an den Mahnungsanwalt schicken (E-Mail mit Falldaten + Mahnhistorie). */
  const fallAnAnwalt = async (rechnungId: number, mahnungId: number) => {
    if (!mahnanwaltEmail) {
      throw new Error("Keine Mahnanwalt-E-Mail konfiguriert (Einstellungen → Mahnwesen).");
    }
    const detail = await api<Record<string, Record<string, unknown>>>(`/api/rechnungen/${rechnungId}`);
    const kunde = (detail.kunde ?? {}) as Record<string, unknown>;
    const alle = await api<{
      mahnungen: Array<{
        id: number;
        rechnung_id: number;
        stufe: number;
        datum: string;
        status: string;
        nummer: string | null;
        brutto: number;
        kunde_name: string;
      }>;
    }>("/api/mahnwesen");
    const historie = alle.mahnungen.filter((x) => x.rechnung_id === rechnungId);
    const m = historie.find((x) => x.id === mahnungId);
    if (!m) throw new Error("Mahnung nicht gefunden.");

    const historieText = historie
      .map((x) => `Mahnung Stufe ${x.stufe} — ${x.datum} — ${x.status === "ERLEDIGT" ? "erledigt" : "bestätigt"}`)
      .join("\n");
    const strasse = [String(kunde.strasse ?? ""), String(kunde.hsnummer ?? "")].filter(Boolean).join(" ").trim();
    const ort = `${String(kunde.plz ?? "")} ${String(kunde.ort ?? "")}`.trim();
    const betreff = `Fall an Anwalt — ${m.kunde_name} — Rechnung ${m.nummer ?? rechnungId}`;
    const body = [
      `Mandant: ${String(kunde.vorname ?? "")} ${String(kunde.nachname ?? "")}`.trim(),
      strasse,
      ort,
      `Rechnung ${m.nummer ?? ""} über ${money(m.brutto)} — letzte Mahnung Stufe ${m.stufe} am ${m.datum} (${tageSeither(m.datum)} Tage her), ohne Zahlung.`,
      "",
      "Bisherige Mahnungen:",
      historieText,
    ].join("\n");

    // Anhänge: die Rechnung + alle Mahnungen des Falls als PDFs — der Anwalt braucht die Belege.
    const anhaenge: Array<{ dateiname: string; base64: string }> = [];
    try {
      anhaenge.push({
        dateiname: `Rechnung-${m.nummer ?? rechnungId}.pdf`,
        base64: await ladeBase64(`/api/druck/rechnung/${rechnungId}/pdf`),
      });
      for (const x of historie) {
        anhaenge.push({
          dateiname: `Mahnung-Stufe-${x.stufe}-${x.datum}.pdf`,
          base64: await ladeBase64(`/api/druck/mahnung/${x.id}/pdf`),
        });
      }
    } catch {
      // PDFs sind optional — die Akte geht auch ohne Anhaenge raus.
    }

    const s = await api<{ id: number }>("/api/email/sendungen", "POST", { an: mahnanwaltEmail, betreff, body });
    await api(`/api/email/sendungen/${s.id}/senden`, "POST", { anhaenge });
    toast(
      `Akte an ${mahnanwaltEmail} geschickt${anhaenge.length > 0 ? ` — ${anhaenge.length} PDFs` : ""}.`,
    );
  };

  /** Mahnung als PDF per E-Mail an den Kunden (mit Anhang). */
  const mahnungPdfPerEmail = async () => {
    if (!druckAktion) return;
    setDruckLade(true);
    try {
      const detail = await api<Record<string, Record<string, unknown>>>(`/api/rechnungen/${druckAktion.rechnungId}`);
      const email = String((detail.kunde as Record<string, unknown> | undefined)?.email ?? "").trim();
      if (!email) throw new Error("Kunde hat keine E-Mail-Adresse.");
      const m = mahnungen.find((x) => x.id === druckAktion.mahnungId);
      const base64 = await ladeBase64(`/api/druck/mahnung/${druckAktion.mahnungId}/pdf`);
      const betreff = `Mahnung Stufe ${m?.stufe ?? ""}${m?.nummer ? ` — Rechnung ${m.nummer}` : ""}`.trim();
      const s = await api<{ id: number }>("/api/email/sendungen", "POST", {
        an: email,
        betreff: betreff || "Mahnung",
        body: "Mahnung im Anhang.",
      });
      await api(`/api/email/sendungen/${s.id}/senden`, "POST", {
        anhaenge: [{ dateiname: `Mahnung-Stufe-${m?.stufe ?? druckAktion.mahnungId}.pdf`, base64 }],
      });
      toast(`Mahnung per E-Mail an ${email} gesendet.`);
      setDruckAktion(null);
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Versand fehlgeschlagen.", true);
    } finally {
      setDruckLade(false);
    }
  };

  /** Mahnung als Papier an den Drucker uebergeben. */
  const mahnungPapier = async () => {
    if (!druckAktion) return;
    setDruckLade(true);
    try {
      const r = await api<{ ok: boolean; meldung: string }>(
        `/api/druck/mahnung/${druckAktion.mahnungId}/drucken`,
        "POST",
        {},
      );
      toast(r.ok ? `An Drucker übergeben: ${r.meldung}` : `Drucken fehlgeschlagen: ${r.meldung}`, !r.ok);
      setDruckAktion(null);
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Drucken fehlgeschlagen.", true);
    } finally {
      setDruckLade(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Rechnungsliste: Pool überfälliger/offener Rechnungen. Jede überfällige
          Rechnung bekommt einen "Mahnung"-Knopf (Kette: bestätigen, drucken, senden). */}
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

      {/* Mahnkandidaten — Liste der Schande: EINE Arbeitsliste. Wer eine Mahnung
          bekommen hat; rote Zeile = Mahnfrist abgelaufen ( jetzt eskalieren). */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="px-4 pt-4 text-base font-semibold tracking-tight">
          Mahnkandidaten — Liste der Schande ({mahnkandidaten.length})
        </h2>
        <p className="px-4 pt-1 text-xs text-muted">
          Wer eine Mahnung bekommen hat. Rote Zeile: Mahnfrist abgelaufen — jetzt eskalieren oder zum Anwalt.
        </p>
        <div className="p-4 pt-3">
          {laden ? (
            <Skeleton anzahl={2} hoehe="h-12" />
          ) : mahnkandidaten.length === 0 ? (
            <Leerzustand
              icon={BellRing}
              titel="Keine Mahnkandidaten"
              text="Sobald eine Mahnung bestätigt und gedruckt oder verschickt wurde, erscheint hier der Kunde — mit seiner nächsten fälligen Mahnung."
            />
          ) : (
            <ul className="flex flex-col gap-1.5">
              {mahnkandidaten.map((f) => (
                <li
                  key={f.rechnungId}
                  className={cx(
                    "flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2",
                    f.reif ? "border-danger/40 bg-danger-soft" : "border-line bg-surface-soft",
                  )}
                >
                  <span className="text-sm font-semibold">{f.kundeName}</span>
                  <span className="text-sm text-muted">{f.nummer ?? `Rechnung #${f.rechnungId}`}</span>
                  <StufenZeile stufe={f.mahnstufe} />
                  {f.reif ? (
                    <span className="text-2xs font-medium text-danger">
                      {tageSeither(f.letzteDatum)} Tage ohne Zahlung
                    </span>
                  ) : (
                    <span className="rounded-full bg-surface px-2 py-0.5 text-2xs text-muted">
                      {f.mahnstufe > 0 ? `Mahnung am ${datum(f.letzteDatum)}` : "Vorschlag liegt bereit"}
                    </span>
                  )}
                  <span className="flex-1" />
                  <span className="text-sm font-semibold tabular-nums">{money(f.offenerBetrag)}</span>
                  {admin && f.handlungsbereit && (
                    <Button
                      klein
                      variante="sekundaer"
                      icon={Printer}
                      onClick={() =>
                        setMahnungAktion({
                          rechnungId: f.rechnungId,
                          label: `${f.kundeName} — ${f.nummer ?? `Rechnung #${f.rechnungId}`}`,
                        })
                      }
                    >
                      Mahnung
                    </Button>
                  )}
                  {admin && !f.handlungsbereit && (
                    <span className="text-2xs text-muted">ab {datum(abIso(f.letzteDatum))}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Beim Anwalt — Festgefahrne: dritte Mahnung done + Mahnfrist abgelaufen. */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="px-4 pt-4 text-base font-semibold tracking-tight">
          Beim Anwalt ({beimAnwalt.length})
        </h2>
        <p className="px-4 pt-1 text-xs text-muted">
          Dritte Mahnung ist älter und die Mahnfrist abgelaufen — Akte kann an den Mahnungsanwalt.
        </p>
        <div className="p-4 pt-3">
          {laden ? (
            <Skeleton anzahl={1} hoehe="h-12" />
          ) : beimAnwalt.length === 0 ? (
            <p className="text-sm text-muted">
              Niemand ist beim Anwalt — Festgefahrne erscheinen hier nach der dritten Mahnung.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {beimAnwalt.map((f) => (
                <li
                  key={f.rechnungId}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-danger/40 bg-danger-soft px-3 py-2"
                >
                  <span className="text-sm font-semibold">{f.kundeName}</span>
                  <span className="text-sm text-muted">{f.nummer ?? `Rechnung #${f.rechnungId}`}</span>
                  <StufenZeile stufe={f.mahnstufe} />
                  <span className="text-2xs font-medium text-danger">
                    Letzte Mahnung am {datum(f.letzteDatum)} · {tageSeither(f.letzteDatum)} Tage
                  </span>
                  <span className="flex-1" />
                  <span className="text-sm font-semibold tabular-nums">{money(f.offenerBetrag)}</span>
                  {admin && (
                    <Button
                      klein
                      variante="sekundaer"
                      icon={Gavel}
                      onClick={() =>
                        setAnwaltAktion({
                          rechnungId: f.rechnungId,
                          mahnungId: f.mahnungId,
                          label: `${f.kundeName} — ${f.nummer ?? `Rechnung #${f.rechnungId}`}`,
                        })
                      }
                    >
                      Fall für Anwalt
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Mahnungen-Register (Verlauf + Verwaltung). */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="px-4 pt-4 text-base font-semibold tracking-tight">Mahnungen ({mahnungen.length})</h2>
        <div className="p-4 pt-3">
          {laden ? (
            <Skeleton anzahl={1} hoehe="h-16" />
          ) : mahnungen.length === 0 ? (
            <p className="text-sm text-muted">Noch keine Mahnungen.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {mahnungen.map((m) => (
                <li key={m.id} className="rounded-xl border border-line bg-surface-soft p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm">{m.nummer ?? "—"}</span>
                    <StatusPill status={m.status} />
                    <StufenZeile stufe={m.stufe} />
                    <span className="text-sm text-muted">{m.kunde_name} · Frist {datum(m.frist_ab)}</span>
                    <span className="flex-1" />
                    <a
                      href={`/api/druck/mahnung/${m.id}/pdf`}
                      className="rounded-xl border border-line bg-surface px-3 py-1.5 text-sm font-medium"
                    >
                      PDF
                    </a>
                    {admin && m.status === "VORGESCHLAGEN" && (
                      <Button
                        klein
                        variante="sekundaer"
                        icon={Check}
                        onClick={() =>
                          setBestaetigung({ id: m.id, label: `Mahnung ${m.nummer ?? ""} Stufe ${m.stufe} (${m.kunde_name})` })
                        }
                      >
                        Bestätigen
                      </Button>
                    )}
                    {admin && m.status !== "ERLEDIGT" && (
                      <Button
                        klein
                        variante="sekundaer"
                        icon={Printer}
                        onClick={() =>
                          setDruckAktion({
                            mahnungId: m.id,
                            rechnungId: m.rechnung_id,
                            label: `${m.kunde_name} — ${m.nummer ?? `Rechnung #${m.rechnung_id}`}`,
                          })
                        }
                      >
                        Drucken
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

      {/* Knopf-Kette: Mahnung eskalieren — bestätigen, drucken, senden. */}
      <BestaetigungsDialog
        offen={mahnungAktion !== null}
        titel="Mahnung senden?"
        text={
          mahnungAktion
            ? `Mahnung für ${mahnungAktion.label}: wird bestätigt, gedruckt und — wenn der Kunde eine E-Mail-Adresse hat — per E-Mail verschickt.`
            : ""
        }
        bestaetigenLabel="Mahnung senden"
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

      {/* Akte an den Mahnungsanwalt schicken. */}
      <BestaetigungsDialog
        offen={anwaltAktion !== null}
        titel="Fall für Anwalt?"
        text={
          anwaltAktion
            ? `Akte ${anwaltAktion.label} wird per E-Mail an ${mahnanwaltEmail || "(keine Adresse konfiguriert)"} geschickt — mit Falldaten und Mahnhistorie.`
            : ""
        }
        bestaetigenLabel="Akte senden"
        lade={lade}
        onAbbrechen={() => setAnwaltAktion(null)}
        onBestaetige={async () => {
          if (!anwaltAktion) return;
          setLade(true);
          try {
            await fallAnAnwalt(anwaltAktion.rechnungId, anwaltAktion.mahnungId);
            setAnwaltAktion(null);
            neuLaden();
          } catch (e) {
            toast(e instanceof Error ? e.message : "Akte konnte nicht geschickt werden.", true);
          } finally {
            setLade(false);
          }
        }}
      />

      {/* Auswahl beim Drucken einer Mahnung: PDF per E-Mail oder Papier. */}
      <DruckauswahlDialog
        offen={druckAktion !== null}
        onSchliessen={() => setDruckAktion(null)}
        titel="Mahnung drucken"
        text={
          druckAktion
            ? `Mahnung für ${druckAktion.label} — als PDF per E-Mail senden oder als Papier an den Drucker übergeben.`
            : ""
        }
        lade={druckLade}
        onPdfEmail={mahnungPdfPerEmail}
        onPapier={mahnungPapier}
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
      <span className="ml-1 text-2xs text-muted">Stufe {stufe}</span>
    </span>
  );
}