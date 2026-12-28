/** KI-Assistent — Chat mit Vorschlagsfragen, Provider-Klartext, Werkzeug-Protokoll. */
import { useEffect, useRef, useState } from "react";
import { Send, Sparkles } from "lucide-react";
import { api } from "../api";
import { datum, zeit } from "../format";
import { providerLabel } from "../labels";
import { Button, cx, eingabeKlasse, Skeleton, useToast } from "../ui";
import type { AnsichtProps } from "./types";

interface Nachricht {
  rolle: "mensch" | "ki";
  text: string;
  protokoll?: Array<{ name: string; parameter: Record<string, unknown>; ergebnis: unknown }>;
}

interface TerminVorschlag {
  id: number;
  kundeId: number;
  kundeName: string;
  titel: string;
  beginn: string;
  ende: string;
  beschreibung: string;
  ortAdresse: string;
}

/** KI-Audit-Eintrag (GET /api/ki/audit, 0.19.0). */
interface KiAuditEintrag {
  id: number;
  zeit: string;
  benutzer: string;
  aktion: string;
  objekt: string;
  detail: string | null;
  menschlicheBestaetigung?: { bestaetigt: boolean; von: string | null; am: string | null } | null;
}

/** Liest einen terminAnlegen-Vorschlag aus dem Tool-Ergebnis (null, wenn keiner). */
function liesTerminVorschlag(ergebnis: unknown): Omit<TerminVorschlag, "id"> | null {
  if (typeof ergebnis !== "object" || ergebnis === null) return null;
  const e = ergebnis as Record<string, unknown>;
  if (e.vorschlag !== true) return null;
  const kundeId = Number(e.kundeId);
  if (!Number.isInteger(kundeId) || kundeId <= 0) return null;
  return {
    kundeId,
    kundeName: String(e.kundeName ?? ""),
    titel: String(e.titel ?? ""),
    beginn: String(e.beginn ?? ""),
    ende: String(e.ende ?? ""),
    beschreibung: String(e.beschreibung ?? ""),
    ortAdresse: String(e.ortAdresse ?? ""),
  };
}

