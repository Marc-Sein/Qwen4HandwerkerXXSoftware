/**
 * Modul "Druck" (Plan Kap. 2.3 & 12.3 Schritt 6).
 *
 * - PDF-Erzeugung (pdfkit) fuer finalisierte Rechnungen und Mahnungen.
 * - Druckziel-Interface: aktuell PDF-Datei-Abgabe in einen Ausgabeordner;
 *   Netzwerkdrucker, E-Mail-Versand oder E-Rechnungs-Portal lassen sich
 *   spaeter austauschbar andocken (Plan Kap. 2.3).
 * - Consumer fuer die Druckwarteschlange (druck_auftrag, Tabelle im
 *   Mahnwesen-Modul) mit Retry (max. 3 Versuche) und Statusprotokoll.
 */
import type { FastifyInstance } from "fastify";
import PDFDocument from "pdfkit";
import manifest from "./module.json" with { type: "json" };
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import type { Db } from "../../kernel/db/driver.js";
import { placeholderAt, nowIso } from "../../kernel/db/driver.js";

/** Ein zu druckendes Dokument (Roh-PDF-Lieferung durch das Aufruf-Modul). */
export interface DruckDokument {
  art: "MAHNUNG";
  mahnungId: number;
  dateiname: string;
  pdf: () => Promise<Buffer>;
}

export interface DruckErgebnis {
  ok: boolean;
  meldung: string;
  datei?: string;
}

/** Austauschbares Druckziel (Plan Kap. 2.3): Netzwerkdrucker => E-Mail => Portal. */
export interface Druckziel {
  name: string;
  drucke(dokument: DruckDokument): Promise<DruckErgebnis>;
}

/** PDF-Datei-Abgabe in einen Ausgabeordner (aktuelles Ziel; kein echter Treiber). */
export function pdfDateiZiel(ordner: string): Druckziel {
  return {
    name: `PDF-Datei (${ordner})`,
    async drucke(dokument) {
      const buffer = await dokument.pdf();
      const fs = await import("node:fs/promises");
      await fs.mkdir(ordner, { recursive: true });
      const ziel = `${ordner}/${dokument.dateiname}`;
      await fs.writeFile(ziel, buffer);
      return { ok: true, meldung: `Geschrieben: ${ziel}`, datei: ziel };
    },
  };
}

function deZahl(wert: number): string {
  return Number(wert).toFixed(2).replace(".", ",");
}

function isoZuDe(iso: string): string {
  if (!iso) return "";
  const [j, m, t] = iso.slice(0, 10).split("-");
  return `${t}.${m}.${j}`;
}

interface Snapshot {
  nummer?: string;
  name?: string;
  strasse?: string;
  plz?: string;
  ort?: string;
  vorname?: string;
  nachname?: string;
  steuer_nr?: string;
  ust_id?: string;
  bank?: string;
  telefon?: string;
  email?: string;
  kleinunternehmer?: boolean;
}

