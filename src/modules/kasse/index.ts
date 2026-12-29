/**
 * Modul "Kasse" (KassenSichV / §146a AO) — Routen um den Kassen-Service.
 *
 * - POST   /api/kasse/vorgang                — Vorgang anlegen (OFFEN)
 * - GET    /api/kasse/vorgang[?status=]      — Liste (max 200)
 * - GET    /api/kasse/vorgang/:id            — Details + TSE-Daten
 * - POST   /api/kasse/vorgang/:id/abschliessen — TSE-Flow (A -> C)
 * - POST   /api/kasse/vorgang/:id/abbrechen    — Abbruch
 * - POST   /api/kasse/vorgang/:id/stornieren   — Storno/Teilrückstattung
 * - GET    /api/kasse/tse/status             — TSE-Status + Meldedaten
 * - GET    /api/kasse/tagesabschluss         — Tagesabschluss (Plan 1.9)
 * - GET    /api/kasse/dsfinvk[?von=&bis=]    — DSFinV-K-Export (XLSX, Plan 4.1)
 * - GET    /api/kasse/dsfinvk/bestand        — Datenbestand-Pruefung (Plan 4.2)
 * - GET    /api/kasse/elster-meldedaten      — ELSTER-Datblatt (Plan 4.3)
 * - GET/POST /api/kasse/kassensturz          — Kassensturz (Plan 3.3)
 * - GET    /api/kasse/ausfall                — Ausfallbetrieb (Plan 2.5)
 * - GET    /api/kasse/ausfall/zeiträume      — Ausfall-Zeiträume (Plan 2.5)
 *
 * Beim Start: offene TSE-Transaktionen wiederherstellen
 * (`stelleTseWiederHer`) — Handout §15: keine unklare Situation nach
 * einem Neustart.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import { logAudit } from "../../kernel/audit/audit.js";
import manifest from "./module.json" with { type: "json" };
import * as m0001 from "./migrations/0001_kasse.js";
import * as m0002 from "./migrations/0002_kasse_rechnung.js";
import * as m0003 from "./migrations/0003_kasse_kassensturz.js";
import * as m0004 from "./migrations/0004_kasse_ausfall.js";
import * as m0005 from "./migrations/0005_kasse_zweck_lesbar.js";
import {
  KasseZustandsFehler,
  TseFehler,
  abbrecheKassenVorgang,
  finalisiereKassenVorgang,
  holeAusfallReport,
  holeAusfallZeiträume,
  holeDsfinvBestand,
  holeElsterMeldedaten,
  holeKassenstand,
  holeKassenStatus,
  holeTagesabschluss,
  holeTseService,
  legeKassensturzAn,
  legeKassenVorgangAn,
  listeKassenstuerze,
  stelleTseWiederHer,
  storniereKassenVorgang,
  type Zahlungsart,
} from "./kasse-service.js";
import { baueDsfinvExport } from "./dsfinv.js";

const ZAHUNGSARTEN = ["BAR", "EC", "UEBERWEISUNG", "SONSTIG"] as const;

const VorgangSchema = z.object({
  kunde_id: z.number().int().positive().optional(),
  rechnung_id: z.number().int().positive().optional(),
  notiz: z.string().max(2000).optional(),
  positionen: z
    .array(
      z.object({
        artikel_id: z.number().int().positive().nullable().optional(),
        bezeichnung: z.string().min(1).max(200),
        menge: z.number().positive(),
        // Negativ erlaubt: Ruecknahme-Zeilen im selben Beleg (Nutzer-Wunsch
        // 29.12.2026) — das Vorzeichen trägt der Beleg, die Menge bleibt positiv.
        einzelpreis: z.number(),
        ustSatz: z.union([z.literal(0), z.literal(5), z.literal(7), z.literal(19)]),
      }),
    )
    .min(1),
  zahlungen: z
    .array(
      z.object({
        art: z.enum(ZAHUNGSARTEN),
        // Negativ erlaubt: Rueckerstattung, wenn Ruecknahmen den Kauf uebersteigen.
        betrag: z.number(),
        terminal_referenz: z.string().max(200).optional(),
      }),
    )
    .min(1),
});

const IdSchema = z.object({ id: z.string() });

export function registerKasseModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db } = ctx;

  // Neustart-Wiederherstellung: offene TSE-Transaktionen behandeln.
  void (async () => {
    try {
      const tse = await holeTseService(db);
      const ergebnis = await stelleTseWiederHer(db, tse);
      if (ergebnis.wiederhergestellt > 0) {
        app.log.info(ergebnis, "Kasse: offene TSE-Transaktionen nach Neustart behandelt");
      }
    } catch (err) {
      app.log.warn({ err }, "Kasse: TSE-Wiederherstellung fehlgeschlagen");
    }
  })();

  app.post("/api/kasse/vorgang", async (req, reply) => {
    const parsed = VorgangSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "positionen (min. 1) und zahlungen (min. 1) erforderlich" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    const benutzerId = req.benutzer?.id ?? 0;
    try {
      const resultat = await legeKassenVorgangAn(db, {
        benutzerId,
        benutzerName: wer,
        kundeId: parsed.data.kunde_id ?? null,
        rechnungId: parsed.data.rechnung_id ?? null,
        positionen: parsed.data.positionen.map((p) => ({
          artikelId: p.artikel_id ?? null,
          bezeichnung: p.bezeichnung,
          menge: p.menge,
          einzelpreis: p.einzelpreis,
          ustSatz: p.ustSatz,
        })),
        zahlungen: parsed.data.zahlungen.map((z) => ({
          art: z.art as Zahlungsart,
          betrag: z.betrag,
          terminalReferenz: z.terminal_referenz,
        })),
        notiz: parsed.data.notiz,
      });
      return reply.code(201).send(resultat);
    } catch (err) {
      if (err instanceof KasseZustandsFehler) {
        return reply.code(400).send({ fehler: err.message });
      }
      throw err;
    }
  });

  app.get("/api/kasse/vorgang", async (req, reply) => {
    const query = req.query as { status?: string };
    const status = typeof query.status === "string" ? query.status.trim().toUpperCase() : "";
    const erlaubt = ["OFFEN", "TSE_GESTARTET", "ABGESCHLOSSEN", "ABGEBROCHEN", "STORNIERT"];
    if (status.length > 0 && !erlaubt.includes(status)) {
      return reply.code(400).send({ fehler: `Unbekannter Status: ${status}` });
    }
    const params: unknown[] = [];
    let where = "";
    if (status.length > 0) {
      where = `WHERE v.status = ${placeholderAt(db.dialect, 1)}`;
      params.push(status);
    }
    const rows = await db.all<Record<string, unknown>>(
      `SELECT v.id, v.uuid, v.status, v.netto, v.ust, v.brutto, v.waehrung, v.zahlungsart,
              v.kunde_id, k.vorname AS kunde_vorname, k.nachname AS kunde_nachname,
              v.notiz, v.erstellt_von, v.erstellt_am, v.finalisiert_am
       FROM kasse_vorgang v
       LEFT JOIN kunde k ON k.id = v.kunde_id
       ${where}
       ORDER BY v.id DESC
       LIMIT 200`,
      params,
    );
    // Was wurde verkauft? Positionen je Vorgang als lesbare Zusammenfassung.
    const ids = rows.map((r) => Number(r.id));
    if (ids.length > 0) {
      const pos = await db.all<{ vorgang_id: number; bezeichnung: string; menge: number }>(
        `SELECT vorgang_id, bezeichnung, menge FROM kasse_position
         WHERE vorgang_id IN (${placeholders(db.dialect, ids.length)})`,
        ids,
      );
      const map = new Map<number, string[]>();
      for (const p of pos) {
        const arr = map.get(Number(p.vorgang_id)) ?? [];
        arr.push(`${p.bezeichnung} ×${p.menge}`);
        map.set(Number(p.vorgang_id), arr);
      }
      for (const r of rows) {
        const arr = map.get(Number(r.id)) ?? [];
        r.positionen_zusammenfassung =
          arr.slice(0, 3).join(", ") + (arr.length > 3 ? ` (+${arr.length - 3} weitere)` : "");
      }
    }
    return rows;
  });

  app.get<{ Params: { id: string } }>("/api/kasse/vorgang/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const vorgang = await db.one(
      `SELECT v.id, v.uuid, v.status, v.netto, v.ust, v.brutto, v.waehrung, v.zahlungsart,
              v.kunde_id, k.vorname AS kunde_vorname, k.nachname AS kunde_nachname,
              v.notiz, v.erstellt_von, v.erstellt_am, v.finalisiert_am
       FROM kasse_vorgang v
       LEFT JOIN kunde k ON k.id = v.kunde_id
       WHERE v.id = ${placeholderAt(db.dialect, 1)}`,
      [id],
    );
    if (!vorgang) return reply.code(404).send({ fehler: "Kassen-Vorgang nicht gefunden" });
    const positionen = await db.all(
      `SELECT id, artikel_id, bezeichnung, menge, einzelpreis, ust_satz
       FROM kasse_position WHERE vorgang_id = ${placeholderAt(db.dialect, 1)} ORDER BY id`,
      [id],
    );
    const zahlungen = await db.all(
      `SELECT id, art, betrag, terminal_referenz FROM kasse_zahlung WHERE vorgang_id = ${placeholderAt(db.dialect, 1)} ORDER BY id`,
      [id],
    );
    const tse = await db.all(
      `SELECT id, tse_anbieter, client_id, transaktionsnummer, status, prozess_typ, prozessdaten,
              start_zeit, end_zeit, signatur_zahler, signatur, tse_seriennummer
       FROM kasse_tse_transaktion WHERE vorgang_id = ${placeholderAt(db.dialect, 1)} ORDER BY id`,
      [id],
    );
    return { vorgang, positionen, zahlungen, tse };
  });

  app.post<{ Params: { id: string } }>("/api/kasse/vorgang/:id/abschliessen", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    const tse = await holeTseService(db);
    try {
      const resultat = await finalisiereKassenVorgang(db, tse, id, wer);
      return resultat;
    } catch (err) {
      if (err instanceof KasseZustandsFehler) {
        return reply.code(409).send({ fehler: err.message });
      }
      if (err instanceof TseFehler) {
        return reply
          .code(502)
          .send({ fehler: `TSE nicht abgeschlossen — Zahlung gilt als NICHT abgeschlossen: ${err.message}` });
      }
      throw err;
    }
  });

  app.post<{ Params: { id: string } }>("/api/kasse/vorgang/:id/abbrechen", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    try {
      await abbrecheKassenVorgang(db, id, wer);
      return { abgebrochen: true, id };
    } catch (err) {
      if (err instanceof KasseZustandsFehler) {
        return reply.code(409).send({ fehler: err.message });
      }
      throw err;
    }
  });

  // Storno / Teilrueckerstattung (Plan 3.1/3.2): optionaler `betrag` fuer
  // eine Teilrueckerstattung; ohne Betrag = Vollstorno.
  const StornoSchema = z.object({
    betrag: z.number().positive().optional(),
  });
  app.post<{ Params: { id: string } }>("/api/kasse/vorgang/:id/stornieren", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ fehler: "id: positive Ganzzahl erwartet" });
    }
    const parsed = StornoSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "betrag: positive Zahl erwartet" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    const benutzerId = req.benutzer?.id ?? 0;
    const tse = await holeTseService(db);
    try {
      const resultat = await storniereKassenVorgang(db, tse, id, wer, benutzerId, {
        betrag: parsed.data.betrag,
      });
      return { storniert: true, ...resultat };
    } catch (err) {
      if (err instanceof KasseZustandsFehler) {
        return reply.code(409).send({ fehler: err.message });
      }
      if (err instanceof TseFehler) {
        return reply
          .code(502)
          .send({ fehler: `TSE nicht abgeschlossen — Storno gilt als NICHT gebucht: ${err.message}` });
      }
      throw err;
    }
  });

  app.get("/api/kasse/tse/status", async () => {
    return holeKassenStatus(db);
  });

  // Basis-Tagesabschluss (Plan 1.9): Summen je Zahlungsart fuer einen
  // Zeitraum (Default: heute).
  app.get("/api/kasse/tagesabschluss", async (req, reply) => {
    const qs = req.query as { von?: string; bis?: string };
    const nurDatum = /^\d{4}-\d{2}-\d{2}$/;
    const heute = nowIso().slice(0, 10);
    const von = qs.von && nurDatum.test(qs.von) ? qs.von : heute;
    const bis = qs.bis && nurDatum.test(qs.bis) ? qs.bis : heute;
    if (von > bis) {
      return reply.code(400).send({ fehler: "von muss vor bis liegen" });
    }
    return holeTagesabschluss(db, von, bis);
  });

  // ---- Kassensturz (Plan 3.3) ----
  // GET: rechnerischer Bargeldbestand (aktuell) + bisherige Kassenstuerze.
  app.get("/api/kasse/kassensturz", async () => {
    const heute = nowIso().slice(0, 10);
    return {
      stichtag: heute,
      rechnerisch: await holeKassenstand(db, heute),
      kassenstuerze: await listeKassenstuerze(db),
    };
  });
  // POST: Kassensturz erfassen (gezähltes Bargeld gegen rechnerischen Stand).
  const KassensturzSchema = z.object({
    stichtag: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    gezaeht: z.number(),
    notiz: z.string().max(2000).optional(),
  });
  app.post("/api/kasse/kassensturz", async (req, reply) => {
    const parsed = KassensturzSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "gezaeht (Zahl) erforderlich" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    const stichtag = parsed.data.stichtag ?? nowIso().slice(0, 10);
    return legeKassensturzAn(db, stichtag, parsed.data.gezaeht, wer, parsed.data.notiz);
  });

  // ---- Ausfallbetrieb (Plan 2.5, BMF) ----
  // TSE-Status + alle Vorgaenge, deren TSE-Transaktion nicht abgeschlossen
  // ist (Ausfall-Folge) — dokumentierbar fuer das Finanzamt.
  app.get("/api/kasse/ausfall", async () => {
    return holeAusfallReport(db);
  });

  // Ausfall-Zeiträume (Plan 2.5): dokumentierte Zeiträume, in denen die TSE
  // nicht erreichbar war (Ausfallbeginn/-ende + betroffene Vorgänge).
  app.get("/api/kasse/ausfall/zeiträume", async () => {
    return holeAusfallZeiträume(db);
  });

  // ---- DSFinV-K-Export (Phase 4.1) ----
  // XLSX-Download fuer den Zeitraum [von, bis] (Default: heute).
  app.get<{ Querystring: { von?: string; bis?: string } }>("/api/kasse/dsfinvk", async (req, reply) => {
    const datumRe = /^\d{4}-\d{2}-\d{2}$/;
    const heute = nowIso().slice(0, 10);
    const von = req.query.von && datumRe.test(req.query.von) ? req.query.von : heute;
    const bis = req.query.bis && datumRe.test(req.query.bis) ? req.query.bis : heute;
    if (von > bis) {
      return reply.code(400).send({ fehler: "von darf nicht nach bis liegen" });
    }
    const buffer = await baueDsfinvExport(db, { von, bis });
    // Protokoll (Plan 4.2): jeder Export wird audit-protokolliert.
    await logAudit(db, {
      benutzer: req.benutzer?.name ?? "unbekannt",
      aktion: "DSFINVK_EXPORT",
      objekt: `dsfinvk:${von}:${bis}`,
      detail: { von, bis, bytes: buffer.length },
    });
    return reply
      .header("content-type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("content-disposition", `attachment; filename="dsfinv-kasse-${von}-${bis}.xlsx"`)
      .send(buffer);
  });

  // ---- DSFinV-K Exportdialog: Datenbestand-Pruefung (Plan 4.2) ----
  app.get<{ Querystring: { von?: string; bis?: string } }>("/api/kasse/dsfinvk/bestand", async (req, reply) => {
    const datumRe = /^\d{4}-\d{2}-\d{2}$/;
    const heute = nowIso().slice(0, 10);
    const von = req.query.von && datumRe.test(req.query.von) ? req.query.von : heute;
    const bis = req.query.bis && datumRe.test(req.query.bis) ? req.query.bis : heute;
    if (von > bis) {
      return reply.code(400).send({ fehler: "von darf nicht nach bis liegen" });
    }
    return holeDsfinvBestand(db, von, bis);
  });

  // ---- ELSTER-Meldedaten (Plan 4.3, § 146a Abs. 4 AO) ----
  // Datblatt: Systemart, Anzahl Systeme, Seriennummern, TSE-Art. Manuelle
  // Eingabe in ELSTER — keine automatische Uebermittlung.
  app.get("/api/kasse/elster-meldedaten", async () => {
    return holeElsterMeldedaten(db);
  });
}

export const kasseModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [
    { name: m0001.name, sql: m0001.sql },
    { name: m0002.name, sql: m0002.sql },
    { name: m0003.name, sql: m0003.sql },
    { name: m0004.name, sql: m0004.sql },
    { name: m0005.name, sql: m0005.sql },
  ],
  register: registerKasseModul,
};