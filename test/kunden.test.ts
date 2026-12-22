/** Kunden-Modul-Tests: CRUD, Suche, Outbox-Event, Audit (Phase 1). */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";

describe("Modul Kunden", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    app = (await createTestApp(db)).app;
    cookie = await loginAdmin(app);
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it("legt einen Kunden an (201), Event + Audit entstehen", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: {
        vorname: "Anton",
        nachname: "Müller",
        strasse: "Teststraße 1",
        plz: "12345",
        ort: "Berlin",
      },
    });
    expect(res.statusCode).toBe(201);
    const { id } = res.json();
    expect(typeof id).toBe("number");

    // Transactional-Outbox: genau ein Event, im selben Schritt geschrieben
    const outbox = await db.all<{ event_typ: string; payload: string }>(
      "SELECT event_typ, payload FROM outbox",
    );
    expect(outbox.length).toBe(1);
    expect(outbox[0]?.event_typ).toBe("KundeAngelegt");
    const payload = JSON.parse(outbox[0]?.payload ?? "{}");
    expect(payload.kundeId).toBe(id);
    expect(payload.name).toContain("Müller");

    const audit = await db.all<{ aktion: string; objekt: string }>(
      "SELECT aktion, objekt FROM audit_log",
    );
    expect(audit.some((e) => e.aktion === "KUNDEN_ANLEGEN" && e.objekt === `kunde:${id}`)).toBe(true);
  });

  it("lehnt Kunde ohne Nachname ab (400)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Anton" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("Liste und Suche finden den Kunden", async () => {
    await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Anton", nachname: "Müller", ort: "Berlin" },
    });
    await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Bruno", nachname: "Schmidt", ort: "Hamburg" },
    });

    const alle = await app.inject({ method: "GET", url: "/api/kunden", headers: { cookie } });
    expect(alle.statusCode).toBe(200);
    expect(alle.json().length).toBe(2);

    const suche = await app.inject({
      method: "GET",
      url: "/api/kunden?q=M%C3%BCller",
      headers: { cookie },
    });
    expect(suche.statusCode).toBe(200);
    const treffer = suche.json();
    expect(treffer.length).toBe(1);
    expect(treffer[0].nachname).toBe("Müller");
  });

  it("Einzel-Abruf: 200 / 404", async () => {
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Einzig" },
    });
    const { id } = angelegt.json();

    const ok = await app.inject({
      method: "GET",
      url: `/api/kunden/${id}`,
      headers: { cookie },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().nachname).toBe("Einzig");

    const fehl = await app.inject({
      method: "GET",
      url: "/api/kunden/999999",
      headers: { cookie },
    });
    expect(fehl.statusCode).toBe(404);
  });

  it("Ändern wirkt und wird auditiert", async () => {
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Änderer", ort: "Berlin" },
    });
    const { id } = angelegt.json();

    const änderung = await app.inject({
      method: "PUT",
      url: `/api/kunden/${id}`,
      headers: { cookie },
      payload: { ort: "Hamburg" },
    });
    expect(änderung.statusCode).toBe(200);

    const aktuell = await app.inject({
      method: "GET",
      url: `/api/kunden/${id}`,
      headers: { cookie },
    });
    expect(aktuell.json().ort).toBe("Hamburg");

    const audit = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    expect(audit.some((e) => e.aktion === "KUNDEN_AENDERN")).toBe(true);
  });

  it("PUT ohne Felder => 400; PUT auf unbekannten Kunden => 404", async () => {
    const leer = await app.inject({
      method: "PUT",
      url: "/api/kunden/1",
      headers: { cookie },
      payload: {},
    });
    expect(leer.statusCode).toBe(404); // Kunde 1 existiert nicht

    await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Vorhanden" },
    });
    const ohneFelder = await app.inject({
      method: "PUT",
      url: "/api/kunden/1",
      headers: { cookie },
      payload: {},
    });
    expect(ohneFelder.statusCode).toBe(400);
  });
});
