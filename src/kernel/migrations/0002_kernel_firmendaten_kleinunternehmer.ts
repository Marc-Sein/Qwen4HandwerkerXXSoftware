/**
 * Kernel-Migration 0002: Kleinunternehmer-Kennzeichnung (§ 19 UStG) auf den
 * Firmendaten. Das Feld existiert bereits im Firmendaten-Typ und im
 * PUT-Schema, wurde aber nie gespeichert — hier fehlt die Spalte.
 * 0 = Regelbesteuerung, 1 = Kleinunternehmer (§ 19 UStG, Rechnung ohne USt).
 */
export const name = "0002_kernel_firmendaten_kleinunternehmer";

export const sql = `
ALTER TABLE firmendaten ADD COLUMN kleinunternehmer INTEGER NOT NULL DEFAULT 0;
`;