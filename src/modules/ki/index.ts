/**
 * Modul "KI" (Phase 8, Plan Kap. 4.9/12.6).
 *
 * POST /api/ki/anfrage — Agent-Schleife: der LLM-Provider (steckbar via
 * KI_PROVIDER/KI_BASE_URL/KI_API_KEY/KI_MODEL) arbeitet ausschliesslich ueber
 * die Kernel-Tools; jedes Tool-Protokoll geht ins Audit-Log (Akteur "KI").
 * GET  /api/ki/tools   — Tool-Definitionen + aktiver Provider.
 * GET  /api/ki/audit   — KI-Audit-Log (0.19.0): was die KI getan hat +
 *   menschliche Bestaetigungsstatus der Zahlungsvorschlaege.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import manifest from "./module.json" with { type: "json" };
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import type { Db } from "../../kernel/db/driver.js";
import { placeholders } from "../../kernel/db/driver.js";
import { KERNEL_TOOLS, fuehreToolAus } from "../../kernel/ki/tools.js";
import {
  providerAusUmgebung,
  openaiProvider,
  type LlmMessage,
  type LlmProvider,
} from "../../kernel/ki/provider.js";

export const SYSTEMPROMPT = `Du bist der KI-Assistent von HandwerksPro (selbst gehostete Handwerker-Software).
Antworte auf Deutsch, knapp und sachlich. Nutze fuer alle Fakten ausschliesslich die
Kernel-Tools (terminAnlegen, rechnungAbfragen, zahlungZuordnen, dashboardFragen);
rate nicht ueber Zahlen. Zahlungsvorschlaege bestaetigt spaeter der Mensch.
terminAnlegen legt den Termin nicht direkt an, sondern liefert einen Vorschlag
(ergebnis.vorschlag === true): Fasse Kunde, Titel und Zeitraum kurz zusammen und
Bitte den Nutzer um Bestaetigung — das UI zeigt daraufhin eine Bestaetigungskarte.
Sage niemals, der Termin sei bereits angelegt.`;

/**
 * Provider-Auswahl: Einstellungen (ki_provider/ki_base_url/ki_model/ki_api_key
 * aus der DB) zuerst, danach Umgebung, sonst ehrlicher Stub.
 */
async function providerAusKonfiguration(db: Db, hole: (k: string) => Promise<string>): Promise<LlmProvider> {
  const providerSchluessel = (await hole("ki_provider")).trim();
  if (providerSchluessel.length === 0) return providerAusUmgebung();
  const baseUrl = (await hole("ki_base_url")).trim();
  const model = (await hole("ki_model")).trim();
  // API-Key aus den Einstellungen (Tastatur im Browser), .env nur als Fallback.
  const apiKey = (await hole("ki_api_key")).trim() || process.env.KI_API_KEY;
  if (providerSchluessel === "openai") {
    return openaiProvider({
      baseUrl: baseUrl.length > 0 ? baseUrl : "https://api.openai.com/v1",
      apiKey,
      model: model.length > 0 ? model : "gpt-4o-mini",
      label: `openai (${model.length > 0 ? model : "gpt-4o-mini"})`,
    });
  }
  if (providerSchluessel === "ollama") {
    return openaiProvider({
      baseUrl: baseUrl.length > 0 ? baseUrl : "http://localhost:11434/v1",
      apiKey,
      model: model.length > 0 ? model : "qwen3.5:4b",
      label: `ollama (${model.length > 0 ? model : "qwen3.5:4b"})`,
    });
  }
  return providerAusUmgebung();
}

export interface AgentErgebnis {
  antwort: string | null;
  toolAufrufe: Array<{ name: string; parameter: Record<string, unknown>; ergebnis: unknown }>;
}

/**
 * Agent-Schleife (max. 5 Runden): das LLM arbeitet ausschliesslich ueber die
 * Kernel-Tools; jedes Tool-Protokoll geht ins Audit-Log (Akteur "KI",
 * fuehreToolAus). Geteilt zwischen HTTP-Route und Evaluation (scripts/).
 */
