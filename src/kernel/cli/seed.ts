/**
 * CLI: ersten Benutzer (Admin) anlegen — idempotent-namebasiert.
 *   npm run seed -- --name admin --pass GEHEIMNIS [--rolle ADMIN|NUR_LESEN]
 * Oder über Umgebungsvariablen ADMIN_NAME / ADMIN_PASS.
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
import { legeBenutzerAn, type Rolle } from "../auth/service.js";
import { logAudit } from "../audit/audit.js";

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  for (const a of process.argv.slice(2)) {
    if (a.startsWith(prefix)) return a.slice(prefix.length);
    if (a === `--${name}`) {
      const idx = process.argv.indexOf(a);
      return process.argv[idx + 1];
    }
  }
  return undefined;
}

const name = arg("name") ?? process.env.ADMIN_NAME ?? "admin";
const passwort = arg("pass") ?? process.env.ADMIN_PASS ?? "";
const rolle = (arg("rolle") ?? "ADMIN") as Rolle;

if (passwort.length === 0) {
  console.error("Passwort fehlt: --pass=GEHEIMNIS oder ADMIN_PASS setzen.");
  process.exit(1);
}

const db = await createDb({
  databaseUrl: process.env.DATABASE_URL,
  sqlitePath: process.env.SQLITE_PATH,
});

await runMigrations(db, [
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
]);

const user = await legeBenutzerAn(db, { name, passwort, rolle });
await logAudit(db, {
  benutzer: "SYSTEM",
  aktion: "BENUTZER_ANGELEGT",
  objekt: `benutzer:${user.id}`,
  detail: { rolle },
});
console.log(`Benutzer "${user.name}" (Rolle ${user.rolle}) ist bereit.`);

await db.close();
