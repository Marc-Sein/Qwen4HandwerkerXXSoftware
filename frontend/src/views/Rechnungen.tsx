/** Rechnungen — Office-Tabelle mit Filtern, Detail-Drawer und Rechnungs-Editor. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Bold, FileText, Italic, List, Plus, Trash2, Underline, Wand2 } from "lucide-react";
import { api } from "../api";
import { useRoute } from "../router";
import { datum, money } from "../format";
import { statusLabel } from "../labels";
import {
  BestaetigungsDialog,
  Button,
  Dialog,
  Feld,
  IconButton,
 Leerzustand,
  Skeleton,
  StatusPill,
  cx,
  eingabeKlasse,
  useToast,
} from "../ui";
import type { AnsichtProps, Kunde, Rechnung } from "./types";

const FILTER = [
  { wert: "alle", titel: "Alle" },
  { wert: "ENTWURF", titel: "Entwürfe" },
  { wert: "OFFEN", titel: "Offen" },
  { wert: "UEBERFAELLIG", titel: "Überfällig" },
  { wert: "BEZAHLT", titel: "Bezahlt" },
] as const;

export default function Rechnungen({ query }: AnsichtProps) {
  const route = useRoute();
  const toast = useToast();
  const [rechnungen, setRechnungen] = useState<Rechnung[]>([]);
  const [kunden, setKunden] = useState<Kunde[]>([]);
  const [filter, setFilter] = useState<string>(query.get("status") ?? "alle");
  const [laden, setLaden] = useState(true);
  const [fokusId, setFokusId] = useState<number | null>(query.get("fokus") ? Number(query.get("fokus")) : null);
  const [wizard, setWizard] = useState(query.get("neu") === "1");
  const [editorId, setEditorId] = useState<number | null>(null);

  const neuLaden = () => {
    setLaden(true);
    Promise.all([api<Rechnung[]>("/api/rechnungen"), api<Kunde[]>("/api/kunden")])
      .then(([r, k]) => {
        setRechnungen(r);
        setKunden(k);
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Rechnungen konnten nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, []);

  const gefiltert = useMemo(() => {
    let liste = rechnungen;
    if (filter === "ENTWURF") liste = liste.filter((r) => r.status === "ENTWURF");
    else if (filter === "OFFEN")
      liste = liste.filter((r) => r.status !== "ENTWURF" && r.zahlungsstatus !== "BEZAHLT");
    else if (filter === "UEBERFAELLIG") liste = liste.filter((r) => r.ueberfaellig);
    else if (filter === "BEZAHLT") liste = liste.filter((r) => r.zahlungsstatus === "BEZAHLT");
    return liste;
  }, [rechnungen, filter]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface p-2.5 shadow-card">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Statusfilter">
          {FILTER.map((f) => (
            <button
              key={f.wert}
              onClick={() => setFilter(f.wert)}
              aria-pressed={filter === f.wert}
              className={cx(
                "rounded-full px-3 py-1.5 text-[12.5px] font-medium transition",
                filter === f.wert ? "bg-accent text-white" : "bg-surface-soft text-ink-soft hover:bg-bg-soft",
              )}
            >
              {f.titel}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <Button icon={Wand2} onClick={() => setWizard(true)}>
          Neue Rechnung
        </Button>
      </div>

      {laden ? (
        <Skeleton anzahl={3} hoehe="h-12" />
      ) : gefiltert.length === 0 ? (
        <Leerzustand
          icon={FileText}
          titel="Keine Rechnungen"
          text="In diesem Filter ist nichts. Neue Rechnung über den Button oben — oder vom Termin aus im Kalender."
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
          <table className="tabelle min-w-[880px]">
            <thead>
              <tr>
                <th>Nummer</th>
                <th>Kunde</th>
                <th>Rechnungsdatum</th>
                <th>Fällig</th>
                <th>Status</th>
                <th>Zahlung</th>
                <th className="zahl">Brutto</th>
              </tr>
            </thead>
            <tbody>
              {gefiltert.map((r) => (
                <tr
                  key={r.id}
                  className="cursor-pointer"
                  onClick={() => setFokusId(r.id)}
                >
                  <td className="font-semibold">{r.nummer ?? `Entwurf #${r.id}`}</td>
                  <td>{r.kunde_vorname} {r.kunde_nachname}</td>
                  <td className="tabular-nums">{datum(r.datum)}</td>
                  <td className="tabular-nums">
                    {datum(r.faellig)}
                    {r.ueberfaellig && <span className="ml-1.5 text-danger">überfällig</span>}
                  </td>
                  <td><StatusPill status={r.status} /></td>
                  <td><StatusPill status={r.zahlungsstatus} /></td>
                  <td className="zahl font-semibold">{money(r.brutto)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {fokusId !== null && (
        <RechnungDrawer
          id={fokusId}
          onSchliessen={() => setFokusId(null)}
          onGeaendert={neuLaden}
          onEdit={(id) => {
            setFokusId(null);
            setEditorId(id);
          }}
        />
      )}

      <RechnungsEditor
        offen={wizard || editorId !== null}
        bearbeitungId={editorId}
        kunden={kunden}
        query={query}
        onSchliessen={() => {
          setWizard(false);
          setEditorId(null);
        }}
        onGespeichert={(id) => {
          setWizard(false);
          setEditorId(null);
          neuLaden();
          setFokusId(id);
        }}
      />
    </div>
  );
}

/* ---------------------------------------------------------------- Detail-Drawer */

