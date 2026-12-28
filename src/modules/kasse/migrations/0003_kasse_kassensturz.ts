/**
 * Kasse — Kassensturz (Plan 3.3): gezählter Bargeldbestand gegen den
 * rechnerischen Bestand. Die Differenz wird dokumentiert (GoBD — keine
 * stillte Korrektur, jeder Zähl-Vorgang bleibt erhalten).
 */
export const name = "0003_kasse_kassensturz";

export const sql = `
CREATE TABLE IF NOT EXISTS kassensturz (
  id {{AUTOINCREMENT}},
  stichtag TEXT NOT NULL,
  gezaeht REAL NOT NULL,
  rechnerisch REAL NOT NULL,
  differenz REAL NOT NULL,
  notiz TEXT NOT NULL DEFAULT '',
  erstellt_von TEXT NOT NULL,
  erstellt_am TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kassensturz_stichtag ON kassensturz (stichtag);
`;