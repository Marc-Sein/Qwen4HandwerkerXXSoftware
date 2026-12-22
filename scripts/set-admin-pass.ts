/**
 * Setzt das Passwort eines Benutzers direkt in der DB (ohne .env-Trickerei).
 *   npx tsx scripts/set-admin-pass.ts [name] [passwort]
 * Default: admin / admin.
 */
import { createDb } from "../src/kernel/db/index.js";
import { hashPasswort } from "../src/kernel/auth/password.js";
import { placeholderAt } from "../src/kernel/db/driver.js";

const name = process.argv[2] ?? "admin";
const passwort = process.argv[3] ?? "admin";

const db = await createDb({
  databaseUrl: process.env.DATABASE_URL,
  sqlitePath: process.env.SQLITE_PATH,
});

const hash = await hashPasswort(passwort);
await db.run(
  `UPDATE benutzer SET passwort_hash = ${placeholderAt(db.dialect, 1)} WHERE name = ${placeholderAt(db.dialect, 2)}`,
  [hash, name],
);
console.log(`Passwort fuer "${name}" gesetzt (${passwort.length} Zeichen).`);