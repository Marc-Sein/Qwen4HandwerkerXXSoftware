/**
 * dedup-nummer.mjs — ZWEITER Dedup-Lauf (Nutzer-Wunsch 30.12.2026).
 *
 * Der erste Dedup (dedup.mjs) gruppierte ueber Name+Anschrift. Das lies
 * Kunden mit gleicher Kunden-Nummer (Quelle: Adress.Nummer) nebeneinander
 * stehen, wenn sich Name/Anschrift ueber die Zeit geaendert hat (124 Faelle),
 * und verschmolz 6 Gruppen mit zwei Nummern (gleiches wie neu angelegter
 * Kundenstamm — dort war das Merge gewollt).
 *
 * Dieser Lauf gruppiert stattdessen ueber trim(nummer) — die Kunden-Nummer
 * aus der Procurator-Quelle, die der Import mitgeschrieben hat. Leere
 * Nummern werden nicht gruppiert.
 *
 * Gleiches Vorgehen wie dedup.mjs:
 *   1. Ueberlebender = kleinste id der Gruppe.
 *   2. Alle Relationen der anderen IDs auf den Ueberlebenden umhaengen.
 *   3. Feld-Merge: leere Felder des Ueberlebenden aus der Gruppe fuellen;
 *      vip = Maximum der Gruppe.
 *   4. Dubletten-Zeilen loeschen.
 *
 * Aufruf:  node dedup-nummer.mjs            (trockener Lauf, Vorschau)
 *          node dedup-nummer.mjs --apply    (ausfuehren + schreiben)
 *
 * Vorher ein Backup anlegen (VACUUM INTO handwerkspro.vor-nummer-dedup.sqlite).
 */
import { DatabaseSync } from 'node:sqlite';

const DB_PFAD = '/volume1/homes/mArc/handwerkpro/daten/handwerkspro.sqlite';
const APPLY = process.argv.includes('--apply');

/** Tabellen, die eine kunde_id referenzieren (muessten umgehaengt werden). */
const REL_TABLES = ['rechnung', 'archiv_rechnung', 'archiv_beleg', 'termin', 'angebot'];
/** Felder, die beim Merge aus der Gruppe aufgefuellt werden duerfen. */
const MERGE_FIELDS = [
  'anrede', 'vorname', 'nachname', 'strasse', 'hsnummer', 'plz', 'ort',
  'telefon', 'email', 'notizen', 'bemerkung_1', 'bemerkung_2', 'bemerkung_3', 'nummer',
];

const ph = (arr) => arr.map(() => '?').join(',');

const db = new DatabaseSync(DB_PFAD);
db.exec('PRAGMA busy_timeout = 30000');

// Alle Dubletten-Gruppen ueber die Kunden-Nummer (ohne leere Nummern).
const gruppen = db
  .prepare(
    `SELECT trim(nummer) n FROM kunde
     WHERE nummer IS NOT NULL AND trim(nummer) <> ''
     GROUP BY trim(nummer)
     HAVING COUNT(*) > 1
     ORDER BY COUNT(*) DESC`,
  )
  .all();

let geloescht = 0;
let umgehaengt = 0;
const proTabelle = Object.fromEntries(REL_TABLES.map((t) => [t, 0]));

if (!APPLY) {
  let zeilenInGruppen = 0;
  for (const g of gruppen) {
    const ids = db
      .prepare(`SELECT id FROM kunde WHERE trim(nummer) = ? ORDER BY id`)
      .all(g.n)
      .map((r) => r.id);
    zeilenInGruppen += ids.length;
    geloescht += ids.length - 1;
  }
  const total = db.prepare('SELECT COUNT(*) c FROM kunde').get().c;
  console.log('TROCKENER LAUF (keine Aenderung). --apply zum Ausfuehren.');
  console.log(`Dubletten-Gruppen (per Nummer): ${gruppen.length}`);
  console.log(`Zeilen in Gruppen:              ${zeilenInGruppen}`);
  console.log(`Zeilen zum Loeschen:            ${geloescht}`);
  console.log(`Kunden danach:                  ${total - geloescht}`);
  db.close();
  process.exit(0);
}

db.exec('BEGIN');
try {
  for (const g of gruppen) {
    const ids = db
      .prepare(`SELECT id FROM kunde WHERE trim(nummer) = ? ORDER BY id`)
      .all(g.n)
      .map((r) => r.id);

    const ueberlebend = ids[0];
    const andere = ids.slice(1);
    if (andere.length === 0) continue;

    // 2) Relationen umhaengen.
    for (const t of REL_TABLES) {
      const r = db
        .prepare(`UPDATE ${t} SET kunde_id = ? WHERE kunde_id IN (${ph(andere)})`)
        .run(ueberlebend, ...andere);
      proTabelle[t] += r.changes;
      umgehaengt += r.changes;
    }

    // 3) Feld-Merge: leere Felder des Ueberlebenden aus der Gruppe fuellen.
    for (const f of MERGE_FIELDS) {
      db.prepare(
        `UPDATE kunde SET ${f} = (
           SELECT ${f} FROM kunde
           WHERE id IN (${ph(ids)}) AND ${f} IS NOT NULL AND trim(${f}) <> ''
           ORDER BY id LIMIT 1
         )
         WHERE id = ? AND (${f} IS NULL OR trim(${f}) = '')`,
      ).run(ueberlebend);
    }
    db.prepare(
      `UPDATE kunde SET vip = (SELECT MAX(vip) FROM kunde WHERE id IN (${ph(ids)})) WHERE id = ?`,
    ).run(ueberlebend);

    // 4) Dubletten loeschen.
    db.prepare(`DELETE FROM kunde WHERE id IN (${ph(andere)})`).run(...andere);
    geloescht += andere.length;
  }
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  console.error('Fehler — Rollback:', e.message);
  db.close();
  process.exit(1);
}

const verbleibend = db.prepare('SELECT COUNT(*) c FROM kunde').get().c;
console.log('Merge abgeschlossen.');
console.log(`Dubletten-Gruppen:     ${gruppen.length}`);
console.log(`Geloeschte Zeilen:     ${geloescht}`);
console.log(`Umgehaengte Relationen:${umgehaengt}`);
for (const t of REL_TABLES) console.log(`  ${t}: ${proTabelle[t]}`);
console.log(`Kunden verbleibend:    ${verbleibend}`);

// Kurzverifikation: keine verwaisten kunde_id-Referenzen.
let verwaist = 0;
for (const t of REL_TABLES) {
  const n = db
    .prepare(
      `SELECT COUNT(*) c FROM ${t} r
       WHERE r.kunde_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM kunde k WHERE k.id = r.kunde_id)`,
    )
    .get().c;
  verwaist += n;
  if (n) console.log(`  ACHTUNG ${t}: ${n} verwaiste kunde_id-Referenzen`);
}
console.log(verwaist === 0 ? 'Keine verwaisten Referenzen.' : `Verwaiste Referenzen: ${verwaist}`);

db.close();