/** Auth-Tests: Login/Logout/Sitzung, Rollen-Gate, Audit (Schritt 12.1.2). */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { legeBenutzerAn, loginOhnePasswort } from "../src/kernel/auth/service";
import {
  createTestDb,
  createTestApp,
  seedAdmin,
  loginAdmin,
  cookieAusAntwort,
  TEST_PASSWORT,
} from "./helpers";

describe("Auth (Kernel)", () => {
  let db: Db;
  let app: FastifyInstance;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    app = (await createTestApp(db)).app;
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it("Login liefert Sitzungs-Cookie und Benutzerdaten", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "admin", passwort: TEST_PASSWORT },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.benutzer.name).toBe("admin");
    expect(body.benutzer.rolle).toBe("ADMIN");
    const cookie = cookieAusAntwort(res);
    expect(cookie.startsWith("sitzung=")).toBe(true);

    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().name).toBe("admin");
  });

  it("falsches Passwort => 401", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "admin", passwort: "falsch" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("unbekannter Benutzer => 401", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "gibt es nicht", passwort: TEST_PASSWORT },
    });
    expect(res.statusCode).toBe(401);
  });

  it("Geschützte Routen ohne Sitzung => 401", async () => {
    const res = await app.inject({ method: "GET", url: "/api/kunden" });
    expect(res.statusCode).toBe(401);
  });

  it("Health ist ohne Anmeldung erreichbar", async () => {
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
  });

  it("Logout beendet die Sitzung", async () => {
    const cookie = await loginAdmin(app);
    const logout = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie },
    });
    expect(logout.statusCode).toBe(200);

    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(401);
  });

  it("Rolle NUR_LESEN: liest, schreibt aber nicht (außer Logout)", async () => {
    await legeBenutzerAn(db, { name: "lesend", passwort: TEST_PASSWORT, rolle: "NUR_LESEN" });
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "lesend", passwort: TEST_PASSWORT },
    });
    const cookie = cookieAusAntwort(res);

    const liste = await app.inject({ method: "GET", url: "/api/kunden", headers: { cookie } });
    expect(liste.statusCode).toBe(200);

    const anlage = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Test" },
    });
    expect(anlage.statusCode).toBe(403);

    const logout = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie },
    });
    expect(logout.statusCode).toBe(200);
  });

  it("Login und Logout werden im Audit-Log erfasst", async () => {
    const cookie = await loginAdmin(app);
    await app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie } });
    const eintraege = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    const aktionen = eintraege.map((e) => e.aktion);
    expect(aktionen.includes("LOGIN")).toBe(true);
    expect(aktionen.includes("LOGOUT")).toBe(true);
  });

  // ---- Dev-Login ohne Passwort (0.19.0, Nutzer-Entscheidung 28.12.2026) ----
  // Vor dem Release wieder Pflicht: diese Faelle dokumentieren den Dev-Pfad.

  it("loginOhnePasswort: leerer Name loggt den ersten aktiven ADMIN ein", async () => {
    const result = await loginOhnePasswort(db, "");
    expect(result?.benutzer.name).toBe("admin");
    expect(result?.benutzer.rolle).toBe("ADMIN");
    expect(result?.token.length).toBeGreaterThan(0);
  });

  it("loginOhnePasswort: Name loggt genau diesen Benutzer, ohne Passwort", async () => {
    await legeBenutzerAn(db, { name: "zweiter", passwort: TEST_PASSWORT, rolle: "NUR_LESEN" });
    const result = await loginOhnePasswort(db, "zweiter");
    expect(result?.benutzer.name).toBe("zweiter");
  });

  it("loginOhnePasswort: unbekannter oder inaktiver Name => null", async () => {
    expect(await loginOhnePasswort(db, "gibt es nicht")).toBeNull();
    await db.run("UPDATE benutzer SET aktiv = 0 WHERE name = 'admin'", []);
    expect(await loginOhnePasswort(db, "admin")).toBeNull();
    expect(await loginOhnePasswort(db, "")).toBeNull();
  });

  it("dev-login-Endpunkt erzeugt eine Sitzung (nur ausserhalb Produktion)", async () => {
    const res = await app.inject({ method: "GET", url: "/api/auth/dev-login" });
    expect(res.statusCode).toBe(200);
    const cookie = cookieAusAntwort(res);
    expect(cookie.startsWith("sitzung=")).toBe(true);
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().name).toBe("admin");
  });
});
