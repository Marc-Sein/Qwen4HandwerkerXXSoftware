/**
 * Modul "Rechnung" — Brief-Text der Rechnung (Plan RECHNUNGS-EDITOR):
 * Der Freitext-Brief, den der Nutzer als Geschäftsbrief schreibt.
 */
export const name = "0002_rechnung_brief";

export const sql = `ALTER TABLE rechnung ADD COLUMN brief TEXT NOT NULL DEFAULT '';`;