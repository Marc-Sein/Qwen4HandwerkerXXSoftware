/**
 * Idempotenz-Schluessel fuer Schreib-Endpunkte: schickt der Client eine
 * Anfrage mit `x-idempotenz-schluessel` erneut (z. B. Offline-Replay),
 * wird die gespeicherte Antwort zurueckgegeben statt doppelt anzulegen.
 * Die Tabelle wird bei Bedarf angelegt (keine Migration noetig).
 */
import type { Db } from "./db/driver.js";
import { placeholderAt } from "./db/driver.js";

async function stelleTabelleSicher(db: Db): Promise<void> {
  await db.run(
    `CREATE TABLE IF NOT EXISTS idempotenz_schluessel (
       schluessel TEXT PRIMARY KEY,
       status INTEGER NOT NULL,
       antwort TEXT NOT NULL,
       erstellt_am TEXT NOT NULL
     )`,
  );
}

export interface IdempotenzTreffer {
  status: number;
  antwort: unknown;
}

export async function idempotenzTreffer(db: Db, schluessel: string): Promise<IdempotenzTreffer | null> {
  await stelleTabelleSicher(db);
  const zeile = await db.one<{ status: number; antwort: string }>(
    `SELECT status, antwort FROM idempotenz_schluessel WHERE schluessel = ${placeholderAt(db.dialect, 1)}`,
    [schluessel],
  );
  if (!zeile) return null;
  try {
    return { status: zeile.status, antwort: JSON.parse(zeile.antwort) };
  } catch {
    return null;
  }
}

export async function idempotenzSpeichern(db: Db, schluessel: string, status: number, antwort: unknown): Promise<void> {
  await stelleTabelleSicher(db);
  await db.run(
    `INSERT INTO idempotenz_schluessel (schluessel, status, antwort, erstellt_am) VALUES (${placeholderAt(db.dialect, 1)}, ${placeholderAt(db.dialect, 2)}, ${placeholderAt(db.dialect, 3)}, ${placeholderAt(db.dialect, 4)})
     ON CONFLICT (schluessel) DO NOTHING`,
    [schluessel, status, JSON.stringify(antwort), new Date().toISOString()],
  );
}
