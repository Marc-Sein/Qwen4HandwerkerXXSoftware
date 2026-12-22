/**
 * Modul "Rechnung" (Phase 3, Plan Kap. 4.2/4.3): Rechnungsmodus.
 *
 * - POST /api/rechnungen               — Entwurf anlegen (Kunde aus Termin oder direkt)
 * - GET  /api/rechnungen[?status=…&ueberfaellig=1]
 * - GET  /api/rechnungen/:id           — Details (Positionen, Termine, Snapshots)
 * - PUT  /api/rechnungen/:id           — Entwurf ändern (finalisierte Rechnung: 409)
 * - POST /api/rechnungen/:id/finalisieren
 *        => Nummer aus dem Kernel-Nummern-Service (Transaktion + Zeilen-Sperre),
 *           Snapshots (Kunde/Firma) eingefroren, Event RechnungFinalisiert ans
 *           Ampelsystem (Termin rot => gelb), Audit je Nummernvergabe.
 *
 * GoBD-Regeln: Entwurf hat keine echte Nummer ("ENTWURF"); finalisiert wird nie
 * editiert/gelöscht — Korrekturen laufen später über Gutschriften.
 */
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import { naechsteNummer } from "../../kernel/numbering/service.js";
import { holeFirmendaten, type Firmendaten } from "../../kernel/settings/service.js";
import { enqueueEvent, EVENTS } from "../../kernel/events/bus.js";
import manifest from "./module.json" with { type: "json" };
import { name as migrationName, sql as migrationSql } from "./migrations/0001_rechnung.js";
import { name as migration0002Name, sql as migration0002Sql } from "./migrations/0002_rechnung_brief.js";

