/**
 * Lager — Lieferant am Artikel (Nutzer-Wunsch 29.12.2026): der Lieferant
 * wird je Artikel gepflegt (Bestellung/Nachbestellung), Textfeld, leer =
 * kein Lieferant hinterlegt.
 */
export const name = "0003_lager_lieferant";

export const sql = `
ALTER TABLE artikel ADD COLUMN lieferant TEXT NOT NULL DEFAULT '';
`;