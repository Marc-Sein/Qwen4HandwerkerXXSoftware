/** Rechnungen — Office-Tabelle mit Filtern, Detail-Drawer und Rechnungs-Wizard. */
import { useEffect, useMemo, useState } from "react";
import { FileText, Plus, Trash2, Wand2 } from "lucide-react";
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
        />
      )}

      <RechnungsWizard
        offen={wizard}
        kunden={kunden}
        query={query}
        onSchliessen={() => setWizard(false)}
        onGespeichert={(id) => {
          setWizard(false);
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
}: {
  id: number;
  onSchliessen: () => void;
  onGeaendert: () => void;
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
            <Button klein onClick={() => setFinalisieren(true)}>
              Finalisieren
            </Button>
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

/* ---------------------------------------------------------------- Wizard */

interface Position {
  beschreibung: string;
  menge: string;
  einzelpreis: string;
  ustSatz: string;
}

function RechnungsWizard({
  offen,
  kunden,
  query,
  onSchliessen,
  onGespeichert,
}: {
  offen: boolean;
  kunden: Kunde[];
  query: URLSearchParams;
  onSchliessen: () => void;
  onGespeichert: (id: number) => void;
}) {
  const toast = useToast();
  const [kundeId, setKundeId] = useState("");
  const [positionen, setPositionen] = useState<Position[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [lade, setLade] = useState(false);

  useEffect(() => {
    if (!offen) return;
    setFehler(null);
    setKundeId(query.get("kunde") ?? (kunden[0] ? String(kunden[0].id) : ""));
    const titel = query.get("titel") ?? "";
    setPositionen(
      titel
        ? [{ beschreibung: titel, menge: "1", einzelpreis: "", ustSatz: "19" }]
        : [{ beschreibung: "", menge: "1", einzelpreis: "", ustSatz: "19" }],
    );
  }, [offen]); // eslint-disable-line react-hooks/exhaustive-deps

  const summen = useMemo(() => {
    let netto = 0;
    let ust = 0;
    for (const p of positionen) {
      const n = Number(p.menge || 0) * Number(p.einzelpreis || 0);
      netto += n;
      ust += n * (Number(p.ustSatz || 0) / 100);
    }
    return { netto, ust, brutto: netto + ust };
  }, [positionen]);

  const setzen = (i: number, feld: keyof Position, wert: string) =>
    setPositionen((ps) => ps.map((p, idx) => (idx === i ? { ...p, [feld]: wert } : p)));

  const speichern = async () => {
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
      if (pos.length === 0) throw new Error("Mindestens eine Position mit Text nötig.");
      const terminIds = query.get("termin") ? [Number(query.get("termin"))] : undefined;
      const r = await api<{ id: number }>("/api/rechnungen", "POST", {
        kundeId: Number(kundeId),
        terminIds,
        positionen: pos,
      });
      toast("Entwurf angelegt.");
      onGespeichert(r.id);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Speichern fehlgeschlagen.");
    } finally {
      setLade(false);
    }
  };

  if (!offen) return null;

  return (
    <Dialog offen onSchliessen={onSchliessen} titel="Rechnung (Entwurf) anlegen" breite="sm:max-w-2xl">
      <div className="flex flex-col gap-3">
        {fehler && <p className="rounded-xl border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">{fehler}</p>}
        <Feld label="Kunde">
          <select className={eingabeKlasse} value={kundeId} onChange={(e) => setKundeId(e.target.value)}>
            {kunden.map((k) => (
              <option key={k.id} value={k.id}>
                {k.vorname} {k.nachname}
              </option>
            ))}
          </select>
        </Feld>

        <div className="rounded-xl border border-line">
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

        <div className="flex justify-end gap-2">
          <Button variante="sekundaer" onClick={onSchliessen}>
            Abbrechen
          </Button>
          <Button lade={lade} onClick={speichern}>
            Als Entwurf speichern
          </Button>
        </div>
      </div>
    </Dialog>
  );
}