/** HTML-Brief in Absätze zerlegen (Bullets, Zeilenumbrüche, Tags raus). */
export function briefAbsaetze(html: string): string[] {
  const text = html
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<\/p>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function adresseBlock(doc: InstanceType<typeof PDFDocument>, zeilen: string[]): void {
  for (const zeile of zeilen) doc.text(zeile);
}

/** PDF einer finalisierten (oder sonstigen) Rechnung. */
export async function baueRechnungPdf(db: Db, rechnungId: number): Promise<Buffer | null> {
  const rechnung = await db.one<Record<string, string | number | null>>(
    `SELECT id, nummer, datum, leistung_datum, faellig, status, waehrung, netto, ust, brutto, brief,
            kunde_snapshot, firma_snapshot
     FROM rechnung WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [rechnungId],
  );
  if (!rechnung) return null;
  const firma = rechnung.firma_snapshot ? (JSON.parse(String(rechnung.firma_snapshot)) as Snapshot) : {};
  const kunde = rechnung.kunde_snapshot ? (JSON.parse(String(rechnung.kunde_snapshot)) as Snapshot) : {};
  const posten = await db.all<{ pos_nr: number; beschreibung: string; menge: number; einzelpreis: number; ust_satz: number }>(
    `SELECT pos_nr, beschreibung, menge, einzelpreis, ust_satz
     FROM rechnungspost WHERE rechnung_id = ${placeholderAt(db.dialect, 1)} ORDER BY pos_nr`,
    [rechnungId],
  );

  const chunks: Buffer[] = [];
  const doc = new PDFDocument({ size: "A4", margin: 50 });
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const fertig = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  // ---- DIN 5008 Form B: Briefkopf, Anschriftfeld (Fensterumschlag),
  //      Informationsblock — Maße in mm, wie in der Norm ----
  const mm = 2.83465;
  const SEITE_BREITE = 595.28;

  // Briefkopf oben links (Zone 45 mm)
  doc.fontSize(14).font("Helvetica-Bold").text(String(firma.name ?? ""), 25 * mm, 20 * mm);
  doc.fontSize(9).font("Helvetica");
  doc.text(String(firma.strasse ?? ""), 25 * mm, doc.y + 2);
  doc.text(`${String(firma.plz ?? "")} ${String(firma.ort ?? "")}`.trim(), 25 * mm, doc.y + 1);
  const kontakt = [String(firma.telefon ?? ""), String(firma.email ?? "")].filter(Boolean).join(" · ");
  if (kontakt) doc.text(kontakt, 25 * mm, doc.y + 1);

  // Anschriftfeld: 85 × 45 mm, ab 20 mm links / 45 mm oben — erscheint im Fenster
  const feldX = 20 * mm;
  const feldY = 45 * mm;
  doc.fontSize(8).fillColor("#444444");
  doc.text(
    [String(firma.name ?? ""), String(firma.strasse ?? ""), `${String(firma.plz ?? "")} ${String(firma.ort ?? "")}`.trim()]
      .filter(Boolean)
      .join(" · "),
    feldX,
    feldY,
    { width: 85 * mm },
  );
  const kundeName = [String(kunde.vorname ?? ""), String(kunde.nachname ?? "")].filter(Boolean).join(" ");
  doc.font("Helvetica-Bold").fontSize(10).fillColor("#000000");
  doc.text(kundeName, feldX, feldY + 7 * mm, { width: 85 * mm });
  doc.font("Helvetica").fontSize(9.5);
  doc.text(String(kunde.strasse ?? ""), feldX, doc.y + 1.5, { width: 85 * mm });
  doc.text(`${String(kunde.plz ?? "")} ${String(kunde.ort ?? "")}`.trim(), feldX, doc.y + 1, { width: 85 * mm });

  // Informationsblock: ab 125 mm links / 50 mm oben, rechtsbündig
  const infoX = 125 * mm;
  doc.fontSize(9).font("Helvetica");
  const infoZeilen = [
    `Rechnungsnr.: ${String(rechnung.nummer ?? `ENTWURF-${rechnung.id}`)}`,
    `Rechnungsdatum: ${isoZuDe(String(rechnung.datum))}`,
    `Leistungsdatum: ${isoZuDe(String(rechnung.leistung_datum ?? rechnung.datum))}`,
    kunde.nummer ? `Kundennummer: ${String(kunde.nummer)}` : "",
  ].filter((z) => z.length > 0);
  doc.text(infoZeilen.join("\n"), infoX, 50 * mm, {
    width: SEITE_BREITE - 20 * mm - infoX,
    align: "right",
  });

  // Betreff unter dem Anschriftfeld
  const nummerText = String(rechnung.nummer ?? `ENTWURF-${rechnung.id}`);
  const betreff = posten[0]?.beschreibung
    ? `Rechnung Nr. ${nummerText} — ${String(posten[0].beschreibung).slice(0, 90)}`
    : `Rechnung Nr. ${nummerText}`;
  doc.y = 100 * mm;
  doc.fontSize(10.5).font("Helvetica-Bold");
  doc.text(betreff, 25 * mm, doc.y, { width: SEITE_BREITE - 45 * mm });
  doc.y += 10;

  // ---- Brieftext: der Geschäftsbrief, den der Nutzer geschrieben hat ----
  const briefHtml = String(rechnung.brief ?? "");
  if (briefHtml.trim().length > 0) {
    doc.fontSize(10).font("Helvetica");
    for (const absatz of briefAbsaetze(briefHtml)) {
      doc.text(absatz, { width: 495 });
      doc.moveDown(0.7);
    }
    doc.moveDown(0.6);
  }

  // Positionstabelle (Ränder 25 mm links / 20 mm rechts)
  const spalten = { pos: 70.9, text: 110, menge: 365, preis: 420, netto: 485 };
  doc.fontSize(9).font("Helvetica-Bold");
  doc.text("Pos", spalten.pos, doc.y);
  doc.text("Leistung", spalten.text, doc.y);
  doc.text("Menge", spalten.menge, doc.y, { width: 55, align: "right" });
  doc.text("Einzelpreis", spalten.preis, doc.y, { width: 65, align: "right" });
  doc.text("Netto", spalten.netto, doc.y, { width: 80, align: "right" });
  doc.moveDown(0.3);
  doc.font("Helvetica");
  const linienY = doc.y;
  doc.moveTo(spalten.pos, linienY).lineTo(spalten.netto + 60, linienY).stroke();
  doc.moveDown(0.5);
  for (const p of posten) {
    const netto = p.menge * p.einzelpreis;
    doc.text(String(p.pos_nr), spalten.pos, doc.y);
    doc.text(String(p.beschreibung), spalten.text, doc.y, { width: 250 });
    doc.text(deZahl(p.menge), spalten.menge, doc.y, { width: 50, align: "right" });
    doc.text(deZahl(p.einzelpreis), spalten.preis, doc.y, { width: 60, align: "right" });
    doc.text(deZahl(netto), spalten.netto, doc.y, { width: 60, align: "right" });
    doc.moveDown(0.4);
  }
  doc.moveDown(0.5);
  doc.moveTo(spalten.pos, doc.y).lineTo(spalten.netto + 60, doc.y).stroke();
  doc.moveDown(0.5);
  // ---- Aufschlüsselung nach Steuersätzen (§ 14 Abs. 4 Nr. 7 UStG) ----
  doc.fontSize(9).font("Helvetica");
  const nachSatz = new Map<number, number>();
  for (const p of posten) {
    nachSatz.set(p.ust_satz, (nachSatz.get(p.ust_satz) ?? 0) + p.menge * p.einzelpreis);
  }
  for (const [satz, netto] of [...nachSatz.entries()].sort((a, b) => a[0] - b[0])) {
    doc.text(`Netto ${deZahl(satz)} %: ${deZahl(netto)}`, spalten.netto, doc.y, { width: 60, align: "right" });
    doc.text(`USt ${deZahl(satz)} %: ${deZahl((netto * satz) / 100)}`, spalten.netto, doc.y, { width: 60, align: "right" });
  }
  doc.moveDown(0.3);
  // Summen immer unten in der Mitte
  doc.text(`Nettobetrag: ${deZahl(Number(rechnung.netto))} ${String(rechnung.waehrung)}`, 0, doc.y, {
    width: SEITE_BREITE,
    align: "center",
  });
  doc.text(`Umsatzsteuer: ${deZahl(Number(rechnung.ust))} ${String(rechnung.waehrung)}`, 0, doc.y, {
    width: SEITE_BREITE,
    align: "center",
  });
  doc.font("Helvetica-Bold").text(`Bruttobetrag: ${deZahl(Number(rechnung.brutto))} ${String(rechnung.waehrung)}`, 0, doc.y, {
    width: SEITE_BREITE,
    align: "center",
  });
  doc.font("Helvetica");
  if (firma.kleinunternehmer) {
    doc.moveDown(0.8);
    doc.text("Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerregelung).", { width: 495 });
  }
  doc.moveDown(2);

  // Falzmarken (DIN 5008 Form B: 105 und 210 mm) am linken Rand
  doc.strokeColor("#999999").lineWidth(0.5);
  for (const falz of [105, 210]) {
    doc.moveTo(35, falz * mm).lineTo(45, falz * mm).stroke();
  }
  doc.strokeColor("#000000").lineWidth(1);

  doc.fontSize(9).text(
    `Bankverbindung: ${String(firma.bank ?? "")} — Steuer-Nr.: ${String(firma.steuer_nr ?? firma.ust_id ?? "")}`,
  );
  doc.moveDown(1);
  doc.fontSize(8).fillColor("#666666").text(
    `${String(firma.name ?? "")} — erstellt mit HandwerksPro am ${isoZuDe(nowIso().slice(0, 10))}`,
  );
  doc.end();
  return fertig;
}

/** PDF einer Mahnung (Stufe, Frist, gerenderter Text — GoBD: Text eingefroren). */
export async function baueMahnungPdf(db: Db, mahnungId: number): Promise<Buffer | null> {
  const mahnung = await db.one<Record<string, string | number | null>>(
    `SELECT m.id, m.stufe, m.frist_ab, m.datum, m.text, r.nummer, r.brutto, r.firma_snapshot, r.kunde_snapshot
     FROM mahnung m JOIN rechnung r ON r.id = m.rechnung_id
     WHERE m.id = ${placeholderAt(db.dialect, 1)}`,
    [mahnungId],
  );
  if (!mahnung) return null;
  const firma = mahnung.firma_snapshot ? (JSON.parse(String(mahnung.firma_snapshot)) as Snapshot) : {};
  const kunde = mahnung.kunde_snapshot ? (JSON.parse(String(mahnung.kunde_snapshot)) as Snapshot) : {};

  const chunks: Buffer[] = [];
  const doc = new PDFDocument({ size: "A4", margin: 50 });
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const fertig = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  doc.fontSize(12).font("Helvetica-Bold").text(String(firma.name ?? ""));
  doc.fontSize(9).font("Helvetica");
  adresseBlock(doc, [String(firma.strasse ?? ""), `${String(firma.plz ?? "")} ${String(firma.ort ?? "")}`.trim()]);
  doc.moveDown(2);

  const kundeName = [String(kunde.vorname ?? ""), String(kunde.nachname ?? "")].filter(Boolean).join(" ");
  doc.fontSize(10).font("Helvetica-Bold").text(kundeName);
  doc.fontSize(9).font("Helvetica");
  adresseBlock(doc, [String(kunde.strasse ?? ""), `${String(kunde.plz ?? "")} ${String(kunde.ort ?? "")}`.trim()]);
  doc.moveDown(2);

  doc.fontSize(16).font("Helvetica-Bold").text(`Mahnung Stufe ${String(mahnung.stufe)}`, { align: "right" });
  doc.moveDown(0.5);
  doc.fontSize(10).font("Helvetica");
  doc.text(`Datum: ${isoZuDe(String(mahnung.datum))}`, { align: "right" });
  doc.text(`Zahlbar bis: ${isoZuDe(String(mahnung.frist_ab))}`, { align: "right" });
  doc.text(`Rechnung: ${String(mahnung.nummer ?? "")}`, { align: "right" });
  doc.moveDown(2);

  doc.fontSize(10).font("Helvetica").text(String(mahnung.text), { align: "left", lineGap: 2 });
  doc.moveDown(2);
  doc.fontSize(8).fillColor("#666666").text(
    `${String(firma.name ?? "")} — Mahnung erstellt mit HandwerksPro am ${isoZuDe(String(mahnung.datum))}`,
  );
  doc.end();
  return fertig;
}

/**
 * Consumer: verarbeitet Wartungs-/Fehler-Auftraege (Retry bis 3 Versuche,
 * Statusprotokoll laut Plan Kap. 6 "Drucker nicht erreichbar").
 */
export async function verarbeiteWarteschlange(
  db: Db,
  ziel: Druckziel,
  logAudit?: (eintrag: { benutzer: string; aktion: string; objekt: string }) => Promise<void>,
): Promise<{ verarbeitet: number;fehler: number }> {
  const auftraege = await db.all<{ id: number; mahnung_id: number; versuche: number }>(
    `SELECT id, mahnung_id, versuche FROM druck_auftrag
     WHERE status = 'WARTET' OR (status = 'FEHLER' AND versuche < 3)
     ORDER BY id`,
  );
  let verarbeitet = 0;
  let fehler = 0;
  for (const auftrag of auftraege) {
    const dokument: DruckDokument = {
      art: "MAHNUNG",
      mahnungId: auftrag.mahnung_id,
      dateiname: `mahnung-${auftrag.mahnung_id}.pdf`,
      pdf: () => baueMahnungPdf(db, auftrag.mahnung_id) as Promise<Buffer>,
    };
    try {
      const ergebnis = await ziel.drucke(dokument);
      if (ergebnis.ok) {
        await db.run(
          `UPDATE druck_auftrag SET status = 'ERLEDIGT', gedruckt_am = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
          [nowIso(), auftrag.id],
        );
        verarbeitet++;
        if (logAudit) {
          await logAudit({ benutzer: "SYSTEM", aktion: "DRUCK_VERARBEITET", objekt: `druck_auftrag:${auftrag.id} ziel:${ziel.name}` });
        }
      } else {
        throw new Error(ergebnis.meldung);
      }
    } catch (err) {
      fehler++;
      await db.run(
        `UPDATE druck_auftrag SET versuche = ${placeholderAt(db.dialect, 1)}, status = 'FEHLER' WHERE id = ${placeholderAt(db.dialect, 2)}`,
        [auftrag.versuche + 1, auftrag.id],
      );
      if (logAudit) {
        await logAudit({ benutzer: "SYSTEM", aktion: "DRUCK_FEHLER", objekt: `druck_auftrag:${auftrag.id} meldung:${err instanceof Error ? err.message : "unbekannt"}` });
      }
    }
  }
  return { verarbeitet, fehler };
}

