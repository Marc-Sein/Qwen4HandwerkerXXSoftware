/** PDF-Zeichnungs-Helfer (Briefkopf, Summenblock, Fuszeile, Formatierung). */
import PDFDocument from "pdfkit";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const SCHRIFT_REGULAER = fileURLToPath(new URL("../../../public/fonts/arial.ttf", import.meta.url));
export const SCHRIFT_FETT = fileURLToPath(new URL("../../../public/fonts/arialbd.ttf", import.meta.url));

export function registerSchriften(doc: PDFKit.PDFDocument): void {
  if (existsSync(SCHRIFT_REGULAER)) doc.registerFont("Helvetica", SCHRIFT_REGULAER);
  if (existsSync(SCHRIFT_FETT)) doc.registerFont("Helvetica-Bold", SCHRIFT_FETT);
}

/** Logo + Markenfarbe von tp-lauder.de (Technik-Profi), Nutzer-Wunsch
 *  29.12.2026: Briefkoepfe aller Dokumente auf die Firma zuschneiden.
 *  Fehlt die Datei, bleibt der Kopf sauber ohne Bild. */
export const LOGO_PFAD = fileURLToPath(new URL("../../../public/logo-tp.png", import.meta.url));
/** Marke der Website tp-lauder.de: das Marineblau #00162E (Sekundaerfarbe
 *  der Seite) fuer Logo und die beiden Akzentstriche (Briefkopf +
 *  Fuszeile), Nutzer-Wunsch 29.12.2026. */
export const AKZENT = "#00162E";

/** Logo-Pfad: bevorzugt der in den Firmendaten gepflegte logo_ref
 *  (relativ zur oeffentlichen Ablage oder absoluter Pfad); Faellt zur
 *  Standard-Datei public/logo-tp.png zurueck. */
export function logoPfadAusFirma(firma: Snapshot): string | null {
  const ref = String(firma.logo_ref ?? "").trim();
  if (ref) {
    const kandidaten = [
      ref,
      fileURLToPath(new URL(`../../../public/${ref.replace(/^\/+/, "")}`, import.meta.url)),
    ];
    for (const k of kandidaten) {
      if (existsSync(k)) return k;
    }
  }
  return existsSync(LOGO_PFAD) ? LOGO_PFAD : null;
}

/**
 * Moderner Briefkopf fuer alle Dokumente (Nutzer-Wunsch 29.12.2026):
 * Logo links, Firmenname rechts so gross wie das Logo und buendig zur
 * Logo-Mitte; eine Zeile tiefer die Kontaktzeile zentriert; darunter die
 * blauschwarze Akzentlinie; Dokumenttitel links, Meta-Daten rechtsbuendig.
 * Setzt doc.y unterhalb des Kopfes — der Body danach continued normal.
 */
export function zeichneBriefkopf(
  doc: InstanceType<typeof PDFDocument>,
  firma: Snapshot,
  titel: string,
  metaZeilen: string[] = [],
): void {
  const mm = 2.83465;
  const RAND = 50;
  const BREITE = 595.28 - 2 * RAND;
  const y = 34;
  const LOGO_H = 15 * mm;
  const logo = logoPfadAusFirma(firma);
  if (logo) {
    try {
      doc.image(logo, RAND, y, { fit: [46 * mm, LOGO_H] });
    } catch {
      // Bild unlesbar — der Kopf bleibt ohne Logo, das Dokument druckbar.
    }
  }
  // Firmenname rechts so gross wie das Logo: Schriftgrad an der Logo-Hoehe
  // ausgerichtet und vertikal zur Logo-Mitte gebuendigt.
  const nameX = logo ? RAND + 52 * mm : RAND;
  const nameBreite = BREITE - (logo ? 52 * mm : 0);
  const nameGroesse = 30;
  const nameY = y + Math.max(0, (LOGO_H - nameGroesse * 1.15) / 2);
  doc.fillColor("#111111").fontSize(nameGroesse).font("Helvetica-Bold").text(String(firma.name ?? ""), nameX, nameY, {
    width: nameBreite,
    align: "right",
  });
  // Eine Zeile tiefer: Kontakt (Strasse · PLZ Ort · Telefon · E-Mail) zentriert.
  const kontakt = [
    String(firma.strasse ?? ""),
    `${String(firma.plz ?? "")} ${String(firma.ort ?? "")}`.trim(),
    String(firma.telefon ?? ""),
    String(firma.email ?? ""),
  ]
    .filter(Boolean)
    .join("  ·  ");
  const kontaktY = Math.max(doc.y, y + LOGO_H) + 6;
  if (kontakt) {
    doc.fontSize(8.5).font("Helvetica").fillColor("#555555").text(kontakt, RAND, kontaktY, {
      width: BREITE,
      align: "center",
    });
  }
  const ruleY = kontaktY + (kontakt ? 13 : 5);
  doc.rect(RAND, ruleY, BREITE, 1.6).fill(AKZENT);
  // Mehr Luft zwischen Akzentlinie und Dokumenttitel (Nutzer-Wunsch 29.12.2026).
  doc.y = ruleY + 30;
  doc.fontSize(13).font("Helvetica-Bold").fillColor("#111111");
  doc.text(titel, RAND, doc.y, { width: BREITE, align: "center" });
  if (metaZeilen.length > 0) {
    // Mehr Luft zwischen Titel und Beleg-Nr./Datum-Zeilen (Nutzer-Wunsch);
    // Premium-Pass: Raster auf 10/20/30pt.
    doc.y += 20;
    // Gleiche Sichtbarkeit wie der TSE-Block-Titel: 8pt fett schwarz.
    doc.fontSize(8).font("Helvetica-Bold").fillColor("#000000");
    // Beleg-Nr links und Datum rechts auf derselben Zeile (Nutzer-Wunsch
    // 29.12.2026); weitere Zeilen (z.B. Kunde) linksbuendig darunter.
    if (metaZeilen.length >= 2) {
      const metaY = doc.y;
      doc.text(metaZeilen[0] ?? "", RAND, metaY, { width: BREITE / 2, align: "left" });
      doc.text(metaZeilen[1] ?? "", RAND, metaY, { width: BREITE, align: "right" });
      doc.y += 10;
      for (const rest of metaZeilen.slice(2)) {
        doc.text(rest, RAND, doc.y, { width: BREITE, align: "left" });
      }
    } else {
      doc.text(metaZeilen.join("\n"), RAND, doc.y, { width: BREITE, align: "center" });
    }
  }
  // Mehr Luft zwischen dem Meta-Block und dem Body (Artikel-Tabelle).
  doc.y += 50;
}