function RechnungDrawer({
  id,
  onSchliessen,
  onGeaendert,
  onEdit,
}: {
  id: number;
  onSchliessen: () => void;
  onGeaendert: () => void;
  onEdit: (id: number) => void;
}) {
  const toast = useToast();
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [finalisieren, setFinalisieren] = useState(false);
  const [lade, setLade] = useState(false);

  useEffect(() => {
    api<Record<string, unknown>>(`/api/rechnungen/${id}`)
      .then(setDetail)
      .catch((e) => toast(e instanceof Error ? e.message : "Laden fehlgeschlagen.", true));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!detail) {
    return (
      <Dialog offen onSchliessen={onSchliessen} titel="Rechnung">
        <Skeleton anzahl={2} hoehe="h-10" />
      </Dialog>
    );
  }

  const positionen = (detail.positionen as Array<Record<string, unknown>>) ?? [];
  const istEntwurf = detail.status === "ENTWURF";

  return (
    <>
      <Dialog offen onSchliessen={onSchliessen} titel={String(detail.nummer ?? `Entwurf #${id}`)} breite="sm:max-w-2xl">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <StatusPill status={String(detail.status)} />
          <StatusPill status={String(detail.zahlungsstatus)} />
          <span className="flex-1" />
          <a href={`/api/druck/rechnung/${id}/pdf`} className="rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-[12.5px] font-medium">
            PDF
          </a>
          {String(detail.nummer ?? "") && (
            <a href={`/api/export/zugferd/${id}`} className="rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-[12.5px] font-medium">
              ZUGFeRD
            </a>
          )}
          {istEntwurf && (
            <>
              <Button klein variante="sekundaer" onClick={() => onEdit(id)}>
                Im Editor öffnen
              </Button>
              <Button klein onClick={() => setFinalisieren(true)}>
                Finalisieren
              </Button>
            </>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 text-[13px]">
          <p><span className="text-muted">Rechnungsdatum:</span> {datum(String(detail.datum))}</p>
          <p><span className="text-muted">Fällig:</span> {datum(String(detail.faellig))}</p>
          <p><span className="text-muted">Kunde:</span> {String(detail.kunde_snapshot ? (detail.kunde_snapshot as Record<string, string>).nachname ?? "" : "") || ""}</p>
          <p><span className="text-muted">Druck:</span> {statusLabel(String(detail.druck_status ?? "")) || "—"}</p>
        </div>

        <table className="tabelle mt-4">
          <thead>
            <tr>
              <th>Position</th>
              <th className="zahl">Menge</th>
              <th className="zahl">Einzelpreis</th>
              <th className="zahl">USt</th>
              <th className="zahl">Netto</th>
            </tr>
          </thead>
          <tbody>
            {positionen.map((p, i) => (
              <tr key={i}>
                <td>{String(p.beschreibung)}</td>
                <td className="zahl">{String(p.menge)}</td>
                <td className="zahl">{money(Number(p.einzelpreis))}</td>
                <td className="zahl">{String(p.ust_satz)}%</td>
                <td className="zahl">{money(Number(p.menge) * Number(p.einzelpreis))}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-3 flex justify-end gap-6 text-[13.5px]">
          <p><span className="text-muted">Netto:</span> <span className="font-semibold">{money(Number(detail.netto))}</span></p>
          <p><span className="text-muted">USt:</span> {money(Number(detail.ust))}</p>
          <p><span className="text-muted">Brutto:</span> <span className="font-semibold">{money(Number(detail.brutto))}</span></p>
        </div>

        {detail.notiz ? (
          <p className="mt-3 rounded-xl bg-surface-soft p-3 text-[13px] whitespace-pre-line">{String(detail.notiz)}</p>
        ) : null}
      </Dialog>

      <BestaetigungsDialog
        offen={finalisieren}
        titel="Rechnung finalisieren?"
        text="Nach dem Finalisieren ist die Rechnung unveränderbar (GoBD). Die Nummer wird dauerhaft vergeben. Korrektur später nur per Gutschrift."
        bestaetigenLabel="Finalisieren"
        lade={lade}
        onAbbrechen={() => setFinalisieren(false)}
        onBestaetige={async () => {
          setLade(true);
          try {
            const r = await api<{ nummer: string }>(`/api/rechnungen/${id}/finalisieren`, "POST", {});
            toast(`Rechnung finalisiert: ${r.nummer}`);
            setFinalisieren(false);
            onGeaendert();
            api<Record<string, unknown>>(`/api/rechnungen/${id}`).then(setDetail).catch(() => {});
          } catch (e) {
            toast(e instanceof Error ? e.message : "Finalisieren fehlgeschlagen.", true);
          } finally {
            setLade(false);
          }
        }}
      />
    </>
  );
}

/* ---------------------------------------------------------------- Rechnungs-Editor */

interface Position {
  beschreibung: string;
  menge: string;
  einzelpreis: string;
  ustSatz: string;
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

/** Live-Checkliste der Pflichtangaben nach § 14 Abs. 4 UStG. */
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
  offen,
  kunden,
  query,
  bearbeitungId,
  onSchliessen,
  onGespeichert,
}: {
  offen: boolean;
  kunden: Kunde[];
  query: URLSearchParams;
  bearbeitungId: number | null;
  onSchliessen: () => void;
  onGespeichert: (id: number) => void;
}) {
  const toast = useToast();
  const [kundeId, setKundeId] = useState("");
  const [datum, setDatum] = useState("");
  const [faellig, setFaellig] = useState("");
  const [leistung, setLeistung] = useState("");
  const [briefHtml, setBriefHtml] = useState("");
  const [positionen, setPositionen] = useState<Position[]>([]);
  const [firma, setFirma] = useState<Firmenkopf | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [lade, setLade] = useState(false);
  const [geladen, setGeladen] = useState(false);
  const briefRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!offen) {
      setGeladen(false);
      return;
    }
    setFehler(null);
    api<Firmenkopf>("/api/einstellungen/firma").then(setFirma).catch(() => {});
    if (bearbeitungId !== null) {
      api<Record<string, unknown>>(`/api/rechnungen/${bearbeitungId}`)
        .then((d) => {
          const r = (d.rechnung ?? {}) as Record<string, unknown>;
          setKundeId(String(r.kunde_id ?? ""));
          setDatum(String(r.datum ?? "").slice(0, 10));
          setFaellig(String(r.faellig ?? "").slice(0, 10));
          setLeistung(String(r.leistung_datum ?? "").slice(0, 10));
          setBriefHtml(String(r.brief ?? ""));
          setPositionen(
            ((d.positionen as Array<Record<string, unknown>>) ?? []).map((p) => ({
              beschreibung: String(p.beschreibung ?? ""),
              menge: String(p.menge ?? "1"),
              einzelpreis: String(p.einzelpreis ?? ""),
              ustSatz: String(p.ust_satz ?? "19"),
            })),
          );
          setGeladen(true);
        })
        .catch((e) => toast(e instanceof Error ? e.message : "Rechnung konnte nicht geladen werden.", true));
    } else {
      const heute = new Date().toISOString().slice(0, 10);
      const spaeter = new Date(`${heute}T00:00:00Z`);
      spaeter.setUTCDate(spaeter.getUTCDate() + 14);
      setDatum(heute);
      setFaellig(spaeter.toISOString().slice(0, 10));
      setLeistung("");
      setBriefHtml("");
      setKundeId(query.get("kunde") ?? (kunden[0] ? String(kunden[0].id) : ""));
      const titel = query.get("titel") ?? "";
      setPositionen([{ beschreibung: titel, menge: "1", einzelpreis: "", ustSatz: "19" }]);
      setGeladen(true);
    }
  }, [offen, bearbeitungId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Brief-Fläche befüllen, sobald der Inhalt geladen ist — uncontrolled, damit der
  // Cursor beim Tippen springt-frei bleibt.
  useEffect(() => {
    if (geladen && briefRef.current) briefRef.current.innerHTML = briefHtml;
  }, [geladen, bearbeitungId]); // eslint-disable-line react-hooks/exhaustive-deps

  const kunde = kunden.find((k) => String(k.id) === kundeId);
  const kleinunternehmer = firma?.kleinunternehmer === true;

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
  const alleOk = checks.every((c) => c.ok);

  const speichern = async (finalisieren: boolean) => {
    setLade(true);
    setFehler(null);
    try {
      const pos = positionen
        .filter((p) => p.beschreibung.trim().length > 0)
        .map((p) => ({
          beschreibung: p.beschreibung.trim(),
          menge: Number(p.menge),
          einzelpreis: Number(p.einzelpreis),
          ustSatz: Number(p.ustSatz),
        }));
      if (!kundeId) throw new Error("Bitte einen Empfänger wählen.");
      if (pos.length === 0) throw new Error("Mindestens eine Position mit Text nötig.");
      const body = {
        kundeId: Number(kundeId),
        datum: datum || undefined,
        faellig: faellig || undefined,
        leistungDatums: leistung || undefined,
        brief: briefRef.current?.innerHTML ?? briefHtml,
        positionen: pos,
      };
      let id = bearbeitungId;
      if (id === null) {
        const terminIds = query.get("termin") ? [Number(query.get("termin"))] : undefined;
        const r = await api<{ id: number }>("/api/rechnungen", "POST", { ...body, terminIds });
        id = r.id;
      } else {
        await api<unknown>(`/api/rechnungen/${id}`, "PUT", body);
      }
      if (finalisieren) {
        await api<{ nummer: string }>(`/api/rechnungen/${id}/finalisieren`, "POST", {});
        toast("Rechnung finalisiert.");
      } else {
        toast("Entwurf gespeichert.");
      }
      onGespeichert(id);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Speichern fehlgeschlagen.");
    } finally {
      setLade(false);
    }
  };

  if (!offen) return null;

  const firmaZeilen = [firma?.strasse, `${firma?.plz ?? ""} ${firma?.ort ?? ""}`.trim()].filter(Boolean);
  const kundeZeilen = [
    kunde?.hsnummer ? `${kunde.strasse ?? ""} ${kunde.hsnummer}` : kunde?.strasse,
    `${kunde?.plz ?? ""} ${kunde?.ort ?? ""}`.trim(),
  ].filter(Boolean);
  const erstePos = positionen.find((p) => p.beschreibung.trim());

  return (
    <Dialog
      offen
      onSchliessen={onSchliessen}
      titel={bearbeitungId === null ? "Neue Rechnung schreiben" : "Rechnung schreiben"}
      breite="sm:max-w-5xl"
    >
      <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
        {/* ---- Links: Kopf, Brief-Editor, Positionen ---- */}
        <div className="flex flex-col gap-3">
          {fehler && (
            <p className="rounded-xl border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">{fehler}</p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Feld label="Empfänger">
              <select className={eingabeKlasse} value={kundeId} onChange={(e) => setKundeId(e.target.value)}>
                <option value="">— wählen —</option>
                {kunden.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.vorname} {k.nachname}
                  </option>
                ))}
              </select>
            </Feld>
            <Feld label="Leistungsdatum">
              <input type="date" className={eingabeKlasse} value={leistung} onChange={(e) => setLeistung(e.target.value)} />
            </Feld>
            <Feld label="Rechnungsdatum">
              <input type="date" className={eingabeKlasse} value={datum} onChange={(e) => setDatum(e.target.value)} />
            </Feld>
            <Feld label="Fällig am">
              <input type="date" className={eingabeKlasse} value={faellig} onChange={(e) => setFaellig(e.target.value)} />
            </Feld>
          </div>

          <div className="rounded-[20px] border border-line bg-surface p-3">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <IconButton label="Fett" icon={Bold} onClick={() => formatieren("bold")} />
              <IconButton label="Kursiv" icon={Italic} onClick={() => formatieren("italic")} />
              <IconButton label="Unterstreichen" icon={Underline} onClick={() => formatieren("underline")} />
              <IconButton label="Aufzählung" icon={List} onClick={() => formatieren("insertUnorderedList")} />
              <span className="flex-1" />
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
            <div
              ref={briefRef}
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="Brief an den Kunden"
              className={cx(eingabeKlasse, "min-h-[200px] whitespace-pre-wrap p-3 text-[13.5px] leading-relaxed")}
              onInput={(e) => setBriefHtml((e.target as HTMLDivElement).innerHTML)}
            />
            <p className="mt-1.5 text-[11.5px] text-muted">
              Hier schreiben Sie dem Kunden einen echten Brief — Anrede, Text, Gruß. Die Leistungen stehen darunter
              als Tabelle.
            </p>
          </div>

          <div className="rounded-[20px] border border-line">
            <div className="grid grid-cols-[1fr_70px_110px_70px_36px] gap-2 border-b border-line bg-surface-soft px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <span>Leistung</span>
              <span className="text-right">Menge</span>
              <span className="text-right">Einzelpreis</span>
              <span className="text-right">USt %</span>
              <span />
            </div>
            {positionen.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_70px_110px_70px_36px] items-center gap-2 px-2 py-1.5">
                <input
                  className={cx(eingabeKlasse, "h-9")}
                  placeholder="z. B. Sanierungsarbeiten Badezimmer"
                  value={p.beschreibung}
                  onChange={(e) => setzen(i, "beschreibung", e.target.value)}
                />
                <input className={cx(eingabeKlasse, "h-9 text-right")} inputMode="decimal" value={p.menge} onChange={(e) => setzen(i, "menge", e.target.value)} />
                <input className={cx(eingabeKlasse, "h-9 text-right")} inputMode="decimal" placeholder="0,00" value={p.einzelpreis} onChange={(e) => setzen(i, "einzelpreis", e.target.value)} />
                <input className={cx(eingabeKlasse, "h-9 text-right")} inputMode="numeric" value={p.ustSatz} onChange={(e) => setzen(i, "ustSatz", e.target.value)} />
                <IconButton
                  label="Position entfernen"
                  icon={Trash2}
                  onClick={() => setPositionen((ps) => ps.filter((_, idx) => idx !== i))}
                />
              </div>
            ))}
          </div>
          <Button
            variante="sekundaer"
            klein
            icon={Plus}
            className="self-start"
            onClick={() => setPositionen((ps) => [...ps, { beschreibung: "", menge: "1", einzelpreis: "", ustSatz: "19" }])}
          >
            Position hinzufügen
          </Button>

          <div className="flex justify-end gap-6 rounded-xl bg-surface-soft px-4 py-3 text-[13.5px]">
            <p><span className="text-muted">Netto:</span> <span className="font-semibold">{money(summen.netto)}</span></p>
            <p><span className="text-muted">USt:</span> <span className="font-semibold">{money(summen.ust)}</span></p>
            <p><span className="text-muted">Brutto:</span> <span className="font-semibold">{money(summen.brutto)}</span></p>
          </div>
        </div>

        {/* ---- Rechts: Rechtscheck + Live-Vorschau ---- */}
        <div className="flex flex-col gap-3">
          <div className="rounded-[20px] border border-line bg-surface p-3">
            <p className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-muted">Recht (Finanzamt)</p>
            <ul className="flex flex-col gap-1">
              {checks.map((c, i) => (
                <li key={i} className="flex items-center gap-2 text-[12.5px]">
                  <span className={cx("h-2 w-2 shrink-0 rounded-full", c.ok ? "bg-success" : "bg-danger")} />
                  <span className={c.ok ? "text-ink-soft" : "text-danger"}>{c.text}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-[20px] border border-line bg-surface-soft p-4 text-[12.5px] leading-relaxed">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Vorschau</p>
            <p className="mt-2 font-semibold">{firma?.name ?? ""}</p>
            {firmaZeilen.map((z, i) => (
              <p key={i} className="text-muted">{z}</p>
            ))}
            <div className="mt-3 text-right">
              <p className="font-semibold">{kunde ? `${kunde.vorname} ${kunde.nachname}` : "Empfänger"}</p>
              {kundeZeilen.map((z, i) => (
                <p key={i} className="text-muted">{z}</p>
              ))}
            </div>
            <p className="mt-3 text-right text-muted">
              {firma?.ort ? `${firma.ort}, ` : ""}
              {datum ? datum.split("-").reverse().join(".") : ""}
            </p>
            <p className="mt-3 font-semibold">
              Rechnung — {erstePos?.beschreibung ?? "Leistung"}
            </p>
            <div
              className="mt-2"
              dangerouslySetInnerHTML={{
                __html: briefHtml || '<span class="text-muted">Ihr Brief an den Kunden erscheint hier.</span>',
              }}
            />
            <table className="mt-3 w-full text-[11.5px]">
              <thead>
                <tr className="text-muted">
                  <th className="text-left">Leistung</th>
                  <th className="text-right">Menge</th>
                  <th className="text-right">Netto</th>
                </tr>
              </thead>
              <tbody>
                {positionen
                  .filter((p) => p.beschreibung.trim())
                  .map((p, i) => (
                    <tr key={i}>
                      <td>{p.beschreibung}</td>
                      <td className="text-right tabular-nums">{p.menge}</td>
                      <td className="text-right tabular-nums">
                        {money(Number(p.menge || 0) * Number(p.einzelpreis || 0))}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            <div className="mt-2 flex justify-end gap-4">
              <span>Netto {money(summen.netto)}</span>
              <span>USt {money(summen.ust)}</span>
              <span className="font-semibold">Brutto {money(summen.brutto)}</span>
            </div>
            {kleinunternehmer && (
              <p className="mt-2 text-muted">Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.</p>
            )}
          </div>
        </div>
      </div>

      {!alleOk && (
        <p className="mt-3 text-[12px] text-amber">
          Rechtscheck noch unvollständig — Finalisieren ist möglich, aber bitte die roten Punkte oben beachten.
        </p>
      )}

      <div className="mt-4 flex justify-end gap-2">
        <Button variante="sekundaer" onClick={onSchliessen}>
          Schließen
        </Button>
        <Button variante="sekundaer" lade={lade} onClick={() => speichern(false)}>
          Als Entwurf speichern
        </Button>
        <Button lade={lade} onClick={() => speichern(true)}>
          Speichern &amp; finalisieren
        </Button>
      </div>
    </Dialog>
  );
}