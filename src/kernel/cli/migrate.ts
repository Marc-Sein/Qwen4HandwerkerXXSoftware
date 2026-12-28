/**
 * CLI: Migrationen ausführen (Plan Kap. 9: vor jedem Update; idempotent).
 *   npm run migrate
 */
import { createDb } from "../db/index.js";
import { runMigrations } from "../db/migrate.js";
import * as kernel0001 from "../migrations/0001_kernel.js";
import * as kernel0002 from "../migrations/0002_kernel_firmendaten_kleinunternehmer.js";
import { kundenModul } from "../../modules/kunden/index.js";
import { kalenderModul } from "../../modules/kalender/index.js";
import { rechnungModul } from "../../modules/rechnung/index.js";
import { buchungModul } from "../../modules/buchhaltung/index.js";
import { mahnwesenModul } from "../../modules/mahnwesen/index.js";
import { exportModul } from "../../modules/export/index.js";
import { druckModul } from "../../modules/druck/index.js";
import { kiModul } from "../../modules/ki/index.js";
import { emailModul } from "../../modules/email/index.js";
import { dashboardModul } from "../../modules/dashboard/index.js";
import { kasseModul } from "../../modules/kasse/index.js";
import { lagerModul } from "../../modules/lager/index.js";

const db = await createDb({
  databaseUrl: process.env.DATABASE_URL,
  sqlitePath: process.env.SQLITE_PATH,
});

// Vollstaendige Liste — gleiche Reihenfolge wie src/index.ts (Abhaengigkeiten!).
const migrationen = [
  { name: kernel0001.name, sql: kernel0001.sql },
  { name: kernel0002.name, sql: kernel0002.sql },
  ...kundenModul.migrationen,
  ...kalenderModul.migrationen,
  ...rechnungModul.migrationen,
  ...buchungModul.migrationen,
  ...mahnwesenModul.migrationen,
  ...exportModul.migrationen,
  ...druckModul.migrationen,
  ...kiModul.migrationen,
  ...emailModul.migrationen,
  ...dashboardModul.migrationen,
  ...kasseModul.migrationen,
  ...lagerModul.migrationen,
];

const angewendet = await runMigrations(db, migrationen);
console.log(
  angewendet.length > 0
    ? `Angewendet: ${angewendet.join(", ")}`
    : "Keine neuen Migrationen — Schema ist aktuell.",
);

await db.close();
