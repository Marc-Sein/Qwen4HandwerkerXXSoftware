/** Kalender — Monat/Woche/Tag mit Zeitachse, Ampel-Chips, Drag&Drop, Tages-Dialog. */
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Download, Minus, Pencil, Plus, RefreshCw } from "lucide-react";
import { api } from "../api";
import { navigate, useRoute } from "../router";
import { money, tagSchluessel, zeit } from "../format";
import {
  AmpelDot,
  BestaetigungsDialog,
  Button,
  Dialog,
  Feld,
  IconButton,
  Segmented,
  Skeleton,
  StatusPill,
  cx,
  eingabeKlasse,
  useDebounced,
  useToast,
} from "../ui";
import { PlzAutofill } from "../plz";
import type { AnsichtProps, Kunde, Termin } from "./types";
import { FeldSheet } from "./Feld";

// Kalender-Zeitraum: die ruhigen Frueh- und spaeten Stunden weggeschnitten
// (Nutzer-Wunsch 28.12.2026: "von 8 bis 20 gehen lassen, oben und unten
// abschneiden").
const START_STUNDE = 8;
const ENDE_STUNDE = 20;
// Kalender-Zoom (Pixel pro Stunde). Standard groesser (Nutzer-Wunsch 28.12.2026:
// "zu klein zum lesen"), per +/-Buttons oder Strg+Mausrad anpassbar und persistiert.
const STUNDEN_HOEHE_DEFAULT = 120;
const ZOOM_MIN = 80;
const ZOOM_MAX = 240;
// Viertelstunden-Linien erst bei dieser Stundenhoehe zeigen — bei normaler
// Zoomstufe nur Stundenlinien (ruhigeres Bild), beim Reinzoomen das 15-Minuten-Raster.
const VIERTELSTUNDEN_AB = 128;

const WOCHE_KURZ = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

function addTage(d: Date, n: number) {
  const k = new Date(d);
  k.setDate(k.getDate() + n);
  return k;
}
function isoWoche(d: Date): number {
  const z = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const tag = z.getUTCDay() || 7;
  z.setUTCDate(z.getUTCDate() + 4 - tag);
  const jahresAnfang = new Date(Date.UTC(z.getUTCFullYear(), 0, 1));
  return Math.ceil(((z.getTime() - jahresAnfang.getTime()) / 86400000 + 1) / 7);
}

