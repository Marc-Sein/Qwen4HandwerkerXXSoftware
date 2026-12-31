/**
 * Kunden — eine Maske, zwei Zwecke (Nutzer-Wunsch 28.12.2026): Die Felder
 * filtern live serverseitig über die GESAMTE Datenbank (UND-Verknüpfung) und
 * sind gleichzeitig die Eingabefelder für "Neuer Kunde" — der Knopf legt den
 * Kunden direkt aus diesen Feldern an (ohne Popup; Pflicht: Nachname, Straße,
 * PLZ, Telefon). Darunter die sortierbare Ergebnisliste; ein Klick füllt die
 * Maske zum Bearbeiten — "Kunde updaten" speichert, "Rechnung schreiben"
 * öffnet das Rechnungen-Modul mit vorausgewähltem Kunden.
 */
import { Fragment, useEffect, useState } from "react";
import { FileText, Heart, MapPin, RefreshCw, Save, Search, Trash2, UserPlus } from "lucide-react";
import { api } from "../api";
import { navigate } from "../router";
import { datum, money } from "../format";
import {
  Avatar,
  BestaetigungsDialog,
  Button,
  Feld,
  Skeleton,
  StatusPill,
  cx,
  eingabeKlasse,
  useDebounced,
  useToast,
  Leerzustand,
} from "../ui";
import type { AnsichtProps, Kunde } from "./types";
import { PlzAutofill } from "../plz";

interface Saldo {
  kundeId: number;
  name: string;
  offenerBetrag: number;
  bezahlterBetrag: number;
  anzahlOffen: number;
  ueberfaellig: boolean;
}

/** Vorgänge eines Kunden (Rechnungen + Mahnungen + Archiv-Altdaten) für das
 *  Mittelsegment. Das Archiv (Altdaten-Import) ist read-only-Historie. */
type VorgaengeBundle = {
  rechnungen: Array<Record<string, unknown>>;
  mahnungen: Array<Record<string, unknown>>;
  archiv_rechnungen?: Array<Record<string, unknown>>;
  archiv_belege?: Array<Record<string, unknown>>;
};

type RechnungPosition = { pos_nr: number; beschreibung: string; menge: number; einzelpreis: number; ust_satz: number };

/** Vollständige Rechnungs-Details (GET /api/rechnungen/:id) für das rechte Segment. */
type RechnungDetailDaten = {
  rechnung: Record<string, unknown>;
  kunde: Record<string, unknown>;
  positionen: RechnungPosition[];
  termine: Array<{ id: number; titel: string; beginn: string }>;
};

/** Die Felder der Maske — gleichzeitig Suchfilter UND Eingabefelder für
 *  "Neuer Kunde" (der Knopf übernimmt diese Werte ohne Popup). */
type Suchfelder = {
  nummer: string;
  anrede: string;
  vorname: string;
  name: string;
  strasse: string;
  hsnummer: string;
  plz: string;
  ort: string;
  telefon: string;
  email: string;
  bemerkung_1: string;
  bemerkung_2: string;
  bemerkung_3: string;
  notizen: string;
  vip: string;
  vuid: string;
};

/** Anrede-Auswahlliste (Nutzer-Wunsch 28.12.2026): "Herr/Frau" ist der
 *  Standard. In der Maske filtert die Anrede die Suche erst, wenn sie vom
 *  Nutzer gewaehlt wurde — der Standard groundet die Suche nicht. */
const ANREDE_OPTIONEN: string[] = ["Herr/Frau", "Firma", "Herr", "Frau", "Familie", "Delfin", "Pflanze"];
const ANREDE_STANDARD = "Herr/Frau";

const LEERE_FELDER: Suchfelder = {
  nummer: "",
  anrede: ANREDE_STANDARD,
  vorname: "",
  name: "",
  strasse: "",
  hsnummer: "",
  plz: "",
  ort: "",
  telefon: "",
  email: "",
  bemerkung_1: "",
  bemerkung_2: "",
  bemerkung_3: "",
  notizen: "",
  vip: "",
  vuid: "",
};

type FeldDef = {
  key: keyof Suchfelder;
  label: string;
  typ?: string;
  maxLaenge?: number;
  inputMode?: "numeric" | "tel";
  /** Auswahlliste (VIP): leerer Wert = keine Auswahl / kein Filter. */
  optionen?: ReadonlyArray<{ wert: string; label: string }>;
  /** Mehrzeilige Eingabe (Notizen). */
  multiline?: boolean;
  /** Breitenklasse — die Felder haben bewusst unterschiedliche Größen. */
  breite: string;
};

/** Die Felder, Zeile für Zeile angeordnet. Jede Zeile wird als flex-wrap
 *  gerendert; die Breitenklassen bleiben bewusst unterschiedlich. */
const SUCHZEILEN: FeldDef[][] = [
  [
    { key: "nummer", label: "Kundennummer", breite: "w-40" },
    { key: "anrede", label: "Anrede", breite: "w-32", optionen: ANREDE_OPTIONEN.map((a) => ({ wert: a, label: a })) },
    {
      key: "vip",
      label: "VIP",
      breite: "w-28",
      optionen: [
        { wert: "", label: "—" },
        { wert: "0", label: "Nein" },
        { wert: "1", label: "Ja" },
      ],
    },
  ],
  [
    { key: "name", label: "Nachname", breite: "flex-1" },
    { key: "vorname", label: "Vorname", breite: "flex-1" },
  ],
  [
    { key: "strasse", label: "Straße", breite: "flex-1" },
    { key: "hsnummer", label: "Nr.", maxLaenge: 20, breite: "w-20" },
  ],
  [
    { key: "plz", label: "PLZ", maxLaenge: 6, inputMode: "numeric", breite: "w-24" },
    { key: "ort", label: "Ort", breite: "flex-1" },
  ],
  [
    { key: "telefon", label: "Telefon", maxLaenge: 20, inputMode: "tel", breite: "w-56" },
    { key: "email", label: "E-Mail", typ: "email", breite: "flex-1" },
    { key: "vuid", label: "USt-IdNr. (B2B)", maxLaenge: 20, breite: "w-40" },
  ],
  [
    { key: "bemerkung_1", label: "Bemerkung 1", maxLaenge: 500, breite: "flex-1" },
    { key: "bemerkung_2", label: "Bemerkung 2", maxLaenge: 500, breite: "flex-1" },
    { key: "bemerkung_3", label: "Bemerkung 3", maxLaenge: 500, breite: "flex-1" },
  ],
  [{ key: "notizen", label: "Notizen", maxLaenge: 2000, multiline: true, breite: "w-full" }],
];

