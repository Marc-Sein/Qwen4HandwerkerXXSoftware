/** Einstellungs-Formulare (Firma, Mitarbeiter, Bulk, KI, Dichte, Demo). */
import { useEffect, useState } from "react";
import { Check, ChevronDown, Eye, EyeOff, RefreshCw } from "lucide-react";
import { api } from "../../api";
import { parseDeutschZahl } from "../../format";
import { Button, Feld, cx, eingabeKlasse, Schalter, Segmented, useToast } from "../../ui";
import { type Firma } from "../Einstellungen";

export function Abschnitt({
  titel,
  untertitel,
  children,
}: {
  titel: string;
  untertitel?: string;
  children: React.ReactNode;
}) {
  const [offen, setOffen] = useState(false);
  return (
    <section className="rounded-2xl border border-line bg-surface shadow-card">
      <button
        type="button"
        onClick={() => setOffen((o) => !o)}
        aria-expanded={offen}
        className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left os-spring hover:bg-surface-soft/60 cursor-pointer"
      >
        <ChevronDown
          size={16}
          className={cx("shrink-0 text-muted transition-transform os-spring", offen && "rotate-180")}
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold tracking-tight text-ink">{titel}</span>
          {untertitel && <span className="block truncate text-xs text-muted">{untertitel}</span>}
        </span>
        <span
          className={cx(
            "rounded-full px-2 py-0.5 text-2xs font-medium",
            offen ? "bg-accent-soft text-accent-ink" : "bg-surface-soft text-muted",
          )}
        >
          {offen ? "offen" : "zugeklapt"}
        </span>
      </button>
      {offen && <div className="border-t border-line px-4 py-4">{children}</div>}
    </section>
  );
}

export function FirmaForm({
  firma,
  admin,
  laeuft,
  onSpeichern,
}: {
  firma: Firma;
  admin: boolean;
  laeuft: boolean;
  onSpeichern: (p: Record<string, unknown>, m: string) => void;
}) {
  const [felder, setFelder] = useState<Record<string, string>>({
    ...firma,
    briefkopf_text: firma.briefkopf_text ?? "",
    logo_ref: firma.logo_ref ?? "",
    kleinunternehmer: firma.kleinunternehmer ? "1" : "0",
  });
  useEffect(
    () =>
      setFelder({
        ...firma,
        briefkopf_text: firma.briefkopf_text ?? "",
        logo_ref: firma.logo_ref ?? "",
        kleinunternehmer: firma.kleinunternehmer ? "1" : "0",
      }),
    [firma],
  );
  const setzen = (k: string, v: string) => setFelder((f) => ({ ...f, [k]: v }));

  return (
    <form
      className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSpeichern({ ...felder, kleinunternehmer: felder.kleinunternehmer === "1" }, "Firmendaten gespeichert.");
      }}
    >
      <Feld label="Name"><input className={eingabeKlasse} value={felder.name ?? ""} onChange={(e) => setzen("name", e.target.value)} /></Feld>
      <Feld label="Straße"><input className={eingabeKlasse} value={felder.strasse ?? ""} onChange={(e) => setzen("strasse", e.target.value)} /></Feld>
      <Feld label="PLZ"><input className={eingabeKlasse} value={felder.plz ?? ""} onChange={(e) => setzen("plz", e.target.value)} /></Feld>
      <Feld label="Ort"><input className={eingabeKlasse} value={felder.ort ?? ""} onChange={(e) => setzen("ort", e.target.value)} /></Feld>
      <Feld label="Telefon"><input className={eingabeKlasse} value={felder.telefon ?? ""} onChange={(e) => setzen("telefon", e.target.value)} /></Feld>
      <Feld label="E-Mail"><input type="email" className={eingabeKlasse} value={felder.email ?? ""} onChange={(e) => setzen("email", e.target.value)} /></Feld>
      <Feld label="Steuer-Nr."><input className={eingabeKlasse} value={felder.steuer_nr ?? ""} onChange={(e) => setzen("steuer_nr", e.target.value)} /></Feld>
      <Feld label="USt-IdNr."><input className={eingabeKlasse} value={felder.ust_id ?? ""} onChange={(e) => setzen("ust_id", e.target.value)} /></Feld>
      <Feld label="Bank" className="col-span-2"><input className={eingabeKlasse} value={felder.bank ?? ""} onChange={(e) => setzen("bank", e.target.value)} /></Feld>
      <div className="col-span-2">
        <Feld label="Briefkopf-Text (für Rechnungen und Mahnungen)">
          <textarea
            className={cx(eingabeKlasse, "min-h-20 resize-y")}
            rows={3}
            value={felder.briefkopf_text ?? ""}
            onChange={(e) => setzen("briefkopf_text", e.target.value)}
          />
        </Feld>
      </div>
      <Feld label="Logo-Referenz (Datei im Logo-Ordner)">
        <input className={eingabeKlasse} value={felder.logo_ref ?? ""} onChange={(e) => setzen("logo_ref", e.target.value)} placeholder="z. B. logo.png" />
      </Feld>
      <div className="col-span-2">
        <Feld label="Geschäftsform (Umsatzsteuer)">
          <select
            className={eingabeKlasse}
            value={felder.kleinunternehmer === "1" ? "klein" : "ust"}
            onChange={(e) => setzen("kleinunternehmer", e.target.value === "klein" ? "1" : "0")}
          >
            <option value="ust">Umsatzsteuerpflichtig — Rechnungen mit USt (19 % / 7 % / 5 %)</option>
            <option value="klein">Kleinunternehmer (§ 19 UStG) — Rechnungen ohne USt</option>
          </select>
        </Feld>
        <p className="mt-1 text-xs text-muted">
          Umsatzsteuerpflichtig: USt-Satz 0 ist gesperrt. Kleinunternehmer: alle Positionen werden automatisch auf 0 % gesetzt.
        </p>
      </div>
      <div className="col-span-2 flex items-end justify-end gap-2">
        {admin ? (
          <Button type="submit" lade={laeuft} icon={Check}>Speichern</Button>
        ) : (
          <span className="text-xs text-muted">Nur Admin kann ändern.</span>
        )}
      </div>
    </form>
  );
}

