/**
 * Modul "Mahnwesen" (Phase 6, Plan Kap. 4.6 & 12.5).
 *
 * 1-Monats-Regel: ein Scan meldet mahnfaellige Rechnungen per Event
 * (RechnungUeberfaellig); der Subscriber erzeugt einen Mahnvorschlag
 * (VORGESCHLAGEN) mit gerendertem Text aus den Einstellungen. Der Mensch
 * bestaetigt (BESTAETIGT, Mahnstufe steigt auf der Rechnung). Eine bestaetigte
 * Zahlung beendet alle Mahnungen (ERLEDIGT). Druckwarteschlange (DruckAuftrag)
 * ist die Uebergabe an das kuenftige Druck-Modul (Plan Kap. 2.3).
 */
import type { FastifyInstance } from "fastify";
import manifest from "./module.json" with { type: "json" };
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import type { Db } from "../../kernel/db/driver.js";
import type { EventBus } from "../../kernel/events/bus.js";
import { EVENTS, enqueueEvent } from "../../kernel/events/bus.js";
import { placeholderAt, nowIso, heuteLokalIso } from "../../kernel/db/driver.js";
import { holeEinstellung, holeFirmendaten } from "../../kernel/settings/service.js";
import { logAudit } from "../../kernel/audit/audit.js";
import * as mahnwesen0001 from "./migrations/0001_mahnwesen.js";

const MAX_STUFE = 3;
/** Zahlungsfrist nach Mahnvorschlag (Tage) — Plan: Frist setzen. */
const MAHNFRIST_TAGE = 14;

function heuteIso(): string {
  return heuteLokalIso();
}

function addTage(iso: string, tage: number): string {
  const zeit = Date.parse(`${iso}T12:00:00Z`);
  return new Date(zeit + tage * 86_400_000).toISOString().slice(0, 10);
}

function tageZwischen(vonIso: string, bisIso: string): number {
  return Math.round((Date.parse(`${bisIso}T12:00:00Z`) - Date.parse(`${vonIso}T12:00:00Z`)) / 86_400_000);
}

/** Vorlagen-Platzhalter ersetzen; unbekannte Platzhalter bleiben stehen. */
function renderMahnText(vorlage: string, daten: Record<string, string>): string {
  return vorlage.replaceAll(
    /\{(firma|kunde|nummer|betrag|tage|frist_ab)\}/g,
    (match, schluessel: string) => daten[schluessel] ?? match,
  );
}

function betragText(wert: number): string {
  return `${Number(wert).toFixed(2).replace(".", ",")} €`;
}

interface KandidatZeile {
  id: number;
  nummer: string | null;
  brutto: number;
  /** Tatsächlich offener Betrag (brutto abzüglich bestätigter Zahlungen). */
  offener_betrag: number;
  faellig: string;
  mahnstufe: number;
  kunde_name: string;
  kunde_strasse: string;
  kunde_plz: string;
  kunde_ort: string;
}

interface Kandidat extends KandidatZeile {
  stufe: number;
  tage: number;
}

/**
 * Alle Rechnungen, die nach der 1-Monats-Regel mahnfaellig sind — ohne
 * offenen Vorschlag und (ab Stufe 2) mit abgelaufenem Mahnintervall.
 */
