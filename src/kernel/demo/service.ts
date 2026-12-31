/**
 * Kernel — Demo-/Trainee-Modus (Nutzer-Wunsch 31.12.2026, HAERTLUNG 31.12.2026).
 *
 * INVARIANTE (bulletproof): **Das angemeldete Konto bestimmt die Datenbank.**
 *   - Anmeldung mit dem Demo-Konto (demo/demo)  =>  Demo-DB
 *   - Alle anderen Konten                       =>  echte DB
 *
 * Durchgesetzt wird das nicht nur beim Login, sondern bei JEDEM authentifizierten
 * Anfrage (Auth-Hook in server.ts -> holeBenutzerVonToken). Damit kann weder eine
 * alte Sitzung, noch ein Server-Neustart, noch ein manueller Schalter die App
 * dauerhaft auf der falschen DB halten — die naechste Anfrage leitet den Modus
 * aus dem Konto neu ab. Das ist die Bulletproof-Garantie gegen Vermischung.
 *
 * Sitzungen werden in BEIDEN Datenbanken aufgelöst: eine Sitzung, die waehrend
 * aktiv war, die andere DB gerade die Ziel war, wird trotzdem gefunden (keine
 * falschen 401er, kein erzwungener Re-Login).
 *
 * KEINE VERMISCHUNG: Geschaeftsdaten (Kunden, Rechnungen, Kasse, Mahnwesen, …)
 * leben immer nur in GENAU einer DB. Nur Identitaets-/Konsistenzdaten — Benutzer,
 * Sitzungen, Firmendaten, Einstellungen — werden bei jedem Wechsel in die Demo-DB
 * von echt nach demo gespiegelt (idempotent, INSERT OR IGNORE), damit Anmeldung
 * und Optik konsistent bleiben. Die Spieglung laeuft nur echt -> demo, nie
 * demo -> echt: Geschaeftsdaten der Demo landen nie in der echten DB.
 *
 * Die Demo-DB wird frisch aufgesetzt (Migrationen) und geimpft mit:
 *  - Demo-Anmeldedaten:      demo / demo
 *  - ein paar Beispieldaten (2 Demonstrations-Kunden) — nur wenn leer
 *  - Konsistenz-Daten aus der echten DB (Benutzer, Sitzungen, Firmendaten,
 *    Einstellungen).
 */
