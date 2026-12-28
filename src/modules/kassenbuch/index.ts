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
 * - GET    /api/kassenbuch/pdf?monat= — Monatsende-PDF (chronologisch + Summen +
 *   Kassenstand) zum Download; POST /api/kassenbuch/drucken?monat= legt dieselbe
 *   PDF in den Ausgabeordner (Papier-Weg fuer den Steuerberater).
 *
 * Das Rollen-Gate (NUR_LESEN => nur GET) kommt aus dem Kernel-PreHandler.
 * GoBD-Hinweis: Loeschen ist absichtlich eingeschraenkt (409 bei bestaetigter
 * Zuordnung); das Audit-Log (KASSE_EINTRAG_ANGELEGT / KASSE_EINTRAG_GELOESCHT)
 * bleibt die nachpruefbare Spur.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import PDFDocument from "pdfkit";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import type { Db } from "../../kernel/db/driver.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import { holeFirmendaten } from "../../kernel/settings/service.js";
import { EVENTS } from "../../kernel/events/bus.js";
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

const NUR_MONAT = /^\d{4}-\d{2}$/;

/** "JJJJ-MM" pruefen und auf [01, letzterTag] des Monats erweitern. */
function monatBereich(monat: string): { von: string; bis: string } | null {
  if (!NUR_MONAT.test(monat)) return null;
  const teile = monat.split("-");
  const jahr = Number(teile[0]);
  const monatNum = Number(teile[1]);
  if (!Number.isFinite(jahr) || !Number.isFinite(monatNum) || monatNum < 1 || monatNum > 12) {
    return null;
  }
  const letzterTag = new Date(Date.UTC(jahr, monatNum, 0)).getUTCDate();
  return { von: `${monat}-01`, bis: `${monat}-${String(letzterTag).padStart(2, "0")}` };
}

function deZahl(wert: number): string {
  return Number(wert).toFixed(2).replace(".", ",");
}

function isoZuDe(iso: string): string {
  const [j, m, t] = String(iso).slice(0, 10).split("-");
  return `${t}.${m}.${j}`;
}

/**
 * Kassenbuch-PDF fuer einen Zeitraum (Monatsende-Export fuer den
 * Steuerberater): Firmenbriefkopf, chronologische Eintraege, Perioden-
 * Summen und Kassenstand per Periodenende.
 */
