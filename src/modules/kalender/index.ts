/**
 * Modul "Kalender" (Phase 2, Plan Kap. 4.1): Terminkalender als Startbildschirm.
 *
 * - GET  /api/termine?von=&bis=  — Termine im Zeitbereich (Monats-/Wochenansicht)
 * - GET  /api/termine/:id        — Einzel-Termin
 * - POST /api/termine            — anlegen (ADMIN); Farbe startet bei ROT
 * - PUT  /api/termine/:id        — ändern (ADMIN); Farbe ist hier NICHT änderbar
 * - DELETE /api/termine/:id      — löschen (ADMIN); NAS-Event goes mit (best effort)
 * - POST /api/kalender/sync      — bidirektionaler CalDAV-Sync (Memo 0.16.0 Phase 4)
 *
 * Ampelsystem (automatisch, nie von Hand — Plan Kap. 4.1):
 * - RechnungFinalisiert { terminIds }                 => ROT wird GELB
 * - ZahlungZugeordnet   { terminIds, zahlungsstatus } => GRUEN nur bei BEZAHLT
 *   (Teilzahlung laesst GELB stehen — der Vorgang ist erst bei vollstaendiger
 *   Zahlung fertig; Nutzer-Entscheidung 28.12.2026)
 * Producer-Module Rechnung/Zahlung folgen in Phase 3/4; das Abonnement steht
 * bereits —ereignisgesteuert nach Plan Kap. 3.1 (Transactional-Outbox).
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import { EVENTS } from "../../kernel/events/bus.js";
import {
  kalenderClientAusUmgebung,
  type KalenderClient,
} from "../../kernel/caldav/service.js";
import { findeOderLegeKunde, normText } from "../kunden/index.js";
import { idempotenzTreffer, idempotenzSpeichern } from "../../kernel/idempotenz.js";
import manifest from "./module.json" with { type: "json" };
import { name as migrationName, sql as migrationSql } from "./migrations/0001_kalender.js";
import { name as migration0002Name, sql as migration0002Sql } from "./migrations/0002_kalender_caldav.js";
import { name as migration0003Name, sql as migration0003Sql } from "./migrations/0003_kalender_feld.js";
import { name as migration0004Name, sql as migration0004Sql } from "./migrations/0004_kalender_zeit_abrechnung.js";
import { name as migration0005Name, sql as migration0005Sql } from "./migrations/0005_kalender_sync_rueckverfolgung.js";
import { name as migration0006Name, sql as migration0006Sql } from "./migrations/0006_kalender_mitarbeiter.js";
import { name as migration0007Name, sql as migration0007Sql, postgres as migration0007Postgres, fkAus as migration0007FkAus } from "./migrations/0007_kalender_kunde_nullable.js";

const ISO_DATUM = /^\d{4}-\d{2}-\d{2}([T]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** Kundendaten-Beimischung beim Anlegen eines Termins (siehe POST /api/termine).
 *  Dieselben Felder wie der Kunden-Dialog (Schlankschnitt: anrede/bemerkungen/
 *  vip/vuid bleiben dem Kundenmodul vorbehalten). */
const KundeImTerminSchema = z.object({
  vorname: z.string().max(80).optional(),
  nachname: z.string().min(1).max(80),
  strasse: z.string().max(120).optional(),
  hsnummer: z.string().max(20).optional(),
  plz: z.string().max(10).optional(),
  ort: z.string().max(80).optional(),
  telefon: z.string().max(40).optional(),
  email: z.string().max(120).optional(),
});

const TerminAnlegenSchema = z
  .object({
    // Kunde auf zwei Wegen — beide fuehren auf dieselbe kunde-Tabelle:
    // - kundeId: bestehender Kunde (Auswahl ueber die Suche)
    // - kunde:   Kundendaten werden serverseitig gefunden oder, falls neu,
    //   angelegt (findeOderLegeKunde) — keine doppelte Eingabe im Kundenmodul.
    // Sind beide gesetzt, gewinnt kundeId.
    kundeId: z.coerce.number().int().positive().optional(),
    kunde: KundeImTerminSchema.optional(),
    titel: z.string().min(1).max(200),
    beschreibung: z.string().max(2000).optional(),
    beginn: z.string().regex(ISO_DATUM, "ISO-Datum erwartet (z. B. 2026-12-23T14:00)"),
    ende: z.string().regex(ISO_DATUM, "ISO-Datum erwartet (z. B. 2026-12-23T16:00)"),
    ortAdresse: z.string().max(200).optional(),
  })
  .refine((b) => b.kundeId !== undefined || b.kunde !== undefined, {
    message: "kundeId oder kunde erforderlich",
    path: ["kunde"],
  });

const TERMIN_AENDERN_FELDER = ["titel", "beschreibung", "beginn", "ende", "ortAdresse", "status", "kundeId"] as const;

const TerminAendernSchema = z.object({
  // null = Zuordnung loeschen (Termin bleibt ohne Kunden-Zuordnung).
  kundeId: z.coerce.number().int().positive().nullable().optional(),
  titel: z.string().min(1).max(200).optional(),
  beschreibung: z.string().max(2000).optional(),
  beginn: z.string().regex(ISO_DATUM).optional(),
  ende: z.string().regex(ISO_DATUM).optional(),
  ortAdresse: z.string().max(200).optional(),
  status: z.enum(["OFFEN", "ABGESCHLOSSEN", "ABGESAGT"]).optional(),
});

