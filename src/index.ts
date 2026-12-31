/**
 * HandwerksPro — Einstiegspunkt (Produktion & Entwicklung).
 * Reihenfolge: DB öffnen → Migrationen → Admin-Seed (falls leer) →
 * Server bauen → Event-Loop starten → lauschen.
 */
import { createDb } from "./kernel/db/index.js";
import { schaffWechselDb } from "./kernel/db/wechsel.js";
import { schaffeDemoVerwaltung } from "./kernel/demo/service.js";
import { runMigrations } from "./kernel/db/migrate.js";
import * as kernel0001 from "./kernel/migrations/0001_kernel.js";
import * as kernel0002 from "./kernel/migrations/0002_kernel_firmendaten_kleinunternehmer.js";
import * as kernel0003 from "./kernel/migrations/0003_plz_verzeichnis.js";
import { kundenModul } from "./modules/kunden/index.js";
import { kalenderModul } from "./modules/kalender/index.js";
import { rechnungModul } from "./modules/rechnung/index.js";
import { buchungModul } from "./modules/buchhaltung/index.js";
import { mahnwesenModul, pruefeMahnfaellig } from "./modules/mahnwesen/index.js";
import { exportModul } from "./modules/export/index.js";
import { druckModul } from "./modules/druck/index.js";
import { kiModul } from "./modules/ki/index.js";
import { emailModul } from "./modules/email/index.js";
import { dashboardModul } from "./modules/dashboard/index.js";
import { kassenbuchModul } from "./modules/kassenbuch/index.js";
import { kasseModul } from "./modules/kasse/index.js";
import { lagerModul } from "./modules/lager/index.js";
import { notizenModul } from "./modules/notizen/index.js";
import { kontakteModul } from "./modules/kontakte/index.js";
import { buildServer } from "./kernel/server.js";
import { startEventLoop } from "./kernel/events/bus.js";
import { legeBenutzerAn } from "./kernel/auth/service.js";
import { logAudit } from "./kernel/audit/audit.js";
import { holeEinstellung, seedAusUmgebung } from "./kernel/settings/service.js";
import type { HandwerkerModul } from "./kernel/modules/modul.js";

// Mahnwesen vor dem Dashboard: seine Migration ergaenzt das rechnung-Schema.
const moduleListe: readonly HandwerkerModul[] = [
  kundenModul,
  kalenderModul,
  rechnungModul,
  buchungModul,
  mahnwesenModul,
  exportModul,
  druckModul,
  kiModul,
  emailModul,
  dashboardModul,
  kassenbuchModul,
  kasseModul,
  lagerModul,
  notizenModul,
  kontakteModul,
];

export async function main(): Promise<void> {
  const realDb = await createDb({
    databaseUrl: process.env.DATABASE_URL,
    sqlitePath: process.env.SQLITE_PATH,
  });

  const migrationen = [
    { name: kernel0001.name, sql: kernel0001.sql },
    { name: kernel0002.name, sql: kernel0002.sql },
    { name: kernel0003.name, sql: kernel0003.sql },
    ...moduleListe.flatMap((m) => m.migrationen.map((mig) => ({ ...mig }))),
  ];
  const angewendet = await runMigrations(realDb, migrationen);
  if (angewendet.length > 0) {
    console.log(`Migrationen angewendet: ${angewendet.join(", ")}`);
  }

  // .env → DB (einmalig): vorhandene Umgebungswerte in die DB uebernehmen,
  // NUR fuer Schluessel ohne vorhandenen DB-Wert. Ab hier ist die DB die
  // EINZIGE Wahrheit — Einstellungen werden nur noch aus der DB gelesen und
  // im Live-Betrieb keine .env-Werte mehr benutzt.
  await seedAusUmgebung(realDb);

  // Admin-Seed: nur wenn noch keine Benutzer existieren und ADMIN_PASS gesetzt ist.
  const count = await realDb.one<{ n: number | string }>("SELECT COUNT(*) AS n FROM benutzer");
  const adminPass = process.env.ADMIN_PASS?.trim() ?? "";
  // PG liefert COUNT(*) als bigint-String ("0") — Number() macht den Check
  // fuer beide Dialekte korrekt.
  if (Number(count?.n ?? 0) === 0 && adminPass.length > 0) {
    const user = await legeBenutzerAn(realDb, {
      name: process.env.ADMIN_NAME?.trim() || "admin",
      passwort: adminPass,
    });
    await logAudit(realDb, {
      benutzer: "SYSTEM",
      aktion: "ADMIN_ANGELEGT",
      objekt: `benutzer:${user.id}`,
    });
    console.log(`Admin "${user.name}" wurde angelegt.`);
  }

  // Demo-/Trainee-Modus (Nutzer-Wunsch 31.12.2026): Umschaltbare DB. Alle Module
  // erhalten `db` (Delegator); bei Demo-aktiv wechseln sie zur Demo-DB, ohne
  // dass ein Modul geaendert werden muss. Die echte DB bleibt unangetastet.
  const db = schaffWechselDb(realDb);
  const demo = schaffeDemoVerwaltung({
    realDb,
    wechsle: (ziel) => db.wechsle(ziel),
    holeZiel: () => db.holeZiel(),
    migrationen,
  });

  // Demo-Verwaltung mitgeben: das Login wechselt konto-gesteuer selbst thaetig
  // (demo/demo -> Demo-Modus, normaler Account -> echte DB). Kein Settings-Schritt.
  const { app, events } = await buildServer({ db, module: moduleListe, demo });

  // Demo-Modus-Routen (der Auth-Hook gilt automatisch fuer alle /api/-Routen).
  app.get("/api/demo", async () => demo.status());
  app.post("/api/demo", async (req) => {
    const koerper = (req.body ?? {}) as { aktiv?: boolean };
    if (koerper.aktiv) return demo.aktiviere();
    return demo.deaktiviere();
  });
  app.post("/api/demo/zuruecksetzen", async () => demo.zuruecksetzen());

  startEventLoop(db, events, 5000);

  // Mahn-Scan (1-Monats-Regel, Plan Kap. 4.6): alle 15 Minuten, gesteuert
  // ueber die Einstellung erinnerung_mahn_auto (Default an). Der Scan meldet
  // mahnfaellige Rechnungen per Event; das Mahnwesen-Modul erzeugt daraus
  // die Vorschlaege.
  const mahnScan = async (): Promise<void> => {
    try {
      const auto = ((await holeEinstellung(db, "erinnerung_mahn_auto")).trim() || "1") === "1";
      if (!auto) return;
      await pruefeMahnfaellig(db, events);
    } catch (err) {
      console.error("Mahn-Scan fehlgeschlagen:", err);
    }
  };
  mahnScan();
  setInterval(mahnScan, 15 * 60 * 1000);

  const port = Number(process.env.PORT ?? "3000");
  const host = process.env.HOST ?? "0.0.0.0";
  await app.listen({ port, host });
  console.log(`HandwerksPro läuft auf http://${host}:${port} (DB: ${db.dialect})`);
}

// Nur direkt gestartet (nicht importiert, z. B. von Tests) ausführen.
const direktGestartet =
  process.argv[1] !== undefined &&
  /index\.(ts|js)$/.test(process.argv[1]);
if (direktGestartet) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
