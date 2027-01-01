/** Buchhaltungs-Tests (Phase 4): CSV-Import, Abgleich, Bestaetigung, Uebersicht. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import { aktuellesJahr, createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
const JAHR = aktuellesJahr();
import { parseBetrag } from "../src/modules/buchhaltung/index";

describe("Modul Buchhaltung", () => {
  let db: Db;
  let app: FastifyInstance;
  let events: EventBus;
  let cookie: string;
  let kundeId: number;
  let terminId: number;
  let rechnungId: number;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    events = testApp.events;
    cookie = await loginAdmin(app);

    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Anton", nachname: "Müller", ort: "Berlin" },
    });
    expect(kunde.statusCode).toBe(201);
    kundeId = kunde.json().id;

    const termin = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kundeId,
        titel: "Heizungswartung",
        beginn: "2026-12-23T14:00",
        ende: "2026-12-23T16:00",
      },
    });
    expect(termin.statusCode).toBe(201);
    terminId = termin.json().id;

    // Finalisierte Rechnung HN-2026-00001 (brutto 202.30), verknuepft mit Termin
    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        terminIds: [terminId],
        positionen: [
          { beschreibung: "Arbeitszeit", menge: 2, einzelpreis: 60, ustSatz: 19 },
          { beschreibung: "Material", menge: 1, einzelpreis: 50, ustSatz: 19 },
        ],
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
    expect(finalisiert.json().nummer).toBe(`HN-${JAHR}-00001`);
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  async function importCsv(csvText: string): Promise<Record<string, unknown>> {
    const res = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: { csvText, dateiname: "auszug.csv" },
    });
    expect(res.statusCode).toBe(200);
    return res.json();
  }

  it("parseBetrag erkennt deutsche und US-Formate", () => {
    expect(parseBetrag("1.234,56")).toBe(1234.56);
    expect(parseBetrag("1234.56")).toBe(1234.56);
    expect(parseBetrag("-50,00")).toBe(-50);
    expect(parseBetrag("(50,00)")).toBe(-50);
    expect(parseBetrag("1.234")).toBe(1234);
    expect(parseBetrag("202,30 €")).toBe(202.3);
    expect(parseBetrag("abc")).toBeNull();
    expect(parseBetrag("")).toBeNull();
  });

  it("CSV-Import: Rechnungsnummer im Zweck => AUTO-Zuordnung, Rechnung BEZAHLT, Termin GRUEN", async () => {
    const importErgebnis = await importCsv(
      `Datum;Betrag;Verwendungszweck\n22.12.2026;202,30;Rechnung HN-${JAHR}-00001`,
    );
    expect(importErgebnis.importiert).toBe(1);
    const zuordnungen = importErgebnis.zuordnungen as Array<Record<string, unknown>>;
    expect(zuordnungen.length).toBe(1);
    expect(zuordnungen[0]?.bestaetigt).toBe(true);

    const rechnung = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(rechnung.json().rechnung.zahlungsstatus).toBe("BEZAHLT");

    await events.dispatchPending(db);
    const termin = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}`,
      headers: { cookie },
    });
    expect(termin.json().farbe).toBe("GRUEN");

    const audit = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    expect(audit.some((e) => e.aktion === "BANKIMPORT")).toBe(true);
  });

  it("Betragsgleichheit => Vorschlag (unbestaetigt); Bestaetigung macht Rechnung bezahlt", async () => {
    // Zweite Rechnung mit anderem Betrag (119.00), ebenfalls am Termin
    const zweite = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        terminIds: [terminId],
        positionen: [{ beschreibung: "Kleinteile", menge: 1, einzelpreis: 100, ustSatz: 19 }],
      },
    });
    expect(zweite.statusCode).toBe(201);
    const zweiteId = zweite.json().id;
    await app.inject({
      method: "POST",
      url: `/api/rechnungen/${zweiteId}/finalisieren`,
      headers: { cookie },
    });

    // Zahlung 119.00 ohne Rechnungsnummer => Betragsgleichheit mit HN-2026-00002
    const importErgebnis = await importCsv("Datum;Betrag;Verwendungszweck\n22.12.2026;119,00;Ueberweisung");
    const zuordnungen = importErgebnis.zuordnungen as Array<Record<string, unknown>>;
    expect(zuordnungen.length).toBe(1);
    expect(zuordnungen[0]?.bestaetigt).toBe(false);

    const vorbestaetigt = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${zweiteId}`,
      headers: { cookie },
    });
    expect(vorbestaetigt.json().rechnung.zahlungsstatus).toBe("OFFEN");

    const offen = await db.one<{ id: number }>(
      "SELECT id FROM zahlung_zuordnung WHERE bestaetigt = 0",
    );
    expect(offen).not.toBeNull();
    const bestaetigt = await app.inject({
      method: "PUT",
      url: `/api/buchhaltung/zuordnungen/${offen!.id}/bestaetigen`,
      headers: { cookie },
    });
    expect(bestaetigt.statusCode).toBe(200);

    const nachher = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${zweiteId}`,
      headers: { cookie },
    });
    expect(nachher.json().rechnung.zahlungsstatus).toBe("BEZAHLT");

    await events.dispatchPending(db);
    const termin = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}`,
      headers: { cookie },
    });
    expect(termin.json().farbe).toBe("GRUEN");
  });

  it("Manuelle Zuordnung aktualisiert Status; Zahlenlisten-Endpoint funktioniert", async () => {
    const importErgebnis = await importCsv("Datum;Betrag;Verwendungszweck\n22.12.2026;500,00;Sonstiges");
    expect(importErgebnis.importiert).toBe(1);
    expect((importErgebnis.zuordnungen as unknown[]).length).toBe(0);

    const zahlungen = await db.one<{ id: number }>("SELECT id FROM zahlung");
    const zuordnung = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
      payload: { zahlungId: zahlungen!.id, rechnungId, betrag: 100 },
    });
    expect(zuordnung.statusCode).toBe(200);

    const rechnung = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(rechnung.json().rechnung.zahlungsstatus).toBe("TEILBEZAHLT");

    const liste = await app.inject({
      method: "GET",
      url: "/api/buchhaltung/zahlungen?von=2026-12-22&bis=2026-12-31",
      headers: { cookie },
    });
    expect(liste.statusCode).toBe(200);
    expect(liste.json().length).toBe(1);

    await events.dispatchPending(db);
    const termin = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}`,
      headers: { cookie },
    });
    // Teilzahlung (100 von 202.30) => Termin bleibt GELB; GRUEN erst bei
    // vollstaendiger Bezahlung (Nutzer-Entscheidung 28.12.2026).
    expect(termin.json().farbe).toBe("GELB");
  });

  it("Modus 'Wer hat bezahlt?' zeigt offene und bezahlte Betrage je Kunde", async () => {
    const importErgebnis = await importCsv("Datum;Betrag;Verwendungszweck\n22.12.2026;100,00;Teilzahlung");
    expect(importErgebnis.importiert).toBe(1);
    // 100.00 passt auf keine Rechnung (202.30) => keine AUTO-Zuordnung
    const zahlungen = await db.one<{ id: number }>("SELECT id FROM zahlung");
    await app.inject({
      method: "POST",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
      payload: { zahlungId: zahlungen!.id, rechnungId, betrag: 100 },
    });

    const uebersicht = await app.inject({
      method: "GET",
      url: "/api/buchhaltung/wer-hat-bezahlt",
      headers: { cookie },
    });
    expect(uebersicht.statusCode).toBe(200);
    const eintrag = uebersicht.json()[0];
    expect(eintrag.kundeId).toBe(kundeId);
    expect(eintrag.name).toContain("Müller");
    expect(eintrag.bezahlterBetrag).toBe(100);
    expect(eintrag.offenerBetrag).toBe(102.3);
    expect(eintrag.anzahlOffen).toBe(1);
    expect(eintrag.ueberfaellig).toBe(false);
  });

  it("CSV ohne erkennbare Kopfzeile => 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: { csvText: "foo,bar\n1,2\n" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("Zuordnungen listen (Frontend-Endpoint): AUTO-Zuordnung mit Rechnungsbezug", async () => {
    const csv = `Datum;Betrag;Empfänger;Zweck\n2026-12-22;202.30;Anton Müller;Rechnung HN-${JAHR}-00001\n`;
    const importRes = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: { csvText: csv },
    });
    expect(importRes.statusCode).toBe(200);

    const liste = await app.inject({ method: "GET", url: "/api/buchhaltung/zuordnungen", headers: { cookie } });
    expect(liste.statusCode).toBe(200);
    const zeilen = liste.json() as Array<Record<string, unknown>>;
    expect(Array.isArray(zeilen)).toBe(true);
    const auto = zeilen.find((z) => z.art === "AUTO");
    expect(auto).toBeDefined();
    expect(auto.rechnung_nummer).toBe(`HN-${JAHR}-00001`);
    expect(auto.bestaetigt).toBe(1);
  });

  // ---- Memo 0.16.0: Geld-Richtigkeit (Phase 1) ----

  it("Duplikatschutz: gleicher Zeitraum zweimal importiert => keine Doppelbuchungen", async () => {
    const csv = `Datum;Betrag;Verwendungszweck\n22.12.2026;202,30;Rechnung HN-${JAHR}-00001`;

    const erster = await importCsv(csv);
    expect(erster.importiert).toBe(1);
    expect(erster.duplikate).toBe(0);

    const zweiter = await importCsv(csv);
    expect(zweiter.importiert).toBe(0);
    expect(zweiter.duplikate).toBe(1);

    const zahlungen = await db.all("SELECT id FROM zahlung");
    expect(zahlungen.length).toBe(1);

    const rechnung = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(rechnung.json().rechnung.zahlungsstatus).toBe("BEZAHLT");
  });

  it("Auto-Zuordnung gleicht den Betrag gegen die offene Summe ab (Teil-/Ueberzahlung)", async () => {
    // Teilzahlung 100 von 202.30 mit Rechnungsnummer => nur 100 zuordnen
    const teil = await importCsv(
      `Datum;Betrag;Verwendungszweck\n22.12.2026;100,00;Rechnung HN-${JAHR}-00001`,
    );
    expect((teil.zuordnungen as unknown[]).length).toBe(1);
    let rechnung = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(rechnung.json().rechnung.zahlungsstatus).toBe("TEILBEZAHLT");

    // Ueberzahlung 150 => nur die offene Summe (102.30) zuordnen
    const ueber = await importCsv(
      `Datum;Betrag;Verwendungszweck\n22.12.2026;150,00;Rechnung HN-${JAHR}-00001`,
    );
    expect((ueber.zuordnungen as unknown[]).length).toBe(1);
    rechnung = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(rechnung.json().rechnung.zahlungsstatus).toBe("BEZAHLT");

    const summen = await db.one<{ summe: number }>(
      "SELECT COALESCE(SUM(betrag), 0) AS summe FROM zahlung_zuordnung WHERE bestaetigt = 1",
    );
    expect(Math.round(Number(summen?.summe ?? 0) * 100) / 100).toBe(202.3);
  });

  it("Mehrere Zahlungen im selben Lauf respektieren die offene Summe", async () => {
    const csv =
      "Datum;Betrag;Verwendungszweck\n" +
      `22.12.2026;100,00;Rechnung HN-${JAHR}-00001\n` +
      `22.12.2026;102,30;Rechnung HN-${JAHR}-00001`;
    const ergebnis = await importCsv(csv);
    expect(ergebnis.importiert).toBe(2);
    expect((ergebnis.zuordnungen as unknown[]).length).toBe(2);

    const rechnung = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(rechnung.json().rechnung.zahlungsstatus).toBe("BEZAHLT");
  });

  it("Manuelle Zuordnung begrenzt auf den verfuegbaren Rest der Zahlung", async () => {
    await importCsv("Datum;Betrag;Verwendungszweck\n22.12.2026;500,00;Sonstiges");
    const zahlungen = await db.one<{ id: number }>("SELECT id FROM zahlung");

    const erste = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
      payload: { zahlungId: zahlungen!.id, rechnungId, betrag: 300 },
    });
    expect(erste.statusCode).toBe(200);

    const zuviel = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
      payload: { zahlungId: zahlungen!.id, rechnungId, betrag: 250 },
    });
    expect(zuviel.statusCode).toBe(409);

    const genau = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
      payload: { zahlungId: zahlungen!.id, rechnungId, betrag: 200 },
    });
    expect(genau.statusCode).toBe(200);
  });

  it("Kunden-Salden und Dashboard zeigen dieselben Zahlen (eine Quelle der Wahrheit)", async () => {
    await importCsv("Datum;Betrag;Verwendungszweck\n22.12.2026;100,00;Teilzahlung");
    const zahlungen = await db.one<{ id: number }>("SELECT id FROM zahlung");
    const zuordnung = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
      payload: { zahlungId: zahlungen!.id, rechnungId, betrag: 100 },
    });
    expect(zuordnung.statusCode).toBe(200);

    const kunden = await app.inject({
      method: "GET",
      url: "/api/kunden",
      headers: { cookie },
    });
    const kundenZeile = (kunden.json() as Array<Record<string, unknown>>).find(
      (k) => k.id === kundeId,
    );
    expect(kundenZeile).toBeDefined();
    expect(Number(kundenZeile?.gesamt_bezahlt)).toBe(100);
    expect(Math.round(Number(kundenZeile?.offener_betrag) * 100) / 100).toBe(102.3);

    const dashboard = await app.inject({
      method: "GET",
      url: "/api/dashboard",
      headers: { cookie },
    });
    const saldo = (dashboard.json().kundenSalden as Array<Record<string, unknown>>).find(
      (k) => k.kundeId === kundeId,
    );
    expect(saldo).toBeDefined();
    expect(saldo?.bezahlterBetrag).toBe(100);
    expect(Math.round(Number(saldo?.offenerBetrag) * 100) / 100).toBe(102.3);
  });
});
