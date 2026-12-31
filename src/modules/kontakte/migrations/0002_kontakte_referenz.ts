/**
 * Modul "Kontakte" — Migration 0002: Referenz-Feld an der Karte.
 * Fuer Lieferanten-Kundennummern / Vertragsnummern aus den alten
 * Procurator-Adressdaten (Nutzer-Wunsch 30.12.2026: Vertragsnummern
 * sollen bei den Kontaktdaten mitwandern). Freitext.
 */
export const name = "0002_kontakte_referenz";

export const sql = `
ALTER TABLE kontaktkarte ADD COLUMN referenz TEXT NOT NULL DEFAULT '';
`;