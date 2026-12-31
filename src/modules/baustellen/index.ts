/**
 * Modul "Baustellen" — CRUD + Verknüpfung mit Terminen.
 * - GET    /api/baustellen[?kundeId=]            — Liste mit Termin-/Rechnungs-Anzahl
 * - POST   /api/baustellen                      — anlegen (kundeId Pflicht)
 * - PUT    /api/baustellen/:id                 — ändern
 * - DELETE /api/baustellen/:id                — löschen (Verknüpfungen gehen mit)
 * - POST   /api/baustellen/:id/termine         — Termin verknüpfen { terminId }
 * - DELETE /api/baustellen/:id/termine/:terminId — Verknüpfung lösen
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { nowIso, placeholders, placeholderAt } from "../../kernel/db/driver.js";
import manifest from "./module.json" with { type: "json" };
import * as m0001 from "./migrations/0001_baustellen.js";

const BaustelleSchema = z.object({
  kundeId: z.number().int().positive(),
  name: z.string().min(1).max(200),
  strasse: z.string().max(200).optional(),
  plz: z.string().max(20).optional(),
  ort: z.string().max(100).optional(),
  notiz: z.string().max(2000).optional(),
});

const AenderungSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  strasse: z.string().max(200).optional(),
  plz: z.string().max(20).optional(),
  ort: z.string().max(100).optional(),
  notiz: z.string().max(2000).optional(),
});

export function registerBaustellenModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db } = ctx;

  app.get("/api/baustellen", async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const kundeId = Number(q.kundeId);
    const where = Number.isFinite(kundeId) && kundeId > 0 ? `WHERE b.kunde_id = ${placeholderAt(db.dialect, 1)}` : "";
    return db.all(
      `SELECT b.id, b.kunde_id, b.name, b.strasse, b.plz, b.ort, b.notiz, b.erstellt_am,
         (SELECT COUNT(*) FROM termin_baustelle tb WHERE tb.baustelle_id = b.id) AS termin_anzahl,
         (SELECT COUNT(DISTINCT r.id) FROM rechnung_termin rt
            JOIN termin_baustelle tb ON tb.termin_id = rt.termin_id
            JOIN rechnung r ON r.id = rt.rechnung_id
            WHERE tb.baustelle_id = b.id) AS rechnung_anzahl
       FROM baustelle b ${where} ORDER BY b.name`,
      Number.isFinite(kundeId) && kundeId > 0 ? [kundeId] : [],
    );
  });

  app.post("/api/baustellen", async (req, reply) => {
    const parsed = BaustelleSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ fehler: "Ungültige Angaben" });
    const e = parsed.data;
    const kunde = await db.one<{ id: number }>(`SELECT id FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`, [e.kundeId]);
    if (!kunde) return reply.code(400).send({ fehler: `Kunde ${e.kundeId} existiert nicht` });
    const inserted = await db.one<{ id: number }>(
      `INSERT INTO baustelle (kunde_id, name, strasse, plz, ort, notiz, erstellt_von, erstellt_am)
       VALUES (${placeholders(db.dialect, 8)}) RETURNING id`,
      [e.kundeId, e.name, e.strasse ?? "", e.plz ?? "", e.ort ?? "", e.notiz ?? "", req.benutzer?.name ?? "unbekannt", nowIso()],
    );
    return reply.code(201).send({ id: inserted?.id ?? 0 });
  });

  app.put<{ Params: { id: string } }>("/api/baustellen/:id", async (req, reply) => {
    const parsed = AenderungSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ fehler: "Ungültige Angaben" });
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return reply.code(400).send({ fehler: "Ungültige ID" });
    const sets: string[] = [];
    const vals: unknown[] = [];
    for (const [k, v] of Object.entries(parsed.data)) {
      if (v !== undefined) { sets.push(`${k} = ${placeholderAt(db.dialect, vals.length + 1)}`); vals.push(v); }
    }
    if (sets.length === 0) return reply.code(400).send({ fehler: "Keine Felder zum Ändern" });
    vals.push(id);
    await db.run(`UPDATE baustelle SET ${sets.join(", ")} WHERE id = ${placeholderAt(db.dialect, vals.length)}`, vals);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/baustellen/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return reply.code(400).send({ fehler: "Ungültige ID" });
    await db.run(`DELETE FROM termin_baustelle WHERE baustelle_id = ${placeholders(db.dialect, 1)}`, [id]);
    await db.run(`DELETE FROM baustelle WHERE id = ${placeholders(db.dialect, 1)}`, [id]);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/baustellen/:id/termine", async (req, reply) => {
    const parsed = z.object({ terminId: z.number().int().positive() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ fehler: "Ungültige Angaben" });
    const baustelleId = Number(req.params.id);
    const termin = await db.one<{ id: number }>(`SELECT id FROM termin WHERE id = ${placeholders(db.dialect, 1)}`, [parsed.data.terminId]);
    if (!termin) return reply.code(400).send({ fehler: `Termin ${parsed.data.terminId} existiert nicht` });
    await db.run(
      `INSERT INTO termin_baustelle (termin_id, baustelle_id) VALUES (${placeholders(db.dialect, 2)}) ON CONFLICT DO NOTHING`,
      [parsed.data.terminId, baustelleId],
    );
    return { ok: true };
  });

  app.delete<{ Params: { id: string; terminId: string } }>("/api/baustellen/:id/termine/:terminId", async (req) => {
    await db.run(
      `DELETE FROM termin_baustelle WHERE baustelle_id = ${placeholderAt(db.dialect, 1)} AND termin_id = ${placeholderAt(db.dialect, 2)}`,
      [Number(req.params.id), Number(req.params.terminId)],
    );
    return { ok: true };
  });
}

export const baustellenModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [{ name: m0001.name, sql: m0001.sql }],
  register: registerBaustellenModul,
};
