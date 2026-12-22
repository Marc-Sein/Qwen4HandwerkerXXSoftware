/**
 * Modul "Kalender" — eigene Migration (Plan Kap. 5: Termin-Tabelle).
 * Ampelsystem: farbe ist abgeleiteter Zustand (ROT => GELB => GRUEN),
 * wird ausschließlich durch Events gesetzt, nie von Hand.
 */
export const name = "0001_kalender";

export const sql = `
CREATE TABLE IF NOT EXISTS termin (
  id {{AUTOINCREMENT}},
  kunde_id INTEGER NOT NULL REFERENCES kunde(id),
  titel TEXT NOT NULL,
  beschreibung TEXT NOT NULL DEFAULT '',
  beginn TEXT NOT NULL,
  ende TEXT NOT NULL,
  ort_adresse TEXT NOT NULL DEFAULT '',
  farbe TEXT NOT NULL DEFAULT 'ROT' CHECK (farbe IN ('ROT', 'GELB', 'GRUEN')),
  status TEXT NOT NULL DEFAULT 'OFFEN' CHECK (status IN ('OFFEN', 'ABGESCHLOSSEN', 'ABGESAGT')),
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_termin_beginn ON termin (beginn);
CREATE INDEX IF NOT EXISTS idx_termin_kunde ON termin (kunde_id);
`;
