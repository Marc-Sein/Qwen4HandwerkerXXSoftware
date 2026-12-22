/** Hinweise- und Bulk-Einstellungs-Tests (Erinnerungs-Loop). */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import { legeBenutzerAn } from "../src/kernel/auth/service";

describe("Hinweise und Bulk-Einstellungen", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    cookie = await loginAdmin(app);
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it("Bulk-PUT speichert mehrere Einstellungen auf einmal", async () => {
    const res = await app.inject({
      method: "PUT",
      url: "/api/einstellungen/bulk",
      headers: { cookie },
      payload: { werte: { faelligkeit_tage: "7", erinnerung_rechnung_luecke_tage: "3" } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, geschluesselt: 2 });

    const alle = (await app.inject({ method: "GET", url: "/api/einstellungen", headers: { cookie } }))
      .json() as Record<string, string>;
    expect(alle.faelligkeit_tage).toBe("7");
    expect(alle.erinnerung_rechnung_luecke_tage).toBe("3");
  });

  it("Hinweise: ohne Rechnungen greift die Luecke-Warnung", async () => {
    const res = await app.inject({ method: "GET", url: "/api/hinweise", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const hinweise = res.json() as Array<{ code: string }>;
    expect(hinweise.some((h) => h.code === "RECHNUNG_LUECKE")).toBe(true);
  });

  it("Ueberfaellige Rechnung erzeugt Mahn-Hinweis", async () => {
    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Test", nachname: "Ueberfaellig", ort: "Potsdam" },
    });
    const kundeId = (kunde.json() as { id: number }).id;
    const draft = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId,
        faellig: "2026-11-01",
        positionen: [{ beschreibung: "Leistung", menge: 1, einzelpreis: 100, ustSatz: 19 }],
      },
    });
    const rechnungId = (draft.json() as { id: number }).id;
    await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnungId}/finalisieren`,
      headers: { cookie },
      payload: {},
    });

    const hinweise = (await app.inject({ method: "GET", url: "/api/hinweise", headers: { cookie } }))
      .json() as Array<{ code: string }>;
    expect(hinweise.some((h) => h.code === "MAHN_UEBERFAELLIG")).toBe(true);

    const pruefen = await app.inject({ method: "POST", url: "/api/hinweise/pruefen", headers: { cookie } });
    expect(pruefen.statusCode).toBe(200);
  });

  it("NUR_LESEN: Hinweise lesen ja, pruefen nein", async () => {
    await legeBenutzerAn(db, { name: "lesend", passwort: "Lesen12345!", rolle: "NUR_LESEN" });
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "lesend", passwort: "Lesen12345!" },
    });
    const raw = login.headers["set-cookie"];
    const lesendCookie = (Array.isArray(raw) ? String(raw[0]) : String(raw)).split(";")[0];

    const lesen = await app.inject({ method: "GET", url: "/api/hinweise", headers: { cookie: lesendCookie } });
    expect(lesen.statusCode).toBe(200);
    const pruefen = await app.inject({ method: "POST", url: "/api/hinweise/pruefen", headers: { cookie: lesendCookie } });
    expect(pruefen.statusCode).toBe(403);
  });
});