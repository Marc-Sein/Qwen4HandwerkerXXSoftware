/**
 * Kernel — HTTP-Server (Fastify). Enthält: Health, Auth-Routen,
 * Einstellungs-Routen (Kernel-Dienst, Plan Kap. 3.1), Audit-Lesen,
 * sowie die Autoload-Registrierung der Module (Plan Kap. 3.3).
 */
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./db/driver.js";
import { nowIso, placeholders, placeholderAt } from "./db/driver.js";
import { logAudit, leseAuditLog } from "./audit/audit.js";
import { EventBus, startEventLoop } from "./events/bus.js";
import {
  login,
  loginOhnePasswort,
  logout,
  benutzerVonToken,
  SITZUNGS_COOKIE,
  type Benutzer,
} from "./auth/service.js";
import {
  holeFirmendaten,
  speichereFirmendaten,
  holeEinstellung,
  alleEinstellungen,
  speichereEinstellung,
  speichereEinstellungenBulk,
  type Firmendaten,
} from "./settings/service.js";
import { pruefeHinweise } from "./hinweise/service.js";
import {
  datenWurzel,
  datenOrdner,
  dbPfad,
  uploadsWurzel,
  backupWurzel,
  rechnungenWurzel,
  druckWurzel,
  logWurzel,
  tmpWurzel,
} from "./pfade.js";
import { pruefeNummernKontrolle } from "./numbering/kontrolle.js";
import type { HandwerkerModul, ModulKontext } from "./modules/modul.js";
import type { DemoVerwaltung } from "./demo/service.js";

const SIEBEN_TAGE_SEK = 7 * 24 * 60 * 60;

export interface BuildServerOptions {
  db: Db;
  module: readonly HandwerkerModul[];
  /** Demo-Verwaltung (optional): konto-gesteuerter Demo-Modus beim Login. */
  demo?: DemoVerwaltung;
}

export interface ServerErgebnis {
  app: FastifyInstance;
  events: EventBus;
}

