/**
 * Integrations-Ketten-Test (Review-Memo 0.16.0, Prinzip 1: "Integration vor
 * Funktionen"). Die komplette Kette durchlaufen — nicht nur die Module
 * einzeln:
 *
 *   Kalender (Termin) -> Zeiterfassung -> Rechnung (zeitUEbernahme) ->
 *   Finalisierung (Ampel ROT=>GELB) -> Zahlungseingang (CSV-Import,
 *   AUTO-Zuordnung, volle Zahlung => Ampel GRUEN, Duplikatschutz) ->
 *   Teilzahlung (manuell, Ampel bleibt GELB) ->
 *   Mahnwesen (Scan, Vorschlag, Bestaetigung, Eskalations-Gate) ->
 *   Restzahlung => Mahnung ERLEDIGT, Ampel GRUEN -> Kundenakte + Dashboard
 *   (eine Quelle der Wahrheit: gleiche Salden).
 *
 * Alle Betraege sind deterministisch; Daten relativ zum heutigen Tag, damit
 * der Test auch ueber den Jahreswechsel laufen kann.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import { lokalIso } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import type { EventBus } from "../src/kernel/events/bus";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import { pruefeMahnfaellig } from "../src/modules/mahnwesen/index";

/** ISO-Datum (LOKAL) relativ zum heutigen Tag — wie die App heuteIso(). */
function isoVerschiebe(tage: number): string {
  const d = new Date();
  d.setDate(d.getDate() + tage);
  return lokalIso(d);
}

