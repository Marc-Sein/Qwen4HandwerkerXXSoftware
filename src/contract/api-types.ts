/**
 * Gemeinsame API-Vertraege (reine Typen, keine Laufzeit): die Datenstrukturen,
 * die Backend und Frontend ueber die REST-Schnittstelle austauschen.
 *
 * Eine gemeinsame Quelle, damit beide Seiten nicht auseinanderdriften:
 *  - Das Frontend (frontend/src/views/types.ts) bezieht seine Entitaets-Typen
 *    hiervon (Re-Export) instead von einer lokalen Kopie.
 *  - Der Integrationstest test/contract.test.ts prueft, dass das Backend diese
 *    Formen tatsaechlich liefert (drift detection).
 */

export interface Kunde {
  id: number;
  nummer?: string;
  anrede?: string;
  vorname: string;
  nachname: string;
  strasse?: string;
  hsnummer?: string;
  plz?: string;
  ort?: string;
  telefon?: string;
  email?: string;
  notizen?: string;
  bemerkung_1?: string;
  bemerkung_2?: string;
  bemerkung_3?: string;
  vip?: number;
  vuid?: string;
}

export interface Termin {
  id: number;
  /** null = noch keine Kunden-Zuordnung (manuell per "Kunde vorschlagen"). */
  kunde_id: number | null;
  kunde_vorname?: string | null;
  kunde_nachname?: string | null;
  titel: string;
  beschreibung?: string;
  beginn: string;
  ende: string;
  ort_adresse?: string;
  farbe: "ROT" | "GELB" | "GRUEN";
  status: "OFFEN" | "ABGESCHLOSSEN" | "ABGESAGT";
}

export interface Rechnung {
  id: number;
  nummer: string | null;
  kunde_id: number;
  kunde_vorname?: string;
  kunde_nachname?: string;
  datum: string;
  leistung_datum?: string | null;
  faellig: string;
  status: string;
  druck_status?: string | null;
  zahlungsstatus: string;
  mahnstufe?: number;
  netto: number;
  ust: number;
  brutto: number;
  notiz?: string;
  ueberfaellig?: boolean;
}