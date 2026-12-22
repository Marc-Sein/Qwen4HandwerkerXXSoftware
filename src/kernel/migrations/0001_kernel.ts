/**
 * Kernel-Migration 0001 — Grundschema laut Plan Kap. 5 (Version 2.0).
 * Enthält: Benutzer, Sitzungen, Audit-Log, Transactional-Outbox,
 * Firmendaten, Einstellungen, Nummern-Kontingent.
 * Module bringen ihre eigenen Migrationen mit (Kap. 3.3).
 */
export const name = "0001_kernel";

export const sql = `
-- Benutzer (Plan Kap. 4.8: Argon2-Hash, Rollen ADMIN/NUR_LESEN)
CREATE TABLE IF NOT EXISTS benutzer (
  id {{AUTOINCREMENT}},
  name TEXT NOT NULL UNIQUE,
  passwort_hash TEXT NOT NULL,
  rolle TEXT NOT NULL DEFAULT 'ADMIN' CHECK (rolle IN ('ADMIN', 'NUR_LESEN')),
  aktiv INTEGER NOT NULL DEFAULT 1,
  erstellt_am TEXT NOT NULL
);

-- Sitzungen (Server-seitig, token in httpOnly-Cookie)
CREATE TABLE IF NOT EXISTS sitzung (
  token TEXT PRIMARY KEY,
  benutzer_id INTEGER NOT NULL REFERENCES benutzer(id),
  erstellt_am TEXT NOT NULL,
  laeuft_ab TEXT NOT NULL,
  ultimo_zugriff_am TEXT NOT NULL
);

-- Audit-Log: append-only (kein UPDATE/DELETE auf Application-Ebene)
CREATE TABLE IF NOT EXISTS audit_log (
  id {{AUTOINCREMENT}},
  zeit TEXT NOT NULL,
  benutzer TEXT NOT NULL,
  aktion TEXT NOT NULL,
  objekt TEXT NOT NULL,
  detail TEXT
);

-- Transactional-Outbox (Plan Kap. 3.1): Events im selben Transaktionsschritt
CREATE TABLE IF NOT EXISTS outbox (
  id {{AUTOINCREMENT}},
  event_typ TEXT NOT NULL,
  payload TEXT NOT NULL,
  erstellt_am TEXT NOT NULL,
  verarbeitet_am TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_offen
  ON outbox (erstellt_am) WHERE verarbeitet_am IS NULL;

-- Firmendaten: genau eine Zeile (id = 1), Briefkopf/Grunddaten
CREATE TABLE IF NOT EXISTS firmendaten (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL DEFAULT '',
  strasse TEXT NOT NULL DEFAULT '',
  plz TEXT NOT NULL DEFAULT '',
  ort TEXT NOT NULL DEFAULT '',
  telefon TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  steuer_nr TEXT NOT NULL DEFAULT '',
  ust_id TEXT NOT NULL DEFAULT '',
  bank TEXT NOT NULL DEFAULT '',
  briefkopf_text TEXT NOT NULL DEFAULT '',
  logo_ref TEXT NOT NULL DEFAULT ''
);

-- Allgemeine Einstellungen (Key/Value), z. B. Rechnungspräfix, Fälligkeit
CREATE TABLE IF NOT EXISTS einstellung (
  schluessel TEXT PRIMARY KEY,
  wert TEXT NOT NULL,
  geaendert_am TEXT NOT NULL
);

-- Nummern-Kontingent: je Jahr ein Zähler (Plan Kap. 4.3)
CREATE TABLE IF NOT EXISTS nummern_kontingent (
  jahr INTEGER PRIMARY KEY,
  letzte_nummer INTEGER NOT NULL DEFAULT 0
);
`;
