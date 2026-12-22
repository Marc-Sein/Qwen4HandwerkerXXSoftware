/** Einstellungen — Firmendaten, Druck/NAS, E-Mail, KI, Erinnerung + Hinweise + Design. */
import { useEffect, useState } from "react";
import { Check, RefreshCw, Sun, Moon } from "lucide-react";
import { api } from "../api";
import { Button, Feld, Skeleton, StatusPill, cx, eingabeKlasse, Segmented, useToast } from "../ui";
import type { AnsichtProps } from "./types";

interface Firma {
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  telefon: string;
  email: string;
  steuer_nr: string;
  ust_id: string;
  bank: string;
}

interface Hinweis {
  code: string;
  text: string;
  dringlichkeit: string;
}

export default function Einstellungen({ admin }: AnsichtProps) {
  const toast = useToast();
  const [firma, setFirma] = useState<Firma | null>(null);
  const [einstellungen, setEinstellungen] = useState<Record<string, string>>({});
  const [hinweise, setHinweise] = useState<Hinweis[] | null>(null);
  const [laden, setLaden] = useState(true);
  const [speichernLaeuft, setSpeichernLaeuft] = useState(false);
  const [pruefeLaeuft, setPruefeLaeuft] = useState(false);

  const neuLaden = () => {
    setLaden(true);
    Promise.all([
      api<Firma>("/api/einstellungen/firma"),
      api<Record<string, string>>("/api/einstellungen"),
      api<Hinweis[] | { hinweise: Hinweis[] }>("/api/hinweise"),
    ])
      .then(([f, e, h]) => {
        setFirma(f);
        setEinstellungen(e);
        setHinweise(Array.isArray(h) ? h : h.hinweise ?? []);
      })
      .catch((err) => toast(err instanceof Error ? err.message : "Einstellungen konnten nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, []);

  const speichern = async (payload: Record<string, unknown>, meldung: string) => {
    setSpeichernLaeuft(true);
    try {
      await api("/api/einstellungen/firma", "PUT", payload);
      toast(meldung);
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Speichern fehlgeschlagen.", true);
    } finally {
      setSpeichernLaeuft(false);
    }
  };

  const bulkSpeichern = async (werte: Record<string, string>) => {
    setSpeichernLaeuft(true);
    try {
      await api("/api/einstellungen/bulk", "PUT", { werte });
      toast("Gespeichert.");
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Speichern fehlgeschlagen.", true);
    } finally {
      setSpeichernLaeuft(false);
    }
  };

  if (laden || !firma) {
    return <Skeleton anzahl={3} hoehe="h-32" />;
  }

  const hListe = hinweise ?? [];

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {/* Firmendaten */}
      <Abschnitt titel="Firmendaten">
        <FirmaForm firma={firma} admin={admin} laeuft={speichernLaeuft} onSpeichern={speichern} />
      </Abschnitt>

      {/* Darstellung */}
      <Abschnitt titel="Darstellung">
        <p className="text-[12.5px] text-muted">Gilt für dieses Gerät.</p>
        <div className="mt-3 flex flex-col gap-3">
          <ThemeKontrolle />
          <DichteKontrolle />
        </div>
      </Abschnitt>

      {/* Druck & NAS */}
      <Abschnitt titel="Drucker & NAS">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            druck_ordner: "Ausgabeordner (PDF)",
            druck_ziel: "Druckziel-Name",
            nas_host: "NAS-Host",
            backup_dir: "Backup-Ordner",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="CalDAV (Kalender-NAS-Sync): URL/Benutzer/Passwort über CALDAV_* in .env."
        />
      </Abschnitt>

      {/* E-Mail */}
      <Abschnitt titel="E-Mail">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            email_imap_host: "IMAP-Host",
            email_smtp_host: "SMTP-Host",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Benutzer/Passwort: MAIL_IMAP_USER, MAIL_IMAP_PASS, MAIL_SMTP_USER, MAIL_SMTP_PASS in .env."
        />
      </Abschnitt>

      {/* KI */}
      <Abschnitt titel="KI-Assistent">
        <KiForm
          admin={admin}
          laeuft={speichernLaeuft}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
        />
      </Abschnitt>

      {/* Erinnerung + Hinweise */}
      <Abschnitt titel="Erinnerungs-Loop">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            erinnerung_rechnung_luecke_tage: "Rechnungslücke-Warnung ab (Tagen)",
            erinnerung_zuordnung_tage: "Zuordnung-Warnung ab (Tagen)",
            erinnerung_backup_tage: "Backup-Alt-Warnung ab (Tagen)",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          extra={{
            name: "erinnerung_mahn_auto",
            label: "Auto-Mahnung bei Überfälligkeit",
            type: "bool" as const,
          }}
        />
        <div className="mt-4 flex items-center gap-2">
          <h3 className="flex-1 text-[13px] font-semibold">Aktuelle Hinweise</h3>
          {admin && (
            <Button
              klein
              variante="sekundaer"
              icon={RefreshCw}
              lade={pruefeLaeuft}
              onClick={async () => {
                setPruefeLaeuft(true);
                try {
                  await api("/api/hinweise/pruefen", "POST");
                  toast("Hinweise geprüft.");
                  neuLaden();
                } catch (e) {
                  toast(e instanceof Error ? e.message : "Prüfen fehlgeschlagen.", true);
                } finally {
                  setPruefeLaeuft(false);
                }
              }}
            >
              Jetzt prüfen
            </Button>
          )}
        </div>
        <div className="mt-2 flex flex-col gap-2">
          {hListe.length === 0 ? (
            <p className="rounded-xl bg-success-soft px-3 py-2 text-[12.5px] text-success">Keine Hinweise — alles im grünen Bereich.</p>
          ) : (
            hListe.map((h) => (
              <div
                key={h.code}
                className={cx(
                  "rounded-xl border px-3 py-2 text-[12.5px]",
                  h.dringlichkeit === "HOCH"
                    ? "border-danger/40 bg-danger-soft text-danger"
                    : h.dringlichkeit === "MITTEL"
                      ? "border-amber/40 bg-amber-soft text-amber"
                      : "border-line bg-surface-soft text-ink-soft",
                )}
              >
                <span className="font-semibold">{h.code}</span> — {h.text}
              </div>
            ))
          )}
        </div>
      </Abschnitt>
    </div>
  );
}

function Abschnitt({ titel, children }: { titel: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4 shadow-card">
      <h2 className="mb-3 text-[15px] font-semibold tracking-tight">{titel}</h2>
      {children}
    </section>
  );
}

function FirmaForm({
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
  const [felder, setFelder] = useState<Record<string, string>>({ ...firma });
  useEffect(() => setFelder({ ...firma }), [firma]);
  const setzen = (k: string, v: string) => setFelder((f) => ({ ...f, [k]: v }));

  return (
    <form
      className="grid grid-cols-2 gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSpeichern(felder, "Firmendaten gespeichert.");
      }}
    >
      <Feld label="Name"><input className={eingabeKlasse} value={felder.name ?? ""} onChange={(e) => setzen("name", e.target.value)} /></Feld>
      <Feld label="Straße"><input className={eingabeKlasse} value={felder.strasse ?? ""} onChange={(e) => setzen("strasse", e.target.value)} /></Feld>
      <Feld label="PLZ"><input className={eingabeKlasse} value={felder.plz ?? ""} onChange={(e) => setzen("plz", e.target.value)} /></Feld>
      <Feld label="Ort"><input className={eingabeKlasse} value={felder.ort ?? ""} onChange={(e) => setzen("ort", e.target.value)} /></Feld>
      <Feld label="Telefon"><input className={eingabeKlasse} value={felder.telefon ?? ""} onChange={(e) => setzen("telefon", e.target.value)} /></Feld>
      <Feld label="E-Mail"><input className={eingabeKlasse} value={felder.email ?? ""} onChange={(e) => setzen("email", e.target.value)} /></Feld>
      <Feld label="Steuer-Nr."><input className={eingabeKlasse} value={felder.steuer_nr ?? ""} onChange={(e) => setzen("steuer_nr", e.target.value)} /></Feld>
      <Feld label="USt-IdNr."><input className={eingabeKlasse} value={felder.ust_id ?? ""} onChange={(e) => setzen("ust_id", e.target.value)} /></Feld>
      <div className="col-span-2 flex items-end justify-end gap-2">
        {admin ? (
          <Button type="submit" lade={laeuft} icon={Check}>Speichern</Button>
        ) : (
          <span className="text-[12px] text-muted">Nur Admin kann ändern.</span>
        )}
      </div>
    </form>
  );
}

function BulkForm({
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
  werte: Record<string, string>;
  current: Record<string, string>;
  onSpeichern: (w: Record<string, string>) => void;
  hinweis?: string;
  extra?: { name: string; label: string; type: "bool" };
}) {
  const [felder, setFelder] = useState<Record<string, string>>({});
  useEffect(() => {
    const f: Record<string, string> = {};
    for (const k of Object.keys(werte)) f[k] = current[k] ?? "";
    if (extra) f[extra.name] = extra.type === "bool" ? (current[extra.name] === "0" ? "0" : "1") : current[extra.name] ?? "";
    setFelder(f);
  }, [current, werte, extra]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <form
      className="grid grid-cols-2 gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSpeichern(felder);
      }}
    >
      {Object.entries(werte).map(([name, label]) => (
        <Feld key={name} label={label}>
          <input className={eingabeKlasse} value={felder[name] ?? ""} onChange={(e) => setFelder((f) => ({ ...f, [name]: e.target.value }))} />
        </Feld>
      ))}
      {extra && (
        <Feld label={extra.label}>
          <select className={eingabeKlasse} value={felder[extra.name] ?? "1"} onChange={(e) => setFelder((f) => ({ ...f, [extra.name]: e.target.value }))}>
            <option value="1">An</option>
            <option value="0">Aus</option>
          </select>
        </Feld>
      )}
      <div className="col-span-2 flex items-end justify-end gap-2">
        {hinweis ? <p className="flex-1 text-[11.5px] text-muted">{hinweis}</p> : <span className="flex-1" />}
        {admin ? (
          <Button type="submit" lade={laeuft} icon={Check}>Speichern</Button>
        ) : (
          <span className="text-[12px] text-muted">Nur Admin kann ändern.</span>
        )}
      </div>
    </form>
  );
}

