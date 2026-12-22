/** Dashboard-Tests (Phase 5): KPIs, Ueberfaellig, offene Buchungen, Kunden-Salden. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin, cookieAusAntwort } from "./helpers";

function isoInTagen(tagen: number): string {
  const d = new Date(Date.now() + tagen * 86_400_000);
  return d.toISOString().slice(0, 10);
}

describe("Modul Dashboard", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;
  let kundeId: number;
  let rechnungAId: number;
  let rechnungBId: number;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    cookie = await loginAdmin(app);

    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Anton", nachname: "Müller" },
    });
    kundeId = kunde.json().id;

    // Rechnung A: ueberfaellig (Faelligkeit 21 Tage zurueck), brutto 202.30
    const entwurfA = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId,
        faellig: isoInTagen(-21),
        positionen: [
          { beschreibung: "Arbeitszeit", menge: 2, einzelpreis: 60, ustSatz: 19 },
          { beschreibung: "Material", menge: 1, einzelpreis: 50, ustSatz: 19 },
        ],
      },
    });
    rechnungAId = entwurfA.json().id;
    await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnungAId}/finalisieren`,
      headers: { cookie },
    });

    // Rechnung B: Faelligkeit in 7 Tagen, brutto 119.00
    const entwurfB = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId,
        faellig: isoInTagen(7),
        positionen: [{ beschreibung: "Kleinteile", menge: 1, einzelpreis: 100, ustSatz: 19 }],
      },
    });
    rechnungBId = entwurfB.json().id;
    await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnungBId}/finalisieren`,
      headers: { cookie },
    });

    // Zwei Zahlungen importieren (keine automatische Zuordnung)
    const importRes = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: {
        csvText: "Datum;Betrag;Verwendungszweck\n22.12.2026;100,00;Teilzahlung\n22.12.2026;77,77;Unbekannt",
      },
    });
    expect(importRes.json().importiert).toBe(2);

    // 100.00 manuell auf Rechnung A zuordnen
    const zahlungen = await db.all<{ id: number; betrag: number }>(
      "SELECT id, betrag FROM zahlung ORDER BY id",
    );
    const zahlungMit100 = zahlungen.find((z) => z.betrag === 100);
    await app.inject({
      method: "POST",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
      payload: { zahlungId: zahlungMit100!.id, rechnungId: rechnungAId, betrag: 100 },
    });
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it("KPIs: Umsatz, Zahlungseingaenge, offene und ueberfaellige Rechnungen", async () => {
    const res = await app.inject({ method: "GET", url: "/api/dashboard", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = res.json();

    // 202.30 + 119.00 = 321.30 (beide Rechnungen tragen das laufende Monatsdatum)
    expect(body.kpis.umsatzMonat).toBe(321.3);
    expect(body.kpis.umsatzJahr).toBe(321.3);
    expect(body.kpis.zahlungseingaengeMonat).toBe(177.77);

    expect(body.kpis.offeneRechnungen.anzahl).toBe(2);
    expect(body.kpis.offeneRechnungen.summe).toBe(221.3); // (202.3-100) + 119

    expect(body.kpis.ueberfaellig.anzahl).toBe(1);
    expect(body.kpis.ueberfaellig.summe).toBe(102.3);
    expect(body.kpis.ueberfaellig.aeltesteTage).toBe(21);

    // Ueberfaellige Liste mit Kundennamen und Tagen
    expect(body.ueberfaellig.length).toBe(1);
    expect(body.ueberfaellig[0].kunde).toContain("Müller");
    expect(body.ueberfaellig[0].tageUeberfaellig).toBe(21);

    // Faelligkeit in 7 Tagen => "bald faellig", nicht ueberfaellig
    expect(body.faelligBald.length).toBe(1);
    expect(body.faelligBald[0].id).toBe(rechnungBId);
    expect(body.faelligBald[0].tageBisFaellig).toBe(7);
  });

  it("Offene Buchungen und Kunden-Salden", async () => {
    const res = await app.inject({ method: "GET", url: "/api/dashboard", headers: { cookie } });
    const body = res.json();

    // Nur die 77.77-Zahlung ist nicht zugeordnet (100.00 ist zugeordnet)
    expect(body.offeneBuchungen.length).toBe(1);
    expect(body.offeneBuchungen[0].betrag).toBe(77.77);

    expect(body.kundenSalden.length).toBe(1);
    expect(body.kundenSalden[0].offenerBetrag).toBe(221.3);
    expect(body.kundenSalden[0].bezahlterBetrag).toBe(100);
  });

  it("NUR_LESEN darf das Dashboard lesen", async () => {
    // Zweiter Benutzer mit Rolle NUR_LESEN anlegen und einloggen
    const { legeBenutzerAn } = await import("../src/kernel/auth/service");
    await legeBenutzerAn(db, { name: "lesend", passwort: "Lesen12345!", rolle: "NUR_LESEN" });
    const leserLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "lesend", passwort: "Lesen12345!" },
    });
    expect(leserLogin.statusCode).toBe(200);
    const token = cookieAusAntwort(leserLogin);

    const res = await app.inject({
      method: "GET",
      url: "/api/dashboard",
      headers: { cookie: token },
    });
    expect(res.statusCode).toBe(200);
  });
});
