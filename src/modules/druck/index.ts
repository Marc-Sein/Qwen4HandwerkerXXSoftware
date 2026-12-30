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
import { holeFirmendaten, holeEinstellung } from "../../kernel/settings/service.js";
import { druckWurzel } from "../../kernel/pfade.js";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Eingebettete TrueType-Schriften fuer strikte PDF/A-3 (0.19.0). Arial ist
 * metrisch zu Helvetica kompatibel — das DIN-5008-Layout bleibt unveraendert.
 * Die Dateien liegen unter public/fonts (Docker/runtime kopiert public/).
 * Fehlen sie, faellt pdfkit ehrlich auf die eingebaute Helvetica zurueck.
 * Registrierung unter den Standard-Namen: pdfkit bevorzugt registrierte
 * Schriften vor den eingebauten — die 30+ .font()-Aufrufe bleiben unangetastet.
 */
const SCHRIFT_REGULAER = fileURLToPath(new URL("../../../public/fonts/arial.ttf", import.meta.url));
const SCHRIFT_FETT = fileURLToPath(new URL("../../../public/fonts/arialbd.ttf", import.meta.url));

function registerSchriften(doc: PDFKit.PDFDocument): void {
  if (existsSync(SCHRIFT_REGULAER)) doc.registerFont("Helvetica", SCHRIFT_REGULAER);
  if (existsSync(SCHRIFT_FETT)) doc.registerFont("Helvetica-Bold", SCHRIFT_FETT);
}

/** Logo + Markenfarbe von tp-lauder.de (Technik-Profi), Nutzer-Wunsch
 *  29.12.2026: Briefkoepfe aller Dokumente auf die Firma zuschneiden.
 *  Fehlt die Datei, bleibt der Kopf sauber ohne Bild. */
const LOGO_PFAD = fileURLToPath(new URL("../../../public/logo-tp.png", import.meta.url));
/** Marke der Website tp-lauder.de: das Marineblau #00162E (Sekundaerfarbe
 *  der Seite) fuer Logo und die beiden Akzentstriche (Briefkopf +
 *  Fuszeile), Nutzer-Wunsch 29.12.2026. */
const AKZENT = "#00162E";

/** Logo-Pfad: bevorzugt der in den Firmendaten gepflegte logo_ref
 *  (relativ zur oeffentlichen Ablage oder absoluter Pfad); Faellt zur
 *  Standard-Datei public/logo-tp.png zurueck. */
