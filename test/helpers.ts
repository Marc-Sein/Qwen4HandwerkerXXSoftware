/**
 * Test-Helfer: SQLite-In-Memory-DB + migriertes Schema + Test-App.
 * Tests laufen ohne Docker/Postgres (Treiber-Abstraktion, siehe docs/ENTWICKLUNG.md).
 */
import { createSqliteDb } from "../src/kernel/db/sqlite";
import { runMigrations } from "../src/kernel/db/migrate";
import * as kernel0001 from "../src/kernel/migrations/0001_kernel";
import * as kernel0002 from "../src/kernel/migrations/0002_kernel_firmendaten_kleinunternehmer";
import { kundenModul } from "../src/modules/kunden/index";
import { kalenderModul } from "../src/modules/kalender/index";
import { rechnungModul } from "../src/modules/rechnung/index";
import { buchungModul } from "../src/modules/buchhaltung/index";
import { mahnwesenModul } from "../src/modules/mahnwesen/index";
import { exportModul } from "../src/modules/export/index";
import { druckModul } from "../src/modules/druck/index";
import { kiModul } from "../src/modules/ki/index";
import { emailModul } from "../src/modules/email/index";
import { dashboardModul } from "../src/modules/dashboard/index";
import { kassenbuchModul } from "../src/modules/kassenbuch/index";
import { kasseModul } from "../src/modules/kasse/index";
import { lagerModul } from "../src/modules/lager/index";
import { buildServer } from "../src/kernel/server";
import { legeBenutzerAn } from "../src/kernel/auth/service";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import type { Db } from "../src/kernel/db/driver";

export const TEST_PASSWORT = "TestGeheimnis123!";

export const TEST_MODULE = [kundenModul, kalenderModul, rechnungModul, buchungModul, mahnwesenModul, exportModul, druckModul, kiModul, emailModul, dashboardModul, kassenbuchModul, kasseModul, lagerModul] as const;

export async function createTestDb(): Promise<Db> {
  const db = createSqliteDb(":memory:");
  await runMigrations(db, [
    { name: kernel0001.name, sql: kernel0001.sql },
    { name: kernel0002.name, sql: kernel0002.sql },
    ...TEST_MODULE.flatMap((m) => m.migrationen),
  ]);
  return db;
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
