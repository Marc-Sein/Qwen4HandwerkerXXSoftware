// SCHRITT 2 — Import aus JSON-Staging in die HandwerksPro-SQLite-Datenbank.
// Legt den eigenen Archiv-Bereich an (eigene Tabellen, keine Beimischung in
// Live-Daten). Alle Kunden gehen in die echte kunde-Tabelle; Rechnungen und
// Belege der letzten 10 Jahre in die Archiv-Tabellen. Imported Rechnungen gelten
// als erledigt (BEZAHLT) und beeinflussen das Dashboard nicht (es liest nur die
// Live-Tabellen).
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const DB_PATH = 'C:/Users/mArcsein/Documents/Strata/Workspace/Qwen4HandwerkerXXSoftware/data/handwerkspro.sqlite';
const STAGING = 'C:/Users/mArcsein/Documents/Strata/Workspace/procurator-migration/staging';
const QUELLE = 'procurator';
const jetzt = new Date().toISOString();

// Anrede-Code (Adress.Anrede) -> sauberer Text.
const ANREDE = { 1: 'Herr', 2: 'Frau', 3: 'Firma', 4: 'Fräulein', 5: 'Firma', 6: '', 7: 'Familie', 8: 'Herr', 9: 'Herr/Frau' };

function readJson(name) {
  return JSON.parse(readFileSync(`${STAGING}/${name}.json`, 'utf8'));
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');

// --- Archiv-Schema (eigene Tabellen, idempotent) ---
db.exec(`
CREATE TABLE IF NOT EXISTS archiv_rechnung (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quelle TEXT NOT NULL,
  quell_id TEXT NOT NULL,
  kunde_id INTEGER REFERENCES kunde(id),
  alte_nummer TEXT NOT NULL,
  datum TEXT NOT NULL,
  netto REAL NOT NULL DEFAULT 0,
  ust REAL NOT NULL DEFAULT 0,
  brutto REAL NOT NULL DEFAULT 0,
  waehrung TEXT NOT NULL DEFAULT 'EUR',
  status TEXT NOT NULL DEFAULT 'BEZAHLT',
  zahlungsstatus TEXT NOT NULL DEFAULT 'BEZAHLT',
  kunde_snapshot TEXT,
  notiz TEXT NOT NULL DEFAULT '',
  importiert_am TEXT NOT NULL,
  UNIQUE (quelle, quell_id)
);
CREATE INDEX IF NOT EXISTS idx_archiv_rechnung_kunde ON archiv_rechnung(kunde_id);

CREATE TABLE IF NOT EXISTS archiv_rechnungspost (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  archiv_rechnung_id INTEGER NOT NULL REFERENCES archiv_rechnung(id) ON DELETE CASCADE,
  pos_nr INTEGER NOT NULL,
  beschreibung TEXT NOT NULL,
  menge REAL NOT NULL DEFAULT 0,
  einzelpreis REAL NOT NULL DEFAULT 0,
  ust_satz REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS archiv_beleg (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quelle TEXT NOT NULL,
  quell_id TEXT NOT NULL,
  kunde_id INTEGER REFERENCES kunde(id),
  datum TEXT NOT NULL,
  typ TEXT NOT NULL DEFAULT '',
  nummer TEXT NOT NULL DEFAULT '',
  betrag REAL NOT NULL DEFAULT 0,
  beschreibung TEXT NOT NULL DEFAULT '',
  importiert_am TEXT NOT NULL,
  UNIQUE (quelle, quell_id)
);
CREATE INDEX IF NOT EXISTS idx_archiv_beleg_kunde ON archiv_beleg(kunde_id);
`);

// --- Bestehende Import-Kunden finden (Idempotenz bei erneutem Lauf) ---
const adrIdZuKundeId = new Map();
for (const r of db.prepare("SELECT id, notizen FROM kunde WHERE erstellt_von = 'IMPORT'").all()) {
  const m = /AdrID (\d+)/.exec(r.notizen || '');
  if (m) adrIdZuKundeId.set(Number(m[1]), r.id);
}

const adressRows = readJson('adress');
const adressById = new Map(adressRows.map((a) => [a.ID, a]));
function snapshot(adressId) {
  const a = adressById.get(adressId);
  if (!a) return null;
  return JSON.stringify({ vorname: a.Vorname ?? '', name: a.Name ?? '', strasse: a.Strasse ?? '', plz: a.Plz ?? '', ort: a.Ort ?? '' });
}

// --- 1) Kunden in die echte kunde-Tabelle ---
const insKunde = db.prepare(`
  INSERT INTO kunde (anrede, vorname, nachname, strasse, hsnummer, plz, ort, telefon, email, notizen, erstellt_am, erstellt_von, nummer)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
let kundeNeu = 0, kundeVorhanden = 0;
db.exec('BEGIN');
for (const a of adressRows) {
  if (adrIdZuKundeId.has(a.ID)) { kundeVorhanden++; continue; }
  const info = insKunde.run(
    ANREDE[a.Anrede] ?? '',
    a.Vorname ?? '',
    a.Name ?? '',
    a.Strasse ?? '',
    '',
    a.Plz ?? '',
    a.Ort ?? '',
    a.TelN ?? '',
    a.eMail ?? '',
    `Procurator-Import (AdrID ${a.ID})`,
    jetzt,
    'IMPORT',
    a.Nummer != null ? String(a.Nummer) : '',
  );
  adrIdZuKundeId.set(a.ID, Number(info.lastInsertRowid));
  kundeNeu++;
}
db.exec('COMMIT');
console.log(`Kunden:  ${kundeNeu} neu angelegt, ${kundeVorhanden} bereits vorhanden (Total ${adrIdZuKundeId.size})`);

// --- 2) Rechnungen (RechJournal) in archiv_rechnung, alles BEZAHLT ---
const insRech = db.prepare(`
  INSERT OR IGNORE INTO archiv_rechnung
    (quelle, quell_id, kunde_id, alte_nummer, datum, netto, ust, brutto, status, zahlungsstatus, kunde_snapshot, notiz, importiert_am)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
let rechNeu = 0, rechUebersprungen = 0;
db.exec('BEGIN');
for (const r of readJson('rechnungen')) {
  const kid = adrIdZuKundeId.get(r.ID_Adr);
  if (kid == null) { rechUebersprungen++; continue; }
  const netto = Number(r.Netto) || 0;
  const brutto = Number(r.Brutto) || 0;
  const ust = brutto - netto;
  const info = insRech.run(
    QUELLE, String(r.ID), kid, String(r.RechNr ?? ''), r.ReDatum,
    netto, ust, brutto, 'BEZAHLT', 'BEZAHLT',
    snapshot(r.ID_Adr),
    r.Storno ? 'Import aus Procurator (Storno)' : 'Import aus Procurator',
    jetzt,
  );
  if (info.changes) rechNeu++;
}
db.exec('COMMIT');
console.log(`Rechnungen: ${rechNeu} importiert, ${rechUebersprungen} uebersprungen (kein Kundenbezug)`);

// --- 3) Belege (ohne Rechnungs-Art) in archiv_beleg, kunde_id darf leer sein ---
const insBel = db.prepare(`
  INSERT OR IGNORE INTO archiv_beleg
    (quelle, quell_id, kunde_id, datum, typ, nummer, betrag, beschreibung, importiert_am)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
let belNeu = 0, belUebersprungen = 0;
db.exec('BEGIN');
for (const b of readJson('belege')) {
  const kid = adrIdZuKundeId.get(b.ID_Adr) ?? null; // Kasse/andere haben keinen Kunden
  if (b.Datum == null) { belUebersprungen++; continue; }
  const info = insBel.run(
    QUELLE, String(b.ID), kid, b.Datum, b.BelegArt ?? '', b.Nummer ?? '',
    Number(b.Brutto) || 0, b.Titel ?? '', jetzt,
  );
  if (info.changes) belNeu++;
}
db.exec('COMMIT');
console.log(`Belege:    ${belNeu} importiert, ${belUebersprungen} uebersprungen`);

// --- Kurze Verifikation ---
const zaehler = {
  kunde_import: db.prepare("SELECT COUNT(*) n FROM kunde WHERE erstellt_von='IMPORT'").get().n,
  kunde_gesamt: db.prepare('SELECT COUNT(*) n FROM kunde').get().n,
  archiv_rechnung: db.prepare('SELECT COUNT(*) n FROM archiv_rechnung').get().n,
  archiv_beleg: db.prepare('SELECT COUNT(*) n FROM archiv_beleg').get().n,
  archiv_rechnungspost: db.prepare('SELECT COUNT(*) n FROM archiv_rechnungspost').get().n,
};
console.log('Verifikation:', JSON.stringify(zaehler, null, 1));

const probe = db.prepare(`
  SELECT k.vorname, k.nachname, k.plz, k.ort, a.alte_nummer, a.datum, a.netto, a.ust, a.brutto, a.status
  FROM archiv_rechnung a JOIN kunde k ON k.id = a.kunde_id
  ORDER BY a.id LIMIT 3`).all();
console.log('Stichprobe Rechnungen:', JSON.stringify(probe, null, 1));

db.close();
console.log('Import fertig.');