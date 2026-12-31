/**
 * Lager — eine Maske, zwei Zwecke (Nutzer-Wunsch 29.12.2026, wie Kunden):
 * Die Felder links filtern live serverseitig über die GESAMTE Datenbank
 * (UND-Verknüpfung) und sind gleichzeitig die Eingabefelder für "Neuer
 * Artikel" — der Knopf legt den Artikel direkt aus diesen Feldern an (ohne
 * Popup; Pflicht: SKU, Bezeichnung, Verkaufspreis). Rechts die Artikel- bzw.
 * Suchergebnisse; ein Klick füllt die Maske zum Bearbeiten — "Artikel
 * updaten" speichert, "Bewegung buchen"/"Historie"/"Archivieren" arbeiten am
 * gewählten Artikel. Der Bestand ist der kumulierte Stand aller Bewegungen
 * (GoBD, append-only); Bestandsabzug beim Kassen-Verkauf passiert automatisch.
 */
import { useEffect, useState } from "react";
import {
  Archive,
  ArrowLeftRight,
  Boxes,
  History,
  Plus,
  RefreshCw,
  Save,
} from "lucide-react";
import { api } from "../api";
import { datum, money, zeit, parseDeutschZahl } from "../format";
import {
  Button,
  Dialog,
  Feld,
  Leerzustand,
  Skeleton,
  cx,
  eingabeKlasse,
  useDebounced,
  useToast,
} from "../ui";
import type { AnsichtProps } from "./types";

interface Artikel {
  id: number;
  sku: string;
  bezeichnung: string;
  beschreibung: string;
  kategori: string;
  lieferant: string;
  verkaufspreis: number;
  ust_satz: number;
  ek_preis: number;
  uvp_preis: number;
  bestand: number;
  mindestbestand: number;
  aktiv: number;
  erstellt_am: string;
  geaendert_am: string | null;
}

interface Bewegung {
  id: number;
  artikel_id: number;
  typ: "EINGANG" | "AUSGANG" | "KORREKTUR";
  menge: number;
  grund: string;
  referenz_typ: string;
  referenz_id: number | null;
  notiz: string;
  benutzer: string;
  erstellt_am: string;
}

const BEWEGUNG_TITEL: Record<Bewegung["typ"], string> = {
  EINGANG: "Eingang",
  AUSGANG: "Ausgang",
  KORREKTUR: "Korrektur",
};

/** Eingabefeld ("40", "40,5") -> Zahl; leer/ungueltig -> 0. */
function zahl(wert: string): number {
  const n = parseDeutschZahl(wert);
  return Number.isFinite(n) ? n : 0;
}

/** Die Felder der Maske — gleichzeitig Suchfilter UND Eingabefelder für
 *  "Neuer Artikel". Leere Werte grounden die Suche nicht. */
type Suchfelder = {
  sku: string;
  bezeichnung: string;
  kategori: string;
  vk: string;
  ek: string;
  uvp: string;
  ust: string;
  ist: string;
  min: string;
  lieferant: string;
  beschreibung: string;
};

const LEERE_FELDER: Suchfelder = {
  sku: "",
  bezeichnung: "",
  kategori: "",
  vk: "",
  ek: "",
  uvp: "",
  ust: "19",
  ist: "",
  min: "",
  lieferant: "",
  beschreibung: "",
};

type FeldDef = {
  key: keyof Suchfelder;
  label: string;
  typ?: string;
  maxLaenge?: number;
  inputMode?: "numeric";
  optionen?: ReadonlyArray<{ wert: string; label: string }>;
  multiline?: boolean;
  breite: string;
};

/** Die Felder, Zeile für Zeile angeordnet (linke Hälfte) — Anordnung nach
 *  Nutzer-Wunsch 29.12.2026: Zeile 1 SKU/Bezeichnung/Kategorie, Zeile 2
 *  VK/EK/UVP, Zeile 3 USt (fest 19 %)/Mindestbestand/Lieferant, Zeile 4 das
 *  große Beschreibungsfeld. */