const ISO_DATUM = /^\d{4}-\d{2}-\d{2}([T]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const NUR_DATUM = /^\d{4}-\d{2}-\d{2}$/;

const STATUS_WERTE = ["ENTWURF", "FINALISIERT", "VERSENDET", "TEILBEZAHLT", "BEZAHLT", "STORNIERT", "KORRIGIERT"] as const;

const PositionSchema = z.object({
  beschreibung: z.string().min(1).max(500),
  menge: z.coerce.number().positive(),
  einzelpreis: z.coerce.number().min(0),
  ustSatz: z.coerce.number().min(0).max(100),
});

const EntwurfAnlegenSchema = z.object({
  kundeId: z.coerce.number().int().positive().optional(),
  terminIds: z.array(z.coerce.number().int().positive()).optional(),
  datum: z.string().regex(NUR_DATUM).optional(),
  leistungDatums: z.string().regex(NUR_DATUM).optional(),
  faellig: z.string().regex(NUR_DATUM).optional(),
  notiz: z.string().max(2000).optional(),
  brief: z.string().max(20000).optional(),
  positionen: z.array(PositionSchema).min(1).max(100),
});

const EntwurfAendernSchema = z.object({
  kundeId: z.coerce.number().int().positive().optional(),
  terminIds: z.array(z.coerce.number().int().positive()).optional(),
  datum: z.string().regex(NUR_DATUM).optional(),
  leistungDatums: z.string().regex(NUR_DATUM).optional(),
  faellig: z.string().regex(NUR_DATUM).optional(),
  notiz: z.string().max(2000).optional(),
  brief: z.string().max(20000).optional(),
  positionen: z.array(PositionSchema).min(1).max(100).optional(),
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
    const zeilenNetto = p.menge * p.einzelpreis;
    netto += zeilenNetto;
    ust += zeilenNetto * (p.ustSatz / 100);
  }
  return { netto: rund2(netto), ust: rund2(ust), brutto: rund2(netto + ust) };
}

function heuteIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function plusTage(iso: string, tage: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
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

    // Kunde ermitteln: direkt oder aus dem ersten Termin (Rechnungsmodus ab Termin)
    let kundeId = e.kundeId;
    const terminIds = e.terminIds ?? [];
    if (terminIds.length > 0) {
      const termine = await db.all<{ id: number; kunde_id: number }>(
        `SELECT id, kunde_id FROM termin WHERE id IN (${Array.from({ length: terminIds.length }, (_, i) => placeholderAt(db.dialect, i + 1)).join(", ")})`,
        terminIds,
      );
      if (termine.length !== terminIds.length) {
        const gefundene = new Set(termine.map((t) => t.id));
        const fehlend = terminIds.filter((id) => !gefundene.has(id));
        return reply.code(400).send({ fehler: `Termune existieren nicht: ${fehlend.join(", ")}` });
      }
      const kundeIds = new Set(termine.map((t) => t.kunde_id));
      if (kundeIds.size > 1) {
        return reply.code(400).send({ fehler: "Alle Termine müssen zum selben Kunden gehören" });
      }
      const terminKunde = termine[0]?.kunde_id;
      if (terminKunde === undefined) {
        return reply.code(400).send({ fehler: "Kein Kunde ermittelbar" });
      }
      if (kundeId !== undefined && kundeId !== terminKunde) {
        return reply.code(400).send({ fehler: "kundeId passt nicht zu den Terminen" });
      }
      kundeId = terminKunde;
    }
    if (kundeId === undefined) {
      return reply.code(400).send({ fehler: "kundeId oder terminIds erforderlich" });
    }

    const kunde = await db.one<{ id: number }>(
      `SELECT id FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
      [kundeId],
    );
    if (!kunde) return reply.code(400).send({ fehler: `Kunde ${kundeId} existiert nicht` });

    const datum = e.datum ?? heuteIso();
    const faelligkeitTage = Number(await einstellung("faelligkeit_tage"));
    const faellig = e.faellig ?? plusTage(datum, Number.isFinite(faelligkeitTage) && faelligkeitTage > 0 ? faelligkeitTage : 14);
    const jahr = Number(datum.slice(0, 4));
    const summen = berechneSummen(e.positionen);
    const praefix = (await einstellung("praefix_rechnung")).trim() || "HN";

    const angelegt = await db.transaction(async (tx) => {
      // Einmalige, fortlaufende Rechnungsnummer — schon beim Entwurf (GoBD: nie doppelt).
      const vergabe = await naechsteNummer(tx, jahr, praefix);
      const inserted = await tx.one<{ id: number }>(
        `INSERT INTO rechnung (kunde_id, datum, leistung_datum, faellig, jahr, netto, ust, brutto,
                               waehrung, notiz, brief, nummer, erstellt_von, erstellt_am, status, druck_status, zahlungsstatus, mahnstufe)
         VALUES (${placeholders(db.dialect, 14)}, 'ENTWURF', 'OFFEN', 'OFFEN', 0)
         RETURNING id`,
        [
          kundeId, datum, e.leistungDatums ?? null, faellig, jahr,
          summen.netto, summen.ust, summen.brutto, "EUR", e.notiz ?? "", e.brief ?? "", vergabe.nummer,
          wer, nowIso(),
        ],
      );
      const neueId = inserted?.id ?? 0;
      let posNr = 1;
      for (const p of e.positionen) {
        await tx.run(
          `INSERT INTO rechnungspost (rechnung_id, pos_nr, beschreibung, menge, einzelpreis, ust_satz)
           VALUES (${placeholders(db.dialect, 6)})`,
          [neueId, posNr, p.beschreibung, p.menge, p.einzelpreis, p.ustSatz],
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
      return { id: neueId, nummer: vergabe.nummer };
    });
    const id = angelegt.id;

    await logAudit({
      benutzer: wer,
      aktion: "RECHNUNG_ANLEGEN",
      objekt: `rechnung:${id}`,
      detail: { kundeId, summen },
    });
    return reply.code(201).send({ id, nummer: angelegt.nummer, status: "ENTWURF", ...summen });
  });

  // ---- Liste ----
  app.get("/api/rechnungen", async (req, reply) => {
    const query = req.query as { status?: string; ueberfaellig?: string };
    const status = typeof query.status === "string" ? query.status.trim().toUpperCase() : "";
    if (status.length > 0 && !(STATUS_WERTE as readonly string[]).includes(status)) {
      return reply.code(400).send({ fehler: `Unbekannter Status: ${status}` });
    }
    const nurUeberfaellig = query.ueberfaellig === "1";

    const bedingungen: string[] = [];
    const params: unknown[] = [];
    if (status.length > 0) {
      params.push(status);
      bedingungen.push(`r.status = ${placeholderAt(db.dialect, params.length)}`);
    }
    if (nurUeberfaellig) {
      params.push(heuteIso());
      bedingungen.push(
        `r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT') AND r.zahlungsstatus <> 'BEZAHLT' AND r.faellig < ${placeholderAt(db.dialect, params.length)}`,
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
        ["FINALISIERT", "VERSENDET", "TEILBEZAHLT"].includes(r.status) &&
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
              waehrung, notiz, brief, erstellt_von, erstellt_am, finalisiert_am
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
      `SELECT pos_nr, beschreibung, menge, einzelpreis, ust_satz FROM rechnungspost
       WHERE rechnung_id = ${placeholders(db.dialect, 1)} ORDER BY pos_nr`,
      [id],
    );
    const terminVerbindungen = await db.all<{ termin_id: number; titel: string; beginn: string }>(
      `SELECT rt.termin_id, t.titel, t.beginn FROM rechnung_termin rt JOIN termin t ON t.id = rt.termin_id
       WHERE rt.rechnung_id = ${placeholders(db.dialect, 1)} ORDER BY t.beginn`,
      [id],
    );

    // Finalisiert: Snapshots authoritative; Entwurf: live Daten.
    let firma: Firmendaten | null = null;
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
    const vorhanden = await db.one<{ id: number; status: string }>(
      `SELECT id, status FROM rechnung WHERE id = ${placeholders(db.dialect, 1)}`,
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
    if (a.kundeId !== undefined) felder.push(["kunde_id", "kunde_id", a.kundeId]);
    if (summenNeu) {
      felder.push(["netto", "netto", summenNeu.netto]);
      felder.push(["ust", "ust", summenNeu.ust]);
      felder.push(["brutto", "brutto", summenNeu.brutto]);
    }

    await db.transaction(async (tx) => {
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
            `INSERT INTO rechnungspost (rechnung_id, pos_nr, beschreibung, menge, einzelpreis, ust_satz)
             VALUES (${placeholders(db.dialect, 6)})`,
            [id, posNr, p.beschreibung, p.menge, p.einzelpreis, p.ustSatz],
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
      const nummer = vorhanden.nummer
        ? { nummer: vorhanden.nummer, laufnummer: 0 }
        : await naechsteNummer(tx, jahr, praefix);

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

    return { id, nummer: vergabe.nummer, status: "FINALISIERT", finalisiert_am: nowIso() };
  });
}

export const rechnungModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [
    { name: migrationName, sql: migrationSql },
    { name: migration0002Name, sql: migration0002Sql },
  ],
  register: registerRechnungModul,
};
