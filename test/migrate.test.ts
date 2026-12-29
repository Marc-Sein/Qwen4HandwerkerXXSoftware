/** Migration-Runner-Tests (idempotent, versioniert — Plan Kap. 3.3/9). */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import { createSqliteDb } from "../src/kernel/db/sqlite";
import { runMigrations } from "../src/kernel/db/migrate";
import * as kernel0001 from "../src/kernel/migrations/0001_kernel";
import { kundenModul } from "../src/modules/kunden/index";

describe("Migration-Runner (Kernel)", () => {
  let db: Db;

  beforeEach(() => {
    db = createSqliteDb(":memory:");
  });

  afterEach(async () => {
    await db.close();
  });

  it("wendet alle Migrationen einmal an und ist beim zweiten Lauf ein No-op", async () => {
    const migrationen = [
      { name: kernel0001.name, sql: kernel0001.sql },
      ...kundenModul.migrationen,
    ];

    const erster = await runMigrations(db, migrationen);
    expect([...erster].sort()).toEqual([
      "0001_kernel",
      "0001_kunden",
      "0002_kunden_bemerkungen_vip",
      "0003_kunden_nummer",
      "0004_kunden_vuid",
      "0005_kunden_geo",
    ]);

    const zweiter = await runMigrations(db, migrationen);
    expect(zweiter.length).toBe(0);

    const vermerkt = await db.all<{ name: string }>("SELECT name FROM schema_migrations");
    expect(vermerkt.map((r) => r.name).sort()).toEqual([
      "0001_kernel",
      "0001_kunden",
      "0002_kunden_bemerkungen_vip",
      "0003_kunden_nummer",
      "0004_kunden_vuid",
      "0005_kunden_geo",
    ]);
  });
});
