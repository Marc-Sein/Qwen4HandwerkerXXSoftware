/** Kalender-Modul-Tests (Phase 2): CRUD, Zeitbereich, Ampelsystem via Events. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import { enqueueEvent, EVENTS } from "../src/kernel/events/bus";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";

describe("Modul Kalender", () => {
  let db: Db;
  let app: FastifyInstance;
  let events: EventBus;
  let cookie: string;
  let kundeId: number;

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
      payload: { vorname: "Anton", nachname: "Müller", ort: "Berlin", strasse: "Teststraße 1" },
    });
    expect(kunde.statusCode).toBe(201);
    kundeId = kunde.json().id;
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  async function legeTerminAn(payload: Record<string, unknown>): Promise<number> {
    const res = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload,
    });
    expect(res.statusCode).toBe(201);
    return res.json().id;
  }

  it("legt Termin an — startet ROT/OFFEN, wird auditiert", async () => {
    const id = await legeTerminAn({
      kundeId,
      titel: "Heizungswartung",
      beginn: "2026-12-23T14:00",
      ende: "2026-12-23T16:00",
      ortAdresse: "Teststraße 1, 12345 Berlin",
    });

    const termin = await app.inject({
      method: "GET",
      url: `/api/termine/${id}`,
      headers: { cookie },
    });
    expect(termin.statusCode).toBe(200);
    const body = termin.json();
    expect(body.farbe).toBe("ROT");
    expect(body.status).toBe("OFFEN");
    expect(body.kunde_nachname).toBe("Müller");
    expect(body.kunde_ort).toBe("Berlin");

    const audit = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    expect(audit.some((e) => e.aktion === "TERMIN_ANLEGEN")).toBe(true);
  });

  it("Validierung: ende vor beginn, unbekannter Kunde, fehlende Felder => 400", async () => {
    const falschHergeordnet = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kundeId, titel: "X", beginn: "2026-12-23T16:00", ende: "2026-12-23T14:00" },
    });
    expect(falschHergeordnet.statusCode).toBe(400);

    const fremderKunde = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kundeId: 99999, titel: "X", beginn: "2026-12-23T14:00", ende: "2026-12-23T15:00" },
    });
    expect(fremderKunde.statusCode).toBe(400);

    const ohneTitel = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kundeId, beginn: "2026-12-23T14:00", ende: "2026-12-23T15:00" },
    });
    expect(ohneTitel.statusCode).toBe(400);
  });

  it("legt Termin mit kunde-Block an — Kunde entsteht automatisch (K-Nummer, Event, Audit)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kunde: {
          vorname: "Sara",
          nachname: "Säger",
          strasse: "Feldweg",
          hsnummer: "3",
          plz: "12345",
          ort: "Potsdam",
          telefon: "+49 170 1234567",
          email: "sara@example.de",
        },
        titel: "Schornsteinfeftung",
        beginn: "2027-02-01T10:00",
        ende: "2027-02-01T11:00",
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(typeof body.kundeId).toBe("number");
    expect(body.kundeNeu).toBe(true);
    expect(body.kundeNummer).toMatch(/^K-\d{4}$/);

    // Der Kunde ist im Kundenmodul auffindbar — keine doppelte Eingabe noetig.
    const gefunden = await app.inject({
      method: "GET",
      url: "/api/kunden?name=S%C3%A4ger",
      headers: { cookie },
    });
    expect(gefunden.statusCode).toBe(200);
    const liste = gefunden.json() as Array<{ id: number; nummer: string }>;
    expect(liste).toHaveLength(1);
    expect(liste[0]!.id).toBe(body.kundeId);
    expect(liste[0]!.nummer).toBe(body.kundeNummer);

    // Audit + Outbox: Kunde wurde ueber den Termin angelegt.
    const audit = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    expect(audit.some((e) => e.aktion === "KUNDEN_ANLEGEN")).toBe(true);
    const outbox = await db.all<{ event_typ: string }>("SELECT event_typ FROM outbox");
    expect(outbox.some((e) => e.event_typ === "KundeAngelegt")).toBe(true);
  });

  it("identische Kundendaten erneut — bestehender Kunde wird zugeordnet, kein Duplikat", async () => {
    const kundeDaten = {
      vorname: "Sara",
      nachname: "Säger",
      strasse: "Feldweg",
      hsnummer: "3",
      plz: "12345",
      ort: "Potsdam",
      telefon: "+49 170 1234567",
    };
    const erste = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kunde: kundeDaten, titel: "A", beginn: "2027-02-01T10:00", ende: "2027-02-01T11:00" },
    });
    expect(erste.statusCode).toBe(201);
    expect((erste.json() as { kundeNeu: boolean }).kundeNeu).toBe(true);

    // Gleiches Telefon in anderer Schreibweise (+49/0) => gleicher Kunde.
    const zweite = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kunde: { ...kundeDaten, telefon: "0170 1234567" },
        titel: "B",
        beginn: "2027-03-01T10:00",
        ende: "2027-03-01T11:00",
      },
    });
    expect(zweite.statusCode).toBe(201);
    const zweiteBody = zweite.json() as { kundeId: number; kundeNeu: boolean };
    expect(zweiteBody.kundeNeu).toBe(false);
    expect(zweiteBody.kundeId).toBe((erste.json() as { kundeId: number }).kundeId);

    const kunden = await app.inject({
      method: "GET",
      url: "/api/kunden?name=S%C3%A4ger",
      headers: { cookie },
    });
    expect((kunden.json() as unknown[]).length).toBe(1);
  });

  it("ohne kundeId und ohne kunde => 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { titel: "X", beginn: "2027-02-01T10:00", ende: "2027-02-01T11:00" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("Termin auf anderen Kunden umbuchen (PUT mit kundeId)", async () => {
    const zweiter = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Zweiter" },
    });
    expect(zweiter.statusCode).toBe(201);
    const zweiterId = (zweiter.json() as { id: number }).id;

    const id = await legeTerminAn({ kundeId, titel: "X", beginn: "2027-02-01T09:00", ende: "2027-02-01T10:00" });
    const umbuchung = await app.inject({
      method: "PUT",
      url: `/api/termine/${id}`,
      headers: { cookie },
      payload: { kundeId: zweiterId, titel: "X" },
    });
    expect(umbuchung.statusCode).toBe(200);

    const termin = await app.inject({ method: "GET", url: `/api/termine/${id}`, headers: { cookie } });
    expect(termin.json().kunde_nachname).toBe("Zweiter");
  });

  it("Zeitbereichs-Abfrage (von/bis) filtert korrekt", async () => {
    await legeTerminAn({ kundeId, titel: "Morgen", beginn: "2026-12-23T09:00", ende: "2026-12-23T10:00" });
    await legeTerminAn({ kundeId, titel: "Übermorgen", beginn: "2026-12-24T09:00", ende: "2026-12-24T10:00" });
    await legeTerminAn({ kundeId, titel: "Später", beginn: "2027-01-05T09:00", ende: "2027-01-05T10:00" });

    const bereich = await app.inject({
      method: "GET",
      url: "/api/termine?von=2026-12-23&bis=2026-12-25",
      headers: { cookie },
    });
    expect(bereich.statusCode).toBe(200);
    const treffer = bereich.json();
    expect(treffer.length).toBe(2);
    expect(treffer.map((t: { titel: string }) => t.titel)).toEqual(["Morgen", "Übermorgen"]);

    const ungültig = await app.inject({
      method: "GET",
      url: "/api/termine?von=nicht-ein-datum",
      headers: { cookie },
    });
    expect(ungültig.statusCode).toBe(400);
  });

  it("Einzelabruf: 200 / 404 / 400", async () => {
    const id = await legeTerminAn({ kundeId, titel: "X", beginn: "2026-12-23T09:00", ende: "2026-12-23T10:00" });
    const ok = await app.inject({ method: "GET", url: `/api/termine/${id}`, headers: { cookie } });
    expect(ok.statusCode).toBe(200);

    const fehl = await app.inject({ method: "GET", url: "/api/termine/999999", headers: { cookie } });
    expect(fehl.statusCode).toBe(404);

    const kaputt = await app.inject({ method: "GET", url: "/api/termine/abc", headers: { cookie } });
    expect(kaputt.statusCode).toBe(400);
  });

  it("Ändern wirkt (inkl. Status), Farbe bleibt außen vor, Audit entsteht", async () => {
    const id = await legeTerminAn({ kundeId, titel: "X", beginn: "2026-12-23T09:00", ende: "2026-12-23T10:00" });

    const änderung = await app.inject({
      method: "PUT",
      url: `/api/termine/${id}`,
      headers: { cookie },
      payload: { titel: "Y", status: "ABGESCHLOSSEN", farbe: "GRUEN" },
    });
    expect(änderung.statusCode).toBe(200);

    const termin = await app.inject({ method: "GET", url: `/api/termine/${id}`, headers: { cookie } });
    expect(termin.json().titel).toBe("Y");
    expect(termin.json().status).toBe("ABGESCHLOSSEN");
    // Farbe wurde per API NICHT geändert (abgeleiteter Zustand)
    expect(termin.json().farbe).toBe("ROT");

    const audit = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    expect(audit.some((e) => e.aktion === "TERMIN_AENDERN")).toBe(true);
  });

  it("PUT mit ende <= beginn => 400", async () => {
    const id = await legeTerminAn({ kundeId, titel: "X", beginn: "2026-12-23T09:00", ende: "2026-12-23T10:00" });
    const schlecht = await app.inject({
      method: "PUT",
      url: `/api/termine/${id}`,
      headers: { cookie },
      payload: { ende: "2026-12-23T08:00" },
    });
    expect(schlecht.statusCode).toBe(400);
  });

  it("Ampelsystem: finalisiert => GELB; Teilzahlung bleibt GELB; volle Zahlung => GRUEN; GRUEN faellt nicht zurueck", async () => {
    const id = await legeTerminAn({ kundeId, titel: "Wartung", beginn: "2026-12-23T09:00", ende: "2026-12-23T10:00" });

    // Rechnung finalisiert (Event über Outbox, wie in Phase 3 vorgesehen)
    await db.transaction(async (tx) => {
      await enqueueEvent(tx, EVENTS.RECHNUNG_FINALISIERT, { rechnungId: 1, terminIds: [id] });
    });
    await events.dispatchPending(db);
    let termin = await app.inject({ method: "GET", url: `/api/termine/${id}`, headers: { cookie } });
    expect(termin.json().farbe).toBe("GELB");

    // Teilzahlung zugeordnet => bleibt GELB (GRUEN erst bei voller Zahlung)
    await db.transaction(async (tx) => {
      await enqueueEvent(tx, EVENTS.ZAHLUNG_ZUGEORDNET, {
        zahlungId: 1,
        rechnungId: 1,
        terminIds: [id],
        zahlungsstatus: "TEILBEZAHLT",
      });
    });
    await events.dispatchPending(db);
    termin = await app.inject({ method: "GET", url: `/api/termine/${id}`, headers: { cookie } });
    expect(termin.json().farbe).toBe("GELB");

    // Vollständige Zahlung => GRUEN
    await db.transaction(async (tx) => {
      await enqueueEvent(tx, EVENTS.ZAHLUNG_ZUGEORDNET, {
        zahlungId: 2,
        rechnungId: 1,
        terminIds: [id],
        zahlungsstatus: "BEZAHLT",
      });
    });
    await events.dispatchPending(db);
    termin = await app.inject({ method: "GET", url: `/api/termine/${id}`, headers: { cookie } });
    expect(termin.json().farbe).toBe("GRUEN");

    // Späte Rechnung darf GRUEN nicht zurückdrehen
    await db.transaction(async (tx) => {
      await enqueueEvent(tx, EVENTS.RECHNUNG_FINALISIERT, { rechnungId: 2, terminIds: [id] });
    });
    await events.dispatchPending(db);
    termin = await app.inject({ method: "GET", url: `/api/termine/${id}`, headers: { cookie } });
    expect(termin.json().farbe).toBe("GRUEN");

    // Alle Outbox-Einträge verarbeitet
    const offen = await db.all<{ verarbeitet_am: string | null }>(
      "SELECT verarbeitet_am FROM outbox WHERE verarbeitet_am IS NULL",
    );
    expect(offen.length).toBe(0);
  });

  it("Verknüpfung: Rechnungen eines Termins via /api/termine/:id/rechnungen", async () => {
    const terminId = await legeTerminAn({
      kundeId,
      titel: "Montage",
      beginn: "2026-12-22T09:00",
      ende: "2026-12-22T11:00",
    });
    const leer = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}/rechnungen`,
      headers: { cookie },
    });
    expect(leer.statusCode).toBe(200);
    expect(leer.json()).toEqual([]);

    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId,
        terminIds: [terminId],
        positionen: [{ beschreibung: "Montage", menge: 1, einzelpreis: 100, ustSatz: 19 }],
      },
    });
    expect(entwurf.statusCode).toBe(201);

    const verbunden = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}/rechnungen`,
      headers: { cookie },
    });
    expect(verbunden.statusCode).toBe(200);
    const list = verbunden.json() as Array<{ id: number; status: string; brutto: number }>;
    expect(list.length).toBe(1);
    expect(list[0].status).toBe("ENTWURF");
    expect(list[0].brutto).toBe(119);

    const ungultig = await app.inject({
      method: "GET",
      url: "/api/termine/0/rechnungen",
      headers: { cookie },
    });
    expect(ungultig.statusCode).toBe(400);
  });

  it("Zeiterfassung: Start und manueller Eintrag tragen mitarbeiter; GET liefert es (Phase 4)", async () => {
    const terminId = await legeTerminAn({
      kundeId,
      titel: "Zeiterfassung",
      beginn: "2026-12-23T09:00",
      ende: "2026-12-23T10:00",
    });

    const start = await app.inject({
      method: "POST",
      url: `/api/termine/${terminId}/zeiten`,
      headers: { cookie },
      payload: { aktion: "start" },
    });
    expect(start.statusCode).toBe(200);

    const stop = await app.inject({
      method: "POST",
      url: `/api/termine/${terminId}/zeiten`,
      headers: { cookie },
      payload: { aktion: "stop" },
    });
    expect(stop.statusCode).toBe(200);

    const manuell = await app.inject({
      method: "POST",
      url: `/api/termine/${terminId}/zeiten`,
      headers: { cookie },
      payload: { begunn: "2026-12-23T08:00", beend: "2026-12-23T08:30", notiz: "Anfahrt" },
    });
    expect(manuell.statusCode).toBe(200);

    const liste = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}/zeiten`,
      headers: { cookie },
    });
    expect(liste.statusCode).toBe(200);
    const zeilen = liste.json() as Array<Record<string, unknown>>;
    expect(zeilen.length).toBe(2);
    expect(zeilen.every((z) => z.mitarbeiter === "admin")).toBe(true);

    // Doppelte Absicherung direkt in der DB.
    const dbZeilen = await db.all<{ mitarbeiter: string }>(
      "SELECT mitarbeiter FROM zeit_eintrag WHERE termin_id = ?",
      [terminId],
    );
    expect(dbZeilen.length).toBe(2);
    expect(dbZeilen.every((z) => z.mitarbeiter === "admin")).toBe(true);
  });
});
