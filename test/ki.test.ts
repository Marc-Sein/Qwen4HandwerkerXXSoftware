/** KI-Tests (Phase 8): Kernel-Tools, Audit mit Akteur KI, Provider-Auswahl. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { aktuellesJahr, createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
const JAHR = aktuellesJahr();
import { fuehreToolAus, KERNEL_TOOLS } from "../src/kernel/ki/tools";
import { providerAusUmgebung } from "../src/kernel/ki/provider";
import { leseAuditLog } from "../src/kernel/audit/audit";

describe("KI-Assistent", () => {
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;
  let kundeId: number;
  let rechnungId: number;

  beforeEach(async () => {
    delete process.env.KI_PROVIDER;
    delete process.env.KI_BASE_URL;
    delete process.env.KI_API_KEY;
    delete process.env.KI_MODEL;

    db = await createTestDb();
    await seedAdmin(db);
    const testApp = await createTestApp(db);
    app = testApp.app;
    cookie = await loginAdmin(app);

    const kunde = await app.inject({
      method: "POST",
      url: "/api/kunden",
      headers: { cookie },
      payload: { vorname: "Anton", nachname: "Müller", strasse: "Testweg 5", plz: "10115", ort: "Berlin" },
    });
    expect(kunde.statusCode).toBe(201);
    kundeId = kunde.json().id;

    const termin = await app.inject({
      method: "POST",
      url: "/api/termine",
      headers: { cookie },
      payload: { kundeId, titel: "Heizungswartung", beginn: "2026-12-23T14:00", ende: "2026-12-23T16:00" },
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
    rechnungId = entwurf.json().id;
    await app.inject({ method: "POST", url: `/api/rechnungen/${rechnungId}/finalisieren`, headers: { cookie } });
  });

  afterEach(async () => {
    if (app) await app.close();
    if (db) await db.close();
  });

  it("vier Kernel-Tools sind definiert", () => {
    expect(KERNEL_TOOLS.map((t) => t.name)).toEqual([
      "terminAnlegen",
      "rechnungAbfragen",
      "zahlungZuordnen",
      "dashboardFragen",
    ]);
  });

  it("terminAnlegen liefert einen Vorschlag (kein Insert) und auditiert mit Akteur KI", async () => {
    const ergebnis = (await fuehreToolAus(
      "terminAnlegen",
      { kundeId, titel: "Rückruf", beginn: "2026-12-24T09:00", ende: "2026-12-24T09:30" },
      db,
    )) as {
      vorschlag: boolean;
      kundeId: number;
      kundeName: string;
      titel: string;
      beginn: string;
      ende: string;
      beschreibung: string;
      ortAdresse: string;
      hinweis: string;
    };
    expect(ergebnis.vorschlag).toBe(true);
    expect(ergebnis.kundeId).toBe(kundeId);
    expect(ergebnis.kundeName).toBe("Anton Müller");
    expect(ergebnis.titel).toBe("Rückruf");
    expect(ergebnis.beginn).toBe("2026-12-24T09:00");
    expect(ergebnis.ende).toBe("2026-12-24T09:30");
    expect(ergebnis.hinweis).toContain("bestaetigen");

    // Kein Direkt-Insert mehr: nur der vorbestehende Termin aus beforeEach.
    const termine = await db.all("SELECT id FROM termin");
    expect(termine.length).toBe(1);

    const audit = await leseAuditLog(db, 50);
    expect(
      audit.some((eintrag) => eintrag.aktion === "KI_TOOL_TERMINANLEGEN" && eintrag.benutzer === "KI"),
    ).toBe(true);
  });

  it("terminAnlegen validiert: ende vor beginn, kaputtes Datum, unbekannter Kunde werfen", async () => {
    await expect(
      fuehreToolAus("terminAnlegen", { kundeId, titel: "X", beginn: "2026-12-24T09:00", ende: "2026-12-24T08:00" }, db),
    ).rejects.toThrow("ende muss nach beginn liegen");

    await expect(
      fuehreToolAus("terminAnlegen", { kundeId, titel: "X", beginn: "24.12.2026 09:00", ende: "2026-12-24T10:00" }, db),
    ).rejects.toThrow("ISO-Datum");

    await expect(
      fuehreToolAus(
        "terminAnlegen",
        { kundeId: 999999, titel: "X", beginn: "2026-12-24T09:00", ende: "2026-12-24T10:00" },
        db,
      ),
    ).rejects.toThrow("existiert nicht");
  });

  it("rechnungAbfragen liefert Treffer fuer finalisierte Rechnungen", async () => {
    const treffer = (await fuehreToolAus("rechnungAbfragen", { status: "FINALISIERT" }, db)) as Array<
      Record<string, unknown>
    >;
    expect(Array.isArray(treffer)).toBe(true);
    expect(treffer.length).toBeGreaterThanOrEqual(1);
    expect(String(treffer[0].nummer)).toBe(`HN-${JAHR}-00001`);
  });

  it("zahlungZuordnen legt Vorschlag mit bestaetigt=0 an (Mensch bestaetigt)", async () => {
    await db.run(
      `INSERT INTO zahlung (externe_id, buchungsdatum, empfaenger, zweck, betrag, importlauf, erstellt_am, erstellt_von)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ["ki-test-1", "2026-12-22", "Anton Müller", `Rechnung HN-${JAHR}-00001`, 60, "ki-test", "2026-12-22T10:00:00.000Z", "KI"],
    );
    const zahlung = await db.one<{ id: number }>("SELECT id FROM zahlung ORDER BY id DESC LIMIT 1");

    const ergebnis = await fuehreToolAus(
      "zahlungZuordnen",
      { zahlungId: zahlung!.id, rechnungId, betrag: 60 },
      db,
    );
    const vorschlag = ergebnis as { zuordnungId: number; bestaetigt: number };
    expect(vorschlag.bestaetigt).toBe(0);

    const zeile = await db.one<{ bestaetigt: number; art: string }>(
      "SELECT bestaetigt, art FROM zahlung_zuordnung WHERE id = ?",
      [vorschlag.zuordnungId],
    );
    expect(zeile.bestaetigt).toBe(0);
    expect(zeile.art).toBe("AUTO");
  });

  it("dashboardFragen liefert das Aggregat mit KPIs", async () => {
    const aggregat = (await fuehreToolAus("dashboardFragen", {}, db)) as Record<string, unknown>;
    expect(aggregat.kpis).toBeDefined();
    expect((aggregat.kpis as Record<string, unknown>).umsatzMonat).toBeDefined();
  });

  it("/api/ki/anfrage mit Default-Stub antwortet Hinweis; KI_ANFRAGE im Audit", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/ki/anfrage",
      headers: { cookie },
      payload: { frage: "Wer hat wie viel offen?" },
    });
    expect(res.statusCode).toBe(200);
    const ergebnis = res.json() as { antwort: string; toolAufrufe: unknown[]; provider: string };
    expect(ergebnis.provider).toBe("stub");
    expect(ergebnis.antwort).toContain("KI_PROVIDER");
    expect(ergebnis.toolAufrufe).toEqual([]);

    const audit = await leseAuditLog(db, 50);
    expect(audit.some((eintrag) => eintrag.aktion === "KI_ANFRAGE")).toBe(true);
  });

  it("GET /api/ki/audit: KI-Eintraege + menschlicher Bestaetigungsstatus", async () => {
    // Zahlungsvorschlag der KI erzeugen.
    await db.run(
      `INSERT INTO zahlung (externe_id, buchungsdatum, empfaenger, zweck, betrag, importlauf, erstellt_am, erstellt_von)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ["ki-audit-1", "2026-12-22", "Anton Müller", `Rechnung HN-${JAHR}-00001`, 60, "ki-test", "2026-12-22T10:00:00.000Z", "KI"],
    );
    const zahlung = await db.one<{ id: number }>("SELECT id FROM zahlung ORDER BY id DESC LIMIT 1");
    await fuehreToolAus("zahlungZuordnen", { zahlungId: zahlung!.id, rechnungId, betrag: 60 }, db);

    const res = await app.inject({ method: "GET", url: "/api/ki/audit", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { eintraege: Array<Record<string, unknown>> };
    const eintrag = body.eintraege.find((e) => e.aktion === "KI_TOOL_ZAHLUNGZUORDNEN");
    expect(eintrag).toBeDefined();
    const vor = (eintrag!.menschlicheBestaetigung as { bestaetigt: boolean } | null);
    expect(vor).not.toBeNull();
    expect(vor!.bestaetigt).toBe(false);

    // Mensch bestaetigt => Status muss im KI-Audit umschlagen.
    const zuordnungsId = String(/zuordnung:(\d+)/.exec(String(eintrag!.objekt))?.[1] ?? "");
    const bestaetigt = await app.inject({
      method: "PUT",
      url: `/api/buchhaltung/zuordnungen/${zuordnungsId}/bestaetigen`,
      headers: { cookie },
    });
    expect(bestaetigt.statusCode).toBe(200);

    const nachher = await app.inject({ method: "GET", url: "/api/ki/audit", headers: { cookie } });
    const eintrag2 = (nachher.json() as { eintraege: Array<Record<string, unknown>> }).eintraege.find(
      (e) => e.aktion === "KI_TOOL_ZAHLUNGZUORDNEN",
    );
    const nach = eintrag2!.menschlicheBestaetigung as { bestaetigt: boolean; von: string | null };
    expect(nach.bestaetigt).toBe(true);
    expect(nach.von).toBe("admin");
  });

  it("providerAusUmgebung waehlt ollama/openai/stub korrekt", () => {
    process.env.KI_PROVIDER = "ollama";
    expect(providerAusUmgebung().name).toContain("ollama");

    process.env.KI_PROVIDER = "openai";
    process.env.KI_BASE_URL = "https://example.test/v1";
    process.env.KI_MODEL = "test-modell";
    expect(providerAusUmgebung().name).toContain("test-modell");

    delete process.env.KI_PROVIDER;
    delete process.env.KI_BASE_URL;
    delete process.env.KI_MODEL;
    expect(providerAusUmgebung().name).toBe("stub");
  });
});