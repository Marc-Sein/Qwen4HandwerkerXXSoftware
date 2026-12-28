/**
 * Kasse — Ausfall-Zeiträume (Plan 2.5, BMF-Vorgaben): dokumentiert, wann die
 * TSE nicht erreichbar war (Ausfallbeginn/-ende) und wie viele Vorgänge
 * betroffen sind. GoBD: kein Löschen, jeder Ausfallzeitraum bleibt erhalten.
 *
 * Automatische Erfassung: ein TSE-Fehler (während Verkauf-Finalisierung oder
 * Storno) öffnet einen Ausfallzeitraum; der nächste erfolgreiche TSE-Vorgang
 * schließt ihn wieder. Manuelle Einträge sind möglich (grund = "manuell").
 */
export const name = "0004_kasse_ausfall";

export const sql = `
CREATE TABLE IF NOT EXISTS kasse_ausfall (
  id {{AUTOINCREMENT}},
  ausfall_beginn TEXT NOT NULL,
  ausfall_ende TEXT,
  grund TEXT NOT NULL DEFAULT '',
  meldung TEXT NOT NULL DEFAULT '',
  anzahl_betroffene_vorgaenge INTEGER NOT NULL DEFAULT 0,
  manuell INTEGER NOT NULL DEFAULT 0,
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kasse_ausfall_beginn ON kasse_ausfall (ausfall_beginn);
`;