/** "2026-12-23T14:00" => "23.12.2026 14:00" (nur Datum, falls keine Zeit). */
function zeitpunkt(iso: string): string {
  const t = zeit(iso);
  return t.length > 0 ? `${datum(iso)} ${t}` : datum(iso);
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
  const [vorschlaege, setVorschlaege] = useState<TerminVorschlag[]>([]);
  const [bestaetigeId, setBestaetigeId] = useState<number | null>(null);
  /** KI-Audit-Log (was die KI getan hat + menschliche Kontrolle). */
  const [auditEintraege, setAuditEintraege] = useState<KiAuditEintrag[]>([]);
  const [auditOffen, setAuditOffen] = useState(false);
  const vorschlagId = useRef(0);
  const unten = useRef<HTMLDivElement>(null);

  const ladeAudit = () => {
    api<{ eintraege: KiAuditEintrag[] }>("/api/ki/audit?limit=100")
      .then((r) => setAuditEintraege(Array.isArray(r.eintraege) ? r.eintraege : []))
      .catch(() => {});
  };

  useEffect(() => {
    api<{ provider: string }>("/api/ki/tools")
      .then((r) => setProvider(r.provider))
      .catch(() => {});
    ladeAudit();
  }, []);

  /** Zahlungsvorschlag der KI menschlich bestaetigen. */
  const bestaetigeZuordnung = async (objekt: string) => {
    const m = /zuordnung:(\d+)/.exec(objekt);
    if (!m) return;
    try {
      await api(`/api/buchhaltung/zuordnungen/${m[1]}/bestaetigen`, "PUT", {});
      toast("Zuordnung bestätigt.");
      ladeAudit();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Bestätigung fehlgeschlagen.", true);
    }
  };

  useEffect(() => {
    unten.current?.scrollIntoView({ block: "end" });
  }, [nachrichten, lade, vorschlaege]);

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
      // terminAnlegen liefert einen Vorschlag (kein Direkt-Insert) =>
      // Bestaetigungskarte anbieten; Bestaetigen legt den Termin ueber
      // /api/termine an (normale Validierung + Audit durch den Menschen).
      const neu: TerminVorschlag[] = [];
      for (const p of r.toolAufrufe) {
        if (p.name !== "terminAnlegen") continue;
        const v = liesTerminVorschlag(p.ergebnis);
        if (v) neu.push({ id: ++vorschlagId.current, ...v });
      }
      if (neu.length > 0) setVorschlaege((alt) => [...alt, ...neu]);
      ladeAudit();
    } catch (e) {
      toast(e instanceof Error ? e.message : "KI-Anfrage fehlgeschlagen.", true);
      setNachrichten((n) => [...n, { rolle: "ki", text: `Fehler: ${e instanceof Error ? e.message : "unbekannt"}` }]);
    } finally {
      setLade(false);
    }
  };

  const bestaetige = async (v: TerminVorschlag) => {
    setBestaetigeId(v.id);
    try {
      await api("/api/termine", "POST", {
        kundeId: v.kundeId,
        titel: v.titel,
        beschreibung: v.beschreibung,
        beginn: v.beginn,
        ende: v.ende,
        ortAdresse: v.ortAdresse,
      });
      toast(`Termin "${v.titel}" angelegt.`);
      setVorschlaege((alt) => alt.filter((x) => x.id !== v.id));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Termin konnte nicht angelegt werden.", true);
    } finally {
      setBestaetigeId(null);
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
        <Button
          klein
          variante="sekundaer"
          onClick={() => {
            setAuditOffen((o) => !o);
            ladeAudit();
          }}
        >
          KI-Audit {auditOffen ? "ausblenden" : `(${String(auditEintraege.length)})`}
        </Button>
        <span className="hidden text-[11.5px] text-muted sm:block">
          Liest Daten und schlägt Aktionen vor — Ausführung erst nach Bestätigung.
        </span>
      </header>

      {auditOffen && (
        <div className="max-h-56 overflow-y-auto border-b border-line bg-surface-soft px-4 py-2">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
            Was die KI getan hat — Zahlungsvorschläge hier menschlich bestätigen
          </p>
          {auditEintraege.length === 0 ? (
            <p className="text-[12.5px] text-muted">Keine KI-Einträge.</p>
          ) : (
            <ul>
              {auditEintraege.map((e) => (
                <li key={e.id} className="flex items-center gap-3 border-b border-line py-1.5 text-[12px] last:border-b-0">
                  <span className="w-32 flex-none tabular-nums text-muted">
                    {datum(e.zeit)} {zeit(e.zeit)}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{e.aktion}</span>
                    <span className="text-muted"> · {e.benutzer} · {e.objekt}</span>
                  </span>
                  {e.aktion === "KI_TOOL_ZAHLUNGZUORDNEN" && e.menschlicheBestaetigung && !e.menschlicheBestaetigung.bestaetigt && (
                    <Button klein onClick={() => void bestaetigeZuordnung(e.objekt)}>
                      Bestätigen
                    </Button>
                  )}
                  {e.aktion === "KI_TOOL_ZAHLUNGZUORDNEN" && e.menschlicheBestaetigung?.bestaetigt === true && (
                    <span className="text-[11px] text-muted">✓ bestätigt von {e.menschlicheBestaetigung.von ?? "—"}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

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
          {vorschlaege.map((v) => (
            <div
              key={v.id}
              className="max-w-[85%] self-start rounded-2xl border border-line bg-surface-soft px-4 py-3 text-[13px]"
            >
              <p className="mb-1.5 text-[12px] font-semibold text-accent-ink">Termin-Vorschlag — bitte bestätigen</p>
              <ul className="flex flex-col gap-0.5 text-[12.5px]">
                <li><span className="text-muted">Kunde:</span> {v.kundeName}</li>
                <li><span className="text-muted">Titel:</span> {v.titel}</li>
                <li><span className="text-muted">Zeit:</span> {zeitpunkt(v.beginn)} – {zeitpunkt(v.ende)}</li>
                {v.beschreibung && <li><span className="text-muted">Beschreibung:</span> {v.beschreibung}</li>}
                {v.ortAdresse && <li><span className="text-muted">Ort:</span> {v.ortAdresse}</li>}
              </ul>
              <div className="mt-2 flex gap-2">
                <Button klein lade={bestaetigeId === v.id} onClick={() => bestaetige(v)}>
                  Termin anlegen
                </Button>
                <Button
                  klein
                  variante="sekundaer"
                  onClick={() => setVorschlaege((alt) => alt.filter((x) => x.id !== v.id))}
                >
                  Verwerfen
                </Button>
              </div>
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