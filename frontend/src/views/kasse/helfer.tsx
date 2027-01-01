/** Kassen-Helfer: Positionen, ZahlFeld, USt- und Monats-Helfer. */
import { useState } from "react";
import { ladeBase64 } from "../../api";
import { parseDeutschZahl } from "../../format";
import { cx, eingabeKlasse } from "../../ui";

export interface Artikel {
  id: number;
  sku: string;
  bezeichnung: string;
  verkaufspreis: number;
  ust_satz: number;
  bestand: number;
}

export type ZeilenModus = "verkauf" | "ruecknahme" | "ausgabe";

export interface Position {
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
export function leerPosition(ustSatz = 19): Position {
  return { modus: "verkauf", artikel_id: null, bezeichnung: "", menge: 1, einzelpreis: 0, ustSatz };
}

/** Startzustand: sechs leere Zeilen, damit direkt sechs Artikel eingetragen
 *  werden koennen (Nutzer-Wunsch 29.12.2026). */
export const LEERE_ZEILEN = 6;
export function leerZeilen(ustSatz = 19): Position[] {
  return Array.from({ length: LEERE_ZEILEN }, () => leerPosition(ustSatz));
}

/** Zahlen-Eingabe (Nutzer-Wunsch 29.12.2026): Textfeld statt Number-Feld —
 *  keine Hoch/Runter-Pfeile ("ich klicke nicht 8099 mal, wenn ich 80,99
 *  eintrage"). Optional mit Nachkommastellen-Anzeige (deutsches Komma) und
 *  Suffix wie € dahinter. */
export function zahlAusText(t: string): number | null {
  const zahl = parseDeutschZahl(t.replaceAll("€", ""));
  return Number.isNaN(zahl) ? null : zahl;
}

export function ZahlFeld({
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
          "px-2 py-1 text-sm tabular-nums",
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
        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-sm text-muted">
          {suffix}
        </span>
      ) : null}
    </div>
  );
}

export function istVerkaufsZeile(p: Position): boolean {
  return p.modus === "verkauf" || p.modus === "ruecknahme";
}

/** Ruecknahme-Zeilen gehen negativ in den Beleg (Menge bleibt positiv,
 *  das Vorzeichen kommt vom Modus). */
export function vorzeichen(p: Position): number {
  return p.modus === "ruecknahme" ? -1 : 1;
}

/** Nur wirklich erfasste Zeilen zaehlen: leere Entwuerfe haben weder Text
 *  noch Preis (Menge steht auf 1 als Default und waere sonst ein Falsch-Positiv). */
export function echtPositionen(positionen: Position[]): Position[] {
  return positionen.filter((p) => p.bezeichnung.trim() !== "" || p.einzelpreis > 0);
}

export const MODUS_LABEL: Record<ZeilenModus, string> = {
  verkauf: "Verkauf",
  ruecknahme: "Ruecknahme",
  ausgabe: "Ausgabe",
};

export interface TseStatus {
  anbieter: string;
  zertifiziert: boolean;
  erreichbar: boolean;
  meldung: string;
  seriennummer?: string;
}

export interface KundeOpt {
  id: number;
  name: string;
  /** Kundennummer (z. B. "K-0001") — darf im Suchfeld getippt werden. */
  nummer: string;
}

export interface RechnungOpt {
  id: number;
  nummer: string;
  netto: number;
  ust: number;
  brutto: number;
  kundeId: number;
  kundeName: string;
}

export interface KassensturzStatus {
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

export interface DsfinvBestand {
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
export function monatLabel(monat: string): string {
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
export async function ladePdfBytes(url: string): Promise<Uint8Array> {
  const b64 = await ladeBase64(url);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

