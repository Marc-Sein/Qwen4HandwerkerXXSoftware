/** Kasse — aktive Vorgänge: Verkauf mit TSE, Kassen-Einträge, Kassensturz. */
import { useCallback, useEffect, useState } from "react";
import {
  Banknote,
  CreditCard,
  Landmark,
  Plus,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api";
import { datum, money } from "../format";
import {
  Button,
  Dialog,
  Karte,
  Leerzustand,
  Segmented,
  Skeleton,
  StatusPill,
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

interface KassenVorgang {
  id: number;
  uuid: string;
  status: string;
  netto: number;
  ust: number;
  brutto: number;
  waehrung: string;
  zahlungsart: string;
  kunde_id: number | null;
  kunde_vorname?: string;
  kunde_nachname?: string;
  notiz?: string;
  erstellt_von: string;
  erstellt_am: string;
  finalisiert_am?: string | null;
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

const ZAHLUNGSART_OPTIONEN = [
  { wert: "BAR", titel: "Bar" },
  { wert: "EC", titel: "EC" },
  { wert: "UEBERWEISUNG", titel: "Überweisung" },
];

const ZAHLUNGSART_ICON: Record<string, typeof Banknote> = {
  BAR: Banknote,
  EC: CreditCard,
  UEBERWEISUNG: Landmark,
};

export default function KasseView({ admin }: AnsichtProps) {
  const toast = useToast();

  const [positionen, setPositionen] = useState<Position[]>([]);
  const [zahlungsart, setZahlungsart] = useState("BAR");
  const [kundeId, setKundeId] = useState<number | null>(null);
  const [kunden, setKunden] = useState<KundeOpt[]>([]);
  const [rechnungen, setRechnungen] = useState<RechnungOpt[]>([]);
  const [rechnungId, setRechnungId] = useState<number | null>(null);

  const [artikelSuche, setArtikelSuche] = useState("");
  const [artikelTreffer, setArtikelTreffer] = useState<Artikel[]>([]);

  const [tse, setTse] = useState<TseStatus | null>(null);
  const [vorgaenge, setVorgaenge] = useState<KassenVorgang[]>([]);
  const [kassensturz, setKassensturz] = useState<KassensturzStatus | null>(null);
  const [kassensturzOffen, setKassensturzOffen] = useState(false);
  const [gezaehlt, setGezaehlt] = useState("");
  const [lade, setLade] = useState(false);

  // Eintrags-Maske (aus dem Kassenbuch mergen): Einnahmen/Ausgaben direkt an der Kasse.
  const [eintragDatum, setEintragDatum] = useState(() => new Date().toISOString().slice(0, 10));
  const [eintragBetrag, setEintragBetrag] = useState("");
  const [eintragEmpfaenger, setEintragEmpfaenger] = useState("");
  const [eintragZweck, setEintragZweck] = useState("");
  const [eintragLaeuft, setEintragLaeuft] = useState(false);

  const laden = useCallback(() => {
    Promise.all([
      api<TseStatus>("/api/kasse/tse/status"),
      api<KassenVorgang[]>("/api/kasse/vorgang"),
      api<Array<Record<string, unknown>>>("/api/kunden"),
      api<KassensturzStatus>("/api/kasse/kassensturz"),
    ])
      .then(([t, v, k, ks]) => {
        setTse(t);
        setVorgaenge(v);
        setKassensturz(ks);
        setKunden(
          k.map((x) => ({
            id: Number(x.id),
            name: `${String(x.vorname ?? "")} ${String(x.nachname ?? "")}`.trim(),
          })),
        );
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Laden fehlgeschlagen.", true));
  }, [toast]);

  useEffect(laden, [laden]);

  // Artikelsuche (entprellt).
  useEffect(() => {
    const begriff = artikelSuche.trim();
    if (begriff.length < 2) {
      setArtikelTreffer([]);
      return;
    }
    let lebt = true;
    const t = window.setTimeout(() => {
      api<Artikel[]>(`/api/lager/artikel?suche=${encodeURIComponent(begriff)}`)
        .then((a) => {
          if (lebt) setArtikelTreffer(a);
        })
        .catch(() => {
          if (lebt) setArtikelTreffer([]);
        });
    }, 250);
    return () => {
      lebt = false;
      window.clearTimeout(t);
    };
  }, [artikelSuche]);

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

  const netto = positionen.reduce((s, p) => s + p.menge * p.einzelpreis, 0);
  const ust = positionen.reduce((s, p) => s + p.menge * p.einzelpreis * (p.ustSatz / 100), 0);
  const brutto = netto + ust;

  function artikelHinzufuegen(a: Artikel) {
    setPositionen((ps) => [
      ...ps,
      {
        artikel_id: a.id,
        bezeichnung: a.bezeichnung,
        menge: 1,
        einzelpreis: a.verkaufspreis,
        ustSatz: a.ust_satz,
      },
    ]);
    setArtikelSuche("");
    setArtikelTreffer([]);
  }

  function positionFrei() {
    setPositionen((ps) => [
      ...ps,
      { artikel_id: null, bezeichnung: "", menge: 1, einzelpreis: 0, ustSatz: 19 },
    ]);
  }

  function positionAendern(i: number, feld: keyof Position, wert: unknown) {
    setPositionen((ps) => ps.map((p, idx) => (idx === i ? { ...p, [feld]: wert } : p)));
  }

  function positionEntfernen(i: number) {
    setPositionen((ps) => ps.filter((_, idx) => idx !== i));
  }

  async function abschliessen() {
    if (positionen.length === 0) {
      toast("Bitte mindestens eine Position erfassen.", true);
      return;
    }
    if (positionen.some((p) => !p.bezeichnung.trim())) {
      toast("Jede Position braucht eine Bezeichnung.", true);
      return;
    }
    setLade(true);
    try {
      const anlage = await api<{ id: number }>("/api/kasse/vorgang", "POST", {
        kunde_id: kundeId ?? undefined,
        rechnung_id: rechnungId ?? undefined,
        positionen: positionen.map((p) => ({
          artikel_id: p.artikel_id ?? undefined,
          bezeichnung: p.bezeichnung,
          menge: p.menge,
          einzelpreis: p.einzelpreis,
          ustSatz: p.ustSatz,
        })),
        zahlungen: [{ art: zahlungsart, betrag: Math.round(brutto * 100) / 100 }],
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
      setPositionen([]);
      setKundeId(null);
      setRechnungId(null);
      setZahlungsart("BAR");
      laden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Abschluss fehlgeschlagen.", true);
    } finally {
      setLade(false);
    }
  }

  async function abbrechen(id: number) {
    try {
      await api(`/api/kasse/vorgang/${id}/abbrechen`, "POST", {});
      toast(`Vorgang #${id} abgebrochen.`, false);
      laden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Abbrechen fehlgeschlagen.", true);
    }
  }

  async function storniere(id: number) {
    try {
      const res = await api<{ tseTransaktionsnummer: string }>(
        `/api/kasse/vorgang/${id}/stornieren`,
        "POST",
        {},
      );
      toast(
        `Vorgang #${id} storniert — Umkehrung TSE-signiert (Transaktion ${res.tseTransaktionsnummer}).`,
        false,
      );
      laden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Storno fehlgeschlagen.", true);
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
        einzelpreis: r.netto,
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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight">Kasse</h2>
          <p className="text-[13px] text-muted">
            Verkauf mit TSE-Absicherung — jede Zahlung wird signiert, bevor sie gilt.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {admin && (
            <Button icon={Landmark} onClick={() => setKassensturzOffen(true)} variante="sekundaer">
              Kassensturz
            </Button>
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
              <span>{tse.meldung}</span>
              {!tse.zertifiziert && (
                <span className="rounded-full bg-surface-soft px-1.5 py-0.5 text-[10.5px] text-muted">
                  nicht zertifiziert
                </span>
              )}
            </div>
          )}
        </div>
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
          {/* Artikelsuche */}
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              className={cx(eingabeKlasse, "pl-9")}
              placeholder="Artikel suchen (SKU oder Bezeichnung) …"
              value={artikelSuche}
              onChange={(e) => setArtikelSuche(e.target.value)}
            />
            {artikelTreffer.length > 0 && (
              <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-white/10 bg-surface shadow-pop">
                {artikelTreffer.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => artikelHinzufuegen(a)}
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

          {/* Positionen */}
          {positionen.length > 0 && (
            <div className="mt-3 overflow-hidden rounded-xl border border-white/8">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-white/8 text-left text-[11px] uppercase tracking-wider text-muted">
                    <th className="px-2 py-1.5">Bezeichnung</th>
                    <th className="w-16 px-2 py-1.5">Menge</th>
                    <th className="w-24 px-2 py-1.5">Einzelpreis</th>
                    <th className="w-20 px-2 py-1.5">USt</th>
                    <th className="w-24 px-2 py-1.5 text-right">Summe</th>
                    <th className="w-8 px-2 py-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {positionen.map((p, i) => (
                    <tr key={i} className="border-b border-white/5 last:border-0">
                      <td className="px-2 py-1">
                        <input
                          className={cx(eingabeKlasse, "px-2 py-1 text-[13px]")}
                          value={p.bezeichnung}
                          placeholder="Bezeichnung"
                          onChange={(e) => positionAendern(i, "bezeichnung", e.target.value)}
                        />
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
                      <td className="px-2 py-1">
                        <select
                          className={cx(eingabeKlasse, "px-2 py-1 text-[13px]")}
                          value={p.ustSatz}
                          onChange={(e) => positionAendern(i, "ustSatz", Number(e.target.value))}
                        >
                          <option value={19}>19%</option>
                          <option value={7}>7%</option>
                          <option value={5}>5%</option>
                          <option value={0}>0%</option>
                        </select>
                      </td>
                      <td className="px-2 py-1 text-right font-semibold tabular-nums">
                        {money(p.menge * p.einzelpreis * (1 + p.ustSatz / 100))}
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

          {/* Zahlungsart + Kunde + Aktionen */}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Segmented
              optionen={ZAHLUNGSART_OPTIONEN}
              wert={zahlungsart}
              onWaehle={setZahlungsart}
              ariaLabel="Zahlungsart"
            />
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
            <div className="flex-1" />
            <Button icon={ReceiptText} onClick={abschliessen} lade={lade}>
              Kassieren &amp; signieren
            </Button>
          </div>
          {zahlungsart === "EC" && (
            <p className="mt-2 text-[12px] text-muted">
              EC: Die Kasse schickt den Betrag an das Zahlungsterminal. Ist das Terminal
              offline, bleibt der Verkauf buchbar (manuelle EC-Erfassung).
            </p>
          )}
        </Karte>
      )}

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

      {/* ---- Heutige Vorgänge ---- */}
      <Karte
        titel={
          <span className="flex items-center gap-2">
            <ReceiptText size={15} className="text-accent" /> Kassen-Vorgänge
          </span>
        }
      >
        {!tse && vorgaenge.length === 0 ? (
          <Skeleton anzahl={3} />
        ) : vorgaenge.length === 0 ? (
          <Leerzustand
            icon={ReceiptText}
            titel="Keine Kassen-Vorgänge"
            text="Sobald du einen Verkauf abschließt, erscheint er hier."
          />
        ) : (
          <ul className="divide-y divide-line">
            {vorgaenge.map((v) => {
              const Icon = ZAHLUNGSART_ICON[v.zahlungsart] ?? Banknote;
              const kunde =
                v.kunde_vorname || v.kunde_nachname
                  ? `${v.kunde_vorname ?? ""} ${v.kunde_nachname ?? ""}`.trim()
                  : "Anonym";
              return (
                <li key={v.id} className="flex items-center gap-3 py-2.5">
                  <Icon size={16} className="flex-none text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] text-ink">
                      Verkauf #{v.id} · {kunde}
                    </span>
                    <span className="block text-[12px] text-muted">
                      {datum(v.erstellt_am)} · {v.erstellt_von}
                    </span>
                  </span>
                  <StatusPill status={v.status} />
                  <span className="flex-none text-[14px] font-semibold tabular-nums">
                    {money(v.brutto)}
                  </span>
                  {v.status === "ABGESCHLOSSEN" && (
                    <a
                      href={`/api/druck/kasse/${v.id}/pdf`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Kassenbeleg"
                      title="Kassenbeleg (PDF)"
                      className="flex-none rounded-full p-1.5 text-muted hover:bg-surface-soft hover:text-accent"
                    >
                      <Printer size={15} />
                    </a>
                  )}
                  {admin && v.status === "ABGESCHLOSSEN" && (
                    <button
                      onClick={() => storniere(v.id)}
                      aria-label="Vorgang stornieren"
                      title="Vollstorno (Umkehrung buchen)"
                      className="flex-none rounded-full p-1.5 text-muted hover:bg-surface-soft hover:text-amber"
                    >
                      <RotateCcw size={15} />
                    </button>
                  )}
                  {admin && (v.status === "OFFEN" || v.status === "TSE_GESTARTET") && (
                    <button
                      onClick={() => abbrechen(v.id)}
                      aria-label="Vorgang abbrechen"
                      title="Vorgang abbrechen"
                      className="flex-none rounded-full p-1.5 text-muted hover:bg-surface-soft hover:text-danger"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Karte>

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