export function MitarbeiterListe({ admin }: { admin: boolean }) {
  const [liste, setListe] = useState<Array<{ id: number; name: string; rolle: string; fachrolle: string; aktiv: number }>>([]);
  const laden = () => api<Array<{ id: number; name: string; rolle: string; fachrolle: string; aktiv: number }>>("/api/auth/benutzer").then(setListe).catch(() => {});
  useEffect(() => { laden(); }, []);
  return (
    <ul className="divide-y divide-line">
      {liste.map((b) => (
        <li key={b.id} className="flex flex-wrap items-center gap-2 py-2">
          <span className="font-medium">{b.name}</span>
          <span className="text-xs text-muted">{b.rolle} · {b.aktiv ? "aktiv" : "inaktiv"}</span>
          <select className={eingabeKlasse} disabled={!admin} value={b.fachrolle} aria-label={`Fachrolle von ${b.name}`} onChange={async (e) => { try { await api(`/api/auth/benutzer/${b.id}/fachrolle`, "PUT", { fachrolle: e.target.value }); laden(); } catch { /* toast handled globally */ } }}>
            <option value="BUERO">Büro / Verkauf</option>
            <option value="AUSSENDIENST">Außendienst / Techniker</option>
          </select>
        </li>
      ))}
    </ul>
  );
}

/** Felddefinitionen für BulkForm — String-Wert = einfaches Textfeld. */
export type FeldDef = {
  label: string;
  typ?: "text" | "passwort" | "zahl" | "email" | "textflaeche" | "auswahl" | "datum";
  /** Nur für typ "auswahl". */
  optionen?: Record<string, string>;
  /** Auswahl um "Andere…" ergänzen und manuelle Eingabe zeigen. */
  custom?: boolean;
  customLabel?: string;
  /** Nur für typ "zahl". */
  min?: number;
  max?: number;
  placeholder?: string;
};

