/**
 * Kernel-Tools fuer den KI-Assistenten (Plan Kap. 4.9): das LLM arbeitet
 * ausschliesslich ueber diese vier Tools — kein direkter DB-Zugriff.
 * jedes Tool-Protokoll landet zusaetzlich im Audit-Log (Akteur "KI").
 */
import type { Db } from "../db/driver.js";
import { placeholders, placeholderAt, nowIso } from "../db/driver.js";
import { logAudit } from "../audit/audit.js";
import { baueDashboardAggregat } from "../../modules/dashboard/index.js";

export interface KernelToolDefinition {
  name: string;
  beschreibung: string;
  parameterSchema: Record<string, unknown>;
}

export const KERNEL_TOOLS: KernelToolDefinition[] = [
  {
    name: "terminAnlegen",
    beschreibung: "Legt einen Termin fuer einen Kunden an (Kunde muss existieren).",
    parameterSchema: {
      type: "object",
      properties: {
        kundeId: { type: "integer", description: "ID des Kunden" },
        titel: { type: "string" },
        beginn: { type: "string", description: "ISO-Datum/Uhrzeit, z. B. 2026-12-23T14:00" },
        ende: { type: "string", description: "ISO-Datum/Uhrzeit" },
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
      const kunde = await db.one<{ id: number }>(
        `SELECT id FROM kunde WHERE id = ${placeholders(db.dialect, 1)}`,
        [kundeId],
      );
      if (!kunde) throw new Error(`Kunde ${kundeId} existiert nicht`);
      const inserted = await db.one<{ id: number }>(
        `INSERT INTO termin (kunde_id, titel, beschreibung, beginn, ende, ort_adresse, erstellt_von, erstellt_am, farbe, status)
         VALUES (${placeholders(db.dialect, 8)}, 'ROT', 'OFFEN')
         RETURNING id`,
        [
          kundeId,
          titel,
          String(parameter.beschreibung ?? ""),
          beginn,
          ende,
          String(parameter.ortAdresse ?? ""),
          "KI",
          nowIso(),
        ],
      );
      await logAudit(db, {
        benutzer: "KI",
        aktion: "KI_TOOL_TERMINANLEGEN",
        objekt: `termin:${inserted?.id ?? 0}`,
        detail: parameter,
      });
      return { id: inserted?.id ?? 0 };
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
      const betrag = Number(parameter.betrag);
      if (!Number.isInteger(zahlungId) || !Number.isInteger(rechnungId) || !Number.isFinite(betrag)) {
        throw new Error("zahlungZuordnen: zahlungId, rechnungId und betrag erforderlich");
      }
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