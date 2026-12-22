/**
 * Modul "Buchhaltung" — eigene Migration (Plan Kap. 5: Zahlung + ZahlungsZuordnung m:n).
 * Zahlungen werden importiert (Kontoauszug-CSV); die Zuordnung zu Rechnungen ist
 * n:m (Teilzahlungen, Sammelzahlungen) und wird per Abgleich-Engine vorbereitet.
 */
export const name = "0001_buchhaltung";

export const sql = `
CREATE TABLE IF NOT EXISTS zahlung (
  id {{AUTOINCREMENT}},
  externe_id TEXT,
  buchungsdatum TEXT NOT NULL,
  empfaenger TEXT NOT NULL DEFAULT '',
  zweck TEXT NOT NULL DEFAULT '',
  betrag REAL NOT NULL,
  importlauf TEXT,
  erstellt_am TEXT NOT NULL,
  erstellt_von TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_zahlung_buchungsdatum ON zahlung (buchungsdatum);

CREATE TABLE IF NOT EXISTS zahlung_zuordnung (
  id {{AUTOINCREMENT}},
  zahlung_id INTEGER NOT NULL REFERENCES zahlung(id) ON DELETE CASCADE,
  rechnung_id INTEGER NOT NULL REFERENCES rechnung(id),
  betrag REAL NOT NULL,
  art TEXT NOT NULL CHECK (art IN ('AUTO', 'MANUELL')),
  bestaetigt INTEGER NOT NULL DEFAULT 0,
  bestaetigt_von TEXT,
  bestaetigt_am TEXT,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_zuordnung_zahlung ON zahlung_zuordnung (zahlung_id);
CREATE INDEX IF NOT EXISTS idx_zuordnung_rechnung ON zahlung_zuordnung (rechnung_id);
`;
