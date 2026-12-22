/**
 * Modul "Kunden" (Phase 1, Plan Kap. 4.8): Stammdaten mit Suche.
 * - GET  /api/kunden[?q=…]   — Liste/Suche (Name, Ort)
 * - GET  /api/kunden/:id     — Eintrag
 * - POST /api/kunden         — anlegen (ADMIN; Event KundeAngelegt über Outbox)
 * - PUT  /api/kunden/:id     — ändern (ADMIN)
 * Jede Anlage/Änderung landet im Audit-Log.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { enqueueEvent, EVENTS } from "../../kernel/events/bus.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import manifest from "./module.json" with { type: "json" };
import { name as migrationName, sql as migrationSql } from "./migrations/0001_kunden.js";

const KundeBasisSchema = z.object({
  anrede: z.string().max(20).optional(),
  vorname: z.string().max(80).optional(),
  nachname: z.string().min(1).max(80),
  strasse: z.string().max(120).optional(),
  hsnummer: z.string().max(20).optional(),
  plz: z.string().max(10).optional(),
  ort: z.string().max(80).optional(),
  telefon: z.string().max(40).optional(),
  email: z.string().max(120).optional(),
  notizen: z.string().max(2000).optional(),
});

const KundeSchema = KundeBasisSchema.transform((k) => ({
  anrede: k.anrede ?? "",
  vorname: k.vorname ?? "",
  nachname: k.nachname,
  strasse: k.strasse ?? "",
  hsnummer: k.hsnummer ?? "",
  plz: k.plz ?? "",
  ort: k.ort ?? "",
  telefon: k.telefon ?? "",
  email: k.email ?? "",
  notizen: k.notizen ?? "",
}));

const KundeAendernSchema = KundeBasisSchema.partial();

interface KundeZeile {
  id: number;
  anrede: string;
  vorname: string;
  nachname: string;
  strasse: string;
  hsnummer: string;
  plz: string;
  ort: string;
  telefon: string;
  email: string;
  notizen: string;
  erstellt_am: string;
  erstellt_von: string;
}

const AUSWAHL =
  "id, anrede, vorname, nachname, strasse, hsnummer, plz, ort, telefon, email, notizen, erstellt_am, erstellt_von";

function vollName(k: KundeZeile): string {
  return [k.anrede, k.vorname, k.nachname].filter((t) => t.length > 0).join(" ").trim();
}

export function registerKundenModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit } = ctx;

  // ---- Liste / Suche ----
  app.get("/api/kunden", async (req, reply) => {
    const q = typeof (req.query as { q?: string }).q === "string" ? (req.query as { q: string }).q.trim() : "";
    if (q.length > 0) {
      const like = `%${q.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
      return db.all<KundeZeile>(
        `SELECT ${AUSWAHL} FROM kunde
         WHERE nachname LIKE ${placeholders(db.dialect, 1)} ESCAPE '\\'
            OR vorname LIKE ${placeholders(db.dialect, 1)} ESCAPE '\\'
            OR ort LIKE ${placeholders(db.dialect, 1)} ESCAPE '\\'
         ORDER BY nachname, vorname
         LIMIT 200`,
        [like, like, like],
      );
    }
    return db.all<KundeZeile>(`SELECT ${AUSWAHL} FROM kunde ORDER BY nachname, vorname LIMIT 200`);
  });

  // ---- Einzel-Eintrag ----
  app.get<{ Params: { id: string } }>("/api/kunden/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const kunde = await db.one<KundeZeile>(
      `SELECT ${AUSWAHL} FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!kunde) return reply.code(404).send({ fehler: "Kunde nicht gefunden" });
    return kunde;
  });

  // ---- Anlegen (ADMIN) ----
  app.post("/api/kunden", async (req, reply) => {
    const parsed = KundeSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        fehler: "Pflichtangaben fehlen/ungültig (nachname erforderlich)",
        details: parsed.error.issues.map((i) => ({ feld: i.path.join("."), fehler: i.message })),
      });
    }
    const k = parsed.data;
    const wer = req.benutzer?.name ?? "unbekannt";

    const id = await db.transaction(async (tx) => {
      // RETURNING id funktioniert auf SQLite (>= 3.35) und PostgreSQL alike.
      const inserted = await tx.one<{ id: number }>(
        `INSERT INTO kunde (anrede, vorname, nachname, strasse, hsnummer, plz, ort, telefon, email, notizen, erstellt_am, erstellt_von)
         VALUES (${placeholders(db.dialect, 12)})
         RETURNING id`,
        [
          k.anrede, k.vorname, k.nachname, k.strasse, k.hsnummer, k.plz, k.ort,
          k.telefon, k.email, k.notizen, nowIso(), wer,
        ],
      );
      const neueId = inserted?.id ?? 0;
      // Transactional-Outbox: Event im selben Transaktionsschritt (Plan Kap. 3.1)
      await enqueueEvent(tx, EVENTS.KUNDEN_ANGELEGT, {
        kundeId: neueId,
        name: vollName(zeileAusKunde(neueId, k)),
      });
      return neueId;
    });

    await logAudit({
      benutzer: wer,
      aktion: "KUNDEN_ANLEGEN",
      objekt: `kunde:${id}`,
      detail: { vorname: k.vorname, nachname: k.nachname, ort: k.ort },
    });
    return reply.code(201).send({ id });
  });

  // ---- Ändern (ADMIN) ----
  app.put<{ Params: { id: string } }>("/api/kunden/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const vorhanden = await db.one<{ id: number }>(
      `SELECT id FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Kunde nicht gefunden" });

    const parsed = KundeAendernSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      return reply.code(400).send({
        fehler: "Mindestens ein zu änderndes Feld erforderlich",
        details: parsed.success ? [] : parsed.error.issues.map((i) => ({ feld: i.path.join("."), fehler: i.message })),
      });
    }

    const felder = Object.keys(parsed.data) as (keyof typeof parsed.data)[];
    const assignments: string[] = [];
    const params: unknown[] = [];
    for (const feld of felder) {
      assignments.push(`${feld} = ${placeholderAt(db.dialect, params.length + 1)}`);
      params.push(parsed.data[feld] ?? "");
    }
    params.push(id);
    await db.run(
      `UPDATE kunde SET ${assignments.join(", ")} WHERE id = ${placeholderAt(db.dialect, params.length)}`,
      params,
    );

    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "KUNDEN_AENDERN",
      objekt: `kunde:${id}`,
      detail: parsed.data,
    });
    return { id };
  });
}

/** Hilfsfunktion für das Event-Payload (vollständiger Name aus Rohdaten). */
function zeileAusKunde(
  id: number,
  k: ReturnType<typeof KundeSchema.parse>,
): KundeZeile {
  return { ...k, id, erstellt_am: "", erstellt_von: "" };
}

export const kundenModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [{ name: migrationName, sql: migrationSql }],
  register: registerKundenModul,
};
