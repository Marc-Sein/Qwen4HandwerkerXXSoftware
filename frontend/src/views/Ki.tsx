/** KI-Assistent — Chat mit Vorschlagsfragen, Provider-Klartext, Werkzeug-Protokoll. */
import { useEffect, useRef, useState } from "react";
import { Send, Sparkles } from "lucide-react";
import { api } from "../api";
import { providerLabel } from "../labels";
import { Button, cx, eingabeKlasse, Skeleton, useToast } from "../ui";
import type { AnsichtProps } from "./types";

interface Nachricht {
  rolle: "mensch" | "ki";
  text: string;
  protokoll?: Array<{ name: string; parameter: Record<string, unknown>; ergebnis: unknown }>;
}

const VORSCHLAEGE = [
  "Wer hat heute einen Termin?",
  "Welche Rechnungen sind überfällig?",
  "Wie viel ist offen?",
];

export default function Ki(_props: AnsichtProps) {
  const toast = useToast();
  const [nachrichten, setNachrichten] = useState<Nachricht[]>([]);
  const [frage, setFrage] = useState("");
  const [provider, setProvider] = useState<string>("");
  const [lade, setLade] = useState(false);
  const unten = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<{ provider: string }>("/api/ki/tools")
      .then((r) => setProvider(r.provider))
      .catch(() => {});
  }, []);

  useEffect(() => {
    unten.current?.scrollIntoView({ block: "end" });
  }, [nachrichten, lade]);

  const senden = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || lade) return;
    setFrage("");
    setNachrichten((n) => [...n, { rolle: "mensch", text: trimmed }]);
    setLade(true);
    try {
      const r = await api<{ antwort: string | null; toolAufrufe: Array<{ name: string; parameter: Record<string, unknown>; ergebnis: unknown }> }>(
        "/api/ki/anfrage",
        "POST",
        { frage: trimmed },
      );
      setNachrichten((n) => [
        ...n,
        { rolle: "ki", text: r.antwort ?? "(Keine Antwort erhalten.)", protokoll: r.toolAufrufe },
      ]);
    } catch (e) {
      toast(e instanceof Error ? e.message : "KI-Anfrage fehlgeschlagen.", true);
      setNachrichten((n) => [...n, { rolle: "ki", text: `Fehler: ${e instanceof Error ? e.message : "unbekannt"}` }]);
    } finally {
      setLade(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-140px)] min-h-104 flex-col rounded-2xl border border-line bg-surface shadow-card">
      <header className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Sparkles size={16} className="text-accent" />
        <h2 className="text-[15px] font-semibold tracking-tight">KI-Assistent</h2>
        <span
          className={cx(
            "rounded-full px-2.5 py-0.5 text-[11.5px] font-medium",
            provider && provider !== "stub" ? "bg-success-soft text-success" : "bg-amber-soft text-amber",
          )}
        >
          {providerLabel(provider)}
        </span>
        <span className="flex-1" />
        <span className="hidden text-[11.5px] text-muted sm:block">
          Liest Daten und schlägt Aktionen vor — Ausführung erst nach Bestätigung.
        </span>
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        {nachrichten.length === 0 && !lade && (
          <div className="mx-auto max-w-lg pt-10 text-center">
            <p className="text-[15px] font-semibold">Fragen Sie alles zu Terminen, Rechnungen, Kunden.</p>
            <p className="mt-1 text-[12.5px] text-muted">
              Der Assistent kann Daten abfragen und bei Buchhaltung helfen.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {VORSCHLAEGE.map((v) => (
                <button
                  key={v}
                  onClick={() => senden(v)}
                  className="rounded-full border border-line bg-surface-soft px-3 py-1.5 text-[12.5px] font-medium hover:bg-bg-soft"
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-col gap-3">
          {nachrichten.map((n, i) => (
            <div key={i} className={cx("max-w-[85%] rounded-2xl px-4 py-2.5 text-[13.5px]", n.rolle === "mensch" ? "self-end bg-accent text-white" : "self-start border border-line bg-surface-soft")}>
              <p className="whitespace-pre-wrap">{n.text}</p>
              {n.protokoll && n.protokoll.length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-[11.5px] font-medium text-accent">
                    {n.protokoll.length} Werkzeug-Aufrufe ansehen
                  </summary>
                  <ul className="mt-1.5 flex flex-col gap-1 text-[11.5px] text-muted">
                    {n.protokoll.map((p, j) => (
                      <li key={j} className="rounded-lg bg-surface px-2 py-1">
                        <span className="font-semibold text-ink">{p.name}</span>{" "}
                        {JSON.stringify(p.parameter)}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          ))}
          {lade && <Skeleton anzahl={1} hoehe="h-12" />}
          <div ref={unten} />
        </div>
      </div>

      <form
        className="flex items-center gap-2 border-t border-line p-3"
        onSubmit={(e) => {
          e.preventDefault();
          senden(frage);
        }}
      >
        <input
          className={cx(eingabeKlasse, "h-10")}
          placeholder="Frage an den Assistent …"
          value={frage}
          onChange={(e) => setFrage(e.target.value)}
        />
        <Button type="submit" icon={Send} lade={lade} disabled={!frage.trim()}>
          Senden
        </Button>
      </form>
    </div>
  );
}