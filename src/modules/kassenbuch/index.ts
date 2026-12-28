/**
 * Modul "Kassenbuch" (Plan Kap. 14): Barzahlungen als eigenes Buchungsmodul.
 *
 *DESIGN-ENTSCHEIDUNG: Eigene Module, aber KEINE eigene Tabelle. Das Kassenbuch
 * soll Einnahmen/Ausgaben-Daten liefern, wenn kein Bank-Import da ist (der
 * Steuerberater-Bedarf aus dem Review-Memo 0.16.0 §5). Die Eintraege schreiben
 * in die gemeinsame "zahlung"-Tabelle mit quelle='KASSE' — damit sehen
 * Dashboard-Ergebnis-KPIs, Euer-Export und die Zahlungs-Zuordnung ("Wer hat
 * bezahlt?") Kasse-Eintraege ohne Sonderfall. Eine Quelle der Wahrheit.
 *
 * - GET    /api/kassenbuch?von=&bis=  — Eintraege + Perioden-Summe + Kassenstand
 * - POST   /api/kassenbuch            — Eintrag (betrag > 0 = Einnahme, < 0 = Ausgabe)
 * - DELETE /api/kassenbuch/:id        — nur Kasse-Eintraege ohne bestaetigte Zuordnung
 *
 * Das Rollen-Gate (NUR_LESEN => nur GET) kommt aus dem Kernel-PreHandler.
 * GoBD-Hinweis: Loeschen ist absichtlich eingeschraenkt (409 bei bestaetigter
 * Zuordnung); das Audit-Log (KASSE_EINTRAG_ANGELEGT / KASSE_EINTRAG_GELOESCHT)
 * bleibt die nachpruefbare Spur.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import manifest from "./module.json" with { type: "json" };

const NUR_DATUM = /^\d{4}-\d{2}-\d{2}$/;

/** Betrag als Zahl oder deutscher String ("178,50");Minus = Ausgabe. */
const BetragSchema = z
  .union([z.number(), z.string()])
  .transform((v) => (typeof v === "number" ? v : Number(String(v).trim().replace(",", "."))))
  .refine((n) => Number.isFinite(n) && n !== 0, {
    message: "betrag muss eine Zahl ungleich 0 sein (Minus = Ausgabe)",
  });

const EintragSchema = z.object({
  buchungsdatum: z.string().regex(NUR_DATUM),
  betrag: BetragSchema,
  empfaenger: z.string().max(200).optional(),
  zweck: z.string().max(500).optional(),
});

interface KasseZeile {
  id: number;
  buchungsdatum: string;
  empfaenger: string;
  zweck: string;
  betrag: number;
  erstellt_am: string;
  hatZuordnung: number;
}

function rund2(wert: number | string): number {
  // PG liefert SUM(numeric) als String — Number() normalisiert beide Dialekte.
  return Math.round(Number(wert) * 100) / 100;
}

