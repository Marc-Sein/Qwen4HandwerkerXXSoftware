/**
 * Bestellungen: eine Bestellung je Lieferant (Text aus artikel.lieferant,
 * Kontakt-Kartei kann die Firma per Namen matchen). Positionen mit
 * Bestellmenge; Eingang bucht Lager-Bewegungen (EINGANG).
 */
export const name = "0004_lager_bestellungen";

export const sql = `
CREATE TABLE IF NOT EXISTS bestellung (
  id {{AUTOINCREMENT}},
  lieferant TEXT NOT NULL DEFAULT '',
  kontakt_id INTEGER,
  status TEXT NOT NULL DEFAULT 'OFFEN' CHECK (status IN ('OFFEN','EINGEGANGEN','ABGESAGT')),
  notiz TEXT NOT NULL DEFAULT '',
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bestellung_lieferant ON bestellung (lieferant);
CREATE INDEX IF NOT EXISTS idx_bestellung_status ON bestellung (status);

CREATE TABLE IF NOT EXISTS bestellung_position (
  id {{AUTOINCREMENT}},
  bestellung_id INTEGER NOT NULL REFERENCES bestellung(id),
  artikel_id INTEGER NOT NULL REFERENCES artikel(id),
  menge REAL NOT NULL,
  eingang_menge REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_bestellung_position_b ON bestellung_position (bestellung_id);
`;
