/** Kalender/CalDAV-Tests: Synology-Sync mit Stub-Client (Import, Export, 409). */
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

  it("importiert NAS-Ereignisse mit Kundenzuordnung und ueberspringt Fremdes", async () => {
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
    expect(res.json()).toMatchObject({ importiert: 1, ohneKundeZurueckgewiesen: 1 });

    const term = (await app.inject({
      method: "GET",
      url: "/api/termine?von=2026-12-23T00:00&bis=2026-12-24T00:00",
      headers: { cookie },
    })).json() as Array<Record<string, unknown>>;
    expect(term.length).toBe(1);
    expect(term[0].titel).toBe("Montage");
    expect(term[0].kunde_vorname).toBe("Erika");
    expect(term[0].farbe).toBe("ROT");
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
});