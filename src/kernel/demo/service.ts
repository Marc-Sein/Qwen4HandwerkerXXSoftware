/**
 * Kernel — Demo-/Trainee-Modus (Nutzer-Wunsch 31.12.2026).
 *
 * Eine separate Demo-Datenbank, auf die die ganze App umschaltet, wenn der
 * Demo-Modus aktiv ist. Alles funktioniert normal (Kunden, Rechnungen, Kasse,
 * Mahnwesen …), aber es wird nichts Echtes gespeichert: alle Schreib-
 * Operationen gehen in die Demo-DB, die echte DB bleibt unangetastet.
 *
 * Die Demo-DB wird frisch aufgesetzt (Migrationen) und geimpft mit:
 *  - Demo-Anmeldedaten:      demo / demo
 *  - ein paar Beispieldaten (2 Demonstrations-Kunden)
 *  - Uebernahme aus der echten DB (nur Konsistenz, KEINE Geschaeftsdaten):
 *    Benutzer, Sitzungen, Firmendaten, Einstellungen — damit Anmeldung und
 *    Optik konsistent bleiben und der aktive Login erhalten bleibt.
 */
import { rm } from "node:fs/promises";
import type { Db } from "../db/driver.js";
import { nowIso } from "../db/driver.js";
import { createSqliteDb } from "../db/sqlite.js";
import { runMigrations, type Migration } from "../db/migrate.js";
import { legeBenutzerAn } from "../auth/service.js";
import { demoDbPfad } from "../pfade.js";

export interface DemoStatus {
  aktiv: boolean;
}

export interface DemoVerwaltung {
  status(): DemoStatus;
  aktiviere(): Promise<DemoStatus>;
  deaktiviere(): Promise<DemoStatus>;
  zuruecksetzen(): Promise<DemoStatus>;
  /**
   * Konto-gesteuerter Moduswechsel (Nutzer-Wunsch 31.12.2026): beim Anmelden
   * mit dem Demo-Konto direkt in den Demo-Modus wechseln; ein normaler Account
   * kehrt in die echte DB zurueck. So genuegt "ausloggen + als demo/demo
   * anmelden" — kein vorgelagertes Settings-Umschalten.
   */
  stelleAufKontoUm(name: string): Promise<DemoStatus>;
}

const DEMO_NAME = "demo";
const DEMO_PASSWORT = "demo";

