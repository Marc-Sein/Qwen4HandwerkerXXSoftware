/**
 * Modul "Kontakte" — Migration 0001: Tabelle `kontaktkarte`.
 * Geschaeftskontakte (Vertreter, Industrie-Ansprechpartner, Transport-
 * unternehmen, Kollegen) — bewusst eigene Kartei, kein Fremdschluessel auf
 * kunde: der Kundenstamm bleibt unberuehrt (Nutzer-Entscheidung 29.12.2026).
 * foto_path = relativer Pfad unter data/uploads (Foto per Handy-Kamera).
 */
export const name = "0001_kontakte";

export const sql = `
CREATE TABLE IF NOT EXISTS kontaktkarte (
  id {{AUTOINCREMENT}},
  firma TEXT NOT NULL DEFAULT '',
  person TEXT NOT NULL DEFAULT '',
  telefon TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  strasse TEXT NOT NULL DEFAULT '',
  plz TEXT NOT NULL DEFAULT '',
  ort TEXT NOT NULL DEFAULT '',
  notiz TEXT NOT NULL DEFAULT '',
  foto_path TEXT NOT NULL DEFAULT '',
  erstellt_von TEXT NOT NULL DEFAULT '',
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kontaktkarte_firma ON kontaktkarte (firma);
CREATE INDEX IF NOT EXISTS idx_kontaktkarte_person ON kontaktkarte (person);
`;