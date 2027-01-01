/**
 * Modul "Kontakte" (AUSBAU-PLAN Phase 2) — Geschaeftskontakte-Kartei.
 *
 * - GET    /api/kontakte[?q=]           — Liste mit Suche (firma/person/telefon/ort)
 * - POST   /api/kontakte                — Karte anlegen (manuell, ohne Foto)
 * - GET    /api/kontakte/:id           — Einzelkarte
 * - PATCH  /api/kontakte/:id           — Karte aendern
 * - DELETE /api/kontakte/:id           — Karte loeschen
 * - POST   /api/kontakte/:id/foto      — Foto als Base64 speichern (Handy-Kamera)
 * - GET    /api/kontakte/:id/foto      — Foto als Bild ausliefern
 *
 * Bewusst getrennt vom Kundenstamm (Nutzer-Entscheidung 29.12.2026):
 * Vertreter, Industrie-Ansprechpartner, Transportunternehmen, Kollegen.
 */
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import { datenOrdner, uploadsWurzel } from "../../kernel/pfade.js";
import manifest from "./module.json" with { type: "json" };
import * as m0001 from "./migrations/0001_kontakte.js";
import * as m0002 from "./migrations/0002_kontakte_referenz.js";

const KartenSchema = z.object({
  firma: z.string().max(200).optional(),
  person: z.string().max(200).optional(),
  telefon: z.string().max(100).optional(),
  email: z.string().max(200).optional(),
  strasse: z.string().max(200).optional(),
  plz: z.string().max(20).optional(),
  ort: z.string().max(100).optional(),
  notiz: z.string().max(2000).optional(),
  /** Lieferanten-Kundennummer / Vertragsnummer (Freitext). */
  referenz: z.string().max(500).optional(),
});

const FotoSchema = z.object({
  /** Data-URL oder reines Base64 (JPEG/PNG/WebP). */
  daten: z.string().min(8),
});

function fotoVerzeichnis(): string {
  return path.join(uploadsWurzel(), "kontakte");
}

