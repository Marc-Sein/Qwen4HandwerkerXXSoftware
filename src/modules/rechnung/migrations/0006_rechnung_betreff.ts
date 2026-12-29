/**
 * Modul "Rechnung" — eigener Betreff (3-5 Woerter) auf Rechnung und
 * Angebot; leer bedeutet: automatisch aus Position 1 (Nutzer-Wunsch
 * 29.12.2026).
 */
export const name = "0006_rechnung_betreff";

export const sql = `
ALTER TABLE rechnung ADD COLUMN betreff TEXT NOT NULL DEFAULT '';
ALTER TABLE angebot ADD COLUMN betreff TEXT NOT NULL DEFAULT '';
`;