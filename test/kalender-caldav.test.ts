/** Kalender/CalDAV-Tests: Synology-Sync mit Stub-Client (Import, Export, 409,
 *  bidirektional: Push, Pull, Storno, lokale Loeschung — Memo 0.16.0 Phase 4). */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import { stubKalenderClient } from "../src/kernel/caldav/service";

describe("Kalender CalDAV-Sync", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    cookie = await loginAdmin(app);
    delete (globalThis as Record<string, unknown>).__hwproKalenderClient;
  });

  afterEach(async () => {
    delete (globalThis as Record<string, unknown>).__hwproKalenderClient;
    if (app) await app.close();
    if (db) await db.close();
  });

  async function legeKundenAn(): Promise<number> {
    const res = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Erika", nachname: "Mahnfall", strasse: "Weg 1", plz: "14467", ort: "Potsdam" },
    });
    expect(res.statusCode).toBe(201);
    return (res.json() as { id: number }).id;
  }

  async function legeKundeAn(vorname: string, nachname: string): Promise<number> {
    const res = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname, nachname, strasse: "Weg 1", plz: "14467", ort: "Potsdam" },
    });
    expect(res.statusCode).toBe(201);
    return (res.json() as { id: number }).id;
  }

  it("importiert JEDES NAS-Ereignis ohne Kunden-Zuordnung (kein Auto-Raten mehr)", async () => {
    await legeKundenAn();
    const client = stubKalenderClient([
      {
        uid: "nas-1",
        titel: "Montage",
        beschreibung: "Termin bei Erika Mahnfall",
        beginn: "2026-12-23T09:00",
        ende: "2026-12-23T11:00",
        ort: "Potsdam",
      },
      { uid: "nas-2", titel: "Fremd", beschreibung: "", beginn: "2026-12-23T09:00", ende: "2026-12-23T10:00", ort: "" },
    ]);
    (globalThis as Record<string, unknown>).__hwproKalenderClient = client;

    const res = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ importiert: 2, ohneKundeZurueckgewiesen: 2 });

    const term = (await app.inject({
      method: "GET",
      url: "/api/termine?von=2026-12-23T00:00&bis=2026-12-24T00:00",
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    expect(term.length).toBe(2);
    expect(term[0].titel).toBe("Montage");
    expect(term[0].kunde_id).toBeNull();
    expect(term[0].kunde_vorname).toBeNull();
    expect(term[0].farbe).toBe("ROT");
  });

  it("importiert 'wolfgang behindi' ohne Zuordnung — Vorschlag kommt erst manuell", async () => {
    await legeKundeAn("Erika", "Wolf");
    const behindiId = await legeKundeAn("Wolfgang", "Behindi");
    const client = stubKalenderClient([
      {
        uid: "nas-wolfgang",
        titel: "wolfgang behindi",
        beschreibung: "",
        beginn: "2026-12-14T17:15",
        ende: "2026-12-14T18:15",
        ort: "",
      },
    ]);
    (globalThis as Record<string, unknown>).__hwproKalenderClient = client;

    const res = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(res.json()).toMatchObject({ importiert: 1, ohneKundeZurueckgewiesen: 1 });

    const term = (await app.inject({
      method: "GET",
      url: "/api/termine?von=2026-12-14T00:00&bis=2026-12-15T00:00",
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    expect(term.length).toBe(1);
    expect(term[0].kunde_id).toBeNull();

    // Vorschläge: Vollname schlägt alles — Erika Wolf ("wolf" in "wolfgang") taucht NICHT auf.
    const vorschlaege = (await app.inject({
      method: "GET",
      url: `/api/termine/${term[0].id}/kunden-vorschlaege`,
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    expect(vorschlaege.length).toBe(1);
    expect(vorschlaege[0].id).toBe(behindiId);
    expect(vorschlaege[0].grund).toBe("Vollname im Termin-Text");

    // Zuordnung per PUT — danach keine Vorschläge mehr.
    const put = await app.inject({
      method: "PUT",
      url: `/api/termine/${term[0].id}`,
      headers: { cookie },
      payload: { kundeId: behindiId },
    });
    expect(put.statusCode).toBe(200);
    const nachher = (await app.inject({
      method: "GET",
      url: "/api/termine?von=2026-12-14T00:00&bis=2026-12-15T00:00",
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    expect(nachher[0].kunde_id).toBe(behindiId);
    expect(nachher[0].kunde_vorname).toBe("Wolfgang");
    const leer = (await app.inject({
      method: "GET",
      url: `/api/termine/${term[0].id}/kunden-vorschlaege`,
      headers: { cookie },
    })).json() as unknown[];
    expect(leer.length).toBe(0);
  });

  it("Vorschlag: eindeutiger Nachname, kein Teilstring", async () => {
    const wolfId = await legeKundeAn("Erika", "Wolf");
    const client = stubKalenderClient([
      {
        uid: "nas-wolf",
        titel: "Montage bei Wolf",
        beschreibung: "",
        beginn: "2026-12-23T09:00",
        ende: "2026-12-23T10:00",
        ort: "",
      },
    ]);
    (globalThis as Record<string, unknown>).__hwproKalenderClient = client;
    await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    const term = (await app.inject({
      method: "GET",
      url: "/api/termine?von=2026-12-23T00:00&bis=2026-12-24T00:00",
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    const vorschlaege = (await app.inject({
      method: "GET",
      url: `/api/termine/${term[0].id}/kunden-vorschlaege`,
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    expect(vorschlaege.length).toBe(1);
    expect(vorschlaege[0].id).toBe(wolfId);
    expect(vorschlaege[0].grund).toBe("Nachname eindeutig");
  });

  it("Vorschlag: doppelt vorhandener Nachname zeigt beide Kandidaten", async () => {
    await legeKundeAn("Erika", "Wolf");
    await legeKundeAn("Hans", "Wolf");
    const client = stubKalenderClient([
      {
        uid: "nas-wolf-doppelt",
        titel: "Montage bei Wolf",
        beschreibung: "",
        beginn: "2026-12-23T09:00",
        ende: "2026-12-23T10:00",
        ort: "",
      },
    ]);
    (globalThis as Record<string, unknown>).__hwproKalenderClient = client;
    await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    const term = (await app.inject({
      method: "GET",
      url: "/api/termine?von=2026-12-23T00:00&bis=2026-12-24T00:00",
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    const vorschlaege = (await app.inject({
      method: "GET",
      url: `/api/termine/${term[0].id}/kunden-vorschlaege`,
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    expect(vorschlaege.length).toBe(2);
    expect(vorschlaege[0].grund).toBe("Nachname (mehrere Kunden)");
  });

  it("PUT kundeId=null loescht die Zuordnung wieder", async () => {
    const kundeId = await legeKundeAn("Erika", "Wolf");
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kundeId, titel: "X", beginn: "2026-12-23T09:00", ende: "2026-12-23T10:00" },
    });
    const id = (angelegt.json() as { id: number }).id;
    const put = await app.inject({
      method: "PUT",
      url: `/api/termine/${id}`,
      headers: { cookie },
      payload: { kundeId: null },
    });
    expect(put.statusCode).toBe(200);
    const term = (await app.inject({
      method: "GET",
      url: "/api/termine?von=2026-12-23T00:00&bis=2026-12-24T00:00",
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    expect(term[0].kunde_id).toBeNull();
  });

  it("exportiert lokale Termine als VEVENT und ist idempotent", async () => {
    const kundeId = await legeKundenAn();
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kundeId,
        titel: "Kundenbesuch",
        beginn: "2026-12-23T14:00",
        ende: "2026-12-23T16:00",
        ortAdresse: "Potsdam",
      },
    });
    expect(angelegt.statusCode).toBe(201);
    const id = (angelegt.json() as { id: number }).id;

    const client = stubKalenderClient([]);
    (globalThis as Record<string, unknown>).__hwproKalenderClient = client;

    const res = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(res.json()).toMatchObject({ importiert: 0, exportiert: 1 });
    expect(client.geschrieben.length).toBe(1);
    expect(client.geschrieben[0].uid).toBe(`handwerkspro-${id}@handwerkspro`);

    const zweites = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(zweites.json()).toMatchObject({ importiert: 0, exportiert: 0 });
  });

  it("ohne CalDAV-Konfiguration => 409", async () => {
    const res = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(res.statusCode).toBe(409);
  });

  it("pusht eine lokale Aenderung (PUT) beim Sync zum Remote", async () => {
    const kundeId = await legeKundenAn();
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kundeId,
        titel: "Original",
        beginn: "2026-12-23T14:00",
        ende: "2026-12-23T16:00",
        ortAdresse: "Potsdam",
      },
    });
    expect(angelegt.statusCode).toBe(201);
    const id = (angelegt.json() as { id: number }).id;

    const client = stubKalenderClient([]);
    (globalThis as Record<string, unknown>).__hwproKalenderClient = client;

    // Erster Sync: Export => der Termin bekommt caldav_uid + Sync-Zeitstempel.
    const sync1 = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(sync1.statusCode).toBe(200);
    expect(sync1.json()).toMatchObject({ exportiert: 1 });

    // Lokale Aenderung => der Termin wird als dirty markiert (caldav_synced_am = NULL).
    const aenderung = await app.inject({
      method: "PUT",
      url: `/api/termine/${id}`,
      headers: { cookie },
      payload: { titel: "Neue Ortsbesichtigung" },
    });
    expect(aenderung.statusCode).toBe(200);

    // Zweiter Sync: die Remote-Liste ist leer, also findet der Pull nichts —
    // der Push uebertraegt die lokale Aenderung mit gleicher uid.
    const sync2 = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(sync2.statusCode).toBe(200);
    expect(sync2.json()).toMatchObject({ importiert: 0, exportiert: 0, aktualisiert: 0, uebertragen: 1 });

    const uid = `handwerkspro-${id}@handwerkspro`;
    const gepusht = client.geschrieben.filter((ev) => ev.uid === uid);
    expect(gepusht.length).toBe(2); // Export (sync1) + Push (sync2)
    expect(gepusht[1].titel).toBe("Neue Ortsbesichtigung");
  });

  it("zieht eine Remote-Aenderung auf den lokalen Termin (Remote gewinnt)", async () => {
    await legeKundenAn();
    const original = {
      uid: "nas-1",
      titel: "Montage",
      beschreibung: "Termin bei Erika Mahnfall",
      beginn: "2026-12-23T09:00",
      ende: "2026-12-23T11:00",
      ort: "Potsdam",
    };
    const client = stubKalenderClient([original]);
    (globalThis as Record<string, unknown>).__hwproKalenderClient = client;

    // Import des Remote-Events.
    const sync1 = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(sync1.json()).toMatchObject({ importiert: 1 });

    // Auf dem NAS wird der Termin geaendert (Zeit + Titel).
    client.setzeEvents([
      {
        ...original,
        titel: "Montage (verlegt)",
        beschreibung: "Termin bei Erika Mahnfall — jetzt 15:00",
        beginn: "2026-12-23T15:00",
        ende: "2026-12-23T17:00",
      },
    ]);

    const sync2 = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(sync2.statusCode).toBe(200);
    expect(sync2.json()).toMatchObject({ importiert: 0, aktualisiert: 1, uebertragen: 0, storniert: 0 });

    const termine = (await app.inject({
      method: "GET",
      url: "/api/termine?von=2026-12-23T00:00&bis=2026-12-24T00:00",
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    expect(termine.length).toBe(1);
    expect(termine[0].titel).toBe("Montage (verlegt)");
    expect(termine[0].beginn).toBe("2026-12-23T15:00");
    expect(termine[0].ende).toBe("2026-12-23T17:00");
  });

  it("storniert den lokalen Termin (ABGESAGT), wenn das Remote-Event geloescht wurde", async () => {
    await legeKundenAn();
    const client = stubKalenderClient([
      {
        uid: "nas-1",
        titel: "Montage",
        beschreibung: "Termin bei Erika Mahnfall",
        beginn: "2026-12-23T09:00",
        ende: "2026-12-23T11:00",
        ort: "Potsdam",
      },
    ]);
    (globalThis as Record<string, unknown>).__hwproKalenderClient = client;

    // Import des Remote-Events.
    const sync1 = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(sync1.json()).toMatchObject({ importiert: 1 });

    // Auf dem NAS wird das Event geloescht.
    client.setzeEvents([]);

    const sync2 = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(sync2.statusCode).toBe(200);
    expect(sync2.json()).toMatchObject({ aktualisiert: 0, uebertragen: 0, storniert: 1 });

    const termine = (await app.inject({
      method: "GET",
      url: "/api/termine?von=2026-12-23T00:00&bis=2026-12-24T00:00",
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    expect(termine.length).toBe(1);
    expect(termine[0].status).toBe("ABGESAGT");

    // Soft-Storno: die CalDAV-Referenz bleibt erhalten (Zeit-/Rechnungsbezug).
    const zeile = await db.one<{ caldav_uid: string | null; status: string }>(
      "SELECT caldav_uid, status FROM termin WHERE id = ?",
      [Number(termine[0].id)],
    );
    expect(zeile?.caldav_uid).toBe("nas-1");
    expect(zeile?.status).toBe("ABGESAGT");
  });

  it("lokale Loeschung entfernt das Remote-Event (best effort)", async () => {
    const kundeId = await legeKundenAn();
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kundeId,
        titel: "Kundenbesuch",
        beginn: "2026-12-23T14:00",
        ende: "2026-12-23T16:00",
        ortAdresse: "Potsdam",
      },
    });
    const id = (angelegt.json() as { id: number }).id;

    const client = stubKalenderClient([]);
    (globalThis as Record<string, unknown>).__hwproKalenderClient = client;

    // Export, damit der Termin eine caldav_uid hat; laufende Zeit als
    // Child-Datensatz fuer den Kaskaden-Loeschpfad.
    const sync = await app.inject({ method: "POST", url: "/api/kalender/sync", headers: { cookie } });
    expect(sync.json()).toMatchObject({ exportiert: 1 });
    const uid = `handwerkspro-${id}@handwerkspro`;
    await app.inject({
      method: "POST",
      url: `/api/termine/${id}/zeiten`,
      headers: { cookie },
      payload: { aktion: "start" },
    });

    const geloescht = await app.inject({ method: "DELETE", url: `/api/termine/${id}`, headers: { cookie } });
    expect(geloescht.statusCode).toBe(200);

    // Das Remote-Event wurde dem Client zur Loeschung gemeldet.
    expect(client.geloescht).toContain(uid);

    const termin = await app.inject({ method: "GET", url: `/api/termine/${id}`, headers: { cookie } });
    expect(termin.statusCode).toBe(404);

    // Ohne CalDAV-Konfiguration wird die lokale Loeschung trotzdem ausgefuehrt.
    delete (globalThis as Record<string, unknown>).__hwproKalenderClient;
    const zweiter = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kundeId,
        titel: "Zweiter",
        beginn: "2026-12-24T09:00",
        ende: "2026-12-24T10:00",
      },
    });
    const id2 = (zweiter.json() as { id: number }).id;
    const ohneClient = await app.inject({ method: "DELETE", url: `/api/termine/${id2}`, headers: { cookie } });
    expect(ohneClient.statusCode).toBe(200);
    const weg = await app.inject({ method: "GET", url: `/api/termine/${id2}`, headers: { cookie } });
    expect(weg.statusCode).toBe(404);
  });
});