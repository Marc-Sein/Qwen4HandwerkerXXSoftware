/**
 * Modul "Buchhaltung" — Eingangsrechnungen (E-Rechnungs-Empfang, Phase 4).
 *
 * Eine empfangene E-Rechnung (ZUGFeRD/Factur-X) wird unveraendert als
 * Original-Bytes (Base64) gespeichert — GoBD: das Original darf nie
 * veraendert werden. Die erkannten Felder (Lieferant, Nummer, Betraege)
 * sind Vorschlaege fuer die manuelle Pruefung/Zuordnung.
 */
export const name = "0003_buchhaltung_eingangsrechnung";

export const sql = `
CREATE TABLE IF NOT EXISTS eingangsrechnung (
  id {{AUTOINCREMENT}},
  lieferant TEXT NOT NULL DEFAULT '',
  nummer TEXT NOT NULL DEFAULT '',
  datum TEXT NOT NULL DEFAULT '',
  netto REAL NOT NULL DEFAULT 0,
  ust REAL NOT NULL DEFAULT 0,
  brutto REAL NOT NULL DEFAULT 0,
  waehrung TEXT NOT NULL DEFAULT 'EUR',
  zahlungsreferenz TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT 'ZUGFERD',
  status TEXT NOT NULL DEFAULT 'ERKANNT' CHECK (status IN ('ERKANNT','UEBERPRUEFT','ABGELEHNT')),
  quelle TEXT NOT NULL DEFAULT 'MANUELL',
  original_dateiname TEXT NOT NULL DEFAULT '',
  original_b64 TEXT NOT NULL DEFAULT '',
  email_id INTEGER,
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_eingangsrechnung_lieferant ON eingangsrechnung (lieferant);
CREATE INDEX IF NOT EXISTS idx_eingangsrechnung_status ON eingangsrechnung (status);
`;