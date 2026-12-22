/** Kunden — Such-first-Liste mit Salden-Badges, Detail-Drawer, Quick-Actions. */
import { useEffect, useState } from "react";
import { Heart, Mail, Phone, Plus, Search, UserPlus } from "lucide-react";
import { api } from "../api";
import { navigate } from "../router";
import { datum, money } from "../format";
import { StatusPill } from "../ui";
import {
  Avatar,
  Button,
  Dialog,
  Feld,
  IconButton,
  Skeleton,
  cx,
  eingabeKlasse,
  useDebounced,
  useToast,
  Leerzustand,
} from "../ui";
import type { AnsichtProps, Kunde } from "./types";

interface Saldo {
  kundeId: number;
  name: string;
  offenerBetrag: number;
  bezahlterBetrag: number;
  anzahlOffen: number;
  ueberfaellig: boolean;
}

export default function Kunden({ query }: AnsichtProps) {
  const toast = useToast();
  const [kunden, setKunden] = useState<Kunde[]>([]);
  const [salden, setSalden] = useState<Map<number, Saldo>>(new Map());
  const [suche, setSuche] = useState(query.get("q") ?? "");
  const debounced = useDebounced(suche, 200);
  const [auswahl, setAuswahl] = useState<Kunde | "neu" | null>(null);
  const [laden, setLaden] = useState(true);

  const neuLaden = () => {
    Promise.all([api<Kunde[]>("/api/kunden"), api<Saldo[]>("/api/buchhaltung/wer-hat-bezahlt")])
      .then(([k, s]) => {
        setKunden(k);
        setSalden(new Map(s.map((x) => [x.kundeId, x])));
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Kunden konnten nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, []);

  const begriff = debounced.trim().toLowerCase();
  const gefiltert = kunden.filter((k) => {
    if (!begriff) return true;
    const hay = `${k.vorname} ${k.nachname} ${k.strasse ?? ""} ${k.plz ?? ""} ${k.ort ?? ""} ${k.email ?? ""} ${k.telefon ?? ""}`.toLowerCase();
    return hay.includes(begriff);
  });
  const sortiert = [...gefiltert].sort(
    (a, b) => a.nachname.localeCompare(b.nachname, "de") || a.vorname.localeCompare(b.vorname, "de"),
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface p-2.5 shadow-card">
        <span className="flex h-9 flex-1 min-w-52 items-center gap-2 rounded-xl border border-line bg-surface-soft px-3">
          <Search size={15} className="text-muted" />
          <input
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted"
            placeholder="Name, Ort, Straße, E-Mail suchen …"
            value={suche}
            onChange={(e) => setSuche(e.target.value)}
          />
        </span>
        <Button icon={UserPlus} onClick={() => setAuswahl("neu")}>
          Neuer Kunde
        </Button>
      </div>

      {laden ? (
        <Skeleton anzahl={4} hoehe="h-14" />
      ) : sortiert.length === 0 ? (
        <Leerzustand
          icon={Search}
          titel="Keine Treffer"
          text={begriff ? `Für „${debounced}" nichts gefunden.` : "Noch keine Kunden angelegt."}
          aktion={!begriff && <Button icon={UserPlus} onClick={() => setAuswahl("neu")}>Ersten Kunden anlegen</Button>}
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          <ul className="divide-y divide-line">
            {sortiert.map((k) => {
              const s = salden.get(k.id);
              return (
                <li key={k.id}>
                  <button
                    onClick={() => setAuswahl(k)}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition hover:bg-surface-soft"
                  >
                    <Avatar name={`${k.vorname} ${k.nachname}`} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-ink">
                        {k.nachname}, {k.vorname}
                        {k.vip === 1 && <Heart size={12} className="fill-danger text-danger" aria-label="VIP" />}
                      </span>
                      <span className="block truncate text-[12px] text-muted">
                        {[k.strasse, k.hsnummer, k.plz, k.ort].filter(Boolean).join(" ")}
                      </span>
                    </span>
                    {s && s.anzahlOffen > 0 && (
                      <span
                        className={cx(
                          "rounded-full px-2 py-0.5 text-[11.5px] font-semibold",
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
        </div>
      )}

      <KundenDrawer
        auswahl={auswahl}
        onSchliessen={() => setAuswahl(null)}
        onGespeichert={() => {
          setAuswahl(null);
          neuLaden();
        }}
      />
    </div>
  );
}

function KundenDrawer({
  auswahl,
  onSchliessen,
  onGespeichert,
}: {
  auswahl: Kunde | "neu" | null;
  onSchliessen: () => void;
  onGespeichert: () => void;
}) {
  const toast = useToast();
  const istNeu = auswahl === "neu";
  const k = istNeu ? null : auswahl;

  const [felder, setFelder] = useState<Record<string, string>>({});
  const [vip, setVip] = useState(0);
  const [vorgaenge, setVorgaenge] = useState<{
    rechnungen: Array<Record<string, unknown>>;
    mahnungen: Array<Record<string, unknown>>;
  } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [lade, setLade] = useState(false);

  useEffect(() => {
    setFehler(null);
    setFelder({
      anrede: k?.anrede ?? "",
      vorname: k?.vorname ?? "",
      nachname: k?.nachname ?? "",
      strasse: k?.strasse ?? "",
      hsnummer: k?.hsnummer ?? "",
      plz: k?.plz ?? "",
      ort: k?.ort ?? "",
      telefon: k?.telefon ?? "",
      email: k?.email ?? "",
      notizen: k?.notizen ?? "",
      bemerkung_1: k?.bemerkung_1 ?? "",
      bemerkung_2: k?.bemerkung_2 ?? "",
      bemerkung_3: k?.bemerkung_3 ?? "",
    });
    setVip(k?.vip ?? 0);
    setVorgaenge(null);
    if (k) {
      api<{ rechnungen: Array<Record<string, unknown>>; mahnungen: Array<Record<string, unknown>> }>(
        `/api/kunden/${k.id}/vorgaenge`,
      )
        .then(setVorgaenge)
        .catch(() => {});
    }
  }, [auswahl]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!auswahl) return null;

  const setzen = (name: string, wert: string) => setFelder((f) => ({ ...f, [name]: wert }));

  const speichern = async () => {
    setLade(true);
    setFehler(null);
    try {
      const body = { ...felder, vip };
      if (istNeu) await api("/api/kunden", "POST", body);
      else await api(`/api/kunden/${k!.id}`, "PUT", body);
      toast(istNeu ? "Kunde angelegt." : "Kunde gespeichert.");
      onGespeichert();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Speichern fehlgeschlagen.");
    } finally {
      setLade(false);
    }
  };

  return (
    <Dialog offen onSchliessen={onSchliessen} titel={istNeu ? "Neuer Kunde" : `${k!.vorname} ${k!.nachname}`} breite="sm:max-w-2xl">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          {fehler && <p className="rounded-xl border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">{fehler}</p>}
          {!istNeu && (k!.telefon || k!.email) && (
            <div className="flex gap-2">
              {k!.telefon && (
                <a href={`tel:${k!.telefon}`} className="flex items-center gap-1.5 rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-[12.5px] font-medium">
                  <Phone size={13} /> {k!.telefon}
                </a>
              )}
              {k!.email && (
                <a href={`mailto:${k!.email}`} className="flex items-center gap-1.5 rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-[12.5px] font-medium">
                  <Mail size={13} /> E-Mail
                </a>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Feld label="Anrede">
              <input className={eingabeKlasse} value={felder.anrede ?? ""} onChange={(e) => setzen("anrede", e.target.value)} />
            </Feld>
            <Feld label="VIP">
              <select className={eingabeKlasse} value={vip} onChange={(e) => setVip(Number(e.target.value))}>
                <option value={0}>Nein</option>
                <option value={1}>Ja</option>
              </select>
            </Feld>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Feld label="Vorname">
              <input className={eingabeKlasse} value={felder.vorname ?? ""} onChange={(e) => setzen("vorname", e.target.value)} />
            </Feld>
            <Feld label="Nachname">
              <input className={eingabeKlasse} value={felder.nachname ?? ""} onChange={(e) => setzen("nachname", e.target.value)} required />
            </Feld>
          </div>
          <div className="grid grid-cols-[1fr_80px] gap-3">
            <Feld label="Straße">
              <input className={eingabeKlasse} value={felder.strasse ?? ""} onChange={(e) => setzen("strasse", e.target.value)} />
            </Feld>
            <Feld label="Nr.">
              <input className={eingabeKlasse} value={felder.hsnummer ?? ""} onChange={(e) => setzen("hsnummer", e.target.value)} />
            </Feld>
          </div>
          <div className="grid grid-cols-[100px_1fr] gap-3">
            <Feld label="PLZ">
              <input className={eingabeKlasse} value={felder.plz ?? ""} onChange={(e) => setzen("plz", e.target.value)} />
            </Feld>
            <Feld label="Ort">
              <input className={eingabeKlasse} value={felder.ort ?? ""} onChange={(e) => setzen("ort", e.target.value)} />
            </Feld>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Feld label="Telefon">
              <input className={eingabeKlasse} value={felder.telefon ?? ""} onChange={(e) => setzen("telefon", e.target.value)} />
            </Feld>
            <Feld label="E-Mail">
              <input type="email" className={eingabeKlasse} value={felder.email ?? ""} onChange={(e) => setzen("email", e.target.value)} />
            </Feld>
          </div>
          <div className="flex justify-end gap-2">
            <Button variante="sekundaer" onClick={onSchliessen}>
              Schließen
            </Button>
            <Button lade={lade} onClick={speichern}>
              Speichern
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <Feld label="Bemerkung 1">
            <input className={eingabeKlasse} value={felder.bemerkung_1 ?? ""} onChange={(e) => setzen("bemerkung_1", e.target.value)} />
          </Feld>
          <Feld label="Bemerkung 2">
            <input className={eingabeKlasse} value={felder.bemerkung_2 ?? ""} onChange={(e) => setzen("bemerkung_2", e.target.value)} />
          </Feld>
          <Feld label="Bemerkung 3">
            <input className={eingabeKlasse} value={felder.bemerkung_3 ?? ""} onChange={(e) => setzen("bemerkung_3", e.target.value)} />
          </Feld>
          <Feld label="Notizen">
            <textarea className={cx(eingabeKlasse, "min-h-16")} value={felder.notizen ?? ""} onChange={(e) => setzen("notizen", e.target.value)} />
          </Feld>
          {!istNeu && (
            <div className="rounded-xl border border-line bg-surface-soft p-3">
              <p className="mb-2 text-[12px] font-semibold uppercase tracking-wider text-muted">Vorgänge</p>
              {!vorgaenge ? (
                <p className="text-[12.5px] text-muted">Lade …</p>
              ) : (
                <ul className="flex flex-col gap-1.5 text-[12.5px]">
                  {(vorgaenge.rechnungen ?? []).map((r) => (
                    <li key={String(r.id)} className="flex items-center justify-between gap-2">
                      <button className="truncate font-medium text-accent hover:underline" onClick={() => { onSchliessen(); navigate("rechnungen", { fokus: String(r.id) }); }}>
                        {String(r.nummer ?? "Entwurf")} · {datum(String(r.datum))}
                      </button>
                      <span className="tabular-nums">{money(Number(r.brutto))}</span>
                    </li>
                  ))}
                  {(vorgaenge.mahnungen ?? []).map((m) => (
                    <li key={String(m.id)} className="flex items-center gap-2 text-muted">
                      <StatusPill status={String(m.status)} /> Mahnung {String(m.nummer ?? "")} Stufe {String(m.stufe)}
                    </li>
                  ))}
                  {(vorgaenge.rechnungen ?? []).length === 0 && (vorgaenge.mahnungen ?? []).length === 0 && (
                    <li className="text-muted">Keine Vorgänge.</li>
                  )}
                </ul>
              )}
              <div className="mt-3 flex gap-2">
                <Button klein variante="sekundaer" icon={Plus} onClick={() => { onSchliessen(); navigate("termine", { kunde: String(k!.id) }); }}>
                  Termin
                </Button>
                <Button klein variante="sekundaer" icon={Plus} onClick={() => { onSchliessen(); navigate("rechnungen", { neu: "1", kunde: String(k!.id) }); }}>
                  Rechnung
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}