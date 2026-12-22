/**
 * Kernel — Auth-Dienst: Login/Logout/Sitzungen (Plan Kap. 4.8 & 12.1 Schritt 2).
 * Sitzungen sind server-seitig (DB) und laufen nach 7 Tagen ab;
 * das Token liegt in einem httpOnly-Cookie.
 */
import { randomBytes } from "node:crypto";
import type { Db } from "../db/driver.js";
import { placeholders, placeholderAt, nowIso } from "../db/driver.js";
import { hashPasswort, verifyPasswort } from "./password.js";

export type Rolle = "ADMIN" | "NUR_LESEN";

export interface Benutzer {
  id: number;
  name: string;
  rolle: Rolle;
  aktiv: number;
}

export const SITZUNGS_COOKIE = "sitzung";
const SITZUNG_TAGE = 7;

export async function login(
  db: Db,
  name: string,
  passwort: string,
): Promise<{ token: string; benutzer: Benutzer } | null> {
  const zeile = await db.one<{
    id: number;
    name: string;
    passwort_hash: string;
    rolle: Rolle;
    aktiv: number;
  }>(
    `SELECT id, name, passwort_hash, rolle, aktiv FROM benutzer WHERE name = ${placeholders(db.dialect, 1)}`,
    [name],
  );
  if (!zeile || zeile.aktiv !== 1) return null;
  const ok = await verifyPasswort(zeile.passwort_hash, passwort);
  if (!ok) return null;

  const token = randomBytes(32).toString("hex");
  const jetzt = nowIso();
  const ablauf = new Date(Date.now() + SITZUNG_TAGE * 24 * 60 * 60 * 1000).toISOString();
  await db.run(
    `INSERT INTO sitzung (token, benutzer_id, erstellt_am, laeuft_ab, ultimo_zugriff_am)
     VALUES (${placeholders(db.dialect, 5)})`,
    [token, zeile.id, jetzt, ablauf, jetzt],
  );
  return {
    token,
    benutzer: { id: zeile.id, name: zeile.name, rolle: zeile.rolle, aktiv: zeile.aktiv },
  };
}

export async function benutzerVonToken(db: Db, token: string): Promise<Benutzer | null> {
  if (!token) return null;
  const jetzt = nowIso();
  const zeile = await db.one<{
    id: number;
    name: string;
    rolle: Rolle;
    aktiv: number;
    laeuft_ab: string;
  }>(
    `SELECT s.token, b.id, b.name, b.rolle, b.aktiv, s.laeuft_ab
     FROM sitzung s JOIN benutzer b ON b.id = s.benutzer_id
     WHERE s.token = ${placeholders(db.dialect, 1)}`,
    [token],
  );
  if (!zeile || zeile.aktiv !== 1) return null;
  if (zeile.laeuft_ab < jetzt) return null;
  await db.run(
    `UPDATE sitzung SET ultimo_zugriff_am = ${placeholderAt(db.dialect, 1)} WHERE token = ${placeholderAt(db.dialect, 2)}`,
    [jetzt, token],
  );
  return { id: zeile.id, name: zeile.name, rolle: zeile.rolle, aktiv: zeile.aktiv };
}

export async function logout(db: Db, token: string): Promise<void> {
  await db.run(`DELETE FROM sitzung WHERE token = ${placeholders(db.dialect, 1)}`, [token]);
}

export async function legeBenutzerAn(
  db: Db,
  opts: { name: string; passwort: string; rolle?: Rolle },
): Promise<Benutzer> {
  const hash = await hashPasswort(opts.passwort);
  const rolle = opts.rolle ?? "ADMIN";
  await db.run(
    `INSERT INTO benutzer (name, passwort_hash, rolle, aktiv, erstellt_am) VALUES (${placeholders(db.dialect, 5)})`,
    [opts.name, hash, rolle, 1, nowIso()],
  );
  const zeile = await db.one<{ id: number; name: string; rolle: Rolle; aktiv: number }>(
    `SELECT id, name, rolle, aktiv FROM benutzer WHERE name = ${placeholders(db.dialect, 1)}`,
    [opts.name],
  );
  if (!zeile) throw new Error("Benutzer konnte nicht angelegt werden.");
  return zeile;
}
