/**
 * Modul "Kunden" — Migration 0002: interne Bemerkungsfelder + VIP-Markierung.
 * Die Buchhalter-Infos (Umsatz/Bezahlt/Offen) sind Aggregat-Subqueries in der
 * Abfrage, keine eigenen Spalten.
 */
export const name = "0002_kunden_bemerkungen_vip";

export const sql = `
ALTER TABLE kunde ADD COLUMN bemerkung_1 TEXT NOT NULL DEFAULT '';
ALTER TABLE kunde ADD COLUMN bemerkung_2 TEXT NOT NULL DEFAULT '';
ALTER TABLE kunde ADD COLUMN bemerkung_3 TEXT NOT NULL DEFAULT '';
ALTER TABLE kunde ADD COLUMN vip INTEGER NOT NULL DEFAULT 0;
`;