/** Passwortfeld mit Anzeige-/Verbergen-Schalter. */
export function PasswortEingabe({ wert, onChange }: { wert: string; onChange: (v: string) => void }) {
  const [zeige, setZeige] = useState(false);
  return (
    <div className="relative">
      <input
        className={cx(eingabeKlasse, "pr-10")}
        type={zeige ? "text" : "password"}
        value={wert}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        aria-label={zeige ? "Wert verbergen" : "Wert anzeigen"}
        title={zeige ? "Wert verbergen" : "Wert anzeigen"}
        onClick={() => setZeige((z) => !z)}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
      >
        {zeige ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
  );
}

export function BulkForm({
  admin,
  laeuft,
  werte,
  current,
  onSpeichern,
  hinweis,
  extra,
}: {
  admin: boolean;
  laeuft: boolean;
  werte: Record<string, string | FeldDef>;
  current: Record<string, string>;
  onSpeichern: (w: Record<string, string>) => void;
  hinweis?: string;
  extra?: { name: string; label: string; type: "bool" };
}) {
  const [felder, setFelder] = useState<Record<string, string>>({});
  // Felder, deren Select-Wert "Andere…" ist (dann wird ein Textfeld gezeigt).
  const [manuell, setManuell] = useState<Record<string, boolean>>({});
  const [fehler, setFehler] = useState<Record<string, string>>({});

  useEffect(() => {
    const f: Record<string, string> = {};
    for (const k of Object.keys(werte)) f[k] = current[k] ?? "";
    if (extra) f[extra.name] = extra.type === "bool" ? (current[extra.name] === "0" ? "0" : "1") : current[extra.name] ?? "";
    setFelder(f);
    setManuell({});
    setFehler({});
  }, [current, werte, extra]);

  const eingabeFeld = (name: string, def: FeldDef) => {
    const typ = def.typ ?? "text";
    if (typ === "auswahl") {
      const istManuell = !!manuell[name];
      const optionen = Object.entries(def.optionen ?? {});
      const kenntWert = optionen.some(([w]) => w === (felder[name] ?? ""));
      const zeigeManuell = istManuell || !kenntWert;
      return (
        <>
          <select
            className={eingabeKlasse}
            value={zeigeManuell ? "__manuell__" : felder[name]}
            onChange={(e) => {
              const v = e.target.value;
              setFehler((f) => ({ ...f, [name]: "" }));
              if (v === "__manuell__") {
                setManuell((m) => ({ ...m, [name]: true }));
              } else {
                setManuell((m) => ({ ...m, [name]: false }));
                setFelder((f) => ({ ...f, [name]: v }));
              }
            }}
          >
            {optionen.map(([wert, titel]) => (
              <option key={wert} value={wert}>
                {titel}
              </option>
            ))}
            {def.custom && <option value="__manuell__">{def.customLabel ?? "Andere…"}</option>}
          </select>
          {zeigeManuell && (
            <input
              className={cx(eingabeKlasse, "mt-2")}
              value={felder[name] ?? ""}
              placeholder={def.placeholder}
              onChange={(e) => {
                setFehler((f) => ({ ...f, [name]: "" }));
                setFelder((f) => ({ ...f, [name]: e.target.value }));
              }}
            />
          )}
        </>
      );
    }
    if (typ === "passwort") {
      return (
        <PasswortEingabe
          wert={felder[name] ?? ""}
          onChange={(v) => {
            setFehler((f) => ({ ...f, [name]: "" }));
            setFelder((f) => ({ ...f, [name]: v }));
          }}
        />
      );
    }
    if (typ === "textflaeche") {
      return (
        <textarea
          className={cx(eingabeKlasse, "min-h-20 resize-y")}
          rows={3}
          value={felder[name] ?? ""}
          placeholder={def.placeholder}
          onChange={(e) => {
            setFehler((f) => ({ ...f, [name]: "" }));
            setFelder((f) => ({ ...f, [name]: e.target.value }));
          }}
        />
      );
    }
    const eingabeTyp = typ === "zahl" ? "number" : typ === "email" ? "email" : typ === "datum" ? "date" : "text";
    return (
      <input
        className={eingabeKlasse}
        type={eingabeTyp}
        inputMode={typ === "zahl" ? "numeric" : undefined}
        min={def.min}
        max={def.max}
        value={felder[name] ?? ""}
        placeholder={def.placeholder}
        onChange={(e) => {
          setFehler((f) => ({ ...f, [name]: "" }));
          setFelder((f) => ({ ...f, [name]: e.target.value }));
        }}
      />
    );
  };

  const pruefen = (): Record<string, string> => {
    const f: Record<string, string> = {};
    for (const [name, roh] of Object.entries(werte)) {
      const def: FeldDef = typeof roh === "string" ? { label: roh } : roh;
      const v = (felder[name] ?? "").trim();
      if (def.typ === "zahl" && v !== "") {
        const n = parseDeutschZahl(v);
        if (!Number.isFinite(n)) f[name] = "Bitte eine Zahl eintragen.";
        else if (def.min !== undefined && n < def.min) f[name] = `Mindestens ${def.min}.`;
        else if (def.max !== undefined && n > def.max) f[name] = `Maximal ${def.max}.`;
      }
      if (def.typ === "email" && v !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
        f[name] = "Ungültige E-Mail-Adresse.";
      }
    }
    return f;
  };

  return (
    <form
      className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const f = pruefen();
        setFehler(f);
        if (Object.keys(f).length > 0) return;
        onSpeichern(felder);
      }}
    >
      {Object.entries(werte).map(([name, roh]) => {
        const def: FeldDef = typeof roh === "string" ? { label: roh } : roh;
        const fehlerText = fehler[name];
        const istTextflaeche = def.typ === "textflaeche";
        return (
          <Feld
            key={name}
            label={def.label}
            className={cx(istTextflaeche && "col-span-2", fehlerText && "ring-1 ring-danger/50 rounded-xl")}
            hinweis={fehlerText ? <span className="text-danger">{fehlerText}</span> : undefined}
          >
            {eingabeFeld(name, def)}
          </Feld>
        );
      })}
      {extra && (
        <Feld label={extra.label}>
          <select className={eingabeKlasse} value={felder[extra.name] ?? "1"} onChange={(e) => setFelder((f) => ({ ...f, [extra.name]: e.target.value }))}>
            <option value="1">An</option>
            <option value="0">Aus</option>
          </select>
        </Feld>
      )}
      <div className="col-span-2 flex items-end justify-end gap-2">
        {hinweis ? <p className="flex-1 text-xs text-muted">{hinweis}</p> : <span className="flex-1" />}
        {admin ? (
          <Button type="submit" lade={laeuft} icon={Check}>Speichern</Button>
        ) : (
          <span className="text-xs text-muted">Nur Admin kann ändern.</span>
        )}
      </div>
    </form>
  );
}

