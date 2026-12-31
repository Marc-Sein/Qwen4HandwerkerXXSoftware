/**
 * Modul "Rechnung" (Phase 3, Plan Kap. 4.2/4.3): Rechnungsmodus — und seit
 * 23.12.2026 auch das Angebots-Blatt (Entscheidung: Angebote und Rechnungen
 * sind dasselbe Blatt, das man schreibt — "fast identisch", Deshalb lebt
 * das Angebot im selben Modul mit eigenen Tabellen).
 *
 * - POST /api/rechnungen               — Entwurf anlegen (Kunde aus Termin oder direkt)
 * - GET  /api/rechnungen[?status=…&ueberfaellig=1]
 * - GET  /api/rechnungen/:id           — Details (Positionen, Termine, Snapshots)
 * - PUT  /api/rechnungen/:id           — Entwurf ändern (finalisierte Rechnung: 409)
 * - POST /api/rechnungen/:id/finalisieren
 *        => Nummer aus dem Kernel-Nummern-Service (Transaktion + Zeilen-Sperre),
 *           Snapshots (Kunde/Firma) eingefroren, Event RechnungFinalisiert ans
 *           Ampelsystem (Termin rot => gelb), Audit je Nummernvergabe.
 *           Zusätzlich: PDF wird im Rechnungsordner abgelegt (Einstellung
 *           "rechnung_ordner", sonst "rechnungen"); danach waehlt der Nutzer
 *           per Dialog E-Mail oder Drucker (Produktentscheidung 28.12.2026).
 * - POST /api/rechnungen (und /api/angebote) mit zeitUEbernahme: true
 *        => gebuchte Arbeitszeiten der Termine (zeit_eintrag, KALENDER-PLAN
 *           P2.2) werden als Positionen übernommen (Stundensatz/USt aus
 *           Einstellungen).
 * - GET  /api/termine/:id/zeit-positionen — Vorschau: gebuchte Zeiten als
 *        fertige positions-Zeilen ( fuer den "Zeit uebernehmen"-Knopf ).
 *
 * Angebote (gleicher Blatt-Workflow, eigene Nummerierung mit Praefix aus
 * Einstellungen, Standard "AN"):
 * - POST /api/angebote                 — Entwurf (kundeId/terminIds, Positionen)
 * - GET  /api/angebote[?status=…]      — Liste
 * - GET  /api/angebote/:id             — Details
 * - PUT  /api/angebote/:id             — Entwurf aendern (finalisiert: 409)
 * - POST /api/angebote/:id/finalisieren — Snapshots einfrieren (kein Ampel-Event)
 * - POST /api/angebote/:id/entscheid   — { entscheid: ANGENOMMEN|ABGELEHNT }
 * - POST /api/angebote/:id/umwandeln   — => Rechnungsentwurf mit denselben
 *        Daten (Kunde, Termine, Positionen, Brief); Angebot => UMGEWANDELT,
 *        Rechnung traegt angebot_id.
 *
 * Gutschriften (Korrekturen nach Finalisierung, GoBD):
 * - POST /api/rechnungen/:id/gutschrift — Entwurf aus finalisierter Rechnung
 *       (art VOLL nimmt alle Positionen ueber; art TEIL braucht positionen)
 * - GET  /api/gutschriften[?status=…]   — Liste
 * - GET  /api/gutschriften/:id          — Details
 * - PUT  /api/gutschriften/:id          — Entwurf ändern (finalisiert: 409)
 * - DELETE /api/gutschriften/:id        — Entwurf löschen (finalisiert: 409)
 * - POST /api/gutschriften/:id/finalisieren — eigene Nummer (Praefix aus
 *       Einstellungen, Standard "GS"); Ursprungsrechnung => STORNIERT (VOLL)
 *       oder KORRIGIERT (TEIL); Event GutschriftFinalisiert ans Buchhaltung.
 *
 * GoBD-Regeln: Entwurf hat keine echte Nummer ("ENTWURF"); finalisiert wird nie
 * editiert/gelöscht — Korrekturen laufen ueber Gutschriften (0.19.0).
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import type { Db } from "../../kernel/db/driver.js";
import { naechsteNummer } from "../../kernel/numbering/service.js";
import { jahrAusNummer } from "../../kernel/numbering/kontrolle.js";
import { holeFirmendaten, type Firmendaten } from "../../kernel/settings/service.js";
import { enqueueEvent, EVENTS } from "../../kernel/events/bus.js";
import { schreibeRechnungPdfInOrdner, schreibeGutschriftPdfInOrdner } from "../druck/index.js";
import { rechnungenWurzel } from "../../kernel/pfade.js";
import manifest from "./module.json" with { type: "json" };
import { name as migrationName, sql as migrationSql } from "./migrations/0001_rechnung.js";
import { name as migration0002Name, sql as migration0002Sql } from "./migrations/0002_rechnung_brief.js";
import { name as migration0003Name, sql as migration0003Sql } from "./migrations/0003_rechnung_angebot.js";
import { name as migration0004Name, sql as migration0004Sql } from "./migrations/0004_rechnung_gutschrift.js";
import { name as migration0005Name, sql as migration0005Sql } from "./migrations/0005_rechnung_post_art.js";
import { name as migration0006Name, sql as migration0006Sql } from "./migrations/0006_rechnung_betreff.js";
import { name as migration0007Name, sql as migration0007Sql } from "./migrations/0007_rechnung_historie.js";

const NUR_DATUM = /^\d{4}-\d{2}-\d{2}$/;

const STATUS_WERTE = ["ENTWURF", "FINALISIERT", "VERSENDET", "TEILBEZAHLT", "BEZAHLT", "STORNIERT", "KORRIGIERT"] as const;

const ANGEBOT_STATUS_WERTE = [
  "ENTWURF", "FINALISIERT", "ANGENOMMEN", "ABGELEHNT", "UMGEWANDELT", "STORNIERT",
] as const;

const PositionSchema = z.object({
  beschreibung: z.string().min(1).max(500),
  menge: z.coerce.number().positive(),
  einzelpreis: z.coerce.number().min(0),
  ustSatz: z.coerce.number().min(0).max(100),
  /** ARBEIT = Arbeitsleistung, MATERIAL = Lagerverkauf (Default). */
  posArt: z.enum(["ARBEIT", "MATERIAL"]).optional(),
});

const EntwurfAnlegenSchema = z.object({
  kundeId: z.coerce.number().int().positive().optional(),
  terminIds: z.array(z.coerce.number().int().positive()).optional(),
  datum: z.string().regex(NUR_DATUM).optional(),
  leistungDatums: z.string().regex(NUR_DATUM).optional(),
  faellig: z.string().regex(NUR_DATUM).optional(),
  notiz: z.string().max(2000).optional(),
  brief: z.string().max(20000).optional(),
  /** Eigener Betreff (3-5 Woerter); leer = automatisch aus Position 1. */
  betreff: z.string().max(200).optional(),
  positionen: z.array(PositionSchema).max(100).optional(),
  /** Gebuchte Arbeitszeiten der Termine als Positionen uebernehmen. */
  zeitUEbernahme: z.boolean().optional(),
});

const EntwurfAendernSchema = z.object({
  kundeId: z.coerce.number().int().positive().optional(),
  terminIds: z.array(z.coerce.number().int().positive()).optional(),
  datum: z.string().regex(NUR_DATUM).optional(),
  leistungDatums: z.string().regex(NUR_DATUM).optional(),
  faellig: z.string().regex(NUR_DATUM).optional(),
  notiz: z.string().max(2000).optional(),
  brief: z.string().max(20000).optional(),
  /** Eigener Betreff (3-5 Woerter); leer = automatisch aus Position 1. */
  betreff: z.string().max(200).optional(),
  positionen: z.array(PositionSchema).min(1).max(100).optional(),
});

const AngebotAnlegenSchema = z.object({
  kundeId: z.coerce.number().int().positive().optional(),
  terminIds: z.array(z.coerce.number().int().positive()).optional(),
  datum: z.string().regex(NUR_DATUM).optional(),
  gueltigBis: z.string().regex(NUR_DATUM).optional(),
  notiz: z.string().max(2000).optional(),
  brief: z.string().max(20000).optional(),
  /** Eigener Betreff (3-5 Woerter); leer = automatisch aus Position 1. */
  betreff: z.string().max(200).optional(),
  positionen: z.array(PositionSchema).max(100).optional(),
  zeitUEbernahme: z.boolean().optional(),
});

const AngebotAendernSchema = z.object({
  kundeId: z.coerce.number().int().positive().optional(),
  terminIds: z.array(z.coerce.number().int().positive()).optional(),
  datum: z.string().regex(NUR_DATUM).optional(),
  gueltigBis: z.string().regex(NUR_DATUM).optional(),
  notiz: z.string().max(2000).optional(),
  brief: z.string().max(20000).optional(),
  /** Eigener Betreff (3-5 Woerter); leer = automatisch aus Position 1. */
  betreff: z.string().max(200).optional(),
  positionen: z.array(PositionSchema).min(1).max(100).optional(),
});

const AngebotEntscheidSchema = z.object({
  entscheid: z.enum(["ANGENOMMEN", "ABGELEHNT"]),
});

interface Summen {
  netto: number;
  ust: number;
  brutto: number;
}

function rund2(wert: number): number {
  return Math.round(wert * 100) / 100;
}

function berechneSummen(
  positionen: readonly z.infer<typeof PositionSchema>[],
): Summen {
  let netto = 0;
  let ust = 0;
  for (const p of positionen) {
    // Pro Zeile runden (wie auf dem Beleg gedruckt), damit Zeilensummen
    // und Gesamtsumme cent-genau übereinstimmen.
    const zeilenNetto = rund2(p.menge * p.einzelpreis);
    netto += zeilenNetto;
    ust += rund2(zeilenNetto * (p.ustSatz / 100));
  }
  const nettoGerundet = rund2(netto);
  const ustGerundet = rund2(ust);
  return { netto: nettoGerundet, ust: ustGerundet, brutto: rund2(nettoGerundet + ustGerundet) };
}

