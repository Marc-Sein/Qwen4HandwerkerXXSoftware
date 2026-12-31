/**
 * Kernel — Migration 0003: PLZ-Verzeichnis fuer die PLZ<->Ort-Autover-
 * staendigung (Nutzer-Wunsch 30.12.2026).
 * Quelle: alte Procurator-Adressdatenbank (PLZ-Verzeichnis, deutsche
 * Postleitzahlen). Import per Skript; die Tabelle ist reine Referenz,
 * kein Geschaeftsdaten-Bestand.
 */
export const name = "0003_plz_verzeichnis";

export const sql = `
CREATE TABLE IF NOT EXISTS plz_verzeichnis (
  plz TEXT NOT NULL,
  ort TEXT NOT NULL,
  PRIMARY KEY (plz, ort)
);
CREATE INDEX IF NOT EXISTS idx_plz_verzeichnis_plz ON plz_verzeichnis (plz);
CREATE INDEX IF NOT EXISTS idx_plz_verzeichnis_ort ON plz_verzeichnis (ort);
`;