export default function Kalender({ benutzer, query, admin }: AnsichtProps) {
  const route = useRoute();
  const toast = useToast();
  // Produktentscheidung: Das Handy startet immer beim Tag (Kalender als Zentrum).
  const [ansicht, setAnsicht] = useState<"monat" | "woche" | "tag">(() =>
    window.matchMedia?.("(max-width: 767px)")?.matches ? "tag" : "monat",
  );
  const [zeiger, setZeiger] = useState<Date>(new Date());
  const [suche, setSuche] = useState("");
  const [termine, setTermine] = useState<Termin[]>([]);
  const [kunden, setKunden] = useState<Kunde[]>([]);
  const [laden, setLaden] = useState(true);

  // Kalender-Zoom (Pixel pro Stunde) — persistiert (Nutzer-Wunsch 28.12.2026).
  const [stundenhoehe, setStundenhoehe] = useState(() => {
    const g = Number(localStorage.getItem("hp-kalender-zoom"));
    return g >= ZOOM_MIN && g <= ZOOM_MAX ? g : STUNDEN_HOEHE_DEFAULT;
  });
  useEffect(() => {
    localStorage.setItem("hp-kalender-zoom", String(stundenhoehe));
  }, [stundenhoehe]);
  const zoom = (delta: number) =>
    setStundenhoehe((z) => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z + delta)));

  // Tages-Dialog (Deep-Link #termine?tag=…)
  const [tagDialog, setTagDialog] = useState<string | null>(null);
  useEffect(() => {
    const tag = route.query.get("tag");
    if (tag) setTagDialog(tag);
  }, [route.query]);

  // Deep-Link #termine?kunde=… → Neuen-Termin-Dialog mit vorbelegtem Kunden öffnen.
  const [vorauswahlKunde, setVorauswahlKunde] = useState("");
  useEffect(() => {
    const kId = query.get("kunde");
    if (kId) {
      setVorauswahlKunde(kId);
      setBearbeitung("neu");
    }
  }, [query]);

  // Termin-Dialog (anlegen/bearbeiten)
  const [bearbeitung, setBearbeitung] = useState<Termin | "neu" | null>(null);
  const [vorbelegung, setVorbelegung] = useState<{ tag: string; minute: number } | null>(null);
  const [absageId, setAbsageId] = useState<number | null>(null);
  const [feldTermin, setFeldTermin] = useState<Termin | null>(null);

  const mobil = useMobil();

  const { von, bis } = useMemo(() => {
    const jetzt = zeiger;
    if (ansicht === "monat") {
      const erster = new Date(jetzt.getFullYear(), jetzt.getMonth(), 1);
      const start = addTage(erster, -((erster.getDay() + 6) % 7));
      return { von: tagSchluessel(start), bis: tagSchluessel(addTage(start, 41)) };
    }
    if (ansicht === "woche") {
      const start = addTage(jetzt, -((JetztDayMonat(jetzt)) % 7));
      // Backend filtert "beginn < bis" — deshalb bis auf den Folgetag.
      return { von: tagSchluessel(start), bis: tagSchluessel(addTage(start, 7)) };
    }
    return { von: tagSchluessel(jetzt), bis: tagSchluessel(addTage(jetzt, 1)) };
  }, [ansicht, zeiger]);

  function JetztDayMonat(d: Date) {
    return (d.getDay() + 6) % 7;
  }

  const neuLaden = () => {
    setLaden(true);
    Promise.all([
      api<Termin[]>(`/api/termine?von=${von}&bis=${bis}`),
      api<Kunde[]>("/api/kunden"),
    ])
      .then(([t, k]) => {
        setTermine(t);
        setKunden(k);
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Kalender konnte nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, [von, bis]);

  const begriff = suche.trim().toLowerCase();
  const sichtbar = termine.filter((t) => {
    if (begriff.length === 0) return true;
    const kunde = `${t.kunde_vorname ?? ""} ${t.kunde_nachname ?? ""}`.toLowerCase();
    return t.titel.toLowerCase().includes(begriff) || kunde.includes(begriff);
  });

  const perTag = useMemo(() => {
    const map = new Map<string, Termin[]>();
    for (const t of sichtbar) {
      const key = String(t.beginn).slice(0, 10);
      const liste = map.get(key) ?? [];
      liste.push(t);
      map.set(key, liste);
    }
    for (const l of map.values()) l.sort((a, b) => a.beginn.localeCompare(b.beginn));
    return map;
  }, [sichtbar]);

  const titel =
    ansicht === "monat"
      ? zeiger.toLocaleDateString("de-DE", { month: "long", year: "numeric" })
      : ansicht === "woche"
        ? `${datumKurzOhneJahr(addTage(zeiger, -((zeiger.getDay() + 6) % 7)))} – ${datumKurzOhneJahr(addTage(zeiger, -(zeiger.getDay() + 6) % 7 + 6))}`
        : datumKurz(zeiger);

  function datumKurz(d: Date) {
    return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
  }

  /* Kompaktes Format ohne Jahr fuer den Wochen-Titel: spart Platz, damit die
     Aktions-Buttons (ICS/NAS-Sync/Neuer Termin) in Zeile 1 neben den Zoom-
     Buttons bleiben (Nutzer-Wunsch 28.12.2026). */
  function datumKurzOhneJahr(d: Date) {
    return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.`;
  }

  const schritt = (richtung: number) => {
    setZeiger((z) => {
      const k = new Date(z);
      if (ansicht === "monat") k.setMonth(k.getMonth() + richtung);
      else if (ansicht === "woche") k.setDate(k.getDate() + 7 * richtung);
      else k.setDate(k.getDate() + richtung);
      return k;
    });
  };

  // Klick auf einen Tag (Monats- und Agenda-Ansicht): Ist der Tag frei, oeffnet
  // sich direkt der Neue-Termin-Dialog mit diesem Tag (09:00) vorbelegt —
  // Nutzer-Wunsch 28.12.2026. Sonst zeigt die Tagesliste. In der Zeitansicht
  // oeffnet der Klick auf einen freien Slot bereits den Dialog (aufFreiKlick).
  const tagOderNeu = (tag: string) => {
    const liste = perTag.get(tag) ?? [];
    if (admin && liste.length === 0) {
      setVorbelegung({ tag, minute: 9 * 60 });
      setBearbeitung("neu");
    } else {
      setTagDialog(tag);
    }
  };

  const verschieben = async (id: number, zielTag: string, zielMin: number | null) => {
    const quelle = termine.find((t) => t.id === id);
    if (!quelle) return;
    const dauerMs = Math.max(0, new Date(quelle.ende).getTime() - new Date(quelle.beginn).getTime());
    let neuB: Date;
    if (zielMin === null) {
      const alt = String(quelle.beginn).slice(11, 16) || "08:00";
      neuB = new Date(`${zielTag}T${alt}`);
    } else {
      neuB = new Date(zielTag);
      neuB.setHours(0, zielMin, 0, 0);
    }
    const neuE = new Date(neuB.getTime() + dauerMs);
    const fmt = (d: Date) =>
      `${tagSchluessel(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    try {
      await api(`/api/termine/${id}`, "PUT", { beginn: fmt(neuB), ende: fmt(neuE) });
      toast(`Termin verschoben: ${datumKurz(neuB)} ${fmt(neuB).slice(11, 16)}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Verschieben fehlgeschlagen.", true);
    }
    neuLaden();
  };

  return (
    // Nutzer-Wunsch 28.12.2026: Alle drei Ansichten nutzen maximal den
    // Bildschirm — ohne Pixel-Konstanten: main ist ein Flex-Container und
    // diese Wurzel fuellt per Flex-Kette exakt die uebrige Viewport-Hoehe
    // (auf jedem Monitor). Das Monats-Raster zieht die Zellen hoch, das
    // Zeit-Raster scrollt intern, statt laenger als der Monitor zu werden.
    // Mobil bleibt alles natuerlich (Inhalte scrollen auf Seitenebene).
    <div className="flex flex-col gap-3 md:min-h-0 md:flex-1">
      {/* Toolbar — Zeile 1: Navigation, Ansicht, Zoom und Aktions-Buttons
          (ICS/NAS-Sync/Neuer Termin sitzen neben den Zoom-Buttons in der
          ersten Zeile — Nutzer-Wunsch 28.12.2026). Zeile 2: Suche in voller
          Breite (vorforcepte w-full aus eingabeKlasse zwang das frueher auf
          drei Zeilen). */}
      <div className="flex flex-none flex-col gap-2 rounded-2xl border border-line bg-surface p-2.5 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <IconButton label="Früher" icon={ChevronLeft} onClick={() => schritt(-1)} />
          <IconButton label="Später" icon={ChevronRight} onClick={() => schritt(1)} />
          <Button variante="sekundaer" klein onClick={() => { setZeiger(new Date()); setAnsicht("tag"); }}>
            Heute
          </Button>
          <span className="mx-2 text-base font-semibold tracking-tight">{titel}</span>
          <Segmented
            ariaLabel="Kalenderansicht"
            wert={ansicht}
            onWaehle={(w) => setAnsicht(w as typeof ansicht)}
            optionen={[
              { wert: "monat", titel: "Monat" },
              { wert: "woche", titel: "Woche" },
              { wert: "tag", titel: "Tag" },
            ]}
          />
          <span className="flex-1" />
          {ansicht !== "monat" && (
            <div
              className="flex items-center gap-0.5 rounded-xl border border-line bg-surface-soft px-1 py-0.5"
              role="group"
              aria-label="Kalender zoom"
            >
              <IconButton label="Raster verkleinern" icon={Minus} onClick={() => zoom(-8)} />
              <span className="w-14 text-center text-2xs tabular-nums text-muted">{stundenhoehe} px/h</span>
              <IconButton label="Raster vergroessern" icon={Plus} onClick={() => zoom(8)} />
            </div>
          )}
          <Button variante="sekundaer" klein icon={Download} onClick={() => (location.href = "/api/termine/export.ics")}>
            ICS
          </Button>
          {admin && (
            <Button
              variante="sekundaer"
              klein
              icon={RefreshCw}
              onClick={async () => {
                try {
                  const r = await api<{
                    importiert: number;
                    exportiert: number;
                    aktualisiert: number;
                    uebertragen: number;
                    storniert: number;
                  }>("/api/kalender/sync", "POST");
                  toast(
                    `NAS-Sync: ${r.importiert} importiert, ${r.exportiert} exportiert, ` +
                      `${r.aktualisiert} aktualisiert, ${r.uebertragen} übertragen, ${r.storniert} storniert.`,
                  );
                  neuLaden();
                } catch (e) {
                  toast(e instanceof Error ? e.message : "Sync fehlgeschlagen.", true);
                }
              }}
            >
              NAS-Sync
            </Button>
          )}
          {admin && (
            <Button
              klein
              icon={Plus}
              onClick={() => {
                setVorbelegung(null);
                setBearbeitung("neu");
              }}
            >
              Neuer Termin
            </Button>
          )}
        </div>
        <input
          className={cx(eingabeKlasse, "h-9 text-sm")}
          placeholder="Kunde/Titel filtern"
          value={suche}
          onChange={(e) => setSuche(e.target.value)}
        />
      </div>

      {laden ? (
        <Skeleton anzahl={3} hoehe="h-24" />
      ) : ansicht === "monat" ? (
        <MonatAnsicht
          zeiger={zeiger}
          perTag={perTag}
          admin={admin}
          aufTagKlick={tagOderNeu}
          aufVerschieben={verschieben}
        />
      ) : mobil ? (
        <AgendaAnsicht
          tage={ansicht === "woche" ? [addTage(zeiger, -((zeiger.getDay() + 6) % 7)), ...Array.from({ length: 6 }, (_, i) => addTage(zeiger, -((zeiger.getDay() + 6) % 7) + i + 1))] : [zeiger]}
          perTag={perTag}
          admin={admin}
          aufTagKlick={tagOderNeu}
          aufTerminKlick={(t) => setFeldTermin(t)}
          aufVerschieben={verschieben}
        />
      ) : (
        <ZeitAnsicht
          tage={
            ansicht === "woche"
              ? Array.from({ length: 7 }, (_, i) => addTage(zeiger, -((zeiger.getDay() + 6) % 7) + i))
              : [zeiger]
          }
          perTag={perTag}
          admin={admin}
          stundenhoehe={stundenhoehe}
          setZoom={zoom}
          aufTagKlick={(tag) => setTagDialog(tag)}
          aufVerschieben={verschieben}
          aufFreiKlick={(tag, minute) => {
            setVorbelegung({ tag, minute });
            setBearbeitung("neu");
          }}
        />
      )}

      <TagDialog
        tag={tagDialog}
        termine={tagDialog ? (perTag.get(tagDialog) ?? []) : []}
        admin={admin}
        onSchliessen={() => setTagDialog(null)}
        aufBearbeiten={(t) => {
          setTagDialog(null);
          setBearbeitung(t);
        }}
        aufAbsage={setAbsageId}
        aufRechnung={(t) => {
          setTagDialog(null);
          navigate("rechnungen", {
            neu: "1",
            kunde: String(t.kunde_id),
            termin: String(t.id),
            titel: t.titel,
          });
        }}
        aufNeu={() => {
          const tag = tagDialog;
          setTagDialog(null);
          if (tag) {
            setVorbelegung({ tag, minute: 9 * 60 });
            setBearbeitung("neu");
          }
        }}
        onGeaendert={neuLaden}
      />

      <TerminDialog
        bearbeitung={bearbeitung}
        vorbelegung={vorbelegung}
        vorauswahlKunde={vorauswahlKunde}
        kunden={kunden}
        admin={admin}
        onSchliessen={() => {
          setBearbeitung(null);
          setVorbelegung(null);
          setVorauswahlKunde("");
        }}
        onGespeichert={() => {
          setBearbeitung(null);
          setVorbelegung(null);
          setVorauswahlKunde("");
          neuLaden();
        }}
      />

      <FeldSheet
        termin={feldTermin}
        onSchliessen={() => setFeldTermin(null)}
        onGeaendert={neuLaden}
      />

      <BestaetigungsDialog
        offen={absageId !== null}
        titel="Termin absagen?"
        text="Der Termin bleibt erhalten, wird aber als abgesagt markiert und verschwindet aus der Arbeitsliste."
        bestaetigenLabel="Absagen"
        gefahr
        onAbbrechen={() => setAbsageId(null)}
        onBestaetige={async () => {
          if (absageId !== null) {
            try {
              await api(`/api/termine/${absageId}`, "PUT", { status: "ABGESAGT" });
              toast("Termin abgesagt.");
            } catch (e) {
              toast(e instanceof Error ? e.message : "Fehler", true);
            }
          }
          setAbsageId(null);
          neuLaden();
        }}
      />
    </div>
  );
}

/* ---------------------------------------------------------------- Monat */

function MonatAnsicht({
  zeiger,
  perTag,
  admin,
  aufTagKlick,
  aufVerschieben,
}: {
  zeiger: Date;
  perTag: Map<string, Termin[]>;
  admin: boolean;
  aufTagKlick: (tag: string) => void;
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
        <div className="grid h-full grid-cols-7 grid-rows-[repeat(6,minmax(92px,1fr))]">
        {Array.from({ length: 42 }).map((_, i) => {
          const d = addTage(start, i);
          const key = tagSchluessel(d);
          const liste = perTag.get(key) ?? [];
          const imMonat = d.getMonth() === zeiger.getMonth();
          const weekend = d.getDay() === 0 || d.getDay() === 6;
          const chips = liste.slice(0, 3);
          const extra = liste.length - chips.length;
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
                <span
                  className={cx(
                    "flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold",
                    key === heute ? "bg-accent/25 text-accent-ink" : "text-ink-soft",
                  )}
                >
                  {d.getDate()}
                </span>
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
                      aufTagKlick(key);
                    }}
                    className={cx(
                      "flex items-center gap-1 truncate rounded-md border-l-[3px] px-1.5 py-1 text-2xs",
                      t.farbe === "GRUEN" && "border-success bg-success-soft text-ink-soft",
                      t.farbe === "GELB" && "border-amber bg-amber-soft text-ink-soft",
                      t.farbe === "ROT" && "border-danger bg-danger-soft text-ink-soft",
                      t.status !== "OFFEN" && "opacity-55",
                    )}
                    title={`${zeit(t.beginn)} ${t.titel}`}
                  >
                    <span className="tabular-nums">{zeit(t.beginn)}</span>
                    <span className="truncate">{t.titel}</span>
                  </div>
                ))}
                {extra > 0 && (
                  <span className="px-1 text-2xs font-medium text-accent">+{extra} weitere</span>
                )}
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

function ZeitAnsicht({
  tage,
  perTag,
  admin,
  stundenhoehe,
  setZoom,
  aufTagKlick,
  aufVerschieben,
  aufFreiKlick,
}: {
  tage: Date[];
  perTag: Map<string, Termin[]>;
  admin: boolean;
  stundenhoehe: number;
  setZoom: (delta: number) => void;
  aufTagKlick: (tag: string) => void;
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
                  const startMin = start / 60000 - START_STUNDE * 60;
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
                      aufTagKlick(key);
                    }}
                    className={cx(
                      "absolute z-[5] overflow-hidden rounded-md border-l-[3px] px-2 py-1 text-left text-xs",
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
                      {t.kunde_vorname} {t.kunde_nachname}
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

function AgendaAnsicht({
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
                      className="os-spring flex w-full items-center gap-2.5 rounded-2xl border border-line bg-surface-soft px-3 py-2.5 text-left active:scale-[0.98]"
                    >
                      <AmpelDot farbe={t.farbe} />
                      <span className="w-11 flex-none text-xs font-semibold tabular-nums">{zeit(t.beginn)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{t.titel}</span>
                        <span className="block truncate text-2xs text-muted">
                          {t.kunde_vorname} {t.kunde_nachname}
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

function TagDialog({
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
                {t.kunde_vorname} {t.kunde_nachname}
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
                  {t.status === "OFFEN" && t.farbe === "ROT" && (
                    <Button klein icon={Plus} onClick={() => aufRechnung(t)}>
                      Rechnung entwerfen
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Termin-Dialog */

type KundeForm = {
  vorname: string;
  nachname: string;
  strasse: string;
  hsnummer: string;
  plz: string;
  ort: string;
  telefon: string;
  email: string;
};

const LEERE_KUNDE_FORM: KundeForm = {
  vorname: "",
  nachname: "",
  strasse: "",
  hsnummer: "",
  plz: "",
  ort: "",
  telefon: "",
  email: "",
};

/** Pflichtangaben fuer die Neuanlage ueber den Termin — dieselben vier wie
 *  im Kundenmodul (Nutzer-Vorgabe 28.12.2026): Nachname, Strasse, PLZ, Telefon. */
const PFLICHT_KUNDE: ReadonlyArray<[keyof KundeForm, string]> = [
  ["nachname", "Nachname"],
  ["strasse", "Straße"],
  ["plz", "PLZ"],
  ["telefon", "Telefon"],
];

/** Kundenwerte in das Kontakt-Formuebernehmen (leer => Null-Form). */
function kontaktAusKunde(k: Kunde | null): KundeForm {
  return k
    ? {
        vorname: k.vorname ?? "",
        nachname: k.nachname ?? "",
        strasse: k.strasse ?? "",
        hsnummer: k.hsnummer ?? "",
        plz: k.plz ?? "",
        ort: k.ort ?? "",
        telefon: k.telefon ?? "",
        email: k.email ?? "",
      }
    : { ...LEERE_KUNDE_FORM };
}

function adresseAusKunde(k: Kunde | null): string {
  if (!k) return "";
  const strasse = [k.strasse, k.hsnummer].filter(Boolean).join(" ");
  const plzOrt = [k.plz, k.ort].filter(Boolean).join(" ");
  return [strasse, plzOrt].filter(Boolean).join(", ");
}

function TerminDialog({
  bearbeitung,
  vorbelegung,
  vorauswahlKunde,
  kunden,
  admin,
  onSchliessen,
  onGespeichert,
}: {
  bearbeitung: Termin | "neu" | null;
  vorbelegung: { tag: string; minute: number } | null;
  vorauswahlKunde: string;
  kunden: Kunde[];
  admin: boolean;
  onSchliessen: () => void;
  onGespeichert: () => void;
}) {
  const toast = useToast();
  const istNeu = bearbeitung === "neu";
  const t = istNeu ? null : bearbeitung;

  const [kontakt, setKontakt] = useState<KundeForm>(LEERE_KUNDE_FORM);
  // Gewaehlter Kunde (null = keine Auswahl => Neuanlage-Fallback). Die Kontakt-
  // Felder sind gleichzeitig die Suche (wie im Kundenmodul): jedes ausgefuellte
  // Feld filtert live; Treffer erscheinen unter den Feldern zum Uebernehmen.
  const [auswahl, setAuswahl] = useState<Kunde | null>(null);
  // True, sobald ein Kundefeld nach der Auswahl von Hand geaendert wurde —
  // dann wird beim Speichern der kunde-Block gesendet (Backend findet oder
  // legt den Kunden aus den Angaben), nicht mehr die nackte kundeId.
  const [kontaktBeruehrt, setKontaktBeruehrt] = useState(false);
  const [ergebnisse, setErgebnisse] = useState<Kunde[]>([]);
  const [titel, setTitel] = useState("");
  const [beginn, setBeginn] = useState("");
  const [ende, setEnde] = useState("");
  const [ort, setOrt] = useState("");
  const [beschreibung, setBeschreibung] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [lade, setLade] = useState(false);

  /** Kunden uebernehmen: Felder fuellen + Auswahl merken. */
  const kundeWaehlen = (k: Kunde | null) => {
    setKontakt(kontaktAusKunde(k));
    setAuswahl(k);
    setKontaktBeruehrt(false);
    if (k) setOrt(adresseAusKunde(k));
    setErgebnisse([]);
  };

  useEffect(() => {
    setFehler(null);
    setErgebnisse([]);
    setAuswahl(null);
    setKontaktBeruehrt(false);
    if (t) {
      setTitel(t.titel);
      setBeginn(String(t.beginn).slice(0, 16));
      setEnde(String(t.ende).slice(0, 16));
      setOrt(t.ort_adresse ?? "");
      setBeschreibung(t.beschreibung ?? "");
      const kunde = kunden.find((k) => String(k.id) === String(t.kunde_id));
      setKontakt(kontaktAusKunde(kunde ?? null));
      setAuswahl(kunde ?? null);
    } else {
      const heute = new Date();
      const std = vorbelegung ? vorbelegung.minute : 9 * 60;
      setKontakt(LEERE_KUNDE_FORM);
      setTitel("");
      setBeginn(`${vorbelegung?.tag ?? tagSchluessel(heute)}T${String(Math.floor(std / 60)).padStart(2, "0")}:${String(std % 60).padStart(2, "0")}`);
      setEnde(`${vorbelegung?.tag ?? tagSchluessel(heute)}T${String(Math.floor((std + 60) / 60)).padStart(2, "0")}:${String((std + 60) % 60).padStart(2, "0")}`);
      setOrt("");
      setBeschreibung("");
      // Deep-Link #termine?kunde=…: den vorausgewaehlten Kunden uebernehmen.
      // Die Kundenliste kann noch laden — sie steht hier als Abhaengigkeit,
      // damit die Auswahl nachgereicht wird, sobald die Daten da sind.
      if (vorauswahlKunde) {
        const k = kunden.find((x) => String(x.id) === String(vorauswahlKunde));
        if (k) kundeWaehlen(k);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bearbeitung, vorbelegung, vorauswahlKunde, kunden]);

  // Felder sind die Suche (wie im Kundenmodul — "eine Maske, zwei Zwecke"):
  // jedes ausgefuellte Kontakt-Feld filtert serverseitig (UND-Verknuepfung,
  // wie /api/kunden). Pausiert, solange eine unveraenderte Auswahl steht:
  // die Felder zeigen dann die Kundendaten selbst, es gibt nichts zu filtern.
  const kontaktAbgewartet = useDebounced(kontakt, 300);
  useEffect(() => {
    if (auswahl !== null && !kontaktBeruehrt) {
      setErgebnisse([]);
      return;
    }
    // Live leer => nichts zu suchen (faengt auch den alten abgewarteten Wert
    // beim Wieder-Oeffnen des Dialogs ab, bevor die Entprellung nachzieht).
    if (Object.values(kontakt).every((v) => !v.trim())) {
      setErgebnisse([]);
      return;
    }
    const Zuordnung: Array<[keyof KundeForm, string]> = [
      ["nachname", "name"],
      ["vorname", "vorname"],
      ["strasse", "strasse"],
      ["hsnummer", "hsnummer"],
      ["plz", "plz"],
      ["ort", "ort"],
      ["telefon", "telefon"],
      ["email", "email"],
    ];
    const qs = new URLSearchParams();
    let irgendwas = false;
    for (const [feld, param] of Zuordnung) {
      const wert = kontaktAbgewartet[feld].trim();
      if (!wert) continue;
      qs.set(param, wert);
      irgendwas = true;
    }
    if (!irgendwas) {
      setErgebnisse([]);
      return;
    }
    let aktiv = true;
    api<Kunde[]>(`/api/kunden?${qs.toString()}`)
      .then((liste) => {
        if (aktiv) setErgebnisse(liste.slice(0, 20));
      })
      .catch(() => {
        if (aktiv) setErgebnisse([]);
      });
    return () => {
      aktiv = false;
    };
  }, [kontaktAbgewartet, kontakt, auswahl, kontaktBeruehrt]);

  /** Kundefeld aendern (auch aus dem PLZ/Ort-Autofill-Paar). */
  const setzeKontakt = (feld: keyof KundeForm, wert: string) => {
    setKontaktBeruehrt(true);
    const neu = { ...kontakt, [feld]: wert };
    setKontakt(neu);
    // Termin-Adresse aus Strasse + Nr. + PLZ + Ort ableiten.
    const strasse = [neu.strasse, neu.hsnummer].filter(Boolean).join(" ");
    const plzOrt = [neu.plz, neu.ort].filter(Boolean).join(" ");
    setOrt([strasse, plzOrt].filter(Boolean).join(", "));
  };

  /** Auswahl aufheben: Felder bleiben stehen — das Backend findet ueber die
   *  Angaben ggf. denselben Kunden, es entsteht kein Duplikat. */
  const kundeAbwaehlen = () => {
    setAuswahl(null);
    setKontaktBeruehrt(false);
  };

  // Suche laeuft nur ohne unveraenderte Auswahl — danach richtet sich die
  // Hinweis-Logik (Trefferliste oder "wird neu angelegt").
  const sucheAktiv = (auswahl === null || kontaktBeruehrt) &&
    Object.values(kontakt).some((v) => v.trim().length > 0);

  if (!bearbeitung) return null;

  const speichern = async () => {
    setLade(true);
    setFehler(null);
    try {
      if (!titel.trim()) {
        setFehler("Bitte einen Titel eingeben.");
        return;
      }
      const basis = { titel: titel.trim(), beschreibung, beginn, ende, ortAdresse: ort };

      if (istNeu) {
        // Kunde-Zuordnung: Auswahl aus der Trefferliste (unveraendert) =>
        // kundeId. Sonst => kunde-Block mit den eingegebenen Angaben; das
        // Backend findet den Kunden (Telefon/Name+Adresse) oder legt ihn an
        // — eine Eingabe, keine doppelte Arbeit im Kundenmodul.
        if (auswahl === null || kontaktBeruehrt) {
          // Neueingabe: dieselben Pflichtangaben wie im Kundenmodul.
          const fehlend = PFLICHT_KUNDE.filter(([k]) => kontakt[k].trim().length === 0).map(
            ([, label]) => label,
          );
          if (fehlend.length > 0) {
            setFehler(`Bitte zuerst ausfüllen: ${fehlend.join(", ")}.`);
            return;
          }
        }
        const body =
          auswahl !== null && !kontaktBeruehrt
            ? { ...basis, kundeId: auswahl.id }
            : {
                ...basis,
                kunde: {
                  vorname: kontakt.vorname.trim(),
                  nachname: kontakt.nachname.trim(),
                  strasse: kontakt.strasse.trim(),
                  hsnummer: kontakt.hsnummer.trim(),
                  plz: kontakt.plz.trim(),
                  ort: kontakt.ort.trim(),
                  telefon: kontakt.telefon.trim(),
                  email: kontakt.email.trim(),
                },
              };
        const res = await api<{ id: number; kundeId: number; kundeNeu: boolean; kundeNummer?: string }>(
          "/api/termine",
          "POST",
          body,
        );
        toast(
          res.kundeNeu
            ? `Termin angelegt — Kunde ${res.kundeNummer ?? ""} wurde dabei neu angelegt.`
            : "Termin angelegt.",
        );
      } else {
        // Bearbeitung: Kunde darf hier umgebucht werden (kundeId), die
        // Kundendaten selbst bleiben im Kundenmodul.
        await api(`/api/termine/${t!.id}`, "PUT", {
          ...basis,
          kundeId: auswahl?.id ?? t!.kunde_id,
        });
        toast("Termin aktualisiert.");
      }
      onGespeichert();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Speichern fehlgeschlagen.");
    } finally {
      setLade(false);
    }
  };

  return (
    <Dialog offen onSchliessen={onSchliessen} titel={istNeu ? "Neuer Termin" : "Termin bearbeiten"} breite="sm:max-w-lg">
      <div className="flex flex-col gap-5">
        {fehler && (
          <div className="rounded-lg border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger">
            {fehler}
          </div>
        )}

        {/* Ueberommener Kunde (nur beim Anlegen): Auswahl = exakte Zuordnung;
            geaenderte Angaben gehen als kunde-Block ans Backend (findet oder
            legt den Kunden an — kein Duplikat, keine doppelte Eingabe). */}
        {istNeu && auswahl !== null && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-soft px-3 py-2 text-sm">
            {kontaktBeruehrt ? (
              <>
                <span className="text-muted">
                  Eigene Angaben — beim Speichern wird der Kunde ueber diese Angaben gefunden oder neu angelegt.
                </span>
                <button
                  type="button"
                  className="font-medium text-accent underline-offset-2 hover:underline"
                  onClick={() => setKontaktBeruehrt(false)}
                >
                  Auswahl zurückholen
                </button>
              </>
            ) : (
              <>
                <span className="text-muted">Kunde:</span>
                <span className="font-medium text-ink">
                  {auswahl ? `${auswahl.vorname} ${auswahl.nachname}` : "—"}
                  {auswahl?.nummer ? ` (${auswahl.nummer})` : ""}
                </span>
                <button
                  type="button"
                  className="font-medium text-accent underline-offset-2 hover:underline"
                  onClick={kundeAbwaehlen}
                >
                  Abwählen
                </button>
              </>
            )}
          </div>
        )}

        {/* Kontaktdaten — dieselben Felder, Breiten und Pflichtangaben wie im
            Kundenmodul (Nachname/Vorname, Strasse/Nr., PLZ/Ort mit
            Autoverstaendigung, Telefon/E-Mail). */}
        <div className="flex flex-wrap gap-4">
          <Feld label="Nachname" className="flex-1">
            <input className={eingabeKlasse} value={kontakt.nachname} onChange={(e) => setzeKontakt("nachname", e.target.value)} />
          </Feld>
          <Feld label="Vorname" className="flex-1">
            <input className={eingabeKlasse} value={kontakt.vorname} onChange={(e) => setzeKontakt("vorname", e.target.value)} />
          </Feld>
        </div>
        <div className="flex flex-wrap gap-4">
          <Feld label="Straße" className="flex-1">
            <input className={eingabeKlasse} value={kontakt.strasse} onChange={(e) => setzeKontakt("strasse", e.target.value)} />
          </Feld>
          <Feld label="Nr." className="w-20">
            <input className={eingabeKlasse} maxLength={20} value={kontakt.hsnummer} onChange={(e) => setzeKontakt("hsnummer", e.target.value)} />
          </Feld>
        </div>
        <div className="flex flex-wrap gap-4">
          <PlzAutofill
            plz={kontakt.plz}
            ort={kontakt.ort}
            setze={(feld, wert) => setzeKontakt(feld, wert)}
            plzKlasse="w-24"
            ortKlasse="flex-1"
          />
        </div>
        <div className="flex flex-wrap gap-4">
          <Feld label="Telefon" className="w-56">
            <input className={eingabeKlasse} inputMode="tel" maxLength={20} value={kontakt.telefon} onChange={(e) => setzeKontakt("telefon", e.target.value)} />
          </Feld>
          <Feld label="E-Mail" className="flex-1">
            <input className={eingabeKlasse} type="email" value={kontakt.email} onChange={(e) => setzeKontakt("email", e.target.value)} />
          </Feld>
        </div>

        {/* Trefferliste: jedes Kontakt-Feld sucht live (wie im Kundenmodul —
            "Ziegelstr" in der Strasse zeigt alle Bewohner dieser Strasse,
            zusaetzlich "Müller" im Nachname grenzt ein). Klick uebernimmt den
            Kunden; kein Treffer => beim Speichern wird ein neuer Kunde
            angelegt (das Backend findet oder legt ueber die Angaben an). */}
        {(ergebnisse.length > 0 || sucheAktiv) && (
          <div className="rounded-lg border border-line bg-surface-soft p-2">
            {ergebnisse.length > 0 ? (
              <>
                <p className="px-1 pb-1 text-2xs text-muted">
                  {ergebnisse.length} Treffer — Klick zum Uebernehmen:
                </p>
                <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                  {ergebnisse.map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      onClick={() => kundeWaehlen(k)}
                      className="rounded-lg border border-line bg-surface px-3 py-2 text-left transition-colors hover:bg-surface-soft"
                    >
                      <span className="block truncate text-sm font-medium text-ink">
                        {[k.vorname, k.nachname].filter(Boolean).join(" ")}
                        {k.nummer ? ` (${k.nummer})` : ""}
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {[k.strasse, k.hsnummer].filter(Boolean).join(" ")}
                        {k.plz || k.ort ? ` · ${[k.plz, k.ort].filter(Boolean).join(" ")}` : ""}
                        {k.telefon ? ` · ${k.telefon}` : ""}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p className="px-1 py-1 text-sm text-muted">
                Kein Kunde mit diesen Angaben — beim Speichern wird ein neuer Kunde angelegt.
              </p>
            )}
          </div>
        )}

        {/* Termin-Details */}
        <div className="flex flex-col gap-4">
          <Feld label="Titel" className="w-full">
            <input className={eingabeKlasse} value={titel} onChange={(e) => setTitel(e.target.value)} />
          </Feld>
          <div className="flex flex-wrap gap-4">
            <Feld label="Beginn" className="flex-1 min-w-0">
              <input type="datetime-local" className={eingabeKlasse} value={beginn} onChange={(e) => setBeginn(e.target.value)} />
            </Feld>
            <Feld label="Ende" className="flex-1 min-w-0">
              <input type="datetime-local" className={eingabeKlasse} value={ende} onChange={(e) => setEnde(e.target.value)} />
            </Feld>
          </div>
          <Feld label="Beschreibung" className="w-full">
            <textarea className={cx(eingabeKlasse, "min-h-24")} value={beschreibung} onChange={(e) => setBeschreibung(e.target.value)} />
          </Feld>
        </div>

        {/* Buttons */}
        <div className="flex justify-end gap-3 pt-2">
          <Button variante="sekundaer" onClick={onSchliessen}>
            Abbrechen
          </Button>
          <Button lade={lade} onClick={speichern}>
            Speichern
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function useMobil(): boolean {
  const [mobil, setMobil] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const onChange = () => setMobil(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return mobil;
}
