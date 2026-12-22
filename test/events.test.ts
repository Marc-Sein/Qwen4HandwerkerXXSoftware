/** Event-Bus/Outbox-Tests (Schritt 12.1.4 + Transactional-Outbox, Plan Kap. 3.1). */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import { createTestDb } from "./helpers";
import { enqueueEvent, EventBus, EVENTS } from "../src/kernel/events/bus";

describe("Event-Bus mit Transactional-Outbox (Kernel)", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    await db.close();
  });

  it("Event überlebt nur mit seiner Transaktion (Rollback => nichts)", async () => {
    await db
      .transaction(async (tx) => {
        await enqueueEvent(tx, EVENTS.KUNDEN_ANGELEGT, { kundeId: 1 });
        throw new Error("Rollback");
      })
      .catch(() => {
        /* erwartet */
      });

    const rest = await db.all("SELECT id FROM outbox");
    expect(rest.length).toBe(0);
  });

  it("Event wird committed und per dispatchPending zugestellt + markiert", async () => {
    await db.transaction(async (tx) => {
      await enqueueEvent(tx, EVENTS.KUNDEN_ANGELEGT, { kundeId: 42, name: "Anton Müller" });
    });

    const bus = new EventBus();
    const erhalten: unknown[] = [];
    bus.subscribe(EVENTS.KUNDEN_ANGELEGT, (payload) => {
      erhalten.push(payload);
    });

    const stellen = await bus.dispatchPending(db);
    expect(stellen).toBe(1);
    expect(erhalten.length).toBe(1);
    expect((erhalten[0] as { kundeId: number }).kundeId).toBe(42);

    // Markierung: verarbeitet_am ist gesetzt, zweiter Durchlauf stellt nichts zu
    const offen = await db.all<{ verarbeitet_am: string | null }>(
      "SELECT verarbeitet_am FROM outbox",
    );
    expect(offen.length).toBe(1);
    expect(offen[0]?.verarbeitet_am).not.toBeNull();

    const erneut = await bus.dispatchPending(db);
    expect(erneut).toBe(0);
  });

  it("Unbekannte Event-Typen werden zugestellt und trotzdem markiert", async () => {
    await db.transaction(async (tx) => {
      await enqueueEvent(tx, "UnbekanntesEreignis", { x: 1 });
    });
    const bus = new EventBus();
    const stellen = await bus.dispatchPending(db);
    expect(stellen).toBe(1);
    const offen = await db.all<{ verarbeitet_am: string | null }>(
      "SELECT verarbeitet_am FROM outbox",
    );
    expect(offen[0]?.verarbeitet_am).not.toBeNull();
  });
});
