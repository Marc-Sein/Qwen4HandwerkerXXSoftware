/** Kasse — aktive Vorgänge: Verkauf mit TSE, Kassen-Einträge, Kassensturz. */
import { useCallback, useEffect, useState } from "react";
import {
  Banknote,
  CreditCard,
  Landmark,
  Plus,
  ReceiptText,
  ShoppingCart,
  X,
} from "lucide-react";
import { api } from "../api";
import { datum, money } from "../format";
import {
  Button,
  Dialog,
  Karte,
  cx,
  eingabeKlasse,
  useToast,
} from "../ui";
import type { AnsichtProps } from "./types";

interface Artikel {
  id: number;
  sku: string;
  bezeichnung: string;
  verkaufspreis: number;
  ust_satz: number;
  bestand: number;
}

interface Position {
  artikel_id: number | null;
  bezeichnung: string;
  menge: number;
  einzelpreis: number;
  ustSatz: number;
}

/** Leere Position: Zeilen stehen immer bereit — das Bezeichnungs-Feld ist
 *  gleichzeitig Suche (Vorschläge zum Anklicken) und Eingabe (Freitext),
 *  Nutzer-Wunsch 29.12.2026. USt-Satz kommt aus den Einstellungen
 *  (Standard, Nutzer-Wunsch 29.12.2026) — kein Dropdown pro Zeile. */
function leerPosition(ustSatz = 19): Position {
  return { artikel_id: null, bezeichnung: "", menge: 1, einzelpreis: 0, ustSatz };
}

/** Startzustand: drei leere Zeilen, damit direkt drei Artikel eingetragen
 *  werden koennen (Nutzer-Wunsch 29.12.2026). */
const LEERE_ZEILEN = 3;
function leerZeilen(ustSatz = 19): Position[] {
  return Array.from({ length: LEERE_ZEILEN }, () => leerPosition(ustSatz));
}

/** Nur wirklich erfasste Zeilen zaehlen: leere Entwuerfe haben weder Text
 *  noch Preis (Menge steht auf 1 als Default und waere sonst ein Falsch-Positiv). */
function echtPositionen(positionen: Position[]): Position[] {
  return positionen.filter((p) => p.bezeichnung.trim() !== "" || p.einzelpreis > 0);
}

interface TseStatus {
  anbieter: string;
  zertifiziert: boolean;
  erreichbar: boolean;
  meldung: string;
  seriennummer?: string;
}

interface KundeOpt {
  id: number;
  name: string;
}

interface RechnungOpt {
  id: number;
  nummer: string;
  netto: number;
  ust: number;
  brutto: number;
  zahlungsstatus: string;
}

interface KassensturzStatus {
  stichtag: string;
  rechnerisch: number;
  kassenstuerze: Array<{
    id: number;
    stichtag: string;
    gezaeht: number;
    rechnerisch: number;
    differenz: number;
    notiz: string;
    erstelltVon: string;
    erstelltAm: string;
  }>;
}

/** Zahlungsart wird im Abschluss-Popup gewaehlt (Bar/EC, Nutzer-Wunsch
 *  29.12.2026) — keine Vorauswahl mehr in der Maske. */

