/**
 * Kassenbuch-Tests (Plan Kap. 14): Barzahlungen als eigenes Buchungsmodul.
 * Prueft: Anlegen (Einnahme/Ausgabe), Summen, Filter, Validierung,
 * Zuordnung zur Rechnung + Loesch-Sperre, Dashboard-/Euer-Integration
 * (eine Quelle der Wahrheit), Audit-Spur, Monatsende-PDF/Papier, Rollen-Gate.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import { lokalIso } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin, cookieAusAntwort } from "./helpers";
import { speichereEinstellung } from "../src/kernel/settings/service";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

function isoInTagen(tagen: number): string {
  const d = new Date(Date.now() + tagen * 86_400_000);
  return lokalIso(d);
}

describe("Modul Kassenbuch", () => {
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

  it("Einnahmen und Ausgaben anlegen: Summen und Kassenstand", async () => {
    const einnahme = await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: isoInTagen(0), betrag: 178.5, empfaenger: "Ottonel Normal", zweck: "Barzahlung" },
    });
    expect(einnahme.statusCode).toBe(201);
    expect(einnahme.json()).toMatchObject({ betrag: 178.5, empfaenger: "Ottonel Normal", quelle: "KASSE" });

    const ausgabe = await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: isoInTagen(-1), betrag: -45.25, zweck: "Material bar bezahlt" },
    });
    expect(ausgabe.statusCode).toBe(201);

    // Deutscher String als Betrag ("60,00") wird akzeptiert
    const stringBetrag = await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: isoInTagen(0), betrag: "60,00", empfaenger: "Bar" },
    });
    expect(stringBetrag.statusCode).toBe(201);
    expect(stringBetrag.json().betrag).toBe(60);

    const liste = await app.inject({ method: "GET", url: "/api/kassenbuch", headers: { cookie } });
    expect(liste.statusCode).toBe(200);
    const body = liste.json();
    expect(body.eintraege.length).toBe(3);
    // 178.50 + 60.00 Einnahmen, 45.25 Ausgabe
    expect(body.zusammenfassung).toEqual({ einnahmen: 238.5, ausgaben: 45.25, saldo: 193.25 });
    expect(body.kassenstand).toBe(193.25);

    // Periodenfilter: nur Eintraege von heute
    const gefiltert = await app.inject({
      method: "GET",
      url: `/api/kassenbuch?von=${isoInTagen(0)}&bis=${isoInTagen(0)}`,
      headers: { cookie },
    });
    expect(gefiltert.statusCode).toBe(200);
    expect(gefiltert.json().eintraege.length).toBe(2);
    expect(gefiltert.json().zusammenfassung.einnahmen).toBe(238.5);
    expect(gefiltert.json().zusammenfassung.ausgaben).toBe(0);
    // Der Kassenstand bleibt der Gesamtstand (nicht periodsbezogen)
    expect(gefiltert.json().kassenstand).toBe(193.25);
  });

  it("Validierung: Betrag 0, ungültiges Datum, fehlende Felder", async () => {
    const nullBetrag = await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: isoInTagen(0), betrag: 0 },
    });
    expect(nullBetrag.statusCode).toBe(400);

    const schlechtesDatum = await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: "28.12.2026", betrag: 10 },
    });
    expect(schlechtesDatum.statusCode).toBe(400);

    const ohneDatum = await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { betrag: 10 },
    });
    expect(ohneDatum.statusCode).toBe(400);
  });

  it("Kassen-Einnahme ist einer Rechnung zuordenbar; Loeschen gesperrt", async () => {
    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Bar", nachname: " Zahler" },
    });
    expect(kunde.statusCode).toBe(201);
    const kundeId = kunde.json().id;

    const rechnung = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId,
        faellig: isoInTagen(14),
        positionen: [{ beschreibung: "Kleinteile", menge: 1, einzelpreis: 100, ustSatz: 19 }],
      },
    });
    expect(rechnung.statusCode).toBe(201);
    const rechnungId = rechnung.json().id;
    await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnungId}/finalisieren`,
      headers: { cookie },
    });

    // Barzahlung 119,00 (100 + 19% Ust) anlegen
    const kasse = await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: isoInTagen(0), betrag: 119, empfaenger: "Bar Zahler", zweck: "Barzahlung Rechnung" },
    });
    expect(kasse.statusCode).toBe(201);
    const kasseId = kasse.json().id;

    // Zuordnung zur finalisierten Rechnung funktioniert (gleiche Tabelle)
    const zuordnung = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
      payload: { zahlungId: kasseId, rechnungId, betrag: 119 },
    });
    expect(zuordnung.statusCode).toBe(200);

    // Die Liste markiert den Eintrag als zugeordnet
    const liste = await app.inject({ method: "GET", url: "/api/kassenbuch", headers: { cookie } });
    expect(liste.json().eintraege[0].zugeordnet).toBe(true);

    // Loeschen ist gesperrt, solange die bestaetigte Zuordnung steht
    const blockiert = await app.inject({
      method: "DELETE",
      url: `/api/kassenbuch/${kasseId}`,
      headers: { cookie },
    });
    expect(blockiert.statusCode).toBe(409);

    // Bank-Import-Eintrag: Loeschen ebenfalls gesperrt (laeuft ueber Buchhaltung)
    const importRes = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: { csvText: `Datum;Betrag;Verwendungszweck\n${isoInTagen(0)};50,00;Testbank` },
    });
    expect(importRes.json().importiert).toBe(1);
    const csvZeilen = await db.all<{ id: number }>("SELECT id FROM zahlung WHERE quelle = 'CSV'");
    const csvLoesch = await app.inject({
      method: "DELETE",
      url: `/api/kassenbuch/${csvZeilen[0].id}`,
      headers: { cookie },
    });
    expect(csvLoesch.statusCode).toBe(409);
  });

  it("Unzugeordneten Eintrag loeschen + Audit-Spur", async () => {
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: isoInTagen(0), betrag: -20, zweck: "Porto bar" },
    });
    expect(angelegt.statusCode).toBe(201);
    const id = angelegt.json().id;

    const geloescht = await app.inject({
      method: "DELETE",
      url: `/api/kassenbuch/${id}`,
      headers: { cookie },
    });
    expect(geloescht.statusCode).toBe(200);
    expect(geloescht.json()).toEqual({ geloescht: true, id });

    // Nach dem Loeschen ist der Kassenstand wieder 0
    const liste = await app.inject({ method: "GET", url: "/api/kassenbuch", headers: { cookie } });
    expect(liste.json().eintraege.length).toBe(0);
    expect(liste.json().kassenstand).toBe(0);

    const audit = await app.inject({ method: "GET", url: "/api/audit", headers: { cookie } });
    expect(audit.statusCode).toBe(200);
    const aktionen = (audit.json() as Array<{ aktion: string }>).map((a) => a.aktion);
    expect(aktionen).toContain("KASSE_EINTRAG_ANGELEGT");
    expect(aktionen).toContain("KASSE_EINTRAG_GELOESCHT");
  });

  it("Dashboard und Euer-Export sehen Kassen-Eintraege (eine Quelle)", async () => {
    await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: isoInTagen(0), betrag: 100, empfaenger: "Bar" },
    });
    await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: isoInTagen(0), betrag: -40, zweck: "Material bar" },
    });

    const dash = await app.inject({ method: "GET", url: "/api/dashboard", headers: { cookie } });
    expect(dash.statusCode).toBe(200);
    expect(dash.json().kpis.zahlungseingaengeMonat).toBe(100);
    expect(dash.json().kpis.ausgabenMonat).toBe(40);
    expect(dash.json().kpis.ueberschussMonat).toBe(60);

    // Der Euer-Export (Zu-/Ausfluss) sieht dieselben Zahlen
    const monat = isoInTagen(0).slice(0, 7);
    const euer = await app.inject({ method: "GET", url: "/api/export/euer", headers: { cookie } });
    expect(euer.statusCode).toBe(200);
    const csv = String(euer.body);
    expect(csv).toContain(`${monat};100,00;40,00;60,00`);
    expect(csv).toContain("Gesamt;100,00;40,00;60,00");
  });

  it("Monatsende: Kassenbuch-PDF (Download) und Papier-Ausgabe", async () => {
    await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: isoInTagen(0), betrag: 100, empfaenger: "Bar" },
    });
    await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie },
      payload: { buchungsdatum: isoInTagen(0), betrag: -25, zweck: "Porto bar" },
    });

    const monat = isoInTagen(0).slice(0, 7);
    const pdf = await app.inject({
      method: "GET",
      url: `/api/kassenbuch/pdf?monat=${monat}`,
      headers: { cookie },
    });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["content-type"]).toContain("application/pdf");
    expect(String(pdf.body.slice(0, 5))).toBe("%PDF-");
    expect(String(pdf.headers["content-disposition"])).toContain(`Kassenbuch_${monat}.pdf`);

    // Ohne Monatsangabe: laufender Monat
    const ohneAngabe = await app.inject({
      method: "GET",
      url: "/api/kassenbuch/pdf",
      headers: { cookie },
    });
    expect(ohneAngabe.statusCode).toBe(200);

    // Ungueltiger Monat: 400
    const schrott = await app.inject({
      method: "GET",
      url: "/api/kassenbuch/pdf?monat=2026-13",
      headers: { cookie },
    });
    expect(schrott.statusCode).toBe(400);

    // Papier-Weg: PDF landet im Ausgabeordner (Testordner via env)
    const ordner = path.join(os.tmpdir(), `kasse-test-${Date.now()}`);
    await speichereEinstellung(db, "druck_ordner", ordner);
    try {
      const gedruckt = await app.inject({
        method: "POST",
        url: `/api/kassenbuch/drucken?monat=${monat}`,
        headers: { cookie },
        payload: {},
      });
      expect(gedruckt.statusCode).toBe(200);
      const r = gedruckt.json();
      expect(r.ok).toBe(true);
      const dateien = await fs.readdir(ordner);
      expect(dateien).toContain(`Kassenbuch_${monat}.pdf`);

      const audit = await app.inject({ method: "GET", url: "/api/audit", headers: { cookie } });
      expect(audit.statusCode).toBe(200);
      const aktionen = (audit.json() as Array<{ aktion: string }>).map((a) => a.aktion);
      expect(aktionen).toContain("KASSENBUCH_GEDRUCKT");
    } finally {
      // Wert liegt in der DB — kein Env-Cleanup noetig.
    }
  });

  it("NUR_LESEN darf lesen, nicht schreiben", async () => {
    const { legeBenutzerAn } = await import("../src/kernel/auth/service");
    await legeBenutzerAn(db, { name: "lesend", passwort: "Lesen12345!", rolle: "NUR_LESEN" });
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "lesend", passwort: "Lesen12345!" },
    });
    expect(login.statusCode).toBe(200);
    const token = cookieAusAntwort(login);

    const lesen = await app.inject({ method: "GET", url: "/api/kassenbuch", headers: { cookie: token } });
    expect(lesen.statusCode).toBe(200);

    const schreiben = await app.inject({
      method: "POST",
      url: "/api/kassenbuch",
      headers: { cookie: token },
      payload: { buchungsdatum: isoInTagen(0), betrag: 10 },
    });
    expect(schreiben.statusCode).toBe(403);
  });
});