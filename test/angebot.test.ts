/**
 * Angebots-Tests (23.12.2026): Angebote leben im Rechnungs-Modul — eigenes
 * Blatt, eigener Präfix, Entschluss und Umwandlung in einen Rechnungsentwurf.
 * Dazu: Zeitübernahme (gebuchte Arbeitszeiten als Positionen).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";

const POSITIONEN = [{ beschreibung: "Fliesenlegen", menge: 10, einzelpreis: 45, ustSatz: 19 }];

describe("Angebote (im Rechnungs-Modul)", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;
  let kundeId: number;
  let terminId: number;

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
        titel: "Badezimmer",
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

  async function legeAngebotAn(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await app.inject({
      method: "POST",
      url: "/api/angebote",
      headers: { cookie },
      payload,
    });
    expect(res.statusCode).toBe(201);
    return res.json();
  }

  it("Angebot: eigener Präfix, Summen, Verknüpfung zu Kunde und Termin", async () => {
    const angebot = await legeAngebotAn({ kundeId, terminIds: [terminId], positionen: POSITIONEN });
    expect(String(angebot.nummer)).toMatch(/^AN-\d{4}-\d{5}$/);
    expect(angebot.status).toBe("ENTWURF");
    // 10 * 45 = 450 netto; 19% USt = 85.50; brutto 535.50
    expect(angebot.netto).toBe(450);
    expect(angebot.ust).toBe(85.5);
    expect(angebot.brutto).toBe(535.5);

    const detail = await app.inject({
      method: "GET",
      url: `/api/angebote/${angebot.id}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json();
    expect(body.angebot.status).toBe("ENTWURF");
    expect(body.kunde.nachname).toBe("Müller");
    expect(body.positionen.length).toBe(1);
    expect(body.positionen[0].beschreibung).toBe("Fliesenlegen");
    expect(body.termine.length).toBe(1);
    expect(body.termine[0].titel).toBe("Badezimmer");
    expect(body.umgewandelt_in_rechnung).toBeNull();
  });

  it("Validierung: ohne kundeId/terminIds => 400; fremder Kunde => 400; unbekannte Status-Filter => 400", async () => {
    const ohneKunde = await app.inject({
      method: "POST",
      url: "/api/angebote",
      headers: { cookie },
      payload: { positionen: POSITIONEN },
    });
    expect(ohneKunde.statusCode).toBe(400);

    const fremderKunde = await app.inject({
      method: "POST",
      url: "/api/angebote",
      headers: { cookie },
      payload: { kundeId: 99999, positionen: POSITIONEN },
    });
    expect(fremderKunde.statusCode).toBe(400);

    const kaputt = await app.inject({
      method: "GET",
      url: "/api/angebote?status=QUACK",
      headers: { cookie },
    });
    expect(kaputt.statusCode).toBe(400);
  });

  it("Entwurf ändern aktualisiert Summen; nach dem Finalisieren => 409", async () => {
    const angebot = await legeAngebotAn({ kundeId, positionen: POSITIONEN });

    const geaendert = await app.inject({
      method: "PUT",
      url: `/api/angebote/${angebot.id}`,
      headers: { cookie },
      payload: {
        positionen: [{ beschreibung: "Fliesenlegen", menge: 12, einzelpreis: 45, ustSatz: 19 }],
      },
    });
    expect(geaendert.statusCode).toBe(200);
    expect(geaendert.json().netto).toBe(540);

    const finalisiert = await app.inject({
      method: "POST",
      url: `/api/angebote/${angebot.id}/finalisieren`,
      headers: { cookie },
    });
    expect(finalisiert.statusCode).toBe(200);
    expect(finalisiert.json().status).toBe("FINALISIERT");

    // Snapshots eingefroren (wie bei der Rechnung)
    const detail = await app.inject({
      method: "GET",
      url: `/api/angebote/${angebot.id}`,
      headers: { cookie },
    });
    expect(detail.json().angebot.kunde_snapshot).not.toBeNull();
    expect(JSON.parse(detail.json().angebot.kunde_snapshot).nachname).toBe("Müller");

    const erneut = await app.inject({
      method: "PUT",
      url: `/api/angebote/${angebot.id}`,
      headers: { cookie },
      payload: { notiz: "Korrekturversuch" },
    });
    expect(erneut.statusCode).toBe(409);

    const erneutFinalisiert = await app.inject({
      method: "POST",
      url: `/api/angebote/${angebot.id}/finalisieren`,
      headers: { cookie },
    });
    expect(erneutFinalisiert.statusCode).toBe(409);
  });

  it("Entscheid: nur für finalisierte Angebote; danach kein neuer Entschluss", async () => {
    const angebot = await legeAngebotAn({ kundeId, positionen: POSITIONEN });

    const zuFrueh = await app.inject({
      method: "POST",
      url: `/api/angebote/${angebot.id}/entscheid`,
      headers: { cookie },
      payload: { entscheid: "ANGENOMMEN" },
    });
    expect(zuFrueh.statusCode).toBe(409);

    await app.inject({
      method: "POST",
      url: `/api/angebote/${angebot.id}/finalisieren`,
      headers: { cookie },
    });

    const annahme = await app.inject({
      method: "POST",
      url: `/api/angebote/${angebot.id}/entscheid`,
      headers: { cookie },
      payload: { entscheid: "ANGENOMMEN" },
    });
    expect(annahme.statusCode).toBe(200);
    expect(annahme.json().status).toBe("ANGENOMMEN");

    const nochmal = await app.inject({
      method: "POST",
      url: `/api/angebote/${angebot.id}/entscheid`,
      headers: { cookie },
      payload: { entscheid: "ABGELEHNT" },
    });
    expect(nochmal.statusCode).toBe(409);
  });

  it("Umwandlung: neuer Rechnungsentwurf mit allen Daten; Angebot => UMGEWANDELT", async () => {
    const angebot = await legeAngebotAn({ kundeId, terminIds: [terminId], positionen: POSITIONEN });

    const umgewandelt = await app.inject({
      method: "POST",
      url: `/api/angebote/${angebot.id}/umwandeln`,
      headers: { cookie },
    });
    expect(umgewandelt.statusCode).toBe(201);
    expect(String(umgewandelt.json().nummer)).toMatch(/^HN-\d{4}-\d{5}$/);
    expect(umgewandelt.json().status).toBe("ENTWURF");

    const rechnungId = umgewandelt.json().rechnungId as number;
    const rechnung = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnungId}`,
      headers: { cookie },
    });
    expect(rechnung.statusCode).toBe(200);
    const body = rechnung.json();
    expect(body.rechnung.status).toBe("ENTWURF");
    expect(body.kunde.nachname).toBe("Müller");
    expect(body.positionen.length).toBe(1);
    expect(body.positionen[0].beschreibung).toBe("Fliesenlegen");
    expect(body.positionen[0].menge).toBe(10);
    expect(body.termine.length).toBe(1);

    const angebotDetail = await app.inject({
      method: "GET",
      url: `/api/angebote/${angebot.id}`,
      headers: { cookie },
    });
    expect(angebotDetail.json().angebot.status).toBe("UMGEWANDELT");
    expect(angebotDetail.json().umgewandelt_in_rechnung.id).toBe(rechnungId);

    // Erneute Umwandlung => 409
    const erneut = await app.inject({
      method: "POST",
      url: `/api/angebote/${angebot.id}/umwandeln`,
      headers: { cookie },
    });
    expect(erneut.statusCode).toBe(409);
  });

  it("zeitUEbernahme: gebuchte Zeiten werden als Positionen übernommen", async () => {
    await app.inject({
      method: "POST",
      url: `/api/termine/${terminId}/zeiten`,
      headers: { cookie },
      payload: { begunn: "2026-12-23T14:00", beend: "2026-12-23T16:00" },
    });

    const angebot = await legeAngebotAn({ terminIds: [terminId], zeitUEbernahme: true });
    // 2 h * 60 €/h = 120 netto
    expect(angebot.netto).toBe(120);

    const detail = await app.inject({
      method: "GET",
      url: `/api/angebote/${angebot.id}`,
      headers: { cookie },
    });
    const positionen = detail.json().positionen;
    expect(positionen.length).toBe(1);
    expect(String(positionen[0].beschreibung)).toContain("Arbeitszeit Badezimmer");
    expect(positionen[0].menge).toBe(2);
    expect(positionen[0].einzelpreis).toBe(60);
  });

  it("Vorschau: GET /api/termine/:id/zeit-positionen liefert Positionen nur für beendete Zeiten", async () => {
    const leer = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}/zeit-positionen`,
      headers: { cookie },
    });
    expect(leer.statusCode).toBe(200);
    expect(leer.json().positionen.length).toBe(0);
    expect(leer.json().dauer_minuten).toBe(0);

    await app.inject({
      method: "POST",
      url: `/api/termine/${terminId}/zeiten`,
      headers: { cookie },
      payload: { begunn: "2026-12-23T14:00", beend: "2026-12-23T15:00" },
    });
    const mitZeit = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}/zeit-positionen`,
      headers: { cookie },
    });
    expect(mitZeit.statusCode).toBe(200);
    expect(mitZeit.json().dauer_minuten).toBe(60);
    expect(mitZeit.json().positionen.length).toBe(1);
  });
});