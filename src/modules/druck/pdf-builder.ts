/** PDF-Builder fuer Rechnung, Mahnung, Gutschrift und Kassenbeleg. */
import PDFDocument from "pdfkit";
import type { Db } from "../../kernel/db/driver.js";
import { placeholderAt, heuteLokalIso } from "../../kernel/db/driver.js";
import { holeFirmendaten, holeEinstellung } from "../../kernel/settings/service.js";
import { registerSchriften, zeichneBriefkopf, zeichneSummenblock, zeichneFusszeile, deZahl, isoZuDe, briefAbsaetze, adresseBlock, type Snapshot } from "./pdf-helpers.js";

export async function baueRechnungPdf(db: Db, rechnungId: number): Promise<Buffer | null> {
  const rechnung = await db.one<Record<string, string | number | null>>(
    `SELECT id, nummer, datum, leistung_datum, faellig, status, waehrung, netto, ust, brutto, brief, betreff,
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
  registerSchriften(doc);
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const fertig = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  // ---- Moderner Briefkopf (Logo + Firmendaten + Akzentlinie), Nutzer-
  //      Wunsch 29.12.2026. Rechnungs-Daten stehen auf Hoehoe des
  //      Empfaenger-Blocks rechts am Rand (Nutzer-Wunsch). ----
  const mm = 2.83465;
  const SEITE_BREITE = 595.28;
  const nummerText = String(rechnung.nummer ?? `ENTWURF-${rechnung.id}`);
  zeichneBriefkopf(doc, firma, "Rechnung");

  // Empfaenger-Block groesser und tiefer angesetzt, damit er in das
  // Fensterbriefumschlag-Fenster passt; Info-Block rechts am Rand auf
  // gleicher Hoehe; Rechnungsteil 2-3 cm tiefer (Nutzer-Wunsch).
  const feldX = 20 * mm;
  const infoY = Math.max(doc.y, 52 * mm);
  const kundeName = [String(kunde.vorname ?? ""), String(kunde.nachname ?? "")].filter(Boolean).join(" ");
  // Absender-Zeile ganz dicht ueber dem Empfaenger-Namen (fein), damit die
  // Post zurueckschicken kann (Nutzer-Wunsch 29.12.2026).
  doc.fontSize(7.5).font("Helvetica").fillColor("#444444");
  doc.text(
    `${String(firma.name ?? "")}, ${String(firma.strasse ?? "")}, ${String(firma.plz ?? "")} ${String(firma.ort ?? "")}`.trim(),
    feldX,
    infoY - 12,
    { width: 220 },
  );
  doc.fillColor("#111111");
  doc.font("Helvetica-Bold").fontSize(13);
  doc.text(kundeName, feldX, infoY, { width: 150 * mm });
  doc.font("Helvetica").fontSize(11.5);
  doc.text(String(kunde.strasse ?? ""), feldX, infoY + 31, { width: 150 * mm });
  doc.text(`${String(kunde.plz ?? "")} ${String(kunde.ort ?? "")}`.trim(), feldX, infoY + 46, { width: 150 * mm });
  // Info-Block: Block bleibt rechts (rechte Kante am Rand), aber die
  // Zeilen stehen innerhalt linksbuendig untereinander (Anfangsbuchstaben
  // fluchten); "Verwendungszweck" bold wie das Datum auf dem Kassenbeleg
  // (Nutzer-Wunsch 29.12.2026).
  doc.fontSize(9);
  const infoZeilen: Array<{ text: string; bold: boolean }> = [
    { text: `Rechnungsdatum: ${isoZuDe(String(rechnung.datum))}`, bold: false },
    { text: `Verwendungszweck: ${nummerText}`, bold: true },
  ];
  if (String(rechnung.leistung_datum ?? "").trim()) {
    infoZeilen.push({ text: `Leistungsdatum: ${isoZuDe(String(rechnung.leistung_datum))}`, bold: false });
  }
  if (kunde.nummer) {
    infoZeilen.push({ text: `Kundennummer: ${String(kunde.nummer)}`, bold: false });
  }
  const maxBreite = Math.max(
    ...infoZeilen.map((z) => {
      doc.font(z.bold ? "Helvetica-Bold" : "Helvetica");
      return doc.widthOfString(z.text);
    }),
  );
  const blockX = 545.28 - maxBreite;
  let infoYakt = infoY - 14;
  for (const z of infoZeilen) {
    doc.font(z.bold ? "Helvetica-Bold" : "Helvetica");
    doc.text(z.text, blockX, infoYakt, { width: 545.28 - blockX, align: "left" });
    infoYakt += 14;
  }
  // Rechnungsteil um drei Zeilen nach oben geschoben (Nutzer-Wunsch
  // 29.12.2026); der Abstand Betreff-zu-Anrede unten ebenfalls drei Zeilen.
  doc.y = infoY + 80 + 25 * mm - 36;

  // Betreff unter dem Anschriftfeld: eigener Betreff aus den Einstellungen
  // des Nutzers winscht vor der Auto-Zeile aus Position 1 (Nutzer-Wunsch
  // 29.12.2026).
  const eigenerBetreff = String(rechnung.betreff ?? "").trim();
  const betreff = eigenerBetreff
    ? `Rechnung — ${eigenerBetreff}`
    : posten[0]?.beschreibung
      ? `Rechnung Nr. ${nummerText} — ${String(posten[0].beschreibung).slice(0, 90)}`
      : `Rechnung Nr. ${nummerText}`;
  doc.fontSize(10.5).font("Helvetica-Bold");
  doc.text(betreff, 25 * mm, doc.y, { width: SEITE_BREITE - 45 * mm });
  // Drei Zeilen Abstand zwischen Betreff und Anrede (Nutzer-Wunsch
  // 29.12.2026).
  doc.y += 36;

  // ---- Brieftext als Einzeiler: alle Absaetze in einem Floss, ohne
  //      Absatzabstaende; danach eine Zeile Abstand zur Tabelle
  //      (Nutzer-Wunsch 29.12.2026 — Brief-Toene gehoeren nicht in Rechnungen). ----
  const briefHtml = String(rechnung.brief ?? "");
  if (briefHtml.trim().length > 0) {
    doc.fontSize(10).font("Helvetica");
    // Anrede ("Sehr geehrte Damen und Herren,") bleibt raus — auf
    // Rechnungen steht sie nicht (Nutzer-Wunsch 29.12.2026).
    const einzeilerRaw = briefAbsaetze(briefHtml)
      .filter((a) => !/^(sehr geehrte[rf]?|sehr geehrter|guten tag|hallo|servus)[\s,:]/i.test(a.trim()))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    // Das Wort "unten" entfaellt ebenfalls (Nutzer-Wunsch 29.12.2026).
    const ohneUnten = einzeilerRaw
      .replace(/\bunten\s*/gi, "")
      .replace(/\s{2,}/g, " ")
      .trim();
    // Erster Buchstabe gross, weil die Anrede entfaellt (Nutzer-Wunsch).
    const einzeiler = ohneUnten.charAt(0).toUpperCase() + ohneUnten.slice(1);
    doc.text(einzeiler, { width: 495 });
    doc.y += 12;
  }

  // Positionstabelle (Ränder 25 mm links / 20 mm rechts) — alle Zellen
  // einer Zeile auf demselben y, damit nichts über fünf Zeilen fällt
  const spalten = { pos: 70.9, text: 110, menge: 365, preis: 420, netto: 485 };
  const kopfY = doc.y;
  doc.fontSize(9).font("Helvetica-Bold");
  doc.text("Pos", spalten.pos, kopfY);
  doc.text("Leistung", spalten.text, kopfY);
  doc.text("Menge", spalten.menge, kopfY, { width: 55, align: "right" });
  doc.text("Einzelpreis", spalten.preis, kopfY, { width: 65, align: "right" });
  // Ueberschrift wie auf dem Kassenbeleg (Nutzer-Wunsch 29.12.2026).
  doc.text("Summe", spalten.netto, kopfY, { width: 60, align: "right" });
  doc.moveTo(spalten.pos, kopfY + 12).lineTo(spalten.netto + 60, kopfY + 12).stroke();
  doc.font("Helvetica");
  doc.y = kopfY + 16;
  for (const p of posten) {
    // Betrag brutto (mit USt), wie auf dem Kassenbeleg (Nutzer-Wunsch
    // 29.12.2026 — Spalte heißt Summe und zeigt brutto).
    const netto = p.menge * p.einzelpreis * (1 + p.ust_satz / 100);
    const y = doc.y;
    doc.text(String(p.pos_nr), spalten.pos, y);
    doc.text(String(p.beschreibung), spalten.text, y, { width: 250 });
    doc.text(deZahl(p.menge), spalten.menge, y, { width: 50, align: "right" });
    // Einzelpreis brutto (mit USt) wie auf dem Kassenbeleg — konsistent
    // zur Summe-Spalte (Nutzer-Wunsch 29.12.2026).
    doc.text(deZahl(p.einzelpreis * (1 + p.ust_satz / 100)), spalten.preis, y, { width: 60, align: "right" });
    doc.text(deZahl(netto), spalten.netto, y, { width: 60, align: "right" });
    doc.y = y + 14;
  }
  doc.moveTo(spalten.pos, doc.y - 6).lineTo(spalten.netto + 60, doc.y - 6).stroke();
  doc.y += 8;
  // ---- Summen rechtsbündig im unteren Drittel (Nutzer-Wunsch 29.12.2026) ----
  zeichneSummenblock(doc, {
    netto: Number(rechnung.netto),
    ust: firma.kleinunternehmer ? null : Number(rechnung.ust),
    brutto: Number(rechnung.brutto),
    waehrung: String(rechnung.waehrung),
    endTitel: "Gesamtbetrag",
    kleinunternehmer: Boolean(firma.kleinunternehmer),
  });

  // Falzmarken (DIN 5008 Form B: 105 und 210 mm) am linken Rand
  doc.strokeColor("#999999").lineWidth(0.5);
  for (const falz of [105, 210]) {
    doc.moveTo(35, falz * mm).lineTo(45, falz * mm).stroke();
  }
  doc.strokeColor("#000000").lineWidth(1);

  // ---- Bankverbindung & Fuszeile: Zahlungsformel statt Creation-Zeile ----
  zeichneFusszeile(doc, firma, [
    `Bankverbindung: ${String(firma.bank ?? "")}  —  Steuer-Nr.: ${String(firma.steuer_nr ?? firma.ust_id ?? "")}`,
    "Der Rechnungsbetrag ist sofort ohne Abzug zur Zahlung fällig.",
  ]);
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
  registerSchriften(doc);
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const fertig = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  // Moderner Briefkopf mit Mahnungs-Daten (Nutzer-Wunsch 29.12.2026).
  zeichneBriefkopf(
    doc,
    firma,
    `Mahnung Stufe ${String(mahnung.stufe)}`,
    [
      `Datum: ${isoZuDe(String(mahnung.datum))}`,
      `Zahlbar bis: ${isoZuDe(String(mahnung.frist_ab))}`,
      `Rechnung: ${String(mahnung.nummer ?? "")}`,
    ],
  );

  // Empfaenger (DIN 5008 unter dem Briefkopf).
  const kundeName = [String(kunde.vorname ?? ""), String(kunde.nachname ?? "")].filter(Boolean).join(" ");
  doc.fontSize(10).font("Helvetica-Bold").text(kundeName);
  doc.fontSize(9).font("Helvetica");
  adresseBlock(doc, [String(kunde.strasse ?? ""), `${String(kunde.plz ?? "")} ${String(kunde.ort ?? "")}`.trim()]);
  doc.moveDown(2);

  doc.fontSize(10).font("Helvetica").text(String(mahnung.text), { align: "left", lineGap: 2 });
  doc.moveDown(2);
  zeichneFusszeile(doc, firma, [
    `Mahnung erstellt mit HandwerksPro am ${isoZuDe(String(mahnung.datum))}`,
  ]);
  doc.end();
  return fertig;
}

/**
 * PDF einer Gutschrift (Korrektur zu einer finalisierten Rechnung, GoBD).
 * Gleiche Briefkopf-/Adress-Logik wie die Rechnung (DIN 5008), eigener Titel
 * mit Bezug auf die Ursprungsrechnung.
 */
export async function baueGutschriftPdf(db: Db, gutschriftId: number): Promise<Buffer | null> {
  const gutschrift = await db.one<Record<string, string | number | null>>(
    `SELECT g.id, g.nummer, g.datum, g.art, g.begruendung, g.notiz, g.netto, g.ust, g.brutto, g.waehrung,
            g.kunde_snapshot, g.firma_snapshot,
            r.nummer AS ursprungs_nummer, r.datum AS ursprungs_datum
     FROM gutschrift g JOIN rechnung r ON r.id = g.rechnung_id
     WHERE g.id = ${placeholderAt(db.dialect, 1)}`,
    [gutschriftId],
  );
  if (!gutschrift) return null;
  const firma = gutschrift.firma_snapshot ? (JSON.parse(String(gutschrift.firma_snapshot)) as Snapshot) : {};
  const kunde = gutschrift.kunde_snapshot ? (JSON.parse(String(gutschrift.kunde_snapshot)) as Snapshot) : {};
  const posten = await db.all<{ pos_nr: number; beschreibung: string; menge: number; einzelpreis: number; ust_satz: number }>(
    `SELECT pos_nr, beschreibung, menge, einzelpreis, ust_satz
     FROM gutschriftspost WHERE gutschrift_id = ${placeholderAt(db.dialect, 1)} ORDER BY pos_nr`,
    [gutschriftId],
  );

  const chunks: Buffer[] = [];
  const doc = new PDFDocument({ size: "A4", margin: 50 });
  registerSchriften(doc);
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const fertig = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const mm = 2.83465;
  const SEITE_BREITE = 595.28;

  // Moderner Briefkopf; Gutschrift-Daten auf Empfaenger-Hoehe rechts
  // am Rand, linksbuedig (Nutzer-Wunsch 29.12.2026).
  zeichneBriefkopf(doc, firma, "Gutschrift");

  // Empfaenger-Block groesser und tiefer (Fensterumschlag); Info-Block
  // rechts am Rand auf gleicher Hoehe; Rechnungsteil tiefer.
  const feldX = 20 * mm;
  const infoX = 350;
  const infoY = Math.max(doc.y, 52 * mm);
  const kundeName = [String(kunde.vorname ?? ""), String(kunde.nachname ?? "")].filter(Boolean).join(" ");
  // Absender-Zeile ganz dicht ueber dem Empfaenger-Namen (fein).
  doc.fontSize(7.5).font("Helvetica").fillColor("#444444");
  doc.text(
    `${String(firma.name ?? "")}, ${String(firma.strasse ?? "")}, ${String(firma.plz ?? "")} ${String(firma.ort ?? "")}`.trim(),
    feldX,
    infoY - 12,
    { width: 220 },
  );
  doc.fillColor("#111111");
  doc.font("Helvetica-Bold").fontSize(13);
  doc.text(kundeName, feldX, infoY, { width: 150 * mm });
  doc.font("Helvetica").fontSize(11.5);
  doc.text(String(kunde.strasse ?? ""), feldX, infoY + 31, { width: 150 * mm });
  doc.text(`${String(kunde.plz ?? "")} ${String(kunde.ort ?? "")}`.trim(), feldX, infoY + 46, { width: 150 * mm });
  doc.fontSize(9.5).font("Helvetica");
  doc.text(`Gutschrift-Nr.: ${String(gutschrift.nummer ?? `ENTWURF-${gutschrift.id}`)}`, infoX, infoY, { width: 195 });
  doc.text(`Gutschrift-Datum: ${isoZuDe(String(gutschrift.datum))}`, infoX, infoY + 14, { width: 195 });
  doc.text(
    `Ursprungsrechnung: ${String(gutschrift.ursprungs_nummer ?? "")} vom ${isoZuDe(String(gutschrift.ursprungs_datum ?? ""))}`,
    infoX,
    infoY + 28,
    { width: 195 },
  );
  doc.text(`Art: ${String(gutschrift.art === "VOLL" ? "Voll-Gutschrift (Storno)" : "Teil-Gutschrift")}`, infoX, infoY + 42, {
    width: 195,
  });
  doc.y = infoY + 80 + 25 * mm;

  // Betreff.
  doc.fontSize(10.5).font("Helvetica-Bold");
  doc.text(
    `Gutschrift zu Rechnung ${String(gutschrift.ursprungs_nummer ?? "")}`,
    25 * mm,
    doc.y,
    { width: SEITE_BREITE - 45 * mm },
  );
  doc.y += 10;

  // Begruendung als Brieftext.
  if (String(gutschrift.begruendung ?? "").trim().length > 0) {
    doc.fontSize(10).font("Helvetica");
    doc.text(String(gutschrift.begruendung), { width: 495 });
    doc.moveDown(0.8);
  }

  // Positionstabelle (gleiche Spaltenlogik wie die Rechnungs-PDF).
  const spalten = { pos: 70.9, text: 110, menge: 365, preis: 420, netto: 485 };
  const kopfY = doc.y;
  doc.fontSize(9).font("Helvetica-Bold");
  doc.text("Pos", spalten.pos, kopfY);
  doc.text("Leistung", spalten.text, kopfY);
  doc.text("Menge", spalten.menge, kopfY, { width: 55, align: "right" });
  doc.text("Einzelpreis", spalten.preis, kopfY, { width: 65, align: "right" });
  // Ueberschrift wie auf dem Kassenbeleg (Nutzer-Wunsch 29.12.2026).
  doc.text("Summe", spalten.netto, kopfY, { width: 60, align: "right" });
  doc.moveTo(spalten.pos, kopfY + 12).lineTo(spalten.netto + 60, kopfY + 12).stroke();
  doc.font("Helvetica");
  doc.y = kopfY + 16;
  for (const p of posten) {
    // Betrag brutto (mit USt), wie auf dem Kassenbeleg (Nutzer-Wunsch
    // 29.12.2026 — Spalte heißt Summe und zeigt brutto).
    const netto = p.menge * p.einzelpreis * (1 + p.ust_satz / 100);
    const y = doc.y;
    doc.text(String(p.pos_nr), spalten.pos, y);
    doc.text(String(p.beschreibung), spalten.text, y, { width: 250 });
    doc.text(deZahl(p.menge), spalten.menge, y, { width: 50, align: "right" });
    // Einzelpreis brutto (mit USt) wie auf dem Kassenbeleg — konsistent
    // zur Summe-Spalte (Nutzer-Wunsch 29.12.2026).
    doc.text(deZahl(p.einzelpreis * (1 + p.ust_satz / 100)), spalten.preis, y, { width: 60, align: "right" });
    doc.text(deZahl(netto), spalten.netto, y, { width: 60, align: "right" });
    doc.y = y + 14;
  }
  doc.moveTo(spalten.pos, doc.y - 6).lineTo(spalten.netto + 60, doc.y - 6).stroke();
  doc.y += 8;
  // Summen rechtsbündig im unteren Drittel (wie bei der Rechnung).
  zeichneSummenblock(doc, {
    netto: Number(gutschrift.netto),
    ust: Number(gutschrift.ust),
    brutto: Number(gutschrift.brutto),
    waehrung: String(gutschrift.waehrung),
    endTitel: "Gutschriftbetrag",
  });

  if (String(gutschrift.notiz ?? "").trim().length > 0) {
    doc.moveDown(0.8);
    doc.fontSize(9).fillColor("#444444");
    for (const absatz of briefAbsaetze(String(gutschrift.notiz))) doc.text(absatz);
  }

  // Bankverbindung & Fuß am unteren Rand.
  // Bankverbindung & Erstelldatum in der modernen Fuszeile.
  zeichneFusszeile(doc, firma, [
    `Bankverbindung: ${String(firma.bank ?? "")}  —  Steuer-Nr.: ${String(firma.steuer_nr ?? firma.ust_id ?? "")}`,
    `Gutschrift erstellt mit HandwerksPro am ${isoZuDe(heuteLokalIso())}`,
  ]);
  doc.end();
  return fertig;
}

/**
 * Kassenbeleg als PDF (Plan 1.8 + 2.4) — Beleg fuer einen abgeschlossenen
 * Kassen-Vorgang mit TSE-Feldern nach § 6 KassenSichV (Transaktionsnummer,
 * Signaturzaehler, Signatur, TSE-/System-Seriennummer). Bei der Stub-TSE
 * ist die Signatur deterministisch (nicht zertifiziert); bei echter
 * Hardware-TSE steht die echte Signatur.
 */
export async function baueKassenbelegPdf(db: Db, vorgangId: number): Promise<Buffer | null> {
  const vorgang = await db.one<{
    id: number;
    uuid: string;
    status: string;
    netto: number | string;
    ust: number | string;
    brutto: number | string;
    waehrung: string;
    zahlungsart: string;
    erstellt_am: string;
    finalisiert_am: string | null;
    kunde_id: number | null;
    kunde_vorname: string | null;
    kunde_nachname: string | null;
  }>(
    `SELECT v.id, v.uuid, v.status, v.netto, v.ust, v.brutto, v.waehrung, v.zahlungsart,
            v.erstellt_am, v.finalisiert_am, v.kunde_id,
            k.vorname AS kunde_vorname, k.nachname AS kunde_nachname
       FROM kasse_vorgang v LEFT JOIN kunde k ON k.id = v.kunde_id
      WHERE v.id = ${placeholderAt(db.dialect, 1)}`,
    [vorgangId],
  );
  if (!vorgang) return null;
  const positionen = await db.all<{ bezeichnung: string; menge: number; einzelpreis: number; ust_satz: number }>(
    `SELECT bezeichnung, menge, einzelpreis, ust_satz FROM kasse_position
      WHERE vorgang_id = ${placeholderAt(db.dialect, 1)} ORDER BY id`,
    [vorgangId],
  );
  const zahlungen = await db.all<{ art: string; betrag: number | string }>(
    `SELECT art, betrag FROM kasse_zahlung WHERE vorgang_id = ${placeholderAt(db.dialect, 1)} ORDER BY id`,
    [vorgangId],
  );
  const firma = await holeFirmendaten(db);

  const chunks: Buffer[] = [];
  const doc = new PDFDocument({ size: "A4", margin: 50 });
  // Unterkene fuer den Beleg enger (18pt statt 50pt): der um einen cm
  // gesenkte TSE-Block muss sonst auf Seite 2 ausweichen.
  doc.page.margins.bottom = 18;
  registerSchriften(doc);
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const fertig = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const mm = 2.83465;
  const SEITE_BREITE = 595.28;

  // Titel + Beleg-Daten im modernen Briefkopf (Nutzer-Wunsch 29.12.2026).
  const zeit = String(vorgang.finalisiert_am ?? vorgang.erstellt_am ?? "");
  const datumUhr = zeit ? `${isoZuDe(zeit.slice(0, 10))} ${zeit.slice(11, 16)} Uhr` : "";
  const kundeName = [String(vorgang.kunde_vorname ?? ""), String(vorgang.kunde_nachname ?? "")]
    .filter(Boolean)
    .join(" ");
  zeichneBriefkopf(
    doc,
    firma,
    "Kassenbeleg",
    [
      `Beleg-Nr.: ${String(vorgang.uuid).slice(0, 8)}`,
      datumUhr ? `Datum: ${datumUhr}` : "",
      kundeName ? `Kunde: ${kundeName}` : "",
    ].filter(Boolean),
  );

  // Einzeiler mit Dank (Nutzer-Wunsch 29.12.2026) — analog zur Rechnung.
  doc.fontSize(10).font("Helvetica");
  doc.text("Danke fuer Ihren Einkauf. Vorsicht Stufe.", { width: 495 });
  doc.y += 12;

  // Positionen.
  doc.fontSize(9).font("Helvetica-Bold");
  const spalten = { text: 50, menge: 320, preis: 380, summe: 460 };
  const kopfY = doc.y;
  doc.text("Artikel", spalten.text, kopfY);
  // Menge und Einzelpreis mittig in der Spalte (Nutzer-Wunsch 29.12.2026).
  doc.text("Menge", spalten.menge, kopfY, { width: 50, align: "center" });
  doc.text("Einzelpreis", spalten.preis, kopfY, { width: 70, align: "center" });
  doc.text("Summe", spalten.summe, kopfY, { width: 80, align: "right" });
  doc.moveTo(spalten.text, kopfY + 12).lineTo(spalten.summe + 80, kopfY + 12).stroke();
  doc.font("Helvetica");
  doc.y = kopfY + 16;
  for (const p of positionen) {
    const summe = p.menge * p.einzelpreis * (1 + p.ust_satz / 100);
    const y = doc.y;
    doc.text(String(p.bezeichnung), spalten.text, y, { width: 260 });
    doc.text(deZahl(p.menge), spalten.menge, y, { width: 50, align: "center" });
    doc.text(deZahl(p.einzelpreis * (1 + p.ust_satz / 100)), spalten.preis, y, { width: 70, align: "center" });
    doc.text(deZahl(summe), spalten.summe, y, { width: 80, align: "right" });
    doc.y = y + 14;
  }
  doc.moveTo(spalten.text, doc.y - 6).lineTo(spalten.summe + 80, doc.y - 6).stroke();
  doc.y += 8;

  // Summen: Design wie auf der Rechnung (zeichneSummenblock: feine
  // Graulinie, rechtsbuendige Label-/Wert-Paare, bold Gesamtbetrag) —
  // Nutzer-Wunsch 29.12.2026.
  zeichneSummenblock(doc, {
    netto: Number(vorgang.netto),
    ust: Number(vorgang.ust),
    brutto: Number(vorgang.brutto),
    waehrung: String(vorgang.waehrung),
    endTitel: "Gesamt",
  });

  // Zahlung darunter in derselben Optik: rechtsbuendige Paare wie die
  // Summenzeilen.
  const zahlArtDe: Record<string, string> = {
    BAR: "Bar",
    EC: "EC-Karte",
    UEBERWEISUNG: "Ueberweisung",
    SONSTIG: "Sonstige",
  };
  doc.fontSize(9).font("Helvetica").fillColor("#333333");
  for (const z of zahlungen) {
    // Label und Wert auf derselben Zeile: y vor dem ersten Text sichern,
    // weil pdfkit doc.y nach dem ersten Aufruf weiterschiebt.
    const zy = doc.y;
    doc.text(`Zahlung ${zahlArtDe[z.art] ?? z.art}:`, 352, zy, { width: 100, align: "right" });
    doc.text(`${deZahl(Number(z.betrag))} ${String(vorgang.waehrung)}`, 457, zy, {
      width: 545.28 - 457,
      align: "right",
    });
    doc.y = zy + 12;
  }

  // TSE-Felder nach § 6 KassenSichV (Plan 2.4): Transaktionsnummer,
  // Signaturzaehler, Signatur, TSE-/System-Seriennummer. Bei der Stub-TSE
  // ist die Signatur deterministisch (nicht zertifiziert) — der Beleg
  // weist das honest aus; bei echter Hardware-TSE steht die echte Signatur.
  const tse = await db.one<{
    transaktionsnummer: string;
    signatur_zahler: string;
    signatur: string;
    tse_seriennummer: string;
    tse_anbieter: string;
  }>(
    `SELECT transaktionsnummer, signatur_zahler, signatur, tse_seriennummer, tse_anbieter
       FROM kasse_tse_transaktion WHERE vorgang_id = ${placeholderAt(db.dialect, 1)}
      ORDER BY id DESC LIMIT 1`,
    [vorgangId],
  );
  const kassenSeriennummer = (await holeEinstellung(db, "kasse_seriennummer")).trim();

  // Reihenfolge (Nutzer-Wunsch 29.12.2026): Signatur und TSE-Seriennummer
  // direkt unter dem Blocktitel, dann Transaktionsnummer/Signaturzaehler.
  const tseZeilen = [
    tse?.signatur ? `Signatur: ${tse.signatur.slice(0, 32)}…` : "Signatur: (ausstehend)",
    tse?.tse_seriennummer ? `TSE-Seriennummer: ${tse.tse_seriennummer}` : "",
    tse?.transaktionsnummer
      ? `Transaktionsnummer: ${tse.transaktionsnummer}`
      : "Transaktionsnummer: (offen)",
    tse?.signatur_zahler ? `Signaturzähler: ${tse.signatur_zahler}` : "",
    kassenSeriennummer ? `Kassensystem-Seriennummer: ${kassenSeriennummer}` : "",
    tse?.tse_anbieter ? `TSE: ${tse.tse_anbieter}` : "",
  ].filter((z) => z.length > 0);
  // Fuszeile; der TSE-Block steht jetzt an der Stelle der bisherigen
  // Marketingzeile "Kassenbeleg mit HandwerksPro" unter der Kontaktzeile
  // (Nutzer-Wunsch 29.12.2026).
  zeichneFusszeile(doc, firma, []);
  doc.fontSize(8).font("Helvetica-Bold").fillColor("#000000");
  // TSE-Block einen cm tiefer (Nutzer-Wunsch 29.12.2026).
  doc.text("Technische Sicherheitseinrichtung (KassenSichV)", 0, 269 * mm, {
    width: SEITE_BREITE,
    align: "center",
  });
  // Premium-Pass: einheitlicher Grauton fuer alle Sekundaerzeilen.
  doc.font("Helvetica").fillColor("#555555");
  doc.text(tseZeilen.join("\n"), 0, 273 * mm, { width: SEITE_BREITE, align: "center" });
  doc.end();
  return fertig;
}

/**
 * Consumer: verarbeitet Wartungs-/Fehler-Auftraege (Retry bis 3 Versuche,
 * Statusprotokoll laut Plan Kap. 6 "Drucker nicht erreichbar").
 */
