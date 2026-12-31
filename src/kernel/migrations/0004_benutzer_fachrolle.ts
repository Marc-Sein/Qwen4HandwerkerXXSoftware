/**
 * Ein Mitarbeiter, zwei Rollen: fachliche Rolle getrennt von der
 * System-Rolle (ADMIN/NUR_LESEN). BUERO = Büro/Verkauf,
 * AUSSENDIENST = Techniker vor Ort. Default BUERO.
 */
export const name = "0004_benutzer_fachrolle";

export const sql = `
ALTER TABLE benutzer ADD COLUMN fachrolle TEXT NOT NULL DEFAULT 'BUERO'
  CHECK (fachrolle IN ('BUERO', 'AUSSENDIENST'));
`;
