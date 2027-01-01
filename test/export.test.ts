/** Export-Tests (Phase 7): Steuer-CSV, ZUGFeRD-XML, § 14 UStG-Pruefung. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { aktuellesJahr, isoDatumNachTagen, createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
const JAHR = aktuellesJahr();
import { legeBenutzerAn } from "../src/kernel/auth/service";
import { placeholders } from "../src/kernel/db/driver";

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
    expect(body).toContain(`HN-${JAHR}-00001`);
    expect(body).toContain("Anton Müller");
    expect(body).toContain("142,80");
  });

  it("Steuer-CSV respektiert den Zeitraum (von/bis)", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/export/steuer?von=${isoDatumNachTagen(1)}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(`HN-${JAHR}-00001`);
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
    expect(xml).toContain(`<ram:ID>HN-${JAHR}-00001</ram:ID>`);
    expect(xml).toContain("<ram:TypeCode>380</ram:TypeCode>");
    expect(xml).toContain("<ram:Percent>19.00</ram:Percent>");
    expect(xml).toContain("<ram:GrandTotalAmount currencyID=\"EUR\">142.80</ram:GrandTotalAmount>");
    expect(xml).toContain("<ram:Name>Test GmbH</ram:Name>");
    expect(xml).toContain("<ram:Name>Anton Müller</ram:Name>");
    // USt-IdNr => "VA", Steuernummer => "0202" — getrennt (Memo 0.16.0 Phase 3)
    expect(xml).toContain('<ram:ID schemeID="VA">DE123456789</ram:ID>');
    expect(xml).toContain('<ram:ID schemeID="0202">123/456/789</ram:ID>');
    // 19 % ist Regelsatz => CategoryCode "S"
    expect(xml).toContain("<ram:CategoryCode>S</ram:CategoryCode>");
  });

  it("DATEV-CSV: Buchungssaetze mit Kontenzuordnung, deutschen Formaten und Keys", async () => {
    const res = await app.inject({ method: "GET", url: "/api/export/datev", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["content-type"])).toContain("text/csv");
    const body = res.body;
    expect(body.startsWith("\uFEFF")).toBe(true);
    // Erlös-Zeile: 2 x 60 = 120 netto auf Erlöskonto 8400 (Default)
    expect(body).toContain(";8400;;120,00;EUR");
    // USt-Zeile: 22,80 bei 19 % mit DATEV-Key 3421 (Default)
    expect(body).toContain(";;3421;22,80;EUR");
    // Deutsches Datumsformat TT.MM.JJJJ vor der Rechnungsnummer
    expect(body).toMatch(new RegExp(`\\d{2}\\.\\d{2}\\.\\d{4};HN-${JAHR}-00001`));
  });

  it("EÜR-CSV: Einnahmen/Ausgaben je Monat nach Zu-/Ausfluss", async () => {
    const zahlungen = [
      ["e1", "2026-01-15", "A", "Z", 500],
      ["e2", "2026-02-10", "B", "A", -120],
      ["e3", "2026-03-20", "C", "Z", 300],
    ] as const;
    for (const [ext, datum, empfaenger, zweck, betrag] of zahlungen) {
      await db.run(
        `INSERT INTO zahlung (externe_id, buchungsdatum, empfaenger, zweck, betrag, importlauf, erstellt_am, erstellt_von)
         VALUES (${placeholders(db.dialect, 8)})`,
        [ext, datum, empfaenger, zweck, betrag, "test", "2026-01-01T00:00:00Z", "admin"],
      );
    }
    const res = await app.inject({ method: "GET", url: "/api/export/euer?jahr=2026", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = res.body;
    expect(body).toContain("2026-01;500,00;0,00;500,00");
    expect(body).toContain("2026-02;0,00;120,00;-120,00");
    expect(body).toContain("2026-03;300,00;0,00;300,00");
    expect(body).toContain("Gesamt;800,00;120,00;680,00");
  });

  it("E-Rechnung: PDF mit eingebettetem ZUGFeRD-XML (PDF/A-3-Struktur)", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/export/rechnungen/${rechnungId}/e-rechnung`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["content-type"])).toContain("application/pdf");
    const buffer = res.rawPayload;
    expect(buffer.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    // Anhang-Stream ist als /EmbeddedFile im PDF vorhanden (komprimiert)
    expect(buffer.toString("latin1")).toContain("/EmbeddedFile");
    // Roundtrip: pdf-lib kann das Ergebnis wieder lesen
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(buffer);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it("Kleinunternehmer § 19: ZUGFeRD mit CategoryCode Z und ExemptionReason", async () => {
    const firma = await app.inject({
      method: "PUT",
      url: "/api/einstellungen/firma",
      headers: { cookie },
      payload: { kleinunternehmer: true },
    });
    expect(firma.statusCode).toBe(200);
    expect(firma.json().kleinunternehmer).toBe(true);

    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Beate", nachname: "Klein", strasse: "Testweg 9", plz: "10115", ort: "Berlin" },
    });
    expect(kunde.statusCode).toBe(201);
    const termin = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kundeId: kunde.json().id, titel: "Kleinarbeit", beginn: "2026-12-20T10:00", ende: "2026-12-20T11:00" },
    });
    expect(termin.statusCode).toBe(201);
    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { terminIds: [termin.json().id], positionen: [{ beschreibung: "Arbeit", menge: 1, einzelpreis: 100, ustSatz: 0 }] },
    });
    expect(entwurf.statusCode).toBe(201);
    const finalisiert = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${entwurf.json().id}/finalisieren`,
      headers: { cookie },
    });
    expect(finalisiert.statusCode).toBe(200);

    const xml = await app.inject({
      method: "GET",
      url: `/api/export/zugferd/${entwurf.json().id}`,
      headers: { cookie },
    });
    expect(xml.statusCode).toBe(200);
    expect(xml.body).toContain("<ram:CategoryCode>Z</ram:CategoryCode>");
    expect(xml.body).toContain("<ram:Percent>0.00</ram:Percent>");
    expect(xml.body).toContain("<ram:ExemptionReason>");
    expect(xml.body).toContain("§ 19 UStG");

    // § 14-Pruefung: Kleinunternehmer ohne USt => keine Verstoesse
    const pruefung = await app.inject({
      method: "GET",
      url: `/api/export/validierung?rechnungId=${entwurf.json().id}`,
      headers: { cookie },
    });
    expect(pruefung.json().pruefungen[0].Verstöße).toEqual([]);
  });

  it("Kleinunternehmer: USt-Satz 19 wird beim Anlegen auf 0 gesetzt (Durchsetzung)", async () => {
    await app.inject({
      method: "PUT",
      url: "/api/einstellungen/firma",
      headers: { cookie },
      payload: { kleinunternehmer: true },
    });
    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Carl", nachname: "Kleinue", strasse: "Testweg 11", plz: "10115", ort: "Berlin" },
    });
    const termin = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kundeId: kunde.json().id, titel: "Falsch besteuert", beginn: "2026-12-21T10:00", ende: "2026-12-21T11:00" },
    });
    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { terminIds: [termin.json().id], positionen: [{ beschreibung: "Arbeit", menge: 1, einzelpreis: 100, ustSatz: 19 }] },
    });
    await app.inject({ method: "POST", url: `/api/rechnungen/${entwurf.json().id}/finalisieren`, headers: { cookie } });
    const pruefung = await app.inject({
      method: "GET",
      url: `/api/export/validierung?rechnungId=${entwurf.json().id}`,
      headers: { cookie },
    });
    const verstoesse = pruefung.json().pruefungen[0].Verstöße as string[];
    expect(verstoesse).toEqual([]); // USt wurde auf 0 normalisiert — keine Verstoß
    // ZUGFeRD bleibt fuer sich konsistent: CategoryCode Z, Percent 0
    const xml = await app.inject({
      method: "GET",
      url: `/api/export/zugferd/${entwurf.json().id}`,
      headers: { cookie },
    });
    expect(xml.body).toContain("<ram:CategoryCode>Z</ram:CategoryCode>");
    expect(xml.body).toContain("<ram:Percent>0.00</ram:Percent>");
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