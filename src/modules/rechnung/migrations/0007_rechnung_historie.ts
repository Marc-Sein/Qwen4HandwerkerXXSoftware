/**
 * Änderungs-Schutz Angebot → Rechnung: Beim Umwandeln wird ein
 * unveränderlicher Snapshot der Angebot-Positionen gespeichert.
 * Spätere Änderungen an der Rechnung sind damit gegen das Angebot
 * nachweisbar (Diff: geändert / hinzugefügt / entfernt).
 */
export const name = "0007_rechnung_historie";

export const sql = `
CREATE TABLE IF NOT EXISTS rechnung_historie (
  id {{AUTOINCREMENT}},
  rechnung_id INTEGER NOT NULL REFERENCES rechnung(id),
  angebot_id INTEGER,
  snapshot_json TEXT NOT NULL,
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rechnung_historie_r ON rechnung_historie (rechnung_id);
`;
