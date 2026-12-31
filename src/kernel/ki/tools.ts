/**
 * Kernel-Tools fuer den KI-Assistenten (Plan Kap. 4.9): das LLM arbeitet
 * ausschliesslich ueber diese vier Tools — kein direkter DB-Zugriff.
 * jedes Tool-Protokoll landet zusaetzlich im Audit-Log (Akteur "KI").
 */
import type { Db } from "../db/driver.js";
import { placeholders, placeholderAt, nowIso } from "../db/driver.js";
import { logAudit } from "../audit/audit.js";
import { baueDashboardAggregat } from "../../modules/dashboard/index.js";

/** ISO-Datum/-Uhrzeit wie im Kalender-Modul (gleiche Validierung). */
const ISO_DATUM = /^\d{4}-\d{2}-\d{2}([T]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

export interface KernelToolDefinition {
  name: string;
  beschreibung: string;
  parameterSchema: Record<string, unknown>;
}

export const KERNEL_TOOLS: KernelToolDefinition[] = [
  {
    name: "terminAnlegen",
    beschreibung:
      "Schlaegt einen Termin fuer einen Kunden vor (Kunde muss existieren). Der Termin wird NICHT direkt angelegt: das Ergebnis ist ein Vorschlag (vorschlag: true), den der Nutzer im UI bestaetigt.",
    parameterSchema: {
      type: "object",
      properties: {
        kundeId: { type: "integer", description: "ID des Kunden" },
        titel: { type: "string" },
        beginn: { type: "string", description: "ISO-Datum/Uhrzeit, z. B. 2026-12-23T14:00" },
        ende: { type: "string", description: "ISO-Datum/Uhrzeit; muss nach beginn liegen" },
        beschreibung: { type: "string" },
        ortAdresse: { type: "string" },
      },
      required: ["kundeId", "titel", "beginn", "ende"],
    },
  },
  {
    name: "rechnungAbfragen",
    beschreibung: "Fragt Rechnungen ab (optional nach Status, Kunde, Datum).",
    parameterSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["ENTWURF", "FINALISIERT", "VERSENDET", "TEILBEZAHLT", "BEZAHLT", "STORNIERT"] },
        kundeId: { type: "integer" },
        von: { type: "string", description: "ISO-Datum (Rechnungsdatum ab)" },
        bis: { type: "string", description: "ISO-Datum (Rechnungsdatum bis)" },
      },
    },
  },
  {
    name: "zahlungZuordnen",
    beschreibung:
      "Schlaegt eine Zahlungs-Zuordnung vor (Bestaetigung bleibt beim Menschen: bestaetigt=0).",
    parameterSchema: {
      type: "object",
      properties: {
        zahlungId: { type: "integer" },
        rechnungId: { type: "integer" },
        betrag: { type: "number" },
      },
      required: ["zahlungId", "rechnungId", "betrag"],
    },
  },
  {
    name: "dashboardFragen",
    beschreibung: "Liefert das Dashboard-Aggregat (KPIs, Ueberfaelliges, Salden) fuer Finanzfragen.",
    parameterSchema: { type: "object", properties: {} },
  },
];