export function KiForm({
  admin,
  laeuft,
  current,
  onSpeichern,
}: {
  admin: boolean;
  laeuft: boolean;
  current: Record<string, string>;
  onSpeichern: (w: Record<string, string>) => void;
}) {
  const [felder, setFelder] = useState<Record<string, string>>({});
  useEffect(
    () =>
      setFelder({
        ki_provider: current.ki_provider ?? "",
        ki_base_url: current.ki_base_url ?? "",
        ki_model: current.ki_model ?? "",
        ki_api_key: current.ki_api_key ?? "",
      }),
    [current],
  );
  return (
    <form
      className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSpeichern(felder);
      }}
    >
      <Feld label="Provider">
        <select className={eingabeKlasse} value={felder.ki_provider ?? ""} onChange={(e) => setFelder((f) => ({ ...f, ki_provider: e.target.value }))}>
          <option value="">Automatik (Standard)</option>
          <option value="ollama">Ollama (lokal)</option>
          <option value="openai">OpenAI-kompatibel</option>
        </select>
      </Feld>
      <Feld label="Modell"><input className={eingabeKlasse} value={felder.ki_model ?? ""} onChange={(e) => setFelder((f) => ({ ...f, ki_model: e.target.value }))} placeholder="Modell-ID des Anbieters" /></Feld>
      <div className="col-span-2">
        <Feld label="Base-URL"><input className={eingabeKlasse} value={felder.ki_base_url ?? ""} onChange={(e) => setFelder((f) => ({ ...f, ki_base_url: e.target.value }))} placeholder="z. B. http://host:11434/v1" /></Feld>
      </div>
      <div className="col-span-2">
        <Feld label="API-Key">
          <PasswortEingabe
            wert={felder.ki_api_key ?? ""}
            onChange={(v) => setFelder((f) => ({ ...f, ki_api_key: v }))}
          />
        </Feld>
      </div>
      <div className="col-span-2 flex items-end justify-end gap-2">
        <p className="flex-1 text-xs text-muted">Alle Werte liegen in der Datenbank (EINE Wahrheit).</p>
        {admin ? <Button type="submit" lade={laeuft} icon={Check}>Speichern</Button> : <span className="text-xs text-muted">Nur Admin kann ändern.</span>}
      </div>
    </form>
  );
}

