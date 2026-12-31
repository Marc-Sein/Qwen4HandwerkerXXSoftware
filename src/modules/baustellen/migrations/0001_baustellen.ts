/**
 * Baustellen-Einheit: eine Baustelle gehört zu einem Kunden, hat eigene
 * Adresse und wird über termin_baustelle mit Terminen verknüpft.
 * Rechnungen hängen über rechnung_termin an Terminen — damit ist die
 * Baustelle implizit über Termine mit Rechnungen verbunden (kein Schema-
 * Umbau nötig).
 */
export const name = "0001_baustellen";

export const sql = `
CREATE TABLE IF NOT EXISTS baustelle (
  id {{AUTOINCREMENT}},
  kunde_id INTEGER NOT NULL REFERENCES kunde(id),
  name TEXT NOT NULL,
  strasse TEXT NOT NULL DEFAULT '',
  plz TEXT NOT NULL DEFAULT '',
  ort TEXT NOT NULL DEFAULT '',
  notiz TEXT NOT NULL DEFAULT '',
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_baustelle_kunde ON baustelle (kunde_id);

CREATE TABLE IF NOT EXISTS termin_baustelle (
  termin_id INTEGER NOT NULL REFERENCES termin(id),
  baustelle_id INTEGER NOT NULL REFERENCES baustelle(id),
  PRIMARY KEY (termin_id, baustelle_id)
);
CREATE INDEX IF NOT EXISTS idx_termin_baustelle_b ON termin_baustelle (baustelle_id);
`;
