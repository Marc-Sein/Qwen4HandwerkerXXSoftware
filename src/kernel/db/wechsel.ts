/**
 * Kernel — Umschaltbare Datenbank (Demo-/Trainee-Modus, Nutzer-Wunsch
 * 31.12.2026). Ein Delegator, der die gesamte `Db`-Schnittstelle nach vorn
 * weiterreicht — aber an einwechselbares Ziel. Alle Module erhalten `ctx.db`
 * einmal und arbeiten damit; durch `wechsle(demoDb)` / `wechsle(realDb)`
 * wechselt die Whole-App die Datenbank OHNE dass ein Modul geaendert werden
 * muss. So ist der Demo-Modus ein reiner Umschalter, kein Umbau.
 */
import type { Db } from "./driver.js";

export interface WechselDb extends Db {
  /** Aktuelles Ziel auswechseln (Echt-DB <-> Demo-DB). */
  wechsle(ziel: Db): void;
  /** Aktuelles Ziel abfragen. */
  holeZiel(): Db;
}

export function schaffWechselDb(init: Db): WechselDb {
  let ziel = init;
  return {
    get dialect() {
      return ziel.dialect;
    },
    async all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      return ziel.all<T>(sql, params);
    },
    async one<T>(sql: string, params: readonly unknown[] = []): Promise<T | null> {
      return ziel.one<T>(sql, params);
    },
    async run(sql: string, params: readonly unknown[] = []): Promise<void> {
      return ziel.run(sql, params);
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      return ziel.transaction(fn);
    },
    async close(): Promise<void> {
      return ziel.close();
    },
    wechsle(n: Db): void {
      ziel = n;
    },
    holeZiel(): Db {
      return ziel;
    },
  };
}