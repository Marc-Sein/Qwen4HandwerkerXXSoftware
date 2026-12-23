import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('C:/Users/mArcsein/Documents/Strata/Workspace/Qwen4HandwerkerXXSoftware/data/handwerkspro.sqlite', { readOnly: true });

console.log('--- Umlaut-Kunden in DB ---');
for (const r of db.prepare("SELECT vorname, nachname, ort FROM kunde WHERE nachname IN ('Körver','Roß /Berghegger') OR ort='Osnabrück' LIMIT 5").all()) {
  console.log(JSON.stringify(r));
}

console.log('--- Live-Tabellen ( muessten unveraendert sein ) ---');
console.log('rechnung (live):', db.prepare('SELECT COUNT(*) n FROM rechnung').get().n);
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
console.log('Tabellen:', tables.map((t) => t.name).join(', '));

console.log('--- Beleg ohne Kundenbezug (Kasse), kunde_id nullable ---');
for (const r of db.prepare('SELECT typ, nummer, betrag, kunde_id FROM archiv_beleg WHERE kunde_id IS NULL LIMIT 3').all()) {
  console.log(JSON.stringify(r));
}
console.log('Belege ohne Kunde:', db.prepare('SELECT COUNT(*) n FROM archiv_beleg WHERE kunde_id IS NULL').get().n);

console.log('--- Kunden mit den meisten Archiv-Rechnungen ---');
for (const r of db.prepare(`
  SELECT k.nachname, k.ort, COUNT(*) anzahl, SUM(a.brutto) summe_brutto
  FROM archiv_rechnung a JOIN kunde k ON k.id=a.kunde_id
  GROUP BY a.kunde_id ORDER BY anzahl DESC LIMIT 3`).all()) {
  console.log(JSON.stringify(r));
}
db.close();