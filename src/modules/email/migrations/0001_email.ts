/**
 * Modul "E-Mail" — eigene Migration (Plan Kap. 4.10):
 * email = eingehende Mails (append-only, Klassifikation + Routung),
 * email_sendung = ausgehende Entwuerge/Sendungen mit Statusprotokoll.
 */
export const name = "0001_email";

export const sql = `
CREATE TABLE IF NOT EXISTS email (
  id {{AUTOINCREMENT}},
  externe_id TEXT UNIQUE NOT NULL,
  von TEXT NOT NULL,
  betreff TEXT NOT NULL,
  empfangen_am TEXT NOT NULL,
  body_text TEXT NOT NULL,
  klassifikation TEXT NOT NULL CHECK (klassifikation IN ('RECHNUNG','ZAHLUNG','MAHNUNG','STEUERBERATER','SONSTIGES')),
  routung TEXT NOT NULL DEFAULT '',
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_empfangen ON email (empfangen_am);

CREATE TABLE IF NOT EXISTS email_sendung (
  id {{AUTOINCREMENT}},
  email_id INTEGER REFERENCES email(id),
  an TEXT NOT NULL,
  betreff TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'GEPLACED' CHECK (status IN ('GEPLACED','GESENDET','FEHLER')),
  versuche INTEGER NOT NULL DEFAULT 0,
  erstellt_am TEXT NOT NULL,
  gesendet_am TEXT
);
`;