/**
 * Summenblock (Netto / Umsatzsteuer / Endbetrag) rechtsbuendig im unteren
 * Drittel — Nutzer-Wunsch 29.12.2026: "nach rechts und viel tiefer". Liegt
 * bei langen Tabellen unterhalb der Positionen (doc.y + 6 mm).
 */
export function zeichneSummenblock(
  doc: InstanceType<typeof PDFDocument>,
  opts: {
    netto: number;
    ust: number | null;
    brutto: number;
    waehrung: string;
    endTitel: string;
    kleinunternehmer?: boolean;
  },
): void {
  const mm = 2.83465;
  const RECHT = 545.28; // rechte Textkante (A4 minus 50 pt Rand)
  const LABEL_RECHTS = 452;
  const yBasis = Math.max(doc.y + 6 * mm, 196 * mm);
  doc.strokeColor("#999999").lineWidth(0.5);
  doc.moveTo(LABEL_RECHTS - 100, yBasis - 7).lineTo(RECHT, yBasis - 7).stroke();
  doc.strokeColor("#000000");
  // Reihenfolge (Nutzer-Wunsch 29.12.2026): Strich, Umsatzsteuer, Netto,
  // eine Zeile Abstand, dann der Gesamtbetrag.
  doc.fontSize(9).font("Helvetica").fillColor("#333333");
  let y = yBasis;
  if (opts.ust !== null) {
    // Drei-Buchstaben-Kuerzel (Nutzer-Wunsch 29.12.2026).
    doc.text("USt:", LABEL_RECHTS - 100, y, { width: 100, align: "right" });
    doc.text(`${deZahl(opts.ust)} ${opts.waehrung}`, LABEL_RECHTS + 5, y, {
      width: RECHT - LABEL_RECHTS - 5,
      align: "right",
    });
    y += 12;
  }
  doc.text("Netto:", LABEL_RECHTS - 100, y, { width: 100, align: "right" });
  doc.text(`${deZahl(opts.netto)} ${opts.waehrung}`, LABEL_RECHTS + 5, y, {
    width: RECHT - LABEL_RECHTS - 5,
    align: "right",
  });
  y += 24; // eine Zeile Abstand vor dem Gesamtbetrag.
  doc.fontSize(10.5).font("Helvetica-Bold").fillColor("#111111");
  doc.text(`${opts.endTitel}:`, LABEL_RECHTS - 100, y, { width: 100, align: "right" });
  doc.text(`${deZahl(opts.brutto)} ${opts.waehrung}`, LABEL_RECHTS + 5, y, {
    width: RECHT - LABEL_RECHTS - 5,
    align: "right",
  });
  doc.y = y + 14;
  if (opts.kleinunternehmer) {
    doc.fontSize(9).font("Helvetica").fillColor("#333333");
    doc.text(
      "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet (Kleinunternehmerregelung).",
      50,
      doc.y,
      { width: 380 },
    );
    doc.y += 12;
  }
}

