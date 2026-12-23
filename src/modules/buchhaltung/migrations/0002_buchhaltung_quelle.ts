/**
 * Modul "Buchhaltung" — Quelle der Zahlungszeile (CSV-Upload vs. Bank-
 * Direktabgleich ueber FinTS). Bestandspaetere Migration: alte Zeilen bleiben
 * "CSV" (Standard), direkte Abrufe werden als "FINTS" gekennzeichnet.
 */
export const name = "0002_buchhaltung_quelle";

export const sql = `ALTER TABLE zahlung ADD COLUMN quelle TEXT NOT NULL DEFAULT 'CSV';`;