/**
 * Modul "Notizen" (AUSBAU-PLAN Phase 1) — Routen fuer den Zettel.
 *
 * - GET   /api/notizen[?kundeId=&erledigt=0|1]  — Liste (offene zuerst)
 * - POST  /api/notizen                          — Notiz anlegen
 * - PATCH /api/notizen/:id                      — aendern / erledigen
 * - DELETE /api/notizen/:id                     — loeschen
 *
 *-rollen: Schreiben nur fuer ADMIN (globale Regel in server.ts); NUR_LESEN
 * liest. Kunde-Bezug ist optional; das Faelligkeitsdatum treibt das
 * Dashboard ("Heute faellig").
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import manifest from "./module.json" with { type: "json" };
import * as m0001 from "./migrations/0001_notizen.js";

const AnlegenSchema = z.object({
  text: z.string().min(1).max(2000),
  kundeId: z.coerce.number().int().positive().nullable().optional(),
  datum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

const AendernSchema = z.object({
  text: z.string().min(1).max(2000).optional(),
  kundeId: z.coerce.number().int().positive().nullable().optional(),
  datum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  erledigt: z.union([z.literal(0), z.literal(1)]).optional(),
});

export function registerNotizenModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db } = ctx;

  app.get("/api/notizen", async (req) => {
    const q = req.query as { kundeId?: string; erledigt?: string };
    const bedingungen: string[] = [];
    const parameter: Array<number | string> = [];
    if (q.kundeId !== undefined && q.kundeId !== "") {
      bedingungen.push(`n.kunde_id = ${placeholderAt(db.dialect, parameter.length + 1)}`);
      parameter.push(Number(q.kundeId));
    }
    if (q.erledigt !== undefined && q.erledigt !== "") {
      bedingungen.push(`n.erledigt = ${placeholderAt(db.dialect, parameter.length + 1)}`);
      parameter.push(Number(q.erledigt));
    }
    const where = bedingungen.length > 0 ? `WHERE ${bedingungen.join(" AND ")}` : "";
    return db.all(
      `SELECT n.id, n.text, n.kunde_id, n.datum, n.erledigt, n.erstellt_von, n.erstellt_am,
              k.vorname, k.nachname
       FROM notiz n LEFT JOIN kunde k ON k.id = n.kunde_id
       ${where}
       ORDER BY n.erledigt ASC, n.datum IS NULL, n.datum ASC, n.id DESC`,
      parameter,
    );
  });

  app.post("/api/notizen", async (req, reply) => {
    const parsed = AnlegenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "Text erforderlich (max. 2000 Zeichen)." });
    }
    const a = parsed.data;
    const wer = req.benutzer?.name ?? "unbekannt";
    const inserted = await db.one<{ id: number }>(
      `INSERT INTO notiz (text, kunde_id, datum, erledigt, erstellt_von, erstellt_am)
       VALUES (${placeholders(db.dialect, 6)}) RETURNING id`,
      [a.text, a.kundeId ?? null, a.datum ?? null, 0, wer, nowIso()],
    );
    return { id: inserted?.id ?? 0, meldung: "Notiz angelegt." };
  });

  app.patch("/api/notizen/:id", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungueltige ID" });
    }
    const parsed = AendernSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "Mindestens ein Feld aendern." });
    }
    const a = parsed.data;
    const felder: Array<[string, unknown]> = [];
    if (a.text !== undefined) felder.push(["text", a.text]);
    if (a.kundeId !== undefined) felder.push(["kunde_id", a.kundeId]);
    if (a.datum !== undefined) felder.push(["datum", a.datum]);
    if (a.erledigt !== undefined) felder.push(["erledigt", a.erledigt]);
    if (felder.length === 0) {
      return reply.code(400).send({ fehler: "Mindestens ein Feld aendern." });
    }
    for (const [spalte, wert] of felder) {
      await db.run(
        `UPDATE notiz SET ${spalte} = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
        [wert, id],
      );
    }
    return { id, meldung: "Notiz aktualisiert." };
  });

  app.delete("/api/notizen/:id", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungueltige ID" });
    }
    await db.run(`DELETE FROM notiz WHERE id = ${placeholderAt(db.dialect, 1)}`, [id]);
    return { id, meldung: "Notiz geloescht." };
  });
}

export const notizenModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [{ name: m0001.name, sql: m0001.sql }],
  register: registerNotizenModul,
};