export function registerDruckModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit, einstellung } = ctx;

  // Ausgabeordner: Einstellungen zuerst, dann Umgebung, sonst Default.
  async function zielAusgebung(): Promise<Druckziel> {
    const ordner =
      (await einstellung("druck_ordner")).trim() || process.env.DRUCK_AUSGABE?.trim() || "drucksachen";
    return pdfDateiZiel(ordner);
  }

  // ---- Rechnung als PDF ----
  app.get("/api/druck/rechnung/:id/pdf", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const pdf = await baueRechnungPdf(db, id);
    if (!pdf) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="rechnung-${id}.pdf"`)
      .send(pdf);
  });

  // ---- Mahnung als PDF ----
  app.get("/api/druck/mahnung/:id/pdf", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const pdf = await baueMahnungPdf(db, id);
    if (!pdf) return reply.code(404).send({ fehler: "Mahnung nicht gefunden" });
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="mahnung-${id}.pdf"`)
      .send(pdf);
  });

  // ---- Warteschlange abarbeiten (ADMIN) ----
  app.post("/api/druck/arbeiten", async (req, reply) => {
    const ergebnis = await verarbeiteWarteschlange(db, await zielAusgebung(), logAudit);
    return ergebnis;
  });
}

export const druckModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [],
  register: registerDruckModul,
};