export async function buildServer(opts: BuildServerOptions): Promise<ServerErgebnis> {
  const { db } = opts;
  // Log-Datei optional (Nutzer-Wunsch 29.12.2026: Logs gebuendelt im Log-Ordner
  // <DATEN_WURZEL>/logs). LOG_DATEI leer => Logs auf die Konsole (stdout).
  const logDatei = (process.env.LOG_DATEI ?? "").trim();
  const loggerBasis = { level: process.env.LOG_LEVEL ?? "info" };
  const app = Fastify(
    logDatei.length > 0
      ? { logger: { ...loggerBasis, transport: { target: "pino/file", options: { destination: logDatei, mkdir: true } } } }
      : { logger: loggerBasis },
  );
  await app.register(cookie);

  app.decorateRequest<Benutzer | null>("benutzer", null);

  const events = new EventBus();

  // ---- Auth-Hook für alle /api-Routen (außer Health + Login) ----
  app.addHook("preHandler", async (req, reply) => {
    if (!req.url.startsWith("/api/")) return;
    if (req.url === "/api/health" || req.url === "/api/auth/login" || req.url === "/api/auth/dev-login") return;

    const token = req.cookies[SITZUNGS_COOKIE] ?? "";
    // Bulletproof-Self-Heal (31.12.2026): Sitzung in BEIDEN DBs auflösen und das
    // Ziel auf das aufgelöste Konto umschalten. Eine alte Sitzung, ein Neustart
    // oder ein manueller Schalter können die App damit nicht mehr dauerhaft auf
    // der falschen DB halten — jede Anfrage leitet den Modus aus dem Konto ab.
    const benutzer = token.length > 0
      ? (opts.demo ? await opts.demo.holeBenutzerVonToken(token) : await benutzerVonToken(db, token))
      : null;
    if (!benutzer) {
      await reply.code(401).send({ fehler: "Nicht angemeldet" });
      return;
    }
    req.benutzer = benutzer;

    // Rollen-Gate (Plan Kap. 4.8): NUR_LESEN => nur lesende Operationen
    if (benutzer.rolle === "NUR_LESEN") {
      const schreibend = !["GET", "HEAD", "OPTIONS"].includes(req.method);
      if (schreibend && req.url !== "/api/auth/logout") {
        await reply.code(403).send({ fehler: "Rolle NUR_LESEN: Schreiboperation nicht erlaubt" });
      }
    }
  });

  // ---- Health (ohne Auth) ----
  app.get("/api/health", async () => ({ ok: true, dialect: db.dialect, zeit: new Date().toISOString() }));

  // ---- Auth-Routen ----
  // Dev-Modus (Nutzer-Entscheidung 28.12.2026): Passwort voruebergehend
  // entfallen — leere Felder loggen den ersten ADMIN ein. Vor dem Release
  // wieder Pflicht machen: `devOhnePasswort` auf false setzen bzw. die
  // min(1)-Constraints zurueckholen. Tests (NODE_ENV=test) behalten den
  // klassischen Pflicht-Check.
  const devOhnePasswort = process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test";
  const LoginSchema = devOhnePasswort
    ? z.object({
        name: z.string().max(80).optional(),
        passwort: z.string().max(200).optional(),
      })
    : z.object({
        name: z.string().min(1).max(80),
        passwort: z.string().min(1).max(200),
      });

  app.post("/api/auth/login", async (req, reply) => {
    const parsed = LoginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "Name und Passwort erforderlich" });
    }
    const name = parsed.data.name ?? "";
    const passwort = parsed.data.passwort ?? "";
    // Konto-gesteuerter Demo-Modus (Haertelung 31.12.2026): Wechsel VOR der
    // Validierung — das Demo-Konto existiert nur in der Demo-DB, der Login muss
    // also dort nachschlagen. Bei Fehler rueckgaengig: ein fehlgeschlagener
    // Login laesst die DB unveraendert. (Self-Heal fuer authentifizierten
    // Verkehr uebernimmt der Auth-Hook.)
    const zielVorher = opts.demo ? opts.demo.holeZiel() : null;
    if (opts.demo) await opts.demo.stelleAufKontoUm(name);
    const ergebnis =
      passwort.length > 0
        ? await login(db, name, passwort)
        : devOhnePasswort
          ? await loginOhnePasswort(db, name)
          : null;
    if (!ergebnis) {
      if (opts.demo && zielVorher && opts.demo.holeZiel() !== zielVorher) {
        opts.demo.wechsle(zielVorher);
      }
      return reply.code(401).send({ fehler: "Name oder Passwort falsch" });
    }
    // Ziel-DB passt jetzt zum angemeldeten Konto — kein weiterer Wechsel noetig.
    await logAudit(db, {
      benutzer: ergebnis.benutzer.name,
      aktion: "LOGIN",
      objekt: `benutzer:${ergebnis.benutzer.id}`,
    });
    reply.setCookie(SITZUNGS_COOKIE, ergebnis.token, {
      httpOnly: true,
      path: "/",
      sameSite: "lax",
      maxAge: SIEBEN_TAGE_SEK,
    });
    return { benutzer: ergebnis.benutzer };
  });

  // Dev-Login (nur ausserhalb Produktion): Browser-Smoke-Tests ohne
  // Passworteingabe — legt eine echte Sitzung fuer den ersten ADMIN an.
  if (process.env.NODE_ENV !== "production") {
    app.get("/api/auth/dev-login", async (req, reply) => {
      // Dev-Login loggt den ersten echten ADMIN ein -> echte DB (kein Demo-Konto).
      if (opts.demo) await opts.demo.deaktiviere();
      const zeile = await db.one<{ id: number; name: string; rolle: string }>(
        `SELECT id, name, rolle FROM benutzer WHERE rolle = 'ADMIN' ORDER BY id LIMIT 1`,
      );
      if (!zeile) return reply.code(404).send({ fehler: "Kein ADMIN-Benutzer vorhanden" });
      const token = randomBytes(32).toString("hex");
      const jetzt = nowIso();
      const ablauf = new Date(Date.now() + SIEBEN_TAGE_SEK * 1000).toISOString();
      await db.run(
        `INSERT INTO sitzung (token, benutzer_id, erstellt_am, laeuft_ab, ultimo_zugriff_am)
         VALUES (${placeholders(db.dialect, 5)})`,
        [token, zeile.id, jetzt, ablauf, jetzt],
      );
      await logAudit(db, {
        benutzer: zeile.name,
        aktion: "LOGIN",
        objekt: `benutzer:${zeile.id}`,
        detail: { dev: true },
      });
      reply.setCookie(SITZUNGS_COOKIE, token, {
        httpOnly: true,
        path: "/",
        sameSite: "lax",
        maxAge: SIEBEN_TAGE_SEK,
      });
      return { benutzer: { id: zeile.id, name: zeile.name, rolle: zeile.rolle, aktiv: 1 } };
    });
  }

  app.post("/api/auth/logout", async (req, reply) => {
    const token = req.cookies[SITZUNGS_COOKIE] ?? "";
    if (token.length > 0) {
      await logout(db, token);
      await logAudit(db, {
        benutzer: req.benutzer?.name ?? "unbekannt",
        aktion: "LOGOUT",
        objekt: req.benutzer ? `benutzer:${req.benutzer.id}` : "sitzung",
      });
    }
    reply.clearCookie(SITZUNGS_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/me", async (req) => req.benutzer);

  // Fachrolle setzen (ADMIN): BUERO = Büro/Verkauf, AUSSENDIENST = Techniker.
  app.put<{ Params: { id: string } }>("/api/auth/benutzer/:id/fachrolle", async (req, reply) => {
    if (req.benutzer?.rolle !== "ADMIN") return reply.code(403).send({ fehler: "Nur ADMIN" });
    const body = (req.body ?? {}) as { fachrolle?: string };
    if (!["BUERO", "AUSSENDIENST"].includes(body.fachrolle ?? "")) return reply.code(400).send({ fehler: "fachrolle muss BUERO oder AUSSENDIENST sein" });
    await db.run(`UPDATE benutzer SET fachrolle = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`, [body.fachrolle, Number(req.params.id)]);
    return { ok: true };
  });

  app.get("/api/auth/benutzer", async () => db.all("SELECT id, name, rolle, fachrolle, aktiv FROM benutzer ORDER BY id"));

  // ---- Demo-/Trainee-Modus (konto-gesteuert, Haertelung 31.12.2026) ----
  // Der Auth-Hook gilt automatisch fuer alle /api/-Routen — nur Angemeldete
  // schalten. Das Ziel-DB folgt dem angemeldeten Konto (Self-Heal im Auth-Hook):
  // demo/demo => Demo-DB, alle anderen Konten => echte DB.
  if (opts.demo) {
    const demo = opts.demo;
    app.get("/api/demo", async () => demo.status());
    app.post("/api/demo", async (req) => {
      const koerper = (req.body ?? {}) as { aktiv?: boolean };
      if (koerper.aktiv) return demo.aktiviere();
      return demo.deaktiviere();
    });
    app.post("/api/demo/zuruecksetzen", async () => demo.zuruecksetzen());
  }

  // ---- Einstellungen & Firmendaten (Kernel-Dienst) ----
  app.get("/api/einstellungen/firma", async () => holeFirmendaten(db));

  app.put("/api/einstellungen/firma", async (req, reply) => {
    const parsed = z
      .object({
        name: z.string().max(120).optional(),
        strasse: z.string().max(120).optional(),
        plz: z.string().max(10).optional(),
        ort: z.string().max(80).optional(),
        telefon: z.string().max(40).optional(),
        email: z.string().max(120).optional(),
        steuer_nr: z.string().max(40).optional(),
        ust_id: z.string().max(40).optional(),
        bank: z.string().max(200).optional(),
        briefkopf_text: z.string().max(2000).optional(),
        logo_ref: z.string().max(200).optional(),
        kleinunternehmer: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "Ungültige Felder" });
    }
    const aktuell = await holeFirmendaten(db);
    const gemischt: Firmendaten = { ...aktuell, ...entferneUndefinierten(parsed.data) };
    const gespeichert = await speichereFirmendaten(db, gemischt);
    await logAudit(db, {
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "FIRMENDATEN_AENDERN",
      objekt: "firmendaten:1",
      detail: parsed.data,
    });
    return gespeichert;
  });

  app.get("/api/einstellungen", async () => alleEinstellungen(db));

  // Aufgelöste Ordnerpfade: zeigt im Frontend, WO genau alle Dateien liegen
  // (Daten-Wurzel = ENV DATEN_WURZEL, auf dem NAS .../handwerkpro). Leere
  // Einstellungen fallen auf die Standard-Ordner unter der Wurzel zurueck.
  app.get("/api/einstellungen/ordner", async () => ({
    wurzel: datenWurzel(),
    daten: datenOrdner(),
    datenbank: dbPfad(),
    uploads: uploadsWurzel(),
    backups: backupWurzel(await holeEinstellung(db, "backup_dir")),
    rechnungen: rechnungenWurzel(await holeEinstellung(db, "rechnung_ordner")),
    drucksachen: druckWurzel(await holeEinstellung(db, "druck_ordner")),
    logs: logWurzel(),
    tmp: tmpWurzel(),
  }));

  app.put("/api/einstellungen", async (req, reply) => {
    const parsed = z
      .object({ schluessel: z.string().min(1).max(80), wert: z.string().max(2000) })
      .safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "schluessel und wert erforderlich" });
    }
    await speichereEinstellung(db, parsed.data.schluessel, parsed.data.wert);
    await logAudit(db, {
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "EINSTELLUNG_AENDERN",
      objekt: `einstellung:${parsed.data.schluessel}`,
      detail: { wert: parsed.data.wert },
    });
    return { ok: true };
  });

  // Mehrere Einstellungen auf einmal (Settings-Formular im Frontend).
  app.put("/api/einstellungen/bulk", async (req, reply) => {
    const parsed = z.object({ werte: z.record(z.string(), z.string()) }).safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "werte: Objekt mit String-Werten erforderlich" });
    }
    await speichereEinstellungenBulk(db, parsed.data.werte);
    await logAudit(db, {
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "EINSTELLUNGEN_BULK_AENDERN",
      objekt: `einstellungen:${Object.keys(parsed.data.werte).join(",")}`,
    });
    return { ok: true, geschluesselt: Object.keys(parsed.data.werte).length };
  });

  // ---- Hinweise / Erinnerungs-Loop ----
  app.get("/api/hinweise", async () => pruefeHinweise(db));

  app.post("/api/hinweise/pruefen", async (req, reply) => {
    if (req.benutzer?.rolle !== "ADMIN") {
      return reply.code(403).send({ fehler: "Nur für Administratoren" });
    }
    const hinweise = await pruefeHinweise(db);
    await logAudit(db, {
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "HINWEISE_GEPRUEFT",
      objekt: `hinweise:${hinweise.length}`,
    });
    return hinweise;
  });

  // ---- Audit-Log lesen (nur ADMIN) ----
  app.get("/api/audit", async (req, reply) => {
    if (req.benutzer?.rolle !== "ADMIN") {
      return reply.code(403).send({ fehler: "Nur für Administratoren" });
    }
    return leseAuditLog(db, 200);
  });

  // ---- Nummern-Kontrolle (Jahreswechsel, Plan Kap. 14) ----
  // Lesende Konsistenzpruefung der Nummernvergabe (Rechnung + Angebot +
  // Kontingent). Behebung läuft ueber die Rechnung-Modul-Endpunkte.
  app.get("/api/nummern/kontrolle", async () => pruefeNummernKontrolle(db));

  // ---- PWA-Frontend: statische Dateien aus public/ (Hash-Routing, kein Fallback noetig) ----
  const publicOrdner = fileURLToPath(new URL("../../public/", import.meta.url));
  const MIME: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/manifest+json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
  };
  app.get("/*", async (req, reply) => {
    const url = req.url.split("?")[0] ?? "/";
    if (url.startsWith("/api/")) return reply.code(404).send({ fehler: "Unbekannter API-Pfad" });
    const relativ = url === "/" ? "index.html" : url.replace(/^\/+/, "");
    const safe = relativ.replaceAll("..", "");
    const datei = join(publicOrdner, safe);
    if (!datei.startsWith(publicOrdner)) return reply.code(404).send({ fehler: "Nicht gefunden" });
    try {
      const inhalt = await readFile(datei);
      const ext = safe.slice(safe.lastIndexOf(".")).toLowerCase();
      return reply
        .header("content-type", MIME[ext] ?? "application/octet-stream")
        // HTML, JS (inkl. sw.js) UND CSS immer frisch, damit Farb-/PWA-Updates
        // sofort greifen; alles andere 5 Minuten cachen.
        .header(
          "cache-control",
          ext === ".html" || ext === ".js" || ext === ".css" || ext === ".mjs"
            ? "no-cache"
            : "public, max-age=300",
        )
        .send(inhalt);
    } catch {
      return reply.code(404).send({ fehler: "Nicht gefunden" });
    }
  });

  // ---- Module autoloaden (Plan Kap. 3.3; Feature-Flag pro Modul) ----
  const ctx: ModulKontext = {
    db,
    logAudit: (eintrag) => logAudit(db, eintrag),
    events,
    einstellung: (schluessel) => holeEinstellung(db, schluessel),
  };
  for (const modul of opts.module) {
    const flag = await holeEinstellung(db, `modul.${modul.manifest.name}.aktiv`);
    if (flag === "0") {
      app.log.info({ modul: modul.manifest.name }, "Modul deaktiviert (Feature-Flag)");
      continue;
    }
    await modul.register(app, ctx);
    app.log.info({ modul: modul.manifest.name, version: modul.manifest.version }, "Modul geladen");
  }

  app.setErrorHandler((err, req, reply) => {
    req.log.error(err);
    if (!reply.sent) {
      // Ehrliche Statuscodes: Fastify-Werfer (z. B. kaputtes JSON => 400)
      // behalten ihren Code; echte interne Fehler (kein statusCode) bleiben 500.
      const roh = (err as { statusCode?: unknown }).statusCode;
      const code = Number.isInteger(roh) ? (roh as number) : 500;
      const meldung =
        code === 500 ? "Interner Serverfehler" : String((err as Error).message ?? "Fehler");
      void reply.code(code).send({ fehler: meldung });
    }
  });

  return { app, events };
}

function entferneUndefinierten<T extends object>(obj: T): Partial<T> {
  const ergebnis: Record<string, unknown> = {};
  for (const [key, wert] of Object.entries(obj)) {
    if (wert !== undefined) ergebnis[key] = wert;
  }
  return ergebnis as Partial<T>;
}

export { startEventLoop };
