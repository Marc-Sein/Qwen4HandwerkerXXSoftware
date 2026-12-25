/**
 * Modul "Kalender" — Migration 0006: Zeiterfassung an Mitarbeiter koppeln
 * (Memo 0.16.0, Phase 4). `mitarbeiter` ist die Person, die die Zeit
 * erfasst hat (getrennt vom reinen Audit-Feld `erstellt_von`). Altbestand
 * wird per Backfill aus `erstellt_von` gefuellt.
 */
export const name = "0006_kalender_mitarbeiter";

export const sql = `
ALTER TABLE zeit_eintrag ADD COLUMN mitarbeiter TEXT NOT NULL DEFAULT '';
UPDATE zeit_eintrag SET mitarbeiter = erstellt_von;
`;