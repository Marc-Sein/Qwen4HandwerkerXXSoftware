/**
 * SQLite-Treiber (node:sqlite, in Node >= 22.5 eingebaut — keine Native-Abhängigkeit).
 *用途: Entwicklung & Tests. Produktion läuft auf PostgreSQL (siehe postgres.ts).
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Db } from "./driver.js";
import { normalizeParams } from "./driver.js";

/** Werte, die node:sqlite als Parameter akzeptiert. */
type SqlValue = string | number | bigint | null | Uint8Array;

function args(params: readonly unknown[]): SqlValue[] {
  return normalizeParams(params) as SqlValue[];
}

export function createSqliteDb(file: string): Db {
  if (file !== ":memory:") {
    mkdirSync(dirname(file), { recursive: true });
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON;");
  if (file !== ":memory:") {
    try {
      db.exec("PRAGMA journal_mode = WAL;");
    } catch {
      /* WAL optional */
    }
  }

  // Verschränkte Transaktionen über SAVEPOINTs absichern.
  // Parallele äußere Transaktionen serialisieren (Mutex-Kette): sonst
  // releasen/rollen sich zwei Transaktionen auf derselben Connection
  // gegenseitig die falschen Savepoints weg.
  let depth = 0;
  let mutexKette: Promise<void> = Promise.resolve();

  const api: Db = {
    dialect: "sqlite",

    async all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      return db.prepare(sql).all(...args(params)) as T[];
    },

    async one<T>(sql: string, params: readonly unknown[] = []): Promise<T | null> {
      const row = db.prepare(sql).get(...args(params));
      return (row as T | undefined) ?? null;
    },

    async run(sql: string, params: readonly unknown[] = []): Promise<void> {
      db.prepare(sql).run(...args(params));
    },

    async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      if (depth > 0) {
        // Verschachtelt: Savepoint auf derselben Connection, kein Mutex nötig.
        db.exec(`SAVEPOINT sp${depth}`);
        depth += 1;
        try {
          const result = await fn(api);
          depth -= 1;
          db.exec(`RELEASE sp${depth}`);
          return result;
        } catch (err) {
          depth -= 1;
          try {
            db.exec(`ROLLBACK TO sp${depth}`);
          } catch {
            /* schon zurückgerollt */
          }
          throw err;
        }
      }
      // Äußere Transaktion: auf die Mutex-Kette warten, dann BEGIN IMMEDIATE.
      let freigeben!: () => void;
      const wartend = new Promise<void>((resolve) => { freigeben = resolve; });
      const vorher = mutexKette;
      mutexKette = vorher.then(() => wartend);
      await vorher;
      try {
        db.exec("BEGIN IMMEDIATE");
        depth += 1;
        try {
          const result = await fn(api);
          depth -= 1;
          db.exec("COMMIT");
          return result;
        } catch (err) {
          depth -= 1;
          try {
            db.exec("ROLLBACK");
          } catch {
            /* schon zurückgerollt */
          }
          throw err;
        }
      } finally {
        freigeben();
      }
    },

    async close(): Promise<void> {
      db.close();
    },
  };

  return api;
}
