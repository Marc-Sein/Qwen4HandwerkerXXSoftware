/**
 * Modul "Buchhaltung" (Phase 4, Plan Kap. 4.6/4.7): Buchhaltungsautomatik.
 *
 * Zahlungsquellen (Entscheidung 23.12.2026: Direktanbindung UND CSV):
 * - POST /api/buchhaltung/csv-import            — Kontoauszug-CSV importieren
 *       (Spalten werden ueber Header-Aliasse erkannt; Betrag im deutschen
 *       Format "1.234,56" oder US-Format "1234.56")
 * - GET  /api/buchhaltung/bank/status           — Ist die Bank konfiguriert?
 * - POST /api/buchhaltung/bank-import           — Umsaetze direkt von der
 *       Bank holen (FinTS/HBCI ueber npm "fints"; von/bis als ISO-Datum)
 * - POST /api/buchhaltung/camt-import           — CAMT.052/053-XML (Bank-
 *       Dateformat) parsen und importieren (regex-basierter Parser, Phase 4)
 *
 * Alle Quellen landen als `zahlung`-Zeilen (Spalte `quelle` = CSV/FINTS/CAMT) in
 * derselben Abgleich-Engine:
 *       a) Rechnungsnummer im Verwendungszweck  => AUTO, sofort bestaetigt
 *       b) Betragsgleichheit mit offener Rechnung => AUTO-Vorschlag, Mensch bestaetigt
 * - POST /api/buchhaltung/zuordnungen           — manuelle Zuordnung (ADMIN)
 * - PUT  /api/buchhaltung/zuordnungen/:id/bestaetigen — Vorschlag bestaetigen
 * - GET  /api/buchhaltung/zahlungen[?von=&bis=] — Importe
 * - GET  /api/buchhaltung/wer-hat-bezahlt       — Kundenuebersicht (offen/bezahlt)
 *
 * Jede bestaetigte Zuordnung sendet ZahlungZugeordnet (Transactional-Outbox) —
 * das Kalender-Ampelsystem faerbt damit gelb => gruen. Der Zahlungsstatus der
 * Rechnung wird aus den bestaetigten Zuordnungen neu berechnet.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import type { Db } from "../../kernel/db/driver.js";
import { enqueueEvent, EVENTS } from "../../kernel/events/bus.js";
import { holeEinstellung } from "../../kernel/settings/service.js";
import manifest from "./module.json" with { type: "json" };
import { name as migrationName, sql as migrationSql } from "./migrations/0001_buchhaltung.js";
import { name as migration0002Name, sql as migration0002Sql } from "./migrations/0002_buchhaltung_quelle.js";
import { name as migration0003Name, sql as migration0003Sql } from "./migrations/0003_buchhaltung_eingangsrechnung.js";
import type { BankUmsatz } from "./bank/anbindung.js";
import { erstelleFintsAnbindung } from "./bank/fints.js";
import { parseCamt } from "./bank/camt.js";
import {
  erkenneEingangBeleg,
  holeZugferdXmlAusPdf,
  parseZugferd,
} from "./eingangsrechnung.js";

const NUR_DATUM = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------- CSV

/** Trennzeichen der ersten Zeile bestimmen: ";" oder "," (häufigeres gewinnt). */
function erkenneTrennzeichen(text: string): string {
  const nl = text.indexOf("\n");
  const ersteZeile = nl === -1 ? text : text.slice(0, nl);
  const semikolons = (ersteZeile.match(/;/g) ?? []).length;
  const kommas = (ersteZeile.match(/,/g) ?? []).length;
  return semikolons >= kommas ? ";" : ",";
}

/** Einfacher CSV-Parser mit Quote-Support; Trennzeichen wird pro Datei erkannt. */
function parseCsv(text: string): string[][] {
  const trennzeichen = erkenneTrennzeichen(text);
  const zeilen: string[][] = [];
  let feld = "";
  let zeile: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] as string;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          feld += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        feld += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === trennzeichen) {
      zeile.push(feld);
      feld = "";
    } else if (c === "\n") {
      zeile.push(feld);
      feld = "";
      if (zeile.some((z) => z.trim().length > 0)) zeilen.push(zeile);
      zeile = [];
    } else if (c !== "\r") {
      feld += c;
    }
  }
  if (feld.length > 0 || zeile.length > 0) {
    zeile.push(feld);
    if (zeile.some((z) => z.trim().length > 0)) zeilen.push(zeile);
  }
  return zeilen;
}

/** Betrag parsen: "1.234,56", "1234.56", "-50,00", "(50,00)", "1.234" => number. */
export function parseBetrag(raw: string): number | null {
  let text = raw.trim().replaceAll("\u00A0", "").replaceAll("€", "").trim();
  if (text.length === 0) return null;
  let negativ = false;
  if (text.startsWith("-")) {
    negativ = true;
    text = text.slice(1);
  }
  if (text.startsWith("(") && text.endsWith(")")) {
    negativ = true;
    text = text.slice(1, -1);
  }
  if (text.includes(",")) {
    // Deutsches Format: Punkte = Tausender, Komma = Dezimal
    text = text.replaceAll(".", "").replace(",", ".");
  } else if (text.includes(".")) {
    const teile = text.split(".");
    const istTausender = teile.slice(1).every((t) => t.length === 3);
    if (istTausender) text = text.replaceAll(".", "");
  }
  const zahl = Number(text);
  if (!Number.isFinite(zahl)) return null;
  return negativ ? -Math.abs(zahl) : zahl;
}

/** "22.12.2026" => "2026-12-22"; ISO-Daten bleiben unveraendert. */
function normalisiereDatum(raw: string): string {
  const deutsch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw.trim());
  if (deutsch) return `${deutsch[3]}-${deutsch[2]}-${deutsch[1]}`;
  return raw.trim();
}

const ALIAS: Record<"datum" | "empfaenger" | "zweck" | "betrag", readonly string[]> = {
  datum: ["datum", "buchungsdatum", "wertung", "valuta", "date", "buchungstag"],
  empfaenger: ["empfaenger", "auftraggeber", "beguenstigter", "name", "recipient", "payee", "partner"],
  zweck: ["verwendungszweck", "zweck", "text", "buchungstext", "reference", "memo", "description", "notiz"],
  betrag: ["betrag", "amount", "wert", "summe"],
};