/** Geschäftsform durchsetzen (Einstellungen → Firmendaten):
 *  Kleinunternehmer (§19) => alle Positionen ustSatz 0.
 *  Umsatzsteuerpflichtig => ustSatz 0 ist nicht erlaubt (19/7/5/0 nur via
 *  explizite Befreiung — hier bewusst hart). */
async function normiereUstSatz<T extends { ustSatz: number }>(
  db: Db,
  positionen: readonly T[],
): Promise<{ ok: true; positionen: T[] } | { ok: false; fehler: string }> {
  const firma = await holeFirmendaten(db);
  if (firma.kleinunternehmer) {
    return { ok: true, positionen: positionen.map((p) => ({ ...p, ustSatz: 0 })) };
  }
  if (positionen.some((p) => p.ustSatz === 0)) {
    return {
      ok: false,
      fehler: "Umsatzsteuerpflichtig: USt-Satz 0 ist nicht erlaubt. Bitte 19 %, 7 % oder 5 % wählen.",
    };
  }
  return { ok: true, positionen: [...positionen] };
}

function heuteIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function plusTage(iso: string, tage: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
}

/**
 * Kunde fuer Entwurf/Angebot ermitteln: direkt oder aus den Terminen
 * (Rechnungs-/Angebotsmodus ab Termin). Gemeinsame Logik fuer beide Doctype.
 */
async function ermittleKundeId(
  db: Db,
  kundeId: number | undefined,
  terminIds: readonly number[],
): Promise<{ ok: true; kundeId: number } | { ok: false; fehler: string }> {
  if (terminIds.length > 0) {
    const termine = await db.all<{ id: number; kunde_id: number }>(
      `SELECT id, kunde_id FROM termin WHERE id IN (${Array.from({ length: terminIds.length }, (_, i) => placeholderAt(db.dialect, i + 1)).join(", ")})`,
      terminIds,
    );
    if (termine.length !== terminIds.length) {
      const gefundene = new Set(termine.map((t) => t.id));
      const fehlend = terminIds.filter((id) => !gefundene.has(id));
      return { ok: false, fehler: `Termune existieren nicht: ${fehlend.join(", ")}` };
    }
    const kundeIds = new Set(termine.map((t) => t.kunde_id));
    if (kundeIds.size > 1) {
      return { ok: false, fehler: "Alle Termine müssen zum selben Kunden gehören" };
    }
    const terminKunde = termine[0]?.kunde_id;
    if (terminKunde === undefined) {
      return { ok: false, fehler: "Kein Kunde ermittelbar" };
    }
    if (kundeId !== undefined && kundeId !== terminKunde) {
      return { ok: false, fehler: "kundeId passt nicht zu den Terminen" };
    }
    return { ok: true, kundeId: terminKunde };
  }
  if (kundeId === undefined) {
    return { ok: false, fehler: "kundeId oder terminIds erforderlich" };
  }
  return { ok: true, kundeId };
}

interface ZeitPosition {
  beschreibung: string;
  menge: number;
  einzelpreis: number;
  ustSatz: number;
}

/**
 * Gebuchte Arbeitszeiten (zeit_eintrag aus dem Kalender-Modul) als
 * Positionsvorlage: eine Position je Termin mit der Zeit in Stunden mal
 * Stundensatz (Einstellungen: stundensatz / ust_satz). Nur beendete Zeiten
 * — laufende Zeiten werden nicht fakturiert.
 */
async function holeZeitPositionen(
  db: Db,
  einstellung: (schluessel: string) => Promise<string>,
  terminIds: readonly number[],
): Promise<{ positionen: ZeitPosition[]; dauer_minuten: number }> {
  if (terminIds.length === 0) return { positionen: [], dauer_minuten: 0 };

  const stundensatzRaw = Number(await einstellung("stundensatz"));
  const ustSatzRaw = Number(await einstellung("ust_satz"));
  const stundensatz = Number.isFinite(stundensatzRaw) && stundensatzRaw > 0 ? stundensatzRaw : 0;
  const ustSatz = Number.isFinite(ustSatzRaw) ? ustSatzRaw : 19;

  const terminZeilen = await db.all<{ id: number; titel: string; beginn: string }>(
    `SELECT id, titel, beginn FROM termin WHERE id IN (${Array.from({ length: terminIds.length }, (_, i) => placeholderAt(db.dialect, i + 1)).join(", ")})`,
    terminIds,
  );
  // Belegte Zeiten (abgerechnet_rechnung_id gesetzt) bleiben raus — Memo
  // 0.16.0, Befund 5: dieselben Stunden sollen nicht in zwei Rechnungen landen.
  const zeitZeilen = await db.all<{ termin_id: number; begunn: string; beendet: string }>(
    `SELECT termin_id, begunn, beendet FROM zeit_eintrag
     WHERE termin_id IN (${Array.from({ length: terminIds.length }, (_, i) => placeholderAt(db.dialect, i + 1)).join(", ")})
       AND beendet IS NOT NULL
       AND abgerechnet_rechnung_id IS NULL`,
    terminIds,
  );

  const minutenProTermin = new Map<number, number>();
  for (const z of zeitZeilen) {
    const minuten = Math.round((new Date(z.beendet).getTime() - new Date(z.begunn).getTime()) / 60000);
    minutenProTermin.set(z.termin_id, (minutenProTermin.get(z.termin_id) ?? 0) + minuten);
  }

  const positionen: ZeitPosition[] = [];
  let gesamtMinuten = 0;
  for (const t of terminZeilen) {
    const minuten = minutenProTermin.get(t.id) ?? 0;
    if (minuten <= 0) continue;
    gesamtMinuten += minuten;
    const stunden = Math.round((minuten / 60) * 100) / 100;
    const datumDeutsch = `${t.beginn.slice(8, 10)}.${t.beginn.slice(5, 7)}.${t.beginn.slice(0, 4)}`;
    positionen.push({
      beschreibung: `Arbeitszeit ${t.titel} (${datumDeutsch})`,
      menge: stunden,
      einzelpreis: stundensatz,
      ustSatz,
    });
  }
  return { positionen, dauer_minuten: gesamtMinuten };
}

interface RechnungZeile {
  id: number;
  brief: string;
  nummer: string | null;
  jahr: number | null;
  kunde_id: number;
  datum: string;
  leistung_datum: string | null;
  faellig: string;
  status: string;
  druck_status: string;
  zahlungsstatus: string;
  mahnstufe: number;
  kunde_snapshot: string | null;
  firma_snapshot: string | null;
  netto: number;
  ust: number;
  brutto: number;
  waehrung: string;
  notiz: string;
  erstellt_von: string;
  erstellt_am: string;
  finalisiert_am: string | null;
}

interface AngebotZeile {
  id: number;
  brief: string;
  nummer: string | null;
  jahr: number | null;
  kunde_id: number;
  datum: string;
  gueltig_bis: string | null;
  status: string;
  kunde_snapshot: string | null;
  firma_snapshot: string | null;
  netto: number;
  ust: number;
  brutto: number;
  waehrung: string;
  notiz: string;
  erstellt_von: string;
  erstellt_am: string;
  finalisiert_am: string | null;
}

