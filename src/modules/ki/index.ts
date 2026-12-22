/**
 * Modul "KI" (Phase 8, Plan Kap. 4.9/12.6).
 *
 * POST /api/ki/anfrage — Agent-Schleife: der LLM-Provider (steckbar via
 * KI_PROVIDER/KI_BASE_URL/KI_API_KEY/KI_MODEL) arbeitet ausschliesslich ueber
 * die Kernel-Tools; jedes Tool-Protokoll geht ins Audit-Log (Akteur "KI").
 * GET  /api/ki/tools   — Tool-Definitionen + aktiver Provider.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import manifest from "./module.json" with { type: "json" };
import type { HandwerkerModul, ModulKontext } from "../../kernel/modules/modul.js";
import { KERNEL_TOOLS, fuehreToolAus } from "../../kernel/ki/tools.js";
import { providerAusUmgebung, type LlmMessage } from "../../kernel/ki/provider.js";

const SYSTEMPROMPT = `Du bist der KI-Assistent von HandwerksPro (selbst gehostete Handwerker-Software).
Antworte auf Deutsch, knapp und sachlich. Nutze fuer alle Fakten ausschliesslich die
Kernel-Tools (terminAnlegen, rechnungAbfragen, zahlungZuordnen, dashboardFragen);
rate nicht ueber Zahlen. Zahlungsvorschlaege bestaetigt spaeter der Mensch.`;

export function registerKiModul(app: FastifyInstance, ctx: ModulKontext): void {
  const { db, logAudit } = ctx;
  const provider = providerAusUmgebung();

  app.get("/api/ki/tools", async () => ({ provider: provider.name, tools: KERNEL_TOOLS }));

  app.post("/api/ki/anfrage", async (req, reply) => {
    const parsed = z.object({ frage: z.string().min(1).max(2000) }).safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ fehler: "frage: Text erforderlich (max. 2000 Zeichen)" });
    }
    const wer = req.benutzer?.name ?? "unbekannt";
    await logAudit({
      benutzer: wer,
      aktion: "KI_ANFRAGE",
      objekt: "ki",
      detail: { frage: parsed.data.frage, provider: provider.name },
    });

    const messages: LlmMessage[] = [
      { rolle: "system", inhalt: SYSTEMPROMPT },
      { rolle: "user", inhalt: parsed.data.frage },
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

    return { antwort, toolAufrufe: toolProtokoll, provider: provider.name };
  });
}

export const kiModul: HandwerkerModul = {
  manifest: manifest as unknown as HandwerkerModul["manifest"],
  migrationen: [],
  register: registerKiModul,
};