export async function baueKassenbuchPdf(db: Db, von: string, bis: string): Promise<Buffer> {
  const firma = await holeFirmendaten(db);
  const eintraege = await db.all<KasseZeile>(
    `SELECT z.id, z.buchungsdatum, z.empfaenger, z.zweck, z.betrag, z.erstellt_am,
            (SELECT COUNT(*) FROM zahlung_zuordnung zz
             WHERE zz.zahlung_id = z.id AND zz.bestaetigt = 1) AS hatZuordnung
       FROM zahlung z
      WHERE z.quelle = 'KASSE'
        AND z.buchungsdatum >= ${placeholderAt(db.dialect, 1)}
        AND z.buchungsdatum <= ${placeholderAt(db.dialect, 2)}
      ORDER BY z.buchungsdatum ASC, z.id ASC`,
    [von, bis],
  );
  const summe = await db.one<{ einnahmen: number | string; ausgaben: number | string }>(
    `SELECT COALESCE(SUM(CASE WHEN z.betrag > 0 THEN z.betrag ELSE 0 END), 0) AS einnahmen,
            COALESCE(SUM(CASE WHEN z.betrag < 0 THEN -z.betrag ELSE 0 END), 0) AS ausgaben
       FROM zahlung z
      WHERE z.quelle = 'KASSE'
        AND z.buchungsdatum >= ${placeholderAt(db.dialect, 1)}
        AND z.buchungsdatum <= ${placeholderAt(db.dialect, 2)}`,
    [von, bis],
  );
  const standBis = await db.one<{ saldo: number | string }>(
    `SELECT COALESCE(SUM(betrag), 0) AS saldo FROM zahlung
      WHERE quelle = 'KASSE' AND buchungsdatum <= ${placeholderAt(db.dialect, 1)}`,
    [bis],
  );

  const chunks: Buffer[] = [];
  const doc = new PDFDocument({ size: "A4", margin: 50 });
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const fertig = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const mm = 2.83465;
  const SEITE_BREITE = 595.28;

  // Briefkopf: Firma mittig (wie bei der Rechnung)
  doc.fontSize(14).font("Helvetica-Bold").text(String(firma.name ?? ""), 0, 18 * mm, {
    width: SEITE_BREITE,
    align: "center",
  });
  doc.fontSize(9).font("Helvetica");
  doc.text(String(firma.strasse ?? ""), 0, doc.y + 2, { width: SEITE_BREITE, align: "center" });
  doc.text(`${String(firma.plz ?? "")} ${String(firma.ort ?? "")}`.trim(), 0, doc.y + 1, {
    width: SEITE_BREITE,
    align: "center",
  });

  // Titel + Zeitraum
  doc.y = 62 * mm;
  doc.fontSize(16).font("Helvetica-Bold");
  doc.text("Kassenbuch", 25 * mm, doc.y);
  doc.fontSize(10).font("Helvetica");
  doc.text(`Zeitraum: ${isoZuDe(von)} – ${isoZuDe(bis)}`, 25 * mm, doc.y + 4);

  // Tabelle: Datum | Empfaenger/Zweck | Betrag — eine Zeile pro Eintrag
  const spalten = { datum: 70.9, text: 140, betrag: 460 };
  const kopfY = doc.y + 16;
  doc.fontSize(9).font("Helvetica-Bold");
  doc.text("Datum", spalten.datum, kopfY);
  doc.text("Empfänger / Zweck", spalten.text, kopfY);
  doc.text("Betrag", spalten.betrag, kopfY, { width: 85, align: "right" });
  doc.moveTo(spalten.datum, kopfY + 12).lineTo(spalten.betrag + 85, kopfY + 12).stroke();
  doc.font("Helvetica");
  doc.y = kopfY + 16;
  for (const e of eintraege) {
    if (doc.y > 760) {
      doc.addPage();
      doc.y = 50;
    }
    const y = doc.y;
    const text = [String(e.empfaenger ?? "").trim(), String(e.zweck ?? "").trim()]
      .filter((s) => s.length > 0)
      .join(" — ");
    doc.text(isoZuDe(String(e.buchungsdatum)), spalten.datum, y);
    // Eine Zeile pro Eintrag: lange Texte hart kuerzen (pdfkit-Typen kennen
    // kein lineCount, und Umbruch wuerde den Spaltenfluss verschieben).
    const kurz = text.length > 60 ? `${text.slice(0, 59)}...` : text;
    doc.text(kurz || "—", spalten.text, y, { width: 300 });
    doc.text(deZahl(rund2(e.betrag)), spalten.betrag, y, { width: 85, align: "right" });
    doc.y = y + 14;
  }
  doc.moveTo(spalten.datum, doc.y - 6).lineTo(spalten.betrag + 85, doc.y - 6).stroke();

  // Summen der Periode + Kassenstand per Periodenende
  const einnahmen = rund2(summe?.einnahmen ?? 0);
  const ausgaben = rund2(summe?.ausgaben ?? 0);
  doc.y += 10;
  doc.fontSize(9);
  doc.text(`Einnahmen: ${deZahl(einnahmen)} €`, 0, doc.y, {
    width: SEITE_BREITE - 50 * mm,
    align: "right",
  });
  doc.text(`Ausgaben: ${deZahl(ausgaben)} €`, 0, doc.y + 12, {
    width: SEITE_BREITE - 50 * mm,
    align: "right",
  });
  doc.font("Helvetica-Bold");
  doc.text(`Saldo (Zeitraum): ${deZahl(einnahmen - ausgaben)} €`, 0, doc.y + 12, {
    width: SEITE_BREITE - 50 * mm,
    align: "right",
  });
  doc.font("Helvetica");
  doc.text(`Kassenstand per ${isoZuDe(bis)}: ${deZahl(rund2(standBis?.saldo ?? 0))} €`, 0, doc.y + 16, {
    width: SEITE_BREITE - 50 * mm,
    align: "right",
  });
  doc.y += 24;
  doc.fontSize(8).fillColor("#666666");
  doc.text(`Erstellt von HandwerksPro am ${isoZuDe(nowIso().slice(0, 10))}`, 25 * mm, doc.y);
  doc.end();
  return fertig;
}

