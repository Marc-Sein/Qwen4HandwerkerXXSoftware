/** Mahnwesen-Tests (Phase 6): 1-Monats-Regel, Vorschlag, Bestaetigung,
 *  Druckauftrag, Zahlung beendet Mahnung, NUR_LESEN-Lesezugriff. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import { legeBenutzerAn } from "../src/kernel/auth/service";
import { pruefeMahnfaellig } from "../src/modules/mahnwesen/index";

function datumVorTagen(tage: number): string {
  const zeit = Date.now() - tage * 86_400_000;
  return new Date(zeit).toISOString().slice(0, 10);
}

describe("Modul Mahnwesen", () => {
  let db: Db;
  let app: FastifyInstance;
  let events: EventBus;
  let cookie: string;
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

  it("1-Monats-Regel: Scan meldet erst nach 30 Tagen Ueberfaelligkeit", async () => {
    await db.run("UPDATE rechnung SET faellig = ? WHERE id = ?", [datumVorTagen(29), rechnungId]);
    expect(await pruefeMahnfaellig(db, events)).toBe(0);

    await db.run("UPDATE rechnung SET faellig = ? WHERE id = ?", [datumVorTagen(31), rechnungId]);
    expect(await pruefeMahnfaellig(db, events)).toBe(1);
    // Zweiter Scan: keine Doppelmeldung.
    expect(await pruefeMahnfaellig(db, events)).toBe(0);

    // Event-Zustellung => automatischer Mahnvorschlag (VORGESCHLAGEN).
    await events.dispatchPending(db);
    const liste = await app.inject({ method: "GET", url: "/api/mahnwesen", headers: { cookie } });
    expect(liste.statusCode).toBe(200);
    expect(liste.json().mahnfrist_tage).toBe(30);
    const mahnungen = liste.json().mahnungen as Array<Record<string, unknown>>;
    expect(mahnungen.length).toBe(1);
    expect(mahnungen[0].status).toBe("VORGESCHLAGEN");
    expect(mahnungen[0].stufe).toBe(1);
    expect(mahnungen[0].nummer).toBe("HN-2026-00001");
    // Textvorlage gerendert: Platzhalter ersetzt, Betrag/formatiert.
    const text = String(mahnungen[0].text);
    expect(text).toContain("HN-2026-00001");
    expect(text).toContain("142,80 €");
    expect(text).not.toContain("{nummer}");
    expect(text).not.toContain("{betrag}");
  });

  it("Vorschlag manuell anlegen, bestaetigen (Stufe steigt), Druckauftrag", async () => {
    await db.run("UPDATE rechnung SET faellig = ? WHERE id = ?", [datumVorTagen(35), rechnungId]);

    const vorschlag = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/vorschlaege/${rechnungId}`,
      headers: { cookie },
    });
    expect(vorschlag.statusCode).toBe(201);
    const mahnungId = vorschlag.json().mahnungId as number;

    // Zweiter Vorschlag auf derselben Stufe: 409.
    const doppelt = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/vorschlaege/${rechnungId}`,
      headers: { cookie },
    });
    expect(doppelt.statusCode).toBe(409);

    // Druckauftrag vor Bestaetigung: 409.
    const zuFrueh = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/${mahnungId}/druckauftrag`,
      headers: { cookie },
    });
    expect(zuFrueh.statusCode).toBe(409);

    const bestaetigt = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/${mahnungId}/bestaetigen`,
      headers: { cookie },
    });
    expect(bestaetigt.statusCode).toBe(200);
    expect(bestaetigt.json().status).toBe("BESTAETIGT");

    const rechnung = await db.one<{ mahnstufe: number }>(
      "SELECT mahnstufe FROM rechnung WHERE id = ?",
      [rechnungId],
    );
    expect(rechnung?.mahnstufe).toBe(1);

    // Bestaetigen nochmal: 409.
    const nochmal = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/${mahnungId}/bestaetigen`,
      headers: { cookie },
    });
    expect(nochmal.statusCode).toBe(409);

    const auftrag = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/${mahnungId}/druckauftrag`,
      headers: { cookie },
    });
    expect(auftrag.statusCode).toBe(201);
    expect(auftrag.json().status).toBe("WARTET");

    const warteschlange = await app.inject({
      method: "GET",
      url: "/api/mahnwesen/druckauftraege",
      headers: { cookie },
    });
    expect(warteschlange.statusCode).toBe(200);
    expect((warteschlange.json().auftraege as unknown[]).length).toBe(1);

    // Audit-Eintraege vorhanden.
    const audit = await app.inject({ method: "GET", url: "/api/audit", headers: { cookie } });
    const mahnAktionen = (audit.json() as Array<{ aktion: string }>).map((e) => e.aktion);
    expect(mahnAktionen).toContain("MAHNUNG_VORGESCHLAGEN");
    expect(mahnAktionen).toContain("MAHNUNG_BESTAETIGT");
    expect(mahnAktionen).toContain("MAHNUNG_DRUCKAUFTRAG");
  });

  it("bestaetigte Zahlung beendet die Mahnung (ERLEDIGT)", async () => {
    await db.run("UPDATE rechnung SET faellig = ? WHERE id = ?", [datumVorTagen(40), rechnungId]);
    const vorschlag = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/vorschlaege/${rechnungId}`,
      headers: { cookie },
    });
    expect(vorschlag.statusCode).toBe(201);
    await app.inject({
      method: "POST",
      url: `/api/mahnwesen/${vorschlag.json().mahnungId}/bestaetigen`,
      headers: { cookie },
    });

    // Vollzahlung ueber den CSV-Import (Rechnungsnummer im Zweck => AUTO).
    const csvAntwort = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: { csvText: "Datum;Betrag;Verwendungszweck\n22.12.2026;142,80;Rechnung HN-2026-00001" },
    });
    expect(csvAntwort.statusCode).toBe(200);
    await events.dispatchPending(db);

    const liste = await app.inject({ method: "GET", url: "/api/mahnwesen", headers: { cookie } });
    const mahnungen = liste.json().mahnungen as Array<Record<string, unknown>>;
    expect(mahnungen.length).toBe(1);
    expect(mahnungen[0].status).toBe("ERLEDIGT");
    expect(mahnungen[0].erledigt_am).toBeTruthy();
  });

  it("Vorschlagsliste zeigt Kandidaten mit gerendertem Text; NUR_LESEN darf lesen", async () => {
    await db.run("UPDATE rechnung SET faellig = ? WHERE id = ?", [datumVorTagen(45), rechnungId]);

    const vorschlaege = await app.inject({
      method: "GET",
      url: "/api/mahnwesen/vorschlaege",
      headers: { cookie },
    });
    expect(vorschlaege.statusCode).toBe(200);
    const kandidaten = vorschlaege.json().kandidaten as Array<Record<string, unknown>>;
    expect(kandidaten.length).toBe(1);
    expect(kandidaten[0].rechnungId).toBe(rechnungId);
    expect(kandidaten[0].stufe).toBe(1);
    expect(kandidaten[0].tageUeberfaellig).toBeGreaterThanOrEqual(45);
    expect(String(kandidaten[0].textVorschlag)).toContain("HN-2026-00001");

    await legeBenutzerAn(db, { name: "lesend", passwort: "Lesen12345!", rolle: "NUR_LESEN" });
    const login = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "lesend", passwort: "Lesen12345!" },
    });
    const raw = login.headers["set-cookie"];
    const lesendCookie = (Array.isArray(raw) ? String(raw[0]) : String(raw)).split(";")[0];

    const lesen = await app.inject({
      method: "GET",
      url: "/api/mahnwesen/vorschlaege",
      headers: { cookie: lesendCookie },
    });
    expect(lesen.statusCode).toBe(200);
  });
});