/**
 * Modul "Kalender" — Migration 0005: Rueckverfolgung des bidirektionalen
 * CalDAV-Syncs (Memo 0.16.0, Phase 4). `caldav_synced_am` merkt, wann ein
 * Termin zuletzt mit dem NAS-Kalender abgeglichen wurde; NULL bedeutet
 * "nie synchronisiert oder lokal geaendert (dirty)" und wird beim naechsten
 * Sync aufs NAS gepusht.
 */
export const name = "0005_kalender_sync_rueckverfolgung";

export const sql = `
ALTER TABLE termin ADD COLUMN caldav_synced_am TEXT;
`;