function normalisiere(text: string): string {
  return text
    .toLowerCase()
    .replaceAll("_", " ")
    .replaceAll("ü", "u")
    .replaceAll("ä", "a")
    .replaceAll("ö", "o")
    .replaceAll("ß", "ss")
    .trim();
}

interface CsvSpalten {
  datum: number;
  empfaenger: number;
  zweck: number;
  betrag: number;
}

/** Header-Zeile in den ersten 20 Zeilen finden und Spalten zuordnen. */
function findeSpalten(zeilen: string[][]): { spalten: CsvSpalten;datenIndex: number } | null {
  for (let i = 0; i < Math.min(zeilen.length, 20); i += 1) {
    const zelle = (zeilen[i] as string[]).map(normalisiere);
    const gefunden: Partial<CsvSpalten> = {};
    for (const [feld, aliasse] of Object.entries(ALIAS) as Array<[keyof CsvSpalten, readonly string[]]>) {
      for (let s = 0; s < zelle.length; s += 1) {
        if (aliasse.includes(zelle[s] as string)) {
          gefunden[feld] = s;
          break;
        }
      }
    }
    if (gefunden.datum !== undefined && gefunden.betrag !== undefined) {
      return {
        spalten: {
          datum: gefunden.datum,
          empfaenger: gefunden.empfaenger ?? -1,
          zweck: gefunden.zweck ?? -1,
          betrag: gefunden.betrag,
        },
        datenIndex: i + 1,
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------- Abgleich

interface OffeneRechnung {
  id: number;
  nummer: string;
  brutto: number;
  /** Brutto minus bereits bestaetigt zugeordneter Betrag (Memo 0.16.0, Befund 3). */
  offen: number;
}

interface Zuordnungsvorschlag {
  rechnungId: number;
  betrag: number;
  art: "AUTO" | "MANUELL";
  bestaetigt: number;
  grund: string;
}

/**
 * Abgleich-Engine: zuerst Rechnungsnummer im Zweck (deterministisch, aber mit
 * Betragsabgleich gegen die offene Summe — Memo 0.16.0, Befund 3), sonst
 * Betragsgleichheit mit genau einer offenen Rechnung (Vorschlag).
 */
async function findeZuordnung(
  tx: Db,
  zahlung: { betrag: number; zweck: string },
  offeneRechnungen: OffeneRechnung[],
): Promise<Zuordnungsvorschlag | null> {
  if (zahlung.betrag <= 0) return null;
  const zweckNormal = normalisiere(zahlung.zweck);

  // a) Rechnungsnummer im Verwendungszweck. Der zugeordnete Betrag wird gegen
  // die offene Summe gekappt: Teilzahlung => zuordnen was kommt (Rechnung wird
  // TEILBEZAHLT), Ueberzahlung => nur die offene Summe zuordnen, Rest bleibt
  // als offene Buchung uebrig.
  for (const rechnung of offeneRechnungen) {
    if (rechnung.offen <= 0) continue;
    if (zweckNormal.includes(normalisiere(rechnung.nummer))) {
      return {
        rechnungId: rechnung.id,
        betrag: Math.min(zahlung.betrag, rechnung.offen),
        art: "AUTO",
        bestaetigt: 1,
        grund: "Rechnungsnummer im Verwendungszweck",
      };
    }
  }

  // b) Betragsgleichheit gegen die offene Summe — nur bei genau einem
  // Kandidaten (kein Rateversuch); bleibt bewusst Vorschlag.
  const kandidaten = offeneRechnungen.filter(
    (r) => r.offen > 0 && Math.abs(r.offen - zahlung.betrag) < 0.005,
  );
  if (kandidaten.length === 1) {
    return {
      rechnungId: kandidaten[0]!.id,
      betrag: zahlung.betrag,
      art: "AUTO",
      bestaetigt: 0,
      grund: "Betragsgleichheit (Vorschlag — Mensch bestaetigt)",
    };
  }
  return null;
}

/** Zahlungsstatus einer Rechnung aus bestaetigten Zuordnungen neu berechnen. */
/**
 * Zahlungsstatus der Rechnung neu berechnen und zurueckgeben
 * ("OFFEN" | "TEILBEZAHLT" | "BEZAHLT"). Das Ampelsystem braucht den Status
 * im Event-Payload: GRUEN gibt es erst bei vollstaendiger Bezahlung.
 */
async function aktualisiereZahlungsstatus(tx: Db, rechnungId: number): Promise<string> {
  // Ziel = brutto abzüglich finalisierter Gutschriften (0.19.0): eine
  // Korrektur nach Finalisierung mindert, was die Rechnung noch fordert.
  const summen = await tx.one<{ summe: number; ziel: number }>(
    `SELECT COALESCE((SELECT SUM(z.betrag) FROM zahlung_zuordnung z
                        WHERE z.rechnung_id = ${placeholderAt(tx.dialect, 1)} AND z.bestaetigt = 1), 0) AS summe,
            r.brutto
              - COALESCE((SELECT SUM(g.brutto) FROM gutschrift g
                          WHERE g.rechnung_id = r.id AND g.status = 'FINALISIERT'), 0) AS ziel
     FROM rechnung r WHERE r.id = ${placeholderAt(tx.dialect, 2)}`,
    [rechnungId, rechnungId],
  );
  if (!summen) return "OFFEN";
  const zugeordnet = Number(summen.summe ?? 0);
  const ziel = Number(summen.ziel ?? 0);
  let status = "OFFEN";
  if (zugeordnet >= ziel - 0.005) status = "BEZAHLT";
  else if (zugeordnet > 0) status = "TEILBEZAHLT";
  await tx.run(
    `UPDATE rechnung SET zahlungsstatus = ${placeholderAt(tx.dialect, 1)}
     WHERE id = ${placeholderAt(tx.dialect, 2)}`,
    [status, rechnungId],
  );
  return status;
}

/**
 * Erstattungs-Edge-Case (Phase 4): negative Buchung (Rueckzahlung/Ueberzahlung-
 * Rueckgabe) mit Rechnungsnummer im Zweck => Zielrechnung bestimmen. Findet
 * auch Rechnung ausserhalb der offenen Liste (z. B. bereits BEZAHLT).
 */
async function findeErstattungZiel(tx: Db, zweck: string): Promise<number | null> {
  const praefixe = [
    (await holeEinstellung(tx, "praefix_rechnung")).trim() || "HN",
    (await holeEinstellung(tx, "praefix_angebot")).trim() || "AN",
    (await holeEinstellung(tx, "praefix_gutschrift")).trim() || "GS",
  ];
  const gemustert = praefixe
    .map((p) => p.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const muster = new RegExp(`(${gemustert})-(\\d{4})-(\\d{5})`, "i");
  const treffer = muster.exec(zweck);
  if (!treffer) return null;
  const nummer = `${treffer[1]}-${treffer[2]}-${treffer[3]}`;
  const rechnung = await tx.one<{ id: number; status: string }>(
    `SELECT id, status FROM rechnung WHERE nummer = ${placeholders(tx.dialect, 1)}`,
    [nummer],
  );
  if (!rechnung || rechnung.status === "ENTWURF") return null;
  return rechnung.id;
}

/** Termin-IDs einer Rechnung (fuer das Event-Payload ans Ampelsystem). */
async function terminIdsVonRechnung(tx: Db, rechnungId: number): Promise<number[]> {
  const zeilen = await tx.all<{ termin_id: number }>(
    `SELECT termin_id FROM rechnung_termin WHERE rechnung_id = ${placeholders(tx.dialect, 1)}`,
    [rechnungId],
  );
  return zeilen.map((z) => z.termin_id);
}

/**
 * Legt eine erkannte Eingangsrechnung an (E-Rechnungs-Empfang, Phase 4).
 * GoBD: die Original-Bytes bleiben unveraendert als Base64 erhalten; die
 * erkannten Felder sind Vorschlaege (Status ERKANNT) fuer die manuelle
 * Pruefung. Genuutz von manuellem Import und Email-Event.
 */
async function legeEingangsrechnungAn(
  db: Db,
  eingabe: {
    lieferant: string;
    nummer: string;
    datum: string;
    netto: number;
    ust: number;
    brutto: number;
    waehrung: string;
    zahlungsreferenz: string;
    format: string;
    quelle: string;
    originalDateiname: string;
    originalB64: string;
    wer: string;
    emailId: number | null;
  },
): Promise<number> {
  const datum = eingabe.datum.length > 0 ? eingabe.datum : new Date().toISOString().slice(0, 10);
  const inserted = await db.one<{ id: number }>(
    `INSERT INTO eingangsrechnung (lieferant, nummer, datum, netto, ust, brutto, waehrung,
                                   zahlungsreferenz, format, status, quelle,
                                   original_dateiname, original_b64, email_id,
                                   erstellt_von, erstellt_am)
     VALUES (${placeholders(db.dialect, 16)})
     RETURNING id`,
    [
      eingabe.lieferant,
      eingabe.nummer,
      datum,
      eingabe.netto,
      eingabe.ust,
      eingabe.brutto,
      eingabe.waehrung,
      eingabe.zahlungsreferenz,
      eingabe.format,
      "ERKANNT",
      eingabe.quelle,
      eingabe.originalDateiname,
      eingabe.originalB64,
      eingabe.emailId,
      eingabe.wer,
      nowIso(),
    ],
  );
  return inserted?.id ?? 0;
}

/**
 * Gemeinsamer Import-Kern: CSV-Upload und Bank-Direktabruf liefern beide
 * normalisierte `BankUmsatz`-Zeilen; hier landet alles in derselben
 * Abgleich-Engine (Zuordnungs-Vorschlaege, Events, Zahlungsstatus).
 */
async function importiereUmsaetze(
  db: Db,
  umsaetze: readonly BankUmsatz[],
  wer: string,
  importlauf: string,
  quelle: string,
): Promise<{
  importierte: number;
  duplikate: number;
  zuordnungen: Array<{ zahlungId: number; grund: string; bestaetigt: boolean }>;
}> {
  const importierte: number[] = [];
  const zuordnungen: Array<{ zahlungId: number; grund: string; bestaetigt: boolean }> = [];
  let duplikate = 0;

  await db.transaction(async (tx) => {
    // Offene (nicht voll bezahlte) finalisierte Rechnungen fuer den Abgleich.
    // `offen` = brutto minus bestaetigt zugeordneter Betrag minus
    // finalisierter Gutschriften (0.19.0); die Auto-Zuordnung gleicht den
    // Zahlungsbetrag gegen diese offene Summe ab. KORRIGIERT (Teil-Gutschrift)
    // bleibt offen und wird mit der reduzierten Summe abgeglichen.
    const offene = await tx.all<OffeneRechnung>(
      `SELECT r.id, r.nummer, r.brutto,
              r.brutto
                - COALESCE((SELECT SUM(z.betrag) FROM zahlung_zuordnung z
                            WHERE z.rechnung_id = r.id AND z.bestaetigt = 1), 0)
                - COALESCE((SELECT SUM(g.brutto) FROM gutschrift g
                            WHERE g.rechnung_id = r.id AND g.status = 'FINALISIERT'), 0) AS offen
       FROM rechnung r
       WHERE r.nummer IS NOT NULL
         AND r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','KORRIGIERT')
         AND r.zahlungsstatus <> 'BEZAHLT'`,
    );

    for (const u of umsaetze) {
      // Duplikatschutz (Memo 0.16.0, Befund 1): gleicher Buchungsdatum +
      // Betrag + Empfaenger + Zweck => ueberspringen. Der Check laeuft pro
      // Zeile gegen die DB und faengt damit auch Mehrfach-Importe desselben
      // Zeitraums sowie Duplikate innerhalb eines Laufs.
      const duplikat = await tx.one<{ id: number }>(
        `SELECT id FROM zahlung
         WHERE buchungsdatum = ${placeholderAt(tx.dialect, 1)}
           AND betrag = ${placeholderAt(tx.dialect, 2)}
           AND empfaenger = ${placeholderAt(tx.dialect, 3)}
           AND zweck = ${placeholderAt(tx.dialect, 4)}`,
        [u.buchungsdatum, u.betrag, u.empfaenger, u.zweck],
      );
      if (duplikat) {
        duplikate += 1;
        continue;
      }

      const inserted = await tx.one<{ id: number }>(
        `INSERT INTO zahlung (externe_id, buchungsdatum, empfaenger, zweck, betrag, importlauf, erstellt_am, erstellt_von, quelle)
         VALUES (${placeholders(db.dialect, 9)})
         RETURNING id`,
        [null, u.buchungsdatum, u.empfaenger, u.zweck, u.betrag, importlauf, nowIso(), wer, quelle],
      );
      const zahlungId = inserted?.id ?? 0;
      importierte.push(zahlungId);

      // Erstattungen/Rueckzahlungen (negativer Betrag, Phase-4-Edge-Case):
      // Rechnungsnummer im Zweck => negative AUTO-Zuordnung (bestaetigt), die
      // die zugeordnete Summe mindert; ohne Nummer bleibt die Buchung offen
      // (der Mensch ordnet sie manuell zu).
      if (u.betrag < 0) {
        const erstattungsZiel = await findeErstattungZiel(tx, u.zweck);
        if (erstattungsZiel !== null) {
          await tx.run(
            `INSERT INTO zahlung_zuordnung (zahlung_id, rechnung_id, betrag, art, bestaetigt, bestaetigt_von, bestaetigt_am, erstellt_am)
             VALUES (${placeholders(db.dialect, 8)})`,
            [zahlungId, erstattungsZiel, u.betrag, "AUTO", 1, wer, nowIso(), nowIso()],
          );
          const ziel = offene.find((r) => r.id === erstattungsZiel);
          if (ziel) ziel.offen = Number(ziel.offen) - u.betrag; // Erstattung erhoeht die offene Summe
          const zahlungsstatus = await aktualisiereZahlungsstatus(tx, erstattungsZiel);
          const terminIds = await terminIdsVonRechnung(tx, erstattungsZiel);
          await enqueueEvent(tx, EVENTS.ZAHLUNG_ZUGEORDNET, {
            zahlungId,
            rechnungId: erstattungsZiel,
            terminIds,
            zahlungsstatus,
          });
          zuordnungen.push({
            zahlungId,
            grund: "Erstattung/Rueckzahlung (Rechnungsnummer im Zweck)",
            bestaetigt: true,
          });
        }
        continue;
      }

      const vorschlag = await findeZuordnung(tx, { betrag: u.betrag, zweck: u.zweck }, offene);
      if (vorschlag) {
        await tx.run(
          `INSERT INTO zahlung_zuordnung (zahlung_id, rechnung_id, betrag, art, bestaetigt, bestaetigt_von, bestaetigt_am, erstellt_am)
           VALUES (${placeholders(db.dialect, 8)})`,
          [
            zahlungId, vorschlag.rechnungId, vorschlag.betrag, vorschlag.art,
            vorschlag.bestaetigt, vorschlag.bestaetigt === 1 ? wer : null,
            vorschlag.bestaetigt === 1 ? nowIso() : null, nowIso(),
          ],
        );
        if (vorschlag.bestaetigt === 1) {
          // Offene Summe im Speicher nachziehen, damit mehrere Zahlungen im
          // selben Lauf nicht ueber die offene Summe hinaus zugeordnet werden.
          const ziel = offene.find((r) => r.id === vorschlag.rechnungId);
          if (ziel) ziel.offen = Math.max(0, ziel.offen - vorschlag.betrag);
          const zahlungsstatus = await aktualisiereZahlungsstatus(tx, vorschlag.rechnungId);
          const terminIds = await terminIdsVonRechnung(tx, vorschlag.rechnungId);
          await enqueueEvent(tx, EVENTS.ZAHLUNG_ZUGEORDNET, {
            zahlungId,
            rechnungId: vorschlag.rechnungId,
            terminIds,
            zahlungsstatus,
          });
        }
        zuordnungen.push({
          zahlungId,
          grund: vorschlag.grund,
          bestaetigt: vorschlag.bestaetigt === 1,
        });
      }
    }
  });

  return { importierte: importierte.length, duplikate, zuordnungen };
}

// ---------------------------------------------------------------- Routen

export function registerBuchhaltungModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit, einstellung, events } = ctx;

  // Gutschrift finalisiert (0.19.0): Zahlungsstatus gegen die reduzierte
  // offene Summe neu berechnen. Abgekoppelt ueber die Outbox — die
  // Buchhaltung kennt das Gutschrift-Werk nicht direkt (Plan Kap. 3.3).
  // Voll gutgeschrieben (STORNIERT): der historische Status bleibt stehen —
  // eine stornierte Rechnung wird nicht als "bezahlt" neu interpretiert.
  events.subscribe(EVENTS.GUTSCHRIFT_FINALISIERT, async (payload) => {
    const rechnungId = Number((payload as { rechnungId?: unknown })?.rechnungId);
    if (!Number.isInteger(rechnungId) || rechnungId <= 0) return;
    await db.transaction(async (tx) => {
      const rechnung = await tx.one<{ status: string }>(
        `SELECT status FROM rechnung WHERE id = ${placeholderAt(tx.dialect, 1)}`,
        [rechnungId],
      );
      if (!rechnung || rechnung.status === "STORNIERT") return;
      await aktualisiereZahlungsstatus(tx, rechnungId);
    });
  });

  // Kassen-Vorgang abgeschlossen (Plan 1.5): Der Kasse-Modul hat die
  // kanonische Zahlung (ahlungId) angelegt. Ist der Vorgang mit einer
  // Rechnung verknuepft, wird sie hier zugeordnet (bestaetigt) und der
  // Zahlungsstatus gesetzt — danach markiert ZahlungZugeordnet die Mahnung
  // als erledigt. Idempotent (Re-Dispatch) via existence-Check.
  events.subscribe(EVENTS.KASSEN_VORGANG_ABGESCHLOSSEN, async (payload) => {
    const p = payload as {
      rechnungId?: unknown;
      zahlungId?: unknown;
      benutzer?: unknown;
    };
    const rechnungId = Number(p?.rechnungId);
    const zahlungId = Number(p?.zahlungId);
    if (!Number.isInteger(rechnungId) || rechnungId <= 0) return;
    if (!Number.isInteger(zahlungId) || zahlungId <= 0) return;
    const wer = typeof p?.benutzer === "string" && p.benutzer.length > 0 ? p.benutzer : "SYSTEM";
    await db.transaction(async (tx) => {
      const vorhanden = await tx.one<{ id: number }>(
        `SELECT id FROM zahlung_zuordnung WHERE zahlung_id = ${placeholderAt(tx.dialect, 1)}`,
        [zahlungId],
      );
      if (vorhanden) return;
      const zahlung = await tx.one<{ betrag: number | string }>(
        `SELECT betrag FROM zahlung WHERE id = ${placeholderAt(tx.dialect, 1)}`,
        [zahlungId],
      );
      if (!zahlung) return;
      const rechnung = await tx.one<{ status: string }>(
        `SELECT status FROM rechnung WHERE id = ${placeholderAt(tx.dialect, 1)}`,
        [rechnungId],
      );
      if (!rechnung || rechnung.status === "STORNIERT" || rechnung.status === "ENTWURF") return;
      await tx.run(
        `INSERT INTO zahlung_zuordnung (zahlung_id, rechnung_id, betrag, art, bestaetigt, bestaetigt_von, bestaetigt_am, erstellt_am)
         VALUES (${placeholders(tx.dialect, 8)})`,
        [zahlungId, rechnungId, Number(zahlung.betrag), "MANUELL", 1, wer, nowIso(), nowIso()],
      );
      const zahlungsstatus = await aktualisiereZahlungsstatus(tx, rechnungId);
      const terminIds = await terminIdsVonRechnung(tx, rechnungId);
      await enqueueEvent(tx, EVENTS.ZAHLUNG_ZUGEORDNET, {
        zahlungId,
        rechnungId,
        terminIds,
        zahlungsstatus,
      });
    });
    await logAudit({
      benutzer: wer,
      aktion: "KASSE_RECHNUNG_ZUGEORDNET",
      objekt: `zahlung:${zahlungId}`,
      detail: { rechnungId, kasse: true },
    });
  });

  // E-Rechnung per Email-Anhang erkannt (Phase 4): Original unveraendert
  // speichern (GoBD), erkannte Felder als Vorschlag (Status ERKANNT).
  events.subscribe(EVENTS.E_RECHNUNG_EMPFANGEN, async (payload) => {
    const p = payload as {
      emailId?: number;
      von?: string;
      dateiname?: string;
      inhaltB64?: string;
    };
    if (typeof p?.inhaltB64 !== "string" || p.inhaltB64.length === 0) return;
    const inhalt = Buffer.from(p.inhaltB64, "base64");
    const dateiname = typeof p.dateiname === "string" && p.dateiname.length > 0 ? p.dateiname : "anhang";
    const format = erkenneEingangBeleg(inhalt, dateiname);
    if (format === null) return;
    const xml = format === "ZUGFERD_XML" ? inhalt.toString("utf8") : holeZugferdXmlAusPdf(inhalt);
    if (xml === null) return;
    const zugferd = parseZugferd(xml);
    if (!zugferd) return;
    await legeEingangsrechnungAn(db, {
      ...zugferd,
      format,
      quelle: "EMAIL",
      originalDateiname: dateiname,
      originalB64: p.inhaltB64,
      wer: typeof p.von === "string" && p.von.length > 0 ? p.von : "SYSTEM",
      emailId: typeof p.emailId === "number" && Number.isInteger(p.emailId) ? p.emailId : null,
    });
  });

  // ---- CSV-Import + Abgleich ----
  const ImportSchema = z.object({
    csvText: z.string().min(1),
    dateiname: z.string().max(200).optional(),
  });

  app.post("/api/buchhaltung/csv-import", async (req, reply) => {
    const parsed = ImportSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "csvText erforderlich" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    const importlauf = `import-${Date.now()}`;

    const zeilen = parseCsv(parsed.data.csvText);
    if (zeilen.length < 2) {
      return reply.code(400).send({ fehler: "CSV leer oder ohne Datenzeilen" });
    }
    const fund = findeSpalten(zeilen);
    if (!fund) {
      return reply.code(400).send({
        fehler: "Keine erkennbare Kopfzeile (erwartet Spalten wie Datum/Buchungsdatum und Betrag/Wertung)",
      });
    }

    // CSV-Zeilen auf das gemeinsame Umsatz-Format bringen
    const umsaetze: BankUmsatz[] = [];
    for (let i = fund.datenIndex; i < zeilen.length; i += 1) {
      const zeile = zeilen[i] as string[];
      const datumRaw = normalisiereDatum(zeile[fund.spalten.datum] ?? "");
      const betragRaw = fund.spalten.betrag >= 0 ? zeile[fund.spalten.betrag] ?? "" : "";
      const betrag = parseBetrag(betragRaw);
      if (datumRaw.length === 0 || betrag === null) continue;

      const empfaenger =
        fund.spalten.empfaenger >= 0 ? (zeile[fund.spalten.empfaenger] ?? "").trim() : "";
      const zweck = fund.spalten.zweck >= 0 ? (zeile[fund.spalten.zweck] ?? "").trim() : "";

      umsaetze.push({ buchungsdatum: datumRaw, empfaenger, zweck, betrag });
    }

    const ergebnis = await importiereUmsaetze(db, umsaetze, wer, importlauf, "CSV");

    await logAudit({
      benutzer: wer,
      aktion: "BANKIMPORT",
      objekt: importlauf,
      detail: {
        quelle: "CSV",
        dateiname: parsed.data.dateiname ?? null,
        zahlungen: ergebnis.importierte,
        duplikate: ergebnis.duplikate,
        zuordnungen: ergebnis.zuordnungen.length,
      },
    });

    return {
      importlauf,
      importiert: ergebnis.importierte,
      duplikate: ergebnis.duplikate,
      zuordnungen: ergebnis.zuordnungen,
    };
  });

  // ---- CAMT.052/053-Import (Phase 4: echtes Bank-Dateiformat) ----
  const CamtImportSchema = z.object({
    xml: z.string().min(1),
    dateiname: z.string().max(200).optional(),
  });

  app.post("/api/buchhaltung/camt-import", async (req, reply) => {
    const parsed = CamtImportSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "xml: CAMT.052/053-Inhalt erforderlich" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    const importlauf = `camt-${Date.now()}`;

    const umsaetze = parseCamt(parsed.data.xml);
    if (umsaetze.length === 0) {
      return reply.code(400).send({
        fehler: "Keine erkennbaren Buchungen (Ntry) im CAMT-File — Format nicht erkannt.",
      });
    }

    const ergebnis = await importiereUmsaetze(db, umsaetze, wer, importlauf, "CAMT");

    await logAudit({
      benutzer: wer,
      aktion: "BANKIMPORT",
      objekt: importlauf,
      detail: {
        quelle: "CAMT",
        dateiname: parsed.data.dateiname ?? null,
        zahlungen: ergebnis.importierte,
        duplikate: ergebnis.duplikate,
        zuordnungen: ergebnis.zuordnungen.length,
      },
    });

    return {
      importlauf,
      quelle: "CAMT",
      importiert: ergebnis.importierte,
      duplikate: ergebnis.duplikate,
      zuordnungen: ergebnis.zuordnungen,
    };
  });

  // ---- E-Rechnungs-Empfang (Phase 4): ZUGFeRD/Factur-X manuell importieren ----
  const ERechnungImportSchema = z.object({
    xml: z.string().optional(),
    pdfBase64: z.string().optional(),
    dateiname: z.string().max(200).optional(),
  });

  app.post("/api/buchhaltung/e-rechnung-import", async (req, reply) => {
    const parsed = ERechnungImportSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "xml (Text) oder pdfBase64 (Base64) erforderlich" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";

    let inhalt: Buffer;
    let dateiname = parsed.data.dateiname?.trim() ?? "";
    if (typeof parsed.data.xml === "string" && parsed.data.xml.length > 0) {
      inhalt = Buffer.from(parsed.data.xml, "utf8");
      if (dateiname.length === 0) dateiname = "eingangsrechnung.xml";
    } else if (typeof parsed.data.pdfBase64 === "string" && parsed.data.pdfBase64.length > 0) {
      inhalt = Buffer.from(parsed.data.pdfBase64, "base64");
      if (dateiname.length === 0) dateiname = "eingangsrechnung.pdf";
    } else {
      return reply.code(400).send({ fehler: "xml (Text) oder pdfBase64 (Base64) erforderlich" });
    }

    const format = erkenneEingangBeleg(inhalt, dateiname);
    if (format === null) {
      return reply.code(422).send({
        fehler: "Kein ZUGFeRD/Factur-X erkannt — dies ist keine unterstuetzte E-Rechnung.",
      });
    }

    const xml = format === "ZUGFERD_XML" ? inhalt.toString("utf8") : holeZugferdXmlAusPdf(inhalt);
    if (xml === null) {
      return reply.code(422).send({ fehler: "ZUGFeRD-XML konnte nicht gelesen werden." });
    }
    const zugferd = parseZugferd(xml);
    if (!zugferd) {
      return reply.code(422).send({ fehler: "XML enthaelt kein CrossIndustryInvoice." });
    }

    const id = await legeEingangsrechnungAn(db, {
      ...zugferd,
      format,
      quelle: "MANUELL",
      originalDateiname: dateiname,
      originalB64: inhalt.toString("base64"),
      wer,
      emailId: null,
    });

    await logAudit({
      benutzer: wer,
      aktion: "E_RECHNUNG_IMPORTIERT",
      objekt: `eingangsrechnung:${id}`,
      detail: { lieferant: zugferd.lieferant, nummer: zugferd.nummer, brutto: zugferd.brutto },
    });
    return { id, ...zugferd, format, status: "ERKANNT" };
  });

  // ---- Eingangsrechnungen listen (ohne Original-Inhalt) ----
  app.get("/api/buchhaltung/eingangsrechnungen", async () => {
    return db.all(
      `SELECT id, lieferant, nummer, datum, netto, ust, brutto, waehrung,
              zahlungsreferenz, format, status, quelle, original_dateiname, email_id,
              erstellt_von, erstellt_am
       FROM eingangsrechnung
       ORDER BY id DESC LIMIT 200`,
    );
  });

  // ---- Bank-Direktanbindung (FinTS) ----
  app.get("/api/buchhaltung/bank/status", async () => {
    return erstelleFintsAnbindung(einstellung).status();
  });

  const BankImportSchema = z.object({
    von: z.string().regex(NUR_DATUM).optional(),
    bis: z.string().regex(NUR_DATUM).optional(),
  });

  app.post("/api/buchhaltung/bank-import", async (req, reply) => {
    const parsed = BankImportSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "von/bis muessen ISO-Daten (JJJJ-MM-TT) sein" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";

    const heute = new Date();
    const bisDefault = heute.toISOString().slice(0, 10);
    const vonDefault = new Date(heute.getTime() - 30 * 86400000).toISOString().slice(0, 10);
    const von = parsed.data.von ?? vonDefault;
    const bis = parsed.data.bis ?? bisDefault;

    const anbindung = erstelleFintsAnbindung(einstellung);
    const status = await anbindung.status();
    if (!status.konfiguriert) {
      return reply
        .code(409)
        .send({ fehler: status.hinweis ?? "Bank-Direktanbindung ist nicht konfiguriert." });
    }

    const importlauf = `fints-${Date.now()}`;
    let umsaetze: BankUmsatz[];
    try {
      umsaetze = await anbindung.holesUmsaetze(von, bis);
    } catch (e) {
      const meldung = e instanceof Error ? e.message : "Bankabruf fehlgeschlagen.";
      return reply.code(502).send({ fehler: `Bankabruf fehlgeschlagen: ${meldung}` });
    }

    const ergebnis = await importiereUmsaetze(db, umsaetze, wer, importlauf, "FINTS");

    await logAudit({
      benutzer: wer,
      aktion: "BANKIMPORT",
      objekt: importlauf,
      detail: {
        quelle: "FINTS",
        von,
        bis,
        zahlungen: ergebnis.importierte,
        duplikate: ergebnis.duplikate,
        zuordnungen: ergebnis.zuordnungen.length,
      },
    });

    return {
      importlauf,
      quelle: "FINTS",
      von,
      bis,
      importiert: ergebnis.importierte,
      duplikate: ergebnis.duplikate,
      zuordnungen: ergebnis.zuordnungen,
    };
  });

  // ---- Manuelle Zuordnung ----
  const ZuordnungSchema = z.object({
    zahlungId: z.coerce.number().int().positive(),
    rechnungId: z.coerce.number().int().positive(),
    betrag: z.coerce.number().positive().optional(),
  });

  app.post("/api/buchhaltung/zuordnungen", async (req, reply) => {
    const parsed = ZuordnungSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "zahlungId, rechnungId (und optional betrag) erforderlich" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";

    const zahlung = await db.one<{ id: number; betrag: number }>(
      `SELECT id, betrag FROM zahlung WHERE id = ${placeholders(db.dialect, 1)}`,
      [parsed.data.zahlungId],
    );
    if (!zahlung) return reply.code(404).send({ fehler: "Zahlung nicht gefunden" });
    const rechnung = await db.one<{ id: number; status: string }>(
      `SELECT id, status FROM rechnung WHERE id = ${placeholders(db.dialect, 1)}`,
      [parsed.data.rechnungId],
    );
    if (!rechnung) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    if (rechnung.status === "ENTWURF") {
      return reply.code(409).send({ fehler: "Rechnung ist noch Entwurf — erst finalisieren" });
    }

    // Betragsgrenze (Memo 0.16.0, Befund 2): die Zuordnung darf den noch
    // nicht zugeordneten Rest der Zahlung nicht ueberschreiten.
    const bereitsZugeordnet = await db.one<{ summe: number }>(
      `SELECT COALESCE(SUM(betrag), 0) AS summe FROM zahlung_zuordnung
       WHERE zahlung_id = ${placeholderAt(db.dialect, 1)} AND bestaetigt = 1`,
      [parsed.data.zahlungId],
    );
    const betrag = parsed.data.betrag ?? zahlung.betrag;
    const verfuegbar = Number(zahlung.betrag) - Number(bereitsZugeordnet?.summe ?? 0);
    if (betrag > verfuegbar + 0.005) {
      return reply.code(409).send({
        fehler: `Zuordnung ueberschreitet den verfuegbaren Rest der Zahlung (${verfuegbar.toFixed(2)} EUR)`,
      });
    }

    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO zahlung_zuordnung (zahlung_id, rechnung_id, betrag, art, bestaetigt, bestaetigt_von, bestaetigt_am, erstellt_am)
         VALUES (${placeholders(db.dialect, 8)})`,
        [parsed.data.zahlungId, parsed.data.rechnungId, betrag, "MANUELL", 1, wer, nowIso(), nowIso()],
      );
      const zahlungsstatus = await aktualisiereZahlungsstatus(tx, parsed.data.rechnungId);
      const terminIds = await terminIdsVonRechnung(tx, parsed.data.rechnungId);
      await enqueueEvent(tx, EVENTS.ZAHLUNG_ZUGEORDNET, {
        zahlungId: parsed.data.zahlungId,
        rechnungId: parsed.data.rechnungId,
        terminIds,
        zahlungsstatus,
      });
    });

    await logAudit({
      benutzer: wer,
      aktion: "ZAHLUNG_ZUORDNEN",
      objekt: `zahlung:${parsed.data.zahlungId}`,
      detail: { rechnungId: parsed.data.rechnungId, betrag },
    });
    return { ok: true, zahlungId: parsed.data.zahlungId, rechnungId: parsed.data.rechnungId, betrag };
  });

  // ---- Verteilen (Teilzahlung auf mehrere Rechnungen, eine Transaktion) ----
  app.post("/api/buchhaltung/zuordnungen/verteilen", async (req, reply) => {
    const parsed = z.object({
      zahlungId: z.coerce.number().int().positive(),
      teile: z.array(z.object({ rechnungId: z.coerce.number().int().positive(), betrag: z.coerce.number().positive() })).min(1),
    }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ fehler: "zahlungId und teile (rechnungId, betrag) erforderlich" });
    const wer = req.benutzer?.name ?? "unbekannt";
    const zahlung = await db.one<{ id: number; betrag: number }>(`SELECT id, betrag FROM zahlung WHERE id = ${placeholders(db.dialect, 1)}`, [parsed.data.zahlungId]);
    if (!zahlung) return reply.code(404).send({ fehler: "Zahlung nicht gefunden" });
    const bereits = await db.one<{ summe: number }>(`SELECT COALESCE(SUM(betrag), 0) AS summe FROM zahlung_zuordnung WHERE zahlung_id = ${placeholderAt(db.dialect, 1)} AND bestaetigt = 1`, [parsed.data.zahlungId]);
    const verfuegbar = Number(zahlung.betrag) - Number(bereits?.summe ?? 0);
    const summe = parsed.data.teile.reduce((s, t) => s + t.betrag, 0);
    if (summe > verfuegbar + 0.005) return reply.code(409).send({ fehler: `Summe ${summe.toFixed(2)} EUR überschreitet Rest ${verfuegbar.toFixed(2)} EUR` });
    await db.transaction(async (tx) => {
      for (const teil of parsed.data.teile) {
        const r = await tx.one<{ id: number; status: string }>(`SELECT id, status FROM rechnung WHERE id = ${placeholders(tx.dialect, 1)}`, [teil.rechnungId]);
        if (!r) throw new Error(`Rechnung ${teil.rechnungId} nicht gefunden`);
        if (r.status === "ENTWURF") throw new Error(`Rechnung ${teil.rechnungId} ist Entwurf`);
        await tx.run(
          `INSERT INTO zahlung_zuordnung (zahlung_id, rechnung_id, betrag, art, bestaetigt, bestaetigt_von, bestaetigt_am, erstellt_am)
           VALUES (${placeholders(tx.dialect, 8)})`,
          [parsed.data.zahlungId, teil.rechnungId, teil.betrag, "MANUELL", 1, wer, nowIso(), nowIso()],
        );
        const zahlungsstatus = await aktualisiereZahlungsstatus(tx, teil.rechnungId);
        const terminIds = await terminIdsVonRechnung(tx, teil.rechnungId);
        await enqueueEvent(tx, EVENTS.ZAHLUNG_ZUGEORDNET, { zahlungId: parsed.data.zahlungId, rechnungId: teil.rechnungId, terminIds, zahlungsstatus });
      }
    });
    return { ok: true, zahlungId: parsed.data.zahlungId, summe: Number(summe.toFixed(2)), rest: Number((verfuegbar - summe).toFixed(2)) };
  });

  // ---- Vorschlag bestaetigen ----
  app.put<{ Params: { id: string } }>("/api/buchhaltung/zuordnungen/:id/bestaetigen", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungueltige ID" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";

    const zuordnung = await db.one<{ id: number; zahlung_id: number; rechnung_id: number; betrag: number; bestaetigt: number }>(
      `SELECT id, zahlung_id, rechnung_id, betrag, bestaetigt FROM zahlung_zuordnung WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!zuordnung) return reply.code(404).send({ fehler: "Zuordnung nicht gefunden" });
    if (zuordnung.bestaetigt === 1) {
      return reply.code(409).send({ fehler: "Zuordnung ist bereits bestaetigt" });
    }

    // Betragsgrenze auch bei der Bestaetigung (Memo 0.16.0, Befund 2): die
    // Zahlung darf durch diese und andere bestaetigte Zuordnungen nicht
    // ueberzeichnet werden.
    const zahlung = await db.one<{ betrag: number }>(
      `SELECT betrag FROM zahlung WHERE id = ${placeholders(db.dialect, 1)}`,
      [zuordnung.zahlung_id],
    );
    if (!zahlung) return reply.code(404).send({ fehler: "Zahlung nicht gefunden" });
    const andereBestaetigt = await db.one<{ summe: number }>(
      `SELECT COALESCE(SUM(betrag), 0) AS summe FROM zahlung_zuordnung
       WHERE zahlung_id = ${placeholderAt(db.dialect, 1)} AND bestaetigt = 1 AND id <> ${placeholderAt(db.dialect, 2)}`,
      [zuordnung.zahlung_id, id],
    );
    const verfuegbar = Number(zahlung.betrag) - Number(andereBestaetigt?.summe ?? 0);
    if (Number(zuordnung.betrag) > verfuegbar + 0.005) {
      return reply.code(409).send({
        fehler: `Bestaetigung ueberschreitet den verfuegbaren Rest der Zahlung (${verfuegbar.toFixed(2)} EUR)`,
      });
    }

    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE zahlung_zuordnung
         SET bestaetigt = 1,
             bestaetigt_von = ${placeholderAt(db.dialect, 1)},
             bestaetigt_am = ${placeholderAt(db.dialect, 2)}
         WHERE id = ${placeholderAt(db.dialect, 3)}`,
        [wer, nowIso(), id],
      );
      const zahlungsstatus = await aktualisiereZahlungsstatus(tx, zuordnung.rechnung_id);
      const terminIds = await terminIdsVonRechnung(tx, zuordnung.rechnung_id);
      await enqueueEvent(tx, EVENTS.ZAHLUNG_ZUGEORDNET, {
        zahlungId: zuordnung.zahlung_id,
        rechnungId: zuordnung.rechnung_id,
        terminIds,
        zahlungsstatus,
      });
    });

    await logAudit({
      benutzer: wer,
      aktion: "ZAHLUNG_BESTAETIGEN",
      objekt: `zuordnung:${id}`,
    });
    return { ok: true, id };
  });

  // ---- Zuordnungen listen (Vorschlaege zuerst, dann bestaetigte) ----
  app.get("/api/buchhaltung/zuordnungen", async () => {
    return db.all(
      `SELECT z.id, z.zahlung_id, z.rechnung_id, z.betrag, z.art, z.bestaetigt,
              z.bestaetigt_von, z.bestaetigt_am, z.erstellt_am,
              r.nummer AS rechnung_nummer, r.brutto AS rechnung_brutto, r.zahlungsstatus,
              p.buchungsdatum, p.empfaenger, p.zweck
       FROM zahlung_zuordnung z
       JOIN rechnung r ON r.id = z.rechnung_id
       JOIN zahlung p ON p.id = z.zahlung_id
       ORDER BY z.bestaetigt ASC, z.id DESC
       LIMIT 200`,
    );
  });

  // ---- Zahlungen listen ----
  app.get("/api/buchhaltung/zahlungen", async (req, reply) => {
    const query = req.query as { von?: string; bis?: string };
    const von = typeof query.von === "string" ? query.von.trim() : "";
    const bis = typeof query.bis === "string" ? query.bis.trim() : "";
    const bedingungen: string[] = [];
    const params: unknown[] = [];
    if (von.length > 0) {
      params.push(von);
      bedingungen.push(`buchungsdatum >= ${placeholderAt(db.dialect, params.length)}`);
    }
    if (bis.length > 0) {
      params.push(bis);
      bedingungen.push(`buchungsdatum <= ${placeholderAt(db.dialect, params.length)}`);
    }
    const where = bedingungen.length > 0 ? `WHERE ${bedingungen.join(" AND ")}` : "";
    return db.all(
      `SELECT id, buchungsdatum, empfaenger, zweck, betrag, importlauf FROM zahlung ${where}
       ORDER BY buchungsdatum DESC, id DESC LIMIT 200`,
      params,
    );
  });

  // ---- Modus "Wer hat bezahlt?" ----
  app.get("/api/buchhaltung/wer-hat-bezahlt", async () => {
    const kunden = await db.all<{ id: number; vorname: string; nachname: string }>(
      "SELECT id, vorname, nachname FROM kunde ORDER BY nachname, vorname",
    );
    const heute = new Date().toISOString().slice(0, 10);
    const ergebnis: Array<Record<string, unknown>> = [];

    for (const kunde of kunden) {
      const rechnungen = await db.all<{ id: number; status: string; brutto: number; faellig: string; zahlungsstatus: string }>(
        `SELECT id, status, brutto, faellig, zahlungsstatus FROM rechnung WHERE kunde_id = ${placeholders(db.dialect, 1)}`,
        [kunde.id],
      );
      let offenerBetrag = 0;
      let bezahlterBetrag = 0;
      let anzahlOffen = 0;
      let ueberfaellig = false;
      for (const rechnung of rechnungen) {
        if (rechnung.status === "ENTWURF") continue;
        const summen = await db.one<{ summe: number }>(
          `SELECT COALESCE(SUM(betrag), 0) AS summe FROM zahlung_zuordnung
           WHERE rechnung_id = ${placeholders(db.dialect, 1)} AND bestaetigt = 1`,
          [rechnung.id],
        );
        const zugeordnet = Number(summen?.summe ?? 0);
        bezahlterBetrag += zugeordnet;
        if (rechnung.zahlungsstatus !== "BEZAHLT" && rechnung.status !== "STORNIERT") {
          const gutschriftZeile = await db.one<{ summe: number }>(
            `SELECT COALESCE(SUM(brutto), 0) AS summe FROM gutschrift
             WHERE rechnung_id = ${placeholders(db.dialect, 1)} AND status = 'FINALISIERT'`,
            [rechnung.id],
          );
          const gutschriftet = Number(gutschriftZeile?.summe ?? 0);
          anzahlOffen += 1;
          offenerBetrag += Math.max(0, Number(rechnung.brutto) - zugeordnet - gutschriftet);
          if (rechnung.faellig < heute) ueberfaellig = true;
        }
      }
      ergebnis.push({
        kundeId: kunde.id,
        name: [kunde.vorname, kunde.nachname].filter((t) => t.length > 0).join(" "),
        offenerBetrag: Math.round(offenerBetrag * 100) / 100,
        bezahlterBetrag: Math.round(bezahlterBetrag * 100) / 100,
        anzahlOffen,
        ueberfaellig,
      });
    }
    return ergebnis;
  });
}

export const buchungModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [
    { name: migrationName, sql: migrationSql },
    { name: migration0002Name, sql: migration0002Sql },
    { name: migration0003Name, sql: migration0003Sql },
  ],
  register: registerBuchhaltungModul,
};