export function registerRechnungModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit, einstellung } = ctx;

  // ---- Entwurf anlegen ----
  app.post("/api/rechnungen", async (req, reply) => {
    const parsed = EntwurfAnlegenSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        fehler: "Ungültige Angaben (positionen mit beschreibung/menge/einzelpreis/ustSatz erforderlich)",
        details: parsed.error.issues.map((i) => ({ feld: i.path.join("."), fehler: i.message })),
      });
    }
    const e = parsed.data;
    const wer = req.benutzer?.name ?? "unbekannt";

    // Kunde ermitteln: direkt oder aus den Terminen (Rechnungsmodus ab Termin)
    const terminIds = e.terminIds ?? [];
    const ermittlung = await ermittleKundeId(db, e.kundeId, terminIds);
    if (!ermittlung.ok) return reply.code(400).send({ fehler: ermittlung.fehler });
    const kundeId = ermittlung.kundeId;

    const kunde = await db.one<{ id: number }>(
      `SELECT id FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
      [kundeId],
    );
    if (!kunde) return reply.code(400).send({ fehler: `Kunde ${kundeId} existiert nicht` });

    // Positionen: eigene — und optional die gebuchten Arbeitszeiten der
    // Termine (zeitUEbernahme; KALENDER-PLAN P2.2: Ist-Zeit als Positionsvorlage).
    const positionen = [...(e.positionen ?? [])];
    if (positionen.length === 0 && !e.zeitUEbernahme) {
      return reply.code(400).send({
        fehler:
          "Ungültige Angaben (positionen mit beschreibung/menge/einzelpreis/ustSatz erforderlich — oder zeitUEbernahme: true)",
      });
    }
    let zeitMinuten = 0;
    let hatZeiten = false;
    if (e.zeitUEbernahme && terminIds.length > 0) {
      const zeit = await holeZeitPositionen(db, einstellung, terminIds);
      positionen.push(...zeit.positionen);
      zeitMinuten = zeit.dauer_minuten;
      hatZeiten = zeit.positionen.length > 0;
    }
    if (positionen.length === 0) {
      return reply
        .code(400)
        .send({ fehler: "Keine Positionen — fuer die Termine sind keine gebuchten Zeiten vorhanden" });
    }
    const normiert = await normiereUstSatz(db, positionen);
    if (!normiert.ok) return reply.code(400).send({ fehler: normiert.fehler });
    const positionenNormiert = normiert.positionen;

    const datum = e.datum ?? heuteIso();
    const faelligkeitTage = Number(await einstellung("faelligkeit_tage"));
    const faellig = e.faellig ?? plusTage(datum, Number.isFinite(faelligkeitTage) && faelligkeitTage > 0 ? faelligkeitTage : 14);
    const jahr = Number(datum.slice(0, 4));
    const summen = berechneSummen(positionenNormiert);
    const praefix = (await einstellung("praefix_rechnung")).trim() || "HN";

    const angelegt = await db.transaction(async (tx) => {
      // Einmalige, fortlaufende Rechnungsnummer — schon beim Entwurf (GoBD: nie doppelt).
      const vergabe = await naechsteNummer(tx, jahr, praefix);
      const inserted = await tx.one<{ id: number }>(
        `INSERT INTO rechnung (kunde_id, datum, leistung_datum, faellig, jahr, netto, ust, brutto,
                               waehrung, notiz, brief, betreff, nummer, erstellt_von, erstellt_am, status, druck_status, zahlungsstatus, mahnstufe)
         VALUES (${placeholders(db.dialect, 15)}, 'ENTWURF', 'OFFEN', 'OFFEN', 0)
         RETURNING id`,
        [
          kundeId, datum, e.leistungDatums ?? null, faellig, jahr,
          summen.netto, summen.ust, summen.brutto, "EUR", e.notiz ?? "", e.brief ?? "", e.betreff ?? "", vergabe.nummer,
          wer, nowIso(),
        ],
      );
      const neueId = inserted?.id ?? 0;
      let posNr = 1;
      for (const p of positionenNormiert) {
        await tx.run(
          `INSERT INTO rechnungspost (rechnung_id, pos_nr, beschreibung, menge, einzelpreis, ust_satz, art)
           VALUES (${placeholders(db.dialect, 7)})`,
          [neueId, posNr, p.beschreibung, p.menge, p.einzelpreis, p.ustSatz, p.posArt ?? "MATERIAL"],
        );
        posNr += 1;
      }
      for (const terminId of terminIds) {
        await tx.run(
          `INSERT INTO rechnung_termin (rechnung_id, termin_id) VALUES (${placeholders(db.dialect, 2)})
           ON CONFLICT DO NOTHING`,
          [neueId, terminId],
        );
      }
      // Uebernommene Zeiten fuer diese Rechnung belegen (Memo 0.16.0, Befund 5):
      // dieselben Stunden koennen nicht noch einmal in einer anderen Rechnung
      // landen; das Loschen des Entwurfs gibt sie wieder frei.
      if (hatZeiten && terminIds.length > 0) {
        const inListe = Array.from({ length: terminIds.length }, (_, i) =>
          placeholderAt(tx.dialect, i + 2),
        ).join(", ");
        await tx.run(
          `UPDATE zeit_eintrag SET abgerechnet_rechnung_id = ${placeholderAt(tx.dialect, 1)}
           WHERE termin_id IN (${inListe}) AND beendet IS NOT NULL AND abgerechnet_rechnung_id IS NULL`,
          [neueId, ...terminIds],
        );
      }
      return { id: neueId, nummer: vergabe.nummer };
    });
    const id = angelegt.id;

    await logAudit({
      benutzer: wer,
      aktion: "RECHNUNG_ANLEGEN",
      objekt: `rechnung:${id}`,
      detail: { kundeId, summen, zeitMinuten },
    });
    return reply.code(201).send({ id, nummer: angelegt.nummer, status: "ENTWURF", ...summen });
  });

  // ---- Liste ----
  app.get("/api/rechnungen", async (req, reply) => {
    const query = req.query as { status?: string; ueberfaellig?: string; kunde_id?: string; offen?: string };
    const status = typeof query.status === "string" ? query.status.trim().toUpperCase() : "";
    if (status.length > 0 && !(STATUS_WERTE as readonly string[]).includes(status)) {
      return reply.code(400).send({ fehler: `Unbekannter Status: ${status}` });
    }
    const nurUeberfaellig = query.ueberfaellig === "1";
    const kundeId =
      typeof query.kunde_id === "string" && /^\d+$/.test(query.kunde_id.trim())
        ? Number(query.kunde_id.trim())
        : null;
    // offen=1: nur waehlbare (nicht voll bezahlte, finalisierte) Rechnungen —
    // fuer die Kassenmaske (Rechnungszahlung an der Kasse, Plan 1.5).
    const nurOffen = query.offen === "1";

    const bedingungen: string[] = [];
    const params: unknown[] = [];
    if (status.length > 0) {
      params.push(status);
      bedingungen.push(`r.status = ${placeholderAt(db.dialect, params.length)}`);
    }
    if (kundeId !== null) {
      params.push(kundeId);
      bedingungen.push(`r.kunde_id = ${placeholderAt(db.dialect, params.length)}`);
    }
    if (nurOffen) {
      bedingungen.push(
        `r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','KORRIGIERT') AND r.zahlungsstatus <> 'BEZAHLT'`,
      );
    }
    if (nurUeberfaellig) {
      params.push(heuteIso());
      bedingungen.push(
        `r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','KORRIGIERT') AND r.zahlungsstatus <> 'BEZAHLT' AND r.faellig < ${placeholderAt(db.dialect, params.length)}`,
      );
    }
    const where = bedingungen.length > 0 ? `WHERE ${bedingungen.join(" AND ")}` : "";
    const zeilen = await db.all<
      RechnungZeile & { kunde_vorname: string; kunde_nachname: string }
    >(
      `SELECT r.id, r.nummer, r.jahr, r.kunde_id, r.datum, r.leistung_datum, r.faellig, r.status,
              r.druck_status, r.zahlungsstatus, r.mahnstufe, r.kunde_snapshot, r.firma_snapshot,
              r.netto, r.ust, r.brutto, r.waehrung, r.notiz, r.erstellt_von, r.erstellt_am, r.finalisiert_am,
              k.vorname AS kunde_vorname, k.nachname AS kunde_nachname
       FROM rechnung r JOIN kunde k ON k.id = r.kunde_id
       ${where}
       ORDER BY r.datum DESC, r.id DESC
       LIMIT 200`,
      params,
    );
    const heute = heuteIso();
    return zeilen.map((r) => ({
      ...r,
      kunde_vorname: r.kunde_vorname,
      kunde_nachname: r.kunde_nachname,
      ueberfaellig:
        ["FINALISIERT", "VERSENDET", "TEILBEZAHLT", "KORRIGIERT"].includes(r.status) &&
        r.zahlungsstatus !== "BEZAHLT" &&
        r.faellig < heute,
    }));
  });

  // ---- Details ----
  app.get<{ Params: { id: string } }>("/api/rechnungen/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const rechnung = await db.one<RechnungZeile>(
      `SELECT id, nummer, jahr, kunde_id, datum, leistung_datum, faellig, status, druck_status,
              zahlungsstatus, mahnstufe, kunde_snapshot, firma_snapshot, netto, ust, brutto,
              waehrung, notiz, brief, betreff, erstellt_von, erstellt_am, finalisiert_am
       FROM rechnung WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!rechnung) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });

    const kunde = await db.one<Record<string, unknown>>(
      "SELECT id, anrede, vorname, nachname, strasse, hsnummer, plz, ort, telefon, email FROM kunde WHERE id = " +
        placeholders(db.dialect, 1),
      [rechnung.kunde_id],
    );
    const positionen = await db.all(
      `SELECT pos_nr, beschreibung, menge, einzelpreis, ust_satz, art FROM rechnungspost
       WHERE rechnung_id = ${placeholders(db.dialect, 1)} ORDER BY pos_nr`,
      [id],
    );
    const terminVerbindungen = await db.all<{ termin_id: number; titel: string; beginn: string }>(
      `SELECT rt.termin_id, t.titel, t.beginn FROM rechnung_termin rt JOIN termin t ON t.id = rt.termin_id
       WHERE rt.rechnung_id = ${placeholders(db.dialect, 1)} ORDER BY t.beginn`,
      [id],
    );

    // Finalisiert: Snapshots authoritative; Entwurf: live Daten.
    let firma: Firmendaten | null;
    if (rechnung.firma_snapshot) {
      firma = JSON.parse(rechnung.firma_snapshot) as Firmendaten;
    } else {
      firma = await holeFirmendaten(db);
    }

    return {
      rechnung,
      kunde,
      firma,
      positionen,
      termine: terminVerbindungen.map((t) => ({ id: t.termin_id, titel: t.titel, beginn: t.beginn })),
    };
  });

  // ---- Entwurf ändern (nur ENTWURF) ----
  app.put<{ Params: { id: string } }>("/api/rechnungen/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const vorhanden = await db.one<{ id: number; status: string; datum: string; nummer: string | null; jahr: number | null }>(
      `SELECT id, status, datum, nummer, jahr FROM rechnung WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    if (vorhanden.status !== "ENTWURF") {
      return reply.code(409).send({
        fehler: "Finalisierte Rechnung wird nicht editiert — Korrektur per Gutschrift (folgt)",
      });
    }

    const parsed = EntwurfAendernSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      return reply.code(400).send({ fehler: "Mindestens ein zu änderndes Feld erforderlich" });
    }
    const a = parsed.data;

    // Summen neu berechnen, wenn Positionen kommen
    let summenNeu: Summen | null = null;
    if (a.positionen) summenNeu = berechneSummen(a.positionen);

    const felder: Array<[string, string, unknown]> = [];
    if (a.datum !== undefined) felder.push(["datum", "datum", a.datum]);
    if (a.leistungDatums !== undefined) felder.push(["leistung_datum", "leistung_datum", a.leistungDatums]);
    if (a.faellig !== undefined) felder.push(["faellig", "faellig", a.faellig]);
    if (a.notiz !== undefined) felder.push(["notiz", "notiz", a.notiz]);
    if (a.brief !== undefined) felder.push(["brief", "brief", a.brief]);
    if (a.betreff !== undefined) felder.push(["betreff", "betreff", a.betreff]);
    if (a.kundeId !== undefined) felder.push(["kunde_id", "kunde_id", a.kundeId]);
    if (summenNeu) {
      felder.push(["netto", "netto", summenNeu.netto]);
      felder.push(["ust", "ust", summenNeu.ust]);
      felder.push(["brutto", "brutto", summenNeu.brutto]);
    }

    await db.transaction(async (tx) => {
      // Jahreswechsel-Konsistenz (Plan Kap. 14): Aendert der Entwurf sein
      // DATUM ueber die Jahrgrenze, traegt die schon vergebene Nummer das
      // falsche Jahr. Dann wird im selben Schritt eine neue Nummer aus dem
      // Kontingent des neuen Jahres vergeben; die alte bleibt als Luecke
      // stehen (Entwurf ist kein Bind-Dokument, GoBD-Luecken sind ok).
      if (a.datum !== undefined && vorhanden.nummer) {
        const neuesJahr = Number(a.datum.slice(0, 4));
        if (jahrAusNummer(vorhanden.nummer) !== neuesJahr) {
          const praefix = (await einstellung("praefix_rechnung")).trim() || "HN";
          const vergabe = await naechsteNummer(tx, neuesJahr, praefix);
          felder.push(["jahr", "jahr", neuesJahr]);
          felder.push(["nummer", "nummer", vergabe.nummer]);
        }
      }
      for (const [spalte, _name, wert] of felder) {
        await tx.run(
          `UPDATE rechnung SET ${spalte} = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
          [wert, id],
        );
      }
      if (a.positionen) {
        await tx.run(
          `DELETE FROM rechnungspost WHERE rechnung_id = ${placeholders(db.dialect, 1)}`,
          [id],
        );
        let posNr = 1;
        for (const p of a.positionen) {
          await tx.run(
            `INSERT INTO rechnungspost (rechnung_id, pos_nr, beschreibung, menge, einzelpreis, ust_satz, art)
             VALUES (${placeholders(db.dialect, 7)})`,
            [id, posNr, p.beschreibung, p.menge, p.einzelpreis, p.ustSatz, p.posArt ?? "MATERIAL"],
          );
          posNr += 1;
        }
      }
      if (a.terminIds) {
        await tx.run(
          `DELETE FROM rechnung_termin WHERE rechnung_id = ${placeholders(db.dialect, 1)}`,
          [id],
        );
        for (const terminId of a.terminIds) {
          await tx.run(
            `INSERT INTO rechnung_termin (rechnung_id, termin_id) VALUES (${placeholders(db.dialect, 2)})
             ON CONFLICT DO NOTHING`,
            [id, terminId],
          );
        }
      }
    });

    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "RECHNUNG_AENDERN",
      objekt: `rechnung:${id}`,
      detail: { felder: felder.map(([spalte]) => spalte) },
    });
    return { id, ...(summenNeu ?? {}) };
  });

  // ---- Entwurf loeschen (nur ENTWURF) — gibt uebernommene Zeiten frei ----
  app.delete<{ Params: { id: string } }>("/api/rechnungen/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const vorhanden = await db.one<{ id: number; status: string; nummer: string | null }>(
      `SELECT id, status, nummer FROM rechnung WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    if (vorhanden.status !== "ENTWURF") {
      return reply.code(409).send({ fehler: "Nur Entwürfe können gelöscht werden" });
    }

    const wer = req.benutzer?.name ?? "unbekannt";
    await db.transaction(async (tx) => {
      await tx.run(
        `DELETE FROM rechnungspost WHERE rechnung_id = ${placeholderAt(tx.dialect, 1)}`,
        [id],
      );
      await tx.run(
        `DELETE FROM rechnung_termin WHERE rechnung_id = ${placeholderAt(tx.dialect, 1)}`,
        [id],
      );
      // Belegte Zeiten wieder freigegeben (Memo 0.16.0, Befund 5)
      await tx.run(
        `UPDATE zeit_eintrag SET abgerechnet_rechnung_id = NULL WHERE abgerechnet_rechnung_id = ${placeholderAt(tx.dialect, 1)}`,
        [id],
      );
      await tx.run(
        `DELETE FROM rechnung WHERE id = ${placeholderAt(tx.dialect, 1)}`,
        [id],
      );
    });

    await logAudit({
      benutzer: wer,
      aktion: "RECHNUNG_GELOESCHT",
      objekt: `rechnung:${id}`,
      detail: { nummer: vorhanden.nummer },
    });
    return { ok: true, id };
  });

  // ---- Finalisieren ----
  app.post<{ Params: { id: string } }>("/api/rechnungen/:id/finalisieren", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const vorhanden = await db.one<RechnungZeile>(
      `SELECT id, status, datum, kunde_id, nummer FROM rechnung WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    if (vorhanden.status !== "ENTWURF") {
      return reply.code(409).send({ fehler: `Rechnung ist bereits ${vorhanden.status}` });
    }

    const wer = req.benutzer?.name ?? "unbekannt";
    const praefix = (await einstellung("praefix_rechnung")).trim() || "HN";
    const jahr = Number(vorhanden.datum.slice(0, 4));

    const vergabe = await db.transaction(async (tx) => {
      // 1) Nummer transaktionssicher — schon beim Entwurf vergeben, hier nur halten.
      //    Jahreswechsel-Fallback (Plan Kap. 14): Traegt die vorhandene Nummer
      //    ein anderes Jahr als das DATUM (z. B. Altbestand), wird eine neue
      //    Nummer aus dem Kontingent des DATUM-Jahres vergeben.
      let nummer = vorhanden.nummer
        ? { nummer: vorhanden.nummer, laufnummer: 0 }
        : await naechsteNummer(tx, jahr, praefix);
      if (vorhanden.nummer !== null && jahrAusNummer(vorhanden.nummer) !== jahr) {
        nummer = await naechsteNummer(tx, jahr, praefix);
      }

      // 2) Snapshots einfrieren (GoBD: spätere Stammdatenänderungen ändern nichts)
      const kundeZeile = await tx.one<Record<string, unknown>>(
        `SELECT id, nummer, anrede, vorname, nachname, strasse, hsnummer, plz, ort, telefon, email
         FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
        [vorhanden.kunde_id],
      );
      const firma = await holeFirmendaten(tx);

      // 3) Rechnung finalisieren (Leistungsdatum notfalls = Rechnungsdatum, vorläufig)
      await tx.run(
        `UPDATE rechnung
         SET nummer = ${placeholderAt(db.dialect, 1)},
             jahr = ${placeholderAt(db.dialect, 2)},
             finalisiert_am = ${placeholderAt(db.dialect, 3)},
             kunde_snapshot = ${placeholderAt(db.dialect, 4)},
             firma_snapshot = ${placeholderAt(db.dialect, 5)},
             leistung_datum = COALESCE(leistung_datum, datum),
             status = 'FINALISIERT'
         WHERE id = ${placeholderAt(db.dialect, 6)}`,
        [
          nummer.nummer, jahr, nowIso(),
          JSON.stringify(kundeZeile ?? null), JSON.stringify(firma),
          id,
        ],
      );

      // 4) Event in dieselbe Transaktion (Transactional-Outbox) — Ampelsystem
      //    (Kalender-Modul) färbt die verknüpften Termine rot => gelb.
      const termine = await tx.all<{ termin_id: number }>(
        `SELECT termin_id FROM rechnung_termin WHERE rechnung_id = ${placeholders(db.dialect, 1)}`,
        [id],
      );
      await enqueueEvent(tx, EVENTS.RECHNUNG_FINALISIERT, {
        rechnungId: id,
        terminIds: termine.map((t) => t.termin_id),
      });
      return nummer;
    });

    // 5) Audit je Nummernvergabe (Plan Kap. 4.3) + Finalisierung
    await logAudit({
      benutzer: wer,
      aktion: "NUMMER_VERGEBEN",
      objekt: `rechnung:${id}`,
      detail: { nummer: vergabe.nummer, jahr },
    });
    await logAudit({
      benutzer: wer,
      aktion: "RECHNUNG_FINALISIEREN",
      objekt: `rechnung:${id}`,
      detail: { nummer: vergabe.nummer },
    });

    // 6) PDF in den Rechnungsordner legen (Produktentscheidung 28.12.2026:
    //    finalisieren => erst DB, dann PDF im Ordner; danach waehlt der Nutzer
    //    per Dialog E-Mail oder Drucker). Ein PDF-Fehler macht die
    //    Finalisierung nicht ruegaengig — die DB bleibt massgeblich (GoBD).
    const rechnungsOrdner = rechnungenWurzel(await einstellung("rechnung_ordner"));
    let pdf: { dateiname: string; pfad: string } | null = null;
    let pdfFehler: string | null = null;
    try {
      pdf = await schreibeRechnungPdfInOrdner(db, id, rechnungsOrdner);
    } catch (err) {
      pdfFehler = err instanceof Error ? err.message : "unbekannt";
    }
    await logAudit({
      benutzer: wer,
      aktion: "RECHNUNG_PDF_ERSTELLT",
      objekt: `rechnung:${id}`,
      detail: pdf ? { pfad: pdf.pfad } : { fehler: pdfFehler },
    });

    return {
      id,
      nummer: vergabe.nummer,
      status: "FINALISIERT",
      finalisiert_am: nowIso(),
      pdf,
      pdf_fehler: pdfFehler,
    };
  });

  // ---- Gebuchte Zeiten als Positionsvorlage (Vorschau fuer den Editor) ----
  app.get<{ Params: { id: string } }>("/api/termine/:id/zeit-positionen", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige Termin-ID" });
    }
    const termin = await db.one<{ id: number }>(
      `SELECT id FROM termin WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!termin) return reply.code(404).send({ fehler: "Termin nicht gefunden" });
    const ergebnis = await holeZeitPositionen(db, einstellung, [id]);
    return { termin_id: id, ...ergebnis };
  });

  // ==================== Angebote ====================
  // Gleiches Blatt wie die Rechnung (Entscheidung 23.12.2026), eigene
  // Tabellen + eigene Nummerierung (Praefix aus Einstellungen, Standard "AN").

  // ---- Angebot: Entwurf anlegen ----
  app.post("/api/angebote", async (req, reply) => {
    const parsed = AngebotAnlegenSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        fehler:
          "Ungültige Angaben (positionen mit beschreibung/menge/einzelpreis/ustSatz erforderlich — oder zeitUEbernahme: true)",
        details: parsed.error.issues.map((i) => ({ feld: i.path.join("."), fehler: i.message })),
      });
    }
    const e = parsed.data;
    const wer = req.benutzer?.name ?? "unbekannt";

    const terminIds = e.terminIds ?? [];
    const ermittlung = await ermittleKundeId(db, e.kundeId, terminIds);
    if (!ermittlung.ok) return reply.code(400).send({ fehler: ermittlung.fehler });
    const kundeId = ermittlung.kundeId;

    const kunde = await db.one<{ id: number }>(
      `SELECT id FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
      [kundeId],
    );
    if (!kunde) return reply.code(400).send({ fehler: `Kunde ${kundeId} existiert nicht` });

    const positionen = [...(e.positionen ?? [])];
    if (positionen.length === 0 && !e.zeitUEbernahme) {
      return reply.code(400).send({
        fehler:
          "Ungültige Angaben (positionen mit beschreibung/menge/einzelpreis/ustSatz erforderlich — oder zeitUEbernahme: true)",
      });
    }
    let zeitMinuten = 0;
    if (e.zeitUEbernahme && terminIds.length > 0) {
      const zeit = await holeZeitPositionen(db, einstellung, terminIds);
      positionen.push(...zeit.positionen);
      zeitMinuten = zeit.dauer_minuten;
    }
    if (positionen.length === 0) {
      return reply
        .code(400)
        .send({ fehler: "Keine Positionen — fuer die Termine sind keine gebuchten Zeiten vorhanden" });
    }

    const datum = e.datum ?? heuteIso();
    const jahr = Number(datum.slice(0, 4));
    const summen = berechneSummen(positionen);
    const praefix = (await einstellung("praefix_angebot")).trim() || "AN";

    const angelegt = await db.transaction(async (tx) => {
      const vergabe = await naechsteNummer(tx, jahr, praefix);
      const inserted = await tx.one<{ id: number }>(
        `INSERT INTO angebot (kunde_id, datum, gueltig_bis, jahr, netto, ust, brutto,
                               waehrung, notiz, brief, betreff, nummer, erstellt_von, erstellt_am, status)
         VALUES (${placeholders(db.dialect, 14)}, 'ENTWURF')
         RETURNING id`,
        [
          kundeId, datum, e.gueltigBis ?? null, jahr,
          summen.netto, summen.ust, summen.brutto, "EUR", e.notiz ?? "", e.brief ?? "", e.betreff ?? "",
          vergabe.nummer, wer, nowIso(),
        ],
      );
      const neueId = inserted?.id ?? 0;
      let posNr = 1;
      for (const p of positionen) {
        await tx.run(
          `INSERT INTO angebotspost (angebot_id, pos_nr, beschreibung, menge, einzelpreis, ust_satz)
           VALUES (${placeholders(db.dialect, 6)})`,
          [neueId, posNr, p.beschreibung, p.menge, p.einzelpreis, p.ustSatz],
        );
        posNr += 1;
      }
      for (const terminId of terminIds) {
        await tx.run(
          `INSERT INTO angebot_termin (angebot_id, termin_id) VALUES (${placeholders(db.dialect, 2)})
           ON CONFLICT DO NOTHING`,
          [neueId, terminId],
        );
      }
      return { id: neueId, nummer: vergabe.nummer };
    });
    const id = angelegt.id;

    await logAudit({
      benutzer: wer,
      aktion: "ANGEBOT_ANLEGEN",
      objekt: `angebot:${id}`,
      detail: { kundeId, summen, zeitMinuten },
    });
    return reply.code(201).send({ id, nummer: angelegt.nummer, status: "ENTWURF", ...summen });
  });

  // ---- Angebot: Liste ----
  app.get("/api/angebote", async (req, reply) => {
    const query = req.query as { status?: string };
    const status = typeof query.status === "string" ? query.status.trim().toUpperCase() : "";
    if (status.length > 0 && !(ANGEBOT_STATUS_WERTE as readonly string[]).includes(status)) {
      return reply.code(400).send({ fehler: `Unbekannter Status: ${status}` });
    }
    const params: unknown[] = [];
    if (status.length > 0) params.push(status);
    const where = status.length > 0 ? `WHERE a.status = ${placeholderAt(db.dialect, 1)}` : "";
    return db.all(
      `SELECT a.id, a.nummer, a.jahr, a.kunde_id, a.datum, a.gueltig_bis, a.status,
              a.netto, a.ust, a.brutto, a.waehrung, a.notiz,
              a.erstellt_von, a.erstellt_am, a.finalisiert_am,
              k.vorname AS kunde_vorname, k.nachname AS kunde_nachname,
              r.id AS umgewandelt_in_rechnung
       FROM angebot a JOIN kunde k ON k.id = a.kunde_id
       LEFT JOIN rechnung r ON r.angebot_id = a.id
       ${where}
       ORDER BY a.datum DESC, a.id DESC
       LIMIT 200`,
      params,
    );
  });

  // ---- Angebot: Details ----
  app.get<{ Params: { id: string } }>("/api/angebote/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const angebot = await db.one<AngebotZeile>(
      `SELECT id, nummer, jahr, kunde_id, datum, gueltig_bis, status,
              kunde_snapshot, firma_snapshot, netto, ust, brutto, waehrung, notiz, brief, betreff,
              erstellt_von, erstellt_am, finalisiert_am
       FROM angebot WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!angebot) return reply.code(404).send({ fehler: "Angebot nicht gefunden" });

    const kunde = await db.one<Record<string, unknown>>(
      "SELECT id, anrede, vorname, nachname, strasse, hsnummer, plz, ort, telefon, email FROM kunde WHERE id = " +
        placeholders(db.dialect, 1),
      [angebot.kunde_id],
    );
    const positionen = await db.all(
      `SELECT pos_nr, beschreibung, menge, einzelpreis, ust_satz FROM angebotspost
       WHERE angebot_id = ${placeholders(db.dialect, 1)} ORDER BY pos_nr`,
      [id],
    );
    const terminVerbindungen = await db.all<{ termin_id: number; titel: string; beginn: string }>(
      `SELECT at.termin_id, t.titel, t.beginn FROM angebot_termin at JOIN termin t ON t.id = at.termin_id
       WHERE at.angebot_id = ${placeholders(db.dialect, 1)} ORDER BY t.beginn`,
      [id],
    );
    const umgewandelt = await db.one<{ id: number; nummer: string }>(
      `SELECT id, nummer FROM rechnung WHERE angebot_id = ${placeholders(db.dialect, 1)} LIMIT 1`,
      [id],
    );

    // Finalisiert: Snapshots authoritative; Entwurf: live Daten.
    let firma: Firmendaten | null;
    if (angebot.firma_snapshot) {
      firma = JSON.parse(angebot.firma_snapshot) as Firmendaten;
    } else {
      firma = await holeFirmendaten(db);
    }

    return {
      angebot,
      kunde,
      firma,
      positionen,
      termine: terminVerbindungen.map((t) => ({ id: t.termin_id, titel: t.titel, beginn: t.beginn })),
      umgewandelt_in_rechnung: umgewandelt,
    };
  });

  // ---- Angebot: Entwurf ändern (nur ENTWURF) ----
  app.put<{ Params: { id: string } }>("/api/angebote/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const vorhanden = await db.one<{ id: number; status: string; datum: string; nummer: string | null; jahr: number | null }>(
      `SELECT id, status, datum, nummer, jahr FROM angebot WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Angebot nicht gefunden" });
    if (vorhanden.status !== "ENTWURF") {
      return reply.code(409).send({
        fehler: "Finalisiertes Angebot wird nicht editiert — Stattdessen entscheid oder umwandeln",
      });
    }

    const parsed = AngebotAendernSchema.safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      return reply.code(400).send({ fehler: "Mindestens ein zu änderndes Feld erforderlich" });
    }
    const a = parsed.data;

    let summenNeu: Summen | null = null;
    if (a.positionen) summenNeu = berechneSummen(a.positionen);

    const felder: Array<[string, unknown]> = [];
    if (a.datum !== undefined) felder.push(["datum", a.datum]);
    if (a.gueltigBis !== undefined) felder.push(["gueltig_bis", a.gueltigBis]);
    if (a.notiz !== undefined) felder.push(["notiz", a.notiz]);
    if (a.brief !== undefined) felder.push(["brief", a.brief]);
    if (a.betreff !== undefined) felder.push(["betreff", a.betreff]);
    if (a.kundeId !== undefined) felder.push(["kunde_id", a.kundeId]);
    if (summenNeu) {
      felder.push(["netto", summenNeu.netto]);
      felder.push(["ust", summenNeu.ust]);
      felder.push(["brutto", summenNeu.brutto]);
    }

    await db.transaction(async (tx) => {
      // Jahreswechsel-Konsistenz (Plan Kap. 14): wie bei der Rechnung —
      // DATUM-Änderung ueber die Jahrgrenze => neue Nummer aus dem
      // Kontingent des neuen Jahres (Präfix aus Einstellungen).
      if (a.datum !== undefined && vorhanden.nummer) {
        const neuesJahr = Number(a.datum.slice(0, 4));
        if (jahrAusNummer(vorhanden.nummer) !== neuesJahr) {
          const praefix = (await einstellung("praefix_angebot")).trim() || "AN";
          const vergabe = await naechsteNummer(tx, neuesJahr, praefix);
          felder.push(["jahr", neuesJahr]);
          felder.push(["nummer", vergabe.nummer]);
        }
      }
      for (const [spalte, wert] of felder) {
        await tx.run(
          `UPDATE angebot SET ${spalte} = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
          [wert, id],
        );
      }
      if (a.positionen) {
        await tx.run(
          `DELETE FROM angebotspost WHERE angebot_id = ${placeholders(db.dialect, 1)}`,
          [id],
        );
        let posNr = 1;
        for (const p of a.positionen) {
          await tx.run(
            `INSERT INTO angebotspost (angebot_id, pos_nr, beschreibung, menge, einzelpreis, ust_satz)
             VALUES (${placeholders(db.dialect, 6)})`,
            [id, posNr, p.beschreibung, p.menge, p.einzelpreis, p.ustSatz],
          );
          posNr += 1;
        }
      }
      if (a.terminIds) {
        await tx.run(
          `DELETE FROM angebot_termin WHERE angebot_id = ${placeholders(db.dialect, 1)}`,
          [id],
        );
        for (const terminId of a.terminIds) {
          await tx.run(
            `INSERT INTO angebot_termin (angebot_id, termin_id) VALUES (${placeholders(db.dialect, 2)})
             ON CONFLICT DO NOTHING`,
            [id, terminId],
          );
        }
      }
    });

    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "ANGEBOT_AENDERN",
      objekt: `angebot:${id}`,
      detail: { felder: felder.map(([spalte]) => spalte) },
    });
    return { id, ...(summenNeu ?? {}) };
  });

  // ---- Angebot: Finalisieren (Snapshots einfrieren; kein Ampel-Event) ----
  app.post<{ Params: { id: string } }>("/api/angebote/:id/finalisieren", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const vorhanden = await db.one<{ id: number; status: string; kunde_id: number; nummer: string | null; datum: string; jahr: number | null }>(
      `SELECT id, status, kunde_id, nummer, datum, jahr FROM angebot WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Angebot nicht gefunden" });
    if (vorhanden.status !== "ENTWURF") {
      return reply.code(409).send({ fehler: `Angebot ist bereits ${vorhanden.status}` });
    }

    const wer = req.benutzer?.name ?? "unbekannt";

    const nummer = await db.transaction(async (tx) => {
      // Snapshots einfrieren (wie bei der Rechnung: spätere Stammänderung wirkt nicht)
      const kundeZeile = await tx.one<Record<string, unknown>>(
        `SELECT id, nummer, anrede, vorname, nachname, strasse, hsnummer, plz, ort, telefon, email
         FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
        [vorhanden.kunde_id],
      );
      const firma = await holeFirmendaten(tx);

      // Jahreswechsel-Fallback (Plan Kap. 14): Traegt die Nummer ein anderes
      // Jahr als das DATUM (z. B. Altbestand), wird eine neue Nummer aus dem
      // Kontingent des DATUM-Jahres vergeben.
      let finaleNummer = vorhanden.nummer;
      if (vorhanden.nummer !== null) {
        const jahr = Number(vorhanden.datum.slice(0, 4));
        if (jahrAusNummer(vorhanden.nummer) !== jahr) {
          const praefix = (await einstellung("praefix_angebot")).trim() || "AN";
          const vergabe = await naechsteNummer(tx, jahr, praefix);
          finaleNummer = vergabe.nummer;
          await tx.run(
            `UPDATE angebot SET nummer = ${placeholderAt(tx.dialect, 1)}, jahr = ${placeholderAt(tx.dialect, 2)}
             WHERE id = ${placeholderAt(tx.dialect, 3)}`,
            [vergabe.nummer, jahr, id],
          );
        }
      }

      await tx.run(
        `UPDATE angebot
         SET finalisiert_am = ${placeholderAt(db.dialect, 1)},
             kunde_snapshot = ${placeholderAt(db.dialect, 2)},
             firma_snapshot = ${placeholderAt(db.dialect, 3)},
             status = 'FINALISIERT'
         WHERE id = ${placeholderAt(db.dialect, 4)}`,
        [nowIso(), JSON.stringify(kundeZeile ?? null), JSON.stringify(firma), id],
      );
      return finaleNummer;
    });

    await logAudit({
      benutzer: wer,
      aktion: "ANGEBOT_FINALISIEREN",
      objekt: `angebot:${id}`,
      detail: { nummer },
    });
    return { id, nummer, status: "FINALISIERT", finalisiert_am: nowIso() };
  });

  // ---- Angebot: Entschluss (Angenommen / Abgelehnt) ----
  app.post<{ Params: { id: string } }>("/api/angebote/:id/entscheid", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const parsed = AngebotEntscheidSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "entscheid muss ANGENOMMEN oder ABGELEHNT sein" });
    }
    const vorhanden = await db.one<{ id: number; status: string }>(
      `SELECT id, status FROM angebot WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Angebot nicht gefunden" });
    if (vorhanden.status !== "FINALISIERT") {
      return reply
        .code(409)
        .send({ fehler: `Entscheid nur für finalisierte Angebote (ist: ${vorhanden.status})` });
    }

    await db.run(
      `UPDATE angebot SET status = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
      [parsed.data.entscheid, id],
    );
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "ANGEBOT_ENTSCHEID",
      objekt: `angebot:${id}`,
      detail: { entscheid: parsed.data.entscheid },
    });
    return { id, status: parsed.data.entscheid };
  });

  // ---- Angebot: In Rechnung umwandeln ----
  // Kopiert Kunde, Termine, Positionen und Brief in einen NEUEN Rechnungsentwurf
  // (eigene Rechnungsnummer); das Angebot wird als UMGEWANDELT gekennzeichnet.
  app.post<{ Params: { id: string } }>("/api/angebote/:id/umwandeln", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";

    const angebot = await db.one<{
      id: number;
      status: string;
      kunde_id: number;
      brief: string;
      notiz: string;
    }>(
      `SELECT id, status, kunde_id, brief, notiz FROM angebot WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!angebot) return reply.code(404).send({ fehler: "Angebot nicht gefunden" });
    if (!["ENTWURF", "FINALISIERT", "ANGENOMMEN"].includes(angebot.status)) {
      return reply
        .code(409)
        .send({ fehler: `Angebot kann nicht umgewandelt werden (Status: ${angebot.status})` });
    }

    const result = await db.transaction(async (tx) => {
      const positionen = await tx.all<{ beschreibung: string; menge: number; einzelpreis: number; ust_satz: number }>(
        `SELECT beschreibung, menge, einzelpreis, ust_satz FROM angebotspost
         WHERE angebot_id = ${placeholders(db.dialect, 1)} ORDER BY pos_nr`,
        [id],
      );
      const termine = await tx.all<{ termin_id: number }>(
        `SELECT termin_id FROM angebot_termin WHERE angebot_id = ${placeholders(db.dialect, 1)}`,
        [id],
      );
      const summen = berechneSummen(
        positionen.map((p) => ({
          beschreibung: p.beschreibung,
          menge: p.menge,
          einzelpreis: p.einzelpreis,
          ustSatz: p.ust_satz,
        })),
      );

      const datum = heuteIso();
      const jahr = Number(datum.slice(0, 4));
      const faelligkeitTage = Number(await einstellung("faelligkeit_tage"));
      const faellig = plusTage(
        datum,
        Number.isFinite(faelligkeitTage) && faelligkeitTage > 0 ? faelligkeitTage : 14,
      );
      const praefix = (await einstellung("praefix_rechnung")).trim() || "HN";

      const vergabe = await naechsteNummer(tx, jahr, praefix);
      const inserted = await tx.one<{ id: number }>(
        `INSERT INTO rechnung (kunde_id, datum, leistung_datum, faellig, jahr, netto, ust, brutto,
                               waehrung, notiz, brief, nummer, erstellt_von, erstellt_am, angebot_id,
                               status, druck_status, zahlungsstatus, mahnstufe)
         VALUES (${placeholders(db.dialect, 15)}, 'ENTWURF', 'OFFEN', 'OFFEN', 0)
         RETURNING id`,
        [
          angebot.kunde_id, datum, null, faellig, jahr,
          summen.netto, summen.ust, summen.brutto, "EUR", angebot.notiz, angebot.brief,
          vergabe.nummer, wer, nowIso(), id,
        ],
      );
      const rechnungId = inserted?.id ?? 0;
      let posNr = 1;
      for (const p of positionen) {
        await tx.run(
          // Angebot hat kein Art-Feld: Conversion steht auf MATERIAL.
          `INSERT INTO rechnungspost (rechnung_id, pos_nr, beschreibung, menge, einzelpreis, ust_satz, art)
           VALUES (${placeholders(db.dialect, 7)})`,
          [rechnungId, posNr, p.beschreibung, p.menge, p.einzelpreis, p.ust_satz, "MATERIAL"],
        );
        posNr += 1;
      }
      for (const t of termine) {
        await tx.run(
          `INSERT INTO rechnung_termin (rechnung_id, termin_id) VALUES (${placeholders(db.dialect, 2)})
           ON CONFLICT DO NOTHING`,
          [rechnungId, t.termin_id],
        );
      }
      // Uebernommene Zeiten der Angebots-Termine fuer die neue Rechnung
      // belegen (Memo 0.16.0, Befund 5).
      if (termine.length > 0) {
        const terminIdListe = termine.map((t) => t.termin_id);
        const inListe = Array.from({ length: terminIdListe.length }, (_, i) =>
          placeholderAt(tx.dialect, i + 2),
        ).join(", ");
        await tx.run(
          `UPDATE zeit_eintrag SET abgerechnet_rechnung_id = ${placeholderAt(tx.dialect, 1)}
           WHERE termin_id IN (${inListe}) AND beendet IS NOT NULL AND abgerechnet_rechnung_id IS NULL`,
          [rechnungId, ...terminIdListe],
        );
      }
      await tx.run(
        `UPDATE angebot SET status = 'UMGEWANDELT' WHERE id = ${placeholders(db.dialect, 1)}`,
        [id],
      );
      // Änderungs-Schutz: unveränderlicher Snapshot der Angebot-Positionen.
      await tx.run(
        `INSERT INTO rechnung_historie (rechnung_id, angebot_id, snapshot_json, erstellt_von, erstellt_am)
         VALUES (${placeholders(db.dialect, 5)})`,
        [rechnungId, id, JSON.stringify(positionen), wer, nowIso()],
      );
      return { rechnungId, nummer: vergabe.nummer, status: "ENTWURF" };
    });

    await logAudit({
      benutzer: wer,
      aktion: "ANGEBOT_UMGEWANDELT",
      objekt: `angebot:${id}`,
      detail: { rechnungId: result.rechnungId, nummer: result.nummer },
    });
    return reply.code(201).send(result);
  });

  // ================================================================ Gutschrift
  // Korrekturen nach der Finalisierung (GoBD, Plan Kap. 4.3): die Rechnung
  // selbst bleibt unveraendert; die Gutschrift ist ein eigenes Dokument mit
  // eigener Nummer (Kernel-Nummern-Service, Praefix aus Einstellungen,
  // Standard "GS") und eigenem Bezug zur Ursprungsrechnung.
  //   art VOLL => Ursprungsrechnung wird STORNIERT
  //   art TEIL => Ursprungsrechnung wird KORRIGIERT (Rest bleibt offen)
  // Die offene-Summe-Logik zieht finalisierte Gutschriften ueberall ab
  // (Buchhaltung, Mahnwesen, Dashboard, Kunden, Export — eine Quelle).

  const GUTSCHRIFT_STATUS_WERTE = ["ENTWURF", "FINALISIERT"] as const;

  // ---- Gutschrift-Entwurf aus einer finalisierten Rechnung ----
  app.get<{ Params: { id: string } }>("/api/rechnungen/:id/historie", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return reply.code(400).send({ fehler: "Ungültige ID" });
    const hist = await db.all<{ angebot_id: number | null; snapshot_json: string; erstellt_von: string; erstellt_am: string }>(
      `SELECT angebot_id, snapshot_json, erstellt_von, erstellt_am FROM rechnung_historie WHERE rechnung_id = ${placeholders(db.dialect, 1)} ORDER BY id DESC LIMIT 1`,
      [id],
    );
    const aktuell = await db.all(
      `SELECT pos_nr, beschreibung, menge, einzelpreis, ust_satz FROM rechnungspost WHERE rechnung_id = ${placeholders(db.dialect, 1)} ORDER BY pos_nr`,
      [id],
    );
    const erste = hist[0];
    if (!erste) return { snapshot: null, aktuell };
    return { snapshot: JSON.parse(erste.snapshot_json), angebot_id: erste.angebot_id, erstellt_von: erste.erstellt_von, erstellt_am: erste.erstellt_am, aktuell };
  });

  app.post<{ Params: { id: string } }>("/api/rechnungen/:id/gutschrift", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }

    const GutschriftAnlageSchema = z.object({
      art: z.enum(["VOLL", "TEIL"]).optional(),
      datum: z.string().regex(NUR_DATUM).optional(),
      positionen: z.array(PositionSchema).optional(),
      begruendung: z.string().max(500).optional(),
      notiz: z.string().max(2000).optional(),
    });
    const parsed = GutschriftAnlageSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "Ungültige Daten", details: parsed.error.issues });
    }
    const e = parsed.data;
    const wer = req.benutzer?.name ?? "unbekannt";

    const rechnung = await db.one<{
      id: number;
      kunde_id: number;
      status: string;
      kunde_snapshot: string | null;
      firma_snapshot: string | null;
    }>(
      `SELECT id, kunde_id, status, kunde_snapshot, firma_snapshot
       FROM rechnung WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!rechnung) return reply.code(404).send({ fehler: "Rechnung nicht gefunden" });
    if (rechnung.status === "ENTWURF") {
      return reply.code(409).send({
        fehler: "Gutschrift erst nach der Finalisierung der Rechnung möglich.",
      });
    }
    if (rechnung.status === "STORNIERT") {
      return reply.code(409).send({ fehler: "Die Rechnung ist bereits vollständig storniert." });
    }

    const art = e.art ?? "TEIL";
    let positionen: ZeitPosition[];
    if (e.positionen && e.positionen.length > 0) {
      positionen = e.positionen.map((p) => ({
        beschreibung: p.beschreibung,
        menge: p.menge,
        einzelpreis: p.einzelpreis,
        ustSatz: p.ustSatz,
      }));
    } else if (art === "VOLL") {
      // Voll-Gutschrift: alle Positionen der Ursprungsrechnung übernehmen.
      const uebernehmen = await db.all<{
        beschreibung: string;
        menge: number;
        einzelpreis: number;
        ust_satz: number;
      }>(
        `SELECT beschreibung, menge, einzelpreis, ust_satz
         FROM rechnungspost WHERE rechnung_id = ${placeholders(db.dialect, 1)} ORDER BY pos_nr`,
        [id],
      );
      if (uebernehmen.length === 0) {
        return reply.code(409).send({ fehler: "Ursprungsrechnung hat keine Positionen." });
      }
      positionen = uebernehmen.map((p) => ({
        beschreibung: p.beschreibung,
        menge: p.menge,
        einzelpreis: p.einzelpreis,
        ustSatz: p.ust_satz,
      }));
    } else {
      return reply.code(400).send({
        fehler: "TEIL-Gutschrift benötigt positionen — oder art=VOLL zum Übernehmen aller Positionen.",
      });
    }

    const summen = berechneSummen(positionen);
    const datum = e.datum ?? heuteIso();
    const jahr = Number(datum.slice(0, 4));

    const inserted = await db.one<{ id: number }>(
      `INSERT INTO gutschrift (rechnung_id, kunde_id, datum, art, status, begruendung, notiz,
                               kunde_snapshot, firma_snapshot, netto, ust, brutto, waehrung, jahr,
                               erstellt_von, erstellt_am)
       VALUES (${placeholders(db.dialect, 16)})
       RETURNING id`,
      [
        id, rechnung.kunde_id, datum, art, "ENTWURF", e.begruendung ?? "", e.notiz ?? "",
        rechnung.kunde_snapshot ?? null, rechnung.firma_snapshot ?? null,
        summen.netto, summen.ust, summen.brutto, "EUR", jahr, wer, nowIso(),
      ],
    );
    const neueId = inserted?.id ?? 0;
    let posNr = 1;
    for (const p of positionen) {
      await db.run(
        `INSERT INTO gutschriftspost (gutschrift_id, pos_nr, beschreibung, menge, einzelpreis, ust_satz)
         VALUES (${placeholders(db.dialect, 6)})`,
        [neueId, posNr, p.beschreibung, p.menge, p.einzelpreis, p.ustSatz],
      );
      posNr += 1;
    }

    await logAudit({
      benutzer: wer,
      aktion: "GUTSCHRIFT_ANLEGEN",
      objekt: `gutschrift:${neueId} rechnung:${id}`,
      detail: { art, summen, begruendung: e.begruendung ?? "" },
    });
    return reply.code(201).send({ id: neueId, status: "ENTWURF", art, rechnungId: id, ...summen });
  });

  // ---- Gutschriften: Liste ----
  app.get("/api/gutschriften", async (req, reply) => {
    const query = req.query as { status?: string };
    const status = typeof query.status === "string" ? query.status.trim().toUpperCase() : "";
    if (status.length > 0 && !(GUTSCHRIFT_STATUS_WERTE as readonly string[]).includes(status)) {
      return reply.code(400).send({ fehler: `Unbekannter Status: ${status}` });
    }
    const params: unknown[] = [];
    if (status.length > 0) params.push(status);
    const where = status.length > 0 ? `WHERE g.status = ${placeholderAt(db.dialect, 1)}` : "";
    return db.all(
      `SELECT g.id, g.nummer, g.jahr, g.rechnung_id, g.kunde_id, g.datum, g.art, g.status,
              g.begruendung, g.notiz, g.netto, g.ust, g.brutto, g.waehrung,
              g.erstellt_von, g.erstellt_am, g.finalisiert_am,
              k.vorname AS kunde_vorname, k.nachname AS kunde_nachname,
              r.nummer AS ursprungsrechnung_nummer
       FROM gutschrift g
       JOIN kunde k ON k.id = g.kunde_id
       JOIN rechnung r ON r.id = g.rechnung_id
       ${where}
       ORDER BY g.datum DESC, g.id DESC
       LIMIT 200`,
      params,
    );
  });

  // ---- Gutschrift: Details ----
  app.get<{ Params: { id: string } }>("/api/gutschriften/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const gutschrift = await db.one<Record<string, unknown>>(
      `SELECT g.id, g.nummer, g.jahr, g.rechnung_id, g.kunde_id, g.datum, g.art, g.status,
              g.begruendung, g.notiz, g.kunde_snapshot, g.firma_snapshot,
              g.netto, g.ust, g.brutto, g.waehrung,
              g.erstellt_von, g.erstellt_am, g.finalisiert_am,
              k.vorname AS kunde_vorname, k.nachname AS kunde_nachname,
              r.nummer AS ursprungsrechnung_nummer, r.status AS ursprungsrechnung_status
       FROM gutschrift g
       JOIN kunde k ON k.id = g.kunde_id
       JOIN rechnung r ON r.id = g.rechnung_id
       WHERE g.id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!gutschrift) return reply.code(404).send({ fehler: "Gutschrift nicht gefunden" });

    const positionen = await db.all(
      `SELECT pos_nr, beschreibung, menge, einzelpreis, ust_satz
       FROM gutschriftspost WHERE gutschrift_id = ${placeholders(db.dialect, 1)} ORDER BY pos_nr`,
      [id],
    );
    return { gutschrift, positionen };
  });

  // ---- Gutschrift: Entwurf ändern ----
  app.put<{ Params: { id: string } }>("/api/gutschriften/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }

    const GutschriftAenderungSchema = z.object({
      art: z.enum(["VOLL", "TEIL"]).optional(),
      datum: z.string().regex(NUR_DATUM).optional(),
      positionen: z.array(PositionSchema).optional(),
      begruendung: z.string().max(500).optional(),
      notiz: z.string().max(2000).optional(),
    });
    const parsed = GutschriftAenderungSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "Ungültige Felder", details: parsed.error.issues });
    }
    const e = parsed.data;
    const wer = req.benutzer?.name ?? "unbekannt";

    const vorhanden = await db.one<{ id: number; status: string }>(
      `SELECT id, status FROM gutschrift WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Gutschrift nicht gefunden" });
    if (vorhanden.status !== "ENTWURF") {
      return reply.code(409).send({
        fehler: `Gutschrift ist bereits ${vorhanden.status} — finale Gutschriften werden nicht editiert (GoBD).`,
      });
    }

    if (e.positionen && e.positionen.length > 0) {
      const summen = berechneSummen(e.positionen);
      await db.run(
        `UPDATE gutschrift SET netto = ${placeholderAt(db.dialect, 1)}, ust = ${placeholderAt(db.dialect, 2)}, brutto = ${placeholderAt(db.dialect, 3)} WHERE id = ${placeholderAt(db.dialect, 4)}`,
        [summen.netto, summen.ust, summen.brutto, id],
      );
      await db.run(`DELETE FROM gutschriftspost WHERE gutschrift_id = ${placeholders(db.dialect, 1)}`, [id]);
      let posNr = 1;
      for (const p of e.positionen) {
        await db.run(
          `INSERT INTO gutschriftspost (gutschrift_id, pos_nr, beschreibung, menge, einzelpreis, ust_satz)
           VALUES (${placeholders(db.dialect, 6)})`,
          [id, posNr, p.beschreibung, p.menge, p.einzelpreis, p.ustSatz],
        );
        posNr += 1;
      }
    }

    const setze: string[] = [];
    const parameter: unknown[] = [];
    if (e.art !== undefined) {
      parameter.push(e.art);
      setze.push(`art = ${placeholderAt(db.dialect, parameter.length)}`);
    }
    if (e.datum !== undefined) {
      parameter.push(e.datum);
      setze.push(`datum = ${placeholderAt(db.dialect, parameter.length)}`);
      parameter.push(Number(e.datum.slice(0, 4)));
      setze.push(`jahr = ${placeholderAt(db.dialect, parameter.length)}`);
    }
    if (e.begruendung !== undefined) {
      parameter.push(e.begruendung);
      setze.push(`begruendung = ${placeholderAt(db.dialect, parameter.length)}`);
    }
    if (e.notiz !== undefined) {
      parameter.push(e.notiz);
      setze.push(`notiz = ${placeholderAt(db.dialect, parameter.length)}`);
    }
    if (setze.length > 0) {
      parameter.push(id);
      await db.run(
        `UPDATE gutschrift SET ${setze.join(", ")} WHERE id = ${placeholderAt(db.dialect, parameter.length)}`,
        parameter,
      );
    }

    await logAudit({
      benutzer: wer,
      aktion: "GUTSCHRIFT_AENDERN",
      objekt: `gutschrift:${id}`,
      detail: e,
    });
    return { ok: true, id };
  });

  // ---- Gutschrift: Entwurf löschen ----
  app.delete<{ Params: { id: string } }>("/api/gutschriften/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const vorhanden = await db.one<{ id: number; status: string }>(
      `SELECT id, status FROM gutschrift WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!vorhanden) return reply.code(404).send({ fehler: "Gutschrift nicht gefunden" });
    if (vorhanden.status !== "ENTWURF") {
      return reply.code(409).send({
        fehler: `Gutschrift ist bereits ${vorhanden.status} — finale Gutschriften werden nicht gelöscht (GoBD).`,
      });
    }
    await db.run(`DELETE FROM gutschriftspost WHERE gutschrift_id = ${placeholders(db.dialect, 1)}`, [id]);
    await db.run(`DELETE FROM gutschrift WHERE id = ${placeholders(db.dialect, 1)}`, [id]);
    await logAudit({
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "GUTSCHRIFT_GELOESCHT",
      objekt: `gutschrift:${id}`,
    });
    return { ok: true };
  });

  // ---- Gutschrift finalisieren: Nummer + Ursprungsrechnung stornieren/korrigieren ----
  app.post<{ Params: { id: string } }>("/api/gutschriften/:id/finalisieren", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "Ungültige ID" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";

    const gutschrift = await db.one<{
      id: number;
      rechnung_id: number;
      status: string;
      art: string;
      datum: string;
    }>(
      `SELECT id, rechnung_id, status, art, datum FROM gutschrift WHERE id = ${placeholders(db.dialect, 1)}`,
      [id],
    );
    if (!gutschrift) return reply.code(404).send({ fehler: "Gutschrift nicht gefunden" });
    if (gutschrift.status !== "ENTWURF") {
      return reply.code(409).send({
        fehler: `Bereits ${gutschrift.status} — finale Gutschriften werden nicht erneut finalisiert.`,
      });
    }

    const rechnung = await db.one<{ id: number; status: string }>(
      `SELECT id, status FROM rechnung WHERE id = ${placeholders(db.dialect, 1)}`,
      [gutschrift.rechnung_id],
    );
    if (!rechnung) return reply.code(404).send({ fehler: "Ursprungsrechnung nicht gefunden" });
    if (rechnung.status === "STORNIERT") {
      return reply.code(409).send({ fehler: "Ursprungsrechnung ist bereits storniert." });
    }

    const jahr = Number(gutschrift.datum.slice(0, 4));
    const praefix = (await einstellung("praefix_gutschrift")).trim() || "GS";

    const result = await db.transaction(async (tx) => {
      const vergabe = await naechsteNummer(tx, jahr, praefix);
      await tx.run(
        `UPDATE gutschrift
         SET nummer = ${placeholderAt(tx.dialect, 1)}, jahr = ${placeholderAt(tx.dialect, 2)},
             status = 'FINALISIERT', finalisiert_am = ${placeholderAt(tx.dialect, 3)}
         WHERE id = ${placeholderAt(tx.dialect, 4)}`,
        [vergabe.nummer, jahr, nowIso(), id],
      );
      const neuerStatus = gutschrift.art === "VOLL" ? "STORNIERT" : "KORRIGIERT";
      await tx.run(
        `UPDATE rechnung SET status = ${placeholderAt(tx.dialect, 1)} WHERE id = ${placeholderAt(tx.dialect, 2)}`,
        [neuerStatus, gutschrift.rechnung_id],
      );
      // Buchhaltung rechnet den Zahlungsstatus gegen die neue offene Summe neu
      // (abgekoppelt ueber die Outbox, wie uebrig alle Event-Ketten).
      await enqueueEvent(tx, EVENTS.GUTSCHRIFT_FINALISIERT, {
        gutschriftId: id,
        rechnungId: gutschrift.rechnung_id,
        art: gutschrift.art,
      });
      return { id, nummer: vergabe.nummer, status: "FINALISIERT", rechnungStatus: neuerStatus };
    });

    await logAudit({
      benutzer: wer,
      aktion: "NUMMER_VERGEBEN",
      objekt: `gutschrift:${id}`,
      detail: { nummer: result.nummer, jahr },
    });
    await logAudit({
      benutzer: wer,
      aktion: "GUTSCHRIFT_FINALISIERT",
      objekt: `gutschrift:${id} rechnung:${gutschrift.rechnung_id}`,
      detail: { art: gutschrift.art, rechnungStatus: result.rechnungStatus },
    });

    // PDF in den Rechnungsordner legen (wie bei der Rechnung: erst DB, dann
    // PDF; ein PDF-Fehler macht die Finalisierung nicht ruegaengig — GoBD).
    const rechnungsOrdner = rechnungenWurzel(await einstellung("rechnung_ordner"));
    let pdf: { dateiname: string; pfad: string } | null = null;
    let pdfFehler: string | null = null;
    try {
      pdf = await schreibeGutschriftPdfInOrdner(db, id, rechnungsOrdner);
    } catch (err) {
      pdfFehler = err instanceof Error ? err.message : "unbekannt";
    }
    await logAudit({
      benutzer: wer,
      aktion: "GUTSCHRIFT_PDF_ERSTELLT",
      objekt: `gutschrift:${id}`,
      detail: pdf ? { pfad: pdf.pfad } : { fehler: pdfFehler },
    });

    return { ...result, pdf, pdf_fehler: pdfFehler, meldung: "Gutschrift finalisiert." };
  });
}

export const rechnungModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [
    { name: migrationName, sql: migrationSql },
    { name: migration0002Name, sql: migration0002Sql },
    { name: migration0003Name, sql: migration0003Sql },
    { name: migration0004Name, sql: migration0004Sql },
    { name: migration0005Name, sql: migration0005Sql },
    { name: migration0006Name, sql: migration0006Sql },
    { name: migration0007Name, sql: migration0007Sql },
  ],
  register: registerRechnungModul,
};