const SUCHZEILEN: FeldDef[][] = [
  [
    { key: "sku", label: "SKU / Artikelnummer", maxLaenge: 40, breite: "w-40" },
    { key: "bezeichnung", label: "Bezeichnung", maxLaenge: 200, breite: "flex-1" },
    { key: "kategori", label: "Kategorie", maxLaenge: 100, breite: "flex-1" },
  ],
  [
    { key: "vk", label: "VK netto €", inputMode: "numeric", breite: "w-28" },
    { key: "ek", label: "Einkaufspreis (EK) €", inputMode: "numeric", breite: "w-28" },
    { key: "uvp", label: "UVP €", inputMode: "numeric", breite: "w-28" },
  ],
  [
    { key: "ust", label: "USt-Satz (fest)", breite: "w-24" },
    { key: "ist", label: "IST Bestand", inputMode: "numeric", breite: "w-24" },
    { key: "min", label: "Sollbestand", inputMode: "numeric", breite: "w-24" },
    { key: "lieferant", label: "Lieferant", maxLaenge: 200, breite: "flex-1" },
  ],
  [{ key: "beschreibung", label: "Beschreibung", maxLaenge: 1000, multiline: true, breite: "w-full" }],
];

const ALLE_FELDER: FeldDef[] = SUCHZEILEN.flat();

/** Pflichtangaben fuer die Neuanlage: SKU, Bezeichnung, Verkaufspreis. */
const PFLICHT_FELDER: ReadonlyArray<[keyof Suchfelder, string]> = [
  ["sku", "SKU"],
  ["bezeichnung", "Bezeichnung"],
  ["vk", "Verkaufspreis"],
];

