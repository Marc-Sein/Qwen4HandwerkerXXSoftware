/** Trägt Kundennummern (K-xxxx) für bestehende Kunden ohne Nummer nach. */
import { DatabaseSync } from "node:sqlite";

const pfad = process.argv[2] ?? "daten/handwerkspro.sqlite";
const db = new DatabaseSync(pfad);
const max = db
  .prepare("SELECT MAX(CAST(SUBSTR(nummer, 3) AS INTEGER)) AS m FROM kunde WHERE nummer LIKE 'K-%'")
  .get();
let next = Number(max?.m ?? 0) || 0;
const leer = db.prepare("SELECT id FROM kunde WHERE nummer = '' OR nummer IS NULL ORDER BY id").all();
for (const r of leer) {
  next += 1;
  db.prepare("UPDATE kunde SET nummer = ? WHERE id = ?").run(`K-${String(next).padStart(4, "0")}`, r.id);
}
console.log(`nachtragen: ${leer.length} Kunden, letzte Nummer K-${String(next).padStart(4, "0")}`);
db.close();