/** Fuehrt ein Kernel-Tool aus; Audit-Eintrag mit Akteur "KI". */
export async function fuehreToolAus(
  name: string,
  parameter: Record<string, unknown>,
  db: Db,
): Promise<unknown> {
  switch (name) {
    case "terminAnlegen": {
      const kundeId = Number(parameter.kundeId);
      const titel = String(parameter.titel ?? "").trim();
      const beginn = String(parameter.beginn ?? "").trim();
      const ende = String(parameter.ende ?? "").trim();
      if (!Number.isInteger(kundeId) || kundeId <= 0 || !titel || !beginn || !ende) {
        throw new Error("terminAnlegen: kundeId, titel, beginn und ende erforderlich");
      }
      // Gleiches Datum-Format wie der Kalender-Endpoint (ISO_DATUM-Regex)
      // plus echte Datum-Prüfung (2026-13-99 wäre sonst gültig).
      if (!ISO_DATUM.test(beginn) || !ISO_DATUM.test(ende) || Number.isNaN(Date.parse(beginn)) || Number.isNaN(Date.parse(ende))) {
        throw new Error("terminAnlegen: beginn und ende muessen ISO-Datum sein (z. B. 2026-12-23T14:00)");
      }
      if (Date.parse(ende) <= Date.parse(beginn)) {
        throw new Error("terminAnlegen: ende muss nach beginn liegen");
      }
      const kunde = await db.one<{ id: number; vorname: string; nachname: string }>(
        `SELECT id, vorname, nachname FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
        [kundeId],
      );
      if (!kunde) throw new Error(`Kunde ${kundeId} existiert nicht`);

      // Kein Direkt-Insert mehr: der Mensch bestaetigt den Termin im UI
      // (/api/termine — normale Validierung + Audit durch den Menschen).
      await logAudit(db, {
        benutzer: "KI",
        aktion: "KI_TOOL_TERMINANLEGEN",
        objekt: `vorschlag kunde:${kundeId}`,
        detail: parameter,
      });
      return {
        vorschlag: true,
        kundeId: kunde.id,
        kundeName: `${kunde.vorname} ${kunde.nachname}`.trim(),
        titel,
        beginn,
        ende,
        beschreibung: String(parameter.beschreibung ?? ""),
        ortAdresse: String(parameter.ortAdresse ?? ""),
        hinweis: "Vorschlag — Nutzer muss den Termin im UI bestaetigen.",
      };
    }

    case "rechnungAbfragen": {
      const bedingungen: string[] = [];
      const params: unknown[] = [];
      const status = typeof parameter.status === "string" ? parameter.status.trim() : "";
      if (status.length > 0) {
        params.push(status);
        bedingungen.push(`r.status = ${placeholderAt(db.dialect, params.length)}`);
      }
      const kundeId = parameter.kundeId === undefined ? undefined : Number(parameter.kundeId);
      if (kundeId !== undefined && Number.isInteger(kundeId)) {
        params.push(kundeId);
        bedingungen.push(`r.kunde_id = ${placeholderAt(db.dialect, params.length)}`);
      }
      const von = typeof parameter.von === "string" ? parameter.von.trim() : "";
      if (von.length > 0) {
        params.push(von);
        bedingungen.push(`r.datum >= ${placeholderAt(db.dialect, params.length)}`);
      }
      const bis = typeof parameter.bis === "string" ? parameter.bis.trim() : "";
      if (bis.length > 0) {
        params.push(bis);
        bedingungen.push(`r.datum <= ${placeholderAt(db.dialect, params.length)}`);
      }
      const where = bedingungen.length > 0 ? `WHERE ${bedingungen.join(" AND ")}` : "";
      const zeilen = await db.all(
        `SELECT r.id, r.nummer, r.status, r.brutto, r.faellig, r.zahlungsstatus,
                k.vorname || ' ' || k.nachname AS kunde_name
         FROM rechnung r JOIN kunde k ON k.id = r.kunde_id
         ${where} ORDER BY r.id LIMIT 100`,
        params,
      );
      await logAudit(db, {
        benutzer: "KI",
        aktion: "KI_TOOL_RECHNUNGABFRAGEN",
        objekt: `treffer:${zeilen.length}`,
        detail: parameter,
      });
      return zeilen;
    }

    case "zahlungZuordnen": {
      const zahlungId = Number(parameter.zahlungId);
      const rechnungId = Number(parameter.rechnungId);
      const betragRoh = Number(parameter.betrag);
      if (!Number.isInteger(zahlungId) || !Number.isInteger(rechnungId) || !Number.isFinite(betragRoh) || betragRoh <= 0) {
        throw new Error("zahlungZuordnen: zahlungId, rechnungId und betrag (> 0) erforderlich");
      }
      const betrag = Math.round(betragRoh * 100) / 100;
      const bereits = await db.one<{ id: number }>(
        `SELECT id FROM zahlung_zuordnung WHERE zahlung_id = ${placeholderAt(db.dialect, 1)} AND rechnung_id = ${placeholderAt(db.dialect, 2)}`,
        [zahlungId, rechnungId],
      );
      if (bereits) throw new Error(`Zahlung ${zahlungId} ist bereits für Rechnung ${rechnungId} zugeordnet`);
      const zahlung = await db.one<{ id: number }>(
        `SELECT id FROM zahlung WHERE id = ${placeholders(db.dialect, 1)}`,
        [zahlungId],
      );
      if (!zahlung) throw new Error(`Zahlung ${zahlungId} existiert nicht`);
      const rechnung = await db.one<{ id: number; nummer: string | null }>(
        `SELECT id, nummer FROM rechnung WHERE id = ${placeholders(db.dialect, 1)}`,
        [rechnungId],
      );
      if (!rechnung) throw new Error(`Rechnung ${rechnungId} existiert nicht`);
      const inserted = await db.one<{ id: number }>(
        `INSERT INTO zahlung_zuordnung (zahlung_id, rechnung_id, betrag, art, bestaetigt, erstellt_am)
         VALUES (${placeholders(db.dialect, 6)})
         RETURNING id`,
        [zahlungId, rechnungId, betrag, "AUTO", 0, nowIso()],
      );
      await logAudit(db, {
        benutzer: "KI",
        aktion: "KI_TOOL_ZAHLUNGZUORDNEN",
        objekt: `zuordnung:${inserted?.id ?? 0} zahlung:${zahlungId} rechnung:${rechnungId}`,
        detail: parameter,
      });
      return {
        zuordnungId: inserted?.id ?? 0,
        bestaetigt: 0,
        hinweis: "Vorschlag angelegt — Mensch bestaetigt ueber /api/buchhaltung/zuordnungen/:id/bestaetigen.",
      };
    }

    case "dashboardFragen": {
      const aggregat = await baueDashboardAggregat(db);
      await logAudit(db, {
        benutzer: "KI",
        aktion: "KI_TOOL_DASHBOARDFRAGEN",
        objekt: "dashboard",
      });
      return aggregat;
    }

    default:
      throw new Error(`Unbekanntes Kernel-Tool: ${name}`);
  }
}