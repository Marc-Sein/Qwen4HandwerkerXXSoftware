/**
 * Modul "Kunden" — Migration 0004: USt-IdNr. (VUID) fuer B2B-Kennzeichnung.
 * Ein Kunde mit VUID ist ein Unternehmer (B2B); die Kennzeichnung fliesst in
 * Beleg/Rechnung (Plan Kap. 5, Kassen-Verkauf mit Rechnungsbezug).
 */
export const name = "0004_kunden_vuid";

export const sql = `ALTER TABLE kunde ADD COLUMN vuid TEXT NOT NULL DEFAULT '';`;