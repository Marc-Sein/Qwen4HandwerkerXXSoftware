/**
 * DB-Fabrik: wählt den Treiber anhand der Konfiguration.
 *  - DATABASE_URL = postgres://…  => PostgreSQL (Produktion/NAS)
 *  - sonst                          => SQLite-Datei (Entwicklung/Tests)
 */
import type { Db } from "./driver.js";
import { createSqliteDb } from "./sqlite.js";
import { createPostgresDb } from "./postgres.js";
import { dbPfad } from "../pfade.js";

export interface DbOptions {
  databaseUrl?: string | undefined;
  sqlitePath?: string | undefined;
}

export async function createDb(opts: DbOptions): Promise<Db> {
  const url = opts.databaseUrl?.trim() ?? "";
  if (url.length > 0 && /^(postgres|postgresql):\/\//i.test(url)) {
    return createPostgresDb(url);
  }
  return createSqliteDb(opts.sqlitePath?.trim() || dbPfad());
}

export type { Db, Dialect } from "./driver.js";
export { placeholders, renderSql, normalizeParams, nowIso } from "./driver.js";
