/**
 * Modul "Kasse" — Kassen-Vorgänge mit TSE-Absicherung (KassenSichV).
 *
 * GoBD-orientiert: abgeschlossene Vorgänge werden nicht gelöscht, nur
 * storniert (neuer Vorgang mit Verweis). Jede TSE-Transaktion wird mit
 * ihren Rohdaten (Signatur, Signaturzähler, TSE-Antwort unverändert)
 * festgeschrieben — keine stillen Änderungen.
 */
export const name = "0001_kasse";

export const sql = `
CREATE TABLE IF NOT EXISTS kasse_vorgang (
  id {{AUTOINCREMENT}},
  uuid TEXT NOT NULL UNIQUE,
  benutzer_id INTEGER NOT NULL REFERENCES benutzer(id),
  kunde_id INTEGER REFERENCES kunde(id),
  status TEXT NOT NULL DEFAULT 'OFFEN' CHECK (status IN ('OFFEN','TSE_GESTARTET','ABGESCHLOSSEN','ABGEBROCHEN','STORNIERT')),
  netto REAL NOT NULL DEFAULT 0,
  ust REAL NOT NULL DEFAULT 0,
  brutto REAL NOT NULL DEFAULT 0,
  waehrung TEXT NOT NULL DEFAULT 'EUR',
  zahlungsart TEXT NOT NULL DEFAULT 'BAR' CHECK (zahlungsart IN ('BAR','EC','UEBERWEISUNG','SONSTIG')),
  notiz TEXT NOT NULL DEFAULT '',
  storniert_von_vorgang_id INTEGER REFERENCES kasse_vorgang(id),
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL,
  finalisiert_am TEXT,
  storniert_am TEXT
);
CREATE INDEX IF NOT EXISTS idx_kasse_vorgang_status ON kasse_vorgang (status);
CREATE INDEX IF NOT EXISTS idx_kasse_vorgang_kunde ON kasse_vorgang (kunde_id);

CREATE TABLE IF NOT EXISTS kasse_position (
  id {{AUTOINCREMENT}},
  vorgang_id INTEGER NOT NULL REFERENCES kasse_vorgang(id) ON DELETE CASCADE,
  artikel_id INTEGER,
  bezeichnung TEXT NOT NULL,
  menge REAL NOT NULL DEFAULT 1,
  einzelpreis REAL NOT NULL DEFAULT 0,
  ust_satz REAL NOT NULL DEFAULT 19,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kasse_position_vorgang ON kasse_position (vorgang_id);

CREATE TABLE IF NOT EXISTS kasse_zahlung (
  id {{AUTOINCREMENT}},
  vorgang_id INTEGER NOT NULL REFERENCES kasse_vorgang(id) ON DELETE CASCADE,
  art TEXT NOT NULL CHECK (art IN ('BAR','EC','UEBERWEISUNG','SONSTIG')),
  betrag REAL NOT NULL,
  terminal_referenz TEXT NOT NULL DEFAULT '',
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kasse_zahlung_vorgang ON kasse_zahlung (vorgang_id);

CREATE TABLE IF NOT EXISTS kasse_tse_transaktion (
  id {{AUTOINCREMENT}},
  vorgang_id INTEGER NOT NULL REFERENCES kasse_vorgang(id),
  tse_anbieter TEXT NOT NULL,
  client_id TEXT NOT NULL DEFAULT '',
  transaktionsnummer TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'GESTARTET' CHECK (status IN ('GESTARTET','ABGESCHLOSSEN','ABGEBROCHEN','FEHLER')),
  prozess_typ TEXT NOT NULL DEFAULT 'Kassenbeleg-V1',
  prozessdaten TEXT NOT NULL DEFAULT '',
  start_zeit TEXT,
  end_zeit TEXT,
  signatur_zahler TEXT NOT NULL DEFAULT '',
  signatur TEXT NOT NULL DEFAULT '',
  tse_seriennummer TEXT NOT NULL DEFAULT '',
  rohantwort TEXT NOT NULL DEFAULT '',
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kasse_tse_vorgang ON kasse_tse_transaktion (vorgang_id);
CREATE INDEX IF NOT EXISTS idx_kasse_tse_status ON kasse_tse_transaktion (status);
`;