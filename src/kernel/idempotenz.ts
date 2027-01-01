/**
 * Idempotenz-Schluessel fuer Schreib-Endpunkte: schickt der Client eine
 * Anfrage mit `x-idempotenz-schluessel` erneut (z. B. Offline-Replay),
 * wird die gespeicherte Antwort zurueckgegeben statt doppelt anzulegen.
 * Die Tabelle wird bei Bedarf angelegt (keine Migration noetig).
 *
 * Aufbewahrung: Schluessel bleiben TAGE_AUFBEWAHRUNG Tage lang bestehen
 * (Offline-Replays koennen Tage spaet kommen); danach raeumt idempotenzSpeichern
 * die Tabelle opportunistisch auf — hoechstens einmal pro Tag und Prozess.
 */
import type { Db } from "./db/driver.js";
import { placeholderAt } from "./db/driver.js";

/** Aufbewahrungsdauer in Tagen — danach ist ein Schluessel praktisch nie wieder gebraucht. */
const TAGE_AUFBEWAHRUNG = 30;
const EINE_TAGE_MS = 24 * 60 * 60 * 1000;
/** Zeitstempel des letzten Aufraeumens (pro Prozess; Aufräumen ist best effort). */
let letztesAufraeumen = 0;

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

/** Loescht alle Schluessel, die aelter als TAGE_AUFBEWAHRUNG Tage sind. */
export async function idempotenzAufraeumen(db: Db): Promise<void> {
  await stelleTabelleSicher(db);
  const cutoff = new Date(Date.now() - TAGE_AUFBEWAHRUNG * EINE_TAGE_MS).toISOString();
  await db.run(
    `DELETE FROM idempotenz_schluessel WHERE erstellt_am < ${placeholderAt(db.dialect, 1)}`,
    [cutoff],
  );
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
  // Opportunistisches Aufräumen: bei jedem Speichern, aber hoechstens
  // einmal pro Tag und Prozess — die Tabelle waechst so nicht unbegrenzt.
  const jetzt = Date.now();
  if (jetzt - letztesAufraeumen > EINE_TAGE_MS) {
    letztesAufraeumen = jetzt;
    try {
      await idempotenzAufraeumen(db);
    } catch {
      /* Aufräumen ist best effort — der Speichervorgang darf nicht scheitern */
    }
  }
  await db.run(
    `INSERT INTO idempotenz_schluessel (schluessel, status, antwort, erstellt_am) VALUES (${placeholderAt(db.dialect, 1)}, ${placeholderAt(db.dialect, 2)}, ${placeholderAt(db.dialect, 3)}, ${placeholderAt(db.dialect, 4)})
     ON CONFLICT (schluessel) DO NOTHING`,
    [schluessel, status, JSON.stringify(antwort), new Date().toISOString()],
  );
}
