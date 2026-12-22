/** Nummern-Service-Tests (Schritt 12.2.1–12.2.3 + Jahreswechsel/Atomicity). */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import { createTestDb } from "./helpers";
import { naechsteNummer } from "../src/kernel/numbering/service";

describe("Nummern-Service (Kernel)", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.close();
  });

  it("vergibt fortlaufende Nummern je Jahr (Format Präfix-Jahr-Lfd)", async () => {
    await db.transaction(async (tx) => {
      const erste = await naechsteNummer(tx, 2026, "HN");
      const zweite = await naechsteNummer(tx, 2026, "HN");
      expect(erste.nummer).toBe("HN-2026-00001");
      expect(erste.laufnummer).toBe(1);
      expect(zweite.nummer).toBe("HN-2026-00002");
      expect(zweite.laufnummer).toBe(2);
    });
  });

  it("Jahreswechsel: neues Jahr beginnt bei 1, Altes bleibt unverändert", async () => {
    await db.transaction(async (tx) => {
      await naechsteNummer(tx, 2026, "HN");
      await naechsteNummer(tx, 2026, "HN");
    });
    await db.transaction(async (tx) => {
      const neuesJahr = await naechsteNummer(tx, 2027, "HN");
      expect(neuesJahr.nummer).toBe("HN-2027-00001");
    });
    await db.transaction(async (tx) => {
      const altesJahr = await naechsteNummer(tx, 2026, "HN");
      expect(altesJahr.nummer).toBe("HN-2026-00003");
    });
  });

  it("Präfix ist frei konfigurierbar", async () => {
    await db.transaction(async (tx) => {
      const nr = await naechsteNummer(tx, 2026, "MUSTER");
      expect(nr.nummer).toBe("MUSTER-2026-00001");
    });
  });

  it("Rollback gibt die vergebene Nummer nicht verloren (Atomicity)", async () => {
    await db.transaction(async (tx) => {
      const nr = await naechsteNummer(tx, 2026, "HN");
      expect(nr.nummer).toBe("HN-2026-00001");
      throw new Error("Absichtlicher Rollback");
    }).catch(() => {
      /* erwartet */
    });

    await db.transaction(async (tx) => {
      const danach = await naechsteNummer(tx, 2026, "HN");
      expect(danach.nummer).toBe("HN-2026-00001");
    });
  });

  it("Lückenlosigkeit ist nicht erzwungen, aber der Zähler bleibt konsistent", async () => {
    // Bewusst nur eine von mehreren Nummern pro Jahr vergeben (Simulation
    // einer Korrektur/Gutschrift-Situation): der Zähler zählt trotzdem sauber.
    await db.transaction(async (tx) => {
      await naechsteNummer(tx, 2026, "HN");
      await naechsteNummer(tx, 2026, "HN");
      await naechsteNummer(tx, 2026, "HN");
    });
    const zeile = await db.one<{ letzte_nummer: number }>(
      "SELECT letzte_nummer FROM nummern_kontingent WHERE jahr = 2026",
    );
    expect(zeile?.letzte_nummer).toBe(3);
  });
});
