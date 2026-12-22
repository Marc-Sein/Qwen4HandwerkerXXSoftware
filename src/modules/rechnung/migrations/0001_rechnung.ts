/**
 * Modul "Rechnung" — eigene Migration (Plan Kap. 5: Rechnung, Rechnungspost,
 * RechnungTermin n:m). Finalisierte Rechnungen werden nie gelöscht/editiert
 * (GoBD); Korrekturen laufen später über Gutschriften (Phase 3+.
 */
export const name = "0001_rechnung";

export const sql = `
CREATE TABLE IF NOT EXISTS rechnung (
  id {{AUTOINCREMENT}},
  nummer TEXT UNIQUE,
  jahr INTEGER,
  kunde_id INTEGER NOT NULL REFERENCES kunde(id),
  datum TEXT NOT NULL,
  leistung_datum TEXT,
  faellig TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ENTWURF'
    CHECK (status IN ('ENTWURF','FINALISIERT','VERSENDET','TEILBEZAHLT','BEZAHLT','STORNIERT','KORRIGIERT')),
  druck_status TEXT NOT NULL DEFAULT 'OFFEN'
    CHECK (druck_status IN ('OFFEN','IN_WARTESCHLANGE','GEDRUCKT','FEHLER','ZWEITAUSDRUCK')),
  zahlungsstatus TEXT NOT NULL DEFAULT 'OFFEN'
    CHECK (zahlungsstatus IN ('OFFEN','TEILBEZAHLT','BEZAHLT','UEBERFAELLIG')),
  mahnstufe INTEGER NOT NULL DEFAULT 0,
  kunde_snapshot TEXT,
  firma_snapshot TEXT,
  netto REAL NOT NULL DEFAULT 0,
  ust REAL NOT NULL DEFAULT 0,
  brutto REAL NOT NULL DEFAULT 0,
  waehrung TEXT NOT NULL DEFAULT 'EUR',
  notiz TEXT NOT NULL DEFAULT '',
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL,
  finalisiert_am TEXT
);
CREATE INDEX IF NOT EXISTS idx_rechnung_kunde ON rechnung (kunde_id);
CREATE INDEX IF NOT EXISTS idx_rechnung_status ON rechnung (status);

CREATE TABLE IF NOT EXISTS rechnungspost (
  id {{AUTOINCREMENT}},
  rechnung_id INTEGER NOT NULL REFERENCES rechnung(id) ON DELETE CASCADE,
  pos_nr INTEGER NOT NULL,
  beschreibung TEXT NOT NULL,
  menge REAL NOT NULL,
  einzelpreis REAL NOT NULL,
  ust_satz REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rechnungspost_rechnung ON rechnungspost (rechnung_id);

CREATE TABLE IF NOT EXISTS rechnung_termin (
  rechnung_id INTEGER NOT NULL REFERENCES rechnung(id) ON DELETE CASCADE,
  termin_id INTEGER NOT NULL REFERENCES termin(id),
  PRIMARY KEY (rechnung_id, termin_id)
);
`;
