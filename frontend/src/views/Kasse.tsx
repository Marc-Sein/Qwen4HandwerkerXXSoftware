/** Kasse — EINE Maske fuer alles (Nutzer-Wunsch 29.12.2026): jede Zeile ist
 *  umschaltbar zwischen Verkauf, Ruecknahme und Ausgabe. Ein Bezahlvorgang
 *  kann Verkauf + Ruecknahme (TSE-signiert) und Auslagen (Kassenbuch-Buchung)
 *  gleichzeitig regeln; negatives Total = Rueckerstattung an den Kunden.
 *  Rechnungsnummern lassen sich direkt in das Bezeichnungs-Feld tippen
 *  (Suche ueber alle Kunden). Kassensturz bleibt eigener Dialog. */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BarChart3,
  Banknote,
  Bitcoin,
  CalendarDays,
  CreditCard,
  Download,
  Landmark,
  Mail,
  Plus,
  Printer,
  Search,
  Send,
  ShoppingCart,
  Undo2,
  X,
} from "lucide-react";
import { api, ladeBase64 } from "../api";
import { datum, money } from "../format";
import {
  Button,
  Dialog,
  DruckauswahlDialog,
  Feld,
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

type ZeilenModus = "verkauf" | "ruecknahme" | "ausgabe";

interface Position {
  modus: ZeilenModus;
  artikel_id: number | null;
  bezeichnung: string;
  menge: number;
  einzelpreis: number;
  ustSatz: number;
}

/** Leere Position: Zeilen stehen immer bereit — das Bezeichnungs-Feld ist
 *  gleichzeitig Suche (Vorschläge zum Anklicken) und Eingabe (Freitext),
 *  Nutzer-Wunsch 29.12.2026. USt-Satz kommt aus den Einstellungen. */
function leerPosition(ustSatz = 19): Position {
  return { modus: "verkauf", artikel_id: null, bezeichnung: "", menge: 1, einzelpreis: 0, ustSatz };
}

/** Startzustand: sechs leere Zeilen, damit direkt sechs Artikel eingetragen
 *  werden koennen (Nutzer-Wunsch 29.12.2026). */
const LEERE_ZEILEN = 6;
function leerZeilen(ustSatz = 19): Position[] {
  return Array.from({ length: LEERE_ZEILEN }, () => leerPosition(ustSatz));
}

/** Zahlen-Eingabe (Nutzer-Wunsch 29.12.2026): Textfeld statt Number-Feld —
 *  keine Hoch/Runter-Pfeile ("ich klicke nicht 8099 mal, wenn ich 80,99
 *  eintrage"). Optional mit Nachkommastellen-Anzeige (deutsches Komma) und
 *  Suffix wie € dahinter. */
function zahlAusText(t: string): number | null {
  const roh = t.replaceAll("€", "").trim();
  if (roh === "") return null;
  const normiert =
    roh.includes(".") && roh.includes(",")
      ? roh.replaceAll(".", "").replace(",", ".")
      : roh.replace(",", ".");
  const zahl = Number(normiert);
  return Number.isNaN(zahl) ? null : zahl;
}

function ZahlFeld({
  wert,
  stellen,
  suffix,
  ausgabe,
  zentriert,
  onAendern,
}: {
  wert: number;
  /** Nachkommastellen in der Anzeige; ohne Angabe wird der Wert 1:1 gezeigt. */
  stellen?: number;
  /** Suffix hinter dem Feld, z. B. "€". */
  suffix?: string;
  ausgabe?: boolean;
  /** Wert mittig im Feld ausrichten (Nutzer-Wunsch 29.12.2026: Mengen-Spalte). */
  zentriert?: boolean;
  onAendern: (wert: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const anzeige =
    text ??
    (stellen !== undefined ? wert.toFixed(stellen).replace(".", ",") : String(wert));
  return (
    <div className="relative">
      <input
        className={cx(
          eingabeKlasse,
          "px-2 py-1 text-[13px] tabular-nums",
          suffix ? "pr-6" : undefined,
          zentriert ? "text-center" : undefined,
        )}
        type="text"
        inputMode="decimal"
        value={anzeige}
        onFocus={() => setText("")}
        onChange={(e) => {
          setText(e.target.value);
          const zahl = zahlAusText(e.target.value);
          if (zahl !== null) onAendern(zahl);
        }}
        onBlur={() => setText(null)}
        placeholder={ausgabe ? "z. B. 25,00" : undefined}
      />
      {suffix ? (
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[13px] text-muted">
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

/** Zeile gilt als befuellt, sobald irgend ein Feld Inhalt hat — dann wird
 *  die gesamte Schrift der Zeile schwarz (Nutzer-Wunsch 29.12.2026). */
function befuellt(p: Position): boolean {
  return p.bezeichnung.trim() !== "" || p.menge !== 1 || p.einzelpreis !== 0;
}

function istVerkaufsZeile(p: Position): boolean {
  return p.modus === "verkauf" || p.modus === "ruecknahme";
}

/** Ruecknahme-Zeilen gehen negativ in den Beleg (Menge bleibt positiv,
 *  das Vorzeichen kommt vom Modus). */
function vorzeichen(p: Position): number {
  return p.modus === "ruecknahme" ? -1 : 1;
}

/** Nur wirklich erfasste Zeilen zaehlen: leere Entwuerfe haben weder Text
 *  noch Preis (Menge steht auf 1 als Default und waere sonst ein Falsch-Positiv). */
function echtPositionen(positionen: Position[]): Position[] {
  return positionen.filter((p) => p.bezeichnung.trim() !== "" || p.einzelpreis > 0);
}

const MODUS_LABEL: Record<ZeilenModus, string> = {
  verkauf: "Verkauf",
  ruecknahme: "Ruecknahme",
  ausgabe: "Ausgabe",
};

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
  /** Kundennummer (z. B. "K-0001") — darf im Suchfeld getippt werden. */
  nummer: string;
}

interface RechnungOpt {
  id: number;
  nummer: string;
  netto: number;
  ust: number;
  brutto: number;
  kundeId: number;
  kundeName: string;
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

/** "2026-12" → "Dezember 2026" — für Titel und Betreffzeilen. */
function monatLabel(monat: string): string {
  const [jahr, m] = monat.split("-").map(Number);
  if (!jahr || !m || m < 1 || m > 12) return monat;
  return new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric" }).format(
    new Date(jahr, m - 1, 1),
  );
}

/** Zahlungsart wird im Abschluss-Popup gewaehlt (Bar/EC, Nutzer-Wunsch
 *  29.12.2026) — keine Vorauswahl mehr in der Maske. */

/** PDF-Endpunkt als Bytes laden — PDF.js rendert sie im Bon-Dialog auf ein
 *  Canvas (reine Render-Schicht; das Backend-PDF bleibt die einzige
 *  Dokumentenquelle fuer Drucken und E-Mail). */
async function ladePdfBytes(url: string): Promise<Uint8Array> {
  const b64 = await ladeBase64(url);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export default function KasseView({ admin }: AnsichtProps) {
  const toast = useToast();

  const [positionen, setPositionen] = useState<Position[]>(leerZeilen);
  const [abschlussOffen, setAbschlussOffen] = useState(false);
  /** Kassenbon-Dialog nach dem Kassieren: Vorgang-Id + dessen PDF-Bytes +
   *  E-Mail-Eingabe (Nutzer-Wunsch 29.12.2026). */
  const [bonVorgang, setBonVorgang] = useState<number | null>(null);
  const [bonPdfBytes, setBonPdfBytes] = useState<Uint8Array | null>(null);
  const bonCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bonBoxRef = useRef<HTMLDivElement | null>(null);
  const [bonMailOffen, setBonMailOffen] = useState(false);
  const [bonMailAn, setBonMailAn] = useState("");
  const [bonMailLade, setBonMailLade] = useState(false);
  const [bonDruckLade, setBonDruckLade] = useState(false);

  /** Beim Oeffnen des Bon-Dialogs die Beleg-PDF-Bytes des Vorgangs laden;
   *  PDF.js macht daraus das Bild im Dialog (eine Dokumentenquelle). */
  useEffect(() => {
    if (bonVorgang === null) return;
    let cancelled = false;
    ladePdfBytes(`/api/druck/kasse/${bonVorgang}/pdf`)
      .then((bytes) => {
        if (cancelled) return;
        setBonPdfBytes(bytes);
      })
      .catch(() => toast("Kassenbeleg konnte nicht geladen werden.", true));
    return () => {
      cancelled = true;
      setBonPdfBytes(null);
    };
  }, [bonVorgang]);

  /** Beleg per PDF.js auf ein Canvas rendern (Berater-Empfehlung 29.12.2026:
   *  kein nativer PDFium-Viewer, keine grauen Balken). proportional in den
   *  Container einpassen und zentrieren; devicePixelRatio fuer scharfe Pixels
   *  auf hochauflösenden Bildschirmen; bei Fenster-Groessen-Aenderung neu
   *  rendern. */
  useEffect(() => {
    const canvas = bonCanvasRef.current;
    const box = bonBoxRef.current;
    if (canvas === null || box === null || bonPdfBytes === null) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    const zeichne = async () => {
      renderTask?.cancel();
      const pdfjs = await import("pdfjs-dist");
      if (pdfjs.GlobalWorkerOptions.workerSrc === "") {
        const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
        // Cache-Buster: ein alter SW-Cache darf den Worker nie mit falschem
        // MIME ausspielen; die Query umgeht jede caches.match-Flaeche.
        pdfjs.GlobalWorkerOptions.workerSrc = `${worker.default}?v=6.5.438`;
      }
      const task = pdfjs.getDocument({ data: bonPdfBytes.slice() });
      const doc = await task.promise;
      if (cancelled) {
        await task.destroy();
        return;
      }
      const page = await doc.getPage(1);
      if (cancelled) {
        await task.destroy();
        return;
      }
      const einheiten = page.getViewport({ scale: 1 });
      const dpr = window.devicePixelRatio || 1;
      const cssScale = Math.min(
        box.clientWidth / einheiten.width,
        box.clientHeight / einheiten.height,
      );
      const viewport = page.getViewport({ scale: cssScale * dpr });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      canvas.style.width = `${Math.round(viewport.width / dpr)}px`;
      canvas.style.height = `${Math.round(viewport.height / dpr)}px`;
      renderTask = page.render({ canvas, viewport });
      await renderTask.promise;
      await task.destroy();
    };
    const onGroesseAendern = () => {
      void zeichne();
    };
    window.addEventListener("resize", onGroesseAendern);
    void zeichne();
    return () => {
      cancelled = true;
      window.removeEventListener("resize", onGroesseAendern);
      renderTask?.cancel();
    };
  }, [bonPdfBytes]);
  const [kundeId, setKundeId] = useState<number | null>(null);
  const [kunden, setKunden] = useState<KundeOpt[]>([]);
  // Kunden-Auswahl als Suchfeld (Nutzer-Wunsch 29.12.2026): zeigt standardmaessig
  // "Anonym"; Reinklicken und Name oder Kundennummer tippen — keine Endlos-Liste.
  const [kundenText, setKundenText] = useState("");
  const [kundenOffen, setKundenOffen] = useState(false);
  /** Alle offenen Rechnungen (ueber alle Kunden) — fuer die Rechnungssuche
   *  beim Tippen der Nummer in das Bezeichnungs-Feld. */
  const [offeneRechnungen, setOffeneRechnungen] = useState<RechnungOpt[]>([]);
  const [rechnungId, setRechnungId] = useState<number | null>(null);

  // Combo im Bezeichnungs-Feld: Tippen zeigt Artikel- und Rechnungs-Vorschlaege.
  const [comboZeile, setComboZeile] = useState(0);
  const [comboOffen, setComboOffen] = useState(false);
  const [comboTreffer, setComboTreffer] = useState<Artikel[]>([]);
  const [comboRechnungen, setComboRechnungen] = useState<RechnungOpt[]>([]);

  const [tse, setTse] = useState<TseStatus | null>(null);
  const [kassensturz, setKassensturz] = useState<KassensturzStatus | null>(null);
  const [kassensturzOffen, setKassensturzOffen] = useState(false);
  const [gezaehlt, setGezaehlt] = useState("");
  const [lade, setLade] = useState(false);
  // USt-Standard aus den Einstellungen (Schluessel "ust_satz", Default 19).
  const [ustStandard, setUstStandard] = useState(19);

  // Monatsende (frueher im Kassenbuch) — Kassenbuch-PDF per E-Mail/Drucker.
  const [steuerberaterEmail, setSteuerberaterEmail] = useState("");
  const [monatsOffen, setMonatsOffen] = useState(false);
  const [monat, setMonat] = useState(() => new Date().toISOString().slice(0, 7));
  const [versandLade, setVersandLade] = useState(false);

  // DSFinV-K-Export (frueher im Kassenbuch) — Monatsabschluss / Finanzamt.
  const [dsfinvOffen, setDsfinvOffen] = useState(false);
  const [dsfinvVon, setDsfinvVon] = useState("");
  const [dsfinvBis, setDsfinvBis] = useState("");
  const [dsfinvBestand, setDsfinvBestand] = useState<DsfinvBestand | null>(null);
  const [dsfinvBestandLade, setDsfinvBestandLade] = useState(false);

  const laden = useCallback(() => {
    Promise.all([
      api<TseStatus>("/api/kasse/tse/status"),
      api<Array<Record<string, unknown>>>("/api/kunden"),
      api<KassensturzStatus>("/api/kasse/kassensturz"),
      api<Record<string, string>>("/api/einstellungen"),
      api<Array<Record<string, unknown>>>("/api/rechnungen?offen=1"),
    ])
      .then(([t, k, ks, einst, offen]) => {
        setTse(t);
        setKassensturz(ks);
        setKunden(
          k.map((x) => ({
            id: Number(x.id),
            name: `${String(x.vorname ?? "")} ${String(x.nachname ?? "")}`.trim(),
            nummer: String(x.nummer ?? ""),
          })),
        );
        setOffeneRechnungen(
          offen.map((x) => ({
            id: Number(x.id),
            nummer: String(x.nummer ?? ""),
            netto: Number(x.netto ?? 0),
            ust: Number(x.ust ?? 0),
            brutto: Number(x.brutto ?? 0),
            kundeId: Number(x.kunde_id ?? 0),
            kundeName: `${String(x.kunde_vorname ?? "")} ${String(x.kunde_nachname ?? "")}`.trim(),
          })),
        );
        const roh = Number(einst?.ust_satz);
        const satz = [19, 7, 5, 0].includes(roh) ? roh : 19;
        setUstStandard(satz);
        setSteuerberaterEmail(String(einst?.steuerberater_email ?? "").trim());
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

  // Vorschlaege beim Tippen in das Bezeichnungs-Feld: Artikel (Async aus dem
  // Lager) + offene Rechnungen ueber alle Kunden (clientseitig nach Nummer).
  const tippeText = positionen[comboZeile]?.bezeichnung ?? "";
  useEffect(() => {
    if (!comboOffen) return;
    const begriff = tippeText.trim();
    if (begriff.length < 2) {
      setComboTreffer([]);
      setComboRechnungen([]);
      return;
    }
    const unten = begriff.toLowerCase();
    setComboRechnungen(
      offeneRechnungen.filter((r) => r.nummer.toLowerCase().includes(unten)).slice(0, 5),
    );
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
  }, [tippeText, comboOffen, offeneRechnungen]);

  const verkaufsZeilen = positionen.filter((p) => istVerkaufsZeile(p) && echtPositionen([p]).length > 0);
  const ausgabeZeilen = positionen.filter((p) => p.modus === "ausgabe" && echtPositionen([p]).length > 0);

  const netto = verkaufsZeilen.reduce(
    (s, p) => s + (vorzeichen(p) * p.menge * p.einzelpreis) / (1 + p.ustSatz / 100),
    0,
  );
  const ust = verkaufsZeilen.reduce(
    (s, p) => s + vorzeichen(p) * (p.menge * p.einzelpreis - (p.menge * p.einzelpreis) / (1 + p.ustSatz / 100)),
    0,
  );
  const brutto = verkaufsZeilen.reduce((s, p) => s + vorzeichen(p) * p.menge * p.einzelpreis, 0);
  const ausgabenSumme = ausgabeZeilen.reduce((s, p) => s + p.einzelpreis, 0);

  function vorschlagWaehle(a: Artikel) {
    setPositionen((ps) =>
      ps.map((p, idx) =>
        idx === comboZeile
          ? {
              ...p,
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
    setComboRechnungen([]);
  }

  /** Rechnungsnummer-getippt: Zeile mit dem Rechnungsbetrag fuellen und
   *  Kunde/Rechnung verknuepfen (Nutzer-Wunsch 29.12.2026). */
  function rechnungWaehleR(r: RechnungOpt) {
    setPositionen((ps) =>
      ps.map((p, idx) =>
        idx === comboZeile
          ? {
              modus: p.modus === "ausgabe" ? "verkauf" : p.modus,
              artikel_id: null,
              bezeichnung: `Rechnung ${r.nummer} — Barzahlung im Laden`,
              menge: 1,
              einzelpreis: r.brutto,
              ustSatz: r.netto > 0 ? Math.round((r.ust / r.netto) * 10000) / 100 : 0,
            }
          : p,
      ),
    );
    setKundeId(r.kundeId);
    setRechnungId(r.id);
    setComboOffen(false);
    setComboTreffer([]);
    setComboRechnungen([]);
  }

  function positionFrei() {
    setPositionen((ps) => [
      ...ps,
      { modus: "verkauf", artikel_id: null, bezeichnung: "", menge: 1, einzelpreis: 0, ustSatz: ustStandard },
    ]);
  }

  function positionAendern(i: number, feld: keyof Position, wert: unknown) {
    setPositionen((ps) => ps.map((p, idx) => (idx === i ? { ...p, [feld]: wert } : p)));
  }

  /** Zeilentyp pro Zeile wechseln: Verkauf -> Ruecknahme -> Ausgabe -> ...
   *  (Nutzer-Wunsch 29.12.2026: Ruecknahme + Kauf in einem Beleg). */
  function modusWechsel(i: number) {
    setPositionen((ps) =>
      ps.map((p, idx) =>
        idx === i
          ? { ...p, modus: p.modus === "verkauf" ? "ruecknahme" : p.modus === "ruecknahme" ? "ausgabe" : "verkauf" }
          : p,
      ),
    );
  }

  function positionEntfernen(i: number) {
    setPositionen((ps) => {
      const naechste = ps.filter((_, idx) => idx !== i);
      return naechste.length > 0 ? naechste : leerZeilen();
    });
    setComboOffen(false);
  }

  /** Pruefung und oeffnet das Abschluss-Popup. */
  function abschlussOeffnen() {
    const echt = echtPositionen(positionen);
    if (echt.length === 0) {
      toast("Bitte mindestens eine Position erfassen.", true);
      return;
    }
    if (verkaufsZeilen.some((p) => !p.bezeichnung.trim())) {
      toast("Jede Verkaufs-/Ruecknahme-Zeile braucht eine Bezeichnung.", true);
      return;
    }
    if (ausgabeZeilen.some((p) => !p.bezeichnung.trim())) {
      toast("Jede Ausgabe-Zeile braucht einen Zweck.", true);
      return;
    }
    if (ausgabeZeilen.some((p) => p.einzelpreis <= 0)) {
      toast("Jede Ausgabe-Zeile braucht einen Betrag ueber 0.", true);
      return;
    }
    setAbschlussOffen(true);
  }

  /** Abschluss aus dem Popup: Verkaufs- + Ruecknahme-Zeilen als signierter
   *  Vorgang (Bar/EC), Ausgabe-Zeilen als Kassenbuch-Buchungen — ein Klick.
   *  art === null: nur Ausgaben buchen (kein Verkauf, kein TSE). */
  async function finalize(art: "BAR" | "EC" | null) {
    const echt = echtPositionen(positionen);
    const verkaufs = echt.filter(istVerkaufsZeile);
    const ausgaben = echt.filter((p) => p.modus === "ausgabe");
    if (verkaufsZeilen.length === 0 && ausgabeZeilen.length === 0) return;
    setLade(true);
    try {
      const meldungen: string[] = [];
      if (verkaufs.length > 0 && art !== null) {
        const anlage = await api<{ id: number }>("/api/kasse/vorgang", "POST", {
          kunde_id: kundeId ?? undefined,
          rechnung_id: rechnungId ?? undefined,
          positionen: verkaufs.map((p) => ({
            artikel_id: p.artikel_id ?? undefined,
            bezeichnung: p.bezeichnung,
            menge: p.menge,
            // Eingabe ist brutto (inkl. USt); das Backend rechnet netto/ust/
            // brutto — hier zurueckrechnen. Ruecknahme-Zeilen negativ.
            einzelpreis: (vorzeichen(p) * p.einzelpreis) / (1 + p.ustSatz / 100),
            ustSatz: p.ustSatz,
          })),
          zahlungen: [{ art, betrag: Math.round(brutto * 100) / 100 }],
        });
        const sluss = await api<{ status: string; transaktionsnummer: string }>(
          `/api/kasse/vorgang/${anlage.id}/abschliessen`,
          "POST",
          {},
        );
        meldungen.push(`Vorgang #${anlage.id} signiert — TSE-Transaktion ${sluss.transaktionsnummer}.`);
        // Bon-Dialog mit dem Beleg-PDF oeffnen (Nutzer-Wunsch 29.12.2026).
        setBonVorgang(anlage.id);
      }
      for (const a of ausgaben) {
        await api("/api/kassenbuch", "POST", {
          buchungsdatum: new Date().toISOString().slice(0, 10),
          betrag: -Math.abs(a.einzelpreis),
          zweck: a.bezeichnung,
        });
      }
      if (ausgaben.length > 0) {
        meldungen.push(`${ausgaben.length} Ausgabe(n) aus der Kasse gebucht.`);
      }
      toast(meldungen.join(" "), false);
      setAbschlussOffen(false);
      setPositionen(leerZeilen(ustStandard));
      setComboOffen(false);
      setComboTreffer([]);
      setComboRechnungen([]);
      setKundeId(null);
      setRechnungId(null);
      laden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Abschluss fehlgeschlagen.", true);
    } finally {
      setLade(false);
    }
  }

  /** Kassenbeleg auf Papier: Backend-Druckziel, wie im Kassenbuch. */
  async function bonDrucken() {
    if (bonVorgang === null) return;
    setBonDruckLade(true);
    try {
      const r = await api<{ ok: boolean; meldung: string }>(
        `/api/druck/kasse/${bonVorgang}/drucken`,
        "POST",
        {},
      );
      toast(
        r.ok ? `Kassenbeleg an Drucker übergeben: ${r.meldung}` : `Drucken fehlgeschlagen: ${r.meldung}`,
        !r.ok,
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : "Drucken fehlgeschlagen.", true);
    } finally {
      setBonDruckLade(false);
    }
  }

  /** Kassenbeleg als PDF-Anhang per E-Mail — ueber das vorhandene Sendungs-System. */
  async function bonMailSenden() {
    if (bonVorgang === null) return;
    const an = bonMailAn.trim();
    if (!an) {
      toast("Bitte eine E-Mail-Adresse eingeben.", true);
      return;
    }
    setBonMailLade(true);
    try {
      const pdfBase64 = await ladeBase64(`/api/druck/kasse/${bonVorgang}/pdf`);
      const s = await api<{ id: number }>("/api/email/sendungen", "POST", {
        an,
        betreff: `Kassenbeleg zum Vorgang #${bonVorgang}`,
        body: "Ihr Kassenbeleg im Anhang.",
      });
      await api(`/api/email/sendungen/${s.id}/senden`, "POST", {
        anhaenge: [{ dateiname: `Kassenbeleg_${bonVorgang}.pdf`, base64: pdfBase64 }],
      });
      toast(`Kassenbeleg per E-Mail an ${an} gesendet.`);
      setBonMailOffen(false);
      setBonMailAn("");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Versand fehlgeschlagen.", true);
    } finally {
      setBonMailLade(false);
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

  /** Monatsende: Kassenbuch (PDF) UND DSFinV-K-Export (XLSX) per E-Mail an den
   *  Steuerberater — beide als Anhaenge in einer Mail (Nutzer-Wunsch 29.12.2026:
   *  er soll jeden Monat beides bekommen). */
  async function monatsendePerEmail() {
    if (!steuerberaterEmail) {
      toast("Keine Steuerberater-E-Mail konfiguriert (Einstellungen → E-Mail).", true);
      return;
    }
    setVersandLade(true);
    try {
      const [jahr, m] = monat.split("-").map(Number);
      const von = `${monat}-01`;
      const bis = new Date(jahr, m, 0).toISOString().slice(0, 10); // letzter Tag des Monats
      const kassenbuchBase64 = await ladeBase64(`/api/kassenbuch/pdf?monat=${monat}`);
      const dsfinvBase64 = await ladeBase64(`/api/kasse/dsfinvk?von=${von}&bis=${bis}`);
      const betreff = `Kassenbuch ${monatLabel(monat)} inkl. DSFinV-K`;
      const s = await api<{ id: number }>("/api/email/sendungen", "POST", {
        an: steuerberaterEmail,
        betreff,
        body: "Kassenbuch und DSFinV-K-Export im Anhang.",
      });
      await api(`/api/email/sendungen/${s.id}/senden`, "POST", {
        anhaenge: [
          { dateiname: `Kassenbuch_${monat}.pdf`, base64: kassenbuchBase64 },
          { dateiname: `DSFinV-K_${monat}.xlsx`, base64: dsfinvBase64 },
        ],
      });
      toast(`Kassenbuch + DSFinV-K (${monatLabel(monat)}) per E-Mail an ${steuerberaterEmail} gesendet.`);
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

  const rueckerstattung = brutto < -0.005;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[12px] text-muted">
        Verkaufs- und Ruecknahme-Zeilen werden signiert (TSE); Ausgabe-Zeilen buchen Geld aus der
        Kasse ohne Signatur. Betraege werden inklusive USt (brutto) eingegeben — Netto und USt rechnet
        die Kasse automatisch daraus. Rechnung: Nummer einfach in das Bezeichnungsfeld tippen.
      </p>
      {/* Kunden-Auswahl als Suchfeld (Nutzer-Wunsch 29.12.2026, doppelt so gross
          wie das alte Dropdown): zeigt standardmaessig "Anonym", beim Reinklicken
          kann Name oder Kundennummer getippt werden. Daneben die
          Administrations-Knuepfe in gleicher Farbe. */}
      <div className="flex flex-wrap items-center justify-start gap-2">
        <div className="relative">
          <input
            type="text"
            aria-label="Kunde"
            placeholder="Anonym"
            value={kundenText}
            onFocus={() => {
              setKundenOffen(true);
              setKundenText("");
            }}
            onChange={(e) => {
              setKundenText(e.target.value);
              setKundenOffen(true);
            }}
            onBlur={() => {
              setKundenOffen(false);
              const k = kunden.find((x) => x.id === kundeId);
              setKundenText(k ? k.name : "");
            }}
            className="h-10 w-[17.5rem] rounded-xl border border-white/10 bg-surface-soft px-3 text-sm text-ink os-spring focus:border-accent focus:outline-none focus:ring-2 focus:ring-[color:var(--ring)]"
          />
          {kundenOffen && (
            <div className="absolute left-0 right-0 top-11 z-30 max-h-60 overflow-y-auto rounded-xl border border-white/10 bg-surface-soft shadow-lg">
              <button
                type="button"
                className={cx(
                  "block w-full px-3 py-2 text-left text-sm hover:bg-white/5",
                  kundeId === null ? "text-accent" : "text-muted",
                )}
                onMouseDown={() => {
                  setKundeId(null);
                  setKundenText("");
                  setKundenOffen(false);
                }}
              >
                Anonym (ohne Kunde)
              </button>
              {kunden
                .filter((k) => {
                  const t = kundenText.trim().toLowerCase();
                  if (!t) return true;
                  return k.name.toLowerCase().includes(t) || k.nummer.toLowerCase().includes(t);
                })
                .map((k) => (
                  <button
                    type="button"
                    key={k.id}
                    className="block w-full px-3 py-2 text-left text-sm hover:bg-white/5"
                    onMouseDown={() => {
                      setKundeId(k.id);
                      setKundenText(k.name);
                      setKundenOffen(false);
                    }}
                  >
                    {k.name}
                    {k.nummer ? (
                      <span className="ml-2 text-[11px] text-muted">{k.nummer}</span>
                    ) : null}
                  </button>
                ))}
            </div>
          )}
        </div>
        {admin && (
          <Button icon={Landmark} onClick={() => setKassensturzOffen(true)} variante="sekundaer">
            Kassensturz
          </Button>
        )}
        {admin && (
          <Button icon={CalendarDays} onClick={() => setMonatsOffen(true)} variante="sekundaer">
            Monatsende
          </Button>
        )}
        {admin && (
          <Button icon={BarChart3} onClick={oeffneDsfinvDialog} variante="sekundaer">
            DSFinV-K-Export
          </Button>
        )}
      </div>

      {/* ---- Kasse: Verkauf / Ruecknahme / Ausgabe pro Zeile ---- */}
      {admin && (
        <Karte
          titel={
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span className="font-semibold">Kasse —</span>
              <span className="inline-flex items-center gap-1">
                <ShoppingCart size={14} className="text-accent" /> Verkauf
              </span>
              <span className="text-muted">·</span>
              <span className="inline-flex items-center gap-1">
                <Undo2 size={14} className="text-danger" /> Ruecknahme
              </span>
              <span className="text-muted">·</span>
              <span className="inline-flex items-center gap-1">
                <Banknote size={14} className="text-amber" /> Ausgabe
              </span>
            </span>
          }
        >
          {/* Positionen — Bezeichnung = Suche + Eingabe in einem Feld; jede
              Zeile ueber den Umschalter-Button umschaltbar. */}
          {positionen.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-white/8">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-white/8 text-left text-[11px] uppercase tracking-wider text-muted">
                    <th className="w-8 px-2 py-1.5" />
                    <th className="px-2 py-1.5">Bezeichnung</th>
                    <th className="w-28 px-2 py-1.5 text-center">Menge</th>
                    <th className="w-28 px-2 py-1.5">Betrag Brutto</th>
                    <th className="w-12 px-2 py-1.5 text-center">USt</th>
                    <th className="w-32 px-2 py-1.5 text-center">Summe</th>
                    <th className="w-8 px-2 py-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {positionen.map((p, i) => (
                    <tr
                      key={i}
                      data-befuellt={befuellt(p) ? "1" : undefined}
                      className="border-b border-white/5 last:border-0"
                    >
                      <td className="px-1 py-1">
                        <button
                          type="button"
                          onClick={() => modusWechsel(i)}
                          aria-label={`Zeilentyp wechseln (aktuell: ${MODUS_LABEL[p.modus]})`}
                          title={`Zeile: ${MODUS_LABEL[p.modus]} — klicken wechselt Verkauf / Ruecknahme / Ausgabe`}
                          className={cx(
                            "rounded-lg p-1.5 os-spring hover:bg-surface-soft",
                            p.modus === "verkauf"
                              ? "text-accent"
                              : p.modus === "ruecknahme"
                                ? "text-danger"
                                : "text-amber",
                          )}
                        >
                          {p.modus === "verkauf" ? (
                            <ShoppingCart size={14} />
                          ) : p.modus === "ruecknahme" ? (
                            <Undo2 size={14} />
                          ) : (
                            <Banknote size={14} />
                          )}
                        </button>
                      </td>
                      <td className="px-2 py-1">
                        <div className="relative">
                          <input
                            className={cx(eingabeKlasse, "px-2 py-1 text-[13px]")}
                            value={p.bezeichnung}
                            placeholder={
                              p.modus === "ausgabe"
                                ? "Ausgabe — Zweck / Empfaenger (z. B. Kaffee, Baumarkt)"
                                : "Bezeichnung — tippen fuer Vorschlaege"
                            }
                            onFocus={() => setComboZeile(i)}
                            onChange={(e) => {
                              positionAendern(i, "bezeichnung", e.target.value);
                              setComboZeile(i);
                              setComboOffen(true);
                            }}
                            onBlur={() => window.setTimeout(() => setComboOffen(false), 150)}
                          />
                          {p.modus !== "ausgabe" && comboOffen && comboZeile === i && (comboTreffer.length > 0 || comboRechnungen.length > 0) && (
                            <div className="comboDrop absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-white/10 bg-surface shadow-pop">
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
                              {comboRechnungen.length > 0 && (
                                <>
                                  <p className="px-3 pb-1 pt-2 text-[11px] uppercase tracking-wider text-muted">
                                    Offene Rechnungen
                                  </p>
                                  {comboRechnungen.map((r) => (
                                    <button
                                      key={`rechnung-${r.id}`}
                                      onClick={() => rechnungWaehleR(r)}
                                      className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-surface-soft"
                                    >
                                      <span className="min-w-0">
                                        <span className="block truncate text-[13px] text-ink">{r.nummer}</span>
                                        <span className="block text-[11.5px] text-muted">{r.kundeName}</span>
                                      </span>
                                      <span className="flex-none text-[13px] font-semibold tabular-nums">
                                        {money(r.brutto)}
                                      </span>
                                    </button>
                                  ))}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-1">
                        {p.modus === "ausgabe" ? (
                          <span className="text-[13px] text-muted">—</span>
                        ) : (
                          <ZahlFeld
                            wert={p.menge}
                            zentriert
                            onAendern={(w) => positionAendern(i, "menge", w)}
                          />
                        )}
                      </td>
                      <td className="px-2 py-1">
                        <ZahlFeld
                          wert={p.einzelpreis}
                          stellen={2}
                          suffix="€"
                          ausgabe={p.modus === "ausgabe"}
                          onAendern={(w) => positionAendern(i, "einzelpreis", w)}
                        />
                      </td>
                      <td className="ustZelle px-2 py-1 text-center text-[13px] tabular-nums text-muted">
                        {p.modus === "ausgabe" ? "—" : `${p.ustSatz}%`}
                      </td>
                      <td className="px-2 text-center align-middle">
                        <span className="summeZelle inline-flex h-[37px] w-full items-center justify-center whitespace-nowrap rounded-xl px-2 text-[15px] font-semibold tabular-nums">
                          {p.modus === "ausgabe" ? (
                            <span className="text-amber">-{money(p.einzelpreis)}</span>
                          ) : (
                            <span className={vorzeichen(p) < 0 ? "text-danger" : undefined}>
                              {money(vorzeichen(p) * p.menge * p.einzelpreis)}
                            </span>
                          )}
                        </span>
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

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <Button icon={Plus} onClick={positionFrei} variante="sekundaer">
              Freie Position
            </Button>
            <div className="flex-1" />
            {/* Summen-Bereich mit starker Hierarchie (Nutzer-Empfehlung
                29.12.2026): Netto und USt in dezenter Hellgrau-Schrift mit
                normaler Staerke, Brutto in warmem Orange, groesser und fett.
                Trennlinien + mehr Abstand zwischen den Bereichen, keine
                hellen Hintergrundflaechen. Brutto steht als fixierte,
                zentrierte Flaeche genau unter der (jetzt mittigen) Summe-
                Spalte (Nutzer-Wunsch 29.12.2026: "mitversetzen"). */}
            <div className="mr-8 flex items-stretch gap-5">
              {ausgabenSumme > 0 ? (
                <>
                  <div className="text-right">
                    <div className="text-[10px] uppercase tracking-wider text-muted">
                      Ausgaben
                    </div>
                    <div className="text-[15px] font-normal tabular-nums text-amber">
                      -{money(ausgabenSumme)}
                    </div>
                  </div>
                  <div className="w-px self-stretch bg-white/10" aria-hidden="true" />
                </>
              ) : null}
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wider text-muted">Netto</div>
                <div className="text-[15px] font-normal tabular-nums text-[#aab8c8]">
                  {money(netto)}
                </div>
              </div>
              <div className="w-px self-stretch bg-white/10" aria-hidden="true" />
              <div className="text-right">
                <div className="text-[10px] uppercase tracking-wider text-muted">
                  USt. ({ustStandard} %)
                </div>
                <div className="text-[15px] font-normal tabular-nums text-[#aab8c8]">
                  {money(ust)}
                </div>
              </div>
              <div className="w-px self-stretch bg-white/10" aria-hidden="true" />
              <div className="w-40 text-center">
                <div className="text-[10px] uppercase tracking-wider text-muted">
                  Gesamt Brutto
                </div>
                <div className="text-[28px] font-bold leading-8 tabular-nums text-accent">
                  {money(brutto)}
                </div>
              </div>
            </div>
          </div>

          {/* Abschluss: Kassieren-Button exakt MITTIG (Nutzer-Wunsch 29.12.2026) —
              Geldschein-Symbol gross ganz links im Button, Bitcoin-Muenze
              (mit Kreismantel) groesser ganz rechts, Text groesser.
              TSE-Status links fest verankert als zwei eckige Farb-Balken
              (Nutzer-Wunsch 29.12.2026: ganz nach links). */}
          <div className="relative mt-3 flex items-center justify-center">
            <Button
              onClick={abschlussOeffnen}
              lade={lade}
              className="relative w-[15.5rem] text-[20px] font-semibold"
            >
              {/* Geldschein gross ganz links, Bitcoin-Muenze (mit Kreis) gross
                  ganz rechts — maximal gross, passt gerade in den 40px-Knopf. */}
              <span className="absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true">
                <Banknote size={28} />
              </span>
              Kassieren
              <span className="absolute right-3 top-1/2 -translate-y-1/2" aria-hidden="true">
                <span
                  className="inline-flex items-center justify-center rounded-full border-[1.5px] border-current"
                  style={{ width: 28, height: 28 }}
                >
                  <Bitcoin size={16} />
                </span>
              </span>
            </Button>
            {tse && (
              <div className="absolute left-0 flex items-center gap-2">
                <span className="text-[12px] text-muted">TSE:</span>
                {/* Zwei eckige Balken direkt nebeneinander: links Erreichbarkeit,
                    rechts Zertifizierung (Nutzer-Wunsch 29.12.2026). */}
                <div className="flex">
                  <div
                    title={tse.erreichbar ? "TSE: erreichbar" : "TSE: nicht erreichbar"}
                    aria-label={tse.erreichbar ? "TSE erreichbar" : "TSE nicht erreichbar"}
                    className={cx("h-3 w-5", tse.erreichbar ? "bg-success" : "bg-danger")}
                  />
                  <div
                    title={tse.zertifiziert ? "TSE: zertifiziert" : "TSE: nicht zertifiziert"}
                    aria-label={tse.zertifiziert ? "TSE zertifiziert" : "TSE nicht zertifiziert"}
                    className={cx("h-3 w-5", tse.zertifiziert ? "bg-success" : "bg-danger")}
                  />
                </div>
              </div>
            )}
          </div>
        </Karte>
      )}

      {/* ---- Abschluss-Popup: Uebersicht, Endpreis (auch negativ), Bar/EC ---- */}
      <Dialog
        offen={abschlussOffen}
        onSchliessen={() => setAbschlussOffen(false)}
        titel={verkaufsZeilen.length > 0 ? "Vorgang pruefen — Zahlungsart waehlen" : "Ausgaben buchen"}
        breite="sm:max-w-5xl"
      >
        {(() => {
          const echt = echtPositionen(positionen);
          const verkaufs = echt.filter(istVerkaufsZeile);
          const ausgaben = echt.filter((p) => p.modus === "ausgabe");
          return (
            <>
              {verkaufsZeilen.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-white/8">
                  <table className="w-full text-[15px]">
                    <thead>
                      <tr className="border-b border-white/8 text-left text-[11px] uppercase tracking-wider text-muted">
                        <th className="px-2 py-1.5">Bezeichnung</th>
                        <th className="w-16 px-2 py-1.5">Menge</th>
                        <th className="w-28 px-2 py-1.5">Betrag Brutto</th>
                        <th className="w-16 px-2 py-1.5">USt</th>
                        <th className="w-24 px-2 py-1.5 text-right">Summe</th>
                      </tr>
                    </thead>
                    <tbody>
                      {verkaufsZeilen.map((p, i) => (
                        <tr key={i} className="border-b border-white/5 last:border-0">
                          <td className="px-2 py-1.5">
                            {p.modus === "ruecknahme" ? "Ruecknahme: " : ""}
                            {p.bezeichnung}
                          </td>
                          <td className="px-2 py-1.5 tabular-nums">{p.menge}</td>
                          <td className="px-2 py-1.5 tabular-nums">{money(p.einzelpreis)}</td>
                          <td className="px-2 py-1.5">{p.ustSatz}%</td>
                          <td className="px-2 py-1.5 text-right font-semibold tabular-nums">
                            {money(vorzeichen(p) * p.menge * p.einzelpreis)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {ausgaben.length > 0 && (
                <ul className="mt-3 divide-y divide-line">
                  {ausgaben.map((a, i) => (
                    <li key={i} className="flex items-center gap-3 py-1.5 text-[13px]">
                      <span className="min-w-0 flex-1 truncate text-ink-soft">Ausgabe: {a.bezeichnung}</span>
                      <span className="flex-none font-semibold tabular-nums text-amber">-{money(a.einzelpreis)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {verkaufsZeilen.length > 0 && (
                <div className="mt-4 flex items-end justify-between gap-4 rounded-xl border border-white/10 bg-surface-soft px-4 py-3">
                  <div className="text-[12px] text-muted">
                    Netto {money(netto)} · USt {money(ust)}
                    {ausgaben.length > 0 ? ` · Ausgaben -${money(ausgabenSumme)}` : ""}
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] uppercase tracking-wider text-muted">
                      {rueckerstattung ? "Rueckerstattung an Kunde" : "Endpreis"}
                    </div>
                    <div className="text-[28px] font-semibold tabular-nums">
                      {money(rueckerstattung ? -brutto : brutto)}
                    </div>
                  </div>
                </div>
              )}
              {verkaufsZeilen.length > 0 ? (
                <div className="mt-5 flex items-center justify-between gap-6">
                  <Button icon={Banknote} onClick={() => finalize("BAR")} lade={lade} variante="primaer">
                    Bar
                  </Button>
                  <Button icon={CreditCard} onClick={() => finalize("EC")} lade={lade} variante="primaer">
                    EC
                  </Button>
                </div>
              ) : (
                <div className="mt-4 flex gap-2">
                  <Button icon={Banknote} onClick={() => finalize(null)} lade={lade} variante="primaer">
                    Ausgaben buchen
                  </Button>
                </div>
              )}
              <p className="mt-2 text-[12px] text-muted">
                Der Verkauf wird gebucht und signiert. Bei EC schickt die Kasse den Betrag an das
                Zahlungsterminal; ist es offline, bleibt der Verkauf manuell buchbar.
              </p>
            </>
          );
        })()}
      </Dialog>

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

      {/* Monatsende: Kassenbuch als PDF an den Steuerberater oder als Papier an den Drucker
          (Knopf neben Kassensturz; Logik aus dem Kassenbuch hierher gezogen). */}
      <DruckauswahlDialog
        offen={monatsOffen}
        onSchliessen={() => setMonatsOffen(false)}
        titel={`Kassenbuch ${monatLabel(monat)}`}
        text={
          <div className="flex flex-col gap-3">
            <p>
              Kassenbuch (PDF) und DSFinV-K-Export (XLSX) fuer diesen Monat — per E-Mail an{" "}
              {steuerberaterEmail || "(keine Steuerberater-E-Mail konfiguriert)"} senden (beide
              Anhänge in einer Mail) oder das Kassenbuch als Papier an den Drucker übergeben.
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

      {/* ---- DSFinV-K Exportdialog — Knopf neben Kassensturz (aus dem Kassenbuch hierher) ---- */}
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

      {/* ---- Kassenbon: der Beleg-PDF des abgeschlossenen Vorgangs, direkt
           nach dem Kassieren — Kunde kann ihn abfotografieren; Drucken geht
           aufs Papier (Backend-Druckziel), E-Mail verschickt das PDF. Ein
           Dokument aus dem Backend, keine zweite Render-Schicht. ---- */}
      <Dialog
        offen={bonVorgang !== null}
        onSchliessen={() => {
          setBonVorgang(null);
          setBonMailOffen(false);
          setBonMailAn("");
        }}
        titel="Kassenbon"
        breite="sm:max-w-3xl"
      >
        {bonVorgang !== null && (
          <div className="flex flex-col gap-3">
            {bonPdfBytes !== null ? (
              /* PDF.js rendert das Original-PDF auf ein Canvas — proportional
                 eingepasst und zentriert, ohne Viewer-Chrome; der Kunde kann
                 den Beleg am Bildschirm abfotografieren (Nutzer-Wunsch
                 29.12.2026 + Berater-Empfehlung). */
              <div
                ref={bonBoxRef}
                className="flex h-[70vh] w-full items-center justify-center overflow-hidden rounded-xl bg-white"
              >
                <canvas ref={bonCanvasRef} />
              </div>
            ) : (
              <div className="flex h-[70vh] items-center justify-center rounded-xl bg-white text-[13px] text-muted">
                Kassenbeleg wird geladen ...
              </div>
            )}
            <div className="flex items-center justify-between gap-4">
              <Button icon={Printer} onClick={bonDrucken} lade={bonDruckLade} variante="sekundaer">
                Drucken
              </Button>
              <Button icon={Mail} onClick={() => setBonMailOffen((o) => !o)} variante="sekundaer">
                E-Mail
              </Button>
            </div>
            {bonMailOffen && (
              <div className="flex items-end gap-2">
                <label className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-[11px] text-muted">E-Mail-Adresse</span>
                  <input
                    className={eingabeKlasse}
                    type="email"
                    value={bonMailAn}
                    onChange={(e) => setBonMailAn(e.target.value)}
                    placeholder="name@beispiel.de"
                  />
                </label>
                <Button icon={Send} onClick={bonMailSenden} lade={bonMailLade} variante="primaer">
                  Senden
                </Button>
              </div>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}