/**
 * Modul "Lager" — Artikelkatalog + Bestandsfuehrung.
 *
 * GoBD-orientiert: Artikel werden nicht geloescht (aktiv=0 = archiviert);
 * jede Bestandsaenderung ist eine eigene Lager-Bewegung (append-only),
 * der Bestand in `artikel` ist der kumulierte Stand der Bewegungen.
 */
export const name = "0001_lager";

export const sql = `
CREATE TABLE IF NOT EXISTS artikel (
  id {{AUTOINCREMENT}},
  sku TEXT NOT NULL UNIQUE,
  bezeichnung TEXT NOT NULL,
  beschreibung TEXT NOT NULL DEFAULT '',
  kategori TEXT NOT NULL DEFAULT '',
  verkaufspreis REAL NOT NULL DEFAULT 0,
  ust_satz REAL NOT NULL DEFAULT 19,
  bestand REAL NOT NULL DEFAULT 0,
  mindestbestand REAL NOT NULL DEFAULT 0,
  aktiv INTEGER NOT NULL DEFAULT 1,
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL,
  geaendert_am TEXT
);
CREATE INDEX IF NOT EXISTS idx_artikel_sku ON artikel (sku);
CREATE INDEX IF NOT EXISTS idx_artikel_aktiv ON artikel (aktiv);

CREATE TABLE IF NOT EXISTS lager_bewegung (
  id {{AUTOINCREMENT}},
  artikel_id INTEGER NOT NULL REFERENCES artikel(id),
  typ TEXT NOT NULL CHECK (typ IN ('EINGANG','AUSGANG','KORREKTUR')),
  menge REAL NOT NULL,
  grund TEXT NOT NULL DEFAULT '',
  referenz_typ TEXT NOT NULL DEFAULT '',
  referenz_id INTEGER,
  notiz TEXT NOT NULL DEFAULT '',
  benutzer TEXT NOT NULL,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lager_bewegung_artikel ON lager_bewegung (artikel_id);
CREATE INDEX IF NOT EXISTS idx_lager_bewegung_typ ON lager_bewegung (typ);
`;