function KiForm({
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
  useEffect(() => setFelder({ ki_provider: current.ki_provider ?? "", ki_base_url: current.ki_base_url ?? "", ki_model: current.ki_model ?? "" }), [current]);
  return (
    <form
      className="grid grid-cols-2 gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSpeichern(felder);
      }}
    >
      <Feld label="Provider">
        <select className={eingabeKlasse} value={felder.ki_provider ?? ""} onChange={(e) => setFelder((f) => ({ ...f, ki_provider: e.target.value }))}>
          <option value="">Umgebung / Auto (.env)</option>
          <option value="ollama">Ollama (lokal)</option>
          <option value="openai">OpenAI-kompatibel</option>
        </select>
      </Feld>
      <Feld label="Modell"><input className={eingabeKlasse} value={felder.ki_model ?? ""} onChange={(e) => setFelder((f) => ({ ...f, ki_model: e.target.value }))} placeholder="z. B. qwen3.5:4b" /></Feld>
      <div className="col-span-2">
        <Feld label="Base-URL"><input className={eingabeKlasse} value={felder.ki_base_url ?? ""} onChange={(e) => setFelder((f) => ({ ...f, ki_base_url: e.target.value }))} placeholder="z. B. http://nas.local:11434/v1" /></Feld>
      </div>
      <div className="col-span-2 flex items-end justify-end gap-2">
        <p className="flex-1 text-[11.5px] text-muted">API-Key: KI_API_KEY in .env.</p>
        {admin ? <Button type="submit" lade={laeuft} icon={Check}>Speichern</Button> : <span className="text-[12px] text-muted">Nur Admin kann ändern.</span>}
      </div>
    </form>
  );
}

function ThemeKontrolle() {
  const [theme, setTheme] = useState<string>(() => document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");
  return (
    <div className="flex items-center gap-3">
      <span className="flex-1 text-[13px]">Farbschema</span>
      <Segmented
        wert={theme}
        ariaLabel="Farbschema"
        optionen={[
          { wert: "light", titel: "Hell" },
          { wert: "dark", titel: "Dunkel" },
        ]}
        onWaehle={(w) => {
          setTheme(w);
          document.documentElement.setAttribute("data-theme", w);
          localStorage.setItem("hp-theme", w);
        }}
      />
    </div>
  );
}

function DichteKontrolle() {
  const [dichte, setDichte] = useState<string>(() => document.documentElement.getAttribute("data-density") === "kompakt" ? "kompakt" : "normal");
  return (
    <div className="flex items-center gap-3">
      <span className="flex-1 text-[13px]">Darstellungsdichte</span>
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