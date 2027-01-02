import { useEffect, useState } from "react";
import { api } from "../../api";
import { datum, money } from "../../format";
import { Button, Skeleton, StatusPill } from "../../ui";

/* ---------------------------------------------------------------- Angebotsliste */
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
export function AngebotListe({ onOeffnen }: { onOeffnen: (id: number) => void }) {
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
      <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
        Noch keine Angebote — oben links auf „Angebot" umschalten und schreiben.
      </p>
    );
  }

  return (
    <section className="rounded-2xl border border-line bg-surface p-3 shadow-card">
      <p className="mb-2 text-2xs font-semibold uppercase tracking-wider text-muted">Vorhandene Angebote</p>
      <ul className="divide-y divide-line/60">
        {eintraege.map((a) => (
          <li key={a.id} className="flex items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">
                {a.nummer ?? "Entwurf"} — {a.kunde_vorname} {a.kunde_nachname}
              </p>
              <p className="text-xs text-muted">
                {datum(String(a.datum))}
                {a.gueltig_bis ? ` · gültig bis ${datum(String(a.gueltig_bis))}` : ""}
                {a.umgewandelt_in_rechnung ? " · in Rechnung gewandelt" : ""}
              </p>
            </div>
            <span className="text-sm font-semibold text-ink">{money(a.brutto)}</span>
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
