/**
 * Modul "Rechnung" — Angebote (Entscheidung 23.12.2026: Angebote leben im
 * Rechnungs-Modul, weil dasselbe Blatt geschrieben wird — "fast identisch").
 *
 * Eigene Tabellen (angebot/angebotspost/angebot_termin) halten die
 * Rechnung-Pipeline (GoBD-Statusflüsse, Buchhaltung, Mahnwesen, Export)
 * unveraendert. Die Verbindung Angebot -> Rechnung laeuft ueber
 * rechnung.angebot_id; das Angebot bekommt eine eigene Nummer aus dem
 * Kernel-Nummern-Service (Präfix aus Einstellungen, Standard "AN").
 */
export const name = "0003_rechnung_angebot";

export const sql = `
CREATE TABLE IF NOT EXISTS angebot (
  id {{AUTOINCREMENT}},
  nummer TEXT UNIQUE,
  jahr INTEGER,
  kunde_id INTEGER NOT NULL REFERENCES kunde(id),
  datum TEXT NOT NULL,
  gueltig_bis TEXT,
  status TEXT NOT NULL DEFAULT 'ENTWURF'
    CHECK (status IN ('ENTWURF','FINALISIERT','ANGENOMMEN','ABGELEHNT','UMGEWANDELT','STORNIERT')),
  kunde_snapshot TEXT,
  firma_snapshot TEXT,
  netto REAL NOT NULL DEFAULT 0,
  ust REAL NOT NULL DEFAULT 0,
  brutto REAL NOT NULL DEFAULT 0,
  waehrung TEXT NOT NULL DEFAULT 'EUR',
  notiz TEXT NOT NULL DEFAULT '',
  brief TEXT NOT NULL DEFAULT '',
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL,
  finalisiert_am TEXT
);
CREATE INDEX IF NOT EXISTS idx_angebot_kunde ON angebot (kunde_id);
CREATE INDEX IF NOT EXISTS idx_angebot_status ON angebot (status);

CREATE TABLE IF NOT EXISTS angebotspost (
  id {{AUTOINCREMENT}},
  angebot_id INTEGER NOT NULL REFERENCES angebot(id) ON DELETE CASCADE,
  pos_nr INTEGER NOT NULL,
  beschreibung TEXT NOT NULL,
  menge REAL NOT NULL,
  einzelpreis REAL NOT NULL,
  ust_satz REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_angebotspost_angebot ON angebotspost (angebot_id);

CREATE TABLE IF NOT EXISTS angebot_termin (
  angebot_id INTEGER NOT NULL REFERENCES angebot(id) ON DELETE CASCADE,
  termin_id INTEGER NOT NULL REFERENCES termin(id),
  PRIMARY KEY (angebot_id, termin_id)
);

ALTER TABLE rechnung ADD COLUMN angebot_id INTEGER REFERENCES angebot(id);
`;