async function ladeKandidaten(db: Db, mahnfristTage: number): Promise<Kandidat[]> {
  const cutoff = addTage(heuteIso(), -mahnfristTage);
  // Offene Summe = brutto - bestaetigte Zahlungen - finalisierte Gutschriften
  // (0.19.0): eine Korrektur nach Finalisierung mindert den Mahnbetrag.
  // KORRIGIERT (Teil-Gutschrift) bleibt mahnfaellig, solange etwas offen ist.
  const zeilen = await db.all<KandidatZeile>(
    `SELECT r.id, r.nummer, r.brutto,
            (r.brutto
              - COALESCE((SELECT SUM(z.betrag) FROM zahlung_zuordnung z
                          WHERE z.rechnung_id = r.id AND z.bestaetigt = 1), 0)
              - COALESCE((SELECT SUM(g.brutto) FROM gutschrift g
                          WHERE g.rechnung_id = r.id AND g.status = 'FINALISIERT'), 0)) AS offener_betrag,
            r.faellig, r.mahnstufe,
            k.vorname || ' ' || k.nachname AS kunde_name,
            k.strasse AS kunde_strasse, k.plz AS kunde_plz, k.ort AS kunde_ort
     FROM rechnung r JOIN kunde k ON k.id = r.kunde_id
     WHERE r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','KORRIGIERT')
       AND r.zahlungsstatus <> 'BEZAHLT'
       AND r.faellig <= ${placeholderAt(db.dialect, 1)}`,
    [cutoff],
  );
  if (zeilen.length === 0) return [];

  const mahnungen = await db.all<{ rechnung_id: number; stufe: number; status: string; datum: string; bestaetigt_am: string | null }>(
    "SELECT rechnung_id, stufe, status, datum, bestaetigt_am FROM mahnung WHERE status <> 'ERLEDIGT'",
  );
  const byRechnung = new Map<number, Array<{ stufe: number; status: string; datum: string; bestaetigt_am: string | null }>>();
  for (const m of mahnungen) {
    const list = byRechnung.get(m.rechnung_id) ?? [];
    list.push(m);
    byRechnung.set(m.rechnung_id, list);
  }

  const heute = heuteIso();
  const ergebnis: Kandidat[] = [];
  for (const zeile of zeilen) {
    // Nur bei echtem offenen Betrag mahnen (Cent-Toleranz) — sonst mahnt
    // eine bereits abgegoltene Rechnung weiter.
    if (!(zeile.offener_betrag > 0.005)) continue;
    const stufe = zeile.mahnstufe + 1;
    if (stufe > MAX_STUFE) continue;
    const existing = byRechnung.get(zeile.id) ?? [];
    // Offener Vorschlag auf derselben Stufe blockiert.
    if (existing.some((m) => m.status === "VORGESCHLAGEN" && m.stufe === stufe)) continue;
    // Ab Stufe 2: letzte bestaetigte/erledigte Mahnung + Intervall abgewartet.
    // Frist laeuft ab dem tatsaechlichen Versand (Bestaetigungszeitpunkt), nicht ab dem Vorschlagsdatum.
    if (zeile.mahnstufe > 0) {
      const letzte = existing
        .filter((m) => m.status === "BESTAETIGT" || m.status === "ERLEDIGT")
        .reduce<(typeof existing)[number] | null>((max, m) => (max === null || m.datum > max.datum ? m : max), null);
      const versand = (letzte?.bestaetigt_am ?? letzte?.datum ?? "").slice(0, 10);
      if (letzte !== null && versand.length > 0 && addTage(versand, mahnfristTage) > heute) continue;
    }
    ergebnis.push({ ...zeile, stufe, tage: Math.max(0, tageZwischen(zeile.faellig, heute)) });
  }
  return ergebnis;
}

/** Mahntext aus der Stufen-Vorlage rendern (GoBD: Text wird eingefroren). */
async function baueMahnText(db: Db, zeile: KandidatZeile, stufe: number): Promise<string> {
  const firma = await holeFirmendaten(db);
  const firmaText = [firma.name, firma.strasse, `${firma.plz} ${firma.ort}`.trim()]
    .filter((teil) => teil.length > 0)
    .join("\n");
  const kundeText = [zeile.kunde_name, zeile.kunde_strasse, `${zeile.kunde_plz} ${zeile.kunde_ort}`.trim()]
    .filter((teil) => teil.length > 0)
    .join("\n");
  const vorlage = await holeEinstellung(db, `mahn_text_stufe_${stufe}`);
  return renderMahnText(vorlage, {
    firma: firmaText,
    kunde: kundeText,
    nummer: zeile.nummer ?? `Entwurf-${zeile.id}`,
    betrag: betragText(zeile.offener_betrag),
    tage: String(Math.max(0, tageZwischen(zeile.faellig, heuteIso()))),
    frist_ab: addTage(heuteIso(), MAHNFRIST_TAGE),
  });
}

