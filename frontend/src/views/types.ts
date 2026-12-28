import type { Benutzer } from "../api";

export interface AnsichtProps {
  benutzer: Benutzer;
  query: URLSearchParams;
  admin: boolean;
}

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
  kunde_id: number;
  kunde_vorname?: string;
  kunde_nachname?: string;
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