/**
 * CLI: Migrationen ausführen (Plan Kap. 9: vor jedem Update; idempotent).
 *   npm run migrate
 */
import { createDb } from "../db/index.js";
import { runMigrations } from "../db/migrate.js";
import * as kernel0001 from "../migrations/0001_kernel.js";
import { kundenModul } from "../../modules/kunden/index.js";
import { kalenderModul } from "../../modules/kalender/index.js";
import { rechnungModul } from "../../modules/rechnung/index.js";
import { buchungModul } from "../../modules/buchhaltung/index.js";

const db = await createDb({
  databaseUrl: process.env.DATABASE_URL,
  sqlitePath: process.env.SQLITE_PATH,
});

const migrationen = [
  { name: kernel0001.name, sql: kernel0001.sql },
  ...kundenModul.migrationen,
  ...kalenderModul.migrationen,
  ...rechnungModul.migrationen,
  ...buchungModul.migrationen,
];

const angewendet = await runMigrations(db, migrationen);
console.log(
  angewendet.length > 0
    ? `Angewendet: ${angewendet.join(", ")}`
    : "Keine neuen Migrationen — Schema ist aktuell.",
);

await db.close();
