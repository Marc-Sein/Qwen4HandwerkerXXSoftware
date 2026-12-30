/**
 * Contract-Test: prueft, dass das Backend die im Frontend erwarteten
 * Datenformen (src/contract/api-types.ts) ueber die REST-Schnittstelle really
 * liefert. Faengt Drift zwischen Backend-Antwort und Frontend-Erwartung —
 * wenn eine Seite ein Feld umbenennt oder entfernt, schlaegt dieser Test fehl.
 *
 * Das ist die "gemeinsame Quelle" absicherung: die Typen kommen aus
 * src/contract/api-types.ts (Frontend bezieht sie von dort), und hier wird
 * geprueft, dass das Backend sie auch tatsaechlich einhaelt.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { Kunde, Rechnung, Termin } from "../src/contract/api-types";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";

describe("API-Vertrag: Backend liefert die Frontend-Formen", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    app = (await createTestApp(db)).app;
    cookie = await loginAdmin(app);
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it("Kunde-Liste enthaelt die erwarteten Felder", async () => {
    await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Anton", nachname: "Müller", strasse: "weg 1", plz: "12345", ort: "Berlin", telefon: "0301234" },
    });

    const res = await app.inject({ method: "GET", url: "/api/kunden", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const kunden = res.json() as Kunde[];
    expect(kunden).toHaveLength(1);
    const k = kunden[0]!;
    expect(typeof k.id).toBe("number");
    expect(typeof k.vorname).toBe("string");
    expect(typeof k.nachname).toBe("string");
    expect(k.vorname).toBe("Anton");
    expect(k.nachname).toBe("Müller");
  });

  it("Rechnungs-Liste enthaelt die erwarteten Felder (anlegen -> finalisieren -> lesen)", async () => {
    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Zahler", vorname: "Max" },
    });
    const kundeId = (kunde.json() as { id: number }).id;

    const rechnung = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { kundeId, positionen: [{ beschreibung: "Montage", menge: 2, einzelpreis: 100, ustSatz: 19 }] },
    });
    expect(rechnung.statusCode).toBe(201);
    await app.inject({
      method: "POST",
      url: `/api/rechnungen/${(rechnung.json() as { id: number }).id}/finalisieren`,
      headers: { cookie },
      payload: {},
    });

    const res = await app.inject({ method: "GET", url: "/api/rechnungen", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const rechnungen = res.json() as Rechnung[];
    expect(rechnungen).toHaveLength(1);
    const r = rechnungen[0]!;
    expect(typeof r.id).toBe("number");
    expect(typeof r.kunde_id).toBe("number");
    expect(typeof r.datum).toBe("string");
    expect(typeof r.faellig).toBe("string");
    expect(typeof r.status).toBe("string");
    expect(typeof r.zahlungsstatus).toBe("string");
    expect(typeof r.netto).toBe("number");
    expect(typeof r.ust).toBe("number");
    expect(typeof r.brutto).toBe("number");
    expect(typeof r.kunde_nachname).toBe("string");
    expect(r.kunde_nachname).toBe("Zahler");
  });

  it("Termin-Liste enthaelt die erwarteten Felder", async () => {
    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "TerminKunde" },
    });
    const kundeId = (kunde.json() as { id: number }).id;

    const termin = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kundeId, titel: "Montage", beginn: "2027-01-10T09:00", ende: "2027-01-10T12:00" },
    });
    expect(termin.statusCode).toBe(201);

    const res = await app.inject({ method: "GET", url: "/api/termine", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const termine = res.json() as Termin[];
    expect(termine).toHaveLength(1);
    const t = termine[0]!;
    expect(typeof t.id).toBe("number");
    expect(typeof t.kunde_id).toBe("number");
    expect(typeof t.titel).toBe("string");
    expect(typeof t.beginn).toBe("string");
    expect(typeof t.ende).toBe("string");
    expect(t.titel).toBe("Montage");
  });
});