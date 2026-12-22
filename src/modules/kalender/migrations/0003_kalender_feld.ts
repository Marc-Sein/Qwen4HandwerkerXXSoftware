/**
 * Modul "Kalender" — Außendienst am Handy (Plan-Erweiterung):
 * Zeiterfassung pro Termin (eine Zeile pro Zeitstart, beendet = null solange
 * die Zeit läuft) und Notizen zur Rechnungsvorbereitung (Material,
 * Beschreibung, Sonstiges).
 */
export const name = "0003_kalender_feld";

export const sql = `
CREATE TABLE IF NOT EXISTS zeit_eintrag (
  id {{AUTOINCREMENT}},
  termin_id INTEGER NOT NULL REFERENCES termin(id),
  begunn TEXT NOT NULL,
  beendet TEXT,
  notiz TEXT NOT NULL DEFAULT '',
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_zeit_termin ON zeit_eintrag (termin_id);

CREATE TABLE IF NOT EXISTS termin_notiz (
  id {{AUTOINCREMENT}},
  termin_id INTEGER NOT NULL REFERENCES termin(id),
  art TEXT NOT NULL CHECK (art IN ('MATERIAL', 'BESCHREIBUNG', 'SONSTIGES')),
  text TEXT NOT NULL,
  preis REAL,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notiz_termin ON termin_notiz (termin_id);
`;