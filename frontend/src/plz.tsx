/**
 * PLZ<->Ort-Autoverstaendigung (Nutzer-Wunsch 30.12.2026).
 * - PLZ eintippen (5 Stellen) -> Ort wird automatisch aus dem Verzeichnis
 *   gefuellt (nur wenn das Ort-Feld leer ist).
 * - Ort eintippen -> unter dem Feld erscheinen PLZ-Vorschlaege; ein Klick
 *   setzt die PLZ.
 * Datenquelle: /api/plz gegen die Tabelle plz_verzeichnis (Import aus der
 * alten Procurator-Adressdatenbank, deutsche Postleitzahlen).
 */
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { Feld, eingabeKlasse } from "./ui";

type PlzZeile = { plz: string; ort: string };

export function PlzAutofill({
  plz,
  ort,
  setze,
  plzKlasse = "w-24",
  ortKlasse = "flex-1",
}: {
  plz: string;
  ort: string;
  setze: (feld: "plz" | "ort", wert: string) => void;
  plzKlasse?: string;
  ortKlasse?: string;
}) {
  const [vorschlaege, setVorschlaege] = useState<PlzZeile[]>([]);
  const [offen, setOffen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // PLZ komplett (5 Stellen) -> Ort holen und leeres Ort-Feld fuellen.
  useEffect(() => {
    if (!/^\d{5}$/.test(plz)) return;
    let stornieren = false;
    api<PlzZeile>(`/api/plz?plz=${encodeURIComponent(plz)}`)
      .then((r) => {
        if (stornieren) return;
        const stadt = String(r?.ort ?? "").trim();
        if (stadt && !ort.trim()) setze("ort", stadt);
      })
      .catch(() => {});
    return () => {
      stornieren = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plz]);

  // Ort tippen -> entprellte PLZ-Vorschlaege.
  const ortTippen = (wert: string) => {
    setze("ort", wert);
    if (timer.current !== undefined) clearTimeout(timer.current);
    if (wert.trim().length < 2) {
      setVorschlaege([]);
      setOffen(false);
      return;
    }
    timer.current = setTimeout(() => {
      api<PlzZeile[]>(`/api/plz?ort=${encodeURIComponent(wert.trim())}`)
        .then((liste) => {
          const zeilen = Array.isArray(liste) ? liste : [];
          setVorschlaege(zeilen);
          setOffen(zeilen.length > 0);
        })
        .catch(() => {});
    }, 250);
  };

  return (
    <>
      <Feld label="PLZ" className={plzKlasse}>
        <input
          className={eingabeKlasse}
          inputMode="numeric"
          maxLength={5}
          value={plz}
          onChange={(e) => setze("plz", e.target.value.replace(/[^\d]/g, ""))}
          autoComplete="off"
        />
      </Feld>
      <Feld label="Ort" className={ortKlasse}>
        <input
          className={eingabeKlasse}
          value={ort}
          onChange={(e) => ortTippen(e.target.value)}
          autoComplete="off"
        />
      </Feld>
      {offen && vorschlaege.length > 0 && (
        <div className="w-full rounded-xl border border-line bg-surface shadow-card">
          <p className="px-3 pt-2 text-[11px] text-muted">PLZ-Vorschlaege — klicken zum Uebernehmen:</p>
          <div className="flex flex-wrap gap-1 p-2">
            {vorschlaege.map((v) => (
              <button
                key={v.plz}
                type="button"
                className="rounded-lg border border-line px-2 py-1 text-[12.5px] hover:bg-surface-soft"
                onClick={() => {
                  setze("plz", v.plz);
                  setOffen(false);
                  setVorschlaege([]);
                }}
              >
                <span className="font-semibold">{v.plz}</span> {v.ort}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}