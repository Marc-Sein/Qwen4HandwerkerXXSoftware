/**
 * Modul "Kalender" — Migration 0002: CalDAV-Abgleich (Synology-NAS-Sync).
 * caldav_uid verknuepelt einen lokalen Termin mit dem VEVENT auf dem NAS;
 * der Unique-Index verhindert Doppelimporte.
 */
export const name = "0002_kalender_caldav";

export const sql = `
ALTER TABLE termin ADD COLUMN caldav_uid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_termin_caldav_uid ON termin (caldav_uid) WHERE caldav_uid IS NOT NULL;
`;