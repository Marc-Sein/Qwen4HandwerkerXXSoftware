/**
 * dedup.mjs — Dubletten-Bereinigung der kunde-Tabelle.
 *
 * Zusammenführen von mehrfach vorhandenen Kunden (“Dubletten”) mit identischem
 * Namen UND identischer Anschrift. Grundlage: die Import-Datenbank enthielt
 * mehrfache Kopien desselben Kunden (Quell-Duplikate). Gemergt wird pro Gruppe
 * mit >1 Eintrag:
 *
 *   1. Überlebender Datensatz = kleinste id der Gruppe (erste Vorkommen).
 *   2. Alle Relationen der anderen IDs werden auf den Überlebenden umgehängt:
 *      rechnung, archiv_rechnung, archiv_beleg, termin, angebot (Spalte kunde_id).
 *   3. Feld-Merge: leere Felder des Überlebenden werden aus der Gruppe gefüllt
 *      (niedrigste id mit Wert); vip = Maximum der Gruppe.
 *   4. Die übrigen (Dubletten-)Zeilen werden gelöscht.
 *
 * Identitäts-Schlüssel einer Dublette (normalisiert): nachname + vorname +
 * strasse + plz + ort (trim + lower). hsnummer bleibt außerhalb des Schlüssels,
 * damit Hausnummer-Abweichungen nicht das Merge verhindern.
 *
 * Aufruf:  node dedup.mjs            (trockener Lauf, nur Vorschau)
 *          node dedup.mjs --apply    (ausführen + schreiben)
 *
 * Hinweis: Vorher ein Backup anlegen (z. B. VACUUM INTO handwerkspro.vor-dedup.sqlite).
 */
import { DatabaseSync } from 'node:sqlite';

const DB_PFAD =
  'C:/Users/mArcsein/Documents/Strata/Workspace/Qwen4HandwerkerXXSoftware/data/handwerkspro.sqlite';
const APPLY = process.argv.includes('--apply');

/** Tabellen, die eine kunde_id referenzieren (müssen umgehängt werden). */
const REL_TABLES = ['rechnung', 'archiv_rechnung', 'archiv_beleg', 'termin', 'angebot'];
/** Felder, die beim Merge aus der Gruppe aufgefüllt werden dürfen. */
const MERGE_FIELDS = [
  'anrede', 'vorname', 'nachname', 'strasse', 'hsnummer', 'plz', 'ort',
  'telefon', 'email', 'notizen', 'bemerkung_1', 'bemerkung_2', 'bemerkung_3', 'nummer',
];

const ph = (arr) => arr.map(() => '?').join(',');

const db = new DatabaseSync(DB_PFAD);
db.exec('PRAGMA busy_timeout = 30000');

// Alle Dubletten-Gruppen (Name+Anschrift) mit mehr als einem Eintrag.
const gruppen = db
  .prepare(
    `SELECT lower(trim(nachname)) n, lower(trim(vorname)) v, lower(trim(strasse)) s,
            trim(plz) p, lower(trim(ort)) o
     FROM kunde
     GROUP BY n, v, s, p, o
     HAVING COUNT(*) > 1
     ORDER BY COUNT(*) DESC`,
  )
  .all();

let geloescht = 0;
let umgehaengt = 0;
const proTabelle = Object.fromEntries(REL_TABLES.map((t) => [t, 0]));

if (!APPLY) {
  // Trockener Lauf: nur统计en, nichts schreiben.
  let zeilenInGruppen = 0;
  for (const g of gruppen) {
    const ids = db
      .prepare(
        `SELECT id FROM kunde
         WHERE lower(trim(nachname))=? AND lower(trim(vorname))=? AND lower(trim(strasse))=?
           AND trim(plz)=? AND lower(trim(ort))=?`,
      )
      .all(g.n, g.v, g.s, g.p, g.o)
      .map((r) => r.id);
    zeilenInGruppen += ids.length;
    geloescht += ids.length - 1;
  }
  const total = db.prepare('SELECT COUNT(*) c FROM kunde').get().c;
  console.log(`TROCKENER LAUF (keine Änderung). --apply zum Ausführen.`);
  console.log(`Dubletten-Gruppen:      ${gruppen.length}`);
  console.log(`Zeilen in Gruppen:      ${zeilenInGruppen}`);
  console.log(`Zeilen zum Löschen:     ${geloescht}`);
  console.log(`Kunden danach:          ${total - geloescht}`);
  db.close();
  process.exit(0);
}

db.exec('BEGIN');
try {
  for (const g of gruppen) {
    const ids = db
      .prepare(
        `SELECT id FROM kunde
         WHERE lower(trim(nachname))=? AND lower(trim(vorname))=? AND lower(trim(strasse))=?
           AND trim(plz)=? AND lower(trim(ort))=?
         ORDER BY id`,
      )
      .all(g.n, g.v, g.s, g.p, g.o)
      .map((r) => r.id);

    const uberlebend = ids[0];
    const andere = ids.slice(1);
    if (andere.length === 0) continue;

    // 2) Relationen umhängen.
    for (const t of REL_TABLES) {
      const r = db
        .prepare(`UPDATE ${t} SET kunde_id = ? WHERE kunde_id IN (${ph(andere)})`)
        .run(uberlebend, ...andere);
      proTabelle[t] += r.changes;
      umgehaengt += r.changes;
    }

    // 3) Feld-Merge: leere Felder des Überlebenden aus der Gruppe füllen.
    for (const f of MERGE_FIELDS) {
      db.prepare(
        `UPDATE kunde SET ${f} = (
           SELECT ${f} FROM kunde
           WHERE id IN (${ph(ids)}) AND ${f} IS NOT NULL AND trim(${f}) <> ''
           ORDER BY id LIMIT 1
         )
         WHERE id = ? AND (${f} IS NULL OR trim(${f}) = '')`,
      ).run(uberlebend);
    }
    db.prepare(
      `UPDATE kunde SET vip = (SELECT MAX(vip) FROM kunde WHERE id IN (${ph(ids)})) WHERE id = ?`,
    ).run(uberlebend);

    // 4) Dubletten löschen.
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
console.log(`Merge abgeschlossen.`);
console.log(`Dubletten-Gruppen:    ${gruppen.length}`);
console.log(`Gelöschte Zeilen:     ${geloescht}`);
console.log(`Umgehängte Relationen:${umgehaengt}`);
for (const t of REL_TABLES) console.log(`  ${t}: ${proTabelle[t]}`);
console.log(`Kunden verbleibend:   ${verbleibend}`);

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