export function registerKassenbuchModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit, einstellung, events } = ctx;

  // ---- Automatik: Kassen-Verkauf => Bareinnahme im Kassenbuch (Plan 1.7) ----
  // Nur BAR-Zahlungen werden als Bargeldbestand gebucht; EC/UEBERWEISUNG
  // laufen ueber das EC-Terminal bzw. Bank-Import und kommen nicht hierher.
  events.subscribe(EVENTS.KASSEN_VORGANG_ABGESCHLOSSEN, async (payload) => {
    const p = payload as {
      vorgangId?: unknown;
      uuid?: unknown;
      benutzer?: unknown;
      zahlungen?: Array<{ art?: unknown; betrag?: unknown }>;
    };
    const barSumme = (p?.zahlungen ?? [])
      .filter((z) => z.art === "BAR")
      .reduce((s, z) => s + Number(z.betrag ?? 0), 0);
    if (barSumme <= 0) return;
    const wer = typeof p?.benutzer === "string" && p.benutzer.length > 0 ? p.benutzer : "SYSTEM";
    const inserted = await db.one<{ id: number }>(
      `INSERT INTO zahlung (externe_id, buchungsdatum, empfaenger, zweck, betrag, importlauf, erstellt_am, erstellt_von, quelle)
       VALUES (${placeholders(db.dialect, 9)})
       RETURNING id`,
      [null, nowIso().slice(0, 10), "", `Kassenverkauf ${p?.uuid ?? p?.vorgangId ?? ""}`, barSumme, "KASSE", nowIso(), wer, "KASSE"],
    );
    await logAudit({
      benutzer: wer,
      aktion: "KASSE_EINTRAG_ANGELEGT",
      objekt: `zahlung:${inserted?.id}`,
      detail: { quelle: "KASSEN_VORGANG", vorgangId: p?.vorgangId, betrag: barSumme },
    });
  });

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

  // ---- Monatsende: Kassenbuch-PDF ----
  // Monat aus dem Query ("JJJJ-MM"); ohne Angabe der laufende Monat.
  function monatAusQuery(qs: { monat?: string }): { monat: string; von: string; bis: string } | null {
    if (qs.monat === undefined || qs.monat === "") {
      const jetzt = new Date();
      const monat = `${jetzt.getFullYear()}-${String(jetzt.getMonth() + 1).padStart(2, "0")}`;
      const bereich = monatBereich(monat);
      return bereich ? { monat, ...bereich } : null;
    }
    const bereich = monatBereich(qs.monat);
    return bereich ? { monat: qs.monat, ...bereich } : null;
  }

  app.get("/api/kassenbuch/pdf", async (req, reply) => {
    const qs = req.query as { monat?: string };
    const ziel = monatAusQuery(qs);
    if (!ziel) return reply.code(400).send({ fehler: "monat: Format JJJJ-MM erwartet" });
    const pdf = await baueKassenbuchPdf(db, ziel.von, ziel.bis);
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="Kassenbuch_${ziel.monat}.pdf"`)
      .send(pdf);
  });

  // ---- Monatsende als Papier: PDF in den Ausgabeordner legen ----
  app.post("/api/kassenbuch/drucken", async (req, reply) => {
    const qs = req.query as { monat?: string };
    const ziel = monatAusQuery(qs);
    if (!ziel) return reply.code(400).send({ fehler: "monat: Format JJJJ-MM erwartet" });
    const ordner =
      (await einstellung("druck_ordner")).trim() || process.env.DRUCK_AUSGABE?.trim() || "drucksachen";
    const pdf = await baueKassenbuchPdf(db, ziel.von, ziel.bis);
    const dateiname = `Kassenbuch_${ziel.monat}.pdf`;
    const fs = await import("node:fs/promises");
    await fs.mkdir(ordner, { recursive: true });
    const pfad = `${ordner}/${dateiname}`;
    await fs.writeFile(pfad, pdf);
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "KASSENBUCH_GEDRUCKT",
      objekt: `kassenbuch:${ziel.monat} ordner:${ordner}`,
      detail: { dateiname, von: ziel.von, bis: ziel.bis },
    });
    return { ok: true, meldung: pfad, datei: pfad };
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