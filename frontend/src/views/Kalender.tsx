/** Kalender — Monat/Woche/Tag mit Zeitachse, Ampel-Chips, Drag&Drop, Tages-Dialog. */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Minus, Plus, RefreshCw } from "lucide-react";
import { api } from "../api";
import { navigate, useRoute } from "../router";
import { tagSchluessel } from "../format";
import { BestaetigungsDialog, Button, IconButton, Segmented, Skeleton, cx, eingabeKlasse, useToast } from "../ui";
import type { AnsichtProps, Kunde, Termin } from "./types";
import { FeldSheet } from "./Feld";
import { STUNDEN_HOEHE_DEFAULT, ZOOM_MIN, ZOOM_MAX, addTage } from "./kalender/zeit";
import { MonatAnsicht, ZeitAnsicht, AgendaAnsicht, TagDialog } from "./kalender/Ansicht";
import { TerminDialog } from "./kalender/TerminDialog";

// Kalender-Zeitraum: die ruhigen Frueh- und spaeten Stunden weggeschnitten
// (Nutzer-Wunsch 28.12.2026: "von 8 bis 20 gehen lassen, oben und unten
// abschneiden").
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

  // Tages-Dialog (Deep-Link #termine?tag=…) — nur einmal je Tag öffnen,
  // sonst springt der Dialog bei jedem Hash-Change wieder auf.
  const [tagDialog, setTagDialog] = useState<string | null>(null);
  const letzterTagRef = useRef<string>("");
  useEffect(() => {
    const tag = route.query.get("tag");
    if (tag && tag !== letzterTagRef.current) {
      letzterTagRef.current = tag;
      setTagDialog(tag);
    }
  }, [route.query]);

  // Deep-Link #termine?kunde=… → Neuen-Termin-Dialog mit vorbelegtem Kunden öffnen.
  // Nur einmal je Kunden-ID, sonst öffnet sich der Dialog nach dem Speichern erneut.
  const [vorauswahlKunde, setVorauswahlKunde] = useState("");
  const letzterKundeRef = useRef<string>("");
  useEffect(() => {
    const kId = query.get("kunde");
    if (kId && kId !== letzterKundeRef.current) {
      letzterKundeRef.current = kId;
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
  useEffect(neuLaden, [von, bis, toast]);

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
      if (ansicht === "monat") {
        k.setDate(1);
        k.setMonth(k.getMonth() + richtung);
      }
      else if (ansicht === "woche") k.setDate(k.getDate() + 7 * richtung);
      else k.setDate(k.getDate() + richtung);
      return k;
    });
  };

  // Klick-Semantik (Nutzer-Wunsch 01.01.2027): Klick auf einen Tag => Neuer-
  // Termin-Dialog mit diesem Tag (09:00) vorbelegt. Klick auf einen Termin =>
  // Bearbeitung genau dieses Termins. Klick auf die Tagesnummer => Tagesliste.
  // Ohne ADMIN-Recht: Tag => Tagesliste, Termin => Feld-Sheet.
  const tagNeu = (tag: string) => {
    setVorbelegung({ tag, minute: 9 * 60 });
    setBearbeitung("neu");
  };
  const tagOderNeu = (tag: string) => {
    if (admin) tagNeu(tag);
    else setTagDialog(tag);
  };
  const terminKlick = (t: Termin) => {
    if (admin) setBearbeitung(t);
    else setFeldTermin(t);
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
          aufTerminKlick={terminKlick}
          aufTagListe={(tag) => setTagDialog(tag)}
          aufVerschieben={verschieben}
        />
      ) : mobil ? (
        <AgendaAnsicht
          tage={ansicht === "woche" ? [addTage(zeiger, -((zeiger.getDay() + 6) % 7)), ...Array.from({ length: 6 }, (_, i) => addTage(zeiger, -((zeiger.getDay() + 6) % 7) + i + 1))] : [zeiger]}
          perTag={perTag}
          admin={admin}
          aufTagKlick={tagOderNeu}
          aufTerminKlick={terminKlick}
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
          aufTagKlick={tagOderNeu}
          aufTerminKlick={terminKlick}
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

/* ---------------------------------------------------------------- Termin-Dialog */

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
