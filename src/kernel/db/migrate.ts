/**
 * Kernel — versionierte Migrationen (Plan Kap. 3.1 & 3.3).
 * Jede Migration ist ein benannter SQL-Block; der Runner führt offene
 * Migrationen der Reihe nach aus und vermerkt sie in `schema_migrations`.
 */
import type { Db } from "./driver.js";
import { placeholders, renderSql, nowIso } from "./driver.js";

export interface Migration {
  /** Eindeutiger Name (z. B. "0001_kernel"). Die UEBERGEBENE Reihenfolge gilt —
   *  Kernel zuerst, dann Module in Abhängigkeitsreihenfolge (Fremdschlüssel
   *  zwischen Modulen). Nicht nach Name sortieren: SQLite toleriert das sonst,
   *  PostgreSQL erzeugt 42P01. */
  name: string;
  /** SQL-Text; `{{AUTOINCREMENT}}` wird je Dialekt aufgelöst */
  sql: string;
  /** Optionaler SQLite-eigener SQL-Text (ersetzt `sql` auf SQLite) */
  sqlite?: string;
  /** Optionaler PostgreSQL-eigener SQL-Text (ersetzt `sql` auf PostgreSQL) */
  postgres?: string;
  /**
   * SQLite: FK-Prüfung während der Migration aus (Tabelle neu aufbauen /
   * DROP TABLE). PRAGMA foreign_keys ist in der Transaktion wirkungslos,
   * daher schaltet der Runner es VOR dem BEGIN aus und nach dem COMMIT
   * wieder ein. Nur für Tabellen, die von anderen Tabellen referenziert
   * werden (z. B. kalender 0007: `termin`).
   */
  fkAus?: boolean;
}

/** Dialekt-spezifischen SQL einer Migration auswerten (Override wins). */
export function migrationSqlFuerDialect(
  migration: Migration,
  dialect: "sqlite" | "postgres",
): string {
  if (dialect === "postgres" && typeof migration.postgres === "string") return migration.postgres;
  if (dialect === "sqlite" && typeof migration.sqlite === "string") return migration.sqlite;
  return migration.sql;
}

function stripComments(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
}

function splitStatements(sql: string): string[] {
  return stripComments(sql)
    .split(/;\s*(?=\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export async function runMigrations(db: Db, migrations: readonly Migration[]): Promise<string[]> {
  await db.run(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const rows = await db.all<{ name: string }>("SELECT name FROM schema_migrations");
  const applied = new Set(rows.map((r) => r.name));

  // Reihenfolge wie uebergeben (Abhaengigkeiten!), NICHT nach Name sortieren.
  const neuAngewendet: string[] = [];

  for (const migration of migrations) {
    if (applied.has(migration.name)) continue;
    const sql = renderSql(migrationSqlFuerDialect(migration, db.dialect), db.dialect);
    const statements = splitStatements(sql);
    if (statements.length === 0) {
      throw new Error(`Migration ${migration.name} ist leer.`);
    }
    if (migration.fkAus && db.dialect === "sqlite") {
      // FK-Prüfung ausserhalb der Transaktion aus (PRAGMA ist darin wirkungslos).
      await db.run("PRAGMA foreign_keys = OFF");
      try {
        await db.transaction(async (tx) => {
          for (const statement of statements) {
            await tx.run(statement);
          }
          await tx.run(
            `INSERT INTO schema_migrations (name, applied_at) VALUES (${placeholders(db.dialect, 2)})`,
            [migration.name, nowIso()],
          );
        });
      } finally {
        await db.run("PRAGMA foreign_keys = ON");
      }
    } else {
      await db.transaction(async (tx) => {
        for (const statement of statements) {
          await tx.run(statement);
        }
        await tx.run(
          `INSERT INTO schema_migrations (name, applied_at) VALUES (${placeholders(db.dialect, 2)})`,
          [migration.name, nowIso()],
        );
      });
    }
    neuAngewendet.push(migration.name);
  }
  return neuAngewendet;
}
