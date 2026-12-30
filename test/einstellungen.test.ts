/** Einstellungs-Tests: Firmendaten + Key/Value-Einstellungen (Schritt 12.1.6). */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";

describe("Einstellungen & Firmendaten (Kernel)", () => {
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

  it("Firmendaten starten leer und lassen sich pflegen", async () => {
    const leer = await app.inject({
      method: "GET",
      url: "/api/einstellungen/firma",
      headers: { cookie },
    });
    expect(leer.statusCode).toBe(200);
    expect(leer.json().name).toBe("");

    const gepflegt = await app.inject({
      method: "PUT",
      url: "/api/einstellungen/firma",
      headers: { cookie },
      payload: { name: "Müller Handwerk", ort: "Berlin", steuer_nr: "123/456/789" },
    });
    expect(gepflegt.statusCode).toBe(200);
    expect(gepflegt.json().name).toBe("Müller Handwerk");

    const erneut = await app.inject({
      method: "GET",
      url: "/api/einstellungen/firma",
      headers: { cookie },
    });
    expect(erneut.json().name).toBe("Müller Handwerk");
    expect(erneut.json().ort).toBe("Berlin");
    // Nicht mitgelieferte Felder bleiben erhalten
    expect(erneut.json().steuer_nr).toBe("123/456/789");

    const audit = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    expect(audit.some((e) => e.aktion === "FIRMENDATEN_AENDERN")).toBe(true);
  });

  it("Einstellungen liefern Plan-Defaults und sind überschreibbar", async () => {
    const defaults = await app.inject({
      method: "GET",
      url: "/api/einstellungen",
      headers: { cookie },
    });
    expect(defaults.statusCode).toBe(200);
    expect(defaults.json().praefix_rechnung).toBe("HN");
    expect(defaults.json().faelligkeit_tage).toBe("14");
    expect(defaults.json().mahnfrist_tage).toBe("30");
    expect(defaults.json().mahnanwalt_email).toBe("");

    const geaendert = await app.inject({
      method: "PUT",
      url: "/api/einstellungen",
      headers: { cookie },
      payload: { schluessel: "praefix_rechnung", wert: "MUST" },
    });
    expect(geaendert.statusCode).toBe(200);

    const erneut = await app.inject({
      method: "GET",
      url: "/api/einstellungen",
      headers: { cookie },
    });
    expect(erneut.json().praefix_rechnung).toBe("MUST");

    const audit = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    expect(audit.some((e) => e.aktion === "EINSTELLUNG_AENDERN")).toBe(true);
  });

  it("NUR_LESEN darf Einstellungen nicht ändern", async () => {
    const { legeBenutzerAn } = await import("../src/kernel/auth/service");
    await legeBenutzerAn(db, { name: "lesend", passwort: "TestGeheimnis123!", rolle: "NUR_LESEN" });
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "lesend", passwort: "TestGeheimnis123!" },
    });
    const cookieLesend = res.headers["set-cookie"];
    const erster = Array.isArray(cookieLesend) ? String(cookieLesend[0]) : String(cookieLesend);
    const cookieHeader = (erster ?? "").split(";")[0];

    const versuch = await app.inject({
      method: "PUT",
      url: "/api/einstellungen",
      headers: { cookie: cookieHeader },
      payload: { schluessel: "praefix_rechnung", wert: "X" },
    });
    expect(versuch.statusCode).toBe(403);
  });

  it("seedAusUmgebung übernimmt .env-Werte in die DB, laesst vorhandene DB-Werte aber", async () => {
    const { seedAusUmgebung, holeEinstellung, speichereEinstellung } = await import(
      "../src/kernel/settings/service"
    );
    // Vorhandener DB-Wert darf NICHT ueberschrieben werden (DB > .env).
    await speichereEinstellung(db, "caldav_url", "aus-der-db");
    process.env.CALDAV_URL = "aus-der-env";
    process.env.MAIL_SMTP_PORT = "465";
    try {
      await seedAusUmgebung(db);
      expect(await holeEinstellung(db, "caldav_url")).toBe("aus-der-db");
      expect(await holeEinstellung(db, "email_smtp_port")).toBe("465");
    } finally {
      delete process.env.CALDAV_URL;
      delete process.env.MAIL_SMTP_PORT;
    }
  });
});