interface TerminZeile {
  id: number;
  /** NULL = noch keine Kunden-Zuordnung (manuell per "Kunde vorschlagen"). */
  kunde_id: number | null;
  titel: string;
  beschreibung: string;
  beginn: string;
  ende: string;
  ort_adresse: string;
  farbe: "ROT" | "GELB" | "GRUEN";
  status: "OFFEN" | "ABGESCHLOSSEN" | "ABGESAGT";
  erstellt_von: string;
  erstellt_am: string;
  kunde_vorname: string | null;
  kunde_nachname: string | null;
  kunde_strasse: string | null;
  kunde_plz: string | null;
  kunde_ort: string | null;
}

const AUSWAHL = `t.id, t.kunde_id, t.titel, t.beschreibung, t.beginn, t.ende, t.ort_adresse,
       t.farbe, t.status, t.erstellt_von, t.erstellt_am,
       k.vorname AS kunde_vorname, k.nachname AS kunde_nachname,
       k.strasse AS kunde_strasse, k.plz AS kunde_plz, k.ort AS kunde_ort`;

// LEFT JOIN: Termine ohne Kunden-Zuordnung (kunde_id NULL) muessen sichtbar
// bleiben — sie sind der Normalfall nach dem CalDAV-Import.
const JOIN = "FROM termin t LEFT JOIN kunde k ON k.id = t.kunde_id";

/** Platzhalterliste für eine IN-Liste (je Element ein eigener Parameter). */
function inListe(dialect: "sqlite" | "postgres", anzahl: number): string {
  return Array.from({ length: anzahl }, (_, i) => placeholderAt(dialect, i + 1)).join(", ");
}

/**
 * Beschreibung für VEVENT-Export und -Push: den Kundenname anhängen, damit
 * Import-Zuordnungen funktionieren — aber nie doppelt (zurückgezogene
 * Remote-Texte enthalten die Zeile bereits).
 */
function terminBeschreibung(
  beschreibung: string,
  vorname: string | null,
  nachname: string | null,
): string {
  // Ohne Kunden-Zuordnung keine "Kunde:"-Zeile erfinden — der Export darf
  // den Zustand nicht veraendern, den der Nutzer noch bestaetigen muss.
  if (!vorname || !nachname) return beschreibung;
  const kundeZeile = `Kunde: ${vorname} ${nachname}`;
  if (beschreibung.includes(kundeZeile)) return beschreibung;
  return beschreibung.length > 0 ? `${beschreibung}\n${kundeZeile}` : kundeZeile;
}

/** Wörter eines Texts (normiert: kleingeschrieben, ohne Diakritika, ß→ss). */
function woerter(text: string): string[] {
  const n = normText(text);
  return n.length > 0 ? n.split(" ") : [];
}

/** Steht die Wort-Sequenz irgendwo zusammenhängend in der Wort-Liste? */
function enthaeltSequenz(wortListe: string[], sequenz: string[]): boolean {
  if (sequenz.length === 0 || sequenz.length > wortListe.length) return false;
  for (let i = 0; i + sequenz.length <= wortListe.length; i += 1) {
    if (sequenz.every((w, j) => wortListe[i + j] === w)) return true;
  }
  return false;
}

/**
 * Kunde aus einem CalDAV-Event-Text bestimmen — strikt, ohne Raten:
 * 1. Exakter Vollname als ganze Wörter („Wolfgang Behindi“), Reihenfolge egal.
 * 2. Sonst Nachname als ganzes Wort — nur, wenn eindeutig (genau ein Kunde
 *    mit diesem Nachnamen in der DB).
 * Sonst kein Treffer: der Import darf keinen Kunden erfinden. Teilstrings
 * zählen nicht — „Wolf“ in „Wolfgang“ ist kein Treffer für Erika Wolf.
 */
export function kundeAusCalDavText(
  text: string,
  kunden: Array<{ id: number; vorname: string; nachname: string }>,
): { id: number; vorname: string; nachname: string } | undefined {
  const texteW = woerter(text);
  for (const k of kunden) {
    const voll = woerter(`${k.vorname} ${k.nachname}`);
    if (voll.length > 0 && enthaeltSequenz(texteW, voll)) return k;
    const umgekehrt = woerter(`${k.nachname} ${k.vorname}`);
    if (
      umgekehrt.length > 0 &&
      umgekehrt.join(" ") !== voll.join(" ") &&
      enthaeltSequenz(texteW, umgekehrt)
    ) {
      return k;
    }
  }
  for (const k of kunden) {
    const nach = woerter(k.nachname);
    if (nach.length === 0 || !enthaeltSequenz(texteW, nach)) continue;
    const anzahl = kunden.filter(
      (x) => woerter(x.nachname).join(" ") === nach.join(" "),
    ).length;
    if (anzahl === 1) return k;
  }
  return undefined;
}

