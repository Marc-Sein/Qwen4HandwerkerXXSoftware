/**
 * Modul "Lager" — Routen um den Lager-Service.
 *
 * - GET    /api/lager/artikel[?suche=&nurAktive=0]  — Artikel listen
 * - POST   /api/lager/artikel                       — Artikel anlegen
 * - GET    /api/lager/artikel/:id                   — Artikel-Details
 * - PUT    /api/lager/artikel/:id                   — Artikel ändern (aktiv=0 = archivieren)
 * - GET    /api/lager/artikel/:id/bewegungen        — Bestandsbewegungen
 * - POST   /api/lager/bewegung                      — Bewegung buchen (Eingang/Ausgang/Korrektur)
 * - GET    /api/lager/bewegungen[?artikelId=]       — Bewegungen listen
 * - GET    /api/lager/niedrig                       — Artikel unter Mindestbestand
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { EVENTS } from "../../kernel/events/bus.js";
import manifest from "./module.json" with { type: "json" };
import * as m0001 from "./migrations/0001_lager.js";
import * as m0002 from "./migrations/0002_lager_preise.js";
import * as m0003 from "./migrations/0003_lager_lieferant.js";
import * as m0004 from "./migrations/0004_lager_bestellungen.js";
import { nowIso, placeholders, placeholderAt } from "../../kernel/db/driver.js";
import {
  LagerFehler,
  aendereArtikel,
  bucheLagerBewegung,
  holeArtikel,
  holeBewegungen,
  holeNiedrigerBestand,
  legeArtikelAn,
  listeArtikeln,
  type BewegungTyp,
  type ReferenzTyp,
} from "./lager-service.js";

const UstSatzSchema = z.union([z.literal(0), z.literal(5), z.literal(7), z.literal(19)]);

const ArtikelSchema = z.object({
  sku: z.string().min(1).max(100),
  bezeichnung: z.string().min(1).max(200),
  beschreibung: z.string().max(2000).optional(),
  kategori: z.string().max(100).optional(),
  lieferant: z.string().max(200).optional(),
  verkaufspreis: z.number().min(0),
  ustSatz: UstSatzSchema,
  ekPreis: z.number().min(0).optional(),
  uvpPreis: z.number().min(0).optional(),
  mindestbestand: z.number().min(0).optional(),
  bestand: z.number().min(0).optional(),
});

const AenderungSchema = z.object({
  bezeichnung: z.string().min(1).max(200).optional(),
  beschreibung: z.string().max(2000).optional(),
  kategori: z.string().max(100).optional(),
  lieferant: z.string().max(200).optional(),
  verkaufspreis: z.number().min(0).optional(),
  ustSatz: UstSatzSchema.optional(),
  ekPreis: z.number().min(0).optional(),
  uvpPreis: z.number().min(0).optional(),
  mindestbestand: z.number().min(0).optional(),
  bestand: z.number().min(0).optional(),
  aktiv: z.union([z.literal(0), z.literal(1)]).optional(),
});

const BewegungSchema = z.object({
  artikel_id: z.number().int().positive(),
  typ: z.enum(["EINGANG", "AUSGANG", "KORREKTUR"]),
  menge: z.number(),
  grund: z.string().max(200).optional(),
  referenz_typ: z.enum(["", "KASSE", "RECHNUNG", "MANUELL"]).optional(),
  referenz_id: z.number().int().positive().nullable().optional(),
  notiz: z.string().max(2000).optional(),
});

export function registerLagerModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, events } = ctx;

  // ---- Automatik: Kassen-Verkauf => Bestand abbuchen (Plan 1.2/1.5) ----
  // Der Event traegt die Positionen; jede Position mit Artikel wird als
  // Warenausgang gebucht (Belegbezug Kasse). Ein Fehler bei einem Artikel
  // (z. B. archiviert) stoppt nicht die anderen — nur protokolliert.
  events.subscribe(EVENTS.KASSEN_VORGANG_ABGESCHLOSSEN, async (payload) => {
    const p = payload as {
      vorgangId?: unknown;
      benutzer?: unknown;
      storno?: boolean;
      positionen?: Array<{ artikelId?: number | null; bezeichnung?: string; menge?: number }>;
    };
    const vorgangId = Number(p?.vorgangId ?? 0);
    const istStorno = p?.storno === true;
    for (const pos of p?.positionen ?? []) {
      const artikelId = Number(pos.artikelId ?? 0);
      const menge = Math.abs(Number(pos.menge ?? 0));
      if (!Number.isFinite(artikelId) || artikelId <= 0) continue;
      if (!Number.isFinite(menge) || menge <= 0) continue;
      try {
        await bucheLagerBewegung(db, {
          artikelId,
          typ: istStorno ? "EINGANG" : "AUSGANG",
          menge,
          grund: istStorno ? "Kassen-Storno" : "Kassenverkauf",
          referenzTyp: "KASSE",
          referenzId: Number.isFinite(vorgangId) && vorgangId > 0 ? vorgangId : null,
          notiz: pos.bezeichnung ?? "",
          benutzer: typeof p?.benutzer === "string" && p.benutzer.length > 0 ? p.benutzer : "SYSTEM",
        });
      } catch (err) {
        app.log.warn(
          { err, artikelId, menge, istStorno },
          "Lager: Kassen-Buchung konnte nicht gebucht werden (Artikel archiviert?)",
        );
      }
    }
  });

  app.get("/api/lager/artikel", async (req) => {
    const query = req.query as Record<string, string | undefined>;
    const zahl = (v: string | undefined): number | undefined => {
      if (typeof v !== "string" || v.trim().length === 0) return undefined;
      const n = Number(v.trim().replace(",", "."));
      return Number.isFinite(n) ? n : undefined;
    };
    const text = (v: string | undefined): string | undefined =>
      typeof v === "string" && v.trim().length > 0 ? v : undefined;
    return listeArtikeln(db, {
      suche: text(query.suche),
      nurAktive: query.nurAktive !== "0",
      sku: text(query.sku),
      bezeichnung: text(query.bezeichnung),
      kategori: text(query.kategori),
      lieferant: text(query.lieferant),
      vkVon: zahl(query.vkVon),
      vkBis: zahl(query.vkBis),
      ekVon: zahl(query.ekVon),
      ekBis: zahl(query.ekBis),
      uvpVon: zahl(query.uvpVon),
      uvpBis: zahl(query.uvpBis),
      minVon: zahl(query.minVon),
      minBis: zahl(query.minBis),
      istVon: zahl(query.istVon),
      istBis: zahl(query.istBis),
      ust: query.ust !== undefined && query.ust !== "" ? zahl(query.ust) : undefined,
    });
  });

  app.post("/api/lager/artikel", async (req, reply) => {
    const parsed = ArtikelSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "sku, bezeichnung, verkaufspreis, ustSatz erforderlich" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    try {
      return reply.code(201).send(await legeArtikelAn(db, { ...parsed.data, benutzer: wer }));
    } catch (err) {
      if (err instanceof LagerFehler) return reply.code(400).send({ fehler: err.message });
      // Unique-Constraint (SKU doppelt)
      if (err instanceof Error && /unique/i.test(err.message)) {
        return reply.code(409).send({ fehler: `SKU "${parsed.data.sku}" existiert bereits` });
      }
      throw err;
    }
  });

  app.get<{ Params: { id: string } }>("/api/lager/artikel/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const artikel = await holeArtikel(db, id);
    if (!artikel) return reply.code(404).send({ fehler: "Artikel nicht gefunden" });
    return artikel;
  });

  app.put<{ Params: { id: string } }>("/api/lager/artikel/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const parsed = AenderungSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "mindestens ein Feld zum Aendern erforderlich" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    try {
      await aendereArtikel(db, id, parsed.data, wer);
      return { geaendert: true, id };
    } catch (err) {
      if (err instanceof LagerFehler) return reply.code(404).send({ fehler: err.message });
      throw err;
    }
  });

  app.get<{ Params: { id: string } }>("/api/lager/artikel/:id/bewegungen", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const artikel = await holeArtikel(db, id);
    if (!artikel) return reply.code(404).send({ fehler: "Artikel nicht gefunden" });
    return holeBewegungen(db, id);
  });

  app.post("/api/lager/bewegung", async (req, reply) => {
    const parsed = BewegungSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "artikel_id, typ (EINGANG/AUSGANG/KORREKTUR) und menge erforderlich" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    try {
      return reply.code(201).send(
        await bucheLagerBewegung(db, {
          artikelId: parsed.data.artikel_id,
          typ: parsed.data.typ as BewegungTyp,
          menge: parsed.data.menge,
          grund: parsed.data.grund,
          referenzTyp: (parsed.data.referenz_typ ?? "") as ReferenzTyp,
          referenzId: parsed.data.referenz_id ?? null,
          notiz: parsed.data.notiz,
          benutzer: wer,
        }),
      );
    } catch (err) {
      if (err instanceof LagerFehler) return reply.code(409).send({ fehler: err.message });
      throw err;
    }
  });

  app.get("/api/lager/bewegungen", async (req) => {
    const query = req.query as { artikelId?: string };
    const artikelId = Number(query.artikelId);
    if (Number.isInteger(artikelId) && artikelId > 0) {
      return holeBewegungen(db, artikelId);
    }
    return db.all(
      `SELECT b.id, b.artikel_id, a.bezeichnung, b.typ, b.menge, b.grund,
              b.referenz_typ, b.referenz_id, b.notiz, b.benutzer, b.erstellt_am
       FROM lager_bewegung b
       JOIN artikel a ON a.id = b.artikel_id
       ORDER BY b.id DESC
       LIMIT 500`,
    );
  });

  app.get("/api/lager/niedrig", async () => {
    return holeNiedrigerBestand(db);
  });

  // ---- Bestellungen ----
  // Auto-Nachbestellung: Artikel unter Mindestbestand, je Lieferant eine
  // Bestellung. Menge = Mindestbestand - Bestand (mind. 1). Kontakt-Kartei
  // wird per Firmenname gematcht (falls vorhanden).
  app.post("/api/lager/bestellungen/auto", async (req, reply) => {
    const niedrig = await db.all<{ id: number; lieferant: string; bestand: number; mindestbestand: number }>(
      "SELECT id, lieferant, bestand, mindestbestand FROM artikel WHERE aktiv = 1 AND bestand <= mindestbestand AND lieferant <> '' ORDER BY lieferant, bezeichnung",
    );
    if (niedrig.length === 0) return { erstellt: 0 };
    const gruppen = new Map<string, Array<{ id: number; menge: number }>>();
    for (const a of niedrig) {
      const menge = Math.max(1, Math.ceil(a.mindestbestand - a.bestand));
      const arr = gruppen.get(a.lieferant) ?? [];
      arr.push({ id: a.id, menge });
      gruppen.set(a.lieferant, arr);
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    let erstellt = 0;
    for (const [lieferant, positionen] of gruppen) {
      const kontakt = await db.one<{ id: number }>("SELECT id FROM kontaktkarte WHERE firma = ?", [lieferant]);
      const b = await db.one<{ id: number }>(
        `INSERT INTO bestellung (lieferant, kontakt_id, status, notiz, erstellt_von, erstellt_am)
         VALUES (${placeholders(db.dialect, 6)}) RETURNING id`,
        [lieferant, kontakt?.id ?? null, "OFFEN", "Auto-Nachbestellung (Mindestbestand)", wer, nowIso()],
      );
      if (b?.id) {
        for (const p of positionen) {
          await db.run(
            `INSERT INTO bestellung_position (bestellung_id, artikel_id, menge, eingang_menge) VALUES (${placeholders(db.dialect, 4)})`,
            [b.id, p.id, p.menge, 0],
          );
        }
        erstellt += 1;
      }
    }
    return { erstellt };
  });

  app.post("/api/lager/bestellungen", async (req, reply) => {
    const parsed = z.object({
      lieferant: z.string().min(1).max(200),
      notiz: z.string().max(2000).optional(),
      positionen: z.array(z.object({ artikelId: z.number().int().positive(), menge: z.number().positive() })).min(1),
    }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ fehler: "Ungültige Angaben" });
    const b = await db.one<{ id: number }>(
      `INSERT INTO bestellung (lieferant, kontakt_id, status, notiz, erstellt_von, erstellt_am)
       VALUES (${placeholders(db.dialect, 6)}) RETURNING id`,
      [parsed.data.lieferant, null, "OFFEN", parsed.data.notiz ?? "", req.benutzer?.name ?? "unbekannt", nowIso()],
    );
    for (const p of parsed.data.positionen) {
      await db.run(
        `INSERT INTO bestellung_position (bestellung_id, artikel_id, menge, eingang_menge) VALUES (${placeholders(db.dialect, 4)})`,
        [b?.id ?? 0, p.artikelId, p.menge, 0],
      );
    }
    return reply.code(201).send({ id: b?.id ?? 0 });
  });

  app.get("/api/lager/bestellungen", async () => {
    return db.all(
      `SELECT b.id, b.lieferant, b.kontakt_id, b.status, b.notiz, b.erstellt_am,
         (SELECT COUNT(*) FROM bestellung_position bp WHERE bp.bestellung_id = b.id) AS positionen,
         (SELECT COALESCE(SUM(bp.menge), 0) FROM bestellung_position bp WHERE bp.bestellung_id = b.id) AS gesamt_menge
       FROM bestellung b ORDER BY b.id DESC`,
    );
  });

  app.post<{ Params: { id: string } }>("/api/lager/bestellungen/:id/eingang", async (req, reply) => {
    const id = Number(req.params.id);
    const pos = await db.all<{ id: number; artikel_id: number; menge: number; eingang_menge: number }>(
      `SELECT id, artikel_id, menge, eingang_menge FROM bestellung_position WHERE bestellung_id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (pos.length === 0) return reply.code(404).send({ fehler: "Bestellung nicht gefunden" });
    const wer = req.benutzer?.name ?? "unbekannt";
    for (const p of pos) {
      const rest = p.menge - p.eingang_menge;
      if (rest <= 0) continue;
      await db.run(
        `INSERT INTO lager_bewegung (artikel_id, typ, menge, grund, referenz_typ, referenz_id, notiz, benutzer, erstellt_am)
         VALUES (${placeholders(db.dialect, 9)})`,
        [p.artikel_id, "EINGANG", rest, "Bestellungseingang", "MANUELL", id, "", wer, nowIso()],
      );
      await db.run(`UPDATE artikel SET bestand = bestand + ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`, [rest, p.artikel_id]);
      await db.run(`UPDATE bestellung_position SET eingang_menge = eingang_menge + ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`, [rest, p.id]);
    }
    await db.run(`UPDATE bestellung SET status = 'EINGEGANGEN' WHERE id = ${placeholders(db.dialect, 1)}`, [id]);
    return { ok: true };
  });
}

export const lagerModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [
    { name: m0001.name, sql: m0001.sql },
    { name: m0002.name, sql: m0002.sql },
    { name: m0003.name, sql: m0003.sql },
    { name: m0004.name, sql: m0004.sql },
  ],
  register: registerLagerModul,
};