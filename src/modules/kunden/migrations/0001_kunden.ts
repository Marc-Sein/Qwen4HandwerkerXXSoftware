/**
 * Modul "Kunden" — eigene Migration (Plan Kap. 3.3 & 5: Stammdaten/Kunden).
 * Bewusst ohne DELETE: Kunden werden von Terminen/Rechnungen referenziert.
 */
export const name = "0001_kunden";

export const sql = `
CREATE TABLE IF NOT EXISTS kunde (
  id {{AUTOINCREMENT}},
  anrede TEXT NOT NULL DEFAULT '',
  vorname TEXT NOT NULL DEFAULT '',
  nachname TEXT NOT NULL,
  strasse TEXT NOT NULL DEFAULT '',
  hsnummer TEXT NOT NULL DEFAULT '',
  plz TEXT NOT NULL DEFAULT '',
  ort TEXT NOT NULL DEFAULT '',
  telefon TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  notizen TEXT NOT NULL DEFAULT '',
  erstellt_am TEXT NOT NULL,
  erstellt_von TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kunde_nachname ON kunde (nachname);
`;