export function DichteKontrolle() {
  const [dichte, setDichte] = useState<string>(() => document.documentElement.getAttribute("data-density") === "kompakt" ? "kompakt" : "normal");
  return (
    <div className="flex items-center gap-3">
      <span className="flex-1 text-sm">Darstellungsdichte</span>
      <Segmented
        wert={dichte}
        ariaLabel="Darstellungsdichte"
        optionen={[
          { wert: "normal", titel: "Komfortabel" },
          { wert: "kompakt", titel: "Kompakt" },
        ]}
        onWaehle={(w) => {
          setDichte(w);
          document.documentElement.setAttribute("data-density", w);
          localStorage.setItem("hp-dichte", w);
        }}
      />
    </div>
  );
}

/** Demo-/Trainee-Modus (Nutzer-Wunsch 31.12.2026): schaltet die ganze App auf
 *  eine getrennte Demo-Datenbank. Alles funktioniert, aber es wird nichts
 *  Echtes gespeichert. Enthaelt die Trainee-Anmeldedaten + Zuruecksetzen. */
export function DemoKontrolle({
  admin,
  demoModus,
  onDemoWechsel,
}: {
  admin: boolean;
  demoModus: boolean;
  onDemoWechsel?: (aktiv: boolean) => void;
}) {
  const toast = useToast();
  const [lade, setLade] = useState(false);
  const [resetLaeuft, setResetLaeuft] = useState(false);

  const wechsele = async (n: boolean) => {
    setLade(true);
    try {
      await api("/api/demo", "POST", { aktiv: n });
      onDemoWechsel?.(n);
      toast(
        n
          ? "Demo-Modus an — es wird nichts Echtes gespeichert. Anmeldung: demo / demo."
          : "Demo-Modus aus — zurück auf die echten Daten.",
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : "Demo-Modus fehlgeschlagen.", true);
    } finally {
      setLade(false);
    }
  };

  const zuruecksetzen = async () => {
    setResetLaeuft(true);
    try {
      await api("/api/demo/zuruecksetzen", "POST");
      toast("Demo zurückgesetzt — frische Trainingsdaten.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Zurücksetzen fehlgeschlagen.", true);
    } finally {
      setResetLaeuft(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Demo-Modus</p>
          <p className="mt-0.5 text-xs text-muted">
            Alles funktioniert — aber es wird nichts Echtes gespeichert (getrennte Demo-Datenbank).
            Die Anmeldung <b>demo</b>&thinsp;/&thinsp;<b>demo</b> wechselt automatisch hinein; ein normaler
            Account kehrt zur echten DB zurueck. Der Schalter ist nur fuer manuelles Umschalten.
          </p>
        </div>
        <Schalter aktiv={demoModus} onChange={wechsele} disabled={!admin || lade} label="Demo-Modus" />
      </div>
      {demoModus && (
        <div className="rounded-xl border border-accent/40 bg-accent-soft px-3 py-2.5">
          <p className="text-sm text-accent-ink">
            <b>Anmeldung:</b> Name <b>demo</b> · Passwort <b>demo</b>. Damit kann geübt und ausprobiert
            werden, ohne die echten Daten zu berühren.
          </p>
          <div className="mt-2">
            <Button klein variante="sekundaer" lade={resetLaeuft} icon={RefreshCw} onClick={zuruecksetzen}>
              Demo zurücksetzen
            </Button>
          </div>
        </div>
      )}
      {!admin && (
        <p className="text-xs text-muted">Nur Admin kann den Demo-Modus umschalten.</p>
      )}
    </div>
  );
}