export function schaffeDemoVerwaltung(opts: {
  realDb: Db;
  wechsle: (ziel: Db) => void;
  holeZiel: () => Db;
  migrationen: readonly Migration[];
}): DemoVerwaltung {
  let demoDb: Db | null = null;

  /** Demo-DB mit Trainee-Zugang + Beispieldaten + Konsistenz-Daten fuellen. */
  async function seed(db: Db): Promise<void> {
    const real = opts.realDb;
    // Benutzer + Sitzungen + Firmendaten + Einstellungen uebernehmen.
    const benutzer = await real.all<Record<string, unknown>>("SELECT * FROM benutzer");
    for (const b of benutzer) {
      await db.run(
        "INSERT OR IGNORE INTO benutzer (id, name, passwort_hash, rolle, aktiv, erstellt_am) VALUES (?, ?, ?, ?, ?, ?)",
        [b.id, b.name, b.passwort_hash, b.rolle, b.aktiv, b.erstellt_am],
      );
    }
    const sitzungen = await real.all<Record<string, unknown>>("SELECT * FROM sitzung");
    for (const s of sitzungen) {
      await db.run(
        "INSERT OR IGNORE INTO sitzung (token, benutzer_id, erstellt_am, laeuft_ab, ultimo_zugriff_am) VALUES (?, ?, ?, ?, ?)",
        [s.token, s.benutzer_id, s.erstellt_am, s.laeuft_ab, s.ultimo_zugriff_am],
      );
    }
    const firma = await real.one<Record<string, unknown>>("SELECT * FROM firmendaten WHERE id = 1");
    if (firma) {
      await db.run(
        "INSERT OR IGNORE INTO firmendaten (id, name, strasse, plz, ort, telefon, email, steuer_nr, ust_id, bank, briefkopf_text, logo_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          firma.id, firma.name, firma.strasse, firma.plz, firma.ort, firma.telefon,
          firma.email, firma.steuer_nr, firma.ust_id, firma.bank, firma.briefkopf_text, firma.logo_ref,
        ],
      );
    }
    const einstellungen = await real.all<Record<string, unknown>>("SELECT * FROM einstellung");
    for (const e of einstellungen) {
      await db.run(
        "INSERT OR IGNORE INTO einstellung (schluessel, wert, geaendert_am) VALUES (?, ?, ?)",
        [e.schluessel, e.wert, e.geaendert_am],
      );
    }
    // Demo-Anmeldedaten (demo / demo).
    const vorhanden = await db.one<{ id: number }>("SELECT id FROM benutzer WHERE name = ?", [DEMO_NAME]);
    if (!vorhanden) {
      await legeBenutzerAn(db, { name: DEMO_NAME, passwort: DEMO_PASSWORT, rolle: "ADMIN" });
    }
    // Ein paar Beispieldaten, damit man sofort etwas tun kann.
    const kunden = await db.one<{ n: number | string }>("SELECT COUNT(*) AS n FROM kunde");
    if (Number(kunden?.n ?? 0) === 0) {
      await db.run(
        "INSERT INTO kunde (anrede, vorname, nachname, strasse, plz, ort, telefon, email, notizen, erstellt_am, erstellt_von) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ["Herr", "Max", "Mustermann", "Musterweg 1", "12345", "Berlin", "030 123456", "max@beispiel.de", "Trainingsdaten — Demo", nowIso(), DEMO_NAME],
      );
      await db.run(
        "INSERT INTO kunde (anrede, vorname, nachname, strasse, plz, ort, telefon, email, notizen, erstellt_am, erstellt_von) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ["", "", "Testbetrieb GmbH", "Industriestr. 10", "10115", "Berlin", "030 987654", "info@testbetrieb.de", "Trainingsdaten — Demo", nowIso(), DEMO_NAME],
      );
    }
  }

  async function demoAnlegen(): Promise<Db> {
    const db = createSqliteDb(demoDbPfad());
    await runMigrations(db, opts.migrationen);
    await seed(db);
    return db;
  }

  async function dateiLoeschen(): Promise<void> {
    const pfad = demoDbPfad();
    await Promise.all([
      rm(pfad, { force: true }),
      rm(`${pfad}-wal`, { force: true }),
      rm(`${pfad}-shm`, { force: true }),
    ]);
  }

  return {
    status(): DemoStatus {
      return { aktiv: opts.holeZiel() !== opts.realDb };
    },
    async aktiviere(): Promise<DemoStatus> {
      if (!demoDb) demoDb = await demoAnlegen();
      opts.wechsle(demoDb);
      return { aktiv: true };
    },
    async deaktiviere(): Promise<DemoStatus> {
      opts.wechsle(opts.realDb);
      return { aktiv: false };
    },
    async stelleAufKontoUm(name: string): Promise<DemoStatus> {
      const istDemo = name.trim().toLowerCase() === DEMO_NAME;
      const aktiv = opts.holeZiel() !== opts.realDb;
      if (istDemo && !aktiv) {
        if (!demoDb) demoDb = await demoAnlegen();
        opts.wechsle(demoDb);
        return { aktiv: true };
      }
      if (!istDemo && aktiv) {
        opts.wechsle(opts.realDb);
        return { aktiv: false };
      }
      return { aktiv };
    },
    async zuruecksetzen(): Promise<DemoStatus> {
      const warAktiv = opts.holeZiel() !== opts.realDb;
      if (demoDb) {
        await demoDb.close().catch(() => {});
        demoDb = null;
      }
      await dateiLoeschen();
      if (warAktiv) {
        demoDb = await demoAnlegen();
        opts.wechsle(demoDb);
      }
      return { aktiv: warAktiv };
    },
  };
}