/** Flache Liste aller Felder (zum Aufbau der Such-Query). */
const ALLE_FELDER: FeldDef[] = SUCHZEILEN.flat();

/** Pflichtangaben für die Neuanlage über den Knopf (Nutzer-Vorgabe
 *  28.12.2026): ohne diese vier Felder wird nichts angelegt, sondern
 *  gemeldet — Nachname, Straße, PLZ und Telefon. */
const PFLICHT_FELDER: ReadonlyArray<[keyof Suchfelder, string]> = [
  ["name", "Nachname"],
  ["strasse", "Straße"],
  ["plz", "PLZ"],
  ["telefon", "Telefon"],
];

/** Spalten, über die die Ergebnisliste per Klick sortierbar ist. */
const SORTIERSPALTEN: Array<{ feld: string; label: string }> = [
  { feld: "nachname", label: "Name" },
  { feld: "strasse", label: "Straße" },
  { feld: "ort", label: "Ort" },
];

type Sortierung = { feld: string; dir: "asc" | "desc" } | null;

export default function Kunden({ query }: AnsichtProps) {
  const toast = useToast();
  // Startfeld aus ?q= vorbelegen (Globale Suche kann hierher verweisen).
  const [felder, setFelder] = useState<Suchfelder>(() => ({ ...LEERE_FELDER, name: query.get("q") ?? "" }));
  const felderAbgewartet = useDebounced(felder, 300);
  // True, sobald die Anrede manuell gewaehlt wurde — erst dann filtert die
  // Suche nach der Anrede (der Standard "Herr/Frau" groundet nicht).
  const [anredeBeruehrt, setAnredeBeruehrt] = useState(false);
  const [sortierung, setSortierung] = useState<Sortierung>(null);
  const [ergebnisse, setErgebnisse] = useState<Kunde[]>([]);
  const [salden, setSalden] = useState<Map<number, Saldo>>(new Map());
  const [laden, setLaden] = useState(true);
  const [aktualisierung, setAktualisierung] = useState(0);
  const [auswahl, setAuswahl] = useState<Kunde | null>(null);
  const [neuLade, setNeuLade] = useState(false);
  const [updatelade, setUpdatelade] = useState(false);
  const [loeschelade, setLoeschelade] = useState(false);
  // Sicherheitsabfrage vor dem Löschen als App-Modal (Nutzer-Wunsch
  // 31.12.2026): window.confirm kann vom Browser unterdrueckt werden
  // ("keine weiteren Dialoge anzeigen") und war damit unzuverlaessig.
  const [loeschDialog, setLoeschDialog] = useState(false);
  // Mittelsegment: Vorgänge des gewählten Kunden.
  const [vorgaenge, setVorgaenge] = useState<VorgaengeBundle | null>(null);
  const [vorgangAuswahl, setVorgangAuswahl] = useState<{
    typ: "rechnung" | "mahnung" | "archiv_rechnung" | "archiv_beleg";
    id: number;
    mahnungDaten?: Record<string, unknown>;
    archivDaten?: Record<string, unknown>;
  } | null>(null);
  // Rechtssegment: Detail der gewählten Rechnung.
  const [rechnungDetail, setRechnungDetail] = useState<RechnungDetailDaten | null>(null);
  const [rechnungLade, setRechnungLade] = useState(false);
  // Rechte Haelfte (AUSBAU-PLAN Phase 1/3): Karte + Kunden-Notizen.
  const [karte, setKarte] = useState<{ lat: number; lon: number } | null>(null);
  const [kartenLade, setKartenLade] = useState(false);
  // Google-Maps-Key aus den Einstellungen (AUSBAU-PLAN 3.3): wenn gesetzt,
  // zeigt die rechte Haelfte Street-View statt OpenStreetMap.
  const [gmapsKey, setGmapsKey] = useState("");
  useEffect(() => {
    api<Record<string, string>>("/api/einstellungen")
      .then((s) => setGmapsKey(String(s.google_maps_key ?? "")))
      .catch(() => {});
  }, []);
  const [notizen, setNotizen] = useState<Array<{ id: number; text: string; datum: string | null; erledigt: number }>>([]);

  useEffect(() => {
    setKarte(null);
    if (!auswahl) {
      setNotizen([]);
      return;
    }
    api<Array<{ id: number; text: string; datum: string | null; erledigt: number }>>(
      `/api/notizen?kundeId=${auswahl.id}`,
    )
      .then(setNotizen)
      .catch(() => setNotizen([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auswahl?.id]);

  const karteHolen = async () => {
    if (!auswahl) return;
    setKartenLade(true);
    try {
      const geo = await api<{ lat: number; lon: number }>(`/api/kunden/${auswahl.id}/geo`, "POST", {});
      setKarte({ lat: geo.lat, lon: geo.lon });
    } catch (e) {
      toast(e instanceof Error ? e.message : "Geocoding fehlgeschlagen.", true);
    } finally {
      setKartenLade(false);
    }
  };

  // Salden (offene Beträge) einmalig laden — für die Badges in der Liste.
  useEffect(() => {
    api<Saldo[]>("/api/buchhaltung/wer-hat-bezahlt")
      .then((s) => setSalden(new Map(s.map((x) => [x.kundeId, x]))))
      .catch(() => {});
  }, []);

  // Server-Suche: läuft bei jeder Änderung der Felder oder der Sortierung. Das
  // Backend durchsucht die gesamte Datenbank über die ausgefüllten Felder (UND)
  // — jeder Kunde ist findbar, die Listen-Reihenfolge spielt keine Rolle.
  useEffect(() => {
    // Bearbeitungsmodus: Ist ein Kunde gewaehlt, werden dessen Daten in die
    // Maske geschrieben. Die Suche pausiert dann, damit die Ergebnisliste beim
    // Editieren stabil bleibt (Nutzer-Wunsch 28.12.2026).
    if (auswahl) return;
    const qs = new URLSearchParams();
    let irgendwasEingegeben = false;
    for (const f of ALLE_FELDER) {
      const wert = felderAbgewartet[f.key].trim();
      if (!wert) continue;
      // Anrede: der Standard "Herr/Frau" groundet die Suche nicht — erst eine
      // manuelle Wahl filtert nach der Anrede.
      if (f.key === "anrede" && !anredeBeruehrt) continue;
      qs.set(f.key, wert);
      irgendwasEingegeben = true;
    }
    // Nichts eingegeben => keine Suche und keine Ergebnisliste (0 Treffer).
    if (!irgendwasEingegeben) {
      setErgebnisse([]);
      setLaden(false);
      return;
    }
    if (sortierung) {
      qs.set("sort", sortierung.feld);
      qs.set("dir", sortierung.dir);
    }
    setLaden(true);
    api<Kunde[]>(`/api/kunden?${qs.toString()}`)
      .then(setErgebnisse)
      .catch((e) => toast(e instanceof Error ? e.message : "Suche fehlgeschlagen.", true))
      .finally(() => setLaden(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [felderAbgewartet, sortierung, aktualisierung, anredeBeruehrt, auswahl]);

  // Mittelsegment: Beim Wechsel des gewählten Kunden dessen Vorgänge laden.
  useEffect(() => {
    setVorgaenge(null);
    setVorgangAuswahl(null);
    setRechnungDetail(null);
    if (!auswahl) return;
    api<VorgaengeBundle>(`/api/kunden/${auswahl.id}/vorgaenge`)
      .then(setVorgaenge)
      .catch(() => {});
  }, [auswahl]);

  // Rechtssegment: Detail der gewählten Rechnung laden (Mahnungen bringen ihre
  // Angaben schon im Listenwert mit und brauchen keinen zusätzlichen Abruf).
  useEffect(() => {
    setRechnungDetail(null);
    if (!vorgangAuswahl || vorgangAuswahl.typ !== "rechnung") return;
    let aktiv = true;
    setRechnungLade(true);
    api<RechnungDetailDaten>(`/api/rechnungen/${vorgangAuswahl.id}`)
      .then((d) => {
        if (aktiv) setRechnungDetail(d);
      })
      .catch(() => {})
      .finally(() => {
        if (aktiv) setRechnungLade(false);
      });
    return () => {
      aktiv = false;
    };
  }, [vorgangAuswahl]);

  // Ob irgendein Feld eine Suche ausloest: die Anrede zaehlt nur bei manueller
  // Wahl (der Standard "Herr/Frau" groundet nicht).
  const gesetzt = Object.entries(felderAbgewartet).some(([k, v]) => {
    if (!v.trim()) return false;
    return k !== "anrede" || anredeBeruehrt;
  });

  const setzen = (key: keyof Suchfelder, wert: string) => {
    // Anrede: jede manuelle Wahl markiert das Feld als benutzt — erst dann
    // filtert die Suche nach der Anrede (der Standard groundet nicht).
    if (key === "anrede") setAnredeBeruehrt(true);
    setFelder((f) => ({ ...f, [key]: wert }));
  };
  const zuruecksetzen = () => {
    setFelder(LEERE_FELDER);
    setAnredeBeruehrt(false);
    setAuswahl(null);
  };

  // Klick auf einen Treffer (Nutzer-Wunsch 28.12.2026): die Vorgänge laden
  // unten (ueber die Auswahl) und die vollstaendigen Kundendaten — inklusive
  // Telefon — in die obere Maske, damit der Kunde direkt bearbeitet werden kann.
  const kundeWaehle = (k: Kunde) => {
    setAuswahl(k);
    setFelder({
      ...LEERE_FELDER,
      nummer: k.nummer ?? "",
      anrede: k.anrede || ANREDE_STANDARD,
      vorname: k.vorname ?? "",
      name: k.nachname ?? "",
      strasse: k.strasse ?? "",
      hsnummer: k.hsnummer ?? "",
      plz: k.plz ?? "",
      ort: k.ort ?? "",
      telefon: k.telefon ?? "",
      email: k.email ?? "",
      bemerkung_1: k.bemerkung_1 ?? "",
      bemerkung_2: k.bemerkung_2 ?? "",
      bemerkung_3: k.bemerkung_3 ?? "",
      notizen: k.notizen ?? "",
      vip: k.vip === 1 ? "1" : "0",
      vuid: k.vuid ?? "",
    });
  };

  // "Kunde updaten": speichert die geaenderten Feldwerte des gewaehlten Kunden
  // (PUT /api/kunden/:id). Die Suche ist im Bearbeitungsmodus pausiert, also
  // wird Ergebnisliste und Auswahl hier lokal nachgezogen.
  const kundenUpdaten = async () => {
    if (!auswahl) return;
    const daten = {
      anrede: felder.anrede.trim(),
      vorname: felder.vorname.trim(),
      nachname: felder.name.trim(),
      strasse: felder.strasse.trim(),
      hsnummer: felder.hsnummer.trim(),
      plz: felder.plz.trim(),
      ort: felder.ort.trim(),
      telefon: felder.telefon.trim(),
      email: felder.email.trim(),
      notizen: felder.notizen.trim(),
      bemerkung_1: felder.bemerkung_1.trim(),
      bemerkung_2: felder.bemerkung_2.trim(),
      bemerkung_3: felder.bemerkung_3.trim(),
      vip: felder.vip === "1" ? 1 : 0,
      vuid: felder.vuid.trim().toUpperCase(),
    };
    setUpdatelade(true);
    try {
      await api(`/api/kunden/${auswahl.id}`, "PUT", daten);
      toast(`Kunde ${auswahl.nummer} aktualisiert.`);
      setAuswahl((a) => (a && a.id === auswahl.id ? { ...a, ...daten } : a));
      setErgebnisse((liste) => liste.map((x) => (x.id === auswahl.id ? { ...x, ...daten } : x)));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Aktualisieren fehlgeschlagen.", true);
    } finally {
      setUpdatelade(false);
    }
  };

  // "Kunde löschen" (Nutzer-Wunsch 30.12.2026): DELETE /api/kunden/:id.
  // Sicherheitsabfrage als App-Modal (Nutzer-Wunsch 31.12.2026) — vorher
  // window.confirm, das der Browser unterdruecken kann. Hat der Kunde
  // Belege/Termine, blockiert das Backend (409) mit Anzahl — die Meldung
  // erscheint hier als Toast.
  const kundenLoeschen = async () => {
    if (!auswahl) return;
    setLoeschelade(true);
    try {
      await api(`/api/kunden/${auswahl.id}`, "DELETE");
      toast(`Kunde ${auswahl.nummer ?? ""} gelöscht.`);
      setLoeschDialog(false);
      setAuswahl(null);
      setVorgaenge(null);
      setVorgangAuswahl(null);
      setRechnungDetail(null);
      setNotizen([]);
      setErgebnisse((liste) => liste.filter((x) => x.id !== auswahl.id));
      setAktualisierung((a) => a + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Löschen fehlgeschlagen.", true);
    } finally {
      setLoeschelade(false);
    }
  };

  // "Neuer Kunde" ohne Popup (Nutzer-Wunsch 28.12.2026): Der Knopf übernimmt
  // die aktuellen Feldwerte als Eingabe und legt den Kunden direkt an. Pflicht:
  // Nachname, Straße, PLZ, Telefon — fehlende Felder werden gemeldet. Die
  // Felder bleiben danach stehen (das Ergebnisliste-Refresh zeigt den neuen
  // Kunden); "Felder zurücksetzen" räumt auf.
  const neuenKunden = async () => {
    const fehlend = PFLICHT_FELDER.filter(([k]) => felder[k].trim().length === 0).map(([, label]) => label);
    if (fehlend.length > 0) {
      toast(`Bitte zuerst ausfüllen: ${fehlend.join(", ")}.`, true);
      return;
    }
    setNeuLade(true);
    try {
      const kunde = await api<{ id: number; nummer: string }>("/api/kunden", "POST", {
        anrede: felder.anrede.trim(),
        vorname: felder.vorname.trim(),
        nachname: felder.name.trim(),
        strasse: felder.strasse.trim(),
        hsnummer: felder.hsnummer.trim(),
        plz: felder.plz.trim(),
        ort: felder.ort.trim(),
        telefon: felder.telefon.trim(),
        email: felder.email.trim(),
        notizen: felder.notizen.trim(),
        bemerkung_1: felder.bemerkung_1.trim(),
        bemerkung_2: felder.bemerkung_2.trim(),
        bemerkung_3: felder.bemerkung_3.trim(),
        vip: felder.vip === "1" ? 1 : 0,
        vuid: felder.vuid.trim().toUpperCase(),
      });
      toast(`Kunde ${kunde.nummer} angelegt.`);
      setAktualisierung((n) => n + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Anlegen fehlgeschlagen.", true);
    } finally {
      setNeuLade(false);
    }
  };

  const sortiere = (feld: string) =>
    setSortierung((s) => (s && s.feld === feld ? { feld, dir: s.dir === "asc" ? "desc" : "asc" } : { feld, dir: "asc" }));
  const pfeil = (feld: string) => (sortierung?.feld === feld ? (sortierung.dir === "asc" ? " ▲" : " ▼") : "");

  return (
    <div className="flex flex-col gap-3">
      {/* Eine Maske, zwei Zwecke: Die Felder filtern live die Ergebnisliste UND
          sind die Eingabefelder für "Neuer Kunde" — der Knopf legt den Kunden
          direkt aus diesen Werten an (ohne Popup). */}
      <section className="rounded-2xl border border-line bg-surface p-4 shadow-card md:p-5">
        {/* Zwei Spalten über die VOLLE Sektionshöhe (Nutzer-Wunsch 30.12.2026:
            Platz effizient nutzen — die Karte beginnt ab der obersten Zeile
            der Sektion, links daneben Kopf + Eingabefelder). */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:items-stretch">
        <div className="flex min-w-0 flex-col gap-4">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight">Suche &amp; Neuanlage</h2>
          {/* Knöpfe links (Nutzer-Wunsch): "Neuer Kunde" zuerst, daneben
              "Felder zurücksetzen"; bei gewähltem Kunde "Kunde updaten",
              "Rechnung schreiben" und "Kunde löschen". Der Hinweistext
              wurde auf Nutzer-Wunsch 30.12.2026 entfernt. */}
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <div className="flex flex-none flex-wrap items-center gap-2">
              <Button icon={UserPlus} lade={neuLade} onClick={neuenKunden}>
                Neuer Kunde
              </Button>
              <Button klein variante="sekundaer" icon={RefreshCw} onClick={zuruecksetzen} disabled={!gesetzt}>
                Felder zurücksetzen
              </Button>
              {auswahl && (
                <>
                  <Button icon={Save} lade={updatelade} onClick={kundenUpdaten}>
                    Kunde updaten
                  </Button>
                  {/* "Rechnung schreiben" rechts neben "Kunde updaten"
                      (Nutzer-Wunsch 28.12.2026): Rechnung ohne vorherigen
                      Termin schreiben — das Rechnungen-Modul öffnet mit
                      vorausgewähltem Kunden. */}
                  <Button
                    variante="sekundaer"
                    icon={FileText}
                    onClick={() => navigate("rechnungen", { kunde: String(auswahl.id) })}
                  >
                    Rechnung schreiben
                  </Button>
                  {/* "Kunde löschen" (Nutzer-Wunsch 30.12.2026): Gefahren-
                      Knopf öffnet die Sicherheitsabfrage als Modal
                      (Nutzer-Wunsch 31.12.2026). Hat der Kunde Belege/
                      Termine, blockiert das Backend (409) und nennt die
                      Anzahl. */}
                  <Button
                    variante="gefahr"
                    icon={Trash2}
                    onClick={() => setLoeschDialog(true)}
                  >
                    Kunde löschen
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
        {SUCHZEILEN.map((zeile, zi) => (
            <div key={zi} className={zeile.some((f) => f.multiline) ? "flex min-h-0 flex-1" : "flex flex-wrap gap-4"}>
              {zeile.map((f) => {
                // PLZ+Ort als Autoverstaendigungs-Paar (Nutzer-Wunsch
                // 30.12.2026): PLZ eintippen fuellt den Ort, Ort eintippen
                // zeigt PLZ-Vorschlaege. Das "ort"-Feld der Zeile wird dabei
                // vom Paar mitgerendert und hier uebersprungen.
                if (f.key === "ort") return null;
                if (f.key === "plz") {
                  return (
                    <PlzAutofill
                      key="plz-ort-paar"
                      plz={felder.plz}
                      ort={felder.ort}
                      setze={setzen}
                    />
                  );
                }
                return (
                <Fragment key={f.key}>
                <Feld label={f.label} className={f.breite}>
                  {f.optionen ? (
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
                      className={cx(eingabeKlasse, "min-h-16", "flex-1")}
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
                {/* Karte-Knopf direkt neben dem VIP-Feld (Nutzer-Wunsch
                    29.12.2026): holt die Adresse als Karte in die rechte
                    Haelfte. */}
                {f.key === "vip" && auswahl && (
                  <Button klein variante="sekundaer" icon={MapPin} lade={kartenLade} onClick={karteHolen}>
                    Karte
                  </Button>
                )}
                </Fragment>
                );
              })}
            </div>
          ))}
        </div>

        {/* Rechte Spalte (Nutzer-Wunsch 30.12.2026): Karte & Kundenbild ab der
            OBERSTEN Zeile der Sektion und über die VOLLE Höhe — der rechts
            gelassene Platz wird komplett genutzt, keine Leerzeile ueber der
            Karte. Die Grid-Zeile streckt beide Spalten auf gleiche Hoehe. */}
        <div className="hidden md:flex">
          {auswahl ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3 rounded-xl border border-line bg-surface-soft p-4">
              <h3 className="text-[13px] font-semibold tracking-tight">Karte &amp; Kundenbild</h3>
              {/* Menschlich machen: Wessen Adresse ist das? — Adresse ueber der Karte. */}
              <p className="text-[12px] text-muted">
                {[auswahl.strasse, auswahl.hsnummer].filter(Boolean).join(" ")}
                {auswahl.plz || auswahl.ort ? ` · ${[auswahl.plz, auswahl.ort].filter(Boolean).join(" ")}` : ""}
              </p>
              {karte ? (
                gmapsKey ? (
                  <iframe
                    title={`Street-View ${auswahl.nachname}`}
                    className="min-h-56 w-full flex-1 rounded-lg border border-line"
                    src={`https://www.google.com/maps/embed/v1/streetview?key=${encodeURIComponent(gmapsKey)}&location=${karte.lat},${karte.lon}`}
                  />
                ) : (
                  <>
                    {/* Dunkles Kartendesign (Nutzer-Wunsch 30.12.2026): die
                        helle OSM-Karte wird per CSS-Invert an das dunkle UI
                        angeglichen statt als heller Fremdkörper zu sitzen. */}
                    <iframe
                      title={`Karte ${auswahl.nachname}`}
                      className="min-h-56 w-full flex-1 rounded-lg border border-line"
                      style={{ filter: "invert(0.92) hue-rotate(180deg)" }}
                      src={`https://www.openstreetmap.org/export/embed.html?bbox=${karte.lon - 0.004}%2C${karte.lat - 0.0025}%2C${karte.lon + 0.004}%2C${karte.lat + 0.0025}&layer=marker&marker=${karte.lat}%2C${karte.lon}`}
                    />
                    <p className="mt-1.5 text-[10.5px] text-muted">
                      © OpenStreetMap-Mitwirkende —{" "}
                      <a
                        href={`https://www.openstreetmap.org/?mlat=${karte.lat}&mlon=${karte.lon}#map=17/${karte.lat}/${karte.lon}`}
                        target="_blank"
                        rel="noreferrer"
                        className="underline hover:text-ink"
                      >
                        in OpenStreetMap öffnen
                      </a>
                    </p>
                  </>
                )
              ) : (
                <p className="text-[12.5px] text-muted">
                  „Karte" druecken: die Adresse wird ueber OpenStreetMap
                  geocodiert und hier als Karte mit Marker gezeigt.
                </p>
              )}
              {(() => {
                const saldo = salden.get(auswahl.id);
                return saldo ? (
                  <p className="text-[12.5px]">
                    Offener Betrag: <span className="font-semibold">{money(saldo.offenerBetrag)}</span>
                    {saldo.ueberfaellig ? <span className="ml-1 text-danger">· ueberfaellig</span> : null}
                  </p>
                ) : null;
              })()}
              {notizen.length > 0 && (
                <div className="flex flex-col gap-1">
                  <h4 className="text-[12px] font-semibold text-muted">Notizen</h4>
                  {notizen.map((n) => (
                    <p key={n.id} className="text-[12.5px]">
                      <span className={n.erledigt === 1 ? "line-through opacity-60" : ""}>{n.text}</span>
                      {n.datum ? <span className="ml-1 text-[11px] text-danger">{datum(n.datum)}</span> : null}
                    </p>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-line bg-surface-soft p-4">
              <p className="max-w-xs text-center text-[12.5px] text-muted">
                Kunden waehlen: Karte, offene Betraege und Notizen erscheinen hier.
              </p>
            </div>
          )}
        </div>
        </div>
      </section>

      {/* Unteres Drittel in drei Segmente (Nutzer-Wunsch 28.12.2026): links die
          Trefferliste, Mitte die Vorgänge des gewählten Kunden, rechts das
          Detail des gewählten Vorgangs (Rechnung oder Mahnung). */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <div className="grid h-full w-full grid-cols-1 divide-x divide-line md:grid-cols-3">
          {/* ---- Segment 1: Trefferliste ---- */}
          <div className="flex min-h-0 flex-col overflow-hidden">
            <div className="flex-none flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
              <span className="text-[12.5px] font-semibold text-muted">
                {laden ? "Suche läuft …" : `${ergebnisse.length} Treffer`}
              </span>
              <div className="flex items-center gap-1" role="group" aria-label="Sortierung">
                {SORTIERSPALTEN.map((s) => (
                  <button
                    key={s.feld}
                    onClick={() => sortiere(s.feld)}
                    aria-pressed={sortierung?.feld === s.feld}
                    className={cx(
                      "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] font-medium os-spring cursor-pointer",
                      sortierung?.feld === s.feld
                        ? "bg-accent-soft text-accent-ink"
                        : "text-muted hover:bg-surface-soft",
                    )}
                  >
                    {s.label}
                    <span aria-hidden>{pfeil(s.feld)}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              {laden ? (
                <div className="p-3">
                  <Skeleton anzahl={3} hoehe="h-12" />
                </div>
              ) : ergebnisse.length === 0 ? (
                <div className="p-3">
                  <Leerzustand
                    icon={Search}
                    titel="Keine Treffer"
                    text={
                      gesetzt
                        ? "Für die eingegebene Felderkombination wurde nichts gefunden."
                        : "Bitte mindestens ein Suchfeld ausfüllen."
                    }
                  />
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {ergebnisse.map((k) => {
                    const s = salden.get(k.id);
                    const gewaehlt = auswahl?.id === k.id;
                    return (
                      <li key={k.id} className={cx(gewaehlt && "bg-accent-soft")}>
                        <button
                          onClick={() => kundeWaehle(k)}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-surface-soft"
                        >
                          <Avatar name={`${k.vorname} ${k.nachname}`} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                              {k.nachname}, {k.vorname}
                              {k.vip === 1 && <Heart size={11} className="fill-danger text-danger" aria-label="VIP" />}
                              {k.vuid && k.vuid.length > 0 && (
                                <span
                                  className="flex-none rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent-ink"
                                  title={`USt-IdNr. ${k.vuid}`}
                                >
                                  B2B
                                </span>
                              )}
                            </span>
                            <span className="block truncate text-[11.5px] text-muted">
                              {[k.strasse, k.hsnummer, k.plz, k.ort].filter(Boolean).join(" ")}
                            </span>
                          </span>
                          {s && s.anzahlOffen > 0 && (
                            <span
                              className={cx(
                                "flex-none self-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                                s.ueberfaellig ? "bg-danger-soft text-danger" : "bg-amber-soft text-amber",
                              )}
                            >
                              {s.ueberfaellig ? "überfällig " : "offen "}
                              {money(s.offenerBetrag)}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* ---- Segment 2: Vorgänge des gewählten Kunden ---- */}
          <div className="flex min-h-0 flex-col overflow-hidden">
            <div className="flex-none border-b border-line px-3 py-2">
              <span className="block truncate text-[12.5px] font-semibold text-muted">
                {auswahl ? `Vorgänge — ${auswahl.vorname} ${auswahl.nachname}` : "Vorgänge"}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-2.5">
              {!auswahl ? (
                <p className="px-1 text-[12.5px] text-muted">Kunden links auswählen, um die Vorgänge zu sehen.</p>
              ) : !vorgaenge ? (
                <div className="p-1">
                  <Skeleton anzahl={2} hoehe="h-10" />
                </div>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {(vorgaenge.rechnungen ?? []).map((r) => {
                    const gewaehlt = vorgangAuswahl !== null && vorgangAuswahl.typ === "rechnung" && vorgangAuswahl.id === Number(r.id);
                    return (
                      <li key={`r-${String(r.id)}`}>
                        <button
                          onClick={() => setVorgangAuswahl({ typ: "rechnung", id: Number(r.id) })}
                          className={cx(
                            "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition",
                            gewaehlt ? "bg-accent-soft text-accent-ink" : "hover:bg-surface-soft",
                          )}
                        >
                          <span className="truncate font-medium">
                            {String(r.nummer ?? "Entwurf")} · {datum(String(r.datum))}
                          </span>
                          <span className="tabular-nums">{money(Number(r.brutto))}</span>
                        </button>
                      </li>
                    );
                  })}
                  {(vorgaenge.mahnungen ?? []).map((m) => {
                    const gewaehlt = vorgangAuswahl !== null && vorgangAuswahl.typ === "mahnung" && vorgangAuswahl.id === Number(m.id);
                    return (
                      <li key={`m-${String(m.id)}`}>
                        <button
                          onClick={() => setVorgangAuswahl({ typ: "mahnung", id: Number(m.id), mahnungDaten: m })}
                          className={cx(
                            "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition",
                            gewaehlt ? "bg-accent-soft" : "hover:bg-surface-soft",
                          )}
                        >
                          <StatusPill status={String(m.status)} />
                          <span className="truncate">
                            Mahnung {String(m.nummer ?? "")} · Stufe {String(m.stufe)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                  {(vorgaenge.rechnungen ?? []).length === 0 &&
                    (vorgaenge.mahnungen ?? []).length === 0 &&
                    (vorgaenge.archiv_rechnungen ?? []).length === 0 &&
                    (vorgaenge.archiv_belege ?? []).length === 0 && (
                      <li className="px-1 text-[12.5px] text-muted">Keine Vorgänge.</li>
                    )}
                  {/* Archiv (Altdaten-Import, read-only): alte Rechnungen und
                      Belege des Kunden — klar als "Archiv" gekennzeichnet
                      (Nutzer-Wunsch 30.12.2026). */}
                  {((vorgaenge.archiv_rechnungen ?? []).length > 0 ||
                    (vorgaenge.archiv_belege ?? []).length > 0) && (
                    <li className="mt-2 border-t border-line pt-2">
                      <span className="block px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
                        Archiv (Altdaten)
                      </span>
                    </li>
                  )}
                  {(vorgaenge.archiv_rechnungen ?? []).map((a) => {
                    const gewaehlt =
                      vorgangAuswahl !== null &&
                      vorgangAuswahl.typ === "archiv_rechnung" &&
                      vorgangAuswahl.id === Number(a.id);
                    return (
                      <li key={`ar-${String(a.id)}`}>
                        <button
                          onClick={() =>
                            setVorgangAuswahl({ typ: "archiv_rechnung", id: Number(a.id), archivDaten: a })
                          }
                          className={cx(
                            "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-muted transition",
                            gewaehlt ? "bg-accent-soft text-accent-ink" : "hover:bg-surface-soft",
                          )}
                        >
                          <span className="truncate">
                            Rechnung {String(a.alte_nummer ?? "")} · {datum(String(a.datum))}
                          </span>
                          <span className="tabular-nums">{money(Number(a.brutto))}</span>
                        </button>
                      </li>
                    );
                  })}
                  {(vorgaenge.archiv_belege ?? []).map((b) => {
                    const gewaehlt =
                      vorgangAuswahl !== null &&
                      vorgangAuswahl.typ === "archiv_beleg" &&
                      vorgangAuswahl.id === Number(b.id);
                    return (
                      <li key={`ab-${String(b.id)}`}>
                        <button
                          onClick={() =>
                            setVorgangAuswahl({ typ: "archiv_beleg", id: Number(b.id), archivDaten: b })
                          }
                          className={cx(
                            "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-muted transition",
                            gewaehlt ? "bg-accent-soft text-accent-ink" : "hover:bg-surface-soft",
                          )}
                        >
                          <span className="truncate">
                            {String(b.typ || "Beleg")} {String(b.nummer ?? "")} · {datum(String(b.datum))}
                          </span>
                          <span className="tabular-nums">{money(Number(b.betrag))}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* ---- Segment 3: Detail des gewählten Vorgangs ---- */}
          <div className="flex min-h-0 flex-col overflow-hidden">
            <div className="flex-none border-b border-line px-3 py-2">
              <span className="text-[12.5px] font-semibold text-muted">Detail</span>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-3">
              {!vorgangAuswahl ? (
                <p className="text-[12.5px] text-muted">Vorgang in der Mitte auswählen, um das Detail zu sehen.</p>
              ) : vorgangAuswahl.typ === "mahnung" ? (
                <MahnungDetailAnsicht mahnung={vorgangAuswahl.mahnungDaten} />
              ) : vorgangAuswahl.typ === "archiv_rechnung" || vorgangAuswahl.typ === "archiv_beleg" ? (
                <ArchivDetailAnsicht typ={vorgangAuswahl.typ} daten={vorgangAuswahl.archivDaten} />
              ) : rechnungLade ? (
                <div>
                  <Skeleton anzahl={3} hoehe="h-10" />
                </div>
              ) : rechnungDetail ? (
                <RechnungDetailAnsicht daten={rechnungDetail} />
              ) : (
                <p className="text-[12.5px] text-muted">Keine Details verfügbar.</p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Sicherheitsabfrage vor dem Löschen (Nutzer-Wunsch 31.12.2026):
          App-eigenes Modal statt window.confirm — kommt immer, auch wenn
          der Browser Dialoge unterdrueckt. */}
      <BestaetigungsDialog
        offen={loeschDialog}
        titel="Kunde wirklich löschen?"
        text={
          <>
            Kunde {auswahl?.nummer ?? ""} —{" "}
            {[auswahl?.vorname, auswahl?.nachname].filter(Boolean).join(" ")}{" "}
            wird endgültig entfernt. Notizen gehen mit dem Kunden weg;
            Kassen-Vorgänge und Archiv-Zeilen bleiben erhalten (nur entkoppelt).
          </>
        }
        bestaetigenLabel="Endgültig löschen"
        gefahr
        lade={loeschelade}
        onAbbrechen={() => setLoeschDialog(false)}
        onBestaetige={kundenLoeschen}
      />
    </div>
  );
}

/** Rechts-Panel: Detail einer gewählten Rechnung — Kopf, Kunde, Positionen,
 *  Summen und verknüpfte Termine (GET /api/rechnungen/:id). */
function RechnungDetailAnsicht({ daten }: { daten: RechnungDetailDaten }) {
  const r = daten.rechnung;
  const k = daten.kunde;
  return (
    <div className="flex flex-col gap-3 text-[12.5px]">
      <div>
        <p className="text-[14px] font-semibold text-ink">{String(r.nummer ?? "Entwurf")}</p>
        <p className="mt-0.5 text-muted">
          Datum {datum(String(r.datum))} · Fällig {datum(String(r.faellig))}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <StatusPill status={String(r.status)} />
          <StatusPill status={String(r.zahlungsstatus)} />
        </div>
      </div>
      <div className="rounded-xl border border-line bg-surface-soft p-2.5">
        <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted">Kunde</p>
        <p className="font-medium text-ink">{[k.anrede, k.vorname, k.nachname].filter(Boolean).join(" ")}</p>
        <p className="text-muted">{[k.strasse, k.hsnummer, k.plz, k.ort].filter(Boolean).join(" ")}</p>
      </div>
      <div>
        <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted">Positionen</p>
        {daten.positionen.length === 0 ? (
          <p className="text-muted">Keine Positionen.</p>
        ) : (
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="text-muted">
                <th className="pb-1 pr-2 font-medium">Beschreibung</th>
                <th className="pb-1 text-right font-medium">Menge</th>
                <th className="pb-1 text-right font-medium">Einzelpreis</th>
              </tr>
            </thead>
            <tbody>
              {daten.positionen.map((p) => (
                <tr key={p.pos_nr} className="border-t border-line align-top">
                  <td className="py-1 pr-2">{p.beschreibung}</td>
                  <td className="py-1 text-right tabular-nums">{p.menge}</td>
                  <td className="py-1 text-right tabular-nums">{money(p.einzelpreis)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-3 border-t border-line pt-2">
        <span className="text-muted">Netto {money(Number(r.netto))}</span>
        <span className="text-muted">USt {money(Number(r.ust))}</span>
        <span className="font-semibold text-ink">Brutto {money(Number(r.brutto))}</span>
      </div>
      {r.notiz ? <p className="whitespace-pre-wrap text-muted">Notiz: {String(r.notiz)}</p> : null}
      {daten.termine.length > 0 && (
        <div>
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted">Termine</p>
          <ul className="flex flex-col gap-1 text-muted">
            {daten.termine.map((t) => (
              <li key={t.id}>
                {t.titel} · {datum(t.beginn)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Rechts-Panel: Detail einer gewählten Mahnung (Angaben aus der Vorgangsliste). */
function MahnungDetailAnsicht({ mahnung }: { mahnung?: Record<string, unknown> }) {
  if (!mahnung) return <p className="text-[12.5px] text-muted">Keine Angaben.</p>;
  return (
    <div className="flex flex-col gap-2 text-[12.5px]">
      <p className="text-[14px] font-semibold text-ink">Mahlung {String(mahnung.nummer ?? "")}</p>
      <div className="flex items-center gap-2">
        <StatusPill status={String(mahnung.status)} />
        <span className="text-muted">Stufe {String(mahnung.stufe)}</span>
      </div>
      <p className="text-muted">Datum {datum(String(mahnung.datum))}</p>
      <p className="text-muted">Frist ab {datum(String(mahnung.frist_ab))}</p>
    </div>
  );
}

/** Rechts-Panel: Detail eines Archiv-Vorgangs (Altdaten-Import, read-only;
 *  Nutzer-Wunsch 30.12.2026). Rechnung: Kopf, Status, Kunde aus dem
 *  Snapshot, POSITIONS-Liste (was verkauft wurde), Summen, Beschreibung.
 *  Beleg: Typ, Nummer, Datum, Betrag, Text. */
function ArchivDetailAnsicht({
  typ,
  daten,
}: {
  typ: "archiv_rechnung" | "archiv_beleg";
  daten?: Record<string, unknown>;
}) {
  if (!daten) return <p className="text-[12.5px] text-muted">Keine Angaben.</p>;
  if (typ === "archiv_beleg") {
    return (
      <div className="flex flex-col gap-2 text-[12.5px]">
        <p className="text-[14px] font-semibold text-ink">Archiv — {String(daten.typ || "Beleg")}</p>
        <p className="text-muted">
          Nummer {String(daten.nummer || "—")} · {datum(String(daten.datum))}
        </p>
        <p className="font-semibold tabular-nums text-ink">{money(Number(daten.betrag))}</p>
        {daten.beschreibung ? (
          <p className="whitespace-pre-wrap text-muted">{String(daten.beschreibung)}</p>
        ) : null}
      </div>
    );
  }
  // Archiv-Rechnung: Kunde aus dem Snapshot (Import-Zeitpunkt) lesen.
  let kunde: { vorname?: string; name?: string; strasse?: string; plz?: string; ort?: string } = {};
  try {
    kunde = JSON.parse(String(daten.kunde_snapshot ?? "{}"));
  } catch {
    /* bleibt leer */
  }
  const positionen = Array.isArray(daten.positionen)
    ? (daten.positionen as Array<Record<string, unknown>>)
    : [];
  const notiz = String(daten.notiz ?? "");
  const zeigeNotiz = notiz !== "" && notiz !== "Import aus Procurator";
  return (
    <div className="flex flex-col gap-3 text-[12.5px]">
      <div>
        <p className="text-[14px] font-semibold text-ink">
          Archiv-Rechnung {String(daten.alte_nummer ?? "")}
        </p>
        <p className="mt-0.5 text-muted">Datum {datum(String(daten.datum))}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <StatusPill status={String(daten.status)} />
          <StatusPill status={String(daten.zahlungsstatus)} />
        </div>
      </div>
      {kunde.vorname || kunde.name ? (
        <div className="rounded-xl border border-line bg-surface-soft p-2.5">
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
            Kunde (Snapshot)
          </p>
          <p className="font-medium text-ink">{[kunde.vorname, kunde.name].filter(Boolean).join(" ")}</p>
          <p className="text-muted">{[kunde.strasse, kunde.plz, kunde.ort].filter(Boolean).join(" ")}</p>
        </div>
      ) : null}
      {positionen.length > 0 && (
        <div>
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
            Positionen (was verkauft wurde)
          </p>
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="text-muted">
                <th className="pb-1 pr-2 font-medium">Pos.</th>
                <th className="pb-1 pr-2 font-medium">Beschreibung</th>
                <th className="pb-1 text-right font-medium">Menge</th>
                <th className="pb-1 text-right font-medium">Einzelpreis</th>
                <th className="pb-1 text-right font-medium">Summe</th>
              </tr>
            </thead>
            <tbody>
              {positionen.map((p, i) => {
                const menge = Number(p.menge ?? 0);
                const ep = Number(p.einzelpreis ?? 0);
                return (
                  <tr key={i} className="border-t border-line align-top">
                    <td className="py-1 pr-2 text-muted">{String(p.pos_nr ?? i + 1)}</td>
                    <td className="py-1 pr-2">{String(p.beschreibung ?? "")}</td>
                    <td className="py-1 text-right tabular-nums">{menge}</td>
                    <td className="py-1 text-right tabular-nums">{money(ep)}</td>
                    <td className="py-1 text-right tabular-nums">{money(menge * ep)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-3 border-t border-line pt-2">
        <span className="text-muted">Netto {money(Number(daten.netto))}</span>
        <span className="text-muted">USt {money(Number(daten.ust))}</span>
        <span className="font-semibold text-ink">Brutto {money(Number(daten.brutto))}</span>
      </div>
      {zeigeNotiz ? (
        <p className="whitespace-pre-wrap text-muted">Beschreibung: {notiz}</p>
      ) : null}
    </div>
  );
}