export default function LagerView({ admin, query }: AnsichtProps) {
  const toast = useToast();
  // Startfeld aus ?q= vorbelegen (Globale Suche kann hierher verweisen).
  const [felder, setFelder] = useState<Suchfelder>(() => ({
    ...LEERE_FELDER,
    bezeichnung: query.get("q") ?? "",
  }));
  const felderAbgewartet = useDebounced(felder, 300);

  const [artikeln, setArtikeln] = useState<Artikel[] | null>(null);
  const [auswahl, setAuswahl] = useState<Artikel | null>(null);
  const [laden, setLaden] = useState(true);
  const [aktualisierung, setAktualisierung] = useState(0);
  const [speicherLaeuft, setSpeicherLaeuft] = useState(false);

  // Bewegung buchen
  const [bewegungArtikel, setBewegungArtikel] = useState<Artikel | null>(null);
  const [bTyp, setBTyp] = useState<Bewegung["typ"]>("EINGANG");
  const [bMenge, setBMenge] = useState("");
  const [bGrund, setBGrund] = useState("");
  const [bNotiz, setBNotiz] = useState("");
  const [buchungLaeuft, setBuchungLaeuft] = useState(false);

  // Historie
  const [historieArtikel, setHistorieArtikel] = useState<Artikel | null>(null);
  const [historie, setHistorie] = useState<Bewegung[] | null>(null);

  const [bestellungen, setBestellungen] = useState<Array<{ id: number; lieferant: string; status: string; positionen: number; gesamt_menge: number; erstellt_am: string }>>([]);
  const ladeBestellungen = () => api<Array<{ id: number; lieferant: string; status: string; positionen: number; gesamt_menge: number; erstellt_am: string }>>("/api/lager/bestellungen").then(setBestellungen).catch(() => {});
  useEffect(() => { ladeBestellungen(); }, []);
  const autoNachbestellen = async () => {
    try { const r = await api<{ erstellt: number }>("/api/lager/bestellungen/auto", "POST"); toast(r.erstellt ? `${r.erstellt} Bestellung(en) erstellt.` : "Keine Artikel unter Mindestbestand.", r.erstellt ? undefined : true); await ladeBestellungen(); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), true); }
  };
  const eingang = async (id: number) => {
    try { await api(`/api/lager/bestellungen/${id}/eingang`, "POST"); toast("Eingang gebucht — Bestand erhöht."); await ladeBestellungen(); setAktualisierung((n) => n + 1); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), true); }
  };

  // Server-Suche: bei jeder Feldaenderung (entprellt). Bearbeitungsmodus
  // pausiert die Suche, damit die Liste beim Editieren stabil bleibt.
  useEffect(() => {
    if (auswahl) return;
    const qs = new URLSearchParams();
    for (const f of ALLE_FELDER) {
      const wert = felderAbgewartet[f.key].trim();
      if (!wert) continue;
      if (f.key === "vk") qs.set("vkVon", String(zahl(wert)));
      else if (f.key === "ek") qs.set("ekVon", String(zahl(wert)));
      else if (f.key === "uvp") qs.set("uvpVon", String(zahl(wert)));
      else if (f.key === "min") qs.set("minVon", String(zahl(wert)));
      else if (f.key === "ist") qs.set("istVon", String(zahl(wert)));
      else if (f.key === "ust") continue;
      else qs.set(f.key, wert);
    }
    let lebt = true;
    setLaden(true);
    api<Artikel[]>(`/api/lager/artikel${qs.toString() ? `?${qs.toString()}` : ""}`)
      .then((a) => {
        if (lebt) setArtikeln(a);
      })
      .catch((e) => {
        if (lebt) {
          setArtikeln([]);
          toast(e instanceof Error ? e.message : "Suche fehlgeschlagen.", true);
        }
      })
      .finally(() => {
        if (lebt) setLaden(false);
      });
    return () => {
      lebt = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [felderAbgewartet, aktualisierung, auswahl]);

  const gesetzt = Object.values(felderAbgewartet).some((v) => v.trim().length > 0);

  const setzen = (key: keyof Suchfelder, wert: string) => setFelder((f) => ({ ...f, [key]: wert }));

  const zuruecksetzen = () => {
    setFelder(LEERE_FELDER);
    setAuswahl(null);
  };

  /** Klick auf einen Treffer: Daten in die Maske schreiben (Bearbeiten). */
  const artikelWaehle = (a: Artikel) => {
    setAuswahl(a);
    setFelder({
      ...LEERE_FELDER,
      sku: a.sku,
      bezeichnung: a.bezeichnung,
      kategori: a.kategori ?? "",
      vk: String(a.verkaufspreis),
      ek: a.ek_preis > 0 ? String(a.ek_preis) : "",
      uvp: a.uvp_preis > 0 ? String(a.uvp_preis) : "",
      ust: String(a.ust_satz),
      ist: a.bestand > 0 ? String(a.bestand) : "",
      min: a.mindestbestand > 0 ? String(a.mindestbestand) : "",
      lieferant: a.lieferant ?? "",
      beschreibung: a.beschreibung ?? "",
    });
  };

  /** Feldwerte -> API-Payload (fuer Neuanlage und Update). USt fest 19 %. */
  const payloadAusFeldern = () => ({
    sku: felder.sku.trim(),
    bezeichnung: felder.bezeichnung.trim(),
    beschreibung: felder.beschreibung.trim(),
    kategori: felder.kategori.trim(),
    lieferant: felder.lieferant.trim(),
    verkaufspreis: zahl(felder.vk),
    ustSatz: 19 as 0 | 5 | 7 | 19,
    ekPreis: zahl(felder.ek),
    uvpPreis: zahl(felder.uvp),
    mindestbestand: zahl(felder.min),
    bestand: zahl(felder.ist),
  });

  /** "Neuer Artikel" ohne Popup: legt den Artikel direkt aus den Feldern an. */
  const neuenArtikel = async () => {
    const fehlend = PFLICHT_FELDER.filter(([k]) => felder[k].trim().length === 0).map(([, label]) => label);
    if (fehlend.length > 0) {
      toast(`Bitte zuerst ausfüllen: ${fehlend.join(", ")}.`, true);
      return;
    }
    setSpeicherLaeuft(true);
    try {
      const a = await api<{ id: number }>("/api/lager/artikel", "POST", payloadAusFeldern());
      toast(`Artikel "${felder.bezeichnung.trim()}" angelegt (ID ${a.id}).`);
      setAuswahl(null);
      setAktualisierung((n) => n + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Anlegen fehlgeschlagen.", true);
    } finally {
      setSpeicherLaeuft(false);
    }
  };

  /** "Artikel updaten": speichert die geaenderten Feldwerte des gewaehlten
   *  Artikels (PUT /api/lager/artikel/:id); Liste wird lokal nachgezogen. */
  const artikelUpdaten = async () => {
    if (!auswahl) return;
    setSpeicherLaeuft(true);
    try {
      await api(`/api/lager/artikel/${auswahl.id}`, "PUT", payloadAusFeldern());
      toast(`Artikel ${auswahl.sku} aktualisiert.`);
      const d = payloadAusFeldern();
      const merged: Partial<Artikel> = {
        sku: d.sku,
        bezeichnung: d.bezeichnung,
        beschreibung: d.beschreibung,
        kategori: d.kategori,
        lieferant: d.lieferant,
        verkaufspreis: d.verkaufspreis,
        ust_satz: d.ustSatz,
        ek_preis: d.ekPreis,
        uvp_preis: d.uvpPreis,
        mindestbestand: d.mindestbestand,
        bestand: d.bestand,
      };
      setAuswahl((a) => (a && a.id === auswahl.id ? { ...a, ...merged } : a));
      setArtikeln((liste) => (liste ? liste.map((x) => (x.id === auswahl.id ? { ...x, ...merged } : x)) : liste));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Aktualisieren fehlgeschlagen.", true);
    } finally {
      setSpeicherLaeuft(false);
    }
  };

  const archivieren = async (a: Artikel) => {
    try {
      await api(`/api/lager/artikel/${a.id}`, "PUT", { aktiv: 0 });
      toast(`"${a.bezeichnung}" archiviert.`);
      setAuswahl((x) => (x && x.id === a.id ? { ...x, aktiv: 0 } : x));
      setArtikeln((liste) => (liste ? liste.map((x) => (x.id === a.id ? { ...x, aktiv: 0 } : x)) : liste));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Archivieren fehlgeschlagen.", true);
    }
  };

  function oeffneBewegung(a: Artikel) {
    setBewegungArtikel(a);
    setBTyp("EINGANG");
    setBMenge("");
    setBGrund("");
    setBNotiz("");
  }

  async function bucheBewegung() {
    if (!bewegungArtikel) return;
    if (!bMenge.trim() || zahl(bMenge) <= 0) {
      toast("Menge erforderlich (größer 0).", true);
      return;
    }
    setBuchungLaeuft(true);
    try {
      const r = await api<{ id: number; bestand: number }>("/api/lager/bewegung", "POST", {
        artikel_id: bewegungArtikel.id,
        typ: bTyp,
        menge: zahl(bMenge),
        grund: bGrund.trim(),
        notiz: bNotiz.trim(),
      });
      toast(`${BEWEGUNG_TITEL[bTyp]} gebucht — neuer Bestand: ${r.bestand}.`);
      setBewegungArtikel(null);
      setArtikeln((liste) =>
        liste
          ? liste.map((x) => (x.id === bewegungArtikel.id ? { ...x, bestand: r.bestand } : x))
          : liste,
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : "Buchen fehlgeschlagen.", true);
    } finally {
      setBuchungLaeuft(false);
    }
  }

  function oeffneHistorie(a: Artikel) {
    setHistorieArtikel(a);
    setHistorie(null);
    api<Bewegung[]>(`/api/lager/artikel/${a.id}/bewegungen`)
      .then(setHistorie)
      .catch((e) => {
        setHistorie([]);
        toast(e instanceof Error ? e.message : "Historie fehlgeschlagen.", true);
      });
  }

  return (
    <div className="flex h-[calc(100vh-6.5rem)] min-h-[480px] flex-col gap-3">
      {/* Eine Maske, zwei Zwecke, geteilt in links (Eingabefelder) und rechts
          (Artikel / Suchergebnisse) — wie beim Kunden-Modul. */}
      <section className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-card md:grid-cols-2 md:divide-x md:divide-y-0">
        {/* ---- Links: Knöpfe oben, darunter die Eingabefelder ---- */}
        <div className="flex min-h-0 flex-col overflow-hidden">
          <div className="flex-none border-b border-line px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button icon={Plus} lade={speicherLaeuft} onClick={neuenArtikel}>
                Neuer Artikel
              </Button>
              <Button klein variante="sekundaer" icon={RefreshCw} onClick={zuruecksetzen} disabled={!gesetzt && !auswahl}>
                Felder zurücksetzen
              </Button>
              {auswahl && (
                <>
                  <Button icon={Save} lade={speicherLaeuft} onClick={artikelUpdaten}>
                    Artikel updaten
                  </Button>
                  <Button klein variante="sekundaer" icon={ArrowLeftRight} onClick={() => oeffneBewegung(auswahl)}>
                    Bewegung buchen
                  </Button>
                  <Button klein variante="sekundaer" icon={History} onClick={() => oeffneHistorie(auswahl)}>
                    Historie
                  </Button>
                  {auswahl.aktiv === 1 && (
                    <Button klein variante="sekundaer" icon={Archive} onClick={() => archivieren(auswahl)}>
                      Archivieren
                    </Button>
                  )}
                </>
              )}
            </div>
            <p className="mt-2 text-[12.5px] text-muted">
              Jedes ausgefüllte Feld filtert die gesamte Datenbank (UND-Verknüpfung;
              Preise, Bestände und Sollbestand filtern als Untergrenze). Klick auf einen
              Treffer rechts füllt die Felder zum Bearbeiten. "Neuer Artikel" legt
              direkt aus diesen Feldern an — Pflicht: SKU, Bezeichnung, Verkaufspreis.
            </p>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-4">
            {SUCHZEILEN.map((zeile, zi) => (
              <div key={zi} className={zeile.some((f) => f.multiline) ? "flex mb-4" : "mb-4 flex flex-wrap gap-4"}>
                {zeile.map((f) => (
                  <Feld key={f.key} label={f.label} className={f.breite}>
                    {f.key === "ust" ? (
                      <input
                        className={cx(eingabeKlasse, "cursor-not-allowed opacity-70")}
                        value="19 %"
                        disabled
                        readOnly
                      />
                    ) : f.optionen ? (
                      <select
                        className={eingabeKlasse}
                        value={felder[f.key]}
                        onChange={(e) => setzen(f.key, e.target.value)}
                      >
                        {f.optionen.map((o) => (
                          <option key={o.wert} value={o.wert}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : f.multiline ? (
                      <textarea
                        className={cx(eingabeKlasse, f.key === "beschreibung" ? "min-h-40" : "min-h-16")}
                        value={felder[f.key]}
                        onChange={(e) => setzen(f.key, e.target.value)}
                        maxLength={f.maxLaenge}
                      />
                    ) : (
                      <input
                        className={eingabeKlasse}
                        type={f.typ ?? "text"}
                        value={felder[f.key]}
                        onChange={(e) => setzen(f.key, e.target.value)}
                        autoComplete="off"
                        maxLength={f.maxLaenge}
                        inputMode={f.inputMode}
                      />
                    )}
                  </Feld>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* ---- Rechts: Artikel bzw. Suchergebnisse ---- */}
        <div className="flex min-h-0 flex-col overflow-hidden">
          <div className="flex-none border-b border-line px-3 py-2">
            <span className="text-[12.5px] font-semibold text-muted">
              {laden ? "Suche läuft …" : `${artikeln?.length ?? 0} Artikel`}
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {!artikeln ? (
              <div className="p-3">
                <Skeleton anzahl={4} hoehe="h-12" />
              </div>
            ) : artikeln.length === 0 ? (
              <div className="p-3">
                <Leerzustand
                  icon={Boxes}
                  titel="Keine Artikel"
                  text={
                    gesetzt
                      ? "Für die eingegebene Felderkombination wurde nichts gefunden."
                      : "Lege den ersten Artikel an, um Bestände zu führen."
                  }
                />
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {artikeln.map((a) => {
                  const niedrig = a.aktiv === 1 && a.mindestbestand > 0 && a.bestand <= a.mindestbestand;
                  const gewaehlt = auswahl?.id === a.id;
                  return (
                    <li key={a.id} className={cx(gewaehlt && "bg-accent-soft", a.aktiv === 0 && "opacity-60")}>
                      <button
                        onClick={() => artikelWaehle(a)}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-surface-soft"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-semibold text-ink">{a.bezeichnung}</span>
                          <span className="block truncate text-[11.5px] text-muted">
                            {a.sku}
                            {a.kategori ? ` · ${a.kategori}` : ""}
                            {a.lieferant ? ` · ${a.lieferant}` : ""}
                          </span>
                        </span>
                        <span className="flex-none text-right">
                          <span className={cx("block text-[13px] font-semibold tabular-nums", niedrig ? "text-danger" : "text-ink")}>
                            {a.bestand}
                          </span>
                          <span className="block text-[11px] tabular-nums text-muted">{money(a.verkaufspreis)}</span>
                        </span>
                        <span className="flex flex-none flex-col items-end gap-1">
                          {niedrig && (
                            <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[10.5px] font-medium text-danger">
                              niedrig
                            </span>
                          )}
                          {a.aktiv === 0 && (
                            <span className="rounded-full bg-surface-soft px-2 py-0.5 text-[10.5px] font-medium text-muted">
                              archiviert
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* ---- Bewegung buchen ---- */}
      <Dialog
        offen={bewegungArtikel !== null}
        onSchliessen={() => setBewegungArtikel(null)}
        titel={
          bewegungArtikel
            ? `Bewegung — ${bewegungArtikel.bezeichnung} (Bestand ${bewegungArtikel.bestand})`
            : "Bewegung"
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Feld label="Typ">
            <select
              className={eingabeKlasse}
              value={bTyp}
              onChange={(e) => setBTyp(e.target.value as Bewegung["typ"])}
            >
              <option value="EINGANG">Eingang</option>
              <option value="AUSGANG">Ausgang</option>
              <option value="KORREKTUR">Korrektur (Inventur)</option>
            </select>
          </Feld>
          <Feld label="Menge">
            <input
              className={eingabeKlasse}
              value={bMenge}
              onChange={(e) => setBMenge(e.target.value)}
              placeholder="z. B. 5"
              inputMode="decimal"
            />
          </Feld>
          <Feld label="Grund">
            <input
              className={eingabeKlasse}
              value={bGrund}
              onChange={(e) => setBGrund(e.target.value)}
              placeholder="z. B. Einkauf Baumarkt"
            />
          </Feld>
          <div className="sm:col-span-3">
            <Feld label="Notiz">
              <textarea
                className={eingabeKlasse}
                rows={2}
                value={bNotiz}
                onChange={(e) => setBNotiz(e.target.value)}
              />
            </Feld>
          </div>
        </div>
        <p className="mt-2 text-[12px] text-muted">
          Eingang und Korrektur erhöhen den Bestand, Ausgang mindert ihn. Bei Ausgang unter 0 wird
          gebucht abgelehnt (Bestandssperre).
        </p>
        <div className="mt-4 flex justify-end">
          <Button icon={ArrowLeftRight} variante="primaer" lade={buchungLaeuft} onClick={bucheBewegung}>
            Buchen
          </Button>
        </div>
      </Dialog>

      <div className="rounded-lg border border-border bg-surface p-4">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Bestellungen</h2>
          <span className="text-[12px] text-muted">Automatisch aus Mindestbestand, gruppiert je Lieferant (z. B. Unielektro, Zajadacz)</span>
          <button type="button" className="ml-auto text-[13px] font-medium text-accent-ink" onClick={() => void autoNachbestellen()}>Nachbestellen</button>
        </div>
        {bestellungen.length === 0 ? <Leerzustand icon={Boxes} titel="Keine Bestellungen" text="„Nachbestellen“ erzeugt Bestellungen für Artikel unter Mindestbestand." /> : (
          <ul className="mt-3 divide-y divide-line">
            {bestellungen.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-medium">{b.lieferant}</span>
                <span className="text-[12px] text-muted">{b.positionen} Positionen · {b.gesamt_menge} Stück · {b.status} · {datum(b.erstellt_am)}</span>
                {b.status === "OFFEN" && <button type="button" className="ml-auto text-[13px] font-medium text-accent-ink" onClick={() => void eingang(b.id)}>Eingang buchen</button>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ---- Historie ---- */}
      <Dialog
        offen={historieArtikel !== null}
        onSchliessen={() => setHistorieArtikel(null)}
        titel={historieArtikel ? `Bewegungen — ${historieArtikel.bezeichnung}` : "Bewegungen"}
      >
        {!historie ? (
          <Skeleton anzahl={3} />
        ) : historie.length === 0 ? (
          <Leerzustand icon={History} titel="Keine Bewegungen" text="Für diesen Artikel wurde noch nichts gebucht." />
        ) : (
          <ul className="divide-y divide-line">
            {historie.map((b) => (
              <li key={b.id} className="flex items-center gap-3 py-2.5">
                <span className="w-32 flex-none text-[12px] tabular-nums text-muted">
                  {datum(b.erstellt_am)} {zeit(b.erstellt_am)}
                </span>
                <span
                  className={cx(
                    "flex-none rounded-full px-2 py-0.5 text-[11px] font-medium",
                    b.typ === "EINGANG" && "bg-success-soft text-success",
                    b.typ === "AUSGANG" && "bg-danger-soft text-danger",
                    b.typ === "KORREKTUR" && "bg-accent-soft text-accent-ink",
                  )}
                >
                  {BEWEGUNG_TITEL[b.typ]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-ink">{b.grund || b.notiz || "—"}</span>
                  <span className="block text-[11.5px] text-muted">
                    {b.benutzer}
                    {b.referenz_typ ? ` · refs ${b.referenz_typ}` : ""}
                  </span>
                </span>
                <span
                  className={cx(
                    "flex-none text-[14px] font-semibold tabular-nums",
                    b.typ === "AUSGANG" ? "text-danger" : "text-success",
                  )}
                >
                  {b.typ === "AUSGANG" ? "−" : "+"}
                  {b.menge}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </div>
  );
}