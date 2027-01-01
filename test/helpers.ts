/**
 * Test-Helfer: migriertes Schema + Test-App. Standard: SQLite-In-Memory (schnell,
 * ohne Docker). Mit TEST_DATABASE_URL=postgres://... laufen die Tests gegen echtes
 * PostgreSQL (produktionsnaherpfad: Migrationen, Transaktionen, Nummernvergabe).
 */
import { createSqliteDb } from "../src/kernel/db/sqlite";
import { createPostgresDb } from "../src/kernel/db/postgres";
import { runMigrations } from "../src/kernel/db/migrate";
import { MODULE_LISTE, alleMigrationen } from "../src/kernel/modules/liste";
import { buildServer } from "../src/kernel/server";
import { legeBenutzerAn } from "../src/kernel/auth/service";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import type { Db } from "../src/kernel/db/driver";
import { lokalIso } from "../src/kernel/db/driver";

export const TEST_PASSWORT = "TestGeheimnis123!";

export const TEST_MODULE = MODULE_LISTE;

/**
 * PG-Compat-Wrapper: einige Tests hardcoden "?"-Placeholder (SQLite-Stil) in
 * rohem SQL. Der Wrapper uebersetzt das fuer PostgreSQL in "$1, $2, ...", damit
 * die Tests ohne Änderung auf beiden Dialekten laufen. Produktions-SQL nutzt
 * bereits placeholderAt()/placeholders() (kein "?") und bleibt unveraendert.
 */
function wrapPg(db: Db): Db {
  const dollar = (sql: string): string => {
    let n = 0;
    return sql.replace(/\?/g, () => `$${++n}`);
  };
  return {
    dialect: db.dialect,
    all: <T>(sql: string, params?: readonly unknown[]) => db.all<T>(dollar(sql), params),
    one: <T>(sql: string, params?: readonly unknown[]) => db.one<T>(dollar(sql), params),
    run: (sql: string, params?: readonly unknown[]) => db.run(dollar(sql), params),
    transaction: <T>(fn: (tx: Db) => Promise<T>) => db.transaction<T>((tx) => fn(wrapPg(tx))),
    close: () => db.close(),
  };
}

export async function createTestDb(): Promise<Db> {
  const migrationen = alleMigrationen();
  // PostgreSQL-Testpfad (produktionsnah): wenn TEST_DATABASE_URL gesetzt ist.
  const pgUrl = process.env.TEST_DATABASE_URL?.trim() ?? "";
  if (/^(postgres|postgresql):\/\//i.test(pgUrl)) {
    const db = await createPostgresDb(pgUrl);
    await runMigrations(db, migrationen);
    await leerMachen(db);
    return wrapPg(db);
  }
  const db = createSqliteDb(":memory:");
  await runMigrations(db, migrationen);
  return db;
}

/**
 * PG-Isolation: alle Nutzer-Tabellen leeren + IDs zuruecksetzen, damit jeder Test
 * einen sauberen Zustand hat (schema_migrations bleibt erhalten — die Migrationen
 * sind idempotent und werden nur einmal angewendet).
 */
async function leerMachen(db: Db): Promise<void> {
  if (db.dialect !== "postgres") return;
  const tabellen = await db.all<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
  );
  const namen = tabellen.map((t) => t.tablename).filter((n) => n !== "schema_migrations");
  if (namen.length > 0) {
    await db.run(`TRUNCATE TABLE ${namen.map((n) => `"${n}"`).join(", ")} RESTART IDENTITY CASCADE`);
  }
}

export async function seedAdmin(db: Db): Promise<void> {
  await legeBenutzerAn(db, { name: "admin", passwort: TEST_PASSWORT });
}

export interface TestApp {
  app: FastifyInstance;
  events: EventBus;
}

export async function createTestApp(db: Db): Promise<TestApp> {
  const { app, events } = await buildServer({ db, module: [...TEST_MODULE] });
  return { app, events };
}

export function cookieAusAntwort(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers["set-cookie"];
  const erste = Array.isArray(raw) ? String(raw[0] ?? "") : String(raw ?? "");
  if (!erste) throw new Error("Kein Cookie in der Antwort erhalten");
  return erste.split(";")[0] as string;
}

/** Aktuelles Jahr — Nummern (z. B. HN-<Jahr>-00001) verwenden das Systemjahr,
 *  daher dürfen Tests das Jahr nicht hartcodieren. */
export function aktuellesJahr(): number {
  return new Date().getFullYear();
}

/** ISO-Datum (YYYY-MM-DD) vor `tage` Tagen, relativ zum Systemdatum.
 *  LOKAL (wie das Backend): toISOString waere UTC und koennte nachts
 *  einen Tag frueher fallen als die Backend-"heute"-Berechnung. */
export function isoDatumVorTagen(tage: number): string {
  return lokalIso(new Date(Date.now() - tage * 86_400_000));
}

/** ISO-Datum (YYYY-MM-DD) nach `tage` Tagen, relativ zum Systemdatum. */
export function isoDatumNachTagen(tage: number): string {
  return lokalIso(new Date(Date.now() + tage * 86_400_000));
}

/** Deutsches Datum (TT.MM.JJJJ) vor `tage` Tagen, relativ zum Systemdatum. */
export function deutschesDatumVorTagen(tage: number): string {
  const iso = isoDatumVorTagen(tage);
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

export async function loginAdmin(app: FastifyInstance): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { name: "admin", passwort: TEST_PASSWORT },
  });
  if (res.statusCode !== 200) {
    throw new Error(`Login fehlgeschlagen (${res.statusCode}): ${res.body}`);
  }
  return cookieAusAntwort(res);
}
