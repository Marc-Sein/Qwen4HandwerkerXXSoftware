/**
 * Modul "Rechnung" — Positionen koennen umgeschaltet werden zwischen
 * Arbeitsleistung (Arbeitszeit x Stundenlohn) und Lagerverkauf (Menge x
 * Einzelpreis); Art pro Zeile (Nutzer-Wunsch 29.12.2026).
 */
export const name = "0005_rechnung_post_art";

export const sql = `ALTER TABLE rechnungspost ADD COLUMN art TEXT NOT NULL DEFAULT 'MATERIAL';`;