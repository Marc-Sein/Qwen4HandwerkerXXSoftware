/**
 * Kasse — Vorgang kann mit einer Rechnung verknüpft werden (Plan 1.5):
 * Kunde zahlt eine Rechnung an der Kasse. Die Verknüpfung erlaubt dem
 * Buchhaltung-Modul, die Zahlung zuzuordnen und den Rechnungs-Zahlungsstatus
 * zu setzen (OFFEN/TEILBEZAHLT/BEZAHLT).
 *
 * Ohne FK-Constraint: die Migration läuft unabhängig von der
 * Rechnungs-Migration (Reihenfolge der Module), und die Gültigkeit
 * prüft der Kassen-Service beim Anlegen (nur finalisierte Rechnungen).
 */
export const name = "0002_kasse_rechnung";

export const sql = `
ALTER TABLE kasse_vorgang ADD COLUMN rechnung_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_kasse_vorgang_rechnung ON kasse_vorgang (rechnung_id);
`;