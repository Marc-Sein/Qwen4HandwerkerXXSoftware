/**
 * Kernel — Audit-Log (Plan Kap. 3.1 & 4.8): append-only, wer/wann/was.
 * Auf Application-Ebene gibt es kein UPDATE/DELETE für dieses Log.
 */
import type { Db } from "../db/driver.js";
import { placeholders, nowIso } from "../db/driver.js";

export interface AuditEintrag {
  /** Akteur: Benutzername oder "KI" (Plan Kap. 4.9) */
  benutzer: string;
  /** z. B. "LOGIN", "KUNDEN_ANLEGEN", "EINSTELLUNGEN_AENDERN", "NUMMER_VERGEBEN" */
  aktion: string;
  /** betroffenes Objekt, z. B. "kunde:12" */
  objekt: string;
  /** optionale Details (werden als JSON gespeichert) */
  detail?: unknown;
}

export async function logAudit(db: Db, eintrag: AuditEintrag): Promise<void> {
  await db.run(
    `INSERT INTO audit_log (zeit, benutzer, aktion, objekt, detail) VALUES (${placeholders(db.dialect, 5)})`,
    [
      nowIso(),
      eintrag.benutzer,
      eintrag.aktion,
      eintrag.objekt,
      eintrag.detail === undefined ? null : JSON.stringify(eintrag.detail),
    ],
  );
}

export async function leseAuditLog(
  db: Db,
  limit = 100,
): Promise<Array<{ id: number; zeit: string; benutzer: string; aktion: string; objekt: string; detail: string | null }>> {
  return db.all(
    `SELECT id, zeit, benutzer, aktion, objekt, detail FROM audit_log ORDER BY id DESC LIMIT ${limit}`,
  );
}