export default function KasseView({ admin }: AnsichtProps) {
  const toast = useToast();

  const [positionen, setPositionen] = useState<Position[]>(leerZeilen);
  const [abschlussOffen, setAbschlussOffen] = useState(false);
  const [kundeId, setKundeId] = useState<number | null>(null);
  const [kunden, setKunden] = useState<KundeOpt[]>([]);
  const [rechnungen, setRechnungen] = useState<RechnungOpt[]>([]);
  const [rechnungId, setRechnungId] = useState<number | null>(null);

  // Combo im Bezeichnungs-Feld: Tippen zeigt Artikel-Vorschläge zum Anklicken.
  const [comboZeile, setComboZeile] = useState(0);
  const [comboOffen, setComboOffen] = useState(false);
  const [comboTreffer, setComboTreffer] = useState<Artikel[]>([]);

  const [tse, setTse] = useState<TseStatus | null>(null);
  const [kassensturz, setKassensturz] = useState<KassensturzStatus | null>(null);
  const [kassensturzOffen, setKassensturzOffen] = useState(false);
  const [gezaehlt, setGezaehlt] = useState("");
  const [lade, setLade] = useState(false);
  // USt-Standard aus den Einstellungen (Schluessel "ust_satz", Default 19):
  // neue Zeilen tragen ihn automatisch — keine Auswahl pro Verkauf (Nutzer-
  // Wunsch 29.12.2026: "ich habe nur 19%").
  const [ustStandard, setUstStandard] = useState(19);

  // Eintrags-Maske (aus dem Kassenbuch mergen): Einnahmen/Ausgaben direkt an der Kasse.
  const [eintragDatum, setEintragDatum] = useState(() => new Date().toISOString().slice(0, 10));
  const [eintragBetrag, setEintragBetrag] = useState("");
  const [eintragEmpfaenger, setEintragEmpfaenger] = useState("");
  const [eintragZweck, setEintragZweck] = useState("");
  const [eintragLaeuft, setEintragLaeuft] = useState(false);

  const laden = useCallback(() => {
    Promise.all([
      api<TseStatus>("/api/kasse/tse/status"),
      api<Array<Record<string, unknown>>>("/api/kunden"),
      api<KassensturzStatus>("/api/kasse/kassensturz"),
      api<Record<string, string>>("/api/einstellungen"),
    ])
      .then(([t, k, ks, einst]) => {
        setTse(t);
        setKassensturz(ks);
        setKunden(
          k.map((x) => ({
            id: Number(x.id),
            name: `${String(x.vorname ?? "")} ${String(x.nachname ?? "")}`.trim(),
          })),
        );
        const roh = Number(einst?.ust_satz);
        const satz = [19, 7, 5, 0].includes(roh) ? roh : 19;
        setUstStandard(satz);
        // Unveraenderte (leere) Zeilen auf den USt-Standard bringen.
        setPositionen((ps) =>
          ps.map((p) =>
            p.bezeichnung.trim() === "" && p.einzelpreis === 0 ? { ...p, ustSatz: satz } : p,
          ),
        );
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Laden fehlgeschlagen.", true));
  }, [toast]);

  useEffect(laden, [laden]);

  // Vorschläge beim Tippen in das Bezeichnungs-Feld (entprellt).
  const tippeText = positionen[comboZeile]?.bezeichnung ?? "";
  useEffect(() => {
    if (!comboOffen) return;
    const begriff = tippeText.trim();
    if (begriff.length < 2) {
      setComboTreffer([]);
      return;
    }
    let lebt = true;
    const t = window.setTimeout(() => {
      api<Artikel[]>(`/api/lager/artikel?suche=${encodeURIComponent(begriff)}`)
        .then((a) => {
          if (lebt) setComboTreffer(a);
        })
        .catch(() => {
          if (lebt) setComboTreffer([]);
        });
    }, 250);
    return () => {
      lebt = false;
      window.clearTimeout(t);
    };
  }, [tippeText, comboOffen]);

  // Offene Rechnungen des gewaehlten Kunden (Rechnungszahlung an der Kasse,
  // Plan 1.5). Bei Kundenwechsel wird die Rechnungsauswahl zurueckgesetzt.
  useEffect(() => {
    if (kundeId === null) {
      setRechnungen([]);
      setRechnungId(null);
      return;
    }
    let lebt = true;
    api<RechnungOpt[]>(`/api/rechnungen?kunde_id=${kundeId}&offen=1`)
      .then((r) => {
        if (!lebt) return;
        setRechnungen(
          r.map((x) => ({
            id: Number(x.id),
            nummer: String(x.nummer ?? ""),
            netto: Number(x.netto ?? 0),
            ust: Number(x.ust ?? 0),
            brutto: Number(x.brutto ?? 0),
            zahlungsstatus: String(x.zahlungsstatus ?? ""),
          })),
        );
      })
      .catch(() => {
        if (lebt) setRechnungen([]);
      });
    return () => {
      lebt = false;
    };
  }, [kundeId]);

  const netto = positionen.reduce((s, p) => s + (p.menge * p.einzelpreis) / (1 + p.ustSatz / 100), 0);
  const ust = positionen.reduce(
    (s, p) => s + p.menge * p.einzelpreis - (p.menge * p.einzelpreis) / (1 + p.ustSatz / 100),
    0,
  );
  const brutto = positionen.reduce((s, p) => s + p.menge * p.einzelpreis, 0);

  function vorschlagWaehle(a: Artikel) {
    setPositionen((ps) =>
      ps.map((p, idx) =>
        idx === comboZeile
          ? {
              artikel_id: a.id,
              bezeichnung: a.bezeichnung,
              menge: p.menge > 0 ? p.menge : 1,
              // Katalogpreis ist netto; an der Kasse wird brutto (inkl. USt)
              // eingetippt (Nutzer-Wunsch 29.12.2026) — hier uebersetzen.
              einzelpreis: Math.round(a.verkaufspreis * (1 + a.ust_satz / 100) * 100) / 100,
              ustSatz: a.ust_satz,
            }
          : p,
      ),
    );
    setComboOffen(false);
    setComboTreffer([]);
  }

  function positionFrei() {
    setPositionen((ps) => [
      ...ps,
      { artikel_id: null, bezeichnung: "", menge: 1, einzelpreis: 0, ustSatz: ustStandard },
    ]);
  }

  function positionAendern(i: number, feld: keyof Position, wert: unknown) {
    setPositionen((ps) => ps.map((p, idx) => (idx === i ? { ...p, [feld]: wert } : p)));
  }

  function positionEntfernen(i: number) {
    setPositionen((ps) => {
      const naechste = ps.filter((_, idx) => idx !== i);
      return naechste.length > 0 ? naechste : leerZeilen();
    });
    setComboOffen(false);
  }

  /** Pruefung und oeffnet das Abschluss-Popup (Uebersicht + Bar/EC). */
  function abschlussOeffnen() {
    const echt = echtPositionen(positionen);
    if (echt.length === 0) {
      toast("Bitte mindestens eine Position erfassen.", true);
      return;
    }
    if (echt.some((p) => !p.bezeichnung.trim())) {
      toast("Jede Position braucht eine Bezeichnung.", true);
      return;
    }
    setAbschlussOffen(true);
  }

  /** Abschluss aus dem Popup: Zahlungsart (Bar/EC) wird hier gewaehlt, dann
   *  Vorgang anlegen und signieren (Nutzer-Fluss 29.12.2026). */
  async function finalize(art: "BAR" | "EC") {
    const echt = echtPositionen(positionen);
    setLade(true);
    try {
      const anlage = await api<{ id: number }>("/api/kasse/vorgang", "POST", {
        kunde_id: kundeId ?? undefined,
        rechnung_id: rechnungId ?? undefined,
        positionen: echt.map((p) => ({
          artikel_id: p.artikel_id ?? undefined,
          bezeichnung: p.bezeichnung,
          menge: p.menge,
          // Eingabe ist brutto (inkl. USt); das Backend rechnet netto/ust/brutto
          // — hier zurueckrechnen, damit die DB-Semantik (netto) bleibt.
          einzelpreis: p.einzelpreis / (1 + p.ustSatz / 100),
          ustSatz: p.ustSatz,
        })),
        zahlungen: [{ art, betrag: Math.round(brutto * 100) / 100 }],
      });
      const sluss = await api<{ status: string; transaktionsnummer: string }>(
        `/api/kasse/vorgang/${anlage.id}/abschliessen`,
        "POST",
        {},
      );
      toast(
        `Verkauf #${anlage.id} abgeschlossen — TSE-Transaktion ${sluss.transaktionsnummer}.`,
        false,
      );
      setAbschlussOffen(false);
      setPositionen(leerZeilen(ustStandard));
      setComboOffen(false);
      setKundeId(null);
      setRechnungId(null);
      laden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Abschluss fehlgeschlagen.", true);
    } finally {
      setLade(false);
    }
  }

  // Eintrags-Maske (aus dem Kassenbuch mergen): Einnahme (plus) / Ausgabe (minus)
  // direkt an der Kasse buchen — z. B. Kaffee oder Material aus der eigenen Kasse.
  async function eintragSpeichern(e: React.FormEvent) {
    e.preventDefault();
    if (!eintragBetrag.trim()) {
      toast("Bitte einen Betrag eingeben (Minus = Ausgabe).", true);
      return;
    }
    setEintragLaeuft(true);
    try {
      await api("/api/kassenbuch", "POST", {
        buchungsdatum: eintragDatum,
        betrag: eintragBetrag,
        empfaenger: eintragEmpfaenger.trim() || undefined,
        zweck: eintragZweck.trim() || undefined,
      });
      setEintragBetrag("");
      setEintragEmpfaenger("");
      setEintragZweck("");
      laden();
      toast("Kassen-Eintrag gespeichert — Kassenstand aktualisiert.", false);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Speichern fehlgeschlagen.", true);
    } finally {
      setEintragLaeuft(false);
    }
  }

  // Rechnung-im-Laden-Bezahlung: offene Rechnung waehlen → als Position vorfuellen,
  // damit "Kassieren & signieren" genau den Rechnungsbetrag einnimmt.
  function rechnungWaehle(wert: string) {
    const id = wert ? Number(wert) : null;
    setRechnungId(id);
    if (id === null) return;
    const r = rechnungen.find((x) => x.id === id);
    if (!r) return;
    const ustSatz = r.netto > 0 ? Math.round((r.ust / r.netto) * 10000) / 100 : 0;
    setPositionen([
      {
        artikel_id: null,
        bezeichnung: `Rechnung ${r.nummer} — Barzahlung im Laden`,
        menge: 1,
        einzelpreis: r.brutto,
        ustSatz,
      },
    ]);
  }

  async function kassensturzErfassen() {
    const wert = Number(gezaehlt);
    if (!Number.isFinite(wert)) {
      toast("Bitte das gezählte Bargeld eingeben.", true);
      return;
    }
    try {
      const r = await api<{ differenz: number }>("/api/kasse/kassensturz", "POST", {
        gezaeht: wert,
      });
      toast(`Kassensturz erfasst — Differenz ${money(r.differenz)}.`, false);
      setGezaehlt("");
      laden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Kassensturz fehlgeschlagen.", true);
    }
  }

  const tseOffen = tse && (!tse.erreichbar || !tse.zertifiziert);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-start gap-2">
        {admin && (
          <Button icon={Landmark} onClick={() => setKassensturzOffen(true)} variante="sekundaer">
            Kassensturz
          </Button>
        )}
      </div>

      {/* ---- Neuer Verkauf ---- */}
      {admin && (
        <Karte
          titel={
            <span className="flex items-center gap-2">
              <ShoppingCart size={15} className="text-accent" /> Neuer Verkauf
            </span>
          }
        >
          {/* Positionen — Bezeichnung = Suche + Eingabe in einem Feld */}
          {positionen.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-white/8">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-white/8 text-left text-[11px] uppercase tracking-wider text-muted">
                    <th className="px-2 py-1.5">Bezeichnung</th>
                    <th className="w-16 px-2 py-1.5">Menge</th>
                    <th className="w-28 px-2 py-1.5">Einzelpreis Brutto</th>
                    <th className="w-20 px-2 py-1.5">USt</th>
                    <th className="w-24 px-2 py-1.5 text-right">Summe</th>
                    <th className="w-8 px-2 py-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {positionen.map((p, i) => (
                    <tr key={i} className="border-b border-white/5 last:border-0">
                      <td className="px-2 py-1">
                        <div className="relative">
                          <input
                            className={cx(eingabeKlasse, "px-2 py-1 text-[13px]")}
                            value={p.bezeichnung}
                            placeholder="Bezeichnung — tippen für Vorschläge"
                            onFocus={() => setComboZeile(i)}
                            onChange={(e) => {
                              positionAendern(i, "bezeichnung", e.target.value);
                              setComboZeile(i);
                              setComboOffen(true);
                            }}
                            onBlur={() => window.setTimeout(() => setComboOffen(false), 150)}
                          />
                          {comboOffen && comboZeile === i && comboTreffer.length > 0 && (
                            <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-white/10 bg-surface shadow-pop">
                              {comboTreffer.map((a) => (
                                <button
                                  key={a.id}
                                  onClick={() => vorschlagWaehle(a)}
                                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-surface-soft"
                                >
                                  <span className="min-w-0">
                                    <span className="block truncate text-[13px] text-ink">{a.bezeichnung}</span>
                                    <span className="block text-[11.5px] text-muted">{a.sku}</span>
                                  </span>
                                  <span className="flex-none text-[13px] font-semibold tabular-nums">
                                    {money(a.verkaufspreis)}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-1">
                        <input
                          className={cx(eingabeKlasse, "px-2 py-1 text-[13px] tabular-nums")}
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={p.menge}
                          onChange={(e) => positionAendern(i, "menge", Number(e.target.value))}
                        />
                      </td>
                      <td className="px-2 py-1">
                        <input
                          className={cx(eingabeKlasse, "px-2 py-1 text-[13px] tabular-nums")}
                          type="number"
                          min="0"
                          step="0.01"
                          value={p.einzelpreis}
                          onChange={(e) => positionAendern(i, "einzelpreis", Number(e.target.value))}
                        />
                      </td>
                      <td className="px-2 py-1 text-[13px] tabular-nums text-muted">
                        {p.ustSatz}%
                      </td>
                      <td className="px-2 py-1 text-right font-semibold tabular-nums">
                        {money(p.menge * p.einzelpreis)}
                      </td>
                      <td className="px-2 py-1 text-right">
                        <button
                          onClick={() => positionEntfernen(i)}
                          aria-label="Position entfernen"
                          className="rounded-full p-1 text-muted hover:bg-surface-soft hover:text-danger"
                        >
                          <X size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="mt-2 text-[12px] text-muted">
            Der Einzelpreis wird inklusive USt (brutto) eingegeben — netto und USt rechnet die
            Kasse automatisch daraus.
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button icon={Plus} onClick={positionFrei} variante="sekundaer">
              Freie Position
            </Button>
            <div className="flex-1" />
            <div className="text-right">
              <div className="text-[11px] text-muted">
                Netto {money(netto)} · USt {money(ust)}
              </div>
              <div className="text-[20px] font-semibold tabular-nums">{money(brutto)}</div>
            </div>
          </div>

          {/* Kunde + Abschluss-Aktionen links (Zahlungsart kommt im Popup) */}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <select
              className={cx(eingabeKlasse, "w-56")}
              value={kundeId ?? ""}
              onChange={(e) => setKundeId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">Ohne Kunden (Anonym)</option>
              {kunden.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name}
                </option>
              ))}
            </select>
            {rechnungen.length > 0 && (
              <select
                className={cx(eingabeKlasse, "w-64")}
                value={rechnungId ?? ""}
                onChange={(e) => rechnungWaehle(e.target.value)}
                title="Offene Rechnung dieses Kunden zur Kasse tragen — wird als Position eingefuegt"
              >
                <option value="">Keine Rechnung (Verkauf)</option>
                {rechnungen.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.nummer} — {money(r.brutto)} offen
                  </option>
                ))}
              </select>
            )}
            {tse && (
              <div
                className={cx(
                  "flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[12px]",
                  tseOffen
                    ? "border-warning/40 bg-warning-soft text-warning"
                    : "border-success/40 bg-success-soft text-success",
                )}
              >
                <span className="font-semibold">TSE:</span>
                <span>{tse.erreichbar ? "erreichbar" : "nicht erreichbar"}</span>
              </div>
            )}
            <Button icon={ReceiptText} onClick={abschlussOeffnen} lade={lade}>
              Kassieren &amp; signieren
            </Button>
            <div className="flex-1" />
          </div>
        </Karte>
      )}

      {/* ---- Abschluss-Popup: Uebersicht, gut lesbarer Endpreis, Bar/EC ---- */}
      <Dialog
        offen={abschlussOffen}
        onSchliessen={() => setAbschlussOffen(false)}
        titel="Verkauf prüfen — Zahlungsart waehlen"
      >
        {(() => {
          const echt = echtPositionen(positionen);
          return (
            <>
              <div className="overflow-hidden rounded-xl border border-white/8">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b border-white/8 text-left text-[11px] uppercase tracking-wider text-muted">
                      <th className="px-2 py-1.5">Bezeichnung</th>
                      <th className="w-16 px-2 py-1.5">Menge</th>
                      <th className="w-28 px-2 py-1.5">Einzelpreis Brutto</th>
                      <th className="w-16 px-2 py-1.5">USt</th>
                      <th className="w-24 px-2 py-1.5 text-right">Summe</th>
                    </tr>
                  </thead>
                  <tbody>
                    {echt.map((p, i) => (
                      <tr key={i} className="border-b border-white/5 last:border-0">
                        <td className="px-2 py-1.5">{p.bezeichnung}</td>
                        <td className="px-2 py-1.5 tabular-nums">{p.menge}</td>
                        <td className="px-2 py-1.5 tabular-nums">{money(p.einzelpreis)}</td>
                        <td className="px-2 py-1.5">{p.ustSatz}%</td>
                        <td className="px-2 py-1.5 text-right font-semibold tabular-nums">
                          {money(p.menge * p.einzelpreis)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex items-end justify-between gap-4 rounded-xl border border-white/10 bg-surface-soft px-4 py-3">
                <div className="text-[12px] text-muted">
                  Netto {money(netto)} · USt {money(ust)}
                </div>
                <div className="text-right">
                  <div className="text-[11px] uppercase tracking-wider text-muted">Endpreis</div>
                  <div className="text-[28px] font-semibold tabular-nums">{money(brutto)}</div>
                </div>
              </div>
              <div className="mt-4 flex gap-2">
                <Button icon={Banknote} onClick={() => finalize("BAR")} lade={lade} variante="primaer">
                  Bar
                </Button>
                <Button icon={CreditCard} onClick={() => finalize("EC")} lade={lade} variante="primaer">
                  EC
                </Button>
              </div>
              <p className="mt-2 text-[12px] text-muted">
                Der Verkauf wird gebucht und signiert. Bei EC schickt die Kasse den Betrag an das
                Zahlungsterminal; ist es offline, bleibt der Verkauf manuell buchbar.
              </p>
            </>
          );
        })()}
      </Dialog>

      {/* ---- Kassen-Eintrag (Einnahme/Ausgabe) — Eintrags-Maske aus dem Kassenbuch ---- */}
      {admin && (
        <Karte
          titel={
            <span className="flex items-center gap-2">
              <Banknote size={15} className="text-accent" /> Kassen-Eintrag (Einnahme / Ausgabe)
            </span>
          }
        >
          <form className="flex flex-wrap items-end gap-3" onSubmit={eintragSpeichern}>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              Datum
              <input
                type="date"
                className={cx(eingabeKlasse, "w-40")}
                value={eintragDatum}
                onChange={(e) => setEintragDatum(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              Betrag (€) — Minus = Ausgabe
              <input
                type="number"
                step="0.01"
                className={cx(eingabeKlasse, "w-40 tabular-nums")}
                value={eintragBetrag}
                onChange={(e) => setEintragBetrag(e.target.value)}
                placeholder="z. B. -25,00"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              Empfänger
              <input
                className={cx(eingabeKlasse, "w-44")}
                value={eintragEmpfaenger}
                onChange={(e) => setEintragEmpfaenger(e.target.value)}
                placeholder="z. B. Baumarkt"
              />
            </label>
            <label className="flex flex-1 flex-col gap-1 text-[12px] text-muted">
              Zweck
              <input
                className={cx(eingabeKlasse, "w-full")}
                value={eintragZweck}
                onChange={(e) => setEintragZweck(e.target.value)}
                placeholder="z. B. Kaffee, Material"
              />
            </label>
            <Button type="submit" icon={Plus} lade={eintragLaeuft} variante="sekundaer">
              Eintrag speichern
            </Button>
          </form>
          <p className="mt-2 text-[12px] text-muted">
            Auslagen und private Entnahmen (Kaffee, Material) direkt an der Kasse buchen:
            Plus-Betrag = Einnahme, Minus-Betrag = Ausgabe. Der Kassenstand aktualisiert sich sofort.
          </p>
        </Karte>
      )}

      {/* ---- Kassensturz (Plan 3.3) — oeffnet als Dialog ueber den Knopf oben ---- */}
      <Dialog offen={kassensturzOffen} onSchliessen={() => setKassensturzOffen(false)} titel="Kassensturz">
        {!kassensturz ? (
          <p className="text-[13px] text-muted">Kassenstand wird geladen ...</p>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <div className="text-[11px] text-muted">Rechnerischer Bargeldbestand</div>
                <div className="text-[20px] font-semibold tabular-nums">{money(kassensturz.rechnerisch)}</div>
              </div>
              <div className="flex-1" />
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-muted">Gezähltes Bargeld (€)</span>
                <input
                  className={cx(eingabeKlasse, "w-36 tabular-nums")}
                  type="number"
                  step="0.01"
                  value={gezaehlt}
                  onChange={(e) => setGezaehlt(e.target.value)}
                  placeholder="0,00"
                />
              </label>
              <Button icon={Landmark} onClick={kassensturzErfassen} variante="sekundaer">
                Erfassen
              </Button>
            </div>
            {kassensturz.kassenstuerze.length > 0 && (
              <ul className="mt-3 divide-y divide-line">
                {kassensturz.kassenstuerze.map((k) => (
                  <li key={k.id} className="flex items-center gap-3 py-2 text-[13px]">
                    <span className="flex-none tabular-nums text-muted">{datum(k.stichtag)}</span>
                    <span className="min-w-0 flex-1 truncate text-ink-soft">
                      Gezählt {money(k.gezaeht)} · rechnerisch {money(k.rechnerisch)}
                      {k.notiz ? ` · ${k.notiz}` : ""}
                    </span>
                    <span
                      className={cx(
                        "flex-none font-semibold tabular-nums",
                        Math.abs(k.differenz) < 0.005
                          ? "text-success"
                          : k.differenz > 0
                            ? "text-amber"
                            : "text-danger",
                      )}
                    >
                      {k.differenz >= 0 ? "+" : ""}
                      {money(k.differenz)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Dialog>
    </div>
  );
}