/**
 * Modul "Kalender" — Zeilen-Schutz gegen Doppelabrechnung (Memo 0.16.0,
 * Befund 5): `abgerechnet_rechnung_id` merkt auf jeder Zeitzeile, welche
 * (finalisierte oder als Entwurf laufende) Rechnung die Stunden uebernommen
 * hat. `holeZeitPositionen` laesst belegte Zeilen weg; das Loschen eines
 * Entwurfs gibt die Zeiten wieder frei.
 */
export const name = "0004_kalender_zeit_abrechnung";

export const sql = `
ALTER TABLE zeit_eintrag ADD COLUMN abgerechnet_rechnung_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_zeit_abrechnung ON zeit_eintrag (abgerechnet_rechnung_id);
`;