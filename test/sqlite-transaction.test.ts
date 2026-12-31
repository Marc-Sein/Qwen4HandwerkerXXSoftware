/** SQLite-Transaktionen: parallele äußere Transaktionen müssen serialisiert
 *  werden (Mutex) und verschachtelte Savepoints bleiben korrekt. */
import { describe, it, expect, afterEach } from "vitest";
import { createSqliteDb } from "../src/kernel/db/sqlite";
import type { Db } from "../src/kernel/db/driver";

describe("SQLite-Transaktionen (Race-Fix)", () => {
  let db: Db;
  afterEach(async () => { await db?.close(); });

  it("parallele Transaktionen setzen beide Werte, Rollback bleibt isoliert", async () => {
    db = createSqliteDb(":memory:");
    await db.run("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
    await Promise.all([
      db.transaction(async (tx) => {
        await tx.run("INSERT INTO t (v) VALUES ('a')");
        await new Promise((r) => setTimeout(r, 20));
        await tx.run("INSERT INTO t (v) VALUES ('a2')");
      }),
      db.transaction(async (tx) => {
        await tx.run("INSERT INTO t (v) VALUES ('b')");
        await new Promise((r) => setTimeout(r, 20));
        await tx.run("INSERT INTO t (v) VALUES ('b2')");
      }),
      db.transaction(async (tx) => {
        await tx.run("INSERT INTO t (v) VALUES ('rollback')");
        throw new Error(" Abbruch");
      }).catch(() => {}),
    ]);
    const rows = await db.all<{ v: string }>("SELECT v FROM t ORDER BY v");
    expect(rows.map((r) => r.v)).toEqual(["a", "a2", "b", "b2"]);
  });

  it("verschachtelte Transaktion rollt nur den inneren Teil zurück", async () => {
    db = createSqliteDb(":memory:");
    await db.run("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
    await db.transaction(async (tx) => {
      await tx.run("INSERT INTO t (v) VALUES ('outer')");
      await tx.transaction(async (inner) => {
        await inner.run("INSERT INTO t (v) VALUES ('inner')");
        throw new Error("inner Abbruch");
      }).catch(() => {});
      await tx.run("INSERT INTO t (v) VALUES ('outer2')");
    });
    const rows = await db.all<{ v: string }>("SELECT v FROM t ORDER BY v");
    expect(rows.map((r) => r.v)).toEqual(["outer", "outer2"]);
  });
});
