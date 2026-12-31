/**
 * Kernel — Nummern-Service (Plan Kap. 4.3 & Schritt 12.2).
 * Vergabe in der DB-Transaktion mit Zeilen-Sperre (PostgreSQL: FOR UPDATE;
 * SQLite: BEGIN IMMEDIATE serialisiert ohnehin). UNIQUE-Constraint auf der
 * Rechnungsnummer kommt mit dem Rechnungs-Modul (Phase 3).
 */
import type { Db } from "../db/driver.js";
import { placeholders, placeholderAt } from "../db/driver.js";

export interface NummernVergabe {
  nummer: string;
  laufnummer: number;
}

function istPostgres(db: Db): boolean {
  return db.dialect === "postgres";
}

/** Zeile für das Jahr sicherstellen (idempotent). */
async function sichereZeile(tx: Db, jahr: number): Promise<void> {
  await tx.run(
    `INSERT INTO nummern_kontingent (jahr, letzte_nummer) VALUES (${placeholders(tx.dialect, 1)}, 0)
     ON CONFLICT (jahr) DO NOTHING`,
    [jahr],
  );
}

/**
 * Nächste Nummer für das Jahr vergeben.
 * Muss innerhalb einer Transaktion aufgerufen werden (tx).
 */
export async function naechsteNummer(
  tx: Db,
  jahr: number,
  praefix: string,
): Promise<NummernVergabe> {
  await sichereZeile(tx, jahr);

  // Zeilen-Sperre auf PostgreSQL; SQLite läuft über BEGIN IMMEDIATE.
  const lockSuffix = istPostgres(tx) ? " FOR UPDATE" : "";
  const zeile = await tx.one<{ letzte_nummer: number }>(
    `SELECT letzte_nummer FROM nummern_kontingent WHERE jahr = ${placeholders(tx.dialect, 1)}${lockSuffix}`,
    [jahr],
  );
  if (!zeile) {
    // Zeile nach sichereZeile() fehlt => Datenfehler, kein stilles 1.
    throw new Error(`Nummern-Kontingent für Jahr ${jahr} fehlt — Transaktion rollt zurück.`);
  }
  const naechste = zeile.letzte_nummer + 1;
  await tx.run(
    `UPDATE nummern_kontingent SET letzte_nummer = ${placeholderAt(tx.dialect, 1)} WHERE jahr = ${placeholderAt(tx.dialect, 2)}`,
    [naechste, jahr],
  );

  return {
    nummer: `${praefix}-${jahr}-${String(naechste).padStart(5, "0")}`,
    laufnummer: naechste,
  };
}
