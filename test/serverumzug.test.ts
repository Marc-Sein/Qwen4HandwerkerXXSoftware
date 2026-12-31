/**
 * Serverumzug-Simulation (KASSENSYSTEM-PLAN Phase 5.1): Backup der
 * Kassen-DB (WAL-Checkpoint + Datei-Kopie, wie scripts/backup.ps1 fuer
 * SQLite) und Restore auf einen "neuen Server". Die Daten muessen intact
 * bleiben und die Kasse muss auf dem neuen Server weiterfunktionieren.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { createSqliteDb } from "../src/kernel/db/sqlite";
import { runMigrations } from "../src/kernel/db/migrate";
import { buildServer } from "../src/kernel/server";
import { legeBenutzerAn } from "../src/kernel/auth/service";
import * as kernel0001 from "../src/kernel/migrations/0001_kernel";
import * as kernel0002 from "../src/kernel/migrations/0002_kernel_firmendaten_kleinunternehmer";
import * as kernel0004 from "../src/kernel/migrations/0004_benutzer_fachrolle";
import { TEST_MODULE, TEST_PASSWORT, cookieAusAntwort } from "./helpers";

describe("Serverumzug-Simulation (Phase 5.1)", () => {
  it("Backup + Restore auf neuen Server => Daten intact, Kasse funktioniert weiter", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "handwerkspro-umzug-"));
    const quellDatei = path.join(tmpDir, "quell.sqlite");

    // ---- Alter Server: Datei-DB + App + ein abgeschlossener Verkauf ----
    const quellDb = createSqliteDb(quellDatei);
    await runMigrations(quellDb, [
      { name: kernel0001.name, sql: kernel0001.sql },
      { name: kernel0002.name, sql: kernel0002.sql },
      { name: kernel0004.name, sql: kernel0004.sql },
      ...TEST_MODULE.flatMap((m) => m.migrationen),
    ]);
    await legeBenutzerAn(quellDb, { name: "admin", passwort: TEST_PASSWORT });
    const quellApp = (await buildServer({ db: quellDb, module: [...TEST_MODULE] })).app;

    const loginRes = await quellApp.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "admin", passwort: TEST_PASSWORT },
    });
    expect(loginRes.statusCode).toBe(200);
    const quellCookie = cookieAusAntwort(loginRes);

    const saleRes = await quellApp.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie: quellCookie },
      payload: {
        positionen: [{ bezeichnung: "Alt-Server-Verkauf", menge: 1, einzelpreis: 25, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 29.75 }],
      },
    });
    expect(saleRes.statusCode).toBe(201);
    const saleId = (saleRes.json() as { id: number }).id;
    const slussRes = await quellApp.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${saleId}/abschliessen`,
      headers: { cookie: quellCookie },
      payload: {},
    });
    expect(slussRes.statusCode).toBe(200);

    await quellApp.close();
    // WAL-Checkpoint (wie scripts/backup.ps1), dann schliessen.
    await quellDb.run("PRAGMA wal_checkpoint(TRUNCATE)");
    await quellDb.close();

    // ---- Backup: Datei-Kopie (SQLite-Path von scripts/backup.ps1) ----
    const zielDatei = path.join(tmpDir, "ziel.sqlite");
    fs.copyFileSync(quellDatei, zielDatei);

    // ---- Neuer Server: Restore + App + neuer Verkauf ----
    const zielDb = createSqliteDb(zielDatei);
    const zielApp = (await buildServer({ db: zielDb, module: [...TEST_MODULE] })).app;

    const zielLogin = await zielApp.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { name: "admin", passwort: TEST_PASSWORT },
    });
    expect(zielLogin.statusCode).toBe(200);
    const zielCookie = cookieAusAntwort(zielLogin);

    // Der alte Verkauf ist auf dem neuen Server vorhanden (GoBD: kein Verlust).
    const altVorgang = await zielDb.one<{ status: string; brutto: number }>(
      "SELECT status, brutto FROM kasse_vorgang WHERE id = ?",
      [saleId],
    );
    expect(altVorgang?.status).toBe("ABGESCHLOSSEN");
    expect(Number(altVorgang?.brutto)).toBeCloseTo(29.75, 2);

    // Ein neuer Verkauf funktioniert auf dem neuen Server.
    const neuSale = await zielApp.inject({
      method: "POST",
      url: "/api/kasse/vorgang",
      headers: { cookie: zielCookie },
      payload: {
        positionen: [{ bezeichnung: "Neuer-Server-Verkauf", menge: 1, einzelpreis: 10, ustSatz: 19 }],
        zahlungen: [{ art: "BAR", betrag: 11.9 }],
      },
    });
    expect(neuSale.statusCode).toBe(201);
    const neuId = (neuSale.json() as { id: number }).id;
    const neuSluss = await zielApp.inject({
      method: "POST",
      url: `/api/kasse/vorgang/${neuId}/abschliessen`,
      headers: { cookie: zielCookie },
      payload: {},
    });
    expect(neuSluss.statusCode).toBe(200);

    // Beide Verkaeufe (alt + neu) sind in der DB.
    const vorgaenge = await zielDb.all<{ id: number }>("SELECT id FROM kasse_vorgang");
    expect(vorgaenge.length).toBe(2);

    await zielApp.close();
    await zielDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});