export function registerKalenderModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit, events, einstellung } = ctx;

  /**
   * CalDAV-Client bauen: Test-Injektion (globalThis.__hwproKalenderClient)
   * zuerst, sonst aus den Einstellungen; null, wenn nichts konfiguriert ist.
   */
  async function kalenderClientHolen(): Promise<KalenderClient | null> {
    const ersatzClient = (globalThis as Record<string, unknown>).__hwproKalenderClient as
      | KalenderClient
      | undefined;
    return (
      ersatzClient ??
      kalenderClientAusUmgebung({
        url: await einstellung("caldav_url"),
        user: await einstellung("caldav_user"),
        pass: await einstellung("caldav_pass"),
        kalender: await einstellung("caldav_kalender"),
      })
    );
  }

  // ---- Ampelsystem: Events setzen die Farbe, nie Menschenhand (Plan Kap. 4.1) ----
  events.subscribe(EVENTS.RECHNUNG_FINALISIERT, async (payload) => {
    const terminIds = extractTerminIds(payload);
    if (terminIds.length === 0) return;
    // Nur ROT => GELB; ein bereits GRUEN termin darf nicht zurückfallen.
    await db.run(
      `UPDATE termin SET farbe = 'GELB'
       WHERE id IN (${inListe(db.dialect, terminIds.length)}) AND farbe = 'ROT'`,
      terminIds,
    );
  });

  events.subscribe(EVENTS.ZAHLUNG_ZUGEORDNET, async (payload) => {
    const terminIds = extractTerminIds(payload);
    if (terminIds.length === 0) return;
    // GRUEN erst bei vollstaendiger Bezahlung: TEILBEZAHLT laesst den Termin
    // auf GELB — der Vorgang ist erst mit voller Zahlung fertig. Der Status
    // steht im Event-Payload (Buchhaltung haengt ihn bei jeder Zuordnung an).
    const zahlungsstatus =
      typeof payload === "object" && payload !== null
        ? String((payload as { zahlungsstatus?: unknown }).zahlungsstatus ?? "")
        : "";
    if (zahlungsstatus !== "BEZAHLT") return;
    await db.run(
      `UPDATE termin SET farbe = 'GRUEN' WHERE id IN (${inListe(db.dialect, terminIds.length)})`,
      terminIds,
    );
  });

  // ---- Liste im Zeitbereich (Monats-/Wochen-/Tagesansicht) ----
  app.get("/api/termine", async (req, reply) => {
    const query = req.query as { von?: string; bis?: string };
    const von = typeof query.von === "string" ? query.von.trim() : "";
    const bis = typeof query.bis === "string" ? query.bis.trim() : "";
    if (von.length > 0 && !ISO_DATUM.test(von)) {
      return reply.code(400).send({ fehler: "von: ungültiges ISO-Datum" });
    }
    if (bis.length > 0 && !ISO_DATUM.test(bis)) {
      return reply.code(400).send({ fehler: "bis: ungültiges ISO-Datum" });
    }
    if (von.length > 0 && bis.length > 0 && von > bis) {
      return reply.code(400).send({ fehler: "von liegt nach bis" });
    }

    const bedingungen: string[] = [];
    const params: unknown[] = [];
    if (von.length > 0) {
      params.push(von);
      bedingungen.push(`t.beginn >= ${placeholderAt(db.dialect, params.length)}`);
    }
    if (bis.length > 0) {
      params.push(bis);
      bedingungen.push(`t.beginn < ${placeholderAt(db.dialect, params.length)}`);
    }
    const where = bedingungen.length > 0 ? `WHERE ${bedingungen.join(" AND ")}` : "";
    return db.all<TerminZeile>(
      `SELECT ${AUSWAHL} ${JOIN} ${where} ORDER BY t.beginn LIMIT 500`,
      params,
    );
  });

  // ---- Einzel-Termin ----
  app.get<{ Params: { id: string } }>("/api/termine/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const termin = await db.one<TerminZeile>(
      `SELECT ${AUSWAHL} ${JOIN} WHERE t.id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!termin) return reply.code(404).send({ fehler: "Termin nicht gefunden" });
    return termin;
  });

  // ---- Kunden-Vorschläge für einen noch unzugewiesenen Termin (ADMIN) ----
  // Die App schätzt, der Nutzer entscheidet: Kandidaten aus Titel,
  // Beschreibung und Ort — Vollname als ganze Wörter schlägt eindeutiger
  // Nachname als ganzes Wort; Teilstrings ("Wolf" in "Wolfgang") zählen
  // nie. Sortiert nach Trefferstärke, max. 10. Bereits zugeordnete Termine
  // haben keine Vorschläge mehr.
  app.get<{ Params: { id: string } }>("/api/termine/:id/kunden-vorschlaege", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const termin = await db.one<{
      kunde_id: number | null;
      titel: string;
      beschreibung: string;
      ort_adresse: string;
    }>(
      `SELECT kunde_id, titel, beschreibung, ort_adresse FROM termin WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!termin) return reply.code(404).send({ fehler: "Termin nicht gefunden" });
    if (termin.kunde_id !== null) return [];

    const kunden = await db.all<{
      id: number;
      vorname: string;
      nachname: string;
      strasse: string;
      plz: string;
      ort: string;
    }>("SELECT id, vorname, nachname, strasse, plz, ort FROM kunde");
    const texteW = woerter(`${termin.titel} ${termin.beschreibung} ${termin.ort_adresse}`);
    const vorschlaege: Array<{
      id: number;
      vorname: string;
      nachname: string;
      strasse: string;
      plz: string;
      ort: string;
      grund: string;
      treffer: number;
    }> = [];
    for (const k of kunden) {
      const voll = woerter(`${k.vorname} ${k.nachname}`);
      const umgekehrt = woerter(`${k.nachname} ${k.vorname}`);
      if (voll.length > 0 && (enthaeltSequenz(texteW, voll) || enthaeltSequenz(texteW, umgekehrt))) {
        vorschlaege.push({ ...k, grund: "Vollname im Termin-Text", treffer: 3 });
        continue;
      }
      const nach = woerter(k.nachname);
      if (nach.length > 0 && enthaeltSequenz(texteW, nach)) {
        const anzahl = kunden.filter(
          (x) => woerter(x.nachname).join(" ") === nach.join(" "),
        ).length;
        vorschlaege.push({
          ...k,
          grund: anzahl === 1 ? "Nachname eindeutig" : "Nachname (mehrere Kunden)",
          treffer: anzahl === 1 ? 2 : 1,
        });
      }
    }
    vorschlaege.sort((a, b) => b.treffer - a.treffer || a.nachname.localeCompare(b.nachname));
    return vorschlaege.slice(0, 10);
  });

  // ---- Direkte Verknüpfung Kalender <-> Rechnungen ----
  app.get<{ Params: { id: string } }>("/api/termine/:id/rechnungen", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    return db.all<{ id: number; nummer: string | null; status: string; brutto: number }>(
      `SELECT r.id, r.nummer, r.status, r.brutto
         FROM rechnung r JOIN rechnung_termin rt ON rt.rechnung_id = r.id
        WHERE rt.termin_id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
  });

  // ---- Anlegen (ADMIN) ----
  // Kunde-Zuordnung auf zwei Wegen (siehe TerminAnlegenSchema): kundeId oder
  // kunde-Block. Der kunde-Block durchläuft findeOderLegeKunde (Kundenmodul):
  // gleicher Kunde => wird zugeordnet, neuer => wird angelegt (K-Nummer +
  // KundeAngelegt-Event). Termin und ggf. Kunde entstehen in EINER Transaktion.
  app.post("/api/termine", async (req, reply) => {
    const schluessel = req.headers["x-idempotenz-schluessel"];
    if (typeof schluessel === "string") {
      const treffer = await idempotenzTreffer(db, schluessel);
      if (treffer) return reply.code(treffer.status).send(treffer.antwort);
    }
    const parsed = TerminAnlegenSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        fehler: "Pflichtangaben fehlen/ungültig (titel, beginn, ende; kundeId oder kunde)",
        details: parsed.error.issues.map((i) => ({ feld: i.path.join("."), fehler: i.message })),
      });
    }
    const t = parsed.data;
    if (t.ende <= t.beginn) {
      return reply.code(400).send({ fehler: "ende muss nach beginn liegen" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";

    if (t.kundeId !== undefined) {
      const vorhanden = await db.one<{ id: number }>(
        `SELECT id FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
        [t.kundeId],
      );
      if (!vorhanden) {
        return reply.code(400).send({ fehler: `Kunde ${t.kundeId} existiert nicht` });
      }
    }

    const ergebnis = await db.transaction(async (tx) => {
      let kundeId: number | undefined = t.kundeId;
      let kundeNeu = false;
      let kundeNummer = "";
      if (kundeId === undefined && t.kunde !== undefined) {
        const k = await findeOderLegeKunde(tx, t.kunde, wer);
        kundeId = k.id;
        kundeNeu = k.neu;
        kundeNummer = k.nummer;
      }
      // Literale 'ROT'/'OFFEN' bewusst ans Ende der Werte-Liste, damit die
      // 8 Parameter (kunde_id … erstellt_am) korrekt auf ihre Spalten fallen.
      const inserted = await tx.one<{ id: number }>(
        `INSERT INTO termin (kunde_id, titel, beschreibung, beginn, ende, ort_adresse, erstellt_von, erstellt_am, farbe, status)
         VALUES (${placeholders(tx.dialect, 8)}, 'ROT', 'OFFEN')
         RETURNING id`,
        [
          kundeId, t.titel, t.beschreibung ?? "", t.beginn, t.ende, t.ortAdresse ?? "",
          wer, new Date().toISOString(),
        ],
      );
      return { id: inserted?.id ?? 0, kundeId: kundeId!, kundeNeu, kundeNummer };
    });

    await logAudit({
      benutzer: wer,
      aktion: "TERMIN_ANLEGEN",
      objekt: `termin:${ergebnis.id}`,
      detail: { kundeId: ergebnis.kundeId, titel: t.titel, beginn: t.beginn },
    });
    if (ergebnis.kundeNeu) {
      await logAudit({
        benutzer: wer,
        aktion: "KUNDEN_ANLEGEN",
        objekt: `kunde:${ergebnis.kundeId}`,
        detail: { ueber: "termin", nummer: ergebnis.kundeNummer },
      });
    }
    const antwort = {
      id: ergebnis.id,
      kundeId: ergebnis.kundeId,
      kundeNeu: ergebnis.kundeNeu,
      ...(ergebnis.kundeNeu ? { kundeNummer: ergebnis.kundeNummer } : {}),
    };
    if (typeof schluessel === "string") await idempotenzSpeichern(db, schluessel, 201, antwort);
    return reply.code(201).send(antwort);
  });

  // ---- Ändern (ADMIN); Farbe bleibt außen vor (abgeleiteter Zustand) ----
  app.put<{ Params: { id: string } }>("/api/termine/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const vorhanden = await db.one<{ id: number; beginn: string; ende: string; caldav_uid: string | null }>(
      `SELECT id, beginn, ende, caldav_uid FROM termin WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Termin nicht gefunden" });

    const parsed = TerminAendernSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      return reply.code(400).send({
        fehler: "Mindestens ein zu änderndes Feld erforderlich",
      });
    }
    const aenderungen = parsed.data;
    const neuesBeginn = aenderungen.beginn ?? vorhanden.beginn;
    const neuesEnde = aenderungen.ende ?? vorhanden.ende;
    if (neuesEnde <= neuesBeginn) {
      return reply.code(400).send({ fehler: "ende muss nach beginn liegen" });
    }
    // Umbuchen auf einen anderen Kunden ist erlaubt (kundeId) — der Kunde
    // muss existieren. null loescht die Zuordnung wieder.
    if (aenderungen.kundeId !== undefined && aenderungen.kundeId !== null) {
      const kunde = await db.one<{ id: number }>(
        `SELECT id FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
        [aenderungen.kundeId],
      );
      if (!kunde) {
        return reply.code(400).send({ fehler: `Kunde ${aenderungen.kundeId} existiert nicht` });
      }
    }

    const feldZuSpalte: Record<(typeof TERMIN_AENDERN_FELDER)[number], string> = {
      titel: "titel",
      beschreibung: "beschreibung",
      beginn: "beginn",
      ende: "ende",
      ortAdresse: "ort_adresse",
      status: "status",
      kundeId: "kunde_id",
    };
    const assignments: string[] = [];
    const params: unknown[] = [];
    for (const feld of TERMIN_AENDERN_FELDER) {
      const wert = (aenderungen as Record<string, unknown>)[feld];
      if (wert !== undefined) {
        assignments.push(`${feldZuSpalte[feld]} = ${placeholderAt(db.dialect, params.length + 1)}`);
        params.push(wert);
      }
    }
    // Phase 4 (bidirektionaler Sync): Termin mit NAS-Referenz wurde lokal
    // geaendert => als "dirty" markieren (caldav_synced_am = NULL), damit der
    // naechste Sync die Aenderung aufs NAS pusht. Literal ohne Parameter,
    // dadurch bleiben die Placeholder-Indizes oben gueltig.
    if (vorhanden.caldav_uid !== null) {
      assignments.push("caldav_synced_am = NULL");
    }
    params.push(id);
    await db.run(
      `UPDATE termin SET ${assignments.join(", ")} WHERE id = ${placeholderAt(db.dialect, params.length)}`,
      params,
    );

    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "TERMIN_AENDERN",
      objekt: `termin:${id}`,
      detail: aenderungen,
    });
    return { id };
  });

  // ---- Löschen (ADMIN) — Phase 4: Remote-Löschung best effort ----
  app.delete<{ Params: { id: string } }>("/api/termine/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const termin = await db.one<{ id: number; caldav_uid: string | null }>(
      `SELECT id, caldav_uid FROM termin WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!termin) return reply.code(404).send({ fehler: "Termin nicht gefunden" });

    // Hat der Termin ein NAS-Event, geht dieses best effort mit: der naechste
    // Sync soll das geloeschte Event nicht wiederherstellen. Ohne konfigurierten
    // Client oder bei NAS-Fehler wird einfach uebersprungen/ignoriert.
    if (termin.caldav_uid !== null) {
      const client = await kalenderClientHolen();
      if (client) {
        try {
          await client.loescheEvent(termin.caldav_uid);
        } catch {
          /* best effort — der lokale Loescherfolg ist entscheidend */
        }
      }
    }

    // Kinder mitloeschen (Fremdschluessel ohne CASCADE): Zeiten, Notizen und
    // Rechnungs-Verknuepfungen; die Rechnung selbst bleibt erhalten.
    await db.transaction(async (tx) => {
      await tx.run(`DELETE FROM zeit_eintrag WHERE termin_id = ${placeholderAt(tx.dialect, 1)}`, [id]);
      await tx.run(`DELETE FROM termin_notiz WHERE termin_id = ${placeholderAt(tx.dialect, 1)}`, [id]);
      await tx.run(`DELETE FROM rechnung_termin WHERE termin_id = ${placeholderAt(tx.dialect, 1)}`, [id]);
      await tx.run(`DELETE FROM termin WHERE id = ${placeholderAt(tx.dialect, 1)}`, [id]);
    });

    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "TERMIN_LOESCHEN",
      objekt: `termin:${id}`,
      detail: { caldav_uid: termin.caldav_uid },
    });
    return { ok: true };
  });

  // ---- Synology-NAS-Sync (CalDAV, ADMIN) — bidirektional (Phase 4) ----
  // Reihenfolge: Import neu -> Pull (Remote gewinnt) -> Export neu ->
  // Push (lokal geaenderte Termine) -> Storno (auf dem NAS geloeschte Events).
  app.post("/api/kalender/sync", async (req, reply) => {
    const client = await kalenderClientHolen();
    if (!client) {
      return reply.code(409).send({
        fehler: "CalDAV nicht konfiguriert (CALDAV_URL, CALDAV_USER, CALDAV_PASS, CALDAV_KALENDER setzen)",
      });
    }

    const remoteEvents = await client.holeEvents();
    const remoteUids = new Set(remoteEvents.map((ev) => ev.uid));

    // Vorhandene Termine mit CalDAV-Referenz EINMAL laden (statt pro Event ein
    // Einzel-Select — unter NAS-Speicherdruck sonst Tausende Slow-Selects).
    const terminZeilen = await db.all<{
      id: number;
      titel: string;
      beschreibung: string;
      beginn: string;
      ende: string;
      ort_adresse: string;
      caldav_uid: string;
    }>(
      "SELECT id, titel, beschreibung, beginn, ende, ort_adresse, caldav_uid FROM termin WHERE caldav_uid IS NOT NULL",
    );
    const vorhandeneUids = new Set(terminZeilen.map((r) => r.caldav_uid));
    const lokalNachUid = new Map(
      terminZeilen.map((r): [string, (typeof terminZeilen)[number]] => [r.caldav_uid, r]),
    );

    // Import NEU: JEDES NAS-Ereignis ohne lokale Referenz wird importiert —
    // jetzt immer OHNE Kunden-Zuordnung (kunde_id NULL). Die App rät nichts
    // mehr aus dem Event-Text (Nutzer-Entscheidung 02.01.2027): erst der
    // Nutzer ordnet per "Kunde vorschlagen" einen Kunden zu. ohneKunde zaehlt
    // deshalb alle frisch importierten Termine (sie warten auf Zuordnung).
    let importiert = 0;
    let ohneKunde = 0;
    const frischImportiert = new Set<string>();
    for (const ev of remoteEvents) {
      if (vorhandeneUids.has(ev.uid)) continue;
      await db.run(
        `INSERT INTO termin (kunde_id, titel, beschreibung, beginn, ende, ort_adresse, caldav_uid, erstellt_von, erstellt_am, caldav_synced_am, farbe, status)
         VALUES (${placeholders(db.dialect, 12)})`,
        [
          null,
          ev.titel.length > 0 ? ev.titel : "(Kalendereintrag)",
          ev.beschreibung,
          ev.beginn,
          ev.ende,
          ev.ort,
          ev.uid,
          "CALDAV",
          nowIso(),
          nowIso(),
          "ROT",
          "OFFEN",
        ],
      );
      vorhandeneUids.add(ev.uid);
      frischImportiert.add(ev.uid);
      importiert += 1;
      ohneKunde += 1;
    }

    // Pull: das Remote-Event gewinnt (Single-Operator-App, der NAS-Kalender
    // ist die Quelle fuer den Zeitplan). Nur echte Abweichungen werden
    // geschrieben und gezaehlt, damit wiederholte Syncs geraeuschlos sind.
    let aktualisiert = 0;
    for (const ev of remoteEvents) {
      if (frischImportiert.has(ev.uid)) continue; // wurde gerade erst angelegt
      const lokal = lokalNachUid.get(ev.uid);
      if (!lokal) continue;
      const gleich =
        lokal.titel === ev.titel &&
        lokal.beschreibung === ev.beschreibung &&
        lokal.beginn === ev.beginn &&
        lokal.ende === ev.ende &&
        lokal.ort_adresse === ev.ort;
      if (gleich) continue;
      await db.run(
        `UPDATE termin
            SET titel = ${placeholderAt(db.dialect, 1)},
                beschreibung = ${placeholderAt(db.dialect, 2)},
                beginn = ${placeholderAt(db.dialect, 3)},
                ende = ${placeholderAt(db.dialect, 4)},
                ort_adresse = ${placeholderAt(db.dialect, 5)},
                caldav_synced_am = ${placeholderAt(db.dialect, 6)}
          WHERE id = ${placeholderAt(db.dialect, 7)}`,
        [ev.titel, ev.beschreibung, ev.beginn, ev.ende, ev.ort, nowIso(), lokal.id],
      );
      aktualisiert += 1;
    }

    // Export NEU: lokale Termine ohne CalDAV-Referenz als VEVENT aufs NAS.
    const exportierbar = await db.all<{
      id: number;
      titel: string;
      beschreibung: string;
      beginn: string;
      ende: string;
      ort_adresse: string;
      kunde_vorname: string | null;
      kunde_nachname: string | null;
    }>(
      `SELECT t.id, t.titel, t.beschreibung, t.beginn, t.ende, t.ort_adresse,
              k.vorname AS kunde_vorname, k.nachname AS kunde_nachname
       FROM termin t LEFT JOIN kunde k ON k.id = t.kunde_id
       WHERE t.caldav_uid IS NULL`,
    );
    let exportiert = 0;
    for (const t of exportierbar) {
      const uid = `handwerkspro-${t.id}@handwerkspro`;
      await client.schreibeEvent({
        uid,
        titel: t.titel,
        beschreibung: terminBeschreibung(t.beschreibung, t.kunde_vorname, t.kunde_nachname),
        beginn: t.beginn,
        ende: t.ende,
        ort: t.ort_adresse,
      });
      await db.run(
        `UPDATE termin
            SET caldav_uid = ${placeholderAt(db.dialect, 1)},
                caldav_synced_am = ${placeholderAt(db.dialect, 2)}
          WHERE id = ${placeholderAt(db.dialect, 3)}`,
        [uid, nowIso(), t.id],
      );
      exportiert += 1;
    }

    // Push: lokal geaenderte Termine (caldav_synced_am IS NULL) zurueck aufs
    // NAS, gleiche uid. Der Pull hat frische Remote-Staende schon als
    // synchronisiert markiert — im Konflikt gewinnt damit das Remote-Event.
    const dirty = await db.all<{
      id: number;
      titel: string;
      beschreibung: string;
      beginn: string;
      ende: string;
      ort_adresse: string;
      caldav_uid: string;
      kunde_vorname: string | null;
      kunde_nachname: string | null;
    }>(
      `SELECT t.id, t.titel, t.beschreibung, t.beginn, t.ende, t.ort_adresse, t.caldav_uid,
              k.vorname AS kunde_vorname, k.nachname AS kunde_nachname
       FROM termin t LEFT JOIN kunde k ON k.id = t.kunde_id
       WHERE t.caldav_uid IS NOT NULL AND t.caldav_synced_am IS NULL`,
    );
    let uebertragen = 0;
    for (const t of dirty) {
      await client.schreibeEvent({
        uid: t.caldav_uid,
        titel: t.titel,
        beschreibung: terminBeschreibung(t.beschreibung, t.kunde_vorname, t.kunde_nachname),
        beginn: t.beginn,
        ende: t.ende,
        ort: t.ort_adresse,
      });
      await db.run(
        `UPDATE termin SET caldav_synced_am = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
        [nowIso(), t.id],
      );
      uebertragen += 1;
    }

    // Remote-Löschung => Soft-Storno: der Termin bleibt erhalten (caldav_uid
    // bleibt, damit Zeit- und Rechnungsbezug erhalten bleiben), wird aber
    // als ABGESAGT markiert.
    const verknuepft = await db.all<{ id: number; caldav_uid: string; status: string }>(
      `SELECT id, caldav_uid, status FROM termin WHERE caldav_uid IS NOT NULL`,
    );
    let storniert = 0;
    for (const t of verknuepft) {
      if (remoteUids.has(t.caldav_uid)) continue;
      if (t.status === "ABGESAGT") continue;
      await db.run(
        `UPDATE termin SET status = 'ABGESAGT' WHERE id = ${placeholderAt(db.dialect, 1)}`,
        [t.id],
      );
      storniert += 1;
    }

    await logAudit({
      benutzer: req.benutzer?.name ?? "SYSTEM",
      aktion: "KALENDER_SYNC",
      objekt: `import:${importiert} export:${exportiert} aktualisiert:${aktualisiert} uebertragen:${uebertragen} storniert:${storniert} ohneKunde:${ohneKunde} client:${client.name}`,
      detail: { importiert, exportiert, aktualisiert, uebertragen, storniert, ohneKunde },
    });
    return {
      importiert,
      exportiert,
      aktualisiert,
      uebertragen,
      storniert,
      ohneKundeZurueckgewiesen: ohneKunde,
      client: client.name,
    };
  });

  // ---- Außendienst: Zeiterfassung pro Termin (Start/Stop) ----
  app.get<{ Params: { id: string } }>("/api/termine/:id/zeiten", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "ungültige Termin-ID" });
    }
    const zeilen = await db.all<{
      id: number;
      begunn: string;
      beendet: string | null;
      notiz: string;
      mitarbeiter: string;
    }>(
      `SELECT id, begunn, beendet, notiz, mitarbeiter FROM zeit_eintrag
       WHERE termin_id = ${placeholderAt(db.dialect, 1)} ORDER BY begunn`,
      [id],
    );
    return zeilen.map((z) => {
      const ende = z.beendet ? new Date(z.beendet).getTime() : Date.now();
      return {
        ...z,
        dauer_minuten: Math.round((ende - new Date(z.begunn).getTime()) / 60000),
      };
    });
  });

  const ZeitManuellSchema = z.object({
    begunn: z.string().regex(ISO_DATUM, "ISO-Datum erwartet (z. B. 2026-12-23T14:00)"),
    beend: z.string().regex(ISO_DATUM, "ISO-Datum erwartet (z. B. 2026-12-23T16:00)"),
    notiz: z.string().max(500).optional(),
  });

  const OffenerEintragSql =
    `SELECT id, begunn FROM zeit_eintrag WHERE termin_id = ${placeholderAt(db.dialect, 1)} AND beendet IS NULL ORDER BY begunn DESC LIMIT 1`;

  app.post<{ Params: { id: string } }>("/api/termine/:id/zeiten", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "ungültige Termin-ID" });
    }
    const termin = await db.one<{ id: number }>(
      `SELECT id FROM termin WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [id],
    );
    if (!termin) return reply.code(404).send({ fehler: "Termin nicht gefunden" });

    const body = (req.body ?? {}) as Record<string, unknown>;
    const wer = req.benutzer?.name ?? "SYSTEM";
    const jetzt = new Date().toISOString();

    if (body.aktion === "start") {
      const offen = await db.one<{ id: number; begunn: string }>(OffenerEintragSql, [id]);
      if (offen) return { id: offen.id, begunn: offen.begunn, beendet: null };
      // Phase 4: Zeiterfassung an den Mitarbeiter koppeln — `mitarbeiter`
      // traegt die erfassende Person, `erstellt_von` bleibt das Audit-Feld.
      const inserted = await db.one<{ id: number }>(
        `INSERT INTO zeit_eintrag (termin_id, begunn, mitarbeiter, erstellt_von, erstellt_am)
         VALUES (${placeholderAt(db.dialect, 1)}, ${placeholderAt(db.dialect, 2)}, ${placeholderAt(db.dialect, 3)}, ${placeholderAt(db.dialect, 4)}, ${placeholderAt(db.dialect, 5)})`,
        [id, jetzt, wer, wer, jetzt],
      );
      await logAudit({ benutzer: wer, aktion: "ZEIT_GESTARTET", objekt: `termin:${id}` });
      return { id: inserted?.id ?? 0, begunn: jetzt, beendet: null };
    }

    if (body.aktion === "stop") {
      const offen = await db.one<{ id: number; begunn: string }>(OffenerEintragSql, [id]);
      if (!offen) return reply.code(409).send({ fehler: "keine laufende Zeiterfassung" });
      await db.run(
        `UPDATE zeit_eintrag SET beendet = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
        [jetzt, offen.id],
      );
      await logAudit({
        benutzer: wer,
        aktion: "ZEIT_BEENDET",
        objekt: `termin:${id}`,
        detail: { dauerMinuten: Math.round((new Date(jetzt).getTime() - new Date(offen.begunn).getTime()) / 60000) },
      });
      return { id: offen.id, begunn: offen.begunn, beendet: jetzt };
    }

    const manuell = ZeitManuellSchema.safeParse(body);
    if (!manuell.success) {
      return reply.code(400).send({ fehler: "begunn und beend (ISO) erforderlich" });
    }
    if (manuell.data.beend <= manuell.data.begunn) {
      return reply.code(400).send({ fehler: "beend muss nach begunn liegen" });
    }
    const inserted = await db.one<{ id: number }>(
      `INSERT INTO zeit_eintrag (termin_id, begunn, beendet, notiz, mitarbeiter, erstellt_von, erstellt_am)
       VALUES (${placeholderAt(db.dialect, 1)}, ${placeholderAt(db.dialect, 2)}, ${placeholderAt(db.dialect, 3)}, ${placeholderAt(db.dialect, 4)}, ${placeholderAt(db.dialect, 5)}, ${placeholderAt(db.dialect, 6)}, ${placeholderAt(db.dialect, 7)})`,
      [id, manuell.data.begunn, manuell.data.beend, manuell.data.notiz ?? "", wer, wer, jetzt],
    );
    await logAudit({ benutzer: wer, aktion: "ZEIT_NACHGEMELDET", objekt: `termin:${id}` });
    return { id: inserted?.id ?? 0, begunn: manuell.data.begunn, beendet: manuell.data.beend };
  });

  // ---- Außendienst: Notizen zur Rechnungsvorbereitung ----
  const NotizSchema = z.object({
    art: z.enum(["MATERIAL", "BESCHREIBUNG", "SONSTIGES"]),
    text: z.string().min(1).max(500),
    preis: z.coerce.number().min(0).optional(),
  });

  app.get<{ Params: { id: string } }>("/api/termine/:id/notizen", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "ungültige Termin-ID" });
    }
    return db.all<{ id: number; art: string; text: string; preis: number | null; erstellt_am: string }>(
      `SELECT id, art, text, preis, erstellt_am FROM termin_notiz
       WHERE termin_id = ${placeholderAt(db.dialect, 1)} ORDER BY id DESC`,
      [id],
    );
  });

  app.post<{ Params: { id: string } }>("/api/termine/:id/notizen", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "ungültige Termin-ID" });
    }
    const parsed = NotizSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "art (Material/Beschreibung/Sonstiges) und text erforderlich" });
    }
    await db.run(
      `INSERT INTO termin_notiz (termin_id, art, text, preis, erstellt_am)
       VALUES (${placeholderAt(db.dialect, 1)}, ${placeholderAt(db.dialect, 2)}, ${placeholderAt(db.dialect, 3)}, ${placeholderAt(db.dialect, 4)}, ${placeholderAt(db.dialect, 5)})`,
      [id, parsed.data.art, parsed.data.text, parsed.data.preis ?? null, new Date().toISOString()],
    );
    return { ok: true };
  });

  app.delete<{ Params: { id: string; notizId: string } }>("/api/termine/:id/notizen/:notizId", async (req, reply) => {
    const id = Number(req.params.id);
    const notizId = Number(req.params.notizId);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(notizId) || notizId <= 0) {
      return reply.code(400).send({ fehler: "ungültige ID" });
    }
    await db.run(
      `DELETE FROM termin_notiz WHERE id = ${placeholderAt(db.dialect, 1)} AND termin_id = ${placeholderAt(db.dialect, 2)}`,
      [notizId, id],
    );
    return { ok: true };
  });
}

/** Vorläufiger Event-Vertrag: Payload trägt die betroffenen Termin-IDs. */
function extractTerminIds(payload: unknown): number[] {
  if (typeof payload !== "object" || payload === null) return [];
  const roh = (payload as { terminIds?: unknown }).terminIds;
  if (!Array.isArray(roh)) return [];
  return roh
    .map((wert) => Number(wert))
    .filter((wert) => Number.isInteger(wert) && wert > 0);
}

export const kalenderModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [
    { name: migrationName, sql: migrationSql },
    { name: migration0002Name, sql: migration0002Sql },
    { name: migration0003Name, sql: migration0003Sql },
    { name: migration0004Name, sql: migration0004Sql },
    { name: migration0005Name, sql: migration0005Sql },
    { name: migration0006Name, sql: migration0006Sql },
    { name: migration0007Name, sql: migration0007Sql, postgres: migration0007Postgres, fkAus: migration0007FkAus },
  ],
  register: registerKalenderModul,
};
