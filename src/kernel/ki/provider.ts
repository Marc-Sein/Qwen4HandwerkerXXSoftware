/**
 * Kernel-Dienst "KI-Provider" (Plan Kap. 4.9 / 12.6): austauschbares
 * LLMProvider-Interface. Cloud-API (OpenAI-kompatibel) oder lokales Ollama;
 * fuer Tests und ohne Konfiguration ein deterministischer Stub-Provider.
 */
import type { KernelToolDefinition } from "./tools.js";

export interface LlmMessage {
  rolle: "system" | "user" | "tool";
  inhalt: string;
}

export interface LlmToolCall {
  id: string;
  name: string;
  parameter: Record<string, unknown>;
}

export interface LlmAntwort {
  antwort: string | null;
  toolAufrufe: LlmToolCall[];
}

export interface LlmProvider {
  name: string;
  sendeAnfrage(messages: LlmMessage[], tools: KernelToolDefinition[]): Promise<LlmAntwort>;
}

/** Deterministischer Provider fuer Tests und ohne Konfiguration. */
export function stubProvider(antworten: LlmAntwort[]): LlmProvider {
  let index = 0;
  return {
    name: "stub",
    async sendeAnfrage() {
      const antwort =
        antworten[Math.min(index, antworten.length - 1)] ?? { antwort: null, toolAufrufe: [] };
      index += 1;
      return antwort;
    },
  };
}

/**
 * OpenAI-kompatibler Provider (/chat/completions mit Tool-Calling).
 * Deckt Cloud-APIs und lokales Ollama (/v1/chat/completions) ab.
 */
export function openaiProvider(opts: { baseUrl: string; apiKey?: string; model: string; label?: string }): LlmProvider {
  return {
    name: opts.label ?? `openai-kompatibel (${opts.model} via ${opts.baseUrl})`,
    async sendeAnfrage(messages, tools) {
      const res = await fetch(`${opts.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: opts.model,
          messages: messages.map((m) => ({
            role: m.rolle === "tool" ? "user" : m.rolle,
            content: m.inhalt,
          })),
          tools: tools.map((t) => ({
            type: "function",
            function: { name: t.name, description: t.beschreibung, parameters: t.parameterSchema },
          })),
        }),
      });
      if (!res.ok) {
        throw new Error(`LLM-Provider antwortete ${res.status}: ${(await res.text()).slice(0, 300)}`);
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> } }>;
      };
      const message = json.choices?.[0]?.message ?? {};
      const toolAufrufe = (message.tool_calls ?? []).map((tc) => ({
        id: tc.id,
        name: tc.function.name,
        parameter: safeParse(tc.function.arguments),
      }));
      return { antwort: message.content ?? null, toolAufrufe };
    },
  };
}

function safeParse(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text || "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Provider aus Umgebung: KI_PROVIDER = openai | ollama | (leer) => Stub. */
export function providerAusUmgebung(): LlmProvider {
  const typ = (process.env.KI_PROVIDER ?? "").trim().toLowerCase();
  if (typ === "openai" || typ === "ollama") {
    const baseUrl =
      (process.env.KI_BASE_URL ?? "").trim() ||
      (typ === "ollama" ? "http://localhost:11434/v1" : "https://api.openai.com/v1");
    const model = (process.env.KI_MODEL ?? "").trim() || (typ === "ollama" ? "qwen3.5:4b" : "gpt-4o-mini");
    return openaiProvider({
      baseUrl,
      apiKey: (process.env.KI_API_KEY ?? "").trim() || undefined,
      model,
      label: typ === "ollama" ? `ollama (${model} via ${baseUrl})` : `openai (${model} via ${baseUrl})`,
    });
  }
  return stubProvider([
    {
      antwort:
        "KI-Provider ist nicht konfiguriert. In .env KI_PROVIDER=openai oder KI_PROVIDER=ollama setzen (plus KI_BASE_URL/KI_API_KEY/KI_MODEL).",
      toolAufrufe: [],
    },
  ]);
}