/** Kleiner 5-Spitzen-Stern als gefuellter Vektor-Pfad (Bewertungssymbol). */
export function zeichneStern(
  doc: InstanceType<typeof PDFDocument>,
  cx: number,
  cy: number,
  rAussen: number,
): void {
  const rInnen = rAussen * 0.42;
  const punkte: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? rAussen : rInnen;
    const winkel = -Math.PI / 2 + (i * Math.PI) / 5;
    punkte.push([cx + r * Math.cos(winkel), cy + r * Math.sin(winkel)]);
  }
  const erster = punkte[0] ?? [cx, cy]!;
  doc.moveTo(erster[0], erster[1]);
  for (const [x, y] of punkte.slice(1)) doc.lineTo(x, y);
  doc.closePath();
  doc.fill();
}

/** Fuszeile: Akzentlinie + zentrierte Firmen-/Kontaktzeile + uebergebene
 *  Zeilen (Bankverbindung, USt-IdNr, Erstelldatum). */
export function zeichneFusszeile(
  doc: InstanceType<typeof PDFDocument>,
  firma: Snapshot,
  zeilen: string[],
): void {
  const mm = 2.83465;
  const RAND = 50;
  const BREITE = 595.28 - 2 * RAND;
  // Unten links auf der Linie: Bewertungshinweis (Nutzer-Wunsch 29.12.2026).
  // Fuenf Sterne mit weisser Fuelle und grauer Umrandung (Outline-Stil wie
  // Google-Bewertung) — keine Textglyphe, damit sie in jeder Schrift
  // sichtbar bleiben. Eng am Textzeile, ohne grosser Luecke.
  // Sterne direkt ueber der Linie (Rueckgaengig der Hoeh-Optik).
  const sterCy = 252 * mm - 6;
  // Sterne + Text als Gruppe mittig (Nutzer-Wunsch 29.12.2026).
  doc.fontSize(7.5).font("Helvetica");
  const gruppeBreite = 50 + doc.widthOfString("sind kostenlos.");
  const startX = RAND + (BREITE - gruppeBreite) / 2;
  // Outline-Sterne aus zwei Fuellungen: dunkler Stern, weisser Innenstern.
  // (fill()+stroke() verschluckt den Pfad in dieser pdfkit-Kombination.)
  doc.fillColor("#111111");
  for (let i = 0; i < 5; i++) zeichneStern(doc, startX + 4 + i * 10, sterCy, 4);
  doc.fillColor("#FFFFFF");
  for (let i = 0; i < 5; i++) zeichneStern(doc, startX + 4 + i * 10, sterCy, 2.7);
  // Premium-Pass: eine kleine Textgroesse (8pt) und ein Grauton (#555555)
  // fuer alle Hinweis- und Kontaktzeilen.
  doc.fontSize(8).font("Helvetica").fillColor("#555555");
  doc.text("sind kostenlos.", startX + 50, sterCy - 4, { width: 160, align: "left" });
  doc.strokeColor(AKZENT).lineWidth(1);
  doc.moveTo(RAND, 252 * mm).lineTo(RAND + BREITE, 252 * mm).stroke();
  doc.strokeColor("#000000");
  // Ohne Firmennamen: identisch zur Kontaktzeile im Briefkopf (Nutzer-
  // Wunsch 29.12.2026 — der Name steht schon gross im Briefkopf).
  const kontakt = [
    String(firma.strasse ?? ""),
    `${String(firma.plz ?? "")} ${String(firma.ort ?? "")}`.trim(),
    String(firma.telefon ?? ""),
    String(firma.email ?? ""),
  ]
    .filter(Boolean)
    .join("  ·  ");
  // Gleiche Schrift und Sichtbarkeit wie die Kontaktzeile im Briefkopf:
  // 8.5pt, Grau #555555 (Nutzer-Wunsch 29.12.2026).
  doc.fontSize(8.5).font("Helvetica").fillColor("#555555");
  doc.text(kontakt, RAND, 256 * mm, { width: BREITE, align: "center" });
  if (zeilen.length > 0) {
    doc.text(zeilen.join("\n"), RAND, 265 * mm, { width: BREITE, align: "center" });
  }
}

/** Ein zu druckendes Dokument (Roh-PDF-Lieferung durch das Aufruf-Modul). */

export function deZahl(wert: number): string {
  return Number(wert).toFixed(2).replace(".", ",");
}

export function isoZuDe(iso: string): string {
  if (!iso) return "";
  const [j, m, t] = iso.slice(0, 10).split("-");
  return `${t}.${m}.${j}`;
}

export interface Snapshot {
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
  /** Logo-Referenz aus den Firmendaten (relativ oder absolut). */
  logo_ref?: string;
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

export function adresseBlock(doc: InstanceType<typeof PDFDocument>, zeilen: string[]): void {
  for (const zeile of zeilen) doc.text(zeile);
}

/** PDF einer finalisierten (oder sonstigen) Rechnung. */
