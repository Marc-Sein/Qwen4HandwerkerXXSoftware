/** Kasse (Kassenmaske) — Verkauf mit TSE-Absicherung (KassenSichV). */
import { useCallback, useEffect, useState } from "react";
import {
  Banknote,
  BarChart3,
  CreditCard,
  Download,
  FileText,
  Landmark,
  Plus,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import { api } from "../api";
import { datum, money, zeit } from "../format";
import {
  Button,
  Dialog,
  Feld,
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
  brutto: number;
  zahlungsstatus: string;
}

interface Tagesabschluss {
  von: string;
  bis: string;
  vorgaenge: number;
  netto: number;
  ust: number;
  brutto: number;
  jeZahlungsart: Array<{ art: string; anzahl: number; summe: number }>;
  abgebrochen: number;
  abgebrochenSumme: number;
  storniert: number;
  storniertSumme: number;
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

interface ElsterMeldedaten {
  systemart: string;
  anzahlSysteme: number;
  kassenSeriennummer: string;
  tseAnbieter: string;
  tseSeriennummer: string;
  tseZertifiziert: boolean;
  anschaffungDatum: string;
  ausserbetriebnahmeDatum: string;
  hinweis: string;
}

interface DsfinvBestand {
  von: string;
  bis: string;
  anzahlVorgaenge: number;
  summeBrutto: number;
  anzahlTseAbgeschlossen: number;
  anzahlAusfall: number;
  anzahlStorniert: number;
  tseVollstaendig: boolean;
}

interface AusfallZeitraum {
  id: number;
  ausfallBeginn: string;
  ausfallEnde: string | null;
  grund: string;
  meldung: string;
  anzahlBetroffeneVorgaenge: number;
  manuell: boolean;
  offen: boolean;
}

const ZAHLUNGSART_OPTIONEN = [
  { wert: "BAR", titel: "Bar" },
  { wert: "EC", titel: "EC" },
  { wert: "UEBERWEISUNG", titel: "Überweisung" },
];

const ZAHUNGSART_TITEL: Record<string, string> = {
  BAR: "Bar",
  EC: "EC",
  UEBERWEISUNG: "Überweisung",
  SONSTIG: "Sonstige",
};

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
  const [tagesabschluss, setTagesabschluss] = useState<Tagesabschluss | null>(null);
  const [kassensturz, setKassensturz] = useState<KassensturzStatus | null>(null);
  const [elster, setElster] = useState<ElsterMeldedaten | null>(null);
  const [ausfallZeiträume, setAusfallZeiträume] = useState<AusfallZeitraum[]>([]);
  const [gezaehlt, setGezaehlt] = useState("");
  const [lade, setLade] = useState(false);

  const [dsfinvOffen, setDsfinvOffen] = useState(false);
  const [dsfinvVon, setDsfinvVon] = useState("");
  const [dsfinvBis, setDsfinvBis] = useState("");
  const [dsfinvBestand, setDsfinvBestand] = useState<DsfinvBestand | null>(null);
  const [dsfinvBestandLade, setDsfinvBestandLade] = useState(false);

  const laden = useCallback(() => {
    Promise.all([
      api<TseStatus>("/api/kasse/tse/status"),
      api<KassenVorgang[]>("/api/kasse/vorgang"),
      api<Array<Record<string, unknown>>>("/api/kunden"),
      api<Tagesabschluss>("/api/kasse/tagesabschluss"),
      api<KassensturzStatus>("/api/kasse/kassensturz"),
      api<ElsterMeldedaten>("/api/kasse/elster-meldedaten"),
      api<AusfallZeitraum[]>("/api/kasse/ausfall/zeiträume"),
    ])
      .then(([t, v, k, ta, ks, el, az]) => {
        setTse(t);
        setVorgaenge(v);
        setTagesabschluss(ta);
        setKassensturz(ks);
        setElster(el);
        setAusfallZeiträume(az);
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

  function dsfinvMonatszeitraum(): { von: string; bis: string } {
    const jetzt = new Date();
    const von = `${jetzt.getFullYear()}-${String(jetzt.getMonth() + 1).padStart(2, "0")}-01`;
    const bis = jetzt.toISOString().slice(0, 10);
    return { von, bis };
  }

  function oeffneDsfinvDialog() {
    const { von, bis } = dsfinvMonatszeitraum();
    setDsfinvVon(von);
    setDsfinvBis(bis);
    setDsfinvBestand(null);
    setDsfinvOffen(true);
  }

  async function pruefeDsfinvBestand() {
    if (!dsfinvVon || !dsfinvBis) {
      toast("Bitte Zeitraum waehlen.", true);
      return;
    }
    setDsfinvBestandLade(true);
    try {
      const b = await api<DsfinvBestand>(
        `/api/kasse/dsfinvk/bestand?von=${encodeURIComponent(dsfinvVon)}&bis=${encodeURIComponent(dsfinvBis)}`,
      );
      setDsfinvBestand(b);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Datenbestand-Pruefung fehlgeschlagen.", true);
    } finally {
      setDsfinvBestandLade(false);
    }
  }

  function exportiereDsfinv() {
    const von = dsfinvVon || dsfinvMonatszeitraum().von;
    const bis = dsfinvBis || dsfinvMonatszeitraum().bis;
    window.open(`/api/kasse/dsfinvk?von=${von}&bis=${bis}`, "_blank");
    toast(`DSFinV-K-Export ${von} bis ${bis} gestartet — im Audit-Log protokolliert.`, false);
    setDsfinvOffen(false);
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
                onChange={(e) => setRechnungId(e.target.value ? Number(e.target.value) : null)}
                title="Offene Rechnung dieses Kunden zur Kasse tragen"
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

      {/* ---- Tagesabschluss (heute, Plan 1.9) ---- */}
      {admin && tagesabschluss && (
        <Karte
          titel={
            <span className="flex items-center gap-2">
              <BarChart3 size={15} className="text-accent" /> Tagesabschluss (heute)
            </span>
          }
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2">
              <div className="text-[11px] text-muted">Vorgänge</div>
              <div className="text-[18px] font-semibold tabular-nums">{tagesabschluss.vorgaenge}</div>
            </div>
            <div className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2">
              <div className="text-[11px] text-muted">Netto</div>
              <div className="text-[18px] font-semibold tabular-nums">{money(tagesabschluss.netto)}</div>
            </div>
            <div className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2">
              <div className="text-[11px] text-muted">USt</div>
              <div className="text-[18px] font-semibold tabular-nums">{money(tagesabschluss.ust)}</div>
            </div>
            <div className="rounded-xl border border-accent/30 bg-accent-soft px-3 py-2">
              <div className="text-[11px] text-muted">Brutto</div>
              <div className="text-[18px] font-semibold tabular-nums">{money(tagesabschluss.brutto)}</div>
            </div>
          </div>
          <table className="mt-3 w-full text-[13px]">
            <thead>
              <tr className="border-b border-white/8 text-left text-[11px] uppercase tracking-wider text-muted">
                <th className="px-2 py-1.5">Zahlungsart</th>
                <th className="w-20 px-2 py-1.5 text-right">Anzahl</th>
                <th className="w-28 px-2 py-1.5 text-right">Summe</th>
              </tr>
            </thead>
            <tbody>
              {tagesabschluss.jeZahlungsart.map((z) => (
                <tr key={z.art} className="border-b border-white/5 last:border-0">
                  <td className="px-2 py-1.5">{ZAHUNGSART_TITEL[z.art] ?? z.art}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{z.anzahl}</td>
                  <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{money(z.summe)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(tagesabschluss.abgebrochen > 0 || tagesabschluss.storniert > 0) && (
            <p className="mt-2 text-[12px] text-muted">
              Abgebrochen: {tagesabschluss.abgebrochen} ({money(tagesabschluss.abgebrochenSumme)})
              {" · "}
              Storniert: {tagesabschluss.storniert} ({money(tagesabschluss.storniertSumme)})
            </p>
          )}
          <div className="mt-3">
            <Button icon={Download} onClick={oeffneDsfinvDialog} variante="sekundaer">
              DSFinV-K-Export
            </Button>
          </div>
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

      {/* ---- Kassensturz (Plan 3.3) ---- */}
      {admin && kassensturz && (
        <Karte
          titel={
            <span className="flex items-center gap-2">
              <Landmark size={15} className="text-accent" /> Kassensturz
            </span>
          }
        >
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
        </Karte>
      )}

      {/* ---- ELSTER-Meldedaten (Plan 4.3, § 146a Abs. 4 AO) ---- */}
      {admin && elster && (
        <Karte
          titel={
            <span className="flex items-center gap-2">
              <FileText size={15} className="text-accent" /> ELSTER-Meldedaten
            </span>
          }
        >
          <dl className="grid grid-cols-1 gap-2 text-[13px] sm:grid-cols-2">
            <div className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2">
              <dt className="text-[11px] text-muted">Systemart</dt>
              <dd className="text-ink">{elster.systemart}</dd>
            </div>
            <div className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2">
              <dt className="text-[11px] text-muted">Anzahl Systeme</dt>
              <dd className="text-ink tabular-nums">{elster.anzahlSysteme}</dd>
            </div>
            <div className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2">
              <dt className="text-[11px] text-muted">Kassen-Seriennummer</dt>
              <dd className="text-ink">{elster.kassenSeriennummer}</dd>
            </div>
            <div className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2">
              <dt className="text-[11px] text-muted">TSE</dt>
              <dd className="text-ink">
                {elster.tseAnbieter}
                {elster.tseZertifiziert ? " (zertifiziert)" : " (nicht zertifiziert)"}
              </dd>
            </div>
            <div className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2 sm:col-span-2">
              <dt className="text-[11px] text-muted">TSE-Seriennummer</dt>
              <dd className="text-ink">{elster.tseSeriennummer}</dd>
            </div>
            <div className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2">
              <dt className="text-[11px] text-muted">Anschaffung</dt>
              <dd className="text-ink">{elster.anschaffungDatum}</dd>
            </div>
            <div className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2">
              <dt className="text-[11px] text-muted">Außerbetriebnahme</dt>
              <dd className="text-ink">{elster.ausserbetriebnahmeDatum}</dd>
            </div>
          </dl>
          <p className="mt-3 text-[12px] text-muted">{elster.hinweis}</p>
        </Karte>
      )}

      {/* ---- Ausfall-Zeiträume (Plan 2.5, BMF-Vorgaben) ---- */}
      {ausfallZeiträume.length > 0 && (
        <Karte
          titel={
            <span className="flex items-center gap-2">
              <WifiOff size={15} className="text-amber" /> Ausfall-Zeiträume (TSE)
            </span>
          }
        >
          <p className="text-[13px] text-muted">
            Zeiträume, in denen die TSE nicht erreichbar war — dokumentiert
            nach BMF-Vorgaben (GoBD: kein Löschen).
          </p>
          <ul className="mt-3 space-y-2">
            {ausfallZeiträume.map((z) => (
              <li key={z.id} className="rounded-xl border border-white/8 bg-surface-soft px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] text-ink tabular-nums">
                    {datum(z.ausfallBeginn)} {zeit(z.ausfallBeginn)}
                    {z.offen ? " — laufend" : ` bis ${datum(z.ausfallEnde)} ${zeit(z.ausfallEnde)}`}
                  </span>
                  <StatusPill status={z.offen ? "OFFEN" : "ABGESCHLOSSEN"} />
                </div>
                <p className="mt-1 text-[12px] text-muted">
                  {z.anzahlBetroffeneVorgaenge} betroffene Vorgänge
                  {z.meldung ? ` — ${z.meldung}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </Karte>
      )}

      {/* ---- DSFinV-K Exportdialog (Plan 4.2) ---- */}
      <Dialog offen={dsfinvOffen} onSchliessen={() => setDsfinvOffen(false)} titel="DSFinV-K-Export">
        <p className="text-[13px] text-muted">
          Zeitraum waehlen, Datenbestand pruefen und als XLSX exportieren.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <Feld label="Von">
            <input
              type="date"
              className={eingabeKlasse}
              value={dsfinvVon}
              onChange={(e) => setDsfinvVon(e.target.value)}
            />
          </Feld>
          <Feld label="Bis">
            <input
              type="date"
              className={eingabeKlasse}
              value={dsfinvBis}
              onChange={(e) => setDsfinvBis(e.target.value)}
            />
          </Feld>
        </div>
        <div className="mt-3">
          <Button icon={Search} onClick={pruefeDsfinvBestand} variante="sekundaer" lade={dsfinvBestandLade}>
            Datenbestand pruefen
          </Button>
        </div>
        {dsfinvBestand && (
          <div className="mt-4 rounded-xl border border-white/8 bg-surface-soft p-3">
            <p className="text-[13px] font-semibold text-ink">Datenbestand</p>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-[13px]">
              <div>
                <dt className="text-[11px] text-muted">Vorgaenge</dt>
                <dd className="text-ink tabular-nums">{dsfinvBestand.anzahlVorgaenge}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">Summe</dt>
                <dd className="text-ink tabular-nums">{money(dsfinvBestand.summeBrutto)}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">TSE</dt>
                <dd className="text-ink">
                  {dsfinvBestand.tseVollstaendig
                    ? "vollstaendig signiert"
                    : `${dsfinvBestand.anzahlTseAbgeschlossen}/${dsfinvBestand.anzahlVorgaenge} signiert`}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">Ausfall / Storno</dt>
                <dd className="text-ink tabular-nums">
                  {dsfinvBestand.anzahlAusfall} / {dsfinvBestand.anzahlStorniert}
                </dd>
              </div>
            </dl>
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variante="sekundaer" onClick={() => setDsfinvOffen(false)}>
            Abbrechen
          </Button>
          <Button icon={Download} onClick={exportiereDsfinv} variante="primaer">
            Exportieren
          </Button>
        </div>
      </Dialog>
    </div>
  );
}