describe("Integration: die komplette Geschaefts-Kette", () => {
  let db: Db;
  let app: FastifyInstance;
  let events: EventBus;
  let cookie: string;
  let kundeId: number;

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
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it("Kalender -> Zeiterfassung -> Rechnung -> Zahlung -> Mahnwesen -> Kundenakte/Dashboard", async () => {
    // ============================================================
    // 1) Kalender: Termin anlegen (Ampel startet ROT)
    // ============================================================
    const terminRes = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kundeId,
        titel: "Heizungswartung",
        beginn: `${isoVerschiebe(-8)}T09:00`,
        ende: `${isoVerschiebe(-8)}T12:00`,
      },
    });
    expect(terminRes.statusCode).toBe(201);
    const terminId = terminRes.json().id as number;

    const terminVorher = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}`,
      headers: { cookie },
    });
    expect(terminVorher.json().farbe).toBe("ROT");

    // ============================================================
    // 2) Zeiterfassung: 2,5 h gebucht (09:00 - 11:30)
    // ============================================================
    const zeitRes = await app.inject({
      method: "POST",
      url: `/api/termine/${terminId}/zeiten`,
      headers: { cookie },
      payload: {
        begunn: `${isoVerschiebe(-8)}T09:00`,
        beend: `${isoVerschiebe(-8)}T11:30`,
        notiz: "Wartung durchgefuehrt",
      },
    });
    expect(zeitRes.statusCode).toBe(200);

    const zeiten = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}/zeiten`,
      headers: { cookie },
    });
    expect(zeiten.statusCode).toBe(200);
    expect(zeiten.json()).toHaveLength(1);
    expect(zeiten.json()[0].dauer_minuten).toBe(150);

    // Vorschau: die gebuchte Zeit als Positions-Vorlage (2,5 h x 60 EUR)
    const vorschau = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}/zeit-positionen`,
      headers: { cookie },
    });
    expect(vorschau.statusCode).toBe(200);
    expect(vorschau.json().positionen).toHaveLength(1);
    expect(vorschau.json().positionen[0].menge).toBe(2.5);
    expect(vorschau.json().positionen[0].einzelpreis).toBe(60);

    // ============================================================
    // 3) Rechnungsmodus ab Termin: Kunde automatisch, Zeituebernahme
    // ============================================================
    const rechnung1 = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { terminIds: [terminId], zeitUEbernahme: true },
    });
    expect(rechnung1.statusCode).toBe(201);
    const rechnung1Id = rechnung1.json().id as number;
    const nummer1 = rechnung1.json().nummer as string;
    expect(nummer1).toMatch(/^HN-\d{4}-\d{5}$/);
    // 2,5 h x 60 = 150 netto; 19 % USt = 28,50; brutto 178,50
    expect(rechnung1.json().netto).toBe(150);
    expect(rechnung1.json().ust).toBe(28.5);
    expect(rechnung1.json().brutto).toBe(178.5);

    // Kunde wurde aus dem Termin vorbelegt
    const detail1 = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnung1Id}`,
      headers: { cookie },
    });
    expect(detail1.json().kunde.id).toBe(kundeId);
    expect(detail1.json().positionen).toHaveLength(1);
    expect(String(detail1.json().positionen[0].beschreibung)).toContain("Arbeitszeit");

    // Die gebuchte Zeit ist fuer diese Rechnung belegt (Doppelabrechnung
    // geschuetzt — Memo 0.16.0, Befund 5)
    const zeitBelegt = await db.one<{ abgerechnet_rechnung_id: number | null }>(
      "SELECT abgerechnet_rechnung_id FROM zeit_eintrag WHERE termin_id = ?",
      [terminId],
    );
    expect(Number(zeitBelegt?.abgerechnet_rechnung_id)).toBe(rechnung1Id);

    // ============================================================
    // 4) Finalisieren: Nummer halten, Snapshots, Ampel ROT => GELB
    // ============================================================
    const fin1 = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnung1Id}/finalisieren`,
      headers: { cookie },
    });
    expect(fin1.statusCode).toBe(200);
    expect(fin1.json().nummer).toBe(nummer1);

    const outbox = await db.all<{ event_typ: string }>("SELECT event_typ FROM outbox");
    expect(outbox.some((e) => e.event_typ === "RechnungFinalisiert")).toBe(true);
    await events.dispatchPending(db);

    const terminNachFin1 = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}`,
      headers: { cookie },
    });
    expect(terminNachFin1.json().farbe).toBe("GELB");

    // Zweiter Geschäftszweig: zweite Rechnung (Ersatzteile) mit eigener
    // ueberfaelliger Faelligkeit fuer das Mahnwesen.
    const termin2 = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: {
        kundeId,
        titel: "Einbau Replacement",
        beginn: `${isoVerschiebe(-45)}T10:00`,
        ende: `${isoVerschiebe(-45)}T12:00`,
      },
    });
    expect(termin2.statusCode).toBe(201);
    const termin2Id = termin2.json().id as number;

    const rechnung2 = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: {
        terminIds: [termin2Id],
        datum: isoVerschiebe(-40),
        faellig: isoVerschiebe(-35),
        positionen: [{ beschreibung: "Ersatzteile", menge: 1, einzelpreis: 200, ustSatz: 19 }],
      },
    });
    expect(rechnung2.statusCode).toBe(201);
    const rechnung2Id = rechnung2.json().id as number;
    const nummer2 = rechnung2.json().nummer as string;
    expect(rechnung2.json().brutto).toBe(238);

    const fin2 = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${rechnung2Id}/finalisieren`,
      headers: { cookie },
    });
    expect(fin2.statusCode).toBe(200);
    await events.dispatchPending(db);
    const terminNachFin2 = await app.inject({
      method: "GET",
      url: `/api/termine/${termin2Id}`,
      headers: { cookie },
    });
    expect(terminNachFin2.json().farbe).toBe("GELB");

    // ============================================================
    // 5) Zahlungseingang: CSV-Import, Rechnungsnummer im Zweck =>
    //    AUTO-Zuordnung (bestaetigt), Rechnung BEZAHLT, Ampel => GRUEN
    // ============================================================
    const csv1 = `Datum;Betrag;Verwendungszweck\n${isoVerschiebe(0)};178,50;Rechnung ${nummer1}`;
    const import1 = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: { csvText: csv1, dateiname: "auszug.csv" },
    });
    expect(import1.statusCode).toBe(200);
    expect(import1.json().importiert).toBe(1);
    expect(import1.json().duplikate).toBe(0);
    const zuordnungen1 = import1.json().zuordnungen as Array<Record<string, unknown>>;
    expect(zuordnungen1).toHaveLength(1);
    expect(zuordnungen1[0].bestaetigt).toBe(true);

    const status1 = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnung1Id}`,
      headers: { cookie },
    });
    expect(status1.json().rechnung.zahlungsstatus).toBe("BEZAHLT");

    await events.dispatchPending(db);
    const terminNachZahlung = await app.inject({
      method: "GET",
      url: `/api/termine/${terminId}`,
      headers: { cookie },
    });
    expect(terminNachZahlung.json().farbe).toBe("GRUEN");

    // ============================================================
    // 6) Duplikatschutz: gleicher Auszug erneut => keine Doppelbuchung
    //    (Memo 0.16.0, Befund 1)
    // ============================================================
    const import1wieder = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: { csvText: csv1, dateiname: "auszug-kopie.csv" },
    });
    expect(import1wieder.statusCode).toBe(200);
    expect(import1wieder.json().importiert).toBe(0);
    expect(import1wieder.json().duplikate).toBe(1);

    // ============================================================
    // 7) Teilzahlung: 100 EUR ohne Rechnungsnummer => kein Auto-Treffer,
    //    manuelle Zuordnung (bestaetigt) => TEILBEZAHLT
    // ============================================================
    const csv2 = `Datum;Betrag;Verwendungszweck\n${isoVerschiebe(0)};100,00;Abschlagszahlung`;
    const import2 = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: { csvText: csv2 },
    });
    expect(import2.statusCode).toBe(200);
    expect(import2.json().importiert).toBe(1);
    expect((import2.json().zuordnungen as unknown[]).length).toBe(0);

    const zahlung2 = await db.one<{ id: number }>("SELECT id FROM zahlung WHERE betrag = 100");
    expect(zahlung2).not.toBeNull();

    const manuell = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/zuordnungen",
      headers: { cookie },
      payload: { zahlungId: zahlung2!.id, rechnungId: rechnung2Id, betrag: 100 },
    });
    expect(manuell.statusCode).toBe(200);

    const status2Teil = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnung2Id}`,
      headers: { cookie },
    });
    expect(status2Teil.json().rechnung.zahlungsstatus).toBe("TEILBEZAHLT");

    // ============================================================
    // 8) Mahnwesen: Scan meldet Ueberfaelligkeit => Vorschlag Stufe 1
    //    (offener Betrag 138 EUR im Text), Mensch bestaetigt
    // ============================================================
    const gemeldet = await pruefeMahnfaellig(db, events);
    expect(gemeldet).toBe(1);
    await events.dispatchPending(db);

    // Ampel-Check: das Teilzahlung-Event (100 von 238) ist jetzt verarbeitet —
    // der Termin von Rechnung 2 bleibt GELB. GRUEN gibt es erst bei
    // vollstaendiger Bezahlung (Nutzer-Entscheidung 28.12.2026).
    const terminNachTeilzahlung = await app.inject({
      method: "GET",
      url: `/api/termine/${termin2Id}`,
      headers: { cookie },
    });
    expect(terminNachTeilzahlung.json().farbe).toBe("GELB");

    const mahnungen = await app.inject({ method: "GET", url: "/api/mahnwesen", headers: { cookie } });
    expect(mahnungen.statusCode).toBe(200);
    const mahnListe = mahnungen.json().mahnungen as Array<Record<string, unknown>>;
    expect(mahnListe).toHaveLength(1);
    expect(mahnListe[0].rechnung_id).toBe(rechnung2Id);
    expect(mahnListe[0].stufe).toBe(1);
    expect(mahnListe[0].status).toBe("VORGESCHLAGEN");
    expect(Number(mahnListe[0].offener_betrag)).toBe(138);
    expect(String(mahnListe[0].text)).toContain("138,00");

    const bestaetigt = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/${mahnListe[0].id}/bestaetigen`,
      headers: { cookie },
    });
    expect(bestaetigt.statusCode).toBe(200);
    expect(bestaetigt.json().status).toBe("BESTAETIGT");

    const rechnungNachMahn = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnung2Id}`,
      headers: { cookie },
    });
    expect(Number(rechnungNachMahn.json().rechnung.mahnstufe)).toBe(1);

    // Eskalations-Gate: Stufe 2 erst nach abgelaufenem Mahnintervall —
    // direkt danach noch nicht faellig.
    const stufe2 = await app.inject({
      method: "POST",
      url: `/api/mahnwesen/vorschlaege/${rechnung2Id}`,
      headers: { cookie },
    });
    expect(stufe2.statusCode).toBe(409);

    // ============================================================
    // 9) Restzahlung 138 EUR => BEZAHLT => Mahnung wird ERLEDIGT,
    //    Ampel => GRUEN (Zahlung beendet Mahnung — Plan Kap. 4.6)
    // ============================================================
    const csv3 = `Datum;Betrag;Verwendungszweck\n${isoVerschiebe(0)};138,00;Rechnung ${nummer2}`;
    const import3 = await app.inject({
      method: "POST",
      url: "/api/buchhaltung/csv-import",
      headers: { cookie },
      payload: { csvText: csv3 },
    });
    expect(import3.statusCode).toBe(200);
    expect(import3.json().importiert).toBe(1);
    const zuordnungen3 = import3.json().zuordnungen as Array<Record<string, unknown>>;
    expect(zuordnungen3).toHaveLength(1);
    expect(zuordnungen3[0].bestaetigt).toBe(true);

    const status2 = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${rechnung2Id}`,
      headers: { cookie },
    });
    expect(status2.json().rechnung.zahlungsstatus).toBe("BEZAHLT");

    await events.dispatchPending(db);
    const mahnungenNachZahlung = await app.inject({
      method: "GET",
      url: "/api/mahnwesen",
      headers: { cookie },
    });
    const mahnListeNach = mahnungenNachZahlung.json().mahnungen as Array<Record<string, unknown>>;
    expect(mahnListeNach).toHaveLength(1);
    expect(mahnListeNach[0].status).toBe("ERLEDIGT");

    const terminNachRestzahlung = await app.inject({
      method: "GET",
      url: `/api/termine/${termin2Id}`,
      headers: { cookie },
    });
    expect(terminNachRestzahlung.json().farbe).toBe("GRUEN");

    // ============================================================
    // 10) Kundenakte + Dashboard: EINE Quelle der Wahrheit
    //     (Memo 0.16.0, Befund 4 — gleiche Salden)
    // ============================================================
    const kundeZeile = await app.inject({
      method: "GET",
      url: `/api/kunden/${kundeId}`,
      headers: { cookie },
    });
    expect(kundeZeile.statusCode).toBe(200);
    expect(Number(kundeZeile.json().gesamt_umsatz)).toBe(416.5);
    expect(Number(kundeZeile.json().gesamt_bezahlt)).toBe(416.5);
    expect(Number(kundeZeile.json().offener_betrag)).toBe(0);
    expect(Number(kundeZeile.json().anzahl_rechnungen)).toBe(2);

    const dashboard = await app.inject({ method: "GET", url: "/api/dashboard", headers: { cookie } });
    expect(dashboard.statusCode).toBe(200);
    const dash = dashboard.json() as {
      kpis: {
        umsatzMonat: number;
        umsatzJahr: number;
        zahlungseingaengeMonat: number;
        offeneRechnungen: { anzahl: number; summe: number };
        ueberfaellig: { anzahl: number; summe: number; aeltesteTage: number };
      };
      offeneBuchungen: unknown[];
      kundenSalden: Array<{ kundeId: number; offenerBetrag: number; bezahlterBetrag: number }>;
    };

    // Dashboard-Kundensaldo == Kundenakte-Saldo
    const saldoImDashboard = dash.kundenSalden.find((s) => s.kundeId === kundeId);
    expect(saldoImDashboard).toBeDefined();
    expect(saldoImDashboard!.offenerBetrag).toBe(Number(kundeZeile.json().offener_betrag));
    expect(saldoImDashboard!.bezahlterBetrag).toBe(Number(kundeZeile.json().gesamt_bezahlt));

    // Alles zugeordnet: keine offenen Rechnungen, keine offenen Buchungen
    expect(dash.kpis.offeneRechnungen.anzahl).toBe(0);
    expect(dash.kpis.offeneRechnungen.summe).toBe(0);
    expect(dash.kpis.ueberfaellig.anzahl).toBe(0);
    expect(dash.offeneBuchungen).toHaveLength(0);

    // Umsatz-Zahlen: Rechnung 1 laeuft immer im aktuellen Monat; Rechnung 2
    // nur im aktuellen Jahr, wenn ihr DATUM (heute-40) noch in diesem Jahr
    // liegt (sonst liegt sie im Vorjahr — dann zaehlt sie nicht ins Jahr).
    const datum2ImLaufendenJahr = isoVerschiebe(-40).slice(0, 4) === isoVerschiebe(0).slice(0, 4);
    expect(dash.kpis.umsatzMonat).toBe(178.5);
    expect(dash.kpis.umsatzJahr).toBe(178.5 + (datum2ImLaufendenJahr ? 238 : 0));
    expect(dash.kpis.zahlungseingaengeMonat).toBe(416.5);

    // ============================================================
    // 11) Audit-Log: die Kette ist je Schritt nachverfolgbar (GoBD)
    // ============================================================
    const audit = await db.all<{ aktion: string }>("SELECT aktion FROM audit_log");
    const aktionen = new Set(audit.map((a) => a.aktion));
    for (const erwartet of [
      "RECHNUNG_ANLEGEN",
      "RECHNUNG_FINALISIEREN",
      "NUMMER_VERGEBEN",
      "BANKIMPORT",
      "ZAHLUNG_ZUORDNEN",
      "MAHNUNG_VORGESCHLAGEN",
      "MAHNUNG_BESTAETIGT",
    ]) {
      expect(aktionen.has(erwartet)).toBe(true);
    }

    // Nummern-Kontrolle am Ende der Kette: alles konsistent.
    const kontrolle = await app.inject({
      method: "GET",
      url: "/api/nummern/kontrolle",
      headers: { cookie },
    });
    expect(kontrolle.statusCode).toBe(200);
    expect(kontrolle.json().ok).toBe(true);
  });
});