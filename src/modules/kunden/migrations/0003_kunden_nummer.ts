/**
 * Modul "Kunden" — Kundennummer (K-0001 aufwärts) für Briefbögen und Rechnungen.
 */
export const name = "0003_kunden_nummer";

export const sql = `ALTER TABLE kunde ADD COLUMN nummer TEXT NOT NULL DEFAULT '';`;