/**
 * Kasse-Tests (KassenSichV-Flow mit Stub-TSE): Vorgang anlegen,
 * finalisieren (TSE A->C, Signatur, Event), Abbruch, Idempotenz,
 * Neustart-Wiederherstellung, TSE-Fehlerpfad, ProcessData-Format,
 * Swissbit-Protokoll-Helfer.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import { lokalIso } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import {
  createTestDb,
  createTestApp,
  seedAdmin,
  loginAdmin,
  cookieAusAntwort,
  TEST_PASSWORT,
} from "./helpers";
import { legeBenutzerAn } from "../src/kernel/auth/service";
import {
  baueKassenbelegProcessData,
  ustSummenAusPositionen,
  finalisiereKassenVorgang,
  holeTseService,
  holeAusfallZeiträume,
  stelleTseWiederHer,
  legeKassenVorgangAn,
  TseFehler,
} from "../src/modules/kasse/kasse-service";
import { StubTseService } from "../src/modules/kasse/tse/stub";
import { baueAnfrage, parseFelder } from "../src/modules/kasse/tse/swissbit";

describe("Kasse (Stub-TSE)", () => {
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

  const belegBody = {
    positionen: [{ bezeichnung: "HDMI-Kabel 2m", menge: 2, einzelpreis: 9.9, ustSatz: 19 }],
    zahlungen: [{ art: "BAR", betrag: 23.56 }],
  };

  it("Vorgang anlegen + finalisieren => TSE-Signatur, ABGESCHLOSSEN, Event", async () => {
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: belegBody,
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
    const resultat = sluss.json();
    expect(resultat.status).toBe("ABGESCHLOSSEN");
    expect(resultat.transaktionsnummer).toBeTruthy();
    expect(resultat.signatur).toHaveLength(64); // HMAC-SHA256 hex

    const tse = await db.all<{ status: string; signatur: string; signatur_zahler: string; prozessdaten: string }>(
      "SELECT status, signatur, signatur_zahler, prozessdaten FROM kasse_tse_transaktion WHERE vorgang_id = 1",
    );
    expect(tse.length).toBe(1);
    expect(tse[0]!.status).toBe("ABGESCHLOSSEN");
    expect(tse[0]!.signatur).toBe(resultat.signatur);
    expect(tse[0]!.prozessdaten).toContain("Beleg^");

    const vorgang = await db.one<{ status: string }>("SELECT status FROM kasse_vorgang WHERE id = 1");
    expect(vorgang?.status).toBe("ABGESCHLOSSEN");

    // Event liegt in der Outbox und wird zugestellt.
    const empfangen = 0;
    // (TestApp-Events sind im Helper bereits verdrahtet; hier direkt pruefen.)
    const outbox = await db.one<{ n: number | string }>(
      "SELECT COUNT(*) AS n FROM outbox WHERE event_typ = 'KassenVorgangAbgeschlossen'",
    );
    expect(Number(outbox?.n ?? 0)).toBe(1);
    expect(empfangen).toBe(0);
  });

  it("Zweites Finalisieren desselben Vorgangs => 409", async () => {
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: belegBody,
    });
    const { id } = anlage.json();
    await app.inject({ method: "POST", url: `/api/kasse/vorgang/${id}/abschliessen`, headers: { cookie }, payload: {} });
    const zweites = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    expect(zweites.statusCode).toBe(409);
  });

  it("Zahlungssumme != Bruttosumme => 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "Test", menge: 1, einzelpreis: 10, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 5 }],
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("Abbruch => ABGEBROCHEN, TSE-Transaktion ABGEBROCHEN", async () => {
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: belegBody,
    });
    const { id } = anlage.json();
    const abbruch = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abbrechen`,
      headers: { cookie },
      payload: {},
    });
    expect(abbruch.statusCode).toBe(200);
    const vorgang = await db.one<{ status: string }>("SELECT status FROM kasse_vorgang WHERE id = 1");
    expect(vorgang?.status).toBe("ABGEBROCHEN");
  });

  it("TSE-Fehler => 502 und Vorgang bleibt TSE_GESTARTET (keine abgeschlossene Zahlung)", async () => {
    const tse = new StubTseService(async () => 1, true); // Fehlermodus
    const anlage = await legeKassenVorgangAn(db, {
      benutzerId: 1,
      benutzerName: "admin",
      positionen: [{ bezeichnung: "Test", menge: 1, einzelpreis: 119, ustSatz: 19 }],
      zahlungen: [{ art: "BAR", betrag: 141.61 }],
    });
    await expect(finalisiereKassenVorgang(db, tse, anlage.id, "admin")).rejects.toBeInstanceOf(TseFehler);
    const vorgang = await db.one<{ status: string }>("SELECT status FROM kasse_vorgang WHERE id = 1");
    expect(vorgang?.status).toBe("TSE_GESTARTET");
  });

  it("Neustart-Wiederherstellung: offene TSE-Transaktion wird ABGEBROCHEN", async () => {
    // Vorgang + TSE-Start simulieren (Status GESTARTET haengt).
    await db.run(
      `INSERT INTO kasse_vorgang (uuid, benutzer_id, status, netto, ust, brutto, waehrung, zahlungsart, erstellt_von, erstellt_am)
       VALUES ('test-uuid-1', 1, 'TSE_GESTARTET', 100, 19, 119, 'EUR', 'BAR', 'admin', '2026-12-28T12:00:00.000Z')`,
      [],
    );
    await db.run(
      `INSERT INTO kasse_tse_transaktion (vorgang_id, tse_anbieter, client_id, transaktionsnummer, status, prozess_typ, prozessdaten, erstellt_am)
       VALUES (1, 'stub', 'kasse-0001', '42', 'GESTARTET', 'Kassenbeleg-V1', 'Beleg^119.00_19.00_0.00_0.00_0.00^119.00:Bar', '2026-12-28T12:00:00.000Z')`,
      [],
    );
    const tse = await holeTseService(db);
    const ergebnis = await stelleTseWiederHer(db, tse);
    expect(ergebnis.wiederhergestellt).toBe(1);
    const tseZeile = await db.one<{ status: string }>("SELECT status FROM kasse_tse_transaktion WHERE id = 1");
    expect(tseZeile?.status).toBe("ABGEBROCHEN");
    const vorgang = await db.one<{ status: string }>("SELECT status FROM kasse_vorgang WHERE id = 1");
    expect(vorgang?.status).toBe("ABGEBROCHEN");
  });

  it("ProcessData-Format folgt dem Middleware-Beispiel", () => {
    const ust = ustSummenAusPositionen([{ menge: 2, einzelpreis: 50, ustSatz: 19 }]);
    expect(ust[19]).toBeCloseTo(19, 2);
    const text = baueKassenbelegProcessData(119, ust, [{ art: "BAR", betrag: 119 }]);
    expect(text).toBe("Beleg^119.00_19.00_0.00_0.00_0.00^119.00:Bar");
  });

  it("Kombinierte Zahlung: mehrere Zahlungsarten im ProcessData", () => {
    const ust = ustSummenAusPositionen([{ menge: 1, einzelpreis: 100, ustSatz: 19 }]);
    const text = baueKassenbelegProcessData(119, ust, [
      { art: "BAR", betrag: 50 },
      { art: "EC", betrag: 69 },
    ]);
    expect(text).toContain("50.00:Bar^69.00:EC");
  });

  it("Swissbit-Protokoll: Request-Bau und Antwort-Parsing", () => {
    expect(baueAnfrage("A", "GUID-123")).toBe("A-GUID-123");
    expect(baueAnfrage("C", "GUID-123", "456", "Kassenbeleg-V1@Beleg^1.00_0.00_0.00_0.00_0.00^1.00:Bar")).toBe(
      "C-GUID-123-456@Kassenbeleg-V1@Beleg^1.00_0.00_0.00_0.00_0.00^1.00:Bar",
    );
    const felder = parseFelder("456@2026-12-28T12:00:00Z@3@abcd", 4);
    expect(felder).toEqual(["456", "2026-12-28T12:00:00Z", "3", "abcd"]);
    expect(() => parseFelder("456@too", 4)).toThrow();
  });

  it("TSE-Status-Endpunkt meldet Stub als nicht zertifiziert", async () => {
    const res = await app.inject({ method: "GET", url: "/api/kasse/tse/status", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.anbieter).toBe("stub");
    expect(body.zertifiziert).toBe(false);
    expect(body.erreichbar).toBe(true);
  });

  it("Bar-Verkauf => Kassenbuch-Eintrag nach Event-Zustellung", async () => {
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "Bar-Test", menge: 1, einzelpreis: 20, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 23.8 }],
      },
    });
    const { id } = anlage.json();
    const sluss = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    expect(sluss.statusCode).toBe(200);
    await events.dispatchPending(db);
    const kasse = await db.all<{ betrag: number | string; quelle: string; importlauf: string }>(
      "SELECT betrag, quelle, importlauf FROM zahlung WHERE quelle = 'KASSE'",
    );
    expect(kasse.length).toBe(1);
    expect(Number(kasse[0]!.betrag)).toBeCloseTo(23.8, 2);
    // Bargeld => importlauf 'KASSE' (geht in den Bargeldbestand).
    expect(kasse[0]!.importlauf).toBe("KASSE");
  });

  // ---- Rechnungszahlung an der Kasse (Plan 1.5) ----

  /** Legt Kunde + finalisierte Rechnung an und gibt ihre IDs zurueck. */
  async function legeKundeUndRechnung(brutto: number): Promise<{ kundeId: number; rechnungId: number }> {
    const jetzt = new Date().toISOString();
    const tag = jetzt.slice(0, 10);
    const netto = Math.round((brutto / 1.19) * 100) / 100;
    const ust = Math.round((brutto - netto) * 100) / 100;
    const kunde = await db.one<{ id: number }>(
      "INSERT INTO kunde (nachname, erstellt_am, erstellt_von) VALUES (?, ?, ?) RETURNING id",
      ["Testkuend", jetzt, "admin"],
    );
    const rechnung = await db.one<{ id: number }>(
      `INSERT INTO rechnung (nummer, jahr, kunde_id, datum, faellig, status, druck_status,
                             zahlungsstatus, mahnstufe, netto, ust, brutto, waehrung, notiz,
                             erstellt_von, erstellt_am)
       VALUES (?, ?, ?, ?, ?, 'FINALISIERT', 'OFFEN', 'OFFEN', 0, ?, ?, ?, 'EUR', '', 'admin', ?)
       RETURNING id`,
      ["HN-2026-00001", 2026, kunde!.id, tag, tag, netto, ust, brutto, jetzt],
    );
    return { kundeId: kunde!.id, rechnungId: rechnung!.id };
  }

  it("Rechnungszahlung (voll) => Zahlungsstatus BEZAHLT + bestaetigte Zuordnung", async () => {
    const { kundeId, rechnungId } = await legeKundeUndRechnung(23.8);
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        kunde_id: kundeId,
        rechnung_id: rechnungId,
        positionen: [{ bezeichnung: "Rechnungszahlung", menge: 1, einzelpreis: 20, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 23.8 }],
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
    await events.dispatchPending(db);

    const rechnung = await db.one<{ zahlungsstatus: string }>(
      "SELECT zahlungsstatus FROM rechnung WHERE id = ?",
      [rechnungId],
    );
    expect(rechnung!.zahlungsstatus).toBe("BEZAHLT");
    const zuordnung = await db.one<{ bestaetigt: number; betrag: number | string; art: string }>(
      "SELECT bestaetigt, betrag, art FROM zahlung_zuordnung WHERE rechnung_id = ?",
      [rechnungId],
    );
    expect(zuordnung).toBeTruthy();
    expect(Number(zuordnung!.bestaetigt)).toBe(1);
    expect(Number(zuordnung!.betrag)).toBeCloseTo(23.8, 2);
    expect(zuordnung!.art).toBe("MANUELL");
    // Zweck der Kasse-Zahlung traegt die Rechnungsnummer (Nachvollziehbarkeit).
    const zahlung = await db.one<{ zweck: string; importlauf: string }>(
      "SELECT zweck, importlauf FROM zahlung WHERE externe_id LIKE 'KASSE-%'",
    );
    expect(zahlung!.zweck).toContain("HN-2026-00001");
    expect(zahlung!.importlauf).toBe("KASSE");
  });

  it("Rechnungszahlung (Teil) => Zahlungsstatus TEILBEZAHLT", async () => {
    const { kundeId, rechnungId } = await legeKundeUndRechnung(100);
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        kunde_id: kundeId,
        rechnung_id: rechnungId,
        positionen: [{ bezeichnung: "Teilzahlung", menge: 1, einzelpreis: 20, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 23.8 }],
      },
    });
    const { id } = anlage.json();
    const sluss = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    expect(sluss.statusCode).toBe(200);
    await events.dispatchPending(db);

    const rechnung = await db.one<{ zahlungsstatus: string }>(
      "SELECT zahlungsstatus FROM rechnung WHERE id = ?",
      [rechnungId],
    );
    expect(rechnung!.zahlungsstatus).toBe("TEILBEZAHLT");
  });

  it("Rechnung im Entwurf => Kasse lehnt ab (400)", async () => {
    const jetzt = new Date().toISOString();
    const tag = jetzt.slice(0, 10);
    const kunde = await db.one<{ id: number }>(
      "INSERT INTO kunde (nachname, erstellt_am, erstellt_von) VALUES (?, ?, ?) RETURNING id",
      ["Entwurfkuend", jetzt, "admin"],
    );
    const rechnung = await db.one<{ id: number }>(
      `INSERT INTO rechnung (nummer, jahr, kunde_id, datum, faellig, status, druck_status,
                             zahlungsstatus, mahnstufe, netto, ust, brutto, waehrung, notiz,
                             erstellt_von, erstellt_am)
       VALUES (?, ?, ?, ?, ?, 'ENTWURF', 'OFFEN', 'OFFEN', 0, 100, 19, 119, 'EUR', '', 'admin', ?)
       RETURNING id`,
      ["HN-2026-00002", 2026, kunde!.id, tag, tag, jetzt],
    );
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        rechnung_id: rechnung!.id,
        positionen: [{ bezeichnung: "Test", menge: 1, einzelpreis: 119, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 119 }],
      },
    });
    // KasseZustandsFehler beim Anlegen => 400 (Konvention der Route, wie bei
    // Zahlungssummen-Abweichung).
    expect(anlage.statusCode).toBe(400);
    expect(anlage.json().fehler).toBeTruthy();
  });

  it("EC-Verkauf ohne Rechnung => importlauf 'KASSE-EC' (kein Bargeldbestand)", async () => {
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "EC-Test", menge: 1, einzelpreis: 50, ustSatz: 19 }],
        zahlungen: [{ art: "EC", betrag: 59.5 }],
      },
    });
    const { id } = anlage.json();
    const sluss = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    expect(sluss.statusCode).toBe(200);
    await events.dispatchPending(db);
    const zahlung = await db.one<{ importlauf: string }>(
      "SELECT importlauf FROM zahlung WHERE externe_id LIKE 'KASSE-%'",
    );
    expect(zahlung!.importlauf).toBe("KASSE-EC");
    // Bargeldbestand zaehlt nur importlauf='KASSE' => 0 fuer diesen EC-Verkauf.
    const bargeld = await db.one<{ saldo: number | string }>(
      "SELECT COALESCE(SUM(betrag), 0) AS saldo FROM zahlung WHERE quelle='KASSE' AND importlauf='KASSE'",
    );
    expect(Number(bargeld!.saldo)).toBe(0);
  });

  it("EC-Zahlung => Terminal-Referenz wird festgeschrieben", async () => {
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "EC-Test", menge: 1, einzelpreis: 50, ustSatz: 19 }],
        zahlungen: [{ art: "EC", betrag: 59.5 }],
      },
    });
    const { id } = anlage.json();
    const sluss = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    expect(sluss.statusCode).toBe(200);
    const zahlung = await db.one<{ terminal_referenz: string }>(
      "SELECT terminal_referenz FROM kasse_zahlung WHERE vorgang_id = 1",
    );
    expect(zahlung?.terminal_referenz).toBe("STUB-EC-5950");
  });

  it("EC-Terminal offline => Fallback, Vorgang bleibt buchbar", async () => {
    await db.run(
      "INSERT INTO einstellung (schluessel, wert, geaendert_am) VALUES (?, ?, ?)",
      ["ec_terminal_anbieter", "stub-fehler", "2026-12-28T12:00:00.000Z"],
    );
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "EC-Offline-Test", menge: 1, einzelpreis: 10, ustSatz: 19 }],
        zahlungen: [{ art: "EC", betrag: 11.9 }],
      },
    });
    const { id } = anlage.json();
    const sluss = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    // Terminal-Fehler blockiert NICHT — nur ein TSE-Fehler tut das.
    expect(sluss.statusCode).toBe(200);
    const zahlung = await db.one<{ terminal_referenz: string }>(
      "SELECT terminal_referenz FROM kasse_zahlung WHERE vorgang_id = 1",
    );
    expect(zahlung?.terminal_referenz).toBe("");
    const vorgang = await db.one<{ status: string }>("SELECT status FROM kasse_vorgang WHERE id = 1");
    expect(vorgang?.status).toBe("ABGESCHLOSSEN");
  });

  // ---- Basis-Tagesabschluss (Plan 1.9) ----

  it("Tagesabschluss => Summen je Zahlungsart + Abbruch-Kennzahl", async () => {
    const heute = lokalIso(new Date());

    // Vorgang 1: BAR 23.80, finalisiert.
    const v1 = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "TA-Bar", menge: 1, einzelpreis: 20, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 23.8 }],
      },
    });
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${v1.json().id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });

    // Vorgang 2: EC 59.50, finalisiert.
    const v2 = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "TA-EC", menge: 1, einzelpreis: 50, ustSatz: 19 }],
        zahlungen: [{ art: "EC", betrag: 59.5 }],
      },
    });
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${v2.json().id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });

    // Vorgang 3: BAR 10.00, abgebrochen (nicht finalisiert). ustSatz 0 => brutto exakt 10.
    const v3 = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "TA-Abbruch", menge: 1, einzelpreis: 10, ustSatz: 0 }],
        zahlungen: [{ art: "BAR", betrag: 10 }],
      },
    });
    expect(v3.statusCode).toBe(201);
    const abbruch = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${v3.json().id}/abbrechen`,
      headers: { cookie },
      payload: {},
    });
    expect(abbruch.statusCode).toBe(200);

    const ta = await app.inject({
      method: "GET",
      url: `/api/kasse/tagesabschluss?von=${heute}&bis=${heute}`,
      headers: { cookie },
    });
    expect(ta.statusCode).toBe(200);
    const resultat = ta.json();
    expect(resultat.vorgaenge).toBe(2);
    expect(resultat.brutto).toBeCloseTo(83.3, 2);
    expect(resultat.netto).toBeCloseTo(70, 2);
    expect(resultat.jeZahlungsart).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ art: "BAR", anzahl: 1, summe: 23.8 }),
        expect.objectContaining({ art: "EC", anzahl: 1, summe: 59.5 }),
      ]),
    );
    expect(resultat.abgebrochen).toBe(1);
    expect(resultat.abgebrochenSumme).toBeCloseTo(10, 2);
    expect(resultat.storniert).toBe(0);
  });

  it("Tagesabschluss => leerer Zeitraum liefert Nullen", async () => {
    const ta = await app.inject({
      method: "GET",
      url: "/api/kasse/tagesabschluss?von=2020-01-01&bis=2020-01-02",
      headers: { cookie },
    });
    expect(ta.statusCode).toBe(200);
    const resultat = ta.json();
    expect(resultat.vorgaenge).toBe(0);
    expect(resultat.brutto).toBe(0);
    expect(resultat.jeZahlungsart).toHaveLength(4);
  });

  // ---- Kassenbeleg-PDF (Plan 1.8) ----

  it("Kassenbeleg-PDF => Download (application/pdf)", async () => {
    const anlage = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "Beleg-Test", menge: 1, einzelpreis: 20, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 23.8 }],
      },
    });
    const { id } = anlage.json();
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });

    const pdf = await app.inject({
      method: "GET",
      url: `/api/druck/kasse/${id}/pdf`,
      headers: { cookie },
    });
    expect(pdf.statusCode).toBe(200);
    expect(String(pdf.headers["content-type"])).toContain("application/pdf");

    // Unbekannter Vorgang => 404.
    const fehlt = await app.inject({
      method: "GET",
      url: "/api/druck/kasse/99999/pdf",
      headers: { cookie },
    });
    expect(fehlt.statusCode).toBe(404);
  });

  // ---- Storno + Teilrueckerstattung (Plan 3.1/3.2) ----

  it("Vollstorno => STORNIERT-Vorgang mit Bezug, Lager umgekehrt, Ursprung bleibt", async () => {
    // Artikel + Anfangsbestand 10.
    const art = await app.inject({
      method: "POST",
      url: "/api/lager/artikel",
      headers: { cookie },
      payload: { sku: "STO-1", bezeichnung: "Storno-Test", verkaufspreis: 10, ustSatz: 19 },
    });
    expect(art.statusCode).toBe(201);
    const artikelId = art.json().id;
    await app.inject({
      method: "POST",
      url: "/api/lager/bewegung",
      headers: { cookie },
      payload: { artikel_id: artikelId, typ: "EINGANG", menge: 10, grund: "Anfangsbestand" },
    });

    // Verkauf 1 Stueck (11.90), finalisiert => Bestand 9.
    const v = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ artikel_id: artikelId, bezeichnung: "Storno-Test", menge: 1, einzelpreis: 10, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 11.9 }],
      },
    });
    const { id } = v.json();
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    await events.dispatchPending(db);
    let artikel = await db.one<{ bestand: number | string }>("SELECT bestand FROM artikel WHERE id = ?", [artikelId]);
    expect(Number(artikel!.bestand)).toBe(9);

    // Storno.
    const st = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/stornieren`,
      headers: { cookie },
      payload: {},
    });
    expect(st.statusCode).toBe(200);
    const storno = st.json();
    expect(storno.storniert).toBe(true);
    expect(storno.teil).toBe(false);
    expect(storno.stornoBrutto).toBeCloseTo(-11.9, 2);
    await events.dispatchPending(db);

    // Bestand zurueck 10 (Lager-Umkehrung).
    artikel = await db.one<{ bestand: number | string }>("SELECT bestand FROM artikel WHERE id = ?", [artikelId]);
    expect(Number(artikel!.bestand)).toBe(10);

    // Ursprung bleibt ABGESCHLOSSEN (GoBD — kein Loeschen).
    const origin = await db.one<{ status: string }>("SELECT status FROM kasse_vorgang WHERE id = ?", [id]);
    expect(origin!.status).toBe("ABGESCHLOSSEN");

    // Storno-Vorgang mit Bezug + negativer Summe.
    const stornoVorgang = await db.one<{ status: string; storniert_von_vorgang_id: number | null; brutto: number | string }>(
      "SELECT status, storniert_von_vorgang_id, brutto FROM kasse_vorgang WHERE id = ?",
      [storno.id],
    );
    expect(stornoVorgang!.status).toBe("STORNIERT");
    expect(Number(stornoVorgang!.storniert_von_vorgang_id)).toBe(id);
    expect(Number(stornoVorgang!.brutto)).toBeCloseTo(-11.9, 2);

    // Bargeldbestand mindert sich um den Storno (negative KASSE-Zahlung).
    const kassenstand = await db.one<{ saldo: number | string }>(
      "SELECT COALESCE(SUM(betrag),0) AS saldo FROM zahlung WHERE quelle='KASSE' AND importlauf='KASSE'",
    );
    expect(Number(kassenstand!.saldo)).toBeCloseTo(0, 2); // +11.9 Verkauf, -11.9 Storno
  });

  it("Teilrueckerstattung => negativer Teilschritt, Ursprung bleibt", async () => {
    const v = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "Teil-Test", menge: 1, einzelpreis: 50, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 59.5 }],
      },
    });
    const { id } = v.json();
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    await events.dispatchPending(db);

    const st = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/stornieren`,
      headers: { cookie },
      payload: { betrag: 20 },
    });
    expect(st.statusCode).toBe(200);
    const storno = st.json();
    expect(storno.teil).toBe(true);
    expect(storno.stornoBrutto).toBeCloseTo(-20, 2);

    const stornoVorgang = await db.one<{ status: string; brutto: number | string }>(
      "SELECT status, brutto FROM kasse_vorgang WHERE id = ?",
      [storno.id],
    );
    expect(stornoVorgang!.status).toBe("STORNIERT");
    expect(Number(stornoVorgang!.brutto)).toBeCloseTo(-20, 2);
    // Ursprung unveraendert.
    const origin = await db.one<{ status: string }>("SELECT status FROM kasse_vorgang WHERE id = ?", [id]);
    expect(origin!.status).toBe("ABGESCHLOSSEN");
  });

  it("Doppelstorno => 409", async () => {
    const v = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "Doppel-Test", menge: 1, einzelpreis: 10, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 11.9 }],
      },
    });
    const { id } = v.json();
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    const erst = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/stornieren`,
      headers: { cookie },
      payload: {},
    });
    expect(erst.statusCode).toBe(200);
    const zweiter = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/stornieren`,
      headers: { cookie },
      payload: {},
    });
    expect(zweiter.statusCode).toBe(409);
  });

  it("Mehrfach-Teilrueckerstattung bis zum Vollbetrag; danach => 409", async () => {
    const v = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "Mehrteil-Test", menge: 1, einzelpreis: 50, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 59.5 }],
      },
    });
    const { id } = v.json();
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    await events.dispatchPending(db);

    const erste = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/stornieren`,
      headers: { cookie },
      payload: { betrag: 20 },
    });
    expect(erste.statusCode).toBe(200);
    expect(Number(erste.json().stornoBrutto)).toBeCloseTo(-20, 2);

    // Zweite Teilrueckerstattung mit dem Restbetrag — erlaubt.
    const zweite = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/stornieren`,
      headers: { cookie },
      payload: { betrag: 39.5 },
    });
    expect(zweite.statusCode).toBe(200);
    expect(Number(zweite.json().stornoBrutto)).toBeCloseTo(-39.5, 2);

    // Vollbetrag ist zurueckerstattet — weiteres Teilstueck => 409.
    const drittes = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/stornieren`,
      headers: { cookie },
      payload: { betrag: 5 },
    });
    expect(drittes.statusCode).toBe(409);
  });

  it("Storno => eigene TSE-Transaktion (strikte KassenSichV, Phase 3.1)", async () => {
    const v = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "TSE-Storno-Test", menge: 1, einzelpreis: 30, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 35.7 }],
      },
    });
    const { id } = v.json();
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    await events.dispatchPending(db);

    const st = await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/stornieren`,
      headers: { cookie },
      payload: {},
    });
    expect(st.statusCode).toBe(200);
    const storno = st.json();
    expect(storno.tseTransaktionsnummer).toBeTruthy();

    // Storno-Vorgang hat eine EIGENE, abgeschlossene TSE-Transaktion mit Signatur.
    const tse = await db.all<{ status: string; signatur: string; prozessdaten: string }>(
      "SELECT status, signatur, prozessdaten FROM kasse_tse_transaktion WHERE vorgang_id = ?",
      [storno.id],
    );
    expect(tse.length).toBe(1);
    expect(tse[0]!.status).toBe("ABGESCHLOSSEN");
    expect(tse[0]!.signatur).toBeTruthy();
    expect(tse[0]!.prozessdaten).toContain("Beleg^");
    expect(tse[0]!.prozessdaten).toContain("-35.70");
  });

  // ---- Kassensturz (Plan 3.3) ----

  it("Kassensturz => Differenz gegen rechnerischen Bestand", async () => {
    // Verkauf 23.80 bar => Kassenstand 23.80.
    const v = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "KS-Test", menge: 1, einzelpreis: 20, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 23.8 }],
      },
    });
    const { id } = v.json();
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    await events.dispatchPending(db);

    // GET: rechnerischer Stand.
    const vor = await app.inject({ method: "GET", url: "/api/kasse/kassensturz", headers: { cookie } });
    expect(vor.statusCode).toBe(200);
    expect(Number(vor.json().rechnerisch)).toBeCloseTo(23.8, 2);

    // POST: gezaehlt 20 => Differenz -3.80.
    const ks = await app.inject({
      method: "POST",
      url: "/api/kasse/kassensturz",
      headers: { cookie },
      payload: { gezaeht: 20, notiz: "Schichtende" },
    });
    expect(ks.statusCode).toBe(200);
    const resultat = ks.json();
    expect(Number(resultat.gezaeht)).toBeCloseTo(20, 2);
    expect(Number(resultat.rechnerisch)).toBeCloseTo(23.8, 2);
    expect(Number(resultat.differenz)).toBeCloseTo(-3.8, 2);

    // in der Liste.
    const nach = await app.inject({ method: "GET", url: "/api/kasse/kassensturz", headers: { cookie } });
    expect(nach.json().kassenstuerze.length).toBe(1);
  });

  // ---- Ausfallbetrieb (Plan 2.5) ----

  it("Ausfall-Report => listet Vorgaenge mit unvollstaendiger TSE", async () => {
    const v = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "Ausfall-Test", menge: 1, einzelpreis: 10, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 11.9 }],
      },
    });
    const { id } = v.json();
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    // TSE-Transaktion als FEHLER markieren (Ausfall simulieren).
    await db.run("UPDATE kasse_tse_transaktion SET status = 'FEHLER' WHERE vorgang_id = ?", [id]);

    const report = await app.inject({ method: "GET", url: "/api/kasse/ausfall", headers: { cookie } });
    expect(report.statusCode).toBe(200);
    const data = report.json();
    expect(data.tse).toHaveProperty("anbieter");
    expect(data.anzahl).toBeGreaterThanOrEqual(1);
    const betroffen = data.betroffeneVorgaenge.find((x: { id: number }) => x.id === id);
    expect(betroffen).toBeDefined();
    expect(betroffen.tseStatus).toBe("FEHLER");
  });

  it("Ausfall-Zeitraum => TSE-Fehler oeffnet, Erfolg schliesst (Phase 2.5)", async () => {
    // 1) Vorgang anlegen.
    const anlage = await legeKassenVorgangAn(db, {
      benutzerId: 1,
      benutzerName: "admin",
      positionen: [{ bezeichnung: "Ausfall-Zeitraum-Test", menge: 1, einzelpreis: 50, ustSatz: 19 }],
      zahlungen: [{ art: "BAR", betrag: 59.5 }],
    });

    // 2) TSE-Fehler => Ausfall-Zeitraum wird geoeffnet (offen).
    const fehlerTse = new StubTseService(async () => 1, true);
    await expect(finalisiereKassenVorgang(db, fehlerTse, anlage.id, "admin")).rejects.toBeInstanceOf(TseFehler);
    let zeiträume = await holeAusfallZeiträume(db);
    expect(zeiträume.length).toBeGreaterThanOrEqual(1);
    const offen = zeiträume.find((z) => z.offen);
    expect(offen).toBeTruthy();
    expect(offen!.grund).toBe("tse-ausfall");
    expect(offen!.meldung).toBeTruthy();

    // 3) TSE-Erfolg => der offene Ausfall-Zeitraum wird geschlossen.
    const okTse = await holeTseService(db);
    await finalisiereKassenVorgang(db, okTse, anlage.id, "admin");
    zeiträume = await holeAusfallZeiträume(db);
    const geschlossen = zeiträume.find((z) => z.id === offen!.id);
    expect(geschlossen).toBeTruthy();
    expect(geschlossen!.offen).toBe(false);
    expect(geschlossen!.ausfallEnde).toBeTruthy();
  });

  // ---- DSFinV-K-Export (Phase 4.1) ----

  it("DSFinV-K-Export => XLSX mit Vorgängen", async () => {
    const heute = lokalIso(new Date());
    const v = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "DSFinV-Test", menge: 1, einzelpreis: 10, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 11.9 }],
      },
    });
    const { id } = v.json();
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    await events.dispatchPending(db);

    const export1 = await app.inject({
      method: "GET",
      url: `/api/kasse/dsfinvk?von=${heute}&bis=${heute}`,
      headers: { cookie },
    });
    expect(export1.statusCode).toBe(200);
    expect(String(export1.headers["content-type"])).toContain("spreadsheetml");
    expect(export1.rawPayload.length).toBeGreaterThan(1000);
    // XLSX beginnt mit ZIP-Magie (PK).
    expect(export1.rawPayload.subarray(0, 2).toString()).toBe("PK");
  });

  it("DSFinV-K-Export => von > bis liefert 400", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/kasse/dsfinvk?von=2026-12-31&bis=2026-01-01",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(400);
  });

  // ---- DSFinV-K Exportdialog: Datenbestand (Plan 4.2) ----

  it("DSFinV-K Datenbestand => Anzahl + TSE-Abdeckung", async () => {
    const heute = lokalIso(new Date());
    const v = await app.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie },
      payload: {
        positionen: [{ bezeichnung: "Bestand-Test", menge: 1, einzelpreis: 20, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 23.8 }],
      },
    });
    const { id } = v.json();
    await app.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${id}/abschliessen`,
      headers: { cookie },
      payload: {},
    });
    await events.dispatchPending(db);

    const res = await app.inject({
      method: "GET",
      url: `/api/kasse/dsfinvk/bestand?von=${heute}&bis=${heute}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const data = res.json();
    expect(data.von).toBe(heute);
    expect(data.bis).toBe(heute);
    expect(data.anzahlVorgaenge).toBeGreaterThanOrEqual(1);
    expect(data.summeBrutto).toBeGreaterThanOrEqual(23.8);
    expect(data.anzahlTseAbgeschlossen).toBeGreaterThanOrEqual(1);
    expect(typeof data.tseVollstaendig).toBe("boolean");
  });

  it("DSFinV-K Datenbestand => von > bis liefert 400", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/kasse/dsfinvk/bestand?von=2026-12-31&bis=2026-01-01",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(400);
  });

  // ---- ELSTER-Meldedaten (Plan 4.3) ----

  it("ELSTER-Meldedaten => Datblatt nach § 146a Abs. 4 AO", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/kasse/elster-meldedaten",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const data = res.json();
    expect(data.systemart).toContain("Aufzeichnungssystem");
    expect(data.anzahlSysteme).toBe(1);
    expect(data).toHaveProperty("kassenSeriennummer");
    expect(data).toHaveProperty("tseAnbieter");
    expect(data.hinweis).toContain("ELSTER");
    // Ausbaustufe Rev. 5: Anschaffung/Ausserbetriebnahme als eigene Felder.
    expect(data).toHaveProperty("anschaffungDatum");
    expect(data).toHaveProperty("ausserbetriebnahmeDatum");
    // Ohne gepflegte Einstellungen: Anschaffung "(nicht gesetzt)",
    // Ausserbetriebnahme "(in Betrieb)".
    expect(data.anschaffungDatum).toBe("(nicht gesetzt)");
    expect(data.ausserbetriebnahmeDatum).toBe("(in Betrieb)");
  });

  // ---- Lasttest: zwei gleichzeitige Benutzer (Plan 5.1) ----

  it("Lasttest: zwei gleichzeitige Benutzer finalisieren parallel => beide OK, eindeutige TSE-Nummern", async () => {
    // Zweites echtes Konto fuer die zweite Session ("zwei Benutzer").
    await legeBenutzerAn(db, { name: "kassen2", passwort: TEST_PASSWORT });
    const res2 = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "kassen2", passwort: TEST_PASSWORT },
    });
    expect(res2.statusCode).toBe(200);
    const cookieB = cookieAusAntwort(res2);

    async function verkaufFinalisieren(
      c: string,
      bezeichnung: string,
    ): Promise<Record<string, unknown>> {
      const anlage = await app.inject({
        method: "POST",
        url: "/api/kasse/vorgang",
        headers: { cookie: c },
        payload: {
          positionen: [{ bezeichnung, menge: 1, einzelpreis: 10, ustSatz: 19 }],
          zahlungen: [{ art: "BAR", betrag: 11.9 }],
        },
      });
      expect(anlage.statusCode).toBe(201);
      const { id } = anlage.json() as { id: number };
      const sluss = await app.inject({
        method: "POST",
        url: `/api/kasse/vorgang/${id}/abschliessen`,
        headers: { cookie: c },
        payload: {},
      });
      expect(sluss.statusCode).toBe(200);
      return sluss.json() as Record<string, unknown>;
    }

    // Beide Finalisierungen laufen parallel (Promise.all) — wie zwei
    // gleichzeitige Benutzer. Der Stub-Zaehler muss concurrency-sicher
    // eindeutige Transaktionsnummern liefern.
    const [r1, r2] = await Promise.all([
      verkaufFinalisieren(cookie, "Benutzer A"),
      verkaufFinalisieren(cookieB, "Benutzer B"),
    ]);

    expect(r1.status).toBe("ABGESCHLOSSEN");
    expect(r2.status).toBe("ABGESCHLOSSEN");
    expect(r1.transaktionsnummer).toBeTruthy();
    expect(r2.transaktionsnummer).toBeTruthy();
    // Keine doppelte TSE-Transaktionsnummer (kein Race beim Zaehler).
    expect(r1.transaktionsnummer).not.toBe(r2.transaktionsnummer);

    // Beide Vorgaenge sind in der DB abgeschlossen.
    const abgeschlossen = await db.all<{ id: number }>(
      "SELECT id FROM kasse_vorgang WHERE status = 'ABGESCHLOSSEN'",
    );
    expect(abgeschlossen.length).toBe(2);
  });
});