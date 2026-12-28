/**
 * Modul "Lager" — EK- und UVP-Preise am Artikel.
 *
 * ek_preis  = Einkaufspreis (Netto) — fuer Marge/Deckungsbeitrag im Lager.
 * uvp_preis = Unverkaufspreis (Netto) — empfohlener Verkaufspreis, abweichend
 *             vom VK; beide Default 0 = nicht gepflegt.
 */
export const name = "0002_lager_preise";

export const sql = `
ALTER TABLE artikel ADD COLUMN ek_preis REAL NOT NULL DEFAULT 0;
ALTER TABLE artikel ADD COLUMN uvp_preis REAL NOT NULL DEFAULT 0;
`;