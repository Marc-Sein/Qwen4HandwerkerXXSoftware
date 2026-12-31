/**
 * CLI: Migrationen ausführen (Plan Kap. 9: vor jedem Update; idempotent).
 *   npm run migrate
 * Nutzt die zentrale Liste (kernel/modules/liste.ts) — gleiche Reihenfolge
 * wie src/index.ts, keine Drift.
 */
import { createDb } from "../db/index.js";
import { runMigrations } from "../db/migrate.js";
import { alleMigrationen } from "../modules/liste.js";

const db = await createDb({
  databaseUrl: process.env.DATABASE_URL,
  sqlitePath: process.env.SQLITE_PATH,
});

const angewendet = await runMigrations(db, alleMigrationen());
console.log(
  angewendet.length > 0
    ? `Angewendet: ${angewendet.join(", ")}`
    : "Keine neuen Migrationen — Schema ist aktuell.",
);

await db.close();