import { rm } from "node:fs/promises";
import type { Db } from "../db/driver.js";
import { nowIso } from "../db/driver.js";
import { createSqliteDb } from "../db/sqlite.js";
import { runMigrations, type Migration } from "../db/migrate.js";
import { benutzerVonToken, legeBenutzerAn, type Benutzer } from "../auth/service.js";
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
   * Konto-gesteuerter Moduswechsel: Demo-Konto => Demo-DB, alle anderen Konten
   * => echte DB. Wird beim Login (vor der Validierung — das Demo-Konto existiert
   * nur in der Demo-DB) und bei jeder Anfrage (Auth-Hook, Self-Heal) aufgerufen.
   */
  stelleAufKontoUm(name: string): Promise<DemoStatus>;
  /** Aktuelles Ziel-DB (fuer den Login-Handler: Rueckweg bei fehlgeschlagenem Login). */
  holeZiel(): Db;
  /** Ziel-DB direkt setzen (Rueckweg bei fehlgeschlagenem Login). */
  wechsle(ziel: Db): void;
  /**
   * Robuste Sitzung_Auflösung (bulletproof): zuerst das aktuelle Ziel, dann die
   * andere DB. Nach erfolgreicher Auflösung wird das Ziel auf das Konto
   * umgeschaltet — jede Anfrage heilt damit die DB selbst.
   */
  holeBenutzerVonToken(token: string): Promise<Benutzer | null>;
  /** Demo-DB-Schliessen (Tests / Sauberes-Abschalten). */
  schliessen(): Promise<void>;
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

  /** Demo-DB holen oder anlegen (Migrationen idempotent; OHNE Seed). */
  async function holeDemoDb(): Promise<Db> {
    if (!demoDb) {
      demoDb = createSqliteDb(demoDbPfad());
      await runMigrations(demoDb, opts.migrationen);
    }
    return demoDb;
  }

  /**
   * Identitaets-/Konsistenzdaten echt -> demo spiegeln (idempotent).
   * Laeuft bei jedem echten Wechsel in die Demo-DB — so koennen alle echten
   * Benutzer sich auch in der Demo anmelden und die Optik bleibt gleich.
   */
  async function syncKonsistenz(db: Db): Promise<void> {
    const real = opts.realDb;
    // Upserts (nicht INSERT OR IGNORE): geänderte Passwörter/Einstellungen
    // müssen in die Demo-DB durchfließen. Demo-DB ist immer SQLite.
    const benutzer = await real.all<Record<string, unknown>>("SELECT * FROM benutzer");
    for (const b of benutzer) {
      await db.run(
        "INSERT INTO benutzer (id, name, passwort_hash, rolle, aktiv, erstellt_am) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, passwort_hash = excluded.passwort_hash, rolle = excluded.rolle, aktiv = excluded.aktiv, erstellt_am = excluded.erstellt_am",
        [b.id, b.name, b.passwort_hash, b.rolle, b.aktiv, b.erstellt_am],
      );
    }
    const sitzungen = await real.all<Record<string, unknown>>("SELECT * FROM sitzung");
    for (const s of sitzungen) {
      await db.run(
        "INSERT INTO sitzung (token, benutzer_id, erstellt_am, laeuft_ab, ultimo_zugriff_am) VALUES (?, ?, ?, ?, ?) ON CONFLICT (token) DO UPDATE SET benutzer_id = excluded.benutzer_id, erstellt_am = excluded.erstellt_am, laeuft_ab = excluded.laeuft_ab, ultimo_zugriff_am = excluded.ultimo_zugriff_am",
        [s.token, s.benutzer_id, s.erstellt_am, s.laeuft_ab, s.ultimo_zugriff_am],
      );
    }
    const firma = await real.one<Record<string, unknown>>("SELECT * FROM firmendaten WHERE id = 1");
    if (firma) {
      await db.run(
        "INSERT INTO firmendaten (id, name, strasse, plz, ort, telefon, email, steuer_nr, ust_id, bank, briefkopf_text, logo_ref, kleinunternehmer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, strasse = excluded.strasse, plz = excluded.plz, ort = excluded.ort, telefon = excluded.telefon, email = excluded.email, steuer_nr = excluded.steuer_nr, ust_id = excluded.ust_id, bank = excluded.bank, briefkopf_text = excluded.briefkopf_text, logo_ref = excluded.logo_ref, kleinunternehmer = excluded.kleinunternehmer",
        [
          firma.id, firma.name, firma.strasse, firma.plz, firma.ort, firma.telefon,
          firma.email, firma.steuer_nr, firma.ust_id, firma.bank, firma.briefkopf_text, firma.logo_ref,
          firma.kleinunternehmer ?? 0,
        ],
      );
    }
    const einstellungen = await real.all<Record<string, unknown>>("SELECT * FROM einstellung");
    for (const e of einstellungen) {
      await db.run(
        "INSERT INTO einstellung (schluessel, wert, geaendert_am) VALUES (?, ?, ?) ON CONFLICT (schluessel) DO UPDATE SET wert = excluded.wert, geaendert_am = excluded.geaendert_am",
        [e.schluessel, e.wert, e.geaendert_am],
      );
    }
    // Demo-Konto existiert NUR in der Demo-DB (nicht in der echten Benutzerliste).
    const vorhanden = await db.one<{ id: number }>("SELECT id FROM benutzer WHERE name = ?", [DEMO_NAME]);
    if (!vorhanden) {
      await legeBenutzerAn(db, { name: DEMO_NAME, passwort: DEMO_PASSWORT, rolle: "ADMIN" });
    }
  }

  /** Beispieldaten — nur wenn die Demo-DB leer ist (frisch zurueckgesetzt). */
  async function seedBeispiele(db: Db): Promise<void> {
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

  async function dateiLoeschen(): Promise<void> {
    const pfad = demoDbPfad();
    await Promise.all([
      rm(pfad, { force: true }),
      rm(`${pfad}-wal`, { force: true }),
      rm(`${pfad}-shm`, { force: true }),
    ]);
  }

  /** Wechsel in die Demo-DB: holen/anlegen + Konsistenz spiegeln + Beispiele. */
  async function wechselZuDmo(): Promise<DemoStatus> {
    const db = await holeDemoDb();
    await syncKonsistenz(db);
    await seedBeispiele(db);
    opts.wechsle(db);
    return { aktiv: true };
  }

  async function stelleAufKontoUmImpl(name: string): Promise<DemoStatus> {
    const istDemo = name.trim().toLowerCase() === DEMO_NAME;
    const aktiv = opts.holeZiel() !== opts.realDb;
    // Auch bei schon aktiver Demo-DB immer neu synchronisieren (Änderungen
    // in der echten DB müssen durchfließen).
    if (istDemo) return wechselZuDmo();
    if (aktiv) {
      opts.wechsle(opts.realDb);
      return { aktiv: false };
    }
    return { aktiv };
  }

  async function holeBenutzerVonTokenImpl(token: string): Promise<Benutzer | null> {
    if (!token) return null;
    // 1) Aktuelles Ziel.
    let benutzer = await benutzerVonToken(opts.holeZiel(), token);
    // 2) Andere DB — die Sitzung kann waehrenddessen in der anderen angelegt
    //    worden sein (sonst faelschliches 401 und erzwungener Re-Login).
    if (!benutzer) {
      const andereDb = opts.holeZiel() === opts.realDb ? await holeDemoDb() : opts.realDb;
      benutzer = await benutzerVonToken(andereDb, token);
    }
    // 3) Self-Heal: Ziel passt zum aufgelösten Konto.
    if (benutzer) await stelleAufKontoUmImpl(benutzer.name);
    return benutzer;
  }

  return {
    status(): DemoStatus {
      return { aktiv: opts.holeZiel() !== opts.realDb };
    },
    async aktiviere(): Promise<DemoStatus> {
      return wechselZuDmo();
    },
    async deaktiviere(): Promise<DemoStatus> {
      opts.wechsle(opts.realDb);
      return { aktiv: false };
    },
    async zuruecksetzen(): Promise<DemoStatus> {
      const warAktiv = opts.holeZiel() !== opts.realDb;
      if (demoDb) {
        await demoDb.close().catch(() => {});
        demoDb = null;
      }
      await dateiLoeschen();
      if (warAktiv) return wechselZuDmo();
      return { aktiv: false };
    },
    stelleAufKontoUm(name: string): Promise<DemoStatus> {
      return stelleAufKontoUmImpl(name);
    },
    holeZiel(): Db {
      return opts.holeZiel();
    },
    wechsle(ziel: Db): void {
      opts.wechsle(ziel);
    },
    holeBenutzerVonToken(token: string): Promise<Benutzer | null> {
      return holeBenutzerVonTokenImpl(token);
    },
    async schliessen(): Promise<void> {
      if (demoDb) {
        await demoDb.close().catch(() => {});
        demoDb = null;
      }
    },
  };
}