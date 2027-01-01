/**
 * Idempotenz-Tests: Rund-Trip (Speichern => Treffer) und die
 * Aufräum-Logik (Schluessel aelter als 30 Tage verschwinden).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { Db } from "../src/kernel/db/driver";
import { placeholderAt } from "../src/kernel/db/driver";
import {
  idempotenzTreffer,
  idempotenzSpeichern,
  idempotenzAufraeumen,
} from "../src/kernel/idempotenz";
import { createTestDb } from "./helpers";

describe("Idempotenz-Schluessel", () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  afterEach(async () => {
    if (db) await db.close();
  });

  it("Speichern + Treffer: die gespeicherte Antwort kommt zurueck", async () => {
    await idempotenzSpeichern(db, "schluessel-1", 201, { id: 42 });
    const treffer = await idempotenzTreffer(db, "schluessel-1");
    expect(treffer?.status).toBe(201);
    expect(treffer?.antwort).toEqual({ id: 42 });
    expect(await idempotenzTreffer(db, "unbekannt")).toBeNull();
  });

  it("Doppel-Speichern desselben Schlüssels laeuft ins Leere (ON CONFLICT)", async () => {
    await idempotenzSpeichern(db, "dup", 201, { id: 1 });
    await idempotenzSpeichern(db, "dup", 201, { id: 2 });
    const treffer = await idempotenzTreffer(db, "dup");
    expect(treffer?.antwort).toEqual({ id: 1 });
  });

  it("Aufraeumen: Schluessel aelter als 30 Tage verschwinden, frische bleiben", async () => {
    await idempotenzSpeichern(db, "alt", 201, { id: 1 });
    await db.run(
      `UPDATE idempotenz_schluessel SET erstellt_am = ${placeholderAt(db.dialect, 1)} WHERE schluessel = ${placeholderAt(db.dialect, 2)}`,
      [new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString(), "alt"],
    );
    await idempotenzSpeichern(db, "neu", 201, { id: 2 });

    await idempotenzAufraeumen(db);

    expect(await idempotenzTreffer(db, "alt")).toBeNull();
    expect(await idempotenzTreffer(db, "neu")).not.toBeNull();
  });
});