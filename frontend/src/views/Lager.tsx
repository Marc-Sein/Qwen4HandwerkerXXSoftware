/**
 * Lager — Artikelkatalog und Bestandsfuehrung: Artikel anlegen/aendern,
 * EK-/UVP-Preise, Bewegungen (Eingang/Ausgang/Korrektur) und Historie.
 * Der Bestand ist der kumulierte Stand aller Bewegungen (GoBD, append-only).
 */
import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  ArrowLeftRight,
  Boxes,
  History,
  Pencil,
  Plus,
  Search,
} from "lucide-react";
import { api } from "../api";
import { datum, money, zeit } from "../format";
import {
  Button,
  Dialog,
  Feld,
  IconButton,
  Karte,
  Leerzustand,
  Skeleton,
  cx,
  eingabeKlasse,
  useToast,
} from "../ui";
import type { AnsichtProps } from "./types";

interface Artikel {
  id: number;
  sku: string;
  bezeichnung: string;
  beschreibung: string;
  kategori: string;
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
  const n = Number(wert.trim().replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

export default function LagerView({ admin, query }: AnsichtProps) {
  const [artikeln, setArtikeln] = useState<Artikel[] | null>(null);
  const [suche, setSuche] = useState(query.get("q") ?? "");
  const toast = useToast();

  // Artikel-Formular (anlegen/aendern)
  const [artikelOffen, setArtikelOffen] = useState(false);
  const [bearbeitung, setBearbeitung] = useState<Artikel | null>(null);
  const [fSku, setFSku] = useState("");
  const [fBez, setFBez] = useState("");
  const [fKat, setFKat] = useState("");
  const [fVkp, setFVkp] = useState("");
  const [fUst, setFUst] = useState("19");
  const [fEk, setFEk] = useState("");
  const [fUvp, setFUvp] = useState("");
  const [fMin, setFMin] = useState("");
  const [fBesch, setFBesch] = useState("");
  const [speichernLaeuft, setSpeichernLaeuft] = useState(false);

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

  const laden = useCallback(() => {
    api<Artikel[]>("/api/lager/artikel")
      .then(setArtikeln)
      .catch((e) => toast(e instanceof Error ? e.message : "Laden fehlgeschlagen.", true));
  }, [toast]);

  useEffect(laden, [laden]);

  // Suche (entprellt) — serverseitig ueber ?suche=
  useEffect(() => {
    const begriff = suche.trim();
    let lebt = true;
    const t = window.setTimeout(() => {
      api<Artikel[]>(
        begriff.length > 0 ? `/api/lager/artikel?suche=${encodeURIComponent(begriff)}` : "/api/lager/artikel",
      )
        .then((a) => {
          if (lebt) setArtikeln(a);
        })
        .catch(() => {
          if (lebt) setArtikeln([]);
        });
    }, 250);
    return () => {
      lebt = false;
      window.clearTimeout(t);
    };
  }, [suche]);

  function oeffneArtikel(a: Artikel | null) {
    setBearbeitung(a);
    setFSku(a?.sku ?? "");
    setFBez(a?.bezeichnung ?? "");
    setFKat(a?.kategori ?? "");
    setFVkp(a ? String(a.verkaufspreis) : "");
    setFUst(a ? String(a.ust_satz) : "19");
    setFEk(a && a.ek_preis > 0 ? String(a.ek_preis) : "");
    setFUvp(a && a.uvp_preis > 0 ? String(a.uvp_preis) : "");
    setFMin(a && a.mindestbestand > 0 ? String(a.mindestbestand) : "");
    setFBesch(a?.beschreibung ?? "");
    setArtikelOffen(true);
  }

  async function speichereArtikel() {
    if (!fSku.trim() || !fBez.trim() || !fVkp.trim()) {
      toast("SKU, Bezeichnung und Verkaufspreis sind erforderlich.", true);
      return;
    }
    setSpeichernLaeuft(true);
    try {
      const payload = {
        sku: fSku.trim(),
        bezeichnung: fBez.trim(),
        beschreibung: fBesch,
        kategori: fKat.trim(),
        verkaufspreis: zahl(fVkp),
        ustSatz: zahl(fUst) as 0 | 5 | 7 | 19,
        ekPreis: zahl(fEk),
        uvpPreis: zahl(fUvp),
        mindestbestand: zahl(fMin),
      };
      if (bearbeitung) {
        await api(`/api/lager/artikel/${bearbeitung.id}`, "PUT", payload);
        toast("Artikel gespeichert.");
      } else {
        await api("/api/lager/artikel", "POST", payload);
        toast("Artikel angelegt.");
      }
      setArtikelOffen(false);
      laden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Speichern fehlgeschlagen.", true);
    } finally {
      setSpeichernLaeuft(false);
    }
  }

  async function archivieren(a: Artikel) {
    try {
      await api(`/api/lager/artikel/${a.id}`, "PUT", { aktiv: 0 });
      toast(`"${a.bezeichnung}" archiviert.`);
      laden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Archivieren fehlgeschlagen.", true);
    }
  }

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
      laden();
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
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight">Lager</h2>
          <p className="text-[13px] text-muted">
            Artikelkatalog und Bestandsfuehrung — Einkaufspreise, Wareneingang, Warenausgang und
            Inventur. Bestandsabzug beim Kassen-Verkauf passiert automatisch.
          </p>
        </div>
        {admin && (
          <Button icon={Plus} onClick={() => oeffneArtikel(null)}>
            Artikel anlegen
          </Button>
        )}
      </div>

      <Karte
        titel={
          <span className="flex items-center gap-2">
            <Boxes size={15} className="text-accent" /> Artikel
          </span>
        }
      >
        <div className="relative mb-3">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            className={cx(eingabeKlasse, "pl-9")}
            placeholder="Suchen (SKU oder Bezeichnung) …"
            value={suche}
            onChange={(e) => setSuche(e.target.value)}
          />
        </div>

        {!artikeln ? (
          <Skeleton anzahl={4} />
        ) : artikeln.length === 0 ? (
          <Leerzustand icon={Boxes} titel="Keine Artikel" text="Lege den ersten Artikel an, um Bestände zu führen." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-white/8 text-left text-[11px] uppercase tracking-wider text-muted">
                  <th className="px-2 py-1.5">Artikel</th>
                  <th className="px-2 py-1.5">Kategorie</th>
                  <th className="px-2 py-1.5 text-right">Bestand</th>
                  <th className="px-2 py-1.5 text-right">VK netto</th>
                  <th className="px-2 py-1.5 text-right">USt</th>
                  <th className="px-2 py-1.5 text-right">EK</th>
                  <th className="px-2 py-1.5 text-right">UVP</th>
                  {admin && <th className="w-40 px-2 py-1.5" />}
                </tr>
              </thead>
              <tbody>
                {artikeln.map((a) => {
                  const niedrig = a.aktiv === 1 && a.mindestbestand > 0 && a.bestand <= a.mindestbestand;
                  return (
                    <tr
                      key={a.id}
                      className={cx(
                        "border-b border-white/5 last:border-0",
                        a.aktiv === 0 && "opacity-50",
                      )}
                    >
                      <td className="px-2 py-2">
                        <span className="block text-[13.5px] text-ink">{a.bezeichnung}</span>
                        <span className="block text-[11.5px] text-muted">{a.sku}</span>
                      </td>
                      <td className="px-2 py-2 text-muted">{a.kategori || "—"}</td>
                      <td className="px-2 py-2 text-right">
                        <span
                          className={cx(
                            "font-semibold tabular-nums",
                            niedrig ? "text-danger" : "text-ink",
                          )}
                        >
                          {a.bestand}
                        </span>
                        {niedrig && (
                          <span className="ml-2 rounded-full bg-danger-soft px-2 py-0.5 text-[10.5px] font-medium text-danger">
                            niedrig
                          </span>
                        )}
                        {a.aktiv === 0 && (
                          <span className="ml-2 rounded-full bg-surface-soft px-2 py-0.5 text-[10.5px] font-medium text-muted">
                            archiviert
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{money(a.verkaufspreis)}</td>
                      <td className="px-2 py-2 text-right tabular-nums text-muted">{a.ust_satz} %</td>
                      <td className="px-2 py-2 text-right tabular-nums text-muted">
                        {a.ek_preis > 0 ? money(a.ek_preis) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-muted">
                        {a.uvp_preis > 0 ? money(a.uvp_preis) : "—"}
                      </td>
                      {admin && (
                        <td className="px-2 py-2">
                          <span className="flex justify-end gap-1">
                            <IconButton label="Bearbeiten" icon={Pencil} onClick={() => oeffneArtikel(a)} />
                            <IconButton
                              label="Bewegung buchen"
                              icon={ArrowLeftRight}
                              onClick={() => oeffneBewegung(a)}
                            />
                            <IconButton label="Historie" icon={History} onClick={() => oeffneHistorie(a)} />
                            {a.aktiv === 1 && (
                              <IconButton label="Archivieren" icon={Archive} onClick={() => archivieren(a)} />
                            )}
                          </span>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Karte>

      {/* ---- Artikel anlegen/aendern ---- */}
      <Dialog
        offen={artikelOffen}
        onSchliessen={() => setArtikelOffen(false)}
        titel={bearbeitung ? `Artikel ändern — ${bearbeitung.sku}` : "Artikel anlegen"}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Feld label="SKU">
            <input
              className={eingabeKlasse}
              value={fSku}
              onChange={(e) => setFSku(e.target.value)}
              placeholder="z. B. MAT-1001"
            />
          </Feld>
          <Feld label="Bezeichnung">
            <input
              className={eingabeKlasse}
              value={fBez}
              onChange={(e) => setFBez(e.target.value)}
              placeholder="z. B. Bohrmaschine 750 W"
            />
          </Feld>
          <Feld label="Kategorie">
            <input
              className={eingabeKlasse}
              value={fKat}
              onChange={(e) => setFKat(e.target.value)}
              placeholder="optional"
            />
          </Feld>
          <Feld label="Mindestbestand">
            <input
              className={eingabeKlasse}
              value={fMin}
              onChange={(e) => setFMin(e.target.value)}
              placeholder="0"
              inputMode="decimal"
            />
          </Feld>
          <Feld label="Verkaufspreis (netto) €">
            <input
              className={eingabeKlasse}
              value={fVkp}
              onChange={(e) => setFVkp(e.target.value)}
              placeholder="z. B. 119,00"
              inputMode="decimal"
            />
          </Feld>
          <Feld label="USt-Satz">
            <select className={eingabeKlasse} value={fUst} onChange={(e) => setFUst(e.target.value)}>
              <option value="0">0 %</option>
              <option value="5">5 %</option>
              <option value="7">7 %</option>
              <option value="19">19 %</option>
            </select>
          </Feld>
          <Feld label="Einkaufspreis (EK) €">
            <input
              className={eingabeKlasse}
              value={fEk}
              onChange={(e) => setFEk(e.target.value)}
              placeholder="leer = nicht gepflegt"
              inputMode="decimal"
            />
          </Feld>
          <Feld label="UVP €">
            <input
              className={eingabeKlasse}
              value={fUvp}
              onChange={(e) => setFUvp(e.target.value)}
              placeholder="leer = nicht gepflegt"
              inputMode="decimal"
            />
          </Feld>
          <div className="sm:col-span-2">
            <Feld label="Beschreibung">
              <textarea
                className={eingabeKlasse}
                rows={3}
                value={fBesch}
                onChange={(e) => setFBesch(e.target.value)}
              />
            </Feld>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <Button icon={Plus} variante="primaer" lade={speichernLaeuft} onClick={speichereArtikel}>
            Speichern
          </Button>
        </div>
      </Dialog>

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
                  <span className="block truncate text-[13px] text-ink">
                    {b.grund || b.notiz || "—"}
                  </span>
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