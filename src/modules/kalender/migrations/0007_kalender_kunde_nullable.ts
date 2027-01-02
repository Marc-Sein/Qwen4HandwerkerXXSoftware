/**
 * Modul "Kalender" — Migration 0007: Termin ohne Kunden-Zuordnung erlaubt.
 * Der CalDAV-Import soll keinen Kunden mehr raten (Nutzer-Entscheidung
 * 02.01.2027): externe Termine kommen mit kunde_id = NULL rein und werden
 * erst manuell zugeordnet ("Kunde vorschlagen" im Kalender). PostgreSQL
 * erlaubt das per DROP NOT NULL; SQLite muss die Tabelle neu aufbauen.
 * ACHTUNG (02.01.2027, Live-Fix): Auf einer Bestands-DB referenzieren
 * rechnung / baustellen / kalender_feld die Tabelle `termin` per FK —
 * `DROP TABLE termin` mit FK-Prüfung an schlägt daher fehl
 * ("FOREIGN KEY constraint failed"). Deshalb fkAus: der Runner schaltet
 * PRAGMA foreign_keys VOR der Transaktion aus (in der Transaktion ist
 * das PRAGMA wirkungslos) und wieder ein danach.
 */
export const name = "0007_kalender_kunde_nullable";
/** SQLite: FK-Prüfung während der Migration aus (Tabelle neu aufbauen). */
export const fkAus = true;

export const sql = `
DROP TABLE IF EXISTS termin_neu;
CREATE TABLE termin_neu (
  id {{AUTOINCREMENT}},
  kunde_id INTEGER REFERENCES kunde(id),
  titel TEXT NOT NULL,
  beschreibung TEXT NOT NULL DEFAULT '',
  beginn TEXT NOT NULL,
  ende TEXT NOT NULL,
  ort_adresse TEXT NOT NULL DEFAULT '',
  farbe TEXT NOT NULL DEFAULT 'ROT' CHECK (farbe IN ('ROT', 'GELB', 'GRUEN')),
  status TEXT NOT NULL DEFAULT 'OFFEN' CHECK (status IN ('OFFEN', 'ABGESCHLOSSEN', 'ABGESAGT')),
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL,
  caldav_uid TEXT,
  caldav_synced_am TEXT
);
INSERT INTO termin_neu (id, kunde_id, titel, beschreibung, beginn, ende, ort_adresse, farbe, status, erstellt_von, erstellt_am, caldav_uid, caldav_synced_am)
SELECT id, kunde_id, titel, beschreibung, beginn, ende, ort_adresse, farbe, status, erstellt_von, erstellt_am, caldav_uid, caldav_synced_am
FROM termin;
DROP TABLE termin;
ALTER TABLE termin_neu RENAME TO termin;
CREATE INDEX IF NOT EXISTS idx_termin_beginn ON termin (beginn);
CREATE INDEX IF NOT EXISTS idx_termin_kunde ON termin (kunde_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_termin_caldav_uid ON termin (caldav_uid) WHERE caldav_uid IS NOT NULL;
`;

export const postgres = `
ALTER TABLE termin ALTER COLUMN kunde_id DROP NOT NULL;
`;
