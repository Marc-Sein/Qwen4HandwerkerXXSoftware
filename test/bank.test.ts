/**
 * Bank-Tests: FinTS-Mapping (pure Funktionen), Status-Route und
 * Bank-Import-Route. Kein echtes Bankkonto im Test — daher werden
 * Mapping und Fehlerpfade geprüft, nicht der Live-Abruf.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import type { FastifyInstance } from "fastify";
import { createTestDb, createTestApp, seedAdmin, loginAdmin } from "./helpers";
import {
  mappeFintsTransaction,
  normalisiereBankDatum,
} from "../src/modules/buchhaltung/bank/fints";

describe("Bank-Direktanbindung (FinTS)", () => {
  describe("Datumsmapping", () => {
    it("MT940-Formate werden auf ISO gebracht", () => {
      expect(normalisiereBankDatum("2026-12-23")).toBe("2026-12-23");
      expect(normalisiereBankDatum("20261223")).toBe("2026-12-23");
      expect(normalisiereBankDatum("261223")).toBe("2026-12-23");
      expect(normalisiereBankDatum("23.12.2026")).toBe("2026-12-23");
      expect(normalisiereBankDatum("quatsch")).toBe("");
    });
  });

  describe("Transaktions-Mapping", () => {
    it("Eingang positiv, Ausgabe negativ; strukturierte Daten preferred", () => {
      const eingang = mappeFintsTransaction({
        amount: 100,
        valueDate: "2026-12-23",
        isExpense: false,
        descriptionStructured: { name: "Müller", text: "Rechnung HN-2026-00001" },
      });
      expect(eingang).toEqual({
        buchungsdatum: "2026-12-23",
        empfaenger: "Müller",
        zweck: "Rechnung HN-2026-00001",
        betrag: 100,
      });

      const ausgabe = mappeFintsTransaction({
        amount: 50,
        valueDate: "2026-12-23",
        isExpense: true,
        description: "Material",
      });
      expect(ausgabe?.betrag).toBe(-50);
      expect(ausgabe?.zweck).toBe("Material");
      expect(ausgabe?.empfaenger).toBe("");
    });

    it("Ohne Datum oder Betrag => null (wird uebersprungen)", () => {
      expect(mappeFintsTransaction({ amount: 0, valueDate: "2026-12-23" })).toBeNull();
      expect(mappeFintsTransaction({ amount: 10, valueDate: "" })).toBeNull();
    });
  });

  describe("Routen", () => {
    let db: Db;
    let app: FastifyInstance;
    let cookie: string;

    beforeEach(async () => {
      db = await createTestDb();
      await seedAdmin(db);
      const testApp = await createTestApp(db);
      app = testApp.app;
      cookie = await loginAdmin(app);
    });

    afterEach(async () => {
      if (app) await app.close();
      if (db) await db.close();
    });

    async function setzeBank(werte: Record<string, string>): Promise<void> {
      for (const [schluessel, wert] of Object.entries(werte)) {
        const res = await app.inject({
          method: "PUT",
          url: "/api/einstellungen",
          headers: { cookie },
          payload: { schluessel, wert },
        });
        expect(res.statusCode).toBe(200);
      }
    }

    it("Status ohne Konfiguration: konfiguriert=false mit Hinweisen", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/buchhaltung/bank/status",
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().konfiguriert).toBe(false);
      expect(String(res.json().hinweis ?? "").length).toBeGreaterThan(0);
    });

    it("Status unvollständige Konfiguration: konfiguriert=false mit Hinweisen", async () => {
      await setzeBank({ bank_url: "https://fints.invalid" });
      const res = await app.inject({
        method: "GET",
        url: "/api/buchhaltung/bank/status",
        headers: { cookie },
      });
      expect(res.json().konfiguriert).toBe(false);
    });

    it("Status mit vollständiger Konfiguration: konfiguriert=true", async () => {
      await setzeBank({
        bank_url: "https://fints.invalid",
        bank_blz: "12345678",
        bank_user: "test",
        bank_pin: "geheim",
      });
      const res = await app.inject({
        method: "GET",
        url: "/api/buchhaltung/bank/status",
        headers: { cookie },
      });
      expect(res.json().konfiguriert).toBe(true);
      expect(res.json().host).toBe("https://fints.invalid");
    });

    it("Bank-Import ohne Konfiguration => 409", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/buchhaltung/bank-import",
        headers: { cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(409);
    });

    it("Bank-Import mit Konfiguration, aber unerreichbarer Bank => 502 (ehrlicher Fehler, kein Fabricate)", async () => {
      await setzeBank({
        bank_url: "https://fints.invalid",
        bank_blz: "12345678",
        bank_user: "test",
        bank_pin: "geheim",
      });
      const res = await app.inject({
        method: "POST",
        url: "/api/buchhaltung/bank-import",
        headers: { cookie },
        payload: {},
      });
      expect(res.statusCode).toBe(502);
      expect(String(res.json().fehler ?? "")).toContain("Bankabruf fehlgeschlagen");
    }, 20_000);

    it("Bank-Import mit ungültigem Datum => 400", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/buchhaltung/bank-import",
        headers: { cookie },
        payload: { von: "23.12.2026" },
      });
      expect(res.statusCode).toBe(400);
    });
  });
});