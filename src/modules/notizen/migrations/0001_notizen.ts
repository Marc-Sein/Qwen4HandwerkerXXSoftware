/**
 * Modul "Notizen" — Migration 0001: Tabelle `notiz`.
 * text = Inhalt; kunde_id nullable = Bezug zum Kundenstamm; datum nullable =
 * Faelligkeitsdatum (Dashboard zeigt unerledigte Notizen ab heute); erledigt =
 * abgehakt.
 */
export const name = "0001_notizen";

export const sql = `
CREATE TABLE IF NOT EXISTS notiz (
  id {{AUTOINCREMENT}},
  text TEXT NOT NULL,
  kunde_id INTEGER NULL REFERENCES kunde(id),
  datum TEXT NULL,
  erledigt INTEGER NOT NULL DEFAULT 0,
  erstellt_von TEXT NOT NULL DEFAULT '',
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notiz_kunde ON notiz (kunde_id);
CREATE INDEX IF NOT EXISTS idx_notiz_erledigt ON notiz (erledigt);
`;