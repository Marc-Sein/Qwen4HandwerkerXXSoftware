/**
 * Kassenbuch — Dokumentation der Kasse: Kassen-Vorgänge (Operationen),
 * Kassen-Journal (Barzahlungen), Tages- und Monatsabschluss sowie
 * DSFinV-K-Export. Einträge (Einnahme/Ausgabe) machst du in der Kasse.
 */
import { useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  Banknote,
  CalendarDays,
  CreditCard,
  Download,
  Landmark,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  Trash2,
  Wallet,
} from "lucide-react";
import { api, ladeBase64 } from "../api";
import { datum, money } from "../format";
import {
  Button,
  DruckauswahlDialog,
  Dialog,
  Feld,
  Karte,
  Leerzustand,
  Skeleton,
  StatusPill,
  eingabeKlasse,
  useToast,
} from "../ui";
import type { AnsichtProps } from "./types";

interface KassenEintrag {
  id: number;
  buchungsdatum: string;
  empfaenger: string;
  zweck: string;
  betrag: number;
  erstelltAm: string;
  zugeordnet: boolean;
  system?: boolean;
}

interface KassenAntwort {
  eintraege: KassenEintrag[];
  zusammenfassung: { einnahmen: number; ausgaben: number; saldo: number };
  kassenstand: number;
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
  positionen_zusammenfassung?: string;
}

const ZAHLUNGSART_ICON: Record<string, typeof Banknote> = {
  BAR: Banknote,
  EC: CreditCard,
  UEBERWEISUNG: Landmark,
};

const ZAHUNGSART_TITEL: Record<string, string> = {
  BAR: "Bar",
  EC: "EC",
  UEBERWEISUNG: "Überweisung",
  SONSTIG: "Sonstige",
};

/** "2026-12" → "Dezember 2026" — für Titel und Betreffzeilen. */
function monatLabel(monat: string): string {
  const [jahr, m] = monat.split("-").map(Number);
  if (!jahr || !m || m < 1 || m > 12) return monat;
  return new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric" }).format(
    new Date(jahr, m - 1, 1),
  );
}