export async function fuehreAgentAnfrage(
  db: Db,
  provider: LlmProvider,
  frage: string,
): Promise<AgentErgebnis> {
  const messages: LlmMessage[] = [
    { rolle: "system", inhalt: SYSTEMPROMPT },
    { rolle: "user", inhalt: frage },
  ];
  const toolProtokoll: Array<{ name: string; parameter: Record<string, unknown>; ergebnis: unknown }> = [];
  let antwort: string | null = null;

  for (let runde = 0; runde < 5; runde += 1) {
    const antwortObj = await provider.sendeAnfrage(messages, KERNEL_TOOLS);
    if (antwortObj.toolAufrufe.length === 0) {
      antwort = antwortObj.antwort;
      break;
    }
    for (const aufruf of antwortObj.toolAufrufe) {
      let ergebnis: unknown;
      try {
        ergebnis = await fuehreToolAus(aufruf.name, aufruf.parameter, db);
      } catch (err) {
        ergebnis = { fehler: err instanceof Error ? err.message : "unbekannt" };
      }
      toolProtokoll.push({ name: aufruf.name, parameter: aufruf.parameter, ergebnis });
      messages.push({ rolle: "tool", inhalt: JSON.stringify({ tool: aufruf.name, ergebnis }) });
    }
  }

  return { antwort, toolAufrufe: toolProtokoll };
}

export function registerKiModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit, einstellung } = ctx;
  const provider = providerAusKonfiguration(db, einstellung);

  app.get("/api/ki/tools", async () => ({
    provider: (await provider).name,
    tools: KERNEL_TOOLS,
  }));

  app.post("/api/ki/anfrage", async (req, reply) => {
    const parsed = z.object({ frage: z.string().min(1).max(2000) }).safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "frage: Text erforderlich (max. 2000 Zeichen)" });
    }
    const providerAktiv = await provider;
    const wer = req.benutzer?.name ?? "unbekannt";
    await logAudit({
      benutzer: wer,
      aktion: "KI_ANFRAGE",
      objekt: "ki",
      detail: { frage: parsed.data.frage, provider: providerAktiv.name },
    });

    const ergebnis = await fuehreAgentAnfrage(db, providerAktiv, parsed.data.frage);
    return { ...ergebnis, provider: providerAktiv.name };
  });

  // ---- KI-Audit-Log (0.19.0): was die KI getan hat + menschliche Kontrolle ----
  // Zahlungsvorschlaege (KI_TOOL_ZAHLUNGZUORDNEN) tragen die Zuordnungs-ID im
  // Objekt; der menschliche Bestaetigungsstatus wird dort nachgelesen.
  app.get("/api/ki/audit", async (req) => {
    const query = req.query as { limit?: string };
    const limitRaw = Number(query.limit ?? "100");
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 100;

    const eintraege = await db.all<{
      id: number;
      zeit: string;
      benutzer: string;
      aktion: string;
      objekt: string;
      detail: string | null;
    }>(
      `SELECT id, zeit, benutzer, aktion, objekt, detail FROM audit_log
       WHERE benutzer = 'KI' OR aktion = 'KI_ANFRAGE'
       ORDER BY id DESC LIMIT ${limit}`,
    );

    for (const eintrag of eintraege) {
      if (eintrag.aktion !== "KI_TOOL_ZAHLUNGZUORDNEN") continue;
      const match = /zuordnung:(\d+)/.exec(eintrag.objekt);
      if (!match) continue;
      const zuordnung = await db.one<{
        bestaetigt: number;
        bestaetigt_von: string | null;
        bestaetigt_am: string | null;
      }>(
        `SELECT bestaetigt, bestaetigt_von, bestaetigt_am FROM zahlung_zuordnung
         WHERE id = ${placeholders(db.dialect, 1)}`,
        [Number(match[1])],
      );
      (eintrag as Record<string, unknown>).menschlicheBestaetigung = zuordnung
        ? {
            bestaetigt: zuordnung.bestaetigt === 1,
            von: zuordnung.bestaetigt_von,
            am: zuordnung.bestaetigt_am,
          }
        : null;
    }

    return { eintraege, limit };
  });
}

export const kiModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [],
  register: registerKiModul,
};