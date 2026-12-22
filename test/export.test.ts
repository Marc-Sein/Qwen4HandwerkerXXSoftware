/** Export-Tests (Phase 7): Steuer-CSV, ZUGFeRD-XML, § 14 UStG-Pruefung. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import { legeBenutzerAn } from "../src/kernel/auth/service";

describe("Modul Export", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;
  let rechnungId: number;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    cookie = await loginAdmin(app);

    // Firmendaten vollstaendig ( fuer § 14 UStG-Pruefung bestanden )
    const firma = await app.inject({
      method: "PUT",
      url: "/api/einstellungen/firma",
      headers: { cookie },
      payload: {
        name: "Test GmbH",
        strasse: "Gewerbeweg 7",
        plz: "10115",
        ort: "Berlin",
        telefon: "030/123456",
        email: "info@test-gmbh.de",
        steuer_nr: "123/456/789",
        ust_id: "DE123456789",
        bank: "1234567890",
        briefkopf_text: "",
        logo_ref: "",
      },
    });
    expect(firma.statusCode).toBe(200);

    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: {
        vorname: "Anton",
        nachname: "Müller",
        strasse: "Testweg 5",
        plz: "10115",
        ort: "Berlin",
      },
    });
    expect(kunde.statusCode).toBe(201);

    const termin = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kundeId: kunde.json().id,
        titel: "Heizungswartung",
        beginn: "2026-12-23T14:00",
        ende: "2026-12-23T16:00",
      },
    });
    expect(termin.statusCode).toBe(201);

    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        terminIds: [termin.json().id],
        positionen: [{ beschreibung: "Arbeitszeit", menge: 2, einzelpreis: 60, ustSatz: 19 }],
      },
    });
    expect(entwurf.statusCode).toBe(201);
    rechnungId = entwurf.json().id;
    const finalisiert = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnungId}/finalisieren`,
      headers: { cookie },
    });
    expect(finalisiert.statusCode).toBe(200);
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it("Steuer-CSV enthaelt USt-Zusammenfassung und Rechnungsdetail", async () => {
    const res = await app.inject({ method: "GET", url: "/api/export/steuer", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["content-type"])).toContain("text/csv");
    const body = res.body;
    expect(body.startsWith("\uFEFF")).toBe(true);
    // USt-Zusammenfassung: 2 x 60 = 120 netto, 22,80 USt bei 19 %
    expect(body).toContain("19;120,00;22,80;1");
    // Rechnungsdetail mit Nummer und deutschen Daten
    expect(body).toContain("HN-2026-00001");
    expect(body).toContain("Anton Müller");
    expect(body).toContain("142,80");
  });

  it("Steuer-CSV respektiert den Zeitraum (von/bis)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/export/steuer?von=2027-01-01",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("HN-2026-00001");
  });

  it("ZUGFeRD-XML enthaelt Nummer, USt-Satz und Summen", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/export/zugferd/${rechnungId}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["content-type"])).toContain("application/xml");
    const xml = res.body;
    expect(xml).toContain("<ram:ID>HN-2026-00001</ram:ID>");
    expect(xml).toContain("<ram:TypeCode>380</ram:TypeCode>");
    expect(xml).toContain("<ram:Percent>19.00</ram:Percent>");
    expect(xml).toContain("<ram:GrandTotalAmount currencyID=\"EUR\">142.80</ram:GrandTotalAmount>");
    expect(xml).toContain("<ram:Name>Test GmbH</ram:Name>");
    expect(xml).toContain("<ram:Name>Anton Müller</ram:Name>");
    expect(xml).toContain("<ram:ID schemeID=\"VA\">123/456/789</ram:ID>");
  });

  it("ZUGFeRD fuer Entwurf: 404", async () => {
    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        terminIds: [1],
        positionen: [{ beschreibung: "X", menge: 1, einzelpreis: 10, ustSatz: 19 }],
      },
    });
    expect(entwurf.statusCode).toBe(201);
    const res = await app.inject({
      method: "GET",
      url: `/api/export/zugferd/${entwurf.json().id}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
  });

  it("§ 14 UStG-Pruefung: vollstaendige Rechnung ohne Verstoesse, Snapshot-Luecke meldet Verstoessse", async () => {
    const gut = await app.inject({ method: "GET", url: "/api/export/validierung", headers: { cookie } });
    expect(gut.statusCode).toBe(200);
    const pruefungen = gut.json().pruefungen as Array<{ rechnungId: number; Verstöße: string[] }>;
    expect(pruefungen.length).toBe(1);
    expect(pruefungen[0].Verstöße).toEqual([]);

    // Snapshots entleeren => Firmen- und Kundendaten fehlen
    await db.run("UPDATE rechnung SET firma_snapshot = '{}', kunde_snapshot = '{}' WHERE id = ?", [rechnungId]);
    const schlecht = await app.inject({
      method: "GET",
      url: `/api/export/validierung?rechnungId=${rechnungId}`,
      headers: { cookie },
    });
    const schlechtPruefungen = schlecht.json().pruefungen as Array<{ Verstöße: string[] }>;
    const Verstöße = schlechtPruefungen[0].Verstöße;
    expect(Verstöße.some((v) => v.includes("Firmenname"))).toBe(true);
    expect(Verstöße.some((v) => v.includes("Steuernummer"))).toBe(true);
    expect(Verstöße.some((v) => v.includes("Kundenname"))).toBe(true);
  });

  it("NUR_LESEN darf Exporte lesen", async () => {
    await legeBenutzerAn(db, { name: "lesend", passwort: "Lesen12345!", rolle: "NUR_LESEN" });
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "lesend", passwort: "Lesen12345!" },
    });
    const raw = login.headers["set-cookie"];
    const lesendCookie = (Array.isArray(raw) ? String(raw[0]) : String(raw)).split(";")[0];

    const steuer = await app.inject({ method: "GET", url: "/api/export/steuer", headers: { cookie: lesendCookie } });
    expect(steuer.statusCode).toBe(200);
    const zugferd = await app.inject({
      method: "GET",
      url: `/api/export/zugferd/${rechnungId}`,
      headers: { cookie: lesendCookie },
    });
    expect(zugferd.statusCode).toBe(200);
  });
});