export function registerKontakteModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db } = ctx;

  app.get("/api/kontakte", async (req) => {
    const q = req.query as { q?: string };
    const suche = (q.q ?? "").trim();
    if (!suche) {
      return db.all(
        `SELECT id, firma, person, telefon, email, strasse, plz, ort, notiz, referenz, foto_path, erstellt_am
         FROM kontaktkarte ORDER BY firma ASC, person ASC`,
      );
    }
    const like = `%${suche}%`;
    return db.all(
      `SELECT id, firma, person, telefon, email, strasse, plz, ort, notiz, referenz, foto_path, erstellt_am
       FROM kontaktkarte
       WHERE firma LIKE ${placeholderAt(db.dialect, 1)}
          OR person LIKE ${placeholderAt(db.dialect, 2)}
          OR telefon LIKE ${placeholderAt(db.dialect, 3)}
          OR ort LIKE ${placeholderAt(db.dialect, 4)}
       ORDER BY firma ASC, person ASC`,
      [like, like, like, like],
    );
  });

  app.post("/api/kontakte", async (req, reply) => {
    const parsed = KartenSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ fehler: "Ungueltige Daten." });
    const a = parsed.data;
    if (!a.firma?.trim() && !a.person?.trim()) {
      return reply.code(400).send({ fehler: "Firma oder Person erforderlich." });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    const inserted = await db.one<{ id: number }>(
      `INSERT INTO kontaktkarte (firma, person, telefon, email, strasse, plz, ort, notiz, referenz, erstellt_von, erstellt_am)
       VALUES (${placeholders(db.dialect, 11)}) RETURNING id`,
      [
        a.firma ?? "", a.person ?? "", a.telefon ?? "", a.email ?? "",
        a.strasse ?? "", a.plz ?? "", a.ort ?? "", a.notiz ?? "", a.referenz ?? "", wer, nowIso(),
      ],
    );
    return { id: inserted?.id ?? 0, meldung: "Karte angelegt." };
  });

  app.get("/api/kontakte/:id", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ fehler: "Ungueltige ID" });
    const karte = await db.one<Record<string, unknown>>(
      `SELECT id, firma, person, telefon, email, strasse, plz, ort, notiz, referenz, foto_path, erstellt_am
       FROM kontaktkarte WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [id],
    );
    if (!karte) return reply.code(404).send({ fehler: "Karte nicht gefunden." });
    return karte;
  });

  app.patch("/api/kontakte/:id", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ fehler: "Ungueltige ID" });
    const parsed = KartenSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ fehler: "Ungueltige Daten." });
    const a = parsed.data;
    const felder: Array<[string, unknown]> = [];
    for (const [schluessel, spalte] of [
      ["firma", "firma"],
      ["person", "person"],
      ["telefon", "telefon"],
      ["email", "email"],
      ["strasse", "strasse"],
      ["plz", "plz"],
      ["ort", "ort"],
      ["notiz", "notiz"],
      ["referenz", "referenz"],
    ] as Array<[keyof typeof a, string]>) {
      const wert = a[schluessel];
      if (wert !== undefined) felder.push([spalte, wert]);
    }
    if (felder.length === 0) return reply.code(400).send({ fehler: "Mindestens ein Feld aendern." });
    for (const [spalte, wert] of felder) {
      await db.run(
        `UPDATE kontaktkarte SET ${spalte} = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
        [wert, id],
      );
    }
    return { id, meldung: "Karte aktualisiert." };
  });

  app.delete("/api/kontakte/:id", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ fehler: "Ungueltige ID" });
    await db.run(`DELETE FROM kontaktkarte WHERE id = ${placeholderAt(db.dialect, 1)}`, [id]);
    return { id, meldung: "Karte geloescht." };
  });

  app.post("/api/kontakte/:id/foto", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ fehler: "Ungueltige ID" });
    const parsed = FotoSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ fehler: "Foto-Daten fehlen." });
    let base64 = parsed.data.daten;
    let ext = "jpg";
    const m = /^data:image\/(jpeg|png|webp);base64,/.exec(base64);
    if (m) {
      const art = m[1] ?? "";
      ext = art === "jpeg" ? "jpg" : art || "jpg";
      base64 = base64.slice(m[0].length);
    }
    let puffer: Buffer;
    try {
      puffer = Buffer.from(base64, "base64");
    } catch {
      return reply.code(400).send({ fehler: "Foto konnte nicht gelesen werden." });
    }
    if (puffer.length === 0 || puffer.length > 8 * 1024 * 1024) {
      return reply.code(400).send({ fehler: "Foto leer oder zu gross (max. 8 MB)." });
    }
    const name = `karte-${id}-${randomUUID().slice(0, 8)}.${ext}`;
    await mkdir(fotoVerzeichnis(), { recursive: true });
    await writeFile(path.join(fotoVerzeichnis(), name), puffer);
    const rel = `uploads/kontakte/${name}`;
    await db.run(
      `UPDATE kontaktkarte SET foto_path = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
      [rel, id],
    );
    return { id, foto_path: rel, meldung: "Foto gespeichert." };
  });

  app.get("/api/kontakte/:id/foto", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ fehler: "Ungueltige ID" });
    const karte = await db.one<{ foto_path: string }>(
      `SELECT foto_path FROM kontaktkarte WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [id],
    );
    const rel = String(karte?.foto_path ?? "").trim();
    if (!rel) return reply.code(404).send({ fehler: "Kein Foto hinterlegt." });
    try {
      const puffer = await readFile(path.join(datenOrdner(), rel));
      const ext = path.extname(rel).replace(".", "");
      const typ = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
      return reply.header("content-type", typ).send(puffer);
    } catch {
      return reply.code(404).send({ fehler: "Fotodatei fehlt." });
    }
  });

  // OCR (AUSBAU-PLAN 2.4): Text aus dem Visitenkarten-Foto lesen
  // (tesseract.js, lokal auf dem Server; Modus ueber die Einstellungen
  // `ocr_modus` = aus | lokal).
  app.post("/api/kontakte/:id/ocr", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ fehler: "Ungueltige ID" });
    const karte = await db.one<{ foto_path: string }>(
      `SELECT foto_path FROM kontaktkarte WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [id],
    );
    const rel = String(karte?.foto_path ?? "").trim();
    if (!rel) return reply.code(404).send({ fehler: "Kein Foto hinterlegt." });
    const modus = (await ctx.einstellung("ocr_modus")).trim() || "lokal";
    if (modus === "aus") {
      return reply.code(400).send({ fehler: "OCR ist in den Einstellungen abgeschaltet (ocr_modus)." });
    }
    let puffer: Buffer;
    try {
      puffer = await readFile(path.join(datenOrdner(), rel));
    } catch {
      return reply.code(404).send({ fehler: "Fotodatei fehlt." });
    }
    try {
      const { createWorker } = await import("tesseract.js");
      // Sprachdaten lokal (public/lang/deu.traineddata.gz) statt CDN-Download —
      // OCR funktioniert auch ohne Internet am NAS.
      const worker = await createWorker("deu", undefined, {
        langPath: path.join(process.cwd(), "public", "lang"),
      });
      try {
        const resultat = await worker.recognize(puffer);
        return { id, text: String(resultat.data?.text ?? "").trim() };
      } finally {
        await worker.terminate();
      }
    } catch (err) {
      const meldung = err instanceof Error ? err.message : "unbekannt";
      return reply.code(502).send({ fehler: `OCR fehlgeschlagen: ${meldung}` });
    }
  });
}

export const kontakteModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [
    { name: m0001.name, sql: m0001.sql },
    { name: m0002.name, sql: m0002.sql },
  ],
  register: registerKontakteModul,
};