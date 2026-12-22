/**
 * Modul "E-Mail" — Migration 0002: Klassifikation auf drei Kategorien
 * umgestellt (WERBUNG / KUNDE / BUCHHALTUNG). Bestandsdaten werden
 * migriert: RECHNUNG/ZAHLUNG/STEUERBERATER => BUCHHALTUNG, der Rest => KUNDE.
 * SQLite und PostgreSQL unterstuetzen denselben Weg (Neue-Tabelle-Umzug).
 */
export const name = "0002_email_kategorien";

export const sql = `
CREATE TABLE email_neu (
  id {{AUTOINCREMENT}},
  externe_id TEXT UNIQUE NOT NULL,
  von TEXT NOT NULL,
  betreff TEXT NOT NULL,
  empfangen_am TEXT NOT NULL,
  body_text TEXT NOT NULL,
  klassifikation TEXT NOT NULL CHECK (klassifikation IN ('WERBUNG','KUNDE','BUCHHALTUNG')),
  routung TEXT NOT NULL DEFAULT '',
  erstellt_am TEXT NOT NULL
);
INSERT INTO email_neu (externe_id, von, betreff, empfangen_am, body_text, klassifikation, routung, erstellt_am)
SELECT externe_id, von, betreff, empfangen_am, body_text,
       CASE WHEN klassifikation IN ('RECHNUNG','ZAHLUNG','STEUERBERATER') THEN 'BUCHHALTUNG' ELSE 'KUNDE' END,
       routung,
       erstellt_am
FROM email;
DROP TABLE email;
ALTER TABLE email_neu RENAME TO email;
`;