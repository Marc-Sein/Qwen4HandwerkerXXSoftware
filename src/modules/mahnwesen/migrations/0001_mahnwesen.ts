/**
 * Modul "Mahnwesen" — eigene Migration (Plan Kap. 4.6/12.5).
 * `mahnung` ist unveränderlich archiviert (GoBD): Text wird bei der
 * Erzeugung aus der Vorlage gerendert und eingefroren. `ueberfaellig_gemeldet_am`
 * merkt sich, ob ein RechnungUeberfaellig-Event schon gesendet wurde.
 */
export const name = "0001_mahnwesen";

export const sql = `
CREATE TABLE IF NOT EXISTS mahnung (
  id {{AUTOINCREMENT}},
  rechnung_id INTEGER NOT NULL REFERENCES rechnung(id),
  stufe INTEGER NOT NULL CHECK (stufe BETWEEN 1 AND 3),
  frist_ab TEXT NOT NULL,
  datum TEXT NOT NULL,
  text TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('VORGESCHLAGEN','BESTAETIGT','ERLEDIGT')),
  erstellt_am TEXT NOT NULL,
  erstellt_von TEXT NOT NULL,
  bestaetigt_am TEXT,
  bestaetigt_von TEXT,
  erledigt_am TEXT
);
CREATE INDEX IF NOT EXISTS idx_mahnung_rechnung ON mahnung (rechnung_id);
CREATE INDEX IF NOT EXISTS idx_mahnung_status ON mahnung (status);

CREATE TABLE IF NOT EXISTS druck_auftrag (
  id {{AUTOINCREMENT}},
  mahnung_id INTEGER NOT NULL REFERENCES mahnung(id),
  ziel TEXT NOT NULL DEFAULT 'DRUCKER',
  status TEXT NOT NULL CHECK (status IN ('WARTET','DRUCKEN','ERLEDIGT','FEHLER')),
  versuche INTEGER NOT NULL DEFAULT 0,
  erstellt_am TEXT NOT NULL,
  gedruckt_am TEXT
);
CREATE INDEX IF NOT EXISTS idx_druck_auftrag_status ON druck_auftrag (status);

ALTER TABLE rechnung ADD COLUMN ueberfaellig_gemeldet_am TEXT;
`;