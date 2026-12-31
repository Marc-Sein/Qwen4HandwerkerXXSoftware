/** Rechnungen — das Schreibprogramm: das Blatt in Vollansicht, wie in einem Textverarbeitungsprogramm.
 *  Seit 23.12.2026 dasselbe Blatt fuer Angebote (umschaltbar) — "fast identisch,
 *  arbeitstechnisch zusammen gehoert" (Entscheidung des Nutzers). */
import { useEffect, useMemo, useRef, useState } from "react";
import { Bold, Check, Italic, List, Package, Trash2, Underline, Wrench, X } from "lucide-react";
import { api, ladeBase64 } from "../api";
import { datum, money, parseDeutschZahl, heuteLokal, tagSchluessel } from "../format";
import { navigate } from "../router";
import {
  BestaetigungsDialog,
  Button,
  Dialog,
  DruckauswahlDialog,
  Feld,
  IconButton,
  Segmented,
  Skeleton,
  StatusPill,
  eingabeKlasse,
  useToast,
} from "../ui";
import type { AnsichtProps, Kunde } from "./types";

export type BlattArt = "RECHNUNG" | "ANGEBOT";

export default function Rechnungen({ query }: AnsichtProps) {
  const [kunden, setKunden] = useState<Kunde[]>([]);
  const [laden, setLaden] = useState(true);
  const [art, setArt] = useState<BlattArt>(query.get("art") === "ANGEBOT" ? "ANGEBOT" : "RECHNUNG");
  const [editId, setEditId] = useState<number | null>(query.get("edit") ? Number(query.get("edit")) : null);

  useEffect(() => {
    const vorausId = query.get("kunde");
    Promise.all([
      api<Kunde[]>("/api/kunden").catch(() => [] as Kunde[]),
      vorausId ? api<Kunde>(`/api/kunden/${vorausId}`).catch(() => null) : Promise.resolve(null),
    ])
      .then(([liste, extra]) => {
        const kunden = Array.isArray(liste) ? liste : [];
        // Der Vorausgewählte kann außerhalb der ersten 200 liegen (LIMIT +
        // Sortierung) — ihn zusätzlich einzeln laden, damit Empfänger und
        // Adressblock zuverlässig gefüllt werden.
        if (extra && !kunden.some((k) => k.id === extra.id)) {
          kunden.unshift(extra);
        }
        setKunden(kunden);
      })
      .finally(() => setLaden(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const istAngebot = art === "ANGEBOT";
  const titel =
    editId === null
      ? istAngebot
        ? "Angebot schreiben"
        : "Rechnung schreiben"
      : istAngebot
        ? "Angebot überarbeiten"
        : "Rechnung überarbeiten";

  const waehleArt = (wahl: string) => {
    const artNeu: BlattArt = wahl === "ANGEBOT" ? "ANGEBOT" : "RECHNUNG";
    setArt(artNeu);
    setEditId(null);
    navigate("rechnungen", artNeu === "ANGEBOT" ? { art: "ANGEBOT" } : undefined);
  };

  const oeffneAngebot = (id: number) => {
    setArt("ANGEBOT");
    setEditId(id);
    navigate("rechnungen", { art: "ANGEBOT", edit: String(id) });
  };

  const oeffneRechnung = (id: number) => {
    setArt("RECHNUNG");
    setEditId(id);
    navigate("rechnungen", { edit: String(id) });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[15px] font-semibold tracking-tight">{titel}</p>
        <Segmented
          wert={art}
          ariaLabel="Rechnung oder Angebot"
          optionen={[
            { wert: "RECHNUNG", titel: "Rechnung" },
            { wert: "ANGEBOT", titel: "Angebot" },
          ]}
          onWaehle={(w) => waehleArt(w)}
        />
        <span className="flex-1" />
        {editId !== null && (
          <Button
            variante="sekundaer"
            onClick={() => {
              setEditId(null);
              navigate("rechnungen", istAngebot ? { art: "ANGEBOT" } : undefined);
            }}
          >
            {istAngebot ? "Neues Angebot" : "Neue Rechnung"}
          </Button>
        )}
      </div>

      {laden ? (
        <Skeleton anzahl={2} hoehe="h-24" />
      ) : (
        <>
          <RechnungsEditor
            kunden={kunden}
            query={query}
            bearbeitungId={editId}
            art={art}
            onGespeichert={setEditId}
            onOeffneRechnung={oeffneRechnung}
          />
          {istAngebot && editId === null && <AngebotListe onOeffnen={oeffneAngebot} />}
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Rechnungs-Editor */

interface Position {
  beschreibung: string;
  menge: string;
  einzelpreis: string;
  ustSatz: string;
  /** ARBEIT = Arbeitsleistung (Zeit x Stundenlohn), MATERIAL = Lagerverkauf. */
  posArt: string;
}

/** Zeile der Gutschriften-Liste (GET /api/gutschriften). */
interface GutschriftZeile {
  id: number;
  nummer: string | null;
  rechnung_id: number;
  datum: string;
  art: string;
  status: string;
  begruendung: string | null;
  brutto: number;
}

interface Firmenkopf {
  name?: string;
  strasse?: string;
  plz?: string;
  ort?: string;
  telefon?: string;
  email?: string;
  steuer_nr?: string;
  ust_id?: string;
  bank?: string;
  kleinunternehmer?: boolean;
}

const MAENNLICHE_VORNAMEN =
  /^(hans|peter|frank|klaus|dieter|gunther|otto|wilhelm|heinrich|karl|manfred|alfred|horst|josef|anton|bernd|robert|thomas|andreas|michael|stefan|christian|oliver|jens|dirk|markus)$/i;

function anredeText(kunde: Kunde | undefined): string {
  if (!kunde) return "Sehr geehrte Damen und Herren";
  const anrede = (kunde.anrede ?? "").trim();
  if (anrede.length > 0) return `${anrede} ${kunde.nachname}`;
  return MAENNLICHE_VORNAMEN.test(kunde.vorname ?? "")
    ? `Sehr geehrter Herr ${kunde.nachname}`
    : `Sehr geehrte Frau ${kunde.nachname}`;
}

interface RechtCheck {
  ok: boolean;
  text: string;
}

/** Live-Checkliste der Pflichtangaben nach § 14 Abs. 4 UStG — nur für das Finalisieren. */
function rechtlicheChecks(args: {
  kunde?: Kunde;
  firma: Firmenkopf | null;
  datum: string;
  leistung: string;
  positionen: Position[];
}): RechtCheck[] {
  const pos = args.positionen.filter((p) => p.beschreibung.trim().length > 0);
  return [
    { ok: args.kunde !== undefined, text: "Empfänger gewählt" },
    { ok: Boolean(args.kunde?.strasse && args.kunde?.plz && args.kunde?.ort), text: "Anschrift des Empfängers vollständig" },
    { ok: Boolean(args.firma?.name && args.firma?.strasse && args.firma?.plz && args.firma?.ort), text: "Eigene Anschrift (Briefkopf) vollständig" },
    { ok: args.firma?.kleinunternehmer === true || Boolean(args.firma?.steuer_nr || args.firma?.ust_id), text: "Steuernummer oder USt-IdNr. hinterlegt" },
    { ok: args.datum.length > 0, text: "Ausstellungsdatum" },
    { ok: args.leistung.length > 0 || args.datum.length > 0, text: "Zeitpunkt der Leistung" },
    { ok: pos.length > 0, text: "Mindestens eine Leistungsposition" },
    { ok: pos.every((p) => Number(p.einzelpreis) > 0), text: "Alle Positionen mit Preis" },
    { ok: pos.every((p) => [0, 7, 19].includes(Number(p.ustSatz))), text: "Steuersätze gültig (0/7/19 %)" },
  ];
}

function RechnungsEditor({
  kunden,
  query,
  bearbeitungId,
  art,
  onGespeichert,
  onOeffneRechnung,
}: {
  kunden: Kunde[];
  query: URLSearchParams;
  bearbeitungId: number | null;
  art: BlattArt;
  onGespeichert: (id: number | null) => void;
  onOeffneRechnung: (id: number) => void;
}) {
  const toast = useToast();
  const apiBase = art === "ANGEBOT" ? "/api/angebote" : "/api/rechnungen";
  const dokWort = art === "ANGEBOT" ? "Angebot" : "Rechnung";
  const [kundeId, setKundeId] = useState("");
  const [datum, setDatum] = useState("");
  const [faellig, setFaellig] = useState("");
  const [leistung, setLeistung] = useState("");
  const [briefHtml, setBriefHtml] = useState("");
  // Vier Leistungszeilen sichtbar ab Start (Nutzer-Wunsch 29.12.2026).
  const leerePosition = (): Position => ({
    beschreibung: "",
    menge: "",
    einzelpreis: "",
    ustSatz: "19",
    posArt: "MATERIAL",
  });
  const [positionen, setPositionen] = useState<Position[]>(() => [
    leerePosition(),
    leerePosition(),
    leerePosition(),
    leerePosition(),
  ]);
  const [firma, setFirma] = useState<Firmenkopf | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [lade, setLade] = useState(false);
  const [geladen, setGeladen] = useState(false);
  const [gate, setGate] = useState(false);
  const [nummer, setNummer] = useState<string | null>(null);
  const [schreibbar, setSchreibbar] = useState(true);
  const [dokumentStatus, setDokumentStatus] = useState("ENTWURF");
  const [umgewandeltIn, setUmgewandeltIn] = useState<number | null>(null);
  const [historie, setHistorie] = useState<{ snapshot: Array<{ beschreibung: string; menge: number; einzelpreis: number; ust_satz: number }>; aktuell: Array<{ beschreibung: string; menge: number; einzelpreis: number; ust_satz: number }> } | null>(null);
  const [empfaangerText, setEmpfaangerText] = useState("");
  const [sucheOffen, setSucheOffen] = useState(false);
  /** Versand-Frage nach dem Finalisieren (Produktentscheidung 28.12.2026):
   *  PDF liegt im Rechnungsordner — Nutzer waehlt E-Mail oder Drucker. */
  const [versandOffen, setVersandOffen] = useState(false);
  const [versandLade, setVersandLade] = useState(false);
  const [versandId, setVersandId] = useState<number | null>(null);
  const [versandNummer, setVersandNummer] = useState<string | null>(null);
  /** Gutschrift (GoBD-Korrektur nach Finalisierung, 0.19.0). */
  const [gutschriften, setGutschriften] = useState<GutschriftZeile[]>([]);
  const [gutschriftOffen, setGutschriftOffen] = useState(false);
  const [gutschriftLade, setGutschriftLade] = useState(false);
  const [gutschriftArt, setGutschriftArt] = useState<"VOLL" | "TEIL">("TEIL");
  const [gutschriftBegruendung, setGutschriftBegruendung] = useState("");
  const [gutschriftNotiz, setGutschriftNotiz] = useState("");
  const [gutschriftPositionen, setGutschriftPositionen] = useState<Position[]>([]);
  /** Erhoehen => Dokument + Gutschriften neu laden. */
  const [reloadZaehler, setReloadZaehler] = useState(0);
  const [stundensatz, setStundensatz] = useState("");
  const [betreff, setBetreff] = useState("");
  const briefRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setFehler(null);
    api<Firmenkopf>("/api/einstellungen/firma").then(setFirma).catch(() => {});
    // Stundensatz aus den Einstellungen fuer den Arbeit-Toggle (Nutzer-
    // Wunsch 29.12.2026).
    api<Record<string, string>>("/api/einstellungen")
      .then((s) => setStundensatz(String(s.stundensatz ?? "")))
      .catch(() => {});
    if (bearbeitungId !== null) {
      api<Record<string, unknown>>(`${apiBase}/${bearbeitungId}`)
        .then((d) => {
          const r = (d.rechnung ?? d.angebot ?? {}) as Record<string, unknown>;
          const status = String(r.status ?? "ENTWURF");
          setDokumentStatus(status);
          setSchreibbar(status === "ENTWURF");
          setKundeId(String(r.kunde_id ?? ""));
          setDatum(String(r.datum ?? "").slice(0, 10));
          setFaellig(String(r.faellig ?? r.gueltig_bis ?? "").slice(0, 10));
          setLeistung(String(r.leistung_datum ?? "").slice(0, 10));
          setBriefHtml(String(r.brief ?? ""));
          setBetreff(String(r.betreff ?? ""));
          setNummer(String(r.nummer ?? "") || null);
          const umgewandelt = d.umgewandelt_in_rechnung as { id?: number } | null | undefined;
          setUmgewandeltIn(umgewandelt?.id ?? null);
          setPositionen(
            ((d.positionen as Array<Record<string, unknown>>) ?? []).map((p) => ({
              beschreibung: String(p.beschreibung ?? ""),
              menge: String(p.menge ?? "1"),
              einzelpreis: String(p.einzelpreis ?? ""),
              ustSatz: String(p.ust_satz ?? "19"),
              posArt: String(p.art ?? "MATERIAL"),
            })),
          );
          setGeladen(true);
          if (art !== "ANGEBOT") {
            api<{ snapshot: Array<{ beschreibung: string; menge: number; einzelpreis: number; ust_satz: number }> | null; aktuell: Array<{ beschreibung: string; menge: number; einzelpreis: number; ust_satz: number }> }>(`/api/rechnungen/${bearbeitungId}/historie`)
              .then((h) => setHistorie(h.snapshot ? { snapshot: h.snapshot, aktuell: h.aktuell } : null))
              .catch(() => setHistorie(null));
          }
        })
        .catch((e) => toast(e instanceof Error ? e.message : `${dokWort} konnte nicht geladen werden.`, true));
    } else {
      setSchreibbar(true);
      setDokumentStatus("ENTWURF");
      setUmgewandeltIn(null);
      const heute = heuteLokal();
      const spaeter = new Date(heute + "T00:00:00");
      spaeter.setDate(spaeter.getDate() + 14);
      setDatum(heute);
      setFaellig(tagSchluessel(spaeter));
      setLeistung("");
      setBriefHtml("");
      setBetreff("");
      setNummer(null);
      // Kein Random-Default: nur eine Echte Vorauswahl bei Wechsel aus einem
      // anderen Modul (?kunde=… z.B. aus Kalender/Kunden). Direkt geoeffnet => leer.
      // (Nutzer-Wunsch 31.12.2026: „random vorgaben sind not very human design")
      setKundeId(query.get("kunde") ?? "");
      const titel = query.get("titel") ?? "";
      // Vier Leistungszeilen ab Start (Nutzer-Wunsch 29.12.2026).
      setPositionen([
        { ...leerePosition(), beschreibung: titel },
        leerePosition(),
        leerePosition(),
        leerePosition(),
      ]);
      setGeladen(true);
    }
  }, [bearbeitungId, art, reloadZaehler]); // eslint-disable-line react-hooks/exhaustive-deps

  // Gutschriften der geöffneten Rechnung (Korrekturen nach Finalisierung).
  useEffect(() => {
    if (art !== "RECHNUNG" || bearbeitungId === null || dokumentStatus === "ENTWURF") {
      setGutschriften([]);
      return;
    }
    api<GutschriftZeile[]>("/api/gutschriften")
      .then((liste) => setGutschriften(liste.filter((g) => g.rechnung_id === bearbeitungId)))
      .catch(() => {});
  }, [bearbeitungId, art, dokumentStatus, reloadZaehler]); // eslint-disable-line react-hooks/exhaustive-deps

  // Brief-Fläche befüllen, sobald der Inhalt geladen ist — uncontrolled, damit der
  // Cursor beim Tippen springt-frei bleibt.
  useEffect(() => {
    if (geladen && briefRef.current) briefRef.current.innerHTML = briefHtml;
  }, [geladen, bearbeitungId]); // eslint-disable-line react-hooks/exhaustive-deps

  const kunde = kunden.find((k) => String(k.id) === kundeId);
  const kleinunternehmer = firma?.kleinunternehmer === true;

  // Das Eingabefeld zeigt den Namen des gewählten Kunden; Tippen macht die Auswahl
  // wieder zunichte, bis ein Treffer bestätigt wird.
  useEffect(() => {
    const k = kunden.find((x) => String(x.id) === kundeId);
    if (k) setEmpfaangerText(`${k.vorname} ${k.nachname}`);
  }, [kunden, kundeId]);

  const kundenTreffer = useMemo(() => {
    const q = empfaangerText.trim().toLowerCase();
    if (!q || !sucheOffen) return [] as Kunde[];
    const aktuell = kunden.find((x) => String(x.id) === kundeId);
    if (aktuell && `${aktuell.vorname} ${aktuell.nachname}`.toLowerCase() === q) return [];
    return kunden
      .filter((x) => {
        const name = `${x.vorname} ${x.nachname}`.toLowerCase();
        const nr = (x.nummer ?? "").toLowerCase();
        return name.includes(q) || nr.includes(q);
      })
      .slice(0, 8);
  }, [empfaangerText, kunden, kundeId, sucheOffen]);

  const summen = useMemo(() => {
    let netto = 0;
    let ust = 0;
    for (const p of positionen) {
      const n = Number(p.menge || 0) * Number(p.einzelpreis || 0);
      netto += n;
      ust += n * (Number(p.ustSatz || 0) / 100);
    }
    return { netto, ust: kleinunternehmer ? 0 : ust, brutto: netto + (kleinunternehmer ? 0 : ust) };
  }, [positionen, kleinunternehmer]);

  const setzen = (i: number, feld: keyof Position, wert: string) =>
    setPositionen((ps) => ps.map((p, idx) => (idx === i ? { ...p, [feld]: wert } : p)));

  const formatieren = (befehl: string) => {
    briefRef.current?.focus();
    document.execCommand(befehl);
    setBriefHtml(briefRef.current?.innerHTML ?? "");
  };
  const einfuegen = (html: string) => {
    briefRef.current?.focus();
    document.execCommand("insertHTML", false, html);
    setBriefHtml(briefRef.current?.innerHTML ?? "");
  };

  const checks = rechtlicheChecks({ kunde, firma, datum, leistung, positionen });

  const speichern = async (finalisieren: boolean) => {
    setLade(true);
    setFehler(null);
    try {
      const pos = positionen
        .filter((p) => p.beschreibung.trim().length > 0)
        .map((p) => ({
          beschreibung: p.beschreibung.trim(),
          menge: parseDeutschZahl(p.menge),
          einzelpreis: parseDeutschZahl(p.einzelpreis),
          ustSatz: Number(p.ustSatz),
          posArt: p.posArt,
        }));
      if (!kundeId) throw new Error("Bitte einen Empfänger wählen.");
      if (pos.length === 0) throw new Error("Mindestens eine Position mit Text nötig.");
      const body: Record<string, unknown> = {
        kundeId: Number(kundeId),
        datum: datum || undefined,
        brief: briefRef.current?.innerHTML ?? briefHtml,
        betreff,
        positionen: pos,
      };
      if (art === "ANGEBOT") {
        body.gueltigBis = faellig || undefined;
      } else {
        body.faellig = faellig || undefined;
        body.leistungDatums = leistung || undefined;
      }
      let id = bearbeitungId;
      if (id === null) {
        const terminIds = query.get("termin") ? [Number(query.get("termin"))] : undefined;
        const r = await api<{ id: number }>(apiBase, "POST", { ...body, terminIds });
        id = r.id;
        onGespeichert(id);
      } else {
        await api<unknown>(`${apiBase}/${id}`, "PUT", body);
      }
      if (finalisieren) {
        const r = await api<{ nummer: string; pdf?: { pfad?: string } | null }>(
          `${apiBase}/${id}/finalisieren`,
          "POST",
          {},
        );
        toast(`${dokWort} finalisiert.`);
        setNummer(r.nummer ?? null);
        setSchreibbar(false);
        setDokumentStatus("FINALISIERT");
        if (art === "RECHNUNG") {
          // Das PDF liegt nun im Rechnungsordner — jetzt fragen: E-Mail oder Drucker.
          setVersandId(id);
          setVersandNummer(r.nummer ?? null);
          setVersandOffen(true);
        }
      } else {
        toast("Entwurf gespeichert.");
      }
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Speichern fehlgeschlagen.");
    } finally {
      setLade(false);
    }
  };

  /** Gebuchte Arbeitszeiten des Termins als Positionen ins Blatt holen. */
  const zeitUebernehmen = async () => {
    const terminId = query.get("termin");
    if (!terminId) return;
    setLade(true);
    try {
      const r = await api<{ positionen: Array<{ beschreibung: string; menge: number; einzelpreis: number; ustSatz: number }>; dauer_minuten: number }>(
        `/api/termine/${terminId}/zeit-positionen`,
      );
      if (r.positionen.length === 0) {
        toast("Für diesen Termin sind keine gebuchten Zeiten vorhanden.", true);
        return;
      }
      setPositionen((ps) => [
        ...ps,
        ...r.positionen.map((p) => ({
          beschreibung: p.beschreibung,
          menge: String(p.menge),
          einzelpreis: String(p.einzelpreis),
          ustSatz: String(p.ustSatz),
          // Gebuchte Zeiten sind Arbeitsleistung (Nutzer-Wunsch).
          posArt: "ARBEIT",
        })),
      ]);
      toast(`${r.positionen.length} Zeitposition${r.positionen.length === 1 ? "" : "en"} übernommen.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Zeiten konnten nicht übernommen werden.", true);
    } finally {
      setLade(false);
    }
  };

  /** Angebot: Entschluss festhalten (nur nach dem Finalisieren). */
  const entscheide = async (entscheid: "ANGENOMMEN" | "ABGELEHNT") => {
    if (bearbeitungId === null) return;
    setLade(true);
    try {
      await api(`/api/angebote/${bearbeitungId}/entscheid`, "POST", { entscheid });
      setDokumentStatus(entscheid);
      toast(entscheid === "ANGENOMMEN" ? "Angebot angenommen." : "Angebot abgelehnt.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Entschluss konnte nicht gespeichert werden.", true);
    } finally {
      setLade(false);
    }
  };

  /** Angebot: in einen neuen Rechnungsentwurf umwandeln und dort öffnen. */
  const umwandeln = async () => {
    if (bearbeitungId === null) return;
    setLade(true);
    try {
      const r = await api<{ rechnungId: number; nummer: string }>(
        `/api/angebote/${bearbeitungId}/umwandeln`,
        "POST",
        {},
      );
      toast(`Rechnungsentwurf ${r.nummer} angelegt.`);
      onOeffneRechnung(r.rechnungId);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Umwandlung fehlgeschlagen.", true);
    } finally {
      setLade(false);
    }
  };

  /** Gutschrift anlegen und direkt finalisieren (GoBD-Korrektur). */
  const gutschriftAnlegen = async () => {
    if (bearbeitungId === null) return;
    setGutschriftLade(true);
    try {
      const body: Record<string, unknown> = {
        art: gutschriftArt,
        begruendung: gutschriftBegruendung.trim() || undefined,
        notiz: gutschriftNotiz.trim() || undefined,
      };
      if (gutschriftArt === "TEIL") {
        const pos = gutschriftPositionen
          .filter((p) => p.beschreibung.trim().length > 0)
          .map((p) => ({
            beschreibung: p.beschreibung.trim(),
            menge: parseDeutschZahl(p.menge),
            einzelpreis: parseDeutschZahl(p.einzelpreis),
            ustSatz: Number(p.ustSatz),
          }));
        if (pos.length === 0) throw new Error("Teil-Gutschrift braucht mindestens eine Position.");
        body.positionen = pos;
      }
      const r = await api<{ id: number }>(`/api/rechnungen/${bearbeitungId}/gutschrift`, "POST", body);
      await api<{ nummer: string }>(`/api/gutschriften/${r.id}/finalisieren`, "POST", {});
      toast("Gutschrift finalisiert.");
      setGutschriftOffen(false);
      setGutschriftBegruendung("");
      setGutschriftNotiz("");
      setGutschriftPositionen([]);
      setReloadZaehler((z) => z + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Gutschrift fehlgeschlagen.", true);
    } finally {
      setGutschriftLade(false);
    }
  };

  if (!geladen) return <Skeleton anzahl={2} hoehe="h-24" />;

  const firmaKontakt = [firma?.telefon, firma?.email].filter(Boolean).join(" · ");
  const kundeZeilen = [
    kunde?.hsnummer ? `${kunde.strasse ?? ""} ${kunde.hsnummer}` : kunde?.strasse,
    `${kunde?.plz ?? ""} ${kunde?.ort ?? ""}`.trim(),
  ].filter(Boolean);
  const erstePos = positionen.find((p) => p.beschreibung.trim());
  const fehlend = checks.filter((c) => !c.ok);
  const footerZeilen = [
    firma?.bank ? `Bankverbindung: ${firma.bank}` : "",
    firma?.steuer_nr ? `Steuernummer: ${firma.steuer_nr}` : "",
    firma?.ust_id ? `USt-IdNr.: ${firma.ust_id}` : "",
  ].filter(Boolean);

  const finalisierenKlick = () => {
    if (fehlend.length > 0) {
      setGate(true);
      return;
    }
    void speichern(true);
  };

  /** Finalisierte Rechnung per E-Mail senden (PDF als Anhang). */
  const versandPerEmail = async () => {
    if (versandId === null) return;
    setVersandLade(true);
    try {
      const email = String(kunde?.email ?? "").trim();
      if (!email) throw new Error("Kunde hat keine E-Mail-Adresse.");
      const base64 = await ladeBase64(`/api/druck/rechnung/${versandId}/pdf`);
      const s = await api<{ id: number }>("/api/email/sendungen", "POST", {
        an: email,
        betreff: versandNummer ? `Rechnung ${versandNummer}` : `Rechnung #${versandId}`,
        body: `Rechnung ${versandNummer || `#${versandId}`} im Anhang.`,
      });
      await api(`/api/email/sendungen/${s.id}/senden`, "POST", {
        anhaenge: [{ dateiname: `${versandNummer || `Rechnung-${versandId}`}.pdf`, base64 }],
      });
      toast(`Rechnung per E-Mail an ${email} gesendet.`);
      setVersandOffen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Versand fehlgeschlagen.", true);
    } finally {
      setVersandLade(false);
    }
  };

  /** Finalisierte Rechnung als Papier an den Drucker uebergeben. */
  const versandPapier = async () => {
    if (versandId === null) return;
    setVersandLade(true);
    try {
      const r = await api<{ ok: boolean; meldung: string }>(
        `/api/druck/rechnung/${versandId}/drucken`,
        "POST",
        {},
      );
      toast(r.ok ? `An Drucker übergeben: ${r.meldung}` : `Drucken fehlgeschlagen: ${r.meldung}`, !r.ok);
      setVersandOffen(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Drucken fehlgeschlagen.", true);
    } finally {
      setVersandLade(false);
    }
  };

  const historieDiff = historie ? {
    geaendert: historie.snapshot.filter((s, i) => {
      const a = historie.aktuell[i];
      return a && (a.beschreibung !== s.beschreibung || a.menge !== s.menge || a.einzelpreis !== s.einzelpreis || a.ust_satz !== s.ust_satz);
    }).length,
    hinzugefuegt: Math.max(0, historie.aktuell.length - historie.snapshot.length),
    entfernt: Math.max(0, historie.snapshot.length - historie.aktuell.length),
  } : null;

  return (
    <>
      {historieDiff && (
        <div className="rounded-2xl border border-line bg-surface p-3 shadow-card text-[13px]">
          <strong>Angebots-Snapshot:</strong> {historieDiff.geaendert} Position(en) geändert, {historieDiff.hinzugefuegt} hinzugefügt, {historieDiff.entfernt} entfernt — gegenüber dem Angebot bei der Umwandlung.
        </div>
      )}
      {/* Leiste: Empfänger und Formatierung — ohne Belehrung */}
      <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-line bg-surface p-2.5 shadow-card">
        <div className="relative min-w-[200px] flex-1">
          <Feld label="Empfänger">
            <input
              className={eingabeKlasse}
              value={empfaangerText}
              placeholder="Kundenname oder Kundennummer — ein Wort tippen"
              disabled={!schreibbar}
              onChange={(e) => {
                setEmpfaangerText(e.target.value);
                setKundeId("");
                setSucheOffen(true);
              }}
              onFocus={() => setSucheOffen(true)}
              onBlur={() => setSucheOffen(false)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && kundenTreffer[0]) {
                  e.preventDefault();
                  setKundeId(String(kundenTreffer[0].id));
                  setSucheOffen(false);
                }
                if (e.key === "Escape") setSucheOffen(false);
              }}
            />
          </Feld>
          {sucheOffen && kundenTreffer.length > 0 && (
            <div className="absolute inset-x-0 top-full z-20 mt-1 rounded-xl border border-line bg-surface p-1 shadow-pop">
              {kundenTreffer.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] hover:bg-surface-soft"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setKundeId(String(k.id));
                    setSucheOffen(false);
                  }}
                >
                  <span className="font-medium">
                    {k.vorname} {k.nachname}
                  </span>
                  <span className="text-muted">{k.nummer ?? ""}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {schreibbar && (
          <div className="flex items-center gap-1 pb-1">
            <IconButton label="Fett" icon={Bold} onClick={() => formatieren("bold")} />
            <IconButton label="Kursiv" icon={Italic} onClick={() => formatieren("italic")} />
            <IconButton label="Unterstreichen" icon={Underline} onClick={() => formatieren("underline")} />
            <IconButton label="Aufzählung" icon={List} onClick={() => formatieren("insertUnorderedList")} />
            <span className="mx-1 h-6 w-px bg-line" />
            <Button klein variante="sekundaer" onClick={() => einfuegen(`${anredeText(kunde)},<br><br>`)}>
              Anrede
            </Button>
            <Button
              klein
              variante="sekundaer"
              onClick={() => einfuegen(`<br><br>Mit freundlichen Grüßen<br>${firma?.name ?? ""}`)}
            >
              Gruß
            </Button>
          </div>
        )}
      </div>

      {fehler && (
        <p className="rounded-xl border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">{fehler}</p>
      )}

      {/* Das Blatt: die Rechnung selbst — wie in einem Textverarbeitungsprogramm */}
      <div className="glanz panel-glow flex min-h-[640px] flex-col rounded-[20px] border border-line bg-surface px-5 py-5 sm:px-9 sm:py-7">
        {/* Briefkopf wie im PDF-Output: Firmenname gross rechts,
            Kontaktzeile zentriert darunter, Akzentlinie, Titel zentriert
            (Nutzer-Wunsch 29.12.2026 — Vorschau soll der Ausgabe ahneln). */}
        <div>
          <p className="text-right text-[26px] font-bold leading-8 tracking-tight text-ink">
            {firma?.name ?? ""}
          </p>
          <p className="mt-1 text-center text-[11px] text-muted">{firmaKontakt}</p>
          <div className="mt-3 h-[2px] rounded-full bg-accent" />
          <p className="mt-3 text-center text-[15px] font-semibold tracking-tight">{dokWort}</p>
        </div>

        {/* Anschriftfeld links (fürs Fenster im Umschlag) + Informationsblock rechts */}
        <div className="mt-5 flex flex-wrap gap-6">
          <div className="w-[45%] min-w-[220px]">
            <p className="text-[11px] text-muted">
              {[firma?.name, firma?.strasse, `${firma?.plz ?? ""} ${firma?.ort ?? ""}`.trim()].filter(Boolean).join(" · ")}
            </p>
            <p className="mt-3 text-[13px] font-semibold">{kunde ? `${kunde.vorname} ${kunde.nachname}` : ""}</p>
            {kundeZeilen.map((z, i) => (
              <p key={i} className="text-[12.5px] text-muted">
                {z}
              </p>
            ))}
          </div>
          {/* Info-Block rechts: Block bleibt am Rand, die Zeilen fluchten
              linksbuendig untereinander; Datum zuerst, Nr./Verwendungszweck
              bold — wie im PDF-Output (Nutzer-Wunsch 29.12.2026). */}
          <div className="ml-auto">
            <div className="inline-block space-y-0.5 text-left text-[12px] text-muted">
              <p>
                {art === "ANGEBOT" ? "Angebotsdatum" : "Rechnungsdatum"}:{" "}
                <span className="text-ink">{datum ? datum.split("-").reverse().join(".") : ""}</span>
              </p>
              <p className="font-semibold text-ink">
                {art === "ANGEBOT" ? "Angebotsnr." : "Verwendungszweck"}: {nummer ?? "…"}
              </p>
              {art === "ANGEBOT" ? (
                <p>
                  Gültig bis: <span className="text-ink">{faellig ? faellig.split("-").reverse().join(".") : "…"}</span>
                </p>
              ) : (
                <p>
                  Leistungsdatum: <span className="text-ink">{leistung ? leistung.split("-").reverse().join(".") : ""}</span>
                </p>
              )}
              <p>
                Kundennummer: <span className="text-ink">{kunde?.nummer ?? ""}</span>
              </p>
            </div>
          </div>
        </div>

        {/* Betreff-Eingabe (3-5 Woerter, Groesse passend); leer bleibt die
            Auto-Zeile aus Position 1 als Platzhalter sichtbar und wird
            dann auch gedruckt (Nutzer-Wunsch 29.12.2026). */}
        <p className="mt-5 flex items-center gap-1 text-[14px] font-semibold tracking-tight">
          <span className="whitespace-nowrap">
            {dokWort}{nummer ? ` Nr. ${nummer}` : ""} —
          </span>
          <input
            className="w-[240px] bg-transparent text-[14px] font-semibold outline-none placeholder:font-normal placeholder:text-muted/60"
            placeholder={erstePos?.beschreibung ?? "Betreff"}
            value={betreff}
            disabled={!schreibbar}
            onChange={(e) => setBetreff(e.target.value)}
          />
        </p>

        <table className="mt-3 w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="border-b border-line text-[10.5px] uppercase tracking-wider text-muted">
              {/* Toggle vor jeder Zeile: Arbeit <-> Material (Nutzer-
                  Wunsch 29.12.2026). */}
              <th className="w-[74px] text-left font-medium" />
              <th className="py-1.5 text-left font-medium">Leistung</th>
              {/* Zahlen in Menge / Einzelpreis / USt zentriert in der
                  Spalte (Nutzer-Wunsch 29.12.2026). */}
              <th className="w-[64px] text-center font-medium">Menge</th>
              <th className="w-[92px] text-center font-medium">Einzelpreis</th>
              {/* Kopf ohne Prozentzeichen; das % steht pro Zeile hinter
                  dem Wert (Nutzer-Wunsch 29.12.2026). */}
              <th className="w-[56px] text-center font-medium">USt</th>
              {/* Spaltenname wie im PDF-Output (Nutzer-Wunsch 29.12.2026). */}
              <th className="w-[92px] text-right font-medium">Summe</th>
              <th className="w-[30px]" />
            </tr>
          </thead>
          <tbody>
            {positionen.map((p, i) => (
              <tr key={i} className="border-b border-line/60 align-top">
                <td className="py-1 pr-1">
                  {/* Symbol-Toggle wie in der Kasse: Schluessel = Arbeit,
                      Karton = Material (Nutzer-Wunsch 29.12.2026). */}
                  <button
                    type="button"
                    title={
                      p.posArt === "ARBEIT"
                        ? "Arbeitsleistung — zu Lagerverkauf umschalten"
                        : "Lagerverkauf — zu Arbeitsleistung umschalten"
                    }
                    onClick={() => {
                      if (p.posArt === "MATERIAL") {
                        // Umschalten auf Arbeit: Stundenlohn aus den
                        // Einstellungen uebernehmen (Nutzer-Wunsch
                        // 29.12.2026).
                        setPositionen((ps) =>
                          ps.map((x, idx) =>
                            idx === i ? { ...x, posArt: "ARBEIT", einzelpreis: stundensatz || x.einzelpreis } : x,
                          ),
                        );
                      } else {
                        setzen(i, "posArt", "MATERIAL");
                      }
                    }}
                    className={`flex-none rounded-full p-1.5 transition ${
                      p.posArt === "ARBEIT" ? "text-accent" : "text-muted hover:bg-surface-soft hover:text-ink"
                    }`}
                  >
                    {p.posArt === "ARBEIT" ? <Wrench size={15} /> : <Package size={15} />}
                  </button>
                </td>
                <td className="py-1 pr-2">
                  <input
                    className="w-full bg-transparent text-[12.5px] outline-none placeholder:text-muted/50"
                    placeholder={p.posArt === "ARBEIT" ? "Arbeitsleistung" : "Leistung"}
                    value={p.beschreibung}
                    disabled={!schreibbar}
                    onChange={(e) => setzen(i, "beschreibung", e.target.value)}
                  />
                </td>
                <td className="py-1">
                  <input
                    className="w-full bg-transparent text-center text-[12.5px] outline-none"
                    inputMode="decimal"
                    placeholder={p.posArt === "ARBEIT" ? "0,00" : ""}
                    value={p.menge}
                    disabled={!schreibbar}
                    onChange={(e) => setzen(i, "menge", e.target.value)}
                  />
                </td>
                {/* Einzelpreis als Brutto-Wert sichtbar (wie im PDF-
                    Output); gespeichert bleibt netto, geteilt um den
                    USt-Faktor (Nutzer-Wunsch 29.12.2026). */}
                <td className="py-1">
                  <input
                    className="w-full bg-transparent text-center text-[12.5px] outline-none"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={
                      p.einzelpreis
                        ? (Number(p.einzelpreis) * (1 + Number(p.ustSatz || 0) / 100)).toFixed(2).replace(".", ",")
                        : ""
                    }
                    disabled={!schreibbar}
                    onChange={(e) => {
                      const brut = parseDeutschZahl(e.target.value);
                      const faktor = 1 + Number(p.ustSatz || 0) / 100;
                      setzen(
                        i,
                        "einzelpreis",
                        Number.isFinite(brut) && faktor > 0 ? String(brut / faktor) : e.target.value,
                      );
                    }}
                  />
                </td>
                <td className="py-1">
                  {/* Prozentzeichen pro Zeile direkt hinter dem Wert. */}
                  <span className="flex items-center justify-center gap-0.5">
                    <input
                      className="w-full bg-transparent text-center text-[12.5px] outline-none"
                      inputMode="numeric"
                      value={p.ustSatz}
                      disabled={!schreibbar}
                      onChange={(e) => setzen(i, "ustSatz", e.target.value)}
                    />
                    <span className="text-[12.5px] text-muted">%</span>
                  </span>
                </td>
                {/* Summe brutto (mit USt) wie im PDF-Output. */}
                <td className="py-1 text-right tabular-nums">
                  {money(Number(p.menge || 0) * Number(p.einzelpreis || 0) * (1 + Number(p.ustSatz || 0) / 100))}
                </td>
                <td className="py-1 text-right">
                  {schreibbar && (
                    <IconButton
                      label="Zeile entfernen"
                      icon={Trash2}
                      onClick={() => setPositionen((ps) => ps.filter((_, idx) => idx !== i))}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {schreibbar && (
          <button
            type="button"
            className="mt-1.5 text-[12px] text-muted transition hover:text-ink"
            onClick={() =>
              setPositionen((ps) => [...ps, { beschreibung: "", menge: "", einzelpreis: "", ustSatz: "19", posArt: "MATERIAL" }])
            }
          >
            + Zeile
          </button>
        )}

        {/* Summenblock wie im PDF-Output: feine Linie, rechtsbuendige
            Paare in der Reihenfolge USt, Netto, Luecke, Gesamtbetrag bold
            (Nutzer-Wunsch 29.12.2026). */}
        <div className="mt-6 flex flex-col items-end">
          <div className="w-[230px] border-t border-line" />
          {!kleinunternehmer && (
            <p className="mt-1.5 flex w-[230px] justify-between text-[12.5px] text-muted">
              <span>USt:</span>
              <span className="tabular-nums text-ink">{money(summen.ust)}</span>
            </p>
          )}
          <p className="flex w-[230px] justify-between text-[12.5px] text-muted">
            <span>Netto:</span>
            <span className="tabular-nums text-ink">{money(summen.netto)}</span>
          </p>
          <p className="mt-3 flex w-[230px] justify-between text-[14px] font-semibold">
            <span>Gesamtbetrag:</span>
            <span className="tabular-nums">{money(summen.brutto)}</span>
          </p>
          {kleinunternehmer && (
            <p className="mt-2 text-[11.5px] text-muted">Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.</p>
          )}
        </div>

        <div
          ref={briefRef}
          contentEditable={schreibbar}
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Rechnungstext"
          className="mt-5 min-h-[160px] w-full whitespace-pre-wrap text-[13.5px] leading-relaxed outline-none"
          onInput={(e) => setBriefHtml((e.target as HTMLDivElement).innerHTML)}
        />

        {/* Fusseile wie im PDF-Output: Sterne-Hinweis, Linie, zentrierte
            Kontaktzeile, dann die uebrigen Fuszeilen (Nutzer-Wunsch). */}
        <div className="mt-auto pt-6">
          <p className="text-center text-[11px] text-muted">
            <span className="tracking-[0.2em]">★★★★★</span> sind kostenlos.
          </p>
          <div className="mt-2 border-t border-line" />
          <p className="mt-2 text-center text-[11px] text-muted">{firmaKontakt}</p>
          {footerZeilen.length > 0 && (
            <p className="mt-1 text-center text-[11px] text-muted">{footerZeilen.join(" · ")}</p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {schreibbar ? (
          <>
            {art === "ANGEBOT" && query.get("termin") && (
              <Button variante="sekundaer" lade={lade} onClick={() => void zeitUebernehmen()}>
                Zeiten übernehmen
              </Button>
            )}
            <Button variante="sekundaer" lade={lade} onClick={() => void speichern(false)}>
              Entwurf speichern
            </Button>
            <Button lade={lade} onClick={finalisierenKlick}>
              Finalisieren
            </Button>
          </>
        ) : art === "ANGEBOT" ? (
          <>
            <StatusPill status={dokumentStatus} />
            {dokumentStatus === "FINALISIERT" && (
              <>
                <Button variante="sekundaer" icon={Check} lade={lade} onClick={() => void entscheide("ANGENOMMEN")}>
                  Angenommen
                </Button>
                <Button variante="sekundaer" icon={X} lade={lade} onClick={() => void entscheide("ABGELEHNT")}>
                  Abgelehnt
                </Button>
                <Button lade={lade} onClick={() => void umwandeln()}>
                  In Rechnung umwandeln
                </Button>
              </>
            )}
            {dokumentStatus === "ANGENOMMEN" && (
              <Button lade={lade} onClick={() => void umwandeln()}>
                In Rechnung umwandeln
              </Button>
            )}
            {dokumentStatus === "UMGEWANDELT" && umgewandeltIn !== null && (
              <Button variante="sekundaer" onClick={() => onOeffneRechnung(umgewandeltIn)}>
                Rechnung öffnen
              </Button>
            )}
          </>
        ) : (
          <>
            <StatusPill status={dokumentStatus} />
            <a
              href={`/api/druck/rechnung/${bearbeitungId ?? ""}/pdf`}
              className="rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-[12.5px] font-medium"
            >
              PDF
            </a>
            {nummer && (
              <a
                href={`/api/export/zugferd/${bearbeitungId ?? ""}`}
                className="rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-[12.5px] font-medium"
              >
                ZUGFeRD
              </a>
            )}
            {art === "RECHNUNG" && dokumentStatus !== "STORNIERT" && (
              <Button
                variante="sekundaer"
                onClick={() => {
                  setGutschriftPositionen([]);
                  setGutschriftOffen(true);
                }}
              >
                Gutschrift anlegen
              </Button>
            )}
          </>
        )}
      </div>

      {gutschriften.length > 0 && (
        <section className="rounded-2xl border border-line bg-surface p-3 shadow-card">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Gutschriften</p>
          <ul className="divide-y divide-line/60">
            {gutschriften.map((g) => (
              <li key={g.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium text-ink">
                    {g.nummer ?? "Entwurf"} — {g.art === "VOLL" ? "Voll-Gutschrift" : "Teil-Gutschrift"}
                  </p>
                  <p className="text-[11.5px] text-muted">
                    {String(g.datum).slice(0, 10).split("-").reverse().join(".")} · {money(Number(g.brutto))}
                    {g.begruendung ? ` · ${g.begruendung}` : ""}
                  </p>
                </div>
                <StatusPill status={g.status} />
                <a
                  href={`/api/druck/gutschrift/${g.id}/pdf`}
                  className="rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-[12.5px] font-medium"
                >
                  PDF
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <BestaetigungsDialog
        offen={gate}
        titel="Pflichtangaben fehlen noch"
        text={`Für ${art === "ANGEBOT" ? "ein ordnungsgemäßes Angebot" : "eine ordnungsgemäße Rechnung"} fehlen: ${fehlend.map((f) => f.text).join(", ")}.`}
        bestaetigenLabel="Trotzdem finalisieren"
        lade={lade}
        onAbbrechen={() => setGate(false)}
        onBestaetige={async () => {
          setGate(false);
          await speichern(true);
        }}
      />

      <DruckauswahlDialog
        offen={versandOffen}
        onSchliessen={() => setVersandOffen(false)}
        titel={`${dokWort} finalisiert`}
        text={`Rechnung ${versandNummer || `#${versandId ?? ""}`} — das PDF liegt im Rechnungsordner. Jetzt senden?`}
        lade={versandLade}
        onPdfEmail={() => void versandPerEmail()}
        onPapier={() => void versandPapier()}
      />

      <Dialog
        offen={gutschriftOffen}
        onSchliessen={() => setGutschriftOffen(false)}
        titel="Gutschrift anlegen"
        breite="sm:max-w-lg"
      >
        <div className="flex flex-col gap-3">
          <Segmented
            wert={gutschriftArt}
            ariaLabel="Art der Gutschrift"
            optionen={[
              { wert: "VOLL", titel: "Voll (alles stornieren)" },
              { wert: "TEIL", titel: "Teil (Korrektur)" },
            ]}
            onWaehle={(w) => setGutschriftArt(w === "VOLL" ? "VOLL" : "TEIL")}
          />
          <p className="text-[12px] text-muted">
            {gutschriftArt === "VOLL"
              ? "Alle Positionen werden übernommen — die Rechnung wird storniert."
              : "Nur die korrigierten Positionen angeben — die Rechnung bleibt für den Rest offen."}
          </p>
          <Feld label="Begründung">
            <input
              className={eingabeKlasse}
              value={gutschriftBegruendung}
              placeholder="z. B. Rückgabe defektes Teil"
              onChange={(e) => setGutschriftBegruendung(e.target.value)}
            />
          </Feld>
          {gutschriftArt === "TEIL" && (
            <div className="flex flex-col gap-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Korrigierte Positionen</p>
              {gutschriftPositionen.map((p, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <input
                    className={`${eingabeKlasse} flex-1`}
                    value={p.beschreibung}
                    placeholder="Leistung"
                    onChange={(e) =>
                      setGutschriftPositionen((ps) => ps.map((x, idx) => (idx === i ? { ...x, beschreibung: e.target.value } : x)))
                    }
                  />
                  <input
                    className={`${eingabeKlasse} w-14 text-right`}
                    inputMode="decimal"
                    value={p.menge}
                    onChange={(e) =>
                      setGutschriftPositionen((ps) => ps.map((x, idx) => (idx === i ? { ...x, menge: e.target.value } : x)))
                    }
                  />
                  <input
                    className={`${eingabeKlasse} w-24 text-right`}
                    inputMode="decimal"
                    value={p.einzelpreis}
                    placeholder="Preis"
                    onChange={(e) =>
                      setGutschriftPositionen((ps) => ps.map((x, idx) => (idx === i ? { ...x, einzelpreis: e.target.value } : x)))
                    }
                  />
                  <select
                    className={`${eingabeKlasse} w-16`}
                    value={p.ustSatz}
                    onChange={(e) =>
                      setGutschriftPositionen((ps) => ps.map((x, idx) => (idx === i ? { ...x, ustSatz: e.target.value } : x)))
                    }
                  >
                    <option value="0">0 %</option>
                    <option value="7">7 %</option>
                    <option value="19">19 %</option>
                  </select>
                  <IconButton
                    label="Zeile entfernen"
                    icon={Trash2}
                    onClick={() => setGutschriftPositionen((ps) => ps.filter((_, idx) => idx !== i))}
                  />
                </div>
              ))}
              <button
                type="button"
                className="text-[12px] text-muted transition hover:text-ink"
                onClick={() =>
                  setGutschriftPositionen((ps) => [
                    ...ps,
                    { beschreibung: "", menge: "", einzelpreis: "", ustSatz: "19", posArt: "MATERIAL" },
                  ])
                }
              >
                + Position
              </button>
            </div>
          )}
          <Feld label="Notiz">
            <textarea
              className={`${eingabeKlasse} min-h-[60px]`}
              value={gutschriftNotiz}
              onChange={(e) => setGutschriftNotiz(e.target.value)}
            />
          </Feld>
          <div className="mt-2 flex justify-end gap-2">
            <Button variante="sekundaer" onClick={() => setGutschriftOffen(false)}>
              Abbrechen
            </Button>
            <Button lade={gutschriftLade} onClick={() => void gutschriftAnlegen()}>
              Anlegen & finalisieren
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

/* ---------------------------------------------------------------- Angebotsliste */

interface AngebotZeileFront {
  id: number;
  nummer: string | null;
  kunde_vorname?: string;
  kunde_nachname?: string;
  datum: string;
  gueltig_bis: string | null;
  status: string;
  brutto: number;
  umgewandelt_in_rechnung: number | null;
}

/** Kompakte Liste vorhandener Angebote (nur im Angebots-Modus, ohne Blatt). */
function AngebotListe({ onOeffnen }: { onOeffnen: (id: number) => void }) {
  const [eintraege, setEintraege] = useState<AngebotZeileFront[] | null>(null);
  const [fehler, setFehler] = useState(false);

  useEffect(() => {
    api<AngebotZeileFront[]>("/api/angebote")
      .then(setEintraege)
      .catch(() => setFehler(true));
  }, []);

  if (fehler) return null;
  if (eintraege === null) return <Skeleton anzahl={2} hoehe="h-16" />;
  if (eintraege.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-[12.5px] text-muted">
        Noch keine Angebote — oben links auf „Angebot" umschalten und schreiben.
      </p>
    );
  }

  return (
    <section className="rounded-2xl border border-line bg-surface p-3 shadow-card">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Vorhandene Angebote</p>
      <ul className="divide-y divide-line/60">
        {eintraege.map((a) => (
          <li key={a.id} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-ink">
                {a.nummer ?? "Entwurf"} — {a.kunde_vorname} {a.kunde_nachname}
              </p>
              <p className="text-[11.5px] text-muted">
                {datum(String(a.datum))}
                {a.gueltig_bis ? ` · gültig bis ${datum(String(a.gueltig_bis))}` : ""}
                {a.umgewandelt_in_rechnung ? " · in Rechnung gewandelt" : ""}
              </p>
            </div>
            <span className="text-[12.5px] font-semibold text-ink">{money(a.brutto)}</span>
            <StatusPill status={a.status} />
            <Button klein variante="sekundaer" onClick={() => onOeffnen(a.id)}>
              Öffnen
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}