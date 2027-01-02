/** Kalender-Ansichten (Monat, Zeitachse, Agenda) und Tages-Dialog. */
import { useEffect, useRef, useState } from "react";
import { CalendarDays, Pencil, Plus } from "lucide-react";
import { api } from "../../api";
import { money, tagSchluessel, zeit } from "../../format";
import { AmpelDot, Button, Dialog, StatusPill, cx, useToast } from "../../ui";
import { Termin } from "../types";
import { START_STUNDE, ENDE_STUNDE, VIERTELSTUNDEN_AB, WOCHE_KURZ, addTage, isoWoche } from "./zeit";

export function MonatAnsicht({
  zeiger,
  perTag,
  admin,
  aufTagKlick,
  aufTerminKlick,
  aufTagListe,
  aufVerschieben,
}: {
  zeiger: Date;
  perTag: Map<string, Termin[]>;
  admin: boolean;
  aufTagKlick: (tag: string) => void;
  aufTerminKlick: (t: Termin) => void;
  aufTagListe: (tag: string) => void;
  aufVerschieben: (id: number, tag: string, minute: number | null) => void;
}) {
  const erster = new Date(zeiger.getFullYear(), zeiger.getMonth(), 1);
  const start = addTage(erster, -((erster.getDay() + 6) % 7));
  const heute = tagSchluessel(new Date());

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-card md:min-h-0 md:flex-1">
      <div className="grid flex-none grid-cols-7 border-b border-line bg-[#253347]">
        {WOCHE_KURZ.map((t) => (
          <div key={t} className="px-2 py-2 text-center text-2xs font-semibold uppercase tracking-wider text-muted">
            {t}
          </div>
        ))}
      </div>
      {/* Auf Desktop fuellt das Raster die Resthoehe (6 gleich grosse Zeilen,
          mindestens 92px); bei knapper Hoehe scrollt dieser Wrapper intern. */}
      <div className="overflow-y-auto md:min-h-0 md:flex-1">
        <div className="grid grid-cols-7 grid-rows-[repeat(6,minmax(92px,auto))]">
        {Array.from({ length: 42 }).map((_, i) => {
          const d = addTage(start, i);
          const key = tagSchluessel(d);
          const liste = perTag.get(key) ?? [];
          const imMonat = d.getMonth() === zeiger.getMonth();
          const weekend = d.getDay() === 0 || d.getDay() === 6;
          const chips = liste;
          return (
            <div
              key={key}
              onClick={() => aufTagKlick(key)}
              className={cx(
                "cursor-pointer overflow-hidden border-b border-r border-line p-1.5 transition",
                weekend && "bg-surface-soft/60",
                !imMonat && "opacity-45",
                key === heute && "heute-glas",
                "hover:bg-surface-soft",
              )}
            >
              <div className="mb-1 flex items-center justify-between px-0.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    aufTagListe(key);
                  }}
                  className={cx(
                    "flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-xs font-semibold hover:bg-surface-soft",
                    key === heute ? "bg-accent/25 text-accent-ink" : "text-ink-soft",
                  )}
                  title="Tagesliste anzeigen"
                >
                  {d.getDate()}
                </button>
                {d.getDay() === 1 && (
                  <span className="text-2xs text-muted">KW {isoWoche(d)}</span>
                )}
              </div>
              <div className="flex flex-col gap-1">
                {chips.map((t) => (
                  <div
                    key={t.id}
                    draggable={admin && t.status === "OFFEN"}
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", String(t.id))}
                    onClick={(e) => {
                      e.stopPropagation();
                      aufTerminKlick(t);
                    }}
                    title={`${zeit(t.beginn)} ${t.titel} — anklicken zum Bearbeiten`}
                    className={cx(
                      "os-spring flex cursor-pointer items-center gap-1 truncate rounded-md border-l-[3px] px-1.5 py-1.5 text-2xs hover:-translate-y-0.5 hover:scale-[1.04] hover:shadow-lg hover:shadow-black/40 hover:brightness-110 hover:ring-2 hover:ring-accent",
                      t.farbe === "GRUEN" && "border-success bg-success-soft text-ink-soft",
                      t.farbe === "GELB" && "border-amber bg-amber-soft text-ink-soft",
                      t.farbe === "ROT" && "border-danger bg-danger-soft text-ink-soft",
                      t.status !== "OFFEN" && "opacity-55",
                    )}
                  >
                    <span className="tabular-nums">{zeit(t.beginn)}</span>
                    <span className="truncate">{t.titel}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Woche/Tag (Desktop) */

export function ZeitAnsicht({
  tage,
  perTag,
  admin,
  stundenhoehe,
  setZoom,
  aufTagKlick,
  aufTerminKlick,
  aufVerschieben,
  aufFreiKlick,
}: {
  tage: Date[];
  perTag: Map<string, Termin[]>;
  admin: boolean;
  stundenhoehe: number;
  setZoom: (delta: number) => void;
  aufTagKlick: (tag: string) => void;
  aufTerminKlick: (t: Termin) => void;
  aufVerschieben: (id: number, tag: string, minute: number | null) => void;
  aufFreiKlick: (tag: string, minute: number) => void;
}) {
  const STUNDEN_HOEHE = stundenhoehe; // Zoom-Wert (Nutzer-anpassbar, persistiert)
  const heute = tagSchluessel(new Date());
  const jetztMin = new Date().getHours() * 60 + new Date().getMinutes();

  // Strg + Mausrad zoomt das Zeit-Raster. Non-passiver Listener, damit
  // preventDefault das Browser-/Seiten-Zoomen unterdrueckt.
  const rasterRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rasterRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom(e.deltaY < 0 ? 8 : -8);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [setZoom]);

  return (
    <div
      ref={rasterRef}
      className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-card md:min-h-0 md:flex-1"
    >
      <div
        className="grid flex-none border-b border-line bg-[#253347]"
        style={{ gridTemplateColumns: `56px repeat(${tage.length}, 1fr)` }}
      >
        <div />
        {tage.map((d) => (
          <button
            key={tagSchluessel(d)}
            onClick={() => aufTagKlick(tagSchluessel(d))}
            className={cx(
              "px-2 py-2 text-center text-xs font-semibold",
              tagSchluessel(d) === heute ? "text-accent" : "text-ink-soft",
            )}
          >
            {WOCHE_KURZ[(d.getDay() + 6) % 7]} {String(d.getDate()).padStart(2, "0")}.
            {String(d.getMonth() + 1).padStart(2, "0")}.
          </button>
        ))}
      </div>
      {/* Auf Desktop scrollt das Zeit-Raster intern in der Kartenhoehe,
          statt laenger als der Monitor zu werden (Nutzer-Wunsch 28.12.2026). */}
      <div className="overflow-y-auto md:min-h-0 md:flex-1">
        <div className="flex">
        {/* Zeitachse */}
        <div className="relative w-14 flex-none" style={{ height: (ENDE_STUNDE - START_STUNDE) * STUNDEN_HOEHE }}>
          {Array.from({ length: ENDE_STUNDE - START_STUNDE + 1 }).map((_, i) => (
            <span
              key={i}
              className="absolute right-2 -translate-y-1/2 text-2xs tabular-nums text-muted"
              style={{ top: i * STUNDEN_HOEHE }}
            >
              {String(START_STUNDE + i).padStart(2, "0")}:00
            </span>
          ))}
        </div>
        {tage.map((d) => {
          const key = tagSchluessel(d);
          const liste = perTag.get(key) ?? [];
          return (
            <div
              key={key}
              className={cx("relative flex-1 border-r border-line", key === heute && "heute-glas")}
              style={{ height: (ENDE_STUNDE - START_STUNDE) * STUNDEN_HOEHE }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const id = Number(e.dataTransfer.getData("text/plain"));
                if (!id) return;
                const minute =
                  START_STUNDE * 60 +
                  Math.max(0, Math.min((ENDE_STUNDE - START_STUNDE) * 60, Math.round(((e.nativeEvent.offsetY / STUNDEN_HOEHE) * 60) / 15) * 15));
                aufVerschieben(id, key, minute);
              }}
              onClick={(e) => {
                if (e.target !== e.currentTarget || !admin) return;
                const minute =
                  START_STUNDE * 60 +
                  Math.max(0, Math.min((ENDE_STUNDE - START_STUNDE) * 60, Math.round(((e.nativeEvent.offsetY / STUNDEN_HOEHE) * 60) / 15) * 15));
                aufFreiKlick(key, minute);
              }}
            >
              {/* Stundenlinien (immer) — ruhigeres Grundraster. */}
              {Array.from({ length: ENDE_STUNDE - START_STUNDE }).map((_, i) => (
                <div
                  key={`h${i}`}
                  className="pointer-events-none absolute inset-x-0 border-t border-line/60"
                  style={{ top: i * STUNDEN_HOEHE }}
                />
              ))}
              {/* 15-Minuten-Linien nur beim Reinzoomen (Nutzer-Wunsch 28.12.2026:
                  bei normaler Zoomstufe weniger Linien = ruhigeres Bild). Das
                  15-Minuten-Snapping bei Klick/Drop gilt unabhaengig vom Zoom. */}
              {stundenhoehe >= VIERTELSTUNDEN_AB &&
                Array.from({ length: (ENDE_STUNDE - START_STUNDE) * 4 }).map((_, i) =>
                  i % 4 === 0 ? null : (
                    <div
                      key={`q${i}`}
                      className="pointer-events-none absolute inset-x-0 border-t border-line/30"
                      style={{ top: (i * STUNDEN_HOEHE) / 4 }}
                    />
                  ),
                )}
              {key === heute && jetztMin >= START_STUNDE * 60 && jetztMin <= ENDE_STUNDE * 60 && (
                <div
                  className="pointer-events-none absolute inset-x-0 z-10 flex items-center"
                  style={{ top: (jetztMin - START_STUNDE * 60) * (STUNDEN_HOEHE / 60) }}
                >
                  <span className="h-2 w-2 rounded-full bg-danger" />
                  <span className="h-px flex-1 bg-danger" />
                </div>
              )}
              {(() => {
                // Ueberlappende Termine in Spalten (Lanes) statt uebereinander.
                const sortiert = [...liste].sort(
                  (a, b) => new Date(a.beginn).getTime() - new Date(b.beginn).getTime() || new Date(a.ende).getTime() - new Date(b.ende).getTime(),
                );
                const spaltenEnde: number[] = [];
                const mitLane = sortiert.map((t) => {
                  const start = new Date(t.beginn).getTime();
                  const ende = new Date(t.ende).getTime();
                  let lane = spaltenEnde.findIndex((e) => e <= start);
                  if (lane < 0) { lane = spaltenEnde.length; spaltenEnde.push(ende); } else { spaltenEnde[lane] = ende; }
                  return { t, lane, start, ende };
                });
                return mitLane.map(({ t, lane, start, ende }) => {
                  // Minuten ab START_STUNDE — aus der LOKALEN Stunde/Minute
                  // (nicht Epoch-Minuten: das war die Position-Fehlanzeige,
                  // die Termin-Blocks ~60 Mio. Pixel unter das Raster schob,
                  // Nutzer-Bericht 01.01.2027 "Woche/Tag leer").
                  const dStart = new Date(start);
                  const startMin = dStart.getHours() * 60 + dStart.getMinutes() - START_STUNDE * 60;
                  const dauerMin = Math.max(30, (ende - start) / 60000);
                  const ueberlappung = mitLane.filter((o) => o.start < ende && o.ende > start);
                  const gesamt = Math.max(1, ...ueberlappung.map((o) => o.lane + 1));
                  return (
                  <button
                    key={t.id}
                    draggable={admin && t.status === "OFFEN"}
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", String(t.id))}
                    onClick={(e) => {
                      e.stopPropagation();
                      aufTerminKlick(t);
                    }}
                    title={`${t.titel} — anklicken zum Bearbeiten`}
                    className={cx(
                      "os-spring absolute z-[5] cursor-pointer overflow-hidden rounded-md border-l-[3px] px-2 py-1 text-left text-xs hover:z-10 hover:scale-[1.03] hover:shadow-xl hover:shadow-black/40 hover:brightness-110 hover:ring-2 hover:ring-accent",
                      t.farbe === "GRUEN" && "border-success bg-success-soft",
                      t.farbe === "GELB" && "border-amber bg-amber-soft",
                      t.farbe === "ROT" && "border-danger bg-danger-soft",
                      t.status !== "OFFEN" && "opacity-55",
                    )}
                    style={{
                      top: (startMin / 60) * STUNDEN_HOEHE,
                      height: Math.max(28, (dauerMin / 60) * STUNDEN_HOEHE - 2),
                      left: `${(lane / gesamt) * 100}%`,
                      width: `calc(${(100 / gesamt)}% - 4px)`,
                    }}
                  >
                    <span className="block font-semibold tabular-nums text-ink">
                      {zeit(t.beginn)}–{zeit(t.ende)}
                    </span>
                    <span className="block truncate text-ink-soft">{t.titel}</span>
                    <span className="block truncate text-2xs text-muted">
                      {t.kunde_id ? `${t.kunde_vorname ?? ""} ${t.kunde_nachname ?? ""}`.trim() : "ohne Kunden-Zuordnung"}
                    </span>
                  </button>
                  );
                });
              })()}
            </div>
          );
        })}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Mobile-Agenda */

export function AgendaAnsicht({
  tage,
  perTag,
  admin,
  aufTagKlick,
  aufTerminKlick,
}: {
  tage: Date[];
  perTag: Map<string, Termin[]>;
  admin: boolean;
  aufTagKlick: (tag: string) => void;
  aufTerminKlick: (t: Termin) => void;
  aufVerschieben: (id: number, tag: string, minute: number | null) => void;
}) {
  const heute = tagSchluessel(new Date());
  return (
    <div className="flex flex-col gap-3">
      {tage.map((d) => {
        const key = tagSchluessel(d);
        const liste = perTag.get(key) ?? [];
        return (
          <div key={key} className="rounded-2xl border border-line bg-surface p-3 shadow-card">
            <button
              onClick={() => aufTagKlick(key)}
              className={cx("mb-2 flex items-center gap-2 text-sm font-semibold", key === heute && "text-accent")}
            >
              <CalendarDays size={14} />
              {d.toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "long" })}
              {key === heute && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-2xs font-medium text-accent">heute</span>}
            </button>
            {liste.length === 0 ? (
              <p className="text-xs text-muted">Keine Termine.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {liste.map((t) => (
                  <li key={t.id}>
                    <button
                      onClick={() => aufTerminKlick(t)}
                      className="os-spring flex w-full items-center gap-2.5 rounded-2xl border border-line bg-surface-soft px-3 py-2.5 text-left hover:-translate-y-0.5 hover:scale-[1.02] hover:shadow-lg hover:shadow-black/30 hover:border-accent/60 active:scale-[0.98]"
                    >
                      <AmpelDot farbe={t.farbe} />
                      <span className="w-11 flex-none text-xs font-semibold tabular-nums">{zeit(t.beginn)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{t.titel}</span>
                        <span className="block truncate text-2xs text-muted">
                          {t.kunde_id ? `${t.kunde_vorname ?? ""} ${t.kunde_nachname ?? ""}`.trim() : "ohne Kunden-Zuordnung"}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------- Tages-Dialog */

export function TagDialog({
  tag,
  termine,
  admin,
  onSchliessen,
  aufBearbeiten,
  aufAbsage,
  aufRechnung,
  aufNeu,
  onGeaendert,
}: {
  tag: string | null;
  termine: Termin[];
  admin: boolean;
  onSchliessen: () => void;
  aufBearbeiten: (t: Termin) => void;
  aufAbsage: (id: number) => void;
  aufRechnung: (t: Termin) => void;
  aufNeu: () => void;
  onGeaendert: () => void;
}) {
  const toast = useToast();
  const [verknuepfungen, setVerknuepfungen] = useState<Record<number, Array<{ id: number; nummer: string | null; status: string; brutto: number }>>>({});
  // Kunden-Vorschläge für einen unzugewiesenen Termin: die App schätzt,
  // der Nutzer entscheidet (nur für den gerade geöffneten Termin geladen).
  const [vorschlagTermin, setVorschlagTermin] = useState<number | null>(null);
  const [vorschlaege, setVorschlaege] = useState<
    Array<{ id: number; vorname: string; nachname: string; strasse: string; plz: string; ort: string; grund: string; treffer: number }>
  >([]);
  const [vorschlaegeLaden, setVorschlaegeLaden] = useState(false);

  const holeVorschlaege = async (t: Termin) => {
    setVorschlagTermin(t.id);
    setVorschlaegeLaden(true);
    try {
      setVorschlaege(await api(`/api/termine/${t.id}/kunden-vorschlaege`));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Vorschläge fehlgeschlagen.", true);
      setVorschlaege([]);
    } finally {
      setVorschlaegeLaden(false);
    }
  };

  useEffect(() => {
    if (!tag) return;
    for (const t of termine) {
      if (t.farbe === "ROT" || t.farbe === "GRUEN") {
        api<Array<{ id: number; nummer: string | null; status: string; brutto: number }>>(`/api/termine/${t.id}/rechnungen`)
          .then((r) => setVerknuepfungen((v) => ({ ...v, [t.id]: r })))
          .catch(() => {});
      }
    }
  }, [tag]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!tag) return null;

  return (
    <Dialog offen onSchliessen={onSchliessen} titel={`Termine am ${tag.slice(8, 10)}.${tag.slice(5, 7)}.${tag.slice(0, 4)}`}>
      {termine.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-4">
          <p className="text-sm text-muted">Keine Termine an diesem Tag.</p>
          {admin && (
            <Button icon={Plus} onClick={aufNeu}>
              Neuen Termin anlegen
            </Button>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {termine.map((t) => (
            <li key={t.id} className="rounded-xl border border-line bg-surface-soft p-3">
              <div className="flex items-center gap-2">
                <AmpelDot farbe={t.farbe} text />
                <span className="text-sm font-semibold tabular-nums">
                  {zeit(t.beginn)}–{zeit(t.ende)}
                </span>
                <StatusPill status={t.status} />
              </div>
              <p className="mt-1.5 text-base font-semibold">{t.titel}</p>
              <p className="text-xs text-muted">
                {t.kunde_id ? (
                  <>
                    {t.kunde_vorname} {t.kunde_nachname}
                  </>
                ) : (
                  <span className="font-medium text-amber">ohne Kunden-Zuordnung</span>
                )}
                {t.ort_adresse ? ` · ${t.ort_adresse}` : ""}
              </p>
              {t.beschreibung && <p className="mt-1 whitespace-pre-line text-xs text-ink-soft">{t.beschreibung}</p>}
              {(verknuepfungen[t.id] ?? []).map((r) => (
                <p key={r.id} className="mt-1.5 flex items-center gap-2 text-xs">
                  <StatusPill status={r.status} />
                  <span className="font-medium">{r.nummer ?? "Entwurf"}</span>
                  <span className="text-muted">{money(r.brutto)}</span>
                </p>
              ))}
              {admin && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Button klein variante="sekundaer" icon={Pencil} onClick={() => aufBearbeiten(t)}>
                    Bearbeiten
                  </Button>
                  {!t.kunde_id && (
                    <Button klein variante="sekundaer" onClick={() => holeVorschlaege(t)}>
                      Kunde vorschlagen
                    </Button>
                  )}
                  {t.status === "OFFEN" && (
                    <>
                      <Button
                        klein
                        variante="sekundaer"
                        onClick={async () => {
                          try {
                            await api(`/api/termine/${t.id}`, "PUT", { status: "ABGESCHLOSSEN" });
                            toast("Termin erledigt.");
                            onGeaendert();
                          } catch (e) {
                            toast(e instanceof Error ? e.message : "Fehler", true);
                          }
                        }}
                      >
                        Erledigt
                      </Button>
                      <Button klein variante="geister" onClick={() => aufAbsage(t.id)}>
                        Absagen
                      </Button>
                    </>
                  )}
                  {t.status === "OFFEN" && t.farbe === "ROT" && t.kunde_id && (
                    <Button klein icon={Plus} onClick={() => aufRechnung(t)}>
                      Rechnung entwerfen
                    </Button>
                  )}
                </div>
              )}
                {/* Kunden-Vorschläge: App schätzt, du klickst den richtigen an. */}
                {vorschlagTermin === t.id && (
                  <div className="mt-2.5 rounded-lg border border-line bg-surface p-2">
                    <p className="px-1 pb-1.5 text-2xs font-semibold uppercase tracking-wider text-muted">
                      Kunden-Vorschläge — einen anklicken zum Zuweisen
                    </p>
                    {vorschlaegeLaden ? (
                      <p className="px-1 py-1 text-sm text-muted">Wird gesucht …</p>
                    ) : vorschlaege.length === 0 ? (
                      <p className="px-1 py-1 text-sm text-muted">
                        Kein Treffer im Termin-Text. Termin einfach offen lassen oder über „Bearbeiten“ manuell zuordnen.
                      </p>
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {vorschlaege.map((k) => (
                          <li key={k.id}>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await api(`/api/termine/${t.id}`, "PUT", { kundeId: k.id });
                                  toast(`Kunde zugeordnet: ${k.vorname} ${k.nachname}.`);
                                  setVorschlagTermin(null);
                                  onGeaendert();
                                } catch (e) {
                                  toast(e instanceof Error ? e.message : "Zuordnung fehlgeschlagen.", true);
                                }
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-surface-soft"
                            >
                              <span className="font-medium">
                                {k.vorname} {k.nachname}
                              </span>
                              <span className="text-xs text-muted">
                                {k.grund}
                                {k.strasse ? ` · ${k.strasse}` : ""}
                                {k.plz || k.ort ? ` · ${[k.plz, k.ort].filter(Boolean).join(" ")}` : ""}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <button
                      type="button"
                      onClick={() => setVorschlagTermin(null)}
                      className="mt-1 px-2 py-1 text-xs font-medium text-accent hover:underline"
                    >
                      Später entscheiden
                    </button>
                  </div>
                )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

