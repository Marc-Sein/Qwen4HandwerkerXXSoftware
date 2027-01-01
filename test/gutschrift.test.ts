/**
 * Gutschrift-Tests (0.19.0): Voll/Teil-Gutschrift, GoBD (Entwurf editierbar,
 * final nicht), Event-Kette (Buchhaltung rechnet Zahlungsstatus neu),
 * offene-Summen-Konsistenz und Erstattungs-Edge-Case (Phase 4).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import { aktuellesJahr, createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
const JAHR = aktuellesJahr();

describe("Gutschriften", () => {
  let db: Db;
  let app: FastifyInstance;
  let events: EventBus;
  let cookie: string;
  let kundeId: number;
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

    // Finalisierte Rechnung HN-2026-00001 (brutto 202.30)
    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId,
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
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  async function gutschriftAnlegen(payload: Record<string, unknown>): Promise<number> {
    const res = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnungId}/gutschrift`,
      headers: { cookie },
      payload,
    });
    expect(res.statusCode).toBe(201);
    return res.json().id;
  }

  it("Voll-Gutschrift: Summen werden uebernommen, Finalisierung storniert die Rechnung", async () => {
    const id = await gutschriftAnlegen({ art: "VOLL", begruendung: "Komplett zurueckgegeben" });

    const detail = await app.inject({
      method: "GET",
      url: `/api/gutschriften/${id}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json();
    // Summen wie die Ursprungsrechnung (170 + 32.30 = 202.30)
    expect(body.gutschrift.netto).toBe(170);
    expect(body.gutschrift.ust).toBe(32.3);
    expect(body.gutschrift.brutto).toBe(202.3);
    expect(body.gutschrift.status).toBe("ENTWURF");
    expect(body.gutschrift.nummer).toBeNull();
    expect(body.positionen.length).toBe(2);

    const final = await app.inject({
      method: "POST",
      url: `/api/gutschriften/${id}/finalisieren`,
      headers: { cookie },
    });
    expect(final.statusCode).toBe(200);
    expect(final.json().nummer).toMatch(/^GS-\d{4}-\d{5}$/);
    expect(final.json().rechnungStatus).toBe("STORNIERT");

    const rechnung = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(rechnung.json().rechnung.status).toBe("STORNIERT");

    // Event-Kette: Buchhaltung rechnet den Zahlungsstatus neu ( hier: bleibt OFFEN)
    await events.dispatchPending(db);
    const rechnung2 = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(rechnung2.json().rechnung.zahlungsstatus).toBe("OFFEN");

    // Stornierte Rechnung taucht nicht mehr als offen auf
    const werHatBezahlt = await app.inject({
      method: "GET",
      url: "/api/buchhaltung/wer-hat-bezahlt",
      headers: { cookie },
    });
    const zeile = (werHatBezahlt.json() as Array<Record<string, unknown>>).find(
      (z) => z.kundeId === kundeId,
    );
    expect(zeile).toBeDefined();
    expect(zeile!.offenerBetrag).toBe(0);
    expect(zeile!.anzahlOffen).toBe(0);
  });

  it("Teil-Gutschrift ohne Positionen => 400; mit Positionen => KORRIGIERT, offene Summe sinkt", async () => {
    const ohnePositionen = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnungId}/gutschrift`,
      headers: { cookie },
      payload: { art: "TEIL" },
    });
    expect(ohnePositionen.statusCode).toBe(400);

    // Teil-Gutschrift: 85 netto + 16.15 USt = 101.15 brutto (Haelfte)
    const id = await gutschriftAnlegen({
      art: "TEIL",
      begruendung: "Materialfehler",
      positionen: [{ beschreibung: "Korrektur Material", menge: 1, einzelpreis: 85, ustSatz: 19 }],
    });
    const final = await app.inject({
      method: "POST",
      url: `/api/gutschriften/${id}/finalisieren`,
      headers: { cookie },
    });
    expect(final.statusCode).toBe(200);
    expect(final.json().rechnungStatus).toBe("KORRIGIERT");

    await events.dispatchPending(db);

    // Offene Summe = 202.30 - 101.15 = 101.15 (eine Quelle der Wahrheit)
    const werHatBezahlt = await app.inject({
      method: "GET",
      url: "/api/buchhaltung/wer-hat-bezahlt",
      headers: { cookie },
    });
    const zeile = (werHatBezahlt.json() as Array<Record<string, unknown>>).find(
      (z) => z.kundeId === kundeId,
    );
    expect(zeile!.anzahlOffen).toBe(1);
    expect(zeile!.offenerBetrag).toBe(101.15);
  });

  it("Entwurf aendern/löschen; final => 409 (GoBD)", async () => {
    const id = await gutschriftAnlegen({
      art: "TEIL",
      positionen: [{ beschreibung: "Korrektur", menge: 1, einzelpreis: 85, ustSatz: 19 }],
    });

    // Aendern: Positionen ersetzen => Summen neu berechnet (100 + 19 = 119)
    const aenderung = await app.inject({
      method: "PUT",
      url: `/api/gutschriften/${id}`,
      headers: { cookie },
      payload: {
        positionen: [{ beschreibung: "Korrektur", menge: 1, einzelpreis: 100, ustSatz: 19 }],
        begruendung: "Neu berechnet",
      },
    });
    expect(aenderung.statusCode).toBe(200);
    const detail = await app.inject({
      method: "GET",
      url: `/api/gutschriften/${id}`,
      headers: { cookie },
    });
    expect(detail.json().gutschrift.netto).toBe(100);
    expect(detail.json().gutschrift.brutto).toBe(119);
    expect(detail.json().gutschrift.begruendung ?? "").toBe("Neu berechnet");

    // Loeschen
    const geloescht = await app.inject({
      method: "DELETE",
      url: `/api/gutschriften/${id}`,
      headers: { cookie },
    });
    expect(geloescht.statusCode).toBe(200);
    const fehlt = await app.inject({
      method: "GET",
      url: `/api/gutschriften/${id}`,
      headers: { cookie },
    });
    expect(fehlt.statusCode).toBe(404);

    // Finalisierte Gutschrift: kein Edit, kein Loeschen
    const id2 = await gutschriftAnlegen({ art: "VOLL" });
    await app.inject({ method: "POST", url: `/api/gutschriften/${id2}/finalisieren`, headers: { cookie } });
    const edit = await app.inject({
      method: "PUT",
      url: `/api/gutschriften/${id2}`,
      headers: { cookie },
      payload: { begruendung: "Spaeter geaendert" },
    });
    expect(edit.statusCode).toBe(409);
    const loesch = await app.inject({
      method: "DELETE",
      url: `/api/gutschriften/${id2}`,
      headers: { cookie },
    });
    expect(loesch.statusCode).toBe(409);
  });

  it("Gutschrift nur auf finalisierter Rechnung; stornierte Rechnung => 409", async () => {
    // Entwurfs-Rechnung
    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { kundeId, positionen: [{ beschreibung: "X", menge: 1, einzelpreis: 10, ustSatz: 19 }] },
    });
    const gsAufEntwurf = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${entwurf.json().id}/gutschrift`,
      headers: { cookie },
      payload: { art: "VOLL" },
    });
    expect(gsAufEntwurf.statusCode).toBe(409);

    // Erneut finalisieren => 409
    const id = await gutschriftAnlegen({ art: "VOLL" });
    await app.inject({ method: "POST", url: `/api/gutschriften/${id}/finalisieren`, headers: { cookie } });
    const erneut = await app.inject({
      method: "POST",
      url: `/api/gutschriften/${id}/finalisieren`,
      headers: { cookie },
    });
    expect(erneut.statusCode).toBe(409);

    // Zweite Gutschrift auf der stornierten Rechnung => 409
    const zweite = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnungId}/gutschrift`,
      headers: { cookie },
      payload: { art: "TEIL", positionen: [{ beschreibung: "X", menge: 1, einzelpreis: 10, ustSatz: 19 }] },
    });
    expect(zweite.statusCode).toBe(409);
  });

  it("Erstattung (negative Buchung mit Rechnungsnummer) => negative AUTO-Zuordnung, Status sinkt", async () => {
    // Zuerst voll bezahlen
    await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: {
        csvText: `Datum;Betrag;Verwendungszweck\n22.12.2026;202,30;Rechnung HN-${JAHR}-00001`,
        dateiname: "auszug.csv",
      },
    });
    const before = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(before.json().rechnung.zahlungsstatus).toBe("BEZAHLT");

    // Erstattung: -50 mit Rechnungsnummer im Zweck
    const erstattung = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: {
        csvText: `Datum;Betrag;Verwendungszweck\n23.12.2026;-50,00;Rueckzahlung Rechnung HN-${JAHR}-00001`,
        dateiname: "auszug2.csv",
      },
    });
    expect(erstattung.statusCode).toBe(200);
    const zuordnungen = erstattung.json().zuordnungen as Array<Record<string, unknown>>;
    expect(zuordnungen.length).toBe(1);
    expect(zuordnungen[0]?.bestaetigt).toBe(true);

    const after = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(after.json().rechnung.zahlungsstatus).toBe("TEILBEZAHLT");

    // Negative Zuordnung ist in der Liste sichtbar
    const liste = await app.inject({
      method: "GET",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
    });
    const eintraege = liste.json() as Array<Record<string, unknown>>;
    const negativ = eintraege.find((z) => Number(z.betrag) < 0);
    expect(negativ).toBeDefined();
    expect(negativ!.art).toBe("AUTO");
    expect(negativ!.bestaetigt).toBe(1);
  });
});