/**
 * Modul "E-Mail" — Migration 0003: vierte Kategorie SONSTIGES (Nutzer-Wunsch
 * 29.12.2026). Alles, was durch keine der Filter laeuft (Kunde-Adresse,
 * Promo-Woerter, Buchhaltungs-Betreff/Whitelist), landet jetzt in SONSTIGES
 * statt rueckweise in KUNDE zu fallen. Bestandsdaten werden beim Serverstart
 * mit den neuen Regeln neu klassifiziert (klassifiziereMail im Modul).
 */
export const name = "0003_email_sonstiges";

const BASIS = `
CREATE TABLE email_neu (
  id {{AUTOINCREMENT}},
  externe_id TEXT UNIQUE NOT NULL,
  von TEXT NOT NULL,
  betreff TEXT NOT NULL,
  empfangen_am TEXT NOT NULL,
  body_text TEXT NOT NULL,
  klassifikation TEXT NOT NULL CHECK (klassifikation IN ('WERBUNG','KUNDE','BUCHHALTUNG','SONSTIGES')),
  routung TEXT NOT NULL DEFAULT '',
  erstellt_am TEXT NOT NULL
);
INSERT INTO email_neu (externe_id, von, betreff, empfangen_am, body_text, klassifikation, routung, erstellt_am)
SELECT externe_id, von, betreff, empfangen_am, body_text, klassifikation, routung, erstellt_am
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