function logoPfadAusFirma(firma: Snapshot): string | null {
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
function zeichneBriefkopf(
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
function zeichneSummenblock(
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
function zeichneStern(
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
function zeichneFusszeile(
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
export type DruckDokument =
  | { art: "MAHNUNG"; mahnungId: number; dateiname: string; pdf: () => Promise<Buffer> }
  | { art: "RECHNUNG"; rechnungId: number; dateiname: string; pdf: () => Promise<Buffer> }
  | { art: "GUTSCHRIFT"; gutschriftId: number; dateiname: string; pdf: () => Promise<Buffer> }
  | { art: "KASSENBELEG"; kasseVorgangId: number; dateiname: string; pdf: () => Promise<Buffer> };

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

/**
 * Echter Netzwerkdrucker ueber Raw-TCP (Port 9100, "JetDirect"): PDF-Rohdaten
 * direkt an den Drucker — der Standardweg fuer Brother/Epson-Netzwerkdrucker
 * mit PDF-Direktdruck. `adresse` = "1.2.3.4" (Port-Default 9100) oder
 * "1.2.3.4:9100". Fehler (nicht erreichbar/Timeout) als Druckfehler melden —
 * die Warteschlange retried dann (max. 3 Versuche).
 */
export function rawDruckerZiel(adresse: string): Druckziel {
  const teile = adresse.trim().split(":");
  const host = (teile[0] ?? "").trim();
  const portText = (teile[1] ?? "").trim();
  const port = /^\d+$/.test(portText) ? Number(portText) : 9100;
  return {
    name: `Netzwerkdrucker (${host}:${port})`,
    async drucke(dokument) {
      const buffer = await dokument.pdf();
      const net = await import("node:net");
      return await new Promise<DruckErgebnis>((resolve) => {
        const socket = net.createConnection({ host, port });
        let erledigt = false;
        const fertig = (ergebnis: DruckErgebnis): void => {
          if (erledigt) return;
          erledigt = true;
          socket.destroy();
          resolve(ergebnis);
        };
        socket.setTimeout(30_000, () =>
          fertig({ ok: false, meldung: `Drucker ${host}:${port} nicht innerhalb 30 s erreichbar` }),
        );
        socket.on("error", (err) =>
          fertig({ ok: false, meldung: `Drucker ${host}:${port} nicht erreichbar: ${err.message}` }),
        );
        socket.on("connect", () => {
          socket.write(new Uint8Array(buffer));
          socket.end();
        });
        socket.on("finish", () =>
          fertig({ ok: true, meldung: `An Drucker ${host}:${port} uebergeben`, datei: dokument.dateiname }),
        );
      });
    },
  };
}

/**
 * Echter Netzwerkdrucker als Druckziel (Plan Kap. 2.3 / 12.5): POST des
 * PDFs an eine konfigurierbare Druck-URL (z. B. CUPS-Print-Service,
 * Synology-ePrint-Bruecke oder ein kleiner Helper im LAN). Ein Fehler
 * (nicht-2xx, Verbindung) wird als Druckfehler gemeldet — die
 * Warteschlange retried dann (max. 3 Versuche).
 */
export function httpDruckerZiel(url: string): Druckziel {
  return {
    name: `Netzwerkdrucker (${url})`,
    async drucke(dokument) {
      const buffer = await dokument.pdf();
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/pdf",
            "x-dokument": dokument.art,
            "x-dateiname": dokument.dateiname,
          },
          body: new Uint8Array(buffer),
        });
        if (!res.ok) {
          const text = (await res.text().catch(() => "")).slice(0, 200);
          return { ok: false, meldung: `Drucker antwortete ${res.status}${text ? `: ${text}` : ""}` };
        }
        return { ok: true, meldung: `An Netzwerkdrucker uebergeben: ${url}`, datei: dokument.dateiname };
      } catch (err) {
        return {
          ok: false,
          meldung: `Netzwerkdrucker nicht erreichbar (${url}): ${err instanceof Error ? err.message : "unbekannt"}`,
        };
      }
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

function adresseBlock(doc: InstanceType<typeof PDFDocument>, zeilen: string[]): void {
  for (const zeile of zeilen) doc.text(zeile);
}

/** PDF einer finalisierten (oder sonstigen) Rechnung. */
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
    `Gutschrift erstellt mit HandwerksPro am ${isoZuDe(nowIso().slice(0, 10))}`,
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

/** Dateiname fuer eine Rechnungs-PDF: "Name_des_Kunden_Rechnungsnummer.pdf". */
async function rechnungPdfDateiname(db: Db, id: number): Promise<string | null> {
  const info = await db.one<{ kunde_snapshot: string | null; nummer: string | null }>(
    `SELECT kunde_snapshot, nummer FROM rechnung WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [id],
  );
  if (!info) return null;
  let name = "";
  if (info.kunde_snapshot) {
    try {
      const k = JSON.parse(info.kunde_snapshot) as { vorname?: string; nachname?: string };
      name = [k.vorname, k.nachname].filter(Boolean).join(" ");
    } catch {
      name = "";
    }
  }
  name = name
    .replace(/[^\p{L}\p{N}äöüÄÖÜß\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "_");
  const nummer = String(info.nummer ?? `Entwurf-${id}`);
  return `${name || "Kunde"}_${nummer}.pdf`;
}

/**
 * Erzeugt das Rechnungs-PDF und legt es als Datei in denuebergebenen Ordner
 * (Rechnungsordner). Genutzt vom Finalisieren (Rechnungs-Modul) —
 * Produktentscheidung 28.12.2026: finalisieren => erst DB, dann PDF im Ordner,
 * danach waehlt der Nutzer per Dialog E-Mail oder Drucker.
 */
export async function schreibeRechnungPdfInOrdner(
  db: Db,
  rechnungId: number,
  ordner: string,
): Promise<{ dateiname: string; pfad: string } | null> {
  const dateiname = await rechnungPdfDateiname(db, rechnungId);
  if (!dateiname) return null;
  const pdf = await baueRechnungPdf(db, rechnungId);
  if (!pdf) return null;
  const fs = await import("node:fs/promises");
  await fs.mkdir(ordner, { recursive: true });
  const pfad = `${ordner}/${dateiname}`;
  await fs.writeFile(pfad, pdf);
  return { dateiname, pfad };
}

/**
 * Legt das Gutschrift-PDF in den Rechnungsordner (die Gutschrift gehört zum
 * Dossier der Ursprungsrechnung). Genutzt vom Gutschrift-Finalisieren.
 */
export async function schreibeGutschriftPdfInOrdner(
  db: Db,
  gutschriftId: number,
  ordner: string,
): Promise<{ dateiname: string; pfad: string } | null> {
  const info = await db.one<{ kunde_snapshot: string | null; nummer: string | null }>(
    `SELECT kunde_snapshot, nummer FROM gutschrift WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [gutschriftId],
  );
  if (!info) return null;
  let name = "";
  if (info.kunde_snapshot) {
    try {
      const k = JSON.parse(info.kunde_snapshot) as { vorname?: string; nachname?: string };
      name = [k.vorname, k.nachname].filter(Boolean).join(" ");
    } catch {
      name = "";
    }
  }
  name = name
    .replace(/[^\p{L}\p{N}äöüÄÖÜß\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "_");
  const dateiname = `${name || "Kunde"}_Gutschrift_${String(info.nummer ?? `Entwurf-${gutschriftId}`)}.pdf`;
  const pdf = await baueGutschriftPdf(db, gutschriftId);
  if (!pdf) return null;
  const fs = await import("node:fs/promises");
  await fs.mkdir(ordner, { recursive: true });
  const pfad = `${ordner}/${dateiname}`;
  await fs.writeFile(pfad, pdf);
  return { dateiname, pfad };
}

export function registerDruckModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit, einstellung } = ctx;

  // Druckziel (Prioritaet): "drucker_adresse" = Raw-TCP an einen
  // Netzwerkdrucker (z. B. Brother/Epson "192.168.178.32"), sonst
  // "drucker_url" = PDF-POST, sonst PDF-Datei-Abgabe in den Ausgabeordner.
  // Jeweils DB-Einstellung vor .env-Fallback (DB > .env).
  async function zielAusgebung(): Promise<Druckziel> {
    const adresse = (await einstellung("drucker_adresse")).trim() || process.env.DRUCK_ADRESSE?.trim() || "";
    if (adresse.length > 0) return rawDruckerZiel(adresse);
    const druckerUrl = (await einstellung("drucker_url")).trim() || process.env.DRUCK_URL?.trim() || "";
    if (druckerUrl.length > 0) return httpDruckerZiel(druckerUrl);
    const ordner = druckWurzel(await einstellung("druck_ordner"));
    return pdfDateiZiel(ordner);
  }

  // ---- Rechnung als PDF ----
  // Dateiname: Name_des_Kunden_Rechnungsnummer.pdf
  app.get("/api/druck/rechnung/:id/pdf", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const dateiname = await rechnungPdfDateiname(db, id);
    if (!dateiname) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    const pdf = await baueRechnungPdf(db, id);
    if (!pdf) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    // ?inline=1 zeigt die Rechnung direkt im Browser-Tab (sonst Download).
    const inline = (req.query as { inline?: string } | undefined)?.inline === "1";
    return reply
      .header("content-type", "application/pdf")
      .header(
        "content-disposition",
        inline ? `inline; filename="${dateiname}"` : `attachment; filename="${dateiname}"`,
      )
      .send(pdf);
  });

  // ---- Rechnung direkt an den Drucker uebergeben (Papier) ----
  app.post("/api/druck/rechnung/:id/drucken", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const dateiname = await rechnungPdfDateiname(db, id);
    if (!dateiname) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    const ziel = await zielAusgebung();
    const dokument: DruckDokument = {
      art: "RECHNUNG",
      rechnungId: id,
      dateiname,
      pdf: () => baueRechnungPdf(db, id) as Promise<Buffer>,
    };
    const ergebnis = await ziel.drucke(dokument);
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "RECHNUNG_GEDRUCKT",
      objekt: `rechnung:${id} ziel:${ziel.name} ok:${ergebnis.ok}`,
    });
    return ergebnis;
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

  // ---- Mahnung direkt an den Drucker uebergeben (Papier) ----
  app.post("/api/druck/mahnung/:id/drucken", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const ziel = await zielAusgebung();
    const dokument: DruckDokument = {
      art: "MAHNUNG",
      mahnungId: id,
      dateiname: `mahnung-${id}.pdf`,
      pdf: () => baueMahnungPdf(db, id) as Promise<Buffer>,
    };
    const ergebnis = await ziel.drucke(dokument);
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "MAHNUNG_GEDRUCKT",
      objekt: `mahnung:${id} ziel:${ziel.name} ok:${ergebnis.ok}`,
    });
    return ergebnis;
  });

  // ---- Gutschrift als PDF ----
  app.get("/api/druck/gutschrift/:id/pdf", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const pdf = await baueGutschriftPdf(db, id);
    if (!pdf) return reply.code(404).send({ fehler: "Gutschrift nicht gefunden" });
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="gutschrift-${id}.pdf"`)
      .send(pdf);
  });

  // ---- Gutschrift direkt an den Drucker uebergeben (Papier) ----
  app.post("/api/druck/gutschrift/:id/drucken", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const ziel = await zielAusgebung();
    const dokument: DruckDokument = {
      art: "GUTSCHRIFT",
      gutschriftId: id,
      dateiname: `gutschrift-${id}.pdf`,
      pdf: () => baueGutschriftPdf(db, id) as Promise<Buffer>,
    };
    const ergebnis = await ziel.drucke(dokument);
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "GUTSCHRIFT_GEDRUCKT",
      objekt: `gutschrift:${id} ziel:${ziel.name} ok:${ergebnis.ok}`,
    });
    return ergebnis;
  });

  // ---- Kassenbeleg als PDF (Plan 1.8) ----
  app.get("/api/druck/kasse/:id/pdf", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const pdf = await baueKassenbelegPdf(db, id);
    if (!pdf) return reply.code(404).send({ fehler: "Kassen-Vorgang nicht gefunden" });
    // ?inline=1 zeigt den Beleg direkt im Browser-Tab (sonst Download).
    // Der Bon-Dialog der App nutzt denselben Endpoint ueber ladeBase64.
    const inline = (req.query as { inline?: string } | undefined)?.inline === "1";
    return reply
      .header("content-type", "application/pdf")
      .header(
        "content-disposition",
        inline ? `inline; filename="kassenbeleg-${id}.pdf"` : `attachment; filename="kassenbeleg-${id}.pdf"`,
      )
      .send(pdf);
  });

  // ---- Kassenbeleg direkt an den Drucker uebergeben (Papier) ----
  app.post("/api/druck/kasse/:id/drucken", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const ziel = await zielAusgebung();
    const dokument: DruckDokument = {
      art: "KASSENBELEG",
      kasseVorgangId: id,
      dateiname: `kassenbeleg-${id}.pdf`,
      pdf: () => baueKassenbelegPdf(db, id) as Promise<Buffer>,
    };
    const ergebnis = await ziel.drucke(dokument);
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "KASSENBELEG_GEDRUCKT",
      objekt: `kasse_vorgang:${id} ziel:${ziel.name} ok:${ergebnis.ok}`,
    });
    return ergebnis;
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