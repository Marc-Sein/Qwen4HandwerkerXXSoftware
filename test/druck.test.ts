/** Druck-Tests (PDF-Erzeugung + Warteschlangen-Consumer mit Retry). */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import { legeBenutzerAn } from "../src/kernel/auth/service";
import { speichereEinstellung } from "../src/kernel/settings/service";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

describe("Modul Druck", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;
  let rechnungId: number;
  let ausgabeOrdner: string;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    cookie = await loginAdmin(app);
    ausgabeOrdner = path.join(os.tmpdir(), `druck-test-${Date.now()}`);
    await speichereEinstellung(db, "druck_ordner", ausgabeOrdner);

    await app.inject({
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

    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Anton", nachname: "Müller", strasse: "Testweg 5", plz: "10115", ort: "Berlin" },
    });
    expect(kunde.statusCode).toBe(201);

    const termin = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kundeId: kunde.json().id, titel: "Heizungswartung", beginn: "2026-12-23T14:00", ende: "2026-12-23T16:00" },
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
    await fs.rm(ausgabeOrdner, { recursive: true, force: true });
  });

  it("Rechnung als PDF", async () => {
    const res = await app.inject({ method: "GET", url: `/api/druck/rechnung/${rechnungId}/pdf`, headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["content-type"])).toContain("application/pdf");
    expect(String(res.body).startsWith("%PDF")).toBe(true);
    // 0.19.0: eingebettete TrueType-Schrift fuer PDF/A-3 (FontFile2 = TTF-Stream)
    expect(String(res.body)).toContain("FontFile2");
  });

  it("Rechnung mit Brief als PDF (Brief-Renderen im neuen Layout)", async () => {
    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Erika", nachname: "Muster", strasse: "Weg 1", plz: "10115", ort: "Berlin" },
    });
    expect(kunde.statusCode).toBe(201);
    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId: kunde.json().id,
        brief: "<p>Sehr geehrte Frau Muster,</p><p>vielen Dank für den Auftrag.</p>",
        positionen: [{ beschreibung: "Montage", menge: 1, einzelpreis: 250, ustSatz: 19 }],
      },
    });
    expect([200, 201]).toContain(entwurf.statusCode);
    const id = entwurf.json().id;
    const fin = await app.inject({ method: "POST", url: `/api/rechnungen/${id}/finalisieren`, headers: { cookie } });
    expect(fin.statusCode).toBe(200);
    const res = await app.inject({ method: "GET", url: `/api/druck/rechnung/${id}/pdf`, headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(String(res.body).startsWith("%PDF")).toBe(true);
  });

  it("Brieftext wird als Absätze zerlegt (Briefkopf, Bullets, Umbrüche)", async () => {
    const mod = await import("../src/modules/druck/index.js");
    const absaetze = mod.briefAbsaetze(
      "<p>Sehr geehrte Frau Muster,</p><p>vielen Dank für den Auftrag.</p><ul><li>Punkt eins</li></ul>",
    );
    expect(absaetze).toContain("Sehr geehrte Frau Muster,");
    expect(absaetze).toContain("vielen Dank für den Auftrag.");
    expect(absaetze.some((a) => a.startsWith("• Punkt eins"))).toBe(true);
  });

  it("Mahnung als PDF nach Vorschlag + Bestaetigung", async () => {
    await db.run("UPDATE rechnung SET faellig = '2026-11-01' WHERE id = ?", [rechnungId]);
    const vorschlag = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/vorschlaege/${rechnungId}`,
      headers: { cookie },
    });
    expect(vorschlag.statusCode).toBe(201);
    const mahnungId = vorschlag.json().mahnungId as number;
    await app.inject({ method: "POST", url: `/api/mahnwesen/${mahnungId}/bestaetigen`, headers: { cookie } });

    const res = await app.inject({ method: "GET", url: `/api/druck/mahnung/${mahnungId}/pdf`, headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(String(res.body).startsWith("%PDF")).toBe(true);
    expect(res.headers["content-disposition"]).toContain("mahnung");
  });

  it("Warteschlange abarbeiten: ERLEDIGT + PDF-Datei im Ausgabeordner", async () => {
    await db.run("UPDATE rechnung SET faellig = '2026-11-01' WHERE id = ?", [rechnungId]);
    const vorschlag = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/vorschlaege/${rechnungId}`,
      headers: { cookie },
    });
    const mahnungId = vorschlag.json().mahnungId as number;
    await app.inject({ method: "POST", url: `/api/mahnwesen/${mahnungId}/bestaetigen`, headers: { cookie } });
    const auftrag = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/${mahnungId}/druckauftrag`,
      headers: { cookie },
    });
    expect(auftrag.statusCode).toBe(201);

    const arbeiten = await app.inject({ method: "POST", url: "/api/druck/arbeiten", headers: { cookie } });
    expect(arbeiten.statusCode).toBe(200);
    expect(arbeiten.json()).toEqual({ verarbeitet: 1, fehler: 0 });

    const liste = await app.inject({ method: "GET", url: "/api/mahnwesen/druckauftraege", headers: { cookie } });
    expect(liste.json().auftraege[0].status).toBe("ERLEDIGT");

    const dateien = await fs.readdir(ausgabeOrdner);
    expect(dateien.some((d) => d.startsWith("mahnung-") && d.endsWith(".pdf"))).toBe(true);
  });

  it("Retry-Grenze: FEHLER mit 3 Versuchen wird nicht erneut gedruckt", async () => {
    await db.run("UPDATE rechnung SET faellig = '2026-11-01' WHERE id = ?", [rechnungId]);
    const vorschlag = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/vorschlaege/${rechnungId}`,
      headers: { cookie },
    });
    const mahnungId = vorschlag.json().mahnungId as number;
    await app.inject({ method: "POST", url: `/api/mahnwesen/${mahnungId}/bestaetigen`, headers: { cookie } });
    await app.inject({ method: "POST", url: `/api/mahnwesen/${mahnungId}/druckauftrag`, headers: { cookie } });
    await db.run("UPDATE druck_auftrag SET status = 'FEHLER', versuche = 3");

    const arbeiten = await app.inject({ method: "POST", url: "/api/druck/arbeiten", headers: { cookie } });
    expect(arbeiten.json()).toEqual({ verarbeitet: 0, fehler: 0 });
  });

  it("Netzwerkdrucker (drucker_url/DRUCK_URL): PDF per POST uebergeben", async () => {
    const http = await import("node:http");
    const erhalt: Array<{
      contentType: string | undefined;
      dokument: string | undefined;
      dateiname: string | undefined;
      laenge: number;
    }> = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c as Buffer));
      req.on("end", () => {
        erhalt.push({
          contentType: req.headers["content-type"],
          dokument: req.headers["x-dokument"] as string | undefined,
          dateiname: req.headers["x-dateiname"] as string | undefined,
          laenge: Buffer.concat(chunks).length,
        });
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("ok");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    await speichereEinstellung(db, "drucker_url", `http://127.0.0.1:${port}/print`);

    try {
      const res = await app.inject({
        method: "POST",
        url: `/api/druck/rechnung/${rechnungId}/drucken`,
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().ok).toBe(true);
      expect(erhalt.length).toBe(1);
      expect(erhalt[0]!.contentType).toBe("application/pdf");
      expect(erhalt[0]!.dokument).toBe("RECHNUNG");
      expect(erhalt[0]!.dateiname).toContain(".pdf");
      expect(erhalt[0]!.laenge).toBeGreaterThan(100);
    } finally {
      server.close();
    }
  });

  it("Netzwerkdrucker-Fehler: 500 => ok:false mit Statusmeldung", async () => {
    const http = await import("node:http");
    const server = http.createServer((_req, res) => {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("Drucker defekt");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    await speichereEinstellung(db, "drucker_url", `http://127.0.0.1:${port}/print`);

    try {
      const res = await app.inject({
        method: "POST",
        url: `/api/druck/rechnung/${rechnungId}/drucken`,
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.ok).toBe(false);
      expect(String(body.meldung ?? "")).toContain("500");
    } finally {
      server.close();
    }
  });

  it("NUR_LESEN: PDFs lesen ja, Arbeiten nein", async () => {
    await legeBenutzerAn(db, { name: "lesend", passwort: "Lesen12345!", rolle: "NUR_LESEN" });
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "lesend", passwort: "Lesen12345!" },
    });
    const raw = login.headers["set-cookie"];
    const lesendCookie = (Array.isArray(raw) ? String(raw[0]) : String(raw)).split(";")[0];

    const pdf = await app.inject({ method: "GET", url: `/api/druck/rechnung/${rechnungId}/pdf`, headers: { cookie: lesendCookie } });
    expect(pdf.statusCode).toBe(200);

    const arbeiten = await app.inject({ method: "POST", url: "/api/druck/arbeiten", headers: { cookie: lesendCookie } });
    expect(arbeiten.statusCode).toBe(403);
  });
});