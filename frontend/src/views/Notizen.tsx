/** Notizen (AUSBAU-PLAN Phase 1) — der Zettel fuer Dinge, die weder im
 *  Terminkalender noch in der Rechnung stehen: Schnelleingabe (Text + Enter),
 *  optional Faelligkeitsdatum und Kundenbezug, Erledigt-Haken, Loeschen.
 *  Unerledigte Notizen mit Datum heute/vergangen erscheinen im Dashboard. */
import { useEffect, useState } from "react";
import { Check, Trash2 } from "lucide-react";
import { api } from "../api";
import { datum, heuteLokal } from "../format";
import { cx, IconButton, Leerzustand, Skeleton, eingabeKlasse, useToast } from "../ui";
import type { AnsichtProps } from "./types";

interface Notiz {
  id: number;
  text: string;
  kunde_id: number | null;
  datum: string | null;
  erledigt: number;
  erstellt_am: string;
  vorname?: string;
  nachname?: string;
}

export default function Notizen(_props: AnsichtProps) {
  const [notizen, setNotizen] = useState<Notiz[]>([]);
  const [laden, setLaden] = useState(true);
  const [text, setText] = useState("");
  const [datumWert, setDatumWert] = useState("");
  const [kunden, setKunden] = useState<Array<{ id: number; name: string }>>([]);
  const [kundeId, setKundeId] = useState("");
  const toast = useToast();

  const lade = () => {
    api<Notiz[]>("/api/notizen")
      .then(setNotizen)
      .catch(() => setNotizen([]))
      .finally(() => setLaden(false));
  };

  useEffect(() => {
    lade();
    api<Array<{ id: number; vorname: string; nachname: string }>>("/api/kunden")
      .then((liste) =>
        setKunden(
          (Array.isArray(liste) ? liste : []).map((k) => ({
            id: k.id,
            name: `${k.vorname ?? ""} ${k.nachname}`.trim(),
          })),
        ),
      )
      .catch(() => {});
  }, []);

  const anlegen = async () => {
    const t = text.trim();
    if (!t) return;
    try {
      await api("/api/notizen", "POST", {
        text: t,
        kundeId: kundeId ? Number(kundeId) : null,
        datum: datumWert || null,
      });
      setText("");
      setDatumWert("");
      lade();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Anlegen fehlgeschlagen.", true);
    }
  };

  const erledige = async (n: Notiz) => {
    try {
      await api(`/api/notizen/${n.id}`, "PATCH", { erledigt: n.erledigt ? 0 : 1 });
      lade();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Aendern fehlgeschlagen.", true);
    }
  };

  const loesche = async (n: Notiz) => {
    try {
      await api(`/api/notizen/${n.id}`, "DELETE");
      lade();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Loeschen fehlgeschlagen.", true);
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
      <h2 className="text-base font-semibold tracking-tight">Notizen</h2>
      <p className="mt-1 max-w-xl text-sm text-muted">
        Dinge, die weder im Terminkalender noch in der Rechnung stehen —
        einmal tippen, abhaken, fertig. Optional mit Faelligkeitsdatum
        (erscheint dann im Dashboard) und Kundenbezug.
      </p>
      <div className="mt-4 flex flex-wrap items-end gap-2">
        <input
          className={cx(eingabeKlasse, "min-w-64 flex-1")}
          placeholder="Notiz — Enter legt an"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") anlegen();
          }}
        />
        <input
          className={cx(eingabeKlasse, "w-36")}
          type="date"
          value={datumWert}
          onChange={(e) => setDatumWert(e.target.value)}
          title="Faelligkeitsdatum (optional)"
        />
        <select
          className={cx(eingabeKlasse, "w-48")}
          value={kundeId}
          onChange={(e) => setKundeId(e.target.value)}
          title="Kundenbezug (optional)"
        >
          <option value="">— kein Kunde —</option>
          {kunden.map((k) => (
            <option key={k.id} value={String(k.id)}>
              {k.name}
            </option>
          ))}
        </select>
      </div>

      <div className="mt-5 flex flex-col gap-1">
        {laden ? (
          <Skeleton anzahl={3} />
        ) : notizen.length === 0 ? (
          <Leerzustand icon={Check} titel="Keine Notizen" text="Der Zettel ist leer — oben tippen und abhaken." />
        ) : (
          notizen.map((n) => (
            <div
              key={n.id}
              className={cx(
                "flex items-center gap-2 rounded-lg border border-line px-3 py-2",
                n.erledigt === 1 && "opacity-60",
              )}
            >
              <button
                type="button"
                onClick={() => erledige(n)}
                title={n.erledigt === 1 ? "Wieder oeffnen" : "Abhaken"}
                className={cx(
                  "flex-none rounded-full p-1.5 transition",
                  n.erledigt === 1 ? "text-accent" : "text-muted hover:bg-surface-soft hover:text-ink",
                )}
              >
                <Check size={15} />
              </button>
              <span className={cx("flex-1 text-sm", n.erledigt === 1 && "line-through")}>
                {n.text}
                {n.kunde_id ? (
                  <span className="ml-2 text-2xs text-muted">
                    ({n.vorname ?? ""} {n.nachname ?? ""})
                  </span>
                ) : null}
                {n.datum ? (
                  <span className={cx("ml-2 text-2xs font-semibold", n.datum < heuteLokal() ? "text-danger" : "text-muted")}>{datum(n.datum)}</span>
                ) : null}
              </span>
              <IconButton label="Loeschen" icon={Trash2} onClick={() => loesche(n)} />
            </div>
          ))
        )}
      </div>
    </section>
  );
}