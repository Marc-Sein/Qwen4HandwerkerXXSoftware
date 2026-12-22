/** Rechnungen — das Schreibprogramm: das Blatt in Vollansicht, wie in einem Textverarbeitungsprogramm. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Bold, Italic, List, Trash2, Underline } from "lucide-react";
import { api } from "../api";
import { money } from "../format";
import {
  BestaetigungsDialog,
  Button,
  Feld,
  IconButton,
  Skeleton,
  StatusPill,
  eingabeKlasse,
  useToast,
} from "../ui";
import type { AnsichtProps, Kunde } from "./types";

export default function Rechnungen({ query }: AnsichtProps) {
  const [kunden, setKunden] = useState<Kunde[]>([]);
  const [laden, setLaden] = useState(true);
  const [editId, setEditId] = useState<number | null>(query.get("edit") ? Number(query.get("edit")) : null);

  useEffect(() => {
    api<Kunde[]>("/api/kunden")
      .then(setKunden)
      .catch(() => {})
      .finally(() => setLaden(false));
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[15px] font-semibold tracking-tight">
          {editId === null ? "Rechnung schreiben" : "Rechnung überarbeiten"}
        </p>
        <span className="flex-1" />
        {editId !== null && (
          <Button variante="sekundaer" onClick={() => setEditId(null)}>
            Neue Rechnung
          </Button>
        )}
      </div>

      {laden ? (
        <Skeleton anzahl={2} hoehe="h-24" />
      ) : (
        <RechnungsEditor
          kunden={kunden}
          query={query}
          bearbeitungId={editId}
          onGespeichert={setEditId}
        />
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
  onGespeichert,
}: {
  kunden: Kunde[];
  query: URLSearchParams;
  bearbeitungId: number | null;
  onGespeichert: (id: number | null) => void;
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
  const [gate, setGate] = useState(false);
  const [nummer, setNummer] = useState<string | null>(null);
  const [schreibbar, setSchreibbar] = useState(true);
  const [empfaangerText, setEmpfaangerText] = useState("");
  const [sucheOffen, setSucheOffen] = useState(false);
  const briefRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setFehler(null);
    api<Firmenkopf>("/api/einstellungen/firma").then(setFirma).catch(() => {});
    if (bearbeitungId !== null) {
      api<Record<string, unknown>>(`/api/rechnungen/${bearbeitungId}`)
        .then((d) => {
          const r = (d.rechnung ?? {}) as Record<string, unknown>;
          setSchreibbar(String(r.status ?? "ENTWURF") === "ENTWURF");
          setKundeId(String(r.kunde_id ?? ""));
          setDatum(String(r.datum ?? "").slice(0, 10));
          setFaellig(String(r.faellig ?? "").slice(0, 10));
          setLeistung(String(r.leistung_datum ?? "").slice(0, 10));
          setBriefHtml(String(r.brief ?? ""));
          setNummer(String(r.nummer ?? "") || null);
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
      setSchreibbar(true);
      const heute = new Date().toISOString().slice(0, 10);
      const spaeter = new Date(`${heute}T00:00:00Z`);
      spaeter.setUTCDate(spaeter.getUTCDate() + 14);
      setDatum(heute);
      setFaellig(spaeter.toISOString().slice(0, 10));
      setLeistung("");
      setBriefHtml("");
      setNummer(null);
      setKundeId(query.get("kunde") ?? (kunden[0] ? String(kunden[0].id) : ""));
      const titel = query.get("titel") ?? "";
      setPositionen([{ beschreibung: titel, menge: "1", einzelpreis: "", ustSatz: "19" }]);
      setGeladen(true);
    }
  }, [bearbeitungId]); // eslint-disable-line react-hooks/exhaustive-deps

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
        onGespeichert(id);
      } else {
        await api<unknown>(`/api/rechnungen/${id}`, "PUT", body);
      }
      if (finalisieren) {
        await api<{ nummer: string }>(`/api/rechnungen/${id}/finalisieren`, "POST", {});
        toast("Rechnung finalisiert.");
        setSchreibbar(false);
      } else {
        toast("Entwurf gespeichert.");
      }
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Speichern fehlgeschlagen.");
    } finally {
      setLade(false);
    }
  };

  if (!geladen) return <Skeleton anzahl={2} hoehe="h-24" />;

  const firmaZeilen = [firma?.strasse, `${firma?.plz ?? ""} ${firma?.ort ?? ""}`.trim()].filter(Boolean);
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

  return (
    <>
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
        {/* Briefkopf (DIN 5008 Form B) — mittig über dem Blatt */}
        <div className="text-center">
          <p className="text-[15px] font-semibold tracking-tight">{firma?.name ?? ""}</p>
          {firmaZeilen.map((z, i) => (
            <p key={i} className="text-[12.5px] text-muted">
              {z}
            </p>
          ))}
          {firmaKontakt && <p className="text-[12.5px] text-muted">{firmaKontakt}</p>}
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
          <div className="flex-1 space-y-0.5 text-[12px] text-muted">
            <p>
              Rechnungsnr.: <span className="text-ink">{nummer ?? "…"}</span>
            </p>
            <p>
              Rechnungsdatum: <span className="text-ink">{datum ? datum.split("-").reverse().join(".") : ""}</span>
            </p>
            <p>
              Leistungsdatum: <span className="text-ink">{leistung ? leistung.split("-").reverse().join(".") : ""}</span>
            </p>
            <p>
              Kundennummer: <span className="text-ink">{kunde?.nummer ?? ""}</span>
            </p>
          </div>
        </div>

        <p className="mt-5 text-[14px] font-semibold tracking-tight">
          Rechnung{nummer ? ` Nr. ${nummer}` : ""} — {erstePos?.beschreibung ?? ""}
        </p>

        <table className="mt-3 w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="border-b border-line text-[10.5px] uppercase tracking-wider text-muted">
              <th className="py-1.5 text-left font-medium">Leistung</th>
              <th className="w-[64px] text-right font-medium">Menge</th>
              <th className="w-[92px] text-right font-medium">Einzelpreis</th>
              <th className="w-[56px] text-right font-medium">USt %</th>
              <th className="w-[92px] text-right font-medium">Netto</th>
              <th className="w-[30px]" />
            </tr>
          </thead>
          <tbody>
            {positionen.map((p, i) => (
              <tr key={i} className="border-b border-line/60 align-top">
                <td className="py-1 pr-2">
                  <input
                    className="w-full bg-transparent text-[12.5px] outline-none placeholder:text-muted/50"
                    placeholder="Leistung"
                    value={p.beschreibung}
                    disabled={!schreibbar}
                    onChange={(e) => setzen(i, "beschreibung", e.target.value)}
                  />
                </td>
                <td className="py-1">
                  <input
                    className="w-full bg-transparent text-right text-[12.5px] outline-none"
                    inputMode="decimal"
                    value={p.menge}
                    disabled={!schreibbar}
                    onChange={(e) => setzen(i, "menge", e.target.value)}
                  />
                </td>
                <td className="py-1">
                  <input
                    className="w-full bg-transparent text-right text-[12.5px] outline-none"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={p.einzelpreis}
                    disabled={!schreibbar}
                    onChange={(e) => setzen(i, "einzelpreis", e.target.value)}
                  />
                </td>
                <td className="py-1">
                  <input
                    className="w-full bg-transparent text-right text-[12.5px] outline-none"
                    inputMode="numeric"
                    value={p.ustSatz}
                    disabled={!schreibbar}
                    onChange={(e) => setzen(i, "ustSatz", e.target.value)}
                  />
                </td>
                <td className="py-1 text-right tabular-nums">
                  {money(Number(p.menge || 0) * Number(p.einzelpreis || 0))}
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
            onClick={() => setPositionen((ps) => [...ps, { beschreibung: "", menge: "1", einzelpreis: "", ustSatz: "19" }])}
          >
            + Zeile
          </button>
        )}

        <div className="mt-5 flex flex-col items-center gap-0.5 text-[13px]">
          <p className="text-muted">
            Netto: <span className="tabular-nums text-ink">{money(summen.netto)}</span>
          </p>
          {!kleinunternehmer && (
            <p className="text-muted">
              Umsatzsteuer: <span className="tabular-nums text-ink">{money(summen.ust)}</span>
            </p>
          )}
          <p className="font-semibold">
            Gesamtbetrag: <span className="tabular-nums">{money(summen.brutto)}</span>
          </p>
          {kleinunternehmer && (
            <p className="text-[11.5px] text-muted">Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.</p>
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

        {footerZeilen.length > 0 && (
          <p className="mt-auto border-t border-line pt-2 text-[11px] text-muted">{footerZeilen.join(" · ")}</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {schreibbar ? (
          <>
            <Button variante="sekundaer" lade={lade} onClick={() => speichern(false)}>
              Entwurf speichern
            </Button>
            <Button lade={lade} onClick={finalisierenKlick}>
              Finalisieren
            </Button>
          </>
        ) : (
          <>
            <StatusPill status="FINALISIERED" />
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
          </>
        )}
      </div>

      <BestaetigungsDialog
        offen={gate}
        titel="Pflichtangaben fehlen noch"
        text={`Für eine ordnungsgemäße Rechnung fehlen: ${fehlend.map((f) => f.text).join(", ")}.`}
        bestaetigenLabel="Trotzdem finalisieren"
        lade={lade}
        onAbbrechen={() => setGate(false)}
        onBestaetige={async () => {
          setGate(false);
          await speichern(true);
        }}
      />
    </>
  );
}