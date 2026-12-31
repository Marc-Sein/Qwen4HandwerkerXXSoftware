/**
 * PostgreSQL-Treiber (Produktion auf dem Synology NAS, Plan Kap. 6.1).
 * Transaktionen prüfen echte Zeilen-Sperren (FOR UPDATE) — wichtig für die Nummernvergabe.
 */
import pg from "pg";
import type { Db } from "./driver.js";
import { normalizeParams } from "./driver.js";

export async function createPostgresDb(url: string): Promise<Db> {
  const pool = new pg.Pool({ connectionString: url });

  // Kurz verbinden, damit fehlerhafte URLs früh fallen.
  const probe = await pool.connect();
  probe.release();

  let savepointZaehler = 0;
  const txDbFrom = (client: pg.PoolClient): Db => ({
    dialect: "postgres",
    async all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      const res = await client.query(sql, normalizeParams(params) as never[]);
      return res.rows as T[];
    },
    async one<T>(sql: string, params: readonly unknown[] = []): Promise<T | null> {
      const res = await client.query(sql, normalizeParams(params) as never[]);
      return (res.rows[0] as T | undefined) ?? null;
    },
    async run(sql: string, params: readonly unknown[] = []): Promise<void> {
      await client.query(sql, normalizeParams(params) as never[]);
    },
    async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      // Verschachtelt => SAVEPOINT mit eindeutigem Namen pro Ebene
      // (sonst ersetzt ein zweites Nesting das erste und Rollback geht verloren).
      const name = `sp${++savepointZaehler}`;
      await client.query(`SAVEPOINT ${name}`);
      try {
        const result = await fn(txDbFrom(client));
        await client.query(`RELEASE SAVEPOINT ${name}`);
        return result;
      } catch (err) {
        await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
        throw err;
      }
    },
    async close(): Promise<void> {
      /* wird über pool.close() erledigt */
    },
  });

  const api: Db = {
    dialect: "postgres",

    async all<T>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      return txDbFrom(pool as unknown as pg.PoolClient).all<T>(sql, params);
    },
    async one<T>(sql: string, params: readonly unknown[] = []): Promise<T | null> {
      return txDbFrom(pool as unknown as pg.PoolClient).one<T>(sql, params);
    },
    async run(sql: string, params: readonly unknown[] = []): Promise<void> {
      await txDbFrom(pool as unknown as pg.PoolClient).run(sql, params);
    },

    async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(txDbFrom(client));
        await client.query("COMMIT");
        return result;
      } catch (err) {
        try {
          await client.query("ROLLBACK");
        } catch {
          /* Verbindung may already be broken */
        }
        throw err;
      } finally {
        client.release();
      }
    },

    async close(): Promise<void> {
      await pool.end();
    },
  };

  return api;
}
