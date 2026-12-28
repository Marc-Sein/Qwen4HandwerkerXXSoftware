/**
 * Jahreswechsel-Nummernkontrolle (Plan Kap. 14):
 * - Rollover ueber die API: 2026 und 2027 haben je eigene Kontingente.
 * - Entwurf-DATUM-Wechsel ueber die Jahrgrenze => neue Nummer (Rechnung + Angebot).
 * - Finalisieren-Sicherheitsnetz fuer Altbestand mit Jahres-Drift.
 * - GET /api/nummern/kontrolle meldet Befunde statt sie zu verstecken.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import { placeholders } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";

const POSITION = [{ beschreibung: "Montage", menge: 1, einzelpreis: 100, ustSatz: 19 }];

interface KontrolleAntwort {
  ok: boolean;
  gepruefteNummern: number;
  befunde: Array<{ pruefung: string; tabelle: string; nummer: string | null; detail: string }>;
  kontingent: Array<{ jahr: number; letzte_nummer: number }>;
}

describe("Jahreswechsel-Nummernkontrolle", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;
  let kundeId: number;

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
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  async function kontrolle(): Promise<KontrolleAntwort> {
    const res = await app.inject({
      method: "GET",
      url: "/api/nummern/kontrolle",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as KontrolleAntwort;
  }

  it("Rollover ueber die API: 2026 und 2027 haben je eigene Kontingente", async () => {
    const r1 = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { kundeId, datum: "2026-12-31", positionen: POSITION },
    });
    expect(r1.statusCode).toBe(201);
    expect(r1.json().nummer).toBe("HN-2026-00001");

    const r2 = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { kundeId, datum: "2027-01-01", positionen: POSITION },
    });
    expect(r2.statusCode).toBe(201);
    expect(r2.json().nummer).toBe("HN-2027-00001");

    const kontingent = await db.all<{ jahr: number; letzte_nummer: number }>(
      "SELECT jahr, letzte_nummer FROM nummern_kontingent ORDER BY jahr",
    );
    expect(kontingent).toEqual([
      { jahr: 2026, letzte_nummer: 1 },
      { jahr: 2027, letzte_nummer: 1 },
    ]);

    const ergebnis = await kontrolle();
    expect(ergebnis.ok).toBe(true);
    expect(ergebnis.befunde).toEqual([]);
    expect(ergebnis.gepruefteNummern).toBe(2);
  });

  it("Rechnung: DATUM-Wechsel ueber die Jahrgrenze vergibt eine neue Nummer", async () => {
    const entwurf = await app.inject({
      method: "POST",
      url: "/api/rechnungen",
      headers: { cookie },
      payload: { kundeId, datum: "2026-12-30", positionen: POSITION },
    });
    expect(entwurf.statusCode).toBe(201);
    expect(entwurf.json().nummer).toBe("HN-2026-00001");
    const id = entwurf.json().id as number;

    const change = await app.inject({
      method: "PUT",
      url: `/api/rechnungen/${id}`,
      headers: { cookie },
      payload: { datum: "2027-01-02" },
    });
    expect(change.statusCode).toBe(200);

    const detail = await app.inject({
      method: "GET",
      url: `/api/rechnungen/${id}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().rechnung.nummer).toBe("HN-2027-00001");
    expect(detail.json().rechnung.jahr).toBe(2027);

    // Finalisieren haelt die aktuelle (korrekte) Nummer.
    const fin = await app.inject({
      method: "POST",
      url: `/api/rechnungen/${id}/finalisieren`,
      headers: { cookie },
    });
    expect(fin.statusCode).toBe(200);
    expect(fin.json().nummer).toBe("HN-2027-00001");

    const ergebnis = await kontrolle();
    expect(ergebnis.ok).toBe(true);
  });

  it("Angebot: DATUM-Wechsel ueber die Jahrgrenze vergibt eine neue Nummer", async () => {
    const angebot = await app.inject({
      method: "POST",
      url: "/api/angebote",
      headers: { cookie },
      payload: { kundeId, datum: "2026-12-31", positionen: POSITION },
    });
    expect(angebot.statusCode).toBe(201);
    expect(angebot.json().nummer).toBe("AN-2026-00001");
    const id = angebot.json().id as number;

    const change = await app.inject({
      method: "PUT",
      url: `/api/angebote/${id}`,
      headers: { cookie },
      payload: { datum: "2027-01-03" },
    });
    expect(change.statusCode).toBe(200);

    const detail = await app.inject({
      method: "GET",
      url: `/api/angebote/${id}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().angebot.nummer).toBe("AN-2027-00001");
    expect(detail.json().angebot.jahr).toBe(2027);

    const fin = await app.inject({
      method: "POST",
      url: `/api/angebote/${id}/finalisieren`,
      headers: { cookie },
    });
    expect(fin.statusCode).toBe(200);
    expect(fin.json().nummer).toBe("AN-2027-00001");

    const ergebnis = await kontrolle();
    expect(ergebnis.ok).toBe(true);
  });

  it("Finalisieren-Sicherheitsnetz: Altbestand mit Jahres-Drift bekommt neue Nummer", async () => {
    // Bewusst inkonsistenter Altbestand: Nummer traegt 2026, DATUM liegt 2027.
    await db.run(
      `INSERT INTO rechnung (nummer, jahr, kunde_id, datum, faellig, status, druck_status,
                             zahlungsstatus, mahnstufe, netto, ust, brutto, waehrung, notiz, brief,
                             erstellt_von, erstellt_am)
       VALUES (${placeholders(db.dialect, 5)}, 'ENTWURF', 'OFFEN', 'OFFEN', 0,
               100, 19, 119, 'EUR', '', '', 'test', '2027-01-05T10:00:00.000Z')`,
      ["HN-2026-00009", 2026, kundeId, "2027-01-05", "2027-01-19"],
    );
    // Kontingent-Zeile fuer 2026 nachpflegen (so wie der Nummern-Service sie
    // bei echter Vergabe anlegt).
    await db.run(
      "INSERT INTO nummern_kontingent (jahr, letzte_nummer) VALUES (?, ?)",
      [2026, 9],
    );

    const fin = await app.inject({
      method: "POST",
      url: "/api/rechnungen/1/finalisieren",
      headers: { cookie },
    });
    expect(fin.statusCode).toBe(200);
    // Neue Nummer aus dem 2027-Kontingent.
    expect(fin.json().nummer).toBe("HN-2027-00001");

    const zeile = await db.one<{ nummer: string | null; jahr: number | null }>(
      "SELECT nummer, jahr FROM rechnung WHERE id = 1",
    );
    expect(zeile?.nummer).toBe("HN-2027-00001");
    expect(zeile?.jahr).toBe(2027);

    const ergebnis = await kontrolle();
    expect(ergebnis.ok).toBe(true);
  });

  it("Kontrolle meldet Befunde: Format-, Jahr-Drift, zurueckgewiesener Zaehler, Doppelnummer", async () => {
    // 1) Angebot mit Jahres-Drift (Nummer 2026, jahr-Feld 2027, DATUM 2026)
    await db.run(
      `INSERT INTO angebot (nummer, jahr, kunde_id, datum, status, netto, ust, brutto,
                            waehrung, notiz, brief, erstellt_von, erstellt_am)
       VALUES (?, ?, ?, ?, 'FINALISIERT', 0, 0, 0, 'EUR', '', '', 'test', '2026-06-01T10:00:00.000Z')`,
      ["AN-2026-00001", 2027, kundeId, "2026-06-01"],
    );
    // 2) Rechnung mit kaputtem Nummernformat
    await db.run(
      `INSERT INTO rechnung (nummer, jahr, kunde_id, datum, faellig, status, druck_status,
                             zahlungsstatus, mahnstufe, netto, ust, brutto, waehrung, notiz, brief,
                             erstellt_von, erstellt_am)
       VALUES (?, ?, ?, ?, '2026-02-15', 'FINALISIERT', 'OFFEN', 'OFFEN', 0,
               100, 19, 119, 'EUR', '', '', 'test', '2026-02-01T10:00:00.000Z')`,
      ["CRACK-0001", 2026, kundeId, "2026-02-01"],
    );
    // 3) Zaehler steht zurueck: Kontingent 2026 = 3, aber HN-2026-00005 vergeben
    await db.run("INSERT INTO nummern_kontingent (jahr, letzte_nummer) VALUES (?, ?)", [2026, 3]);
    await db.run(
      `INSERT INTO rechnung (nummer, jahr, kunde_id, datum, faellig, status, druck_status,
                             zahlungsstatus, mahnstufe, netto, ust, brutto, waehrung, notiz, brief,
                             erstellt_von, erstellt_am)
       VALUES (?, ?, ?, ?, '2026-03-15', 'FINALISIERT', 'OFFEN', 'OFFEN', 0,
               100, 19, 119, 'EUR', '', '', 'test', '2026-03-01T10:00:00.000Z')`,
      ["HN-2026-00005", 2026, kundeId, "2026-03-01"],
    );
    // 4) Doppelte Nummer ueber Rechnung und Angebot hinweg
    await db.run(
      `INSERT INTO rechnung (nummer, jahr, kunde_id, datum, faellig, status, druck_status,
                             zahlungsstatus, mahnstufe, netto, ust, brutto, waehrung, notiz, brief,
                             erstellt_von, erstellt_am)
       VALUES (?, ?, ?, ?, '2026-05-15', 'FINALISIERT', 'OFFEN', 'OFFEN', 0,
               100, 19, 119, 'EUR', '', '', 'test', '2026-05-01T10:00:00.000Z')`,
      ["HN-2026-00077", 2026, kundeId, "2026-05-01"],
    );
    await db.run(
      `INSERT INTO angebot (nummer, jahr, kunde_id, datum, status, netto, ust, brutto,
                            waehrung, notiz, brief, erstellt_von, erstellt_am)
       VALUES (?, ?, ?, ?, 'FINALISIERT', 0, 0, 0, 'EUR', '', '', 'test', '2026-05-01T10:00:00.000Z')`,
      ["HN-2026-00077", 2026, kundeId, "2026-05-01"],
    );

    const ergebnis = await kontrolle();
    expect(ergebnis.ok).toBe(false);
    const pruefungen = ergebnis.befunde.map((b) => b.pruefung).sort();
    expect(pruefungen).toEqual([
      "doppelte_nummer",
      "jahr_datum_abweichend",
      "jahr_feld_abweichend",
      "nummernformat",
      "zaehler_zurueck",
    ]);
  });
});