/** Mahnvorschlag fuer eine einzelne Rechnung erzeugen (still wenn nicht faellig). */
async function createVorschlagFuerRechnung(
  db: Db,
  rechnungId: number,
  wer: string,
): Promise<{ id: number; stufe: number } | null> {
  const mahnfrist = Number(await holeEinstellung(db, "mahnfrist_tage"));
  const tage = Number.isFinite(mahnfrist) && mahnfrist > 0 ? mahnfrist : 30;
  const kandidate = (await ladeKandidaten(db, tage)).find((k) => k.id === rechnungId);
  if (!kandidate) return null;

  const text = await baueMahnText(db, kandidate, kandidate.stufe);
  const inserted = await db.one<{ id: number }>(
    `INSERT INTO mahnung (rechnung_id, stufe, frist_ab, datum, text, status, erstellt_am, erstellt_von)
     VALUES (${placeholderAt(db.dialect, 1)}, ${placeholderAt(db.dialect, 2)}, ${placeholderAt(db.dialect, 3)},
             ${placeholderAt(db.dialect, 4)}, ${placeholderAt(db.dialect, 5)}, 'VORGESCHLAGEN',
             ${placeholderAt(db.dialect, 6)}, ${placeholderAt(db.dialect, 7)})
     RETURNING id`,
    [rechnungId, kandidate.stufe, addTage(heuteIso(), MAHNFRIST_TAGE), heuteIso(), text, nowIso(), wer],
  );
  if (!inserted) return null;
  // Audit fuer JEDE Erzeugung (HTTP-Route und System-Scan — GoBD-Nachverfolgung).
  await logAudit(db, {
    benutzer: wer,
    aktion: "MAHNUNG_VORGESCHLAGEN",
    objekt: `rechnung:${rechnungId} mahnung:${inserted.id} stufe:${kandidate.stufe}`,
  });
  return { id: inserted.id, stufe: kandidate.stufe };
}

/**
 * Scan (1-Monats-Regel): meldet mahnfaellige Rechnungen per Event.
 * Wird beim Start und periodisch aufgerufen (src/index.ts).
 */
