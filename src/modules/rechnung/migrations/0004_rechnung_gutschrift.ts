/**
 * Modul "Rechnung" — Gutschriften (Korrekturen nach Finalisierung, GoBD).
 *
 * Eine finalisierte Rechnung wird nie editiert/geloescht; Korrekturen laufen
 * als Gutschrift (Plan Kap. 4.3: "Korrekturen laufen später über
 * Gutschriften"). Eigene Nummer aus dem Kernel-Nummern-Service (Praefix aus
 * Einstellungen, Standard "GS"), eigene Tabellen, Bezug zur Ursprungsrechnung:
 *
 * - art VOLL => Ursprungsrechnung wird STORNIERT (komplett gutgeschrieben).
 * - art TEIL => Ursprungsrechnung wird KORRIGIERT (Rest bleibt offen);
 *   weitere Gutschriften sind möglich.
 *
 * Die offene-Summe-Logik ("eine Quelle der Wahrheit") zieht finalisierte
 * Gutschriften überall ab: Buchhaltung-Abgleich, Zahlungsstatus, Mahnwesen,
 * Dashboard, Kunden-Salden, Steuer-Export (siehe Module).
 */
export const name = "0004_rechnung_gutschrift";

export const sql = `
CREATE TABLE IF NOT EXISTS gutschrift (
  id {{AUTOINCREMENT}},
  nummer TEXT UNIQUE,
  jahr INTEGER,
  rechnung_id INTEGER NOT NULL REFERENCES rechnung(id),
  kunde_id INTEGER NOT NULL REFERENCES kunde(id),
  datum TEXT NOT NULL,
  art TEXT NOT NULL DEFAULT 'TEIL' CHECK (art IN ('VOLL','TEIL')),
  status TEXT NOT NULL DEFAULT 'ENTWURF' CHECK (status IN ('ENTWURF','FINALISIERT')),
  begruendung TEXT NOT NULL DEFAULT '',
  notiz TEXT NOT NULL DEFAULT '',
  kunde_snapshot TEXT,
  firma_snapshot TEXT,
  netto REAL NOT NULL DEFAULT 0,
  ust REAL NOT NULL DEFAULT 0,
  brutto REAL NOT NULL DEFAULT 0,
  waehrung TEXT NOT NULL DEFAULT 'EUR',
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL,
  finalisiert_am TEXT
);
CREATE INDEX IF NOT EXISTS idx_gutschrift_rechnung ON gutschrift (rechnung_id);
CREATE INDEX IF NOT EXISTS idx_gutschrift_kunde ON gutschrift (kunde_id);
CREATE INDEX IF NOT EXISTS idx_gutschrift_status ON gutschrift (status);

CREATE TABLE IF NOT EXISTS gutschriftspost (
  id {{AUTOINCREMENT}},
  gutschrift_id INTEGER NOT NULL REFERENCES gutschrift(id) ON DELETE CASCADE,
  pos_nr INTEGER NOT NULL,
  beschreibung TEXT NOT NULL,
  menge REAL NOT NULL,
  einzelpreis REAL NOT NULL,
  ust_satz REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gutschriftspost_gutschrift ON gutschriftspost (gutschrift_id);
`;