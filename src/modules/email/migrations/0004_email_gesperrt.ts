/**
 * Modul "E-Mail" — Migration 0004: Sperr-Flag fuer Mails (Nutzer-Wunsch
 * 29.12.2026). Der Spam-Knopf in der Werbung-Kategorie setzt gesperrt = 1;
 * gesperrte Mails bleiben sichtbar, werden aber als "Gesperrt" markiert.
 */
export const name = "0004_email_gesperrt";

export const sql = `
ALTER TABLE email ADD COLUMN gesperrt INTEGER NOT NULL DEFAULT 0;
`;