export async function pruefeMahnfaellig(db: Db, events: EventBus): Promise<number> {
  const mahnfrist = Number(await holeEinstellung(db, "mahnfrist_tage"));
  const tage = Number.isFinite(mahnfrist) && mahnfrist > 0 ? mahnfrist : 30;
  const cutoff = addTage(heuteIso(), -tage);
  const offen = await db.all<{ id: number }>(
    `SELECT id FROM rechnung
     WHERE status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','KORRIGIERT')
       AND zahlungsstatus <> 'BEZAHLT'
       AND faellig <= ${placeholderAt(db.dialect, 1)}
       AND ueberfaellig_gemeldet_am IS NULL`,
    [cutoff],
  );
  for (const zeile of offen) {
    await db.run(
      `UPDATE rechnung SET ueberfaellig_gemeldet_am = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
      [nowIso(), zeile.id],
    );
    await enqueueEvent(db, EVENTS.RECHNUNG_UEBERFAELLIG, { rechnungId: zeile.id });
  }
  return offen.length;
}

export function registerMahnwesenModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit, events } = ctx;

  // ---- Automatik: Ueberfaellig-Event => Mahnvorschlag (Mensch bestaetigt) ----
  events.subscribe(EVENTS.RECHNUNG_UEBERFAELLIG, async (payload) => {
    const rechnungId = Number((payload as { rechnungId?: unknown })?.rechnungId ?? 0);
    if (!Number.isFinite(rechnungId) || rechnungId <= 0) return;
    const erzeugt = await createVorschlagFuerRechnung(db, rechnungId, "SYSTEM");
    if (!erzeugt) {
      // Kein Vorschlag entstanden (z. B. laeuft noch das Mahnintervall zur
      // letzten Bestaetigung): Flag zuruecksetzen, damit der naechste Scan
      // erneut versucht. Ohne dieses Reset haengte die Auto-Mahnkette nach
      // Stufe 1 (Flag wurde nur bei Bestaetigen zurueckgesetzt).
      await db.run(
        `UPDATE rechnung SET ueberfaellig_gemeldet_am = NULL WHERE id = ${placeholderAt(db.dialect, 1)}`,
        [rechnungId],
      );
    }
  });

  // ---- Zahlung bestaetigt => Mahnung beendet (Plan Kap. 4.6) ----
  events.subscribe(EVENTS.ZAHLUNG_ZUGEORDNET, async (payload) => {
    const rechnungId = Number((payload as { rechnungId?: unknown })?.rechnungId ?? 0);
    if (!Number.isFinite(rechnungId) || rechnungId <= 0) return;
    const rechnung = await db.one<{ zahlungsstatus: string }>(
      `SELECT zahlungsstatus FROM rechnung WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [rechnungId],
    );
    if (rechnung?.zahlungsstatus !== "BEZAHLT") return;
    await db.run(
      `UPDATE mahnung SET status = 'ERLEDIGT', erledigt_am = ${placeholderAt(db.dialect, 1)}
       WHERE rechnung_id = ${placeholderAt(db.dialect, 2)} AND status IN ('VORGESCHLAGEN','BESTAETIGT')`,
      [nowIso(), rechnungId],
    );
  });

  // ---- Kandidatenliste (Vorschlaege) ----
  app.get("/api/mahnwesen/vorschlaege", async () => {
    const mahnfrist = Number(await holeEinstellung(db, "mahnfrist_tage"));
    const tage = Number.isFinite(mahnfrist) && mahnfrist > 0 ? mahnfrist : 30;
    const kandidate = await ladeKandidaten(db, tage);
    const mitText = [];
    for (const k of kandidate) {
      mitText.push({
        rechnungId: k.id,
        nummer: k.nummer,
        kunde: k.kunde_name,
        brutto: k.brutto,
        offener_betrag: k.offener_betrag,
        faellig: k.faellig,
        tageUeberfaellig: k.tage,
        stufe: k.stufe,
        textVorschlag: await baueMahnText(db, k, k.stufe),
      });
    }
    return { kandidaten: mitText };
  });

  // ---- Vorschlag anlegen (Mensch oder System) ----
  app.post("/api/mahnwesen/vorschlaege/:rechnungId", async (req, reply) => {
    const rechnungId = Number((req.params as { rechnungId: string }).rechnungId);
    if (!Number.isInteger(rechnungId) || rechnungId <= 0) {
      return reply.code(400).send({ fehler: "rechnungId: positive Ganzzahl erwartet" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    const erzeugt = await createVorschlagFuerRechnung(db, rechnungId, wer);
    if (!erzeugt) {
      return reply.code(409).send({ fehler: "Rechnung ist nicht mahnfaellig oder Vorschlag liegt schon vor." });
    }
    // Audit erfolgt in createVorschlagFuerRechnung (auch fuer den System-Scan).
    return reply.code(201).send({ mahnungId: erzeugt.id, stufe: erzeugt.stufe, status: "VORGESCHLAGEN" });
  });

  // ---- Mahnungen auflisten ----
  app.get("/api/mahnwesen", async () => {
    const zeilen = await db.all(
      `SELECT m.id, m.rechnung_id, m.stufe, m.frist_ab, m.datum, m.text, m.status,
              m.erstellt_am, m.bestaetigt_am, m.erledigt_am,
              r.nummer, r.brutto, r.zahlungsstatus,
              (r.brutto - COALESCE((SELECT SUM(z.betrag) FROM zahlung_zuordnung z
                                    WHERE z.rechnung_id = r.id AND z.bestaetigt = 1), 0)) AS offener_betrag,
              k.vorname || ' ' || k.nachname AS kunde_name
       FROM mahnung m
       JOIN rechnung r ON r.id = m.rechnung_id
       JOIN kunde k ON k.id = r.kunde_id
       ORDER BY m.id DESC`,
    );
    // Mahnfrist fuer die Frontend-Logik (Liste der Schande: rot ab Frist).
    const mahnfrist = Number(await holeEinstellung(db, "mahnfrist_tage"));
    return { mahnungen: zeilen, mahnfrist_tage: Number.isFinite(mahnfrist) && mahnfrist > 0 ? mahnfrist : 30 };
  });

  // ---- Bestaetigen (Mensch bestaetigt die Mahnung; Stufe steigt) ----
  app.post("/api/mahnwesen/:id/bestaetigen", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const mahnung = await db.one<{ id: number; rechnung_id: number; stufe: number; status: string }>(
      `SELECT id, rechnung_id, stufe, status FROM mahnung WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [id],
    );
    if (!mahnung) return reply.code(404).send({ fehler: "Mahnung nicht gefunden" });
    if (mahnung.status !== "VORGESCHLAGEN") {
      return reply.code(409).send({ fehler: `Mahnung ist bereits ${mahnung.status}` });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    await db.run(
      `UPDATE mahnung SET status = 'BESTAETIGT', bestaetigt_am = ${placeholderAt(db.dialect, 1)},
              bestaetigt_von = ${placeholderAt(db.dialect, 2)}
       WHERE id = ${placeholderAt(db.dialect, 3)}`,
      [nowIso(), wer, id],
    );
    // Stufe steigt UND das Ueberfaellig-Flag faellt: so kann der Scan
    // (alle 15 Min) die naechste Stufe wieder automatisch vorschlagen.
    // Das Mahnintervall wacht ladeKandidaten ab Bestaetigungszeitpunkt ab.
    await db.run(
      `UPDATE rechnung SET mahnstufe = ${placeholderAt(db.dialect, 1)},
              ueberfaellig_gemeldet_am = NULL
       WHERE id = ${placeholderAt(db.dialect, 2)}`,
      [mahnung.stufe, mahnung.rechnung_id],
    );
    await logAudit({
      benutzer: wer,
      aktion: "MAHNUNG_BESTAETIGT",
      objekt: `mahnung:${id} rechnung:${mahnung.rechnung_id} stufe:${mahnung.stufe}`,
    });
    return { mahnungId: id, status: "BESTAETIGT", stufe: mahnung.stufe };
  });

  // ---- Druckauftrag (Uebergabe an das kuenftige Druck-Modul) ----
  app.post("/api/mahnwesen/:id/druckauftrag", async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const mahnung = await db.one<{ id: number; status: string }>(
      `SELECT id, status FROM mahnung WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [id],
    );
    if (!mahnung) return reply.code(404).send({ fehler: "Mahnung nicht gefunden" });
    if (mahnung.status !== "BESTAETIGT") {
      return reply.code(409).send({ fehler: "Druckauftrag nur fuer bestaetigte Mahnungen" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    const auftrag = await db.one<{ id: number }>(
      `INSERT INTO druck_auftrag (mahnung_id, ziel, status, versuche, erstellt_am)
       VALUES (${placeholderAt(db.dialect, 1)}, 'DRUCKER', 'WARTET', 0, ${placeholderAt(db.dialect, 2)})
       RETURNING id`,
      [id, nowIso()],
    );
    await logAudit({
      benutzer: wer,
      aktion: "MAHNUNG_DRUCKAUFTRAG",
      objekt: `mahnung:${id} auftrag:${auftrag?.id ?? "?"}`,
    });
    return reply.code(201).send({ auftragId: auftrag?.id ?? null, status: "WARTET" });
  });

  // ---- Druckwarteschlange anzeigen ----
  app.get("/api/mahnwesen/druckauftraege", async () => {
    const zeilen = await db.all(
      `SELECT d.id, d.mahnung_id, d.ziel, d.status, d.versuche, d.erstellt_am, d.gedruckt_am,
              m.stufe, r.nummer
       FROM druck_auftrag d
       JOIN mahnung m ON m.id = d.mahnung_id
       JOIN rechnung r ON r.id = m.rechnung_id
       ORDER BY CASE d.status WHEN 'WARTET' THEN 0 ELSE 1 END, d.id`,
    );
    return { auftraege: zeilen };
  });
}

export const mahnwesenModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [{ name: mahnwesen0001.name, sql: mahnwesen0001.sql }],
  register: registerMahnwesenModul,
};