export function registerKassenbuchModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit } = ctx;

  // ---- Liste + Summen ----
  app.get("/api/kassenbuch", async (req) => {
    const qs = req.query as { von?: string; bis?: string };
    const von = qs.von && NUR_DATUM.test(qs.von) ? qs.von : null;
    const bis = qs.bis && NUR_DATUM.test(qs.bis) ? qs.bis : null;

    // Dynamisches WHERE — jeder Placeholder-Index wird genau einmal
    // verwendet (SQLite-Parameter sind positional).
    const cond: string[] = ["z.quelle = 'KASSE'"];
    const params: unknown[] = [];
    if (von) {
      params.push(von);
      cond.push(`z.buchungsdatum >= ${placeholderAt(db.dialect, params.length)}`);
    }
    if (bis) {
      params.push(bis);
      cond.push(`z.buchungsdatum <= ${placeholderAt(db.dialect, params.length)}`);
    }
    const where = cond.join(" AND ");

    const eintraege = await db.all<KasseZeile>(
      `SELECT z.id, z.buchungsdatum, z.empfaenger, z.zweck, z.betrag, z.erstellt_am,
              (SELECT COUNT(*) FROM zahlung_zuordnung zz
               WHERE zz.zahlung_id = z.id AND zz.bestaetigt = 1) AS hatZuordnung
       FROM zahlung z
       WHERE ${where}
       ORDER BY z.buchungsdatum DESC, z.id DESC`,
      params,
    );

    const summe = await db.one<{ einnahmen: number; ausgaben: number }>(
      `SELECT COALESCE(SUM(CASE WHEN z.betrag > 0 THEN z.betrag ELSE 0 END), 0) AS einnahmen,
              COALESCE(SUM(CASE WHEN z.betrag < 0 THEN -z.betrag ELSE 0 END), 0) AS ausgaben
       FROM zahlung z
       WHERE ${where}`,
      params,
    );

    const kassenstand = await db.one<{ saldo: number }>(
      "SELECT COALESCE(SUM(betrag), 0) AS saldo FROM zahlung WHERE quelle = 'KASSE'",
    );

    return {
      eintraege: eintraege.map((zeile) => ({
        id: zeile.id,
        buchungsdatum: zeile.buchungsdatum,
        empfaenger: zeile.empfaenger,
        zweck: zeile.zweck,
        betrag: rund2(zeile.betrag),
        erstelltAm: zeile.erstellt_am,
        zugeordnet: Number(zeile.hatZuordnung) > 0,
      })),
      zusammenfassung: {
        einnahmen: rund2(summe?.einnahmen ?? 0),
        ausgaben: rund2(summe?.ausgaben ?? 0),
        saldo: rund2((summe?.einnahmen ?? 0) - (summe?.ausgaben ?? 0)),
      },
      kassenstand: rund2(kassenstand?.saldo ?? 0),
    };
  });

  // ---- Eintrag anlegen ----
  app.post("/api/kassenbuch", async (req, reply) => {
    const parsed = EintragSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ fehler: parsed.error.issues[0]?.message ?? "Ungueltige Eingabe" });
    }
    const { buchungsdatum, betrag, empfaenger, zweck } = parsed.data;
    const wer = req.benutzer?.name ?? "unbekannt";

    const inserted = await db.one<{ id: number }>(
      `INSERT INTO zahlung (externe_id, buchungsdatum, empfaenger, zweck, betrag, importlauf, erstellt_am, erstellt_von, quelle)
       VALUES (${placeholders(db.dialect, 9)})
       RETURNING id`,
      [null, buchungsdatum, empfaenger ?? "", zweck ?? "", betrag, "KASSE", nowIso(), wer, "KASSE"],
    );

    await logAudit({
      benutzer: wer,
      aktion: "KASSE_EINTRAG_ANGELEGT",
      objekt: `zahlung:${inserted?.id}`,
      detail: { buchungsdatum, betrag, empfaenger: empfaenger ?? "", zweck: zweck ?? "" },
    });

    return reply.code(201).send({
      id: inserted?.id,
      buchungsdatum,
      betrag,
      empfaenger: empfaenger ?? "",
      zweck: zweck ?? "",
      quelle: "KASSE",
    });
  });

  // ---- Eintrag loeschen (nur Kasse, nur ohne bestaetigte Zuordnung) ----
  app.delete("/api/kassenbuch/:id", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungueltige ID" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";

    const zeile = await db.one<{ id: number; quelle: string; buchungsdatum: string; betrag: number }>(
      `SELECT id, quelle, buchungsdatum, betrag FROM zahlung WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [id],
    );
    if (!zeile) {
      return reply.code(404).send({ fehler: "Eintrag nicht gefunden" });
    }
    if (zeile.quelle !== "KASSE") {
      return reply
        .code(409)
        .send({ fehler: "Das ist kein Kassen-Eintrag (Bank-Import) — Loeschen läuft ueber die Buchhaltung" });
    }

    const zugeordnet = await db.one<{ n: number | string }>(
      `SELECT COUNT(*) AS n FROM zahlung_zuordnung
       WHERE zahlung_id = ${placeholderAt(db.dialect, 1)} AND bestaetigt = 1`,
      [id],
    );
    if (Number(zugeordnet?.n ?? 0) > 0) {
      return reply
        .code(409)
        .send({ fehler: "Eintrag ist einer Rechnung zugeordnet — zuerst die Zuordnung in der Buchhaltung aufheben" });
    }

    await db.run(`DELETE FROM zahlung WHERE id = ${placeholderAt(db.dialect, 1)}`, [id]);

    await logAudit({
      benutzer: wer,
      aktion: "KASSE_EINTRAG_GELOESCHT",
      objekt: `zahlung:${id}`,
      detail: { buchungsdatum: zeile.buchungsdatum, betrag: zeile.betrag },
    });

    return { geloescht: true, id };
  });
}

export const kassenbuchModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [],
  register: registerKassenbuchModul,
};