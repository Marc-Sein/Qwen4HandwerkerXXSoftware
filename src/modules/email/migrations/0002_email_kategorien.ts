/**
 * Modul "E-Mail" — Migration 0002: Klassifikation auf drei Kategorien
 * umgestellt (WERBUNG / KUNDE / BUCHHALTUNG). Bestandsdaten werden
 * migriert: RECHNUNG/ZAHLUNG/STEUERBERATER => BUCHHALTUNG, der Rest => KUNDE.
 * Umzug ueber eine neue Tabelle; PostgreSQL hat zusaetzlich einen FK von
 * email_sendung auf email, der vor dem Drop gelöst und danach neu angelegt
 * wird (deshalb getrennte Dialekt-Strings).
 */
export const name = "0002_email_kategorien";

const BASIS = `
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
`;

export const sql = `${BASIS}
DROP TABLE email;
ALTER TABLE email_neu RENAME TO email;
`;

export const sqlite = sql;

export const postgres = `${BASIS}
ALTER TABLE email_sendung DROP CONSTRAINT email_sendung_email_id_fkey;
DROP TABLE email;
ALTER TABLE email_neu RENAME TO email;
ALTER TABLE email_sendung
  ADD CONSTRAINT email_sendung_email_id_fkey FOREIGN KEY (email_id) REFERENCES email (id);
`;