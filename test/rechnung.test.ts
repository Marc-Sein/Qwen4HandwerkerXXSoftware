/** Rechnungs-Modul-Tests (Phase 3): Entwurf, Summen, Finalisierung, Ampel-Event. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import { placeholders } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import { aktuellesJahr, createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
const JAHR = aktuellesJahr();

const POSITIONEN_ZWEI = [
  { beschreibung: "Arbeitszeit", menge: 2, einzelpreis: 60, ustSatz: 19 },
  { beschreibung: "Material", menge: 1, einzelpreis: 50, ustSatz: 19 },
];

describe("Modul Rechnung", () => {
  let db: Db;
  let app: FastifyInstance;
  let events: EventBus;
  let cookie: string;
  let kundeId: number;
  let terminId: number;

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
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  async function legeEntwurfAn(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload,
    });
    expect(res.statusCode).toBe(201);
    return res.json();
  }

  it("Brief (Geschäftsbrief-Text) wird gespeichert, gelesen und geändert", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId,
        brief: "<p>Sehr geehrter Herr Müller,</p><p>wir haben die Heizung gewartet.</p>",
        positionen: [{ beschreibung: "Wartung", menge: 1, einzelpreis: 100, ustSatz: 19 }],
      },
    });
    expect([200, 201]).toContain(create.statusCode);
    const id = create.json().id;

    const detail = await app.inject({ method: "GET", url: `/api/rechnungen/${id}`, headers: { cookie } });
    expect(detail.statusCode).toBe(200);
    const rechnung = (detail.json() as Record<string, Record<string, unknown>>).rechnung ?? {};
    expect(String(rechnung.brief ?? "")).toContain("Sehr geehrter Herr Müller");

    const change = await app.inject({
      method: "PUT",
      url: `/api/rechnungen/${id}`,
      headers: { cookie },
      payload: { brief: "<p>Neuer Brieftext.</p>" },
    });
    expect([200, 204]).toContain(change.statusCode);

    const detail2 = await app.inject({ method: "GET", url: `/api/rechnungen/${id}`, headers: { cookie } });
    expect(detail2.statusCode).toBe(200);
    const rechnung2 = (detail2.json() as Record<string, Record<string, unknown>>).rechnung ?? {};
    expect(String(rechnung2.brief ?? "")).toBe("<p>Neuer Brieftext.</p>");
  });

  it("Entwurf vom Termin: Kunde vorbelegt, Summen korrekt, Nummer schon beim Entwurf", async () => {
    const entwurf = await legeEntwurfAn({ terminIds: [terminId], positionen: POSITIONEN_ZWEI });
    expect(typeof entwurf.nummer).toBe("string");
    expect(String(entwurf.nummer)).toMatch(/-/);
    expect(entwurf.status).toBe("ENTWURF");
    // 2*60 + 1*50 = 170 netto; 19% USt = 32.30; brutto 202.30
    expect(entwurf.netto).toBe(170);
    expect(entwurf.ust).toBe(32.3);
    expect(entwurf.brutto).toBe(202.3);

    const detail = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${entwurf.id}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json();
    expect(body.rechnung.status).toBe("ENTWURF");
    expect(body.kunde.nachname).toBe("Müller");
    expect(body.positionen.length).toBe(2);
    expect(body.termine.length).toBe(1);
    expect(body.termine[0].titel).toBe("Heizungswartung");
    expect(body.firma).not.toBeNull();
  });

  it("Validierung: ohne kundeId/terminIds => 400; unbekannter Kunde => 400; gemischte Termine => 400", async () => {
    const ohneKunde = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { positionen: POSITIONEN_ZWEI },
    });
    expect(ohneKunde.statusCode).toBe(400);

    const fremderKunde = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { kundeId: 99999, positionen: POSITIONEN_ZWEI },
    });
    expect(fremderKunde.statusCode).toBe(400);

    // Zweiter Kunde mit eigenem Termin => Termine gemischt
    const zweiterKunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Schmidt" },
    });
    const zweiterTermin = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kundeId: zweiterKunde.json().id,
        titel: "Abo-Check",
        beginn: "2026-12-24T10:00",
        ende: "2026-12-24T11:00",
      },
    });
    const gemischt = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { terminIds: [terminId, zweiterTermin.json().id], positionen: POSITIONEN_ZWEI },
    });
    expect(gemischt.statusCode).toBe(400);
  });

  it("Entwurf ändern aktualisiert Summen; finalisierte Rechnung => 409", async () => {
    const entwurf = await legeEntwurfAn({ kundeId, positionen: POSITIONEN_ZWEI });

    const geaendert = await app.inject({
      method: "PUT",
      url: `/api/rechnungen/${entwurf.id}`,
      headers: { cookie },
      payload: { positionen: [{ beschreibung: "Arbeitszeit", menge: 4, einzelpreis: 60, ustSatz: 19 }] },
    });
    expect(geaendert.statusCode).toBe(200);
    expect(geaendert.json().netto).toBe(240);

    const finalisiert = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${entwurf.id}/finalisieren`,
      headers: { cookie },
    });
    expect(finalisiert.statusCode).toBe(200);
    expect(finalisiert.json().nummer).toMatch(/^HN-\d{4}-\d{5}$/);

    const erneut = await app.inject({
      method: "PUT",
      url: `/api/rechnungen/${entwurf.id}`,
      headers: { cookie },
      payload: { notiz: "Korrekturversuch" },
    });
    expect(erneut.statusCode).toBe(409);

    const erneutFinalisiert = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${entwurf.id}/finalisieren`,
      headers: { cookie },
    });
    expect(erneutFinalisiert.statusCode).toBe(409);
  });

  it("Finalisieren: Nummer, Snapshots, Audit — und Termin wird GELB (Event)", async () => {
    const entwurf = await legeEntwurfAn({ terminIds: [terminId], positionen: POSITIONEN_ZWEI });

    // Vorher: Termin ROT
    const vorher = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}`,
      headers: { cookie },
    });
    expect(vorher.json().farbe).toBe("ROT");

    const finalisiert = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${entwurf.id}/finalisieren`,
      headers: { cookie },
    });
    expect(finalisiert.statusCode).toBe(200);
    expect(finalisiert.json().nummer).toBe(`HN-${JAHR}-00001`);

    // Event liegt in der Outbox (gleicher Transaktionsschritt)
    const outbox = await db.all<{ event_typ: string }>("SELECT event_typ FROM outbox");
    expect(outbox.some((e) => e.event_typ === "RechnungFinalisiert")).toBe(true);

    await events.dispatchPending(db);

    const nachher = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}`,
      headers: { cookie },
    });
    expect(nachher.json().farbe).toBe("GELB");

    // Snapshots eingefroren
    const detail = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${entwurf.id}`,
      headers: { cookie },
    });
    const rechnung = detail.json().rechnung;
    expect(rechnung.status).toBe("FINALISIERT");
    expect(rechnung.nummer).toBe(`HN-${JAHR}-00001`);
    expect(rechnung.kunde_snapshot).not.toBeNull();
    expect(JSON.parse(rechnung.kunde_snapshot).nachname).toBe("Müller");
    expect(rechnung.firma_snapshot).not.toBeNull();
    expect(rechnung.leistung_datum).not.toBeNull();

    // Audit je Nummernvergabe + Finalisierung (Plan Kap. 4.3)
    const audit = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    expect(audit.some((e) => e.aktion === "NUMMER_VERGEBEN")).toBe(true);
    expect(audit.some((e) => e.aktion === "RECHNUNG_FINALISIEREN")).toBe(true);
  });

  it("Zwei Finalisierungen im selben Jahr => aufeinanderfolgende Nummern", async () => {
    const erste = await legeEntwurfAn({ terminIds: [terminId], positionen: POSITIONEN_ZWEI });
    const zweite = await legeEntwurfAn({ kundeId, positionen: POSITIONEN_ZWEI });

    const f1 = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${erste.id}/finalisieren`,
      headers: { cookie },
    });
    const f2 = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${zweite.id}/finalisieren`,
      headers: { cookie },
    });
    expect(f1.json().nummer).toBe(`HN-${JAHR}-00001`);
    expect(f2.json().nummer).toBe(`HN-${JAHR}-00002`);
  });

  it("Präfix aus Einstellungen wird bei der Finalisierung beachtet", async () => {
    const setzung = await app.inject({
      method: "PUT",
      url: "/api/einstellungen",
      headers: { cookie },
      payload: { schluessel: "praefix_rechnung", wert: "MUST" },
    });
    expect(setzung.statusCode).toBe(200);

    const entwurf = await legeEntwurfAn({ kundeId, positionen: POSITIONEN_ZWEI });
    const finalisiert = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${entwurf.id}/finalisieren`,
      headers: { cookie },
    });
    expect(finalisiert.json().nummer).toBe(`MUST-${JAHR}-00001`);
  });

  it("Liste: Status-Filter und Ueberfaellig-Flag", async () => {
    const ueberfaellig = await legeEntwurfAn({
      kundeId,
      faellig: "2026-12-01",
      positionen: POSITIONEN_ZWEI,
    });
    const aktuell = await legeEntwurfAn({
      kundeId,
      faellig: "2027-06-30",
      positionen: POSITIONEN_ZWEI,
    });
    await app.inject({
      method: "POST",
      url: `/api/rechnungen/${ueberfaellig.id}/finalisieren`,
      headers: { cookie },
    });
    await app.inject({
      method: "POST",
      url: `/api/rechnungen/${aktuell.id}/finalisieren`,
      headers: { cookie },
    });

    const alle = await app.inject({ method: "GET", url: "/api/rechnungen", headers: { cookie } });
    expect(alle.statusCode).toBe(200);
    expect(alle.json().length).toBe(2);

    const nurUeberfaellig = await app.inject({
      method: "GET",
      url: "/api/rechnungen?ueberfaellig=1",
      headers: { cookie },
    });
    const treffer = nurUeberfaellig.json();
    expect(treffer.length).toBe(1);
    expect(treffer[0].id).toBe(ueberfaellig.id);
    expect(treffer[0].ueberfaellig).toBe(true);

    const nurEntwuerfe = await app.inject({
      method: "GET",
      url: "/api/rechnungen?status=ENTWURF",
      headers: { cookie },
    });
    expect(nurEntwuerfe.json().length).toBe(0);

    const kaputt = await app.inject({
      method: "GET",
      url: "/api/rechnungen?status=QUACK",
      headers: { cookie },
    });
    expect(kaputt.statusCode).toBe(400);
  });

  it("zeitUEbernahme: gebuchte Zeiten werden als Positionen übernommen", async () => {
    await app.inject({
      method: "POST",
      url: `/api/termine/${terminId}/zeiten`,
      headers: { cookie },
      payload: { begunn: "2026-12-23T14:00", beend: "2026-12-23T15:30" },
    });

    const entwurf = await legeEntwurfAn({ terminIds: [terminId], zeitUEbernahme: true });
    // 1.5 h * 60 €/h = 90 netto; 19% USt = 17.10; brutto 107.10
    expect(entwurf.netto).toBe(90);
    expect(entwurf.ust).toBe(17.1);
    expect(entwurf.brutto).toBe(107.1);

    const detail = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${entwurf.id}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    const positionen = detail.json().positionen as Array<Record<string, unknown>>;
    expect(positionen.length).toBe(1);
    expect(String(positionen[0].beschreibung)).toContain("Arbeitszeit Heizungswartung");
    expect(positionen[0].menge).toBe(1.5);
    expect(positionen[0].einzelpreis).toBe(60);
  });

  it("zeitUEbernahme ohne gebuchte Zeiten => 400; ohne alles => 400", async () => {
    const ohneZeit = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { terminIds: [terminId], zeitUEbernahme: true },
    });
    expect(ohneZeit.statusCode).toBe(400);
    expect(String(ohneZeit.json().fehler ?? "")).toContain("Keine Positionen");

    const leer = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { kundeId },
    });
    expect(leer.statusCode).toBe(400);
  });

  // ---- Memo 0.16.0: Doppelabrechnung von Arbeitszeiten (Phase 2, Befund 5) ----

  async function legeZeitTerminAn(): Promise<void> {
    await app.inject({
      method: "POST",
      url: `/api/termine/${terminId}/zeiten`,
      headers: { cookie },
      payload: { begunn: "2026-12-23T14:00", beend: "2026-12-23T15:30" },
    });
  }

  async function belegterRechnungId(): Promise<number | null> {
    const zeile = await db.one<{ abgerechnet_rechnung_id: number | null }>(
      `SELECT abgerechnet_rechnung_id FROM zeit_eintrag WHERE termin_id = ${placeholders(db.dialect, 1)}`,
      [terminId],
    );
    return zeile?.abgerechnet_rechnung_id ?? null;
  }

  it("Uebernommene Zeiten werden der Rechnung zugewiesen; Loeschen gibt sie frei", async () => {
    await legeZeitTerminAn();

    // Erster Entwurf nimmt die Zeit mit — die Zeitzeile wird ihm zugewiesen
    const erster = await legeEntwurfAn({ terminIds: [terminId], zeitUEbernahme: true });
    expect(await belegterRechnungId()).toBe(erster.id);

    // Vorschau fuer denselben Termin zeigt die Zeit nicht mehr
    const vorschau = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}/zeit-positionen`,
      headers: { cookie },
    });
    expect((vorschau.json().positionen as unknown[]).length).toBe(0);

    // Zweiter Entwurf mit zeitUEbernahme hat keine freien Zeiten mehr
    const zweiter = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { terminIds: [terminId], zeitUEbernahme: true },
    });
    expect(zweiter.statusCode).toBe(400);
    expect(String(zweiter.json().fehler ?? "")).toContain("Keine Positionen");

    // Entwurf loeschen => die Zeit wird wieder freigegeben
    const geloescht = await app.inject({
      method: "DELETE",
      url: `/api/rechnungen/${erster.id}`,
      headers: { cookie },
    });
    expect(geloescht.statusCode).toBe(200);
    expect(await belegterRechnungId()).toBeNull();

    const vorschau2 = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}/zeit-positionen`,
      headers: { cookie },
    });
    expect((vorschau2.json().positionen as unknown[]).length).toBe(1);
  });

  it("Finalisierte Rechnung laesst sich nicht loeschen", async () => {
    await legeZeitTerminAn();
    const entwurf = await legeEntwurfAn({ terminIds: [terminId], zeitUEbernahme: true });
    await app.inject({
      method: "POST",
      url: `/api/rechnungen/${entwurf.id}/finalisieren`,
      headers: { cookie },
    });

    const deleteVersuch = await app.inject({
      method: "DELETE",
      url: `/api/rechnungen/${entwurf.id}`,
      headers: { cookie },
    });
    expect(deleteVersuch.statusCode).toBe(409);
    expect(await belegterRechnungId()).toBe(entwurf.id);
  });

  it("Angebot => Umwandlung belegt die Zeiten fuer die neue Rechnung", async () => {
    await legeZeitTerminAn();

    const angebot = await app.inject({
      method: "POST",
      url: "/api/angebote",
      headers: { cookie },
      payload: { terminIds: [terminId], zeitUEbernahme: true },
    });
    expect(angebot.statusCode).toBe(201);
    // Das Angebot selbst belegt die Zeiten nicht (es ist noch keine Rechnung)
    expect(await belegterRechnungId()).toBeNull();

    const finalisiert = await app.inject({
      method: "POST",
      url: `/api/angebote/${angebot.json().id}/finalisieren`,
      headers: { cookie },
    });
    expect(finalisiert.statusCode).toBe(200);

    const umgewandelt = await app.inject({
      method: "POST",
      url: `/api/angebote/${angebot.json().id}/umwandeln`,
      headers: { cookie },
    });
    expect(umgewandelt.statusCode).toBe(201);
    expect(await belegterRechnungId()).toBe(umgewandelt.json().rechnungId);

    const vorschau = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}/zeit-positionen`,
      headers: { cookie },
    });
    expect((vorschau.json().positionen as unknown[]).length).toBe(0);
  });

  // ---- Politur: PUT darf die USt-Regeln nicht uebergehen; Zeit-Zuordnung
  // ---- muss beim Wechseln der terminIds nachziehen.

  it("PUT: USt-Regeln gelten beim Editieren (USt-pflichtig: 0 => 400; Kleinunternehmer: 19 => erzwungen 0)", async () => {
    const entwurf = await legeEntwurfAn({ kundeId, positionen: POSITIONEN_ZWEI });

    // USt-pflichtig (Default): ustSatz 0 per PUT wird abgelehnt.
    const nullSatz = await app.inject({
      method: "PUT",
      url: `/api/rechnungen/${entwurf.id}`,
      headers: { cookie },
      payload: { positionen: [{ beschreibung: "Arbeit", menge: 1, einzelpreis: 100, ustSatz: 0 }] },
    });
    expect(nullSatz.statusCode).toBe(400);

    // Kleinunternehmer: 19% per PUT wird wie beim Anlegen auf 0 erzwungen.
    const firma = await app.inject({
      method: "PUT",
      url: "/api/einstellungen/firma",
      headers: { cookie },
      payload: { kleinunternehmer: true },
    });
    expect(firma.statusCode).toBe(200);

    const kuVersuch = await app.inject({
      method: "PUT",
      url: `/api/rechnungen/${entwurf.id}`,
      headers: { cookie },
      payload: { positionen: [{ beschreibung: "Arbeit", menge: 1, einzelpreis: 100, ustSatz: 19 }] },
    });
    expect(kuVersuch.statusCode).toBe(200);
    expect(kuVersuch.json().ust).toBe(0);
    expect(kuVersuch.json().netto).toBe(100);

    const detail = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${entwurf.id}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    const positionen = detail.json().positionen as Array<Record<string, unknown>>;
    expect(positionen[0].ust_satz).toBe(0);
  });

  it("PUT terminIds: Zeit-Zuordnung zieht nach (alte wird frei, neue wird zugewiesen)", async () => {
    // Zweiter Termin mit eigener gebuchter Zeit.
    const termin2 = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kundeId, titel: "Zweittermin", beginn: "2026-12-24T09:00", ende: "2026-12-24T11:00" },
    });
    expect(termin2.statusCode).toBe(201);
    const termin2Id = Number(termin2.json().id);
    await app.inject({
      method: "POST",
      url: `/api/termine/${termin2Id}/zeiten`,
      headers: { cookie },
      payload: { begunn: "2026-12-24T09:00", beend: "2026-12-24T10:00" },
    });
    await legeZeitTerminAn(); // Zeit fuer den ersten Termin

    const entwurf = await legeEntwurfAn({ terminIds: [terminId], zeitUEbernahme: true });
    expect(Number(await belegterRechnungId())).toBe(Number(entwurf.id));

    // Entwurf auf den zweiten Termin umstellen.
    const put = await app.inject({
      method: "PUT",
      url: `/api/rechnungen/${entwurf.id}`,
      headers: { cookie },
      payload: { terminIds: [termin2Id] },
    });
    expect(put.statusCode).toBe(200);

    // Alte Zeit ist frei, die neue Zeit dem Entwurf zugewiesen.
    const zeitAlt = await db.one<{ abgerechnet_rechnung_id: number | null }>(
      `SELECT abgerechnet_rechnung_id FROM zeit_eintrag WHERE termin_id = ${placeholders(db.dialect, 1)}`,
      [terminId],
    );
    expect(zeitAlt?.abgerechnet_rechnung_id ?? null).toBeNull();
    const zeitNeu = await db.one<{ abgerechnet_rechnung_id: number | null }>(
      `SELECT abgerechnet_rechnung_id FROM zeit_eintrag WHERE termin_id = ${placeholders(db.dialect, 1)}`,
      [termin2Id],
    );
    expect(Number(zeitNeu?.abgerechnet_rechnung_id ?? 0)).toBe(Number(entwurf.id));
  });
});
