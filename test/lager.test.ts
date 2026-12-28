/**
 * Lager-Tests: Artikel anlegen/aendern/archivieren, Bewegungen
 * (Eingang/Ausgang/Korrektur), Bestandssperre bei Minusstand,
 * Suche, Niedrigbestand-Liste, Event in der Outbox.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import {
  createTestDb,
  createTestApp,
  seedAdmin,
  loginAdmin,
} from "./helpers";

describe("Lager (Artikel + Bestandsfuehrung)", () => {
  let db: Db;
  let app: FastifyInstance;
  let events: EventBus;
  let cookie: string;

  beforeEach(async () => {
    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    events = testApp.events;
    cookie = await loginAdmin(app);
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  async function legeArtikel(sku: string, bestand = 0): Promise<number> {
    const res = await app.inject({
      method: "POST",
      url: "/api/lager/artikel",
      headers: { cookie },
      payload: { sku, bezeichnung: `Testartikel ${sku}`, verkaufspreis: 10, ustSatz: 19 },
    });
    expect(res.statusCode).toBe(201);
    const { id } = res.json();
    if (bestand > 0) {
      const bew = await app.inject({
        method: "POST",
        url: "/api/lager/bewegung",
        headers: { cookie },
        payload: { artikel_id: id, typ: "EINGANG", menge: bestand },
      });
      expect(bew.statusCode).toBe(201);
    }
    return id;
  }

  it("Artikel anlegen + listing + details", async () => {
    const id = await legeArtikel("SKU-1");
    const liste = await app.inject({ method: "GET", url: "/api/lager/artikel", headers: { cookie } });
    expect(liste.statusCode).toBe(200);
    expect(liste.json().length).toBe(1);
    const detail = await app.inject({ method: "GET", url: `/api/lager/artikel/${id}`, headers: { cookie } });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().sku).toBe("SKU-1");
    expect(detail.json().bestand).toBe(0);
  });

  it("Doppeltes SKU => 409", async () => {
    await legeArtikel("SKU-DOPPELT");
    const res = await app.inject({
      method: "POST",
      url: "/api/lager/artikel",
      headers: { cookie },
      payload: { sku: "SKU-DOPPELT", bezeichnung: "Anderer", verkaufspreis: 5, ustSatz: 19 },
    });
    expect(res.statusCode).toBe(409);
  });

  it("EK-/UVP-Preise anlegen und aendern", async () => {
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/lager/artikel",
      headers: { cookie },
      payload: {
        sku: "SKU-EK",
        bezeichnung: "Mit EK/UVP",
        verkaufspreis: 100,
        ustSatz: 19,
        ekPreis: 40,
        uvpPreis: 120,
      },
    });
    expect(angelegt.statusCode).toBe(201);
    const id = angelegt.json().id as number;
    const detail = await app.inject({
      method: "GET",
      url: `/api/lager/artikel/${id}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().ek_preis).toBe(40);
    expect(detail.json().uvp_preis).toBe(120);
    const put = await app.inject({
      method: "PUT",
      url: `/api/lager/artikel/${id}`,
      headers: { cookie },
      payload: { ekPreis: 45 },
    });
    expect(put.statusCode).toBe(200);
    const neu = await app.inject({
      method: "GET",
      url: `/api/lager/artikel/${id}`,
      headers: { cookie },
    });
    expect(neu.json().ek_preis).toBe(45);
    expect(neu.json().uvp_preis).toBe(120);
    const liste = await app.inject({
      method: "GET",
      url: "/api/lager/artikel",
      headers: { cookie },
    });
    expect(liste.json()[0].ek_preis).toBe(45);
  });

  it("Eingang bucht Bestand, Bewegung wird geschrieben + Event", async () => {
    const id = await legeArtikel("SKU-EINGANG");
    const bew = await app.inject({
      method: "POST",
      url: "/api/lager/bewegung",
      headers: { cookie },
      payload: { artikel_id: id, typ: "EINGANG", menge: 10, grund: "Einkauf" },
    });
    expect(bew.statusCode).toBe(201);
    expect(bew.json().bestand).toBe(10);
    const detail = await app.inject({ method: "GET", url: `/api/lager/artikel/${id}`, headers: { cookie } });
    expect(detail.json().bestand).toBe(10);
    const outbox = await db.one<{ n: number | string }>(
      "SELECT COUNT(*) AS n FROM outbox WHERE event_typ = 'LagerBewegungGebucht'",
    );
    expect(Number(outbox?.n ?? 0)).toBe(1);
  });

  it("Ausgang mindert Bestand; Minusstand => 409", async () => {
    const id = await legeArtikel("SKU-AUSGANG", 3);
    const gut = await app.inject({
      method: "POST",
      url: "/api/lager/bewegung",
      headers: { cookie },
      payload: { artikel_id: id, typ: "AUSGANG", menge: 3 },
    });
    expect(gut.statusCode).toBe(201);
    expect(gut.json().bestand).toBe(0);
    const zuViel = await app.inject({
      method: "POST",
      url: "/api/lager/bewegung",
      headers: { cookie },
      payload: { artikel_id: id, typ: "AUSGANG", menge: 1 },
    });
    expect(zuViel.statusCode).toBe(409);
  });

  it("Korrektur darf negativ sein (Inventur)", async () => {
    const id = await legeArtikel("SKU-KORREKTUR", 5);
    const res = await app.inject({
      method: "POST",
      url: "/api/lager/bewegung",
      headers: { cookie },
      payload: { artikel_id: id, typ: "KORREKTUR", menge: -2, grund: "Inventur" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().bestand).toBe(3);
  });

  it("Bewegung mit Referenz auf Kasse/Rechnung", async () => {
    const id = await legeArtikel("SKU-REF", 5);
    const res = await app.inject({
      method: "POST",
      url: "/api/lager/bewegung",
      headers: { cookie },
      payload: {
        artikel_id: id,
        typ: "AUSGANG",
        menge: 2,
        referenz_typ: "KASSE",
        referenz_id: 42,
        notiz: "Verkauf ueber Kasse",
      },
    });
    expect(res.statusCode).toBe(201);
    const bewegung = await app.inject({
      method: "GET",
      url: `/api/lager/artikel/${id}/bewegungen`,
      headers: { cookie },
    });
    expect(bewegung.json()[0].referenz_typ).toBe("KASSE");
    expect(bewegung.json()[0].referenz_id).toBe(42);
  });

  it("Archivieren (aktiv=0): Bewegung darauf => 409, ohne Suche sichtbar", async () => {
    const id = await legeArtikel("SKU-ARCHIV");
    const arch = await app.inject({
      method: "PUT",
      url: `/api/lager/artikel/${id}`,
      headers: { cookie },
      payload: { aktiv: 0 },
    });
    expect(arch.statusCode).toBe(200);
    const bew = await app.inject({
      method: "POST",
      url: "/api/lager/bewegung",
      headers: { cookie },
      payload: { artikel_id: id, typ: "EINGANG", menge: 1 },
    });
    expect(bew.statusCode).toBe(409);
    const liste = await app.inject({ method: "GET", url: "/api/lager/artikel", headers: { cookie } });
    expect(liste.json().length).toBe(0);
    const mitArchiv = await app.inject({ method: "GET", url: "/api/lager/artikel?nurAktive=0", headers: { cookie } });
    expect(mitArchiv.json().length).toBe(1);
  });

  it("Suche findet per SKU und Bezeichnung", async () => {
    await legeArtikel("SKU-FINDE-MICH");
    const res = await app.inject({
      method: "GET",
      url: "/api/lager/artikel?suche=FINDE",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().length).toBe(1);
  });

  it("Niedrigbestand-Liste meldet Artikel unter Mindestbestand", async () => {
    const id = await legeArtikel("SKU-NIEDRIG", 2);
    await app.inject({
      method: "PUT",
      url: `/api/lager/artikel/${id}`,
      headers: { cookie },
      payload: { mindestbestand: 5 },
    });
    const res = await app.inject({ method: "GET", url: "/api/lager/niedrig", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json().length).toBe(1);
    expect(res.json()[0].sku).toBe("SKU-NIEDRIG");
  });

  it("Kassen-Verkauf bucht den Bestand ab (Event => Warenausgang)", async () => {
    const artikelId = await legeArtikel("SKU-KASSENVERKAUF", 10);
    // Kassen-Vorgang mit Artikel-Position + Barzahlung, dann finalisieren.
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ artikel_id: artikelId, bezeichnung: "SKU-KASSENVERKAUF", menge: 3, einzelpreis: 10, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 35.7 }],
      },
    });
    expect(anlage.statusCode).toBe(201);
    const { id } = anlage.json();
    const sluss = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    expect(sluss.statusCode).toBe(200);
    // Event zustellen => Lager bucht den Warenausgang.
    await events.dispatchPending(db);
    const artikel = await app.inject({
      method: "GET",
      url: `/api/lager/artikel/${artikelId}`,
      headers: { cookie },
    });
    expect(artikel.json().bestand).toBe(7);
    const bewegungen = await app.inject({
      method: "GET",
      url: `/api/lager/artikel/${artikelId}/bewegungen`,
      headers: { cookie },
    });
    const ausgang = bewegungen.json().find((b: { typ: string }) => b.typ === "AUSGANG");
    expect(ausgang).toBeDefined();
    expect(ausgang.referenz_typ).toBe("KASSE");
    expect(ausgang.menge).toBe(3);
  });
});