export default function KassenbuchView({ admin }: AnsichtProps) {
  const [daten, setDaten] = useState<KassenAntwort | null>(null);
  const [tagesabschluss, setTagesabschluss] = useState<Tagesabschluss | null>(null);
  const [vorgaenge, setVorgaenge] = useState<KassenVorgang[] | null>(null);
  const toast = useToast();

  const [steuerberaterEmail, setSteuerberaterEmail] = useState("");
  const [monatsOffen, setMonatsOffen] = useState(false);
  const [monat, setMonat] = useState(() => new Date().toISOString().slice(0, 7));
  const [versandLade, setVersandLade] = useState(false);

  // DSFinV-K-Export (Monatsabschluss / Finanzamt).
  const [dsfinvOffen, setDsfinvOffen] = useState(false);
  const [dsfinvVon, setDsfinvVon] = useState("");
  const [dsfinvBis, setDsfinvBis] = useState("");
  const [dsfinvBestand, setDsfinvBestand] = useState<DsfinvBestand | null>(null);
  const [dsfinvBestandLade, setDsfinvBestandLade] = useState(false);

  const laden = useCallback(() => {
    Promise.all([
      api<KassenAntwort>("/api/kassenbuch"),
      api<Record<string, string>>("/api/einstellungen"),
      api<Tagesabschluss>("/api/kasse/tagesabschluss"),
      api<KassenVorgang[]>("/api/kasse/vorgang"),
    ])
      .then(([kassen, einst, ta, v]) => {
        setDaten(kassen);
        setSteuerberaterEmail(String(einst.steuerberater_email ?? "").trim());
        setTagesabschluss(ta);
        setVorgaenge(v);
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Laden fehlgeschlagen.", true));
  }, [toast]);

  useEffect(laden, [laden]);

  async function loeschen(id: number) {
    try {
      await api(`/api/kassenbuch/${id}`, "DELETE");
      laden();
      toast("Eintrag gelöscht.", false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Löschen fehlgeschlagen.", true);
    }
  }

  /** Vorgang stornieren (GoBD: Umkehrung als neuer Datensatz, TSE-signiert). */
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

  /** Offenen/laufenden Vorgang abbrechen. */
  async function abbrechen(id: number) {
    try {
      await api(`/api/kasse/vorgang/${id}/abbrechen`, "POST", {});
      toast(`Vorgang #${id} abgebrochen.`, false);
      laden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Abbrechen fehlgeschlagen.", true);
    }
  }

  /** Monatsende: Kassenbuch per E-Mail als PDF an den Steuerberater (mit Anhang). */
  async function monatsendePerEmail() {
    if (!steuerberaterEmail) {
      toast("Keine Steuerberater-E-Mail konfiguriert (Einstellungen → E-Mail).", true);
      return;
    }
    setVersandLade(true);
    try {
      const base64 = await ladeBase64(`/api/kassenbuch/pdf?monat=${monat}`);
      const betreff = `Kassenbuch ${monatLabel(monat)}`;
      const s = await api<{ id: number }>("/api/email/sendungen", "POST", {
        an: steuerberaterEmail,
        betreff,
        body: "Kassenbuch im Anhang.",
      });
      await api(`/api/email/sendungen/${s.id}/senden`, "POST", {
        anhaenge: [{ dateiname: `Kassenbuch_${monat}.pdf`, base64 }],
      });
      toast(`Kassenbuch ${monatLabel(monat)} per E-Mail an ${steuerberaterEmail} gesendet.`);
      setMonatsOffen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Versand fehlgeschlagen.", true);
    } finally {
      setVersandLade(false);
    }
  }

  /** Monatsende: Kassenbuch als Papier an den Drucker übergeben. */
  async function monatsendePapier() {
    setVersandLade(true);
    try {
      const r = await api<{ ok: boolean; meldung: string }>(
        `/api/kassenbuch/drucken?monat=${monat}`,
        "POST",
        {},
      );
      toast(r.ok ? `An Drucker übergeben: ${r.meldung}` : `Drucken fehlgeschlagen: ${r.meldung}`, !r.ok);
      setMonatsOffen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Drucken fehlgeschlagen.", true);
    } finally {
      setVersandLade(false);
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

  const s = daten?.zusammenfassung;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight">Kassenbuch</h2>
          <p className="text-[13px] text-muted">
            Dokumentation der Kasse — Kassen-Vorgänge (Operationen), Kassen-Journal
            (Barzahlungen), Tages- und Monatsabschluss, DSFinV-K-Export. Einträge
            (Einnahme/Ausgabe) machst du in der Kasse.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {admin && (
            <Button icon={BarChart3} onClick={oeffneDsfinvDialog} variante="sekundaer">
              DSFinV-K-Export
            </Button>
          )}
          <Button icon={CalendarDays} onClick={() => setMonatsOffen(true)}>
            Monatsende
          </Button>
        </div>
      </div>

      {/* ---- Tagesabschluss (heute) — aus der Kasse hierher gezogen ---- */}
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
        </Karte>
      )}

      {/* ---- Kassen-Vorgänge (Operationen der Kasse) — Dokumentation aus der Kasse hierher ---- */}
      <Karte
        titel={
          <span className="flex items-center gap-2">
            <ReceiptText size={15} className="text-accent" /> Kassen-Vorgänge
          </span>
        }
      >
        {!vorgaenge ? (
          <Skeleton anzahl={3} />
        ) : vorgaenge.length === 0 ? (
          <Leerzustand
            icon={ReceiptText}
            titel="Keine Kassen-Vorgänge"
            text="Sobald ein Verkauf an der Kasse abgeschlossen wird, erscheint er hier."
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
                      {v.positionen_zusammenfassung || `Verkauf #${v.id}`} · {kunde}
                    </span>
                    <span className="block text-[12px] text-muted">
                      Verkauf #{v.id} · {datum(v.erstellt_am)} · {v.erstellt_von}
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

      <Karte
        titel={
          <span className="flex items-center gap-2">
            <Wallet size={15} className="text-accent" /> Kassen-Journal (Barzahlungen)
          </span>
        }
      >
        {!daten ? (
          <Skeleton anzahl={3} />
        ) : daten.eintraege.length === 0 ? (
          <Leerzustand
            icon={Wallet}
            titel="Kassenbuch ist leer"
            text="Noch keine Barzahlungen erfasst."
          />
        ) : (
          <ul className="divide-y divide-line">
            {daten.eintraege.map((e) => (
              <li key={e.id} className="flex items-center gap-3 py-2.5">
                <span className="w-24 flex-none text-[13px] tabular-nums text-muted">{datum(e.buchungsdatum)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] text-ink">
                    {e.zweck || e.empfaenger || "Kassen-Eintrag"}
                  </span>
                  {e.empfaenger && e.zweck && (
                    <span className="block truncate text-[12px] text-muted">{e.empfaenger}</span>
                  )}
                </span>
                {e.zugeordnet && (
                  <span className="flex-none rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
                    zugeordnet
                  </span>
                )}
                <span
                  className={
                    e.betrag >= 0
                      ? "flex-none text-[14px] font-semibold tabular-nums text-success"
                      : "flex-none text-[14px] font-semibold tabular-nums text-danger"
                  }
                >
                  {e.betrag >= 0 ? "+" : "−"}
                  {money(Math.abs(e.betrag))}
                </span>
                {admin && !e.zugeordnet && !e.system && (
                  <button
                    onClick={() => loeschen(e.id)}
                    aria-label="Eintrag löschen"
                    title="Eintrag löschen (nur manuelle Einträge — Verkäufe/Korrekturen laufen über Storno)"
                    className="flex-none rounded-full p-1.5 text-muted hover:bg-surface-soft hover:text-danger"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Karte>

      {/* Monatsende: Kassenbuch als PDF an den Steuerberater oder als Papier an den Drucker. */}
      <DruckauswahlDialog
        offen={monatsOffen}
        onSchliessen={() => setMonatsOffen(false)}
        titel={`Kassenbuch ${monatLabel(monat)}`}
        text={
          <div className="flex flex-col gap-3">
            <p>
              Kassenbuch für diesen Monat — per E-Mail an{" "}
              {steuerberaterEmail || "(keine Steuerberater-E-Mail konfiguriert)"} senden oder als
              Papier an den Drucker übergeben.
            </p>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              Monat
              <input
                type="month"
                value={monat}
                onChange={(e) => setMonat(e.target.value)}
                className="rounded-xl border border-white/10 bg-surface-soft px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              />
            </label>
          </div>
        }
        lade={versandLade}
        onPdfEmail={monatsendePerEmail}
        onPapier={monatsendePapier}
      />

      {/* ---- DSFinV-K Exportdialog (Plan 4.2) — aus der Kasse hierher gezogen ---- */}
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