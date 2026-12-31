/**
 * Demo-Modus-Tests (Haertelung 31.12.2026): Das Konto bestimmt die DB.
 * Deckt die Bugs ab, die Marc gemeldet hat:
 *  - altes Konto + aktive Demo => falsche DB (Self-Heal),
 *  - Sitzung aus der anderen DB => faelschliches 401,
 *  - fehlgeschlagener Login aendert die DB,
 *  - Vermischung von Echt- und Demo-Daten.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import * as kernel0001 from "../src/kernel/migrations/0001_kernel";
import * as kernel0002 from "../src/kernel/migrations/0002_kernel_firmendaten_kleinunternehmer";
import * as kernel0004 from "../src/kernel/migrations/0004_benutzer_fachrolle";
import { schaffWechselDb } from "../src/kernel/db/wechsel";
import { schaffeDemoVerwaltung, type DemoVerwaltung } from "../src/kernel/demo/service";
import { buildServer } from "../src/kernel/server";
import { legeBenutzerAn } from "../src/kernel/auth/service";
import {
  createTestDb,
  seedAdmin,
  cookieAusAntwort,
  TEST_PASSWORT,
  TEST_MODULE,
} from "./helpers";

async function login(app: FastifyInstance, name: string, passwort: string): Promise<string | null> {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { name, passwort },
  });
  if (res.statusCode !== 200) return null;
  return cookieAusAntwort(res);
}

describe("Demo-Modus (konto-gesteuert, bulletproof)", () => {
  let db: Db;
  let app: FastifyInstance;
  let demo: DemoVerwaltung;
  let tempWurzel: string;
  const datenWurzelVorher = process.env.DATEN_WURZEL;

  beforeEach(async () => {
    tempWurzel = await mkdtemp(join(tmpdir(), "hwpro-demo-test-"));
    process.env.DATEN_WURZEL = tempWurzel; // Demo-DB-Datei landet ins Temp-Verzeichnis
    db = await createTestDb();
    await seedAdmin(db); // Benutzer "admin"
    await legeBenutzerAn(db, { name: "lauder", passwort: TEST_PASSWORT });
    const migrationen = [
      { name: kernel0001.name, sql: kernel0001.sql },
      { name: kernel0002.name, sql: kernel0002.sql },
      { name: kernel0004.name, sql: kernel0004.sql },
      ...TEST_MODULE.flatMap((m) => m.migrationen.map((mig) => ({ ...mig }))),
    ];
    const wechsel = schaffWechselDb(db);
    demo = schaffeDemoVerwaltung({
      realDb: db,
      wechsle: (ziel) => wechsel.wechsle(ziel),
      holeZiel: () => wechsel.holeZiel(),
      migrationen,
    });
    app = (await buildServer({ db: wechsel, module: [...TEST_MODULE], demo })).app;
  });

  afterEach(async () => {
    if (app) await app.close();
    if (demo) await demo.schliessen();
    if (db) await db.close();
    if (datenWurzelVorher === undefined) delete process.env.DATEN_WURZEL;
    else process.env.DATEN_WURZEL = datenWurzelVorher;
    await rm(tempWurzel, { recursive: true, force: true }).catch(() => {});
  });

  async function demoStatus(cookie: string): Promise<boolean> {
    const res = await app.inject({ method: "GET", url: "/api/demo", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    return Boolean(res.json().aktiv);
  }

  it("Login mit demo/demo geht in die Demo-DB, normaler Account zurueck", async () => {
    const lauder = (await login(app, "lauder", TEST_PASSWORT))!;
    expect(await demoStatus(lauder)).toBe(false);
    const demoCookie = (await login(app, "demo", "demo"))!;
    expect(await demoStatus(demoCookie)).toBe(true);
    const zurueck = (await login(app, "lauder", TEST_PASSWORT))!;
    expect(await demoStatus(zurueck)).toBe(false);
  });

  it("Self-Heal: Demo aktiv + altes Admin-Konto => naechste Anfrage kehrt zur echten DB zurueck", async () => {
    const lauder = (await login(app, "lauder", TEST_PASSWORT))!;
    // Demo manuell aktivieren (Einstellungen-Schalter) — der Bug von Marc:
    // er war als Lauder angemeldet, aber die App blieb auf der Demo-DB.
    const an = await app.inject({
      method: "POST",
      url: "/api/demo",
      payload: { aktiv: true },
      headers: { cookie: lauder },
    });
    expect(an.statusCode).toBe(200);
    expect(Boolean(an.json().aktiv)).toBe(true);
    // Jede authentifizierte Anfrage heilt jetzt: Lauder => echte DB.
    expect(await demoStatus(lauder)).toBe(false);
    // Und die Sitzung funktioniert weiterhin (kein 401):
    const kunden = await app.inject({ method: "GET", url: "/api/kunden", headers: { cookie: lauder } });
    expect(kunden.statusCode).toBe(200);
  });

  it("Sitzung aus der anderen DB wird gefunden (kein faelschliches 401)", async () => {
    const demoCookie = (await login(app, "demo", "demo"))!; // Ziel = Demo-DB
    await login(app, "lauder", TEST_PASSWORT); // wechselt zur echten DB
    // Demo-Geraet schickt seine (in der echten DB unbekannte) Sitzung:
    const res = await app.inject({ method: "GET", url: "/api/kunden", headers: { cookie: demoCookie } });
    expect(res.statusCode).toBe(200);
    // Self-Heal: Demo-Konto => zurueck in die Demo-DB.
    expect(await demoStatus(demoCookie)).toBe(true);
  });

  it("Fehlgeschlagener Login aendert die DB nicht", async () => {
    const lauder = (await login(app, "lauder", TEST_PASSWORT))!;
    const falsch = await login(app, "demo", "falsches-passwort");
    expect(falsch).toBeNull(); // 401
    // Ziel bleibt echte DB (Rueckweg im Login-Handler) + Self-Heal faengt ab:
    expect(await demoStatus(lauder)).toBe(false);
  });

  it("Keine Vermischung: Echt-DB und Demo-DB tragen getrennte Daten", async () => {
    // Echter Kunde auf der echten DB.
    const lauder = (await login(app, "lauder", TEST_PASSWORT))!;
    const echt = await app.inject({
      method: "POST",
      url: "/api/kunden",
      payload: { nachname: "ECHT-KUNDE" },
      headers: { cookie: lauder },
    });
    expect(echt.statusCode).toBe(201);

    // Demo-Kunde auf der Demo-DB.
    const demoCookie = (await login(app, "demo", "demo"))!;
    const demoKunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      payload: { nachname: "DEMO-KUNDE" },
      headers: { cookie: demoCookie },
    });
    expect(demoKunde.statusCode).toBe(201);

    // Echte DB (direkt) kennt nur den echten Kunden.
    const echteKunden = await db.all<{ nachname: string }>("SELECT nachname FROM kunde");
    const echteNamen = echteKunden.map((k) => k.nachname);
    expect(echteNamen).toContain("ECHT-KUNDE");
    expect(echteNamen).not.toContain("DEMO-KUNDE");
    expect(echteNamen).not.toContain("Mustermann"); // Demo-Beispiel nicht in echt

    // Demo-Ansicht (per API = Demo-DB) kennt nur Demo-Daten.
    const demoAnsicht = await app.inject({ method: "GET", url: "/api/kunden", headers: { cookie: demoCookie } });
    expect(demoAnsicht.statusCode).toBe(200);
    const demoText = JSON.stringify(demoAnsicht.json());
    expect(demoText).toContain("DEMO-KUNDE");
    expect(demoText).toContain("Mustermann");
    expect(demoText).not.toContain("ECHT-KUNDE");
  });

  it("Zuruecksetzen stellt frische Demo-Daten wieder her", async () => {
    const demoCookie = (await login(app, "demo", "demo"))!;
    await app.inject({
      method: "POST",
      url: "/api/kunden",
      payload: { nachname: "WEG-LOS" },
      headers: { cookie: demoCookie },
    });
    const reset = await app.inject({ method: "POST", url: "/api/demo/zuruecksetzen", headers: { cookie: demoCookie } });
    expect(reset.statusCode).toBe(200);
    expect(Boolean(reset.json().aktiv)).toBe(true);
    // Nach Reset ist die Demo-DB frisch (Sitzung weg) — Re-Login ist der echte
    // Ablauf (demo/demo ist leicht merkbar).
    const neu = (await login(app, "demo", "demo"))!;
    const nachher = await app.inject({ method: "GET", url: "/api/kunden", headers: { cookie: neu } });
    expect(nachher.statusCode).toBe(200);
    const text = JSON.stringify(nachher.json());
    expect(text).not.toContain("WEG-LOS");
    expect(text).toContain("Mustermann"); // frische Beispieldaten
  });
});