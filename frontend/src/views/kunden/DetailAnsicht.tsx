/** Detail-Ansichten im Kundenmodul (Rechnung, Mahnung, Archiv). */
import { datum, money } from "../../format";
import { StatusPill } from "../../ui";
import { RechnungDetailDaten } from "../Kunden";

export function RechnungDetailAnsicht({ daten }: { daten: RechnungDetailDaten }) {
  const r = daten.rechnung;
  const k = daten.kunde;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div>
        <p className="text-sm font-semibold text-ink">{String(r.nummer ?? "Entwurf")}</p>
        <p className="mt-0.5 text-muted">
          Datum {datum(String(r.datum))} · Fällig {datum(String(r.faellig))}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <StatusPill status={String(r.status)} />
          <StatusPill status={String(r.zahlungsstatus)} />
        </div>
      </div>
      <div className="rounded-xl border border-line bg-surface-soft p-2.5">
        <p className="mb-1 text-2xs font-semibold uppercase tracking-wider text-muted">Kunde</p>
        <p className="font-medium text-ink">{[k.anrede, k.vorname, k.nachname].filter(Boolean).join(" ")}</p>
        <p className="text-muted">{[k.strasse, k.hsnummer, k.plz, k.ort].filter(Boolean).join(" ")}</p>
      </div>
      <div>
        <p className="mb-1 text-2xs font-semibold uppercase tracking-wider text-muted">Positionen</p>
        {daten.positionen.length === 0 ? (
          <p className="text-muted">Keine Positionen.</p>
        ) : (
          <div className="overflow-x-auto"><table className="w-full min-w-[320px] text-left text-xs">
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
          </div>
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
          <p className="mb-1 text-2xs font-semibold uppercase tracking-wider text-muted">Termine</p>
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
export function MahnungDetailAnsicht({ mahnung }: { mahnung?: Record<string, unknown> }) {
  if (!mahnung) return <p className="text-sm text-muted">Keine Angaben.</p>;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-sm font-semibold text-ink">Mahlung {String(mahnung.nummer ?? "")}</p>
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
export function ArchivDetailAnsicht({
  typ,
  daten,
}: {
  typ: "archiv_rechnung" | "archiv_beleg";
  daten?: Record<string, unknown>;
}) {
  if (!daten) return <p className="text-sm text-muted">Keine Angaben.</p>;
  if (typ === "archiv_beleg") {
    return (
      <div className="flex flex-col gap-2 text-sm">
        <p className="text-sm font-semibold text-ink">Archiv — {String(daten.typ || "Beleg")}</p>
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
    <div className="flex flex-col gap-3 text-sm">
      <div>
        <p className="text-sm font-semibold text-ink">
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
          <p className="mb-1 text-2xs font-semibold uppercase tracking-wider text-muted">
            Kunde (Snapshot)
          </p>
          <p className="font-medium text-ink">{[kunde.vorname, kunde.name].filter(Boolean).join(" ")}</p>
          <p className="text-muted">{[kunde.strasse, kunde.plz, kunde.ort].filter(Boolean).join(" ")}</p>
        </div>
      ) : null}
      {positionen.length > 0 && (
        <div>
          <p className="mb-1 text-2xs font-semibold uppercase tracking-wider text-muted">
            Positionen (was verkauft wurde)
          </p>
          <div className="overflow-x-auto"><table className="w-full min-w-[320px] text-left text-xs">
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
