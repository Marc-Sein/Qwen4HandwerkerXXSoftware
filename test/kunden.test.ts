/** Kunden-Modul-Tests: CRUD, Suche, Outbox-Event, Audit (Phase 1). */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";

describe("Modul Kunden", () => {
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

  it("legt einen Kunden an (201), Event + Audit entstehen", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: {
        vorname: "Anton",
        nachname: "Müller",
        strasse: "Teststraße 1",
        plz: "12345",
        ort: "Berlin",
      },
    });
    expect(res.statusCode).toBe(201);
    const { id } = res.json();
    expect(typeof id).toBe("number");

    // Transactional-Outbox: genau ein Event, im selben Schritt geschrieben
    const outbox = await db.all<{ event_typ: string; payload: string }>(
      "SELECT event_typ, payload FROM outbox",
    );
    expect(outbox.length).toBe(1);
    expect(outbox[0]?.event_typ).toBe("KundeAngelegt");
    const payload = JSON.parse(outbox[0]?.payload ?? "{}");
    expect(payload.kundeId).toBe(id);
    expect(payload.name).toContain("Müller");

    const audit = await db.all<{ aktion: string; objekt: string }>(
      "SELECT aktion, objekt FROM audit_log",
    );
    expect(audit.some((e) => e.aktion === "KUNDEN_ANLEGEN" && e.objekt === `kunde:${id}`)).toBe(true);
  });

  it("lehnt Kunde ohne Nachname ab (400)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Anton" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("Liste und Suche finden den Kunden", async () => {
    await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Anton", nachname: "Müller", ort: "Berlin" },
    });
    await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Bruno", nachname: "Schmidt", ort: "Hamburg" },
    });

    const alle = await app.inject({ method: "GET", url: "/api/kunden", headers: { cookie } });
    expect(alle.statusCode).toBe(200);
    expect(alle.json().length).toBe(2);

    const suche = await app.inject({
      method: "GET",
      url: "/api/kunden?q=M%C3%BCller",
      headers: { cookie },
    });
    expect(suche.statusCode).toBe(200);
    const treffer = suche.json();
    expect(treffer.length).toBe(1);
    expect(treffer[0].nachname).toBe("Müller");
  });

  it("Mehrfeld-Suche: Hausnummer und VIP filtern (UND)", async () => {
    await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Müller", hsnummer: "7A", plz: "12345", vip: 1 },
    });
    await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Schmidt", hsnummer: "12", plz: "12345" },
    });

    const haus = await app.inject({
      method: "GET",
      url: "/api/kunden?hsnummer=7A",
      headers: { cookie },
    });
    expect(haus.statusCode).toBe(200);
    expect(haus.json().length).toBe(1);
    expect(haus.json()[0].nachname).toBe("Müller");

    const vip = await app.inject({
      method: "GET",
      url: "/api/kunden?vip=1",
      headers: { cookie },
    });
    expect(vip.statusCode).toBe(200);
    expect(vip.json().length).toBe(1);
    expect(vip.json()[0].nachname).toBe("Müller");

    // UND-Verknüpfung: hsnummer=7A zusammen mit vip=0 findet nichts.
    const kombi = await app.inject({
      method: "GET",
      url: "/api/kunden?hsnummer=7A&vip=0",
      headers: { cookie },
    });
    expect(kombi.json().length).toBe(0);
  });

  it("Einzel-Abruf: 200 / 404", async () => {
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Einzig" },
    });
    const { id } = angelegt.json();

    const ok = await app.inject({
      method: "GET",
      url: `/api/kunden/${id}`,
      headers: { cookie },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().nachname).toBe("Einzig");

    const fehl = await app.inject({
      method: "GET",
      url: "/api/kunden/999999",
      headers: { cookie },
    });
    expect(fehl.statusCode).toBe(404);
  });

  it("Ändern wirkt und wird auditiert", async () => {
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Änderer", ort: "Berlin" },
    });
    const { id } = angelegt.json();

    const änderung = await app.inject({
      method: "PUT",
      url: `/api/kunden/${id}`,
      headers: { cookie },
      payload: { ort: "Hamburg" },
    });
    expect(änderung.statusCode).toBe(200);

    const aktuell = await app.inject({
      method: "GET",
      url: `/api/kunden/${id}`,
      headers: { cookie },
    });
    expect(aktuell.json().ort).toBe("Hamburg");

    const audit = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    expect(audit.some((e) => e.aktion === "KUNDEN_AENDERN")).toBe(true);
  });

  it("PUT ohne Felder => 400; PUT auf unbekannten Kunden => 404", async () => {
    const leer = await app.inject({
      method: "PUT",
      url: "/api/kunden/1",
      headers: { cookie },
      payload: {},
    });
    expect(leer.statusCode).toBe(404); // Kunde 1 existiert nicht

    await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Vorhanden" },
    });
    const ohneFelder = await app.inject({
      method: "PUT",
      url: "/api/kunden/1",
      headers: { cookie },
      payload: {},
    });
    expect(ohneFelder.statusCode).toBe(400);
  });

  it("Bemerkungsfelder und VIP-Markierung anlegen/ändern", async () => {
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: {
        nachname: "VipKunde",
        vorname: "Traum",
        bemerkung_1: "Stammtisch, zahlt bar",
        vip: 1,
      },
    });
    expect(angelegt.statusCode).toBe(201);
    const id = (angelegt.json() as { id: number }).id;

    const aktuell = (await app.inject({ method: "GET", url: `/api/kunden/${id}`, headers: { cookie } }))
      .json() as Record<string, unknown>;
    expect(aktuell.bemerkung_1).toBe("Stammtisch, zahlt bar");
    expect(aktuell.vip).toBe(1);

    const geaendert = await app.inject({
      method: "PUT",
      url: `/api/kunden/${id}`,
      headers: { cookie },
      payload: { bemerkung_2: "Ruft immer abends an", vip: 0 },
    });
    expect(geaendert.statusCode).toBe(200);

    const nachher = (await app.inject({ method: "GET", url: `/api/kunden/${id}`, headers: { cookie } }))
      .json() as Record<string, unknown>;
    expect(nachher.bemerkung_2).toBe("Ruft immer abends an");
    expect(nachher.vip).toBe(0);
  });

  it("VUID (USt-IdNr.) anlegen/ändern und per Suche finden (B2B)", async () => {
    const angelegt = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "B2B-Firma", vorname: "Muster", vuid: "de123456789" },
    });
    expect(angelegt.statusCode).toBe(201);
    const id = (angelegt.json() as { id: number }).id;

    // VUID wird normalisiert (Großbuchstabe) gespeichert.
    const aktuell = (await app.inject({ method: "GET", url: `/api/kunden/${id}`, headers: { cookie } }))
      .json() as Record<string, unknown>;
    expect(aktuell.vuid).toBe("DE123456789");

    // Suche per vuid-Parameter findet den B2B-Kunden.
    const gefunden = await app.inject({ method: "GET", url: "/api/kunden?vuid=DE123456789", headers: { cookie } });
    expect(gefunden.statusCode).toBe(200);
    expect(gefunden.json().length).toBe(1);
    expect((gefunden.json()[0] as Record<string, unknown>).nachname).toBe("B2B-Firma");

    // Aendern des VUID wirkt.
    const geaendert = await app.inject({
      method: "PUT",
      url: `/api/kunden/${id}`,
      headers: { cookie },
      payload: { vuid: "DE999888777" },
    });
    expect(geaendert.statusCode).toBe(200);
    const nachher = (await app.inject({ method: "GET", url: `/api/kunden/${id}`, headers: { cookie } }))
      .json() as Record<string, unknown>;
    expect(nachher.vuid).toBe("DE999888777");
  });

  it("Buchhalter-Infos: Umsatz, Bezahlt, Offen aggregiert", async () => {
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
      payload: {
        kundeId,
        faellig: "2027-01-15",
        positionen: [{ beschreibung: "Montage", menge: 2, einzelpreis: 100, ustSatz: 19 }],
      },
    });
    expect(rechnung.statusCode).toBe(201);
    await app.inject({
      method: "POST",
      url: `/api/rechnungen/${(rechnung.json() as { id: number }).id}/finalisieren`,
      headers: { cookie },
      payload: {},
    });

    const liste = (await app.inject({ method: "GET", url: "/api/kunden", headers: { cookie } }))
      .json() as Array<Record<string, unknown>>;
    const zeile = liste.find((k) => k.id === kundeId);
    expect(zeile).toBeDefined();
    expect(Number(zeile!.gesamt_umsatz)).toBe(238); // 2*100 netto + 19% USt
    expect(Number(zeile!.gesamt_bezahlt)).toBe(0);
    expect(Number(zeile!.offener_betrag)).toBe(238);
    expect(Number(zeile!.anzahl_rechnungen)).toBe(1);
  });

  it("Vorgaenge-Endpoint liefert Rechnungen des Kunden", async () => {
    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Vorgang", vorname: "Test" },
    });
    const kundeId = (kunde.json() as { id: number }).id;
    await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId,
        positionen: [{ beschreibung: "Leistung", menge: 1, einzelpreis: 50, ustSatz: 19 }],
      },
    });

    const res = await app.inject({ method: "GET", url: `/api/kunden/${kundeId}/vorgaenge`, headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const daten = res.json() as { rechnungen: Array<Record<string, unknown>>; mahnungen: unknown[] };
    expect(daten.rechnungen.length).toBe(1);
    expect(daten.mahnungen.length).toBe(0);

    const unbekannt = await app.inject({ method: "GET", url: "/api/kunden/9999/vorgaenge", headers: { cookie } });
    expect(unbekannt.statusCode).toBe(404);
  });

  // ---- Löschen (Nutzer-Wunsch 30.12.2026) ----

  it("löscht einen Kunden ohne Belege (200) mit Audit-Eintrag", async () => {
    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Wegliedig", vorname: "Test" },
    });
    const kundeId = (kunde.json() as { id: number }).id;

    const res = await app.inject({ method: "DELETE", url: `/api/kunden/${kundeId}`, headers: { cookie } });
    expect(res.statusCode).toBe(200);

    const pruefung = await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM kunde WHERE id = ?", [kundeId]);
    expect(pruefung?.n).toBe(0);

    const audit = await db.all<{ aktion: string; objekt: string }>(
      "SELECT aktion, objekt FROM audit_log",
    );
    expect(audit.some((e) => e.aktion === "KUNDEN_LOESCHEN" && e.objekt === `kunde:${kundeId}`)).toBe(true);
  });

  it("blockiert das Löschen eines Kunden mit Rechnung (409, nennt die Anzahl)", async () => {
    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { nachname: "Blockiert", vorname: "Test" },
    });
    const kundeId = (kunde.json() as { id: number }).id;
    await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        kundeId,
        faellig: "2027-01-15",
        positionen: [{ beschreibung: "Leistung", menge: 1, einzelpreis: 50, ustSatz: 19 }],
      },
    });

    const res = await app.inject({ method: "DELETE", url: `/api/kunden/${kundeId}`, headers: { cookie } });
    expect(res.statusCode).toBe(409);
    const daten = res.json() as { fehler: string; blocker: { rechnungen: number } };
    expect(daten.fehler).toContain("Rechnung");
    expect(daten.blocker.rechnungen).toBe(1);

    const nochDa = await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM kunde WHERE id = ?", [kundeId]);
    expect(nochDa?.n).toBe(1);
  });

  it("Löschen unbekannter Kunden-ID => 404", async () => {
    const res = await app.inject({ method: "DELETE", url: "/api/kunden/9999", headers: { cookie } });
    expect(res.statusCode).toBe(404);
  });
});
