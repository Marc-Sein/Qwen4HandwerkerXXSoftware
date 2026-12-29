/**
 * Modul "E-Mail" — Migration 0005: Erledigt-Flag (Nutzer-Wunsch
 * 29.12.2026). Sobald auf eine Mail geantwortet wird (Antwort-Entwurf
 * angelegt), markiert die Originalmail erledigt = 1 — sie bleibt sichtbar
 * bekommt aber ein gruenes "Erledigt"-Label.
 */
export const name = "0005_email_erledigt";

export const sql = `
ALTER TABLE email ADD COLUMN erledigt INTEGER NOT NULL DEFAULT 0;
`;