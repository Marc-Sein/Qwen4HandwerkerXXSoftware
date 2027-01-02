/**
 * Außendienst-Sheet (Handy): Wer einen Termin antippt, bekommt Zeit­erfassung
 * (Start/Stopp mit laufender Uhr), Notizen für die Rechnung (Material /
 * Beschreibung / Sonstiges) und die Schnellschritte "Rechnung aus Notizen"
 * sowie "Termin abschließen".
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { MapPin, Navigation, Package, Play, Receipt, Square, Trash2 } from "lucide-react";
import { api } from "../api";
import { zeit, parseDeutschZahl } from "../format";
import { Button, Dialog, Feld, IconButton, Segmented, StatusPill, useToast, eingabeKlasse } from "../ui";
import type { Termin } from "./types";

interface ZeitEintrag {
  id: number;
  begunn: string;
  beendet: string | null;
  notiz: string;
  mitarbeiter: string;
  dauer_minuten: number;
}

interface TerminNotiz {
  id: number;
  art: string;
  text: string;
  preis: number | null;
  erstellt_am: string;
}

function dauerText(minuten: number): string {
  const h = Math.floor(minuten / 60);
  const m = minuten % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}

const ART_PILL: Record<string, string> = {
  MATERIAL: "bg-accent-soft text-accent-ink",
  BESCHREIBUNG: "bg-neon-soft text-neon",
  SONSTIGES: "bg-surface-soft text-muted",
};
const ART_TITEL: Record<string, string> = {
  MATERIAL: "Material",
  BESCHREIBUNG: "Beschreibung",
  SONSTIGES: "Sonstiges",
};

export function FeldSheet({
  termin,
  onSchliessen,
  onGeaendert,
}: {
  termin: Termin | null;
  onSchliessen: () => void;
  onGeaendert: () => void;
}) {
  const toast = useToast();
  const [zeiten, setZeiten] = useState<ZeitEintrag[]>([]);
  const [notizen, setNotizen] = useState<TerminNotiz[]>([]);
  const [art, setArt] = useState("BESCHREIBUNG");
  const [text, setText] = useState("");
  const [preis, setPreis] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [ustSatz, setUstSatz] = useState(19);
  const timer = useRef<number | null>(null);

  const laufend = zeiten.find((z) => z.beendet === null) ?? null;

  const neuLaden = useCallback(
    async (id: number) => {
      try {
        const [z, n] = await Promise.all([
          api<ZeitEintrag[]>(`/api/termine/${id}/zeiten`),
          api<TerminNotiz[]>(`/api/termine/${id}/notizen`),
        ]);
        setZeiten(z);
        setNotizen(n);
      } catch {
        /* beim Wechsel bleibt der alte Stand stehen */
      }
    },
    [],
  );

  useEffect(() => {
    if (!termin) return;
    setZeiten([]);
    setNotizen([]);
    setText("");
    setPreis("");
    void neuLaden(termin.id);
  }, [termin, neuLaden]);

  // USt-Satz aus den Einstellungen holen (Memo 0.16.0, Befund 6) — der
  // Rechnungsauftrag aus Feldnotizen nutzt nicht mehr hart 19 %.
  useEffect(() => {
    api<Record<string, string>>("/api/einstellungen")
      .then((werte) => {
        const satz = Number(werte?.ust_satz);
        if (Number.isFinite(satz) && satz >= 0) setUstSatz(satz);
      })
      .catch(() => {
        /* Ohne Verbindung bleibt der Default 19 stehen */
      });
  }, []);

  // Laufende Zeiterfassung: Uhr taktet sekündlich
  useEffect(() => {
    if (!laufend) return;
    timer.current = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      if (timer.current !== null) window.clearInterval(timer.current);
    };
  }, [laufend]);

  if (!termin) return null;

  const start = async () => {
    setBusy(true);
    try {
      await api(`/api/termine/${termin.id}/zeiten`, "POST", { aktion: "start" });
      setNow(Date.now());
      await neuLaden(termin.id);
      toast("Zeit gestartet.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Start fehlgeschlagen.", true);
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      await api(`/api/termine/${termin.id}/zeiten`, "POST", { aktion: "stop" });
      await neuLaden(termin.id);
      toast("Zeit gestoppt und gespeichert.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Stopp fehlgeschlagen.", true);
    } finally {
      setBusy(false);
    }
  };

  const notizSpeichern = async () => {
    if (text.trim().length === 0) {
      toast("Notiz ist leer.", true);
      return;
    }
    setBusy(true);
    try {
      const body: Record<string, unknown> = { art, text: text.trim() };
      if (art === "MATERIAL" && preis.trim().length > 0) {
        const wert = parseDeutschZahl(preis);
        if (Number.isFinite(wert) && wert > 0) body.preis = wert;
      }
      await api(`/api/termine/${termin.id}/notizen`, "POST", body);
      setText("");
      setPreis("");
      await neuLaden(termin.id);
      toast("Notiz gespeichert.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Speichern fehlgeschlagen.", true);
    } finally {
      setBusy(false);
    }
  };

  const notizLoeschen = async (id: number) => {
    try {
      await api(`/api/termine/${termin.id}/notizen/${id}`, "DELETE");
      await neuLaden(termin.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Löschen fehlgeschlagen.", true);
    }
  };

  const rechnungAusNotizen = async () => {
    setBusy(true);
    try {
      // zeitUEbernahme: gebuchte Arbeitszeiten des Termins wandern serverseitig
      // als Positionen mit (Stundensatz aus den Einstellungen) — KALENDER-PLAN P2.2.
      await api("/api/rechnungen", "POST", {
        kundeId: termin.kunde_id,
        terminIds: [termin.id],
        notiz: `Entwurf aus Außendienst-Notizen (${new Date(termin.beginn).toLocaleDateString("de-DE")}).`,
        positionen: notizen.map((n) => ({
          beschreibung: `${ART_TITEL[n.art] ?? "Leistung"}: ${n.text}`,
          menge: 1,
          einzelpreis: n.preis ?? 0,
          ustSatz,
        })),
        zeitUEbernahme: true,
      });
      toast("Rechnungsentwurf angelegt — im Büro fertiggestellt.");
      onSchliessen();
      onGeaendert();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Rechnung fehlgeschlagen.", true);
    } finally {
      setBusy(false);
    }
  };

  const abschliessen = async () => {
    setBusy(true);
    try {
      await api(`/api/termine/${termin.id}`, "PUT", { status: "ABGESCHLOSSEN" });
      toast("Termin abgeschlossen.");
      onSchliessen();
      onGeaendert();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Fehler", true);
    } finally {
      setBusy(false);
    }
  };

  const gesamtMinuten = zeiten.reduce((sum, z) => sum + z.dauer_minuten, 0);

  return (
    <Dialog offen onSchliessen={onSchliessen} titel={termin.titel} breite="sm:max-w-md">
      <div className="flex flex-col gap-4">
        {/* Kundendaten + Route */}
        <div className="rounded-2xl border border-line bg-surface-soft/60 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">
              {termin.kunde_id ? `${termin.kunde_vorname ?? ""} ${termin.kunde_nachname ?? ""}`.trim() : "ohne Kunden-Zuordnung"}
            </p>
            <StatusPill status={termin.status} />
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
            <MapPin size={13} />
            {termin.ort_adresse || "keine Adresse hinterlegt"}
          </p>
          <p className="mt-1 text-sm text-muted">
            {new Date(termin.beginn).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" })} ·{" "}
            {zeit(termin.beginn)}–{zeit(termin.ende)}
          </p>
          {termin.ort_adresse && (
            <a
              href={`https://maps.google.com/?q=${encodeURIComponent(termin.ort_adresse)}`}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-neon"
            >
              <Navigation size={13} /> Route öffnen
            </a>
          )}
        </div>

        {/* Zeiterfassung */}
        <section className="rounded-2xl border border-line bg-surface-soft/60 p-3">
          <p className="mb-2 text-2xs font-semibold uppercase tracking-wider text-muted">Zeiterfassung</p>
          {laufend ? (
            <div className="flex items-center gap-3">
              <span className="glanz flex h-12 flex-none items-center justify-center rounded-2xl bg-success-soft px-4 text-lg font-semibold tabular-nums text-success shadow-[0_0_20px_-4px_rgb(48_209_88/0.85)]">
                {dauerText(Math.max(0, Math.round((now - new Date(laufend.begunn).getTime()) / 60000)))}
              </span>
              <Button variante="gefahr" icon={Square} lade={busy} onClick={stop} className="h-12 flex-1">
                Zeit beenden
              </Button>
            </div>
          ) : (
            <Button icon={Play} lade={busy} onClick={start} className="h-12 w-full text-base">
              Zeit starten
            </Button>
          )}
          {zeiten.length > 0 && (
            <ul className="mt-3 flex flex-col gap-1.5">
              {zeiten.map((z) => (
                <li key={z.id} className="flex items-center justify-between gap-2 rounded-xl bg-surface px-2.5 py-1.5 text-sm">
                  <span className="tabular-nums text-ink-soft">
                    {zeit(z.begunn)}
                    {z.beendet ? `–${zeit(z.beendet)}` : " · läuft"}
                  </span>
                  {/* Phase 4: wer hat die Zeit erfasst? */}
                  <span className="min-w-0 flex-1 truncate text-right text-muted">
                    {z.mitarbeiter?.trim() ? `von ${z.mitarbeiter}` : "—"}
                  </span>
                  <span className="font-semibold text-accent-ink">{dauerText(z.dauer_minuten)}</span>
                </li>
              ))}
              <li className="flex items-center justify-between px-2.5 text-xs text-muted">
                <span>Gesamt heute</span>
                <span className="font-semibold text-ink">{dauerText(gesamtMinuten)}</span>
              </li>
            </ul>
          )}
        </section>

        {/* Notizen für die Rechnung */}
        <section className="rounded-2xl border border-line bg-surface-soft/60 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-muted">
            <Package size={13} /> Notiz für die Rechnung
          </p>
          <Segmented
            ariaLabel="Notizart"
            wert={art}
            onWaehle={setArt}
            optionen={[
              { wert: "MATERIAL", titel: "Material" },
              { wert: "BESCHREIBUNG", titel: "Beschreibung" },
              { wert: "SONSTIGES", titel: "Sonstiges" },
            ]}
          />
          <div className="mt-2 flex flex-col gap-2">
            <Feld label="Was wurde geliefert / geleistet?">
              <input
                className={eingabeKlasse}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void notizSpeichern()}
              />
            </Feld>
            {art === "MATERIAL" && (
              <Feld label="Preis in € (optional)">
                <input
                  className={eingabeKlasse}
                  inputMode="decimal"
                  value={preis}
                  onChange={(e) => setPreis(e.target.value)}
                />
              </Feld>
            )}
            <Button variante="sekundaer" icon={Receipt} lade={busy} onClick={notizSpeichern}>
              Notiz speichern
            </Button>
          </div>
          {notizen.length > 0 && (
            <ul className="mt-3 flex flex-col gap-1.5">
              {notizen.map((n) => (
                <li key={n.id} className="flex items-start gap-2 rounded-xl bg-surface px-2.5 py-2">
                  <span className={`mt-0.5 flex-none rounded-full px-2 py-0.5 text-2xs font-semibold ${ART_PILL[n.art] ?? ART_PILL.SONSTIGES}`}>
                    {ART_TITEL[n.art] ?? n.art}
                  </span>
                  <span className="min-w-0 flex-1 text-sm text-ink-soft">
                    {n.text}
                    {n.preis !== null && n.preis !== undefined && (
                      <span className="ml-1 font-semibold text-accent-ink">
                        · {n.preis.toLocaleString("de-DE", { style: "currency", currency: "EUR" })}
                      </span>
                    )}
                  </span>
                  <IconButton label="Notiz löschen" icon={Trash2} onClick={() => void notizLoeschen(n.id)} />
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Schnellschritte */}
        <div className="flex gap-2">
          <Button
            variante="bernstein"
            icon={Receipt}
            lade={busy}
            disabled={notizen.length === 0 && zeiten.filter((z) => z.beendet !== null).length === 0}
            onClick={() => void rechnungAusNotizen()}
            className="flex-1"
          >
            Rechnung aus Notizen & Zeiten
          </Button>
          <Button variante="sekundaer" lade={busy} onClick={() => void abschliessen()} className="flex-1">
            Termin abschließen
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

