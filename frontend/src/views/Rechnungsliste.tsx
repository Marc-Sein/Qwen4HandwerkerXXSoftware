/** Rechnungsliste — nur Überfällig und Offen (Entwürfe und Bezahlte bleiben
 *  verborgen), umgeschaltet per Multi-Button; mit Detail-Drawer (lebt im Mahnwesen). */
import { useEffect, useState } from "react";
import { FileText, Printer } from "lucide-react";
import { api, ladeBase64 } from "../api";
import { navigate } from "../router";
import { datum, money } from "../format";
import { statusLabel } from "../labels";
import {
  BestaetigungsDialog,
  Button,
  Dialog,
  DruckauswahlDialog,
  Segmented,
  Skeleton,
  StatusPill,
  Leerzustand,
  useToast,
} from "../ui";
import type { Rechnung } from "./types";

type GruppenWert = "UEBERFAELLIG" | "OFFEN";

/** Im Mahnwesen gibt es nur diese zwei Gruppen — Bezahlt und Entwürfe entfallen. */
const GRUPPEN: ReadonlyArray<{ wert: GruppenWert; titel: string; pruefe: (r: Rechnung) => boolean }> = [
  { wert: "UEBERFAELLIG", titel: "Überfällig", pruefe: (r) => r.ueberfaellig === true },
  {
    wert: "OFFEN",
    titel: "Offen",
    pruefe: (r) => !r.ueberfaellig && r.status !== "ENTWURF" && r.status !== "STORNIERT" && r.zahlungsstatus !== "BEZAHLT",
  },
];

export function Rechnungsliste({
  initialFokus = null,
  initialFilter = "",
  onMahnung,
}: {
  initialFokus?: number | null;
  initialFilter?: string;
  /** Wenn gesetzt: jede überfällige Rechnung bekommt einen "Mahnung"-Knopf. */
  onMahnung?: (r: Rechnung) => void;
}) {
  const toast = useToast();
  const [rechnungen, setRechnungen] = useState<Rechnung[]>([]);
  const [laden, setLaden] = useState(true);
  const [fokusId, setFokusId] = useState<number | null>(initialFokus);
  const [gruppe, setGruppe] = useState<GruppenWert>(
    initialFilter === "OFFEN" ? "OFFEN" : "UEBERFAELLIG",
  );

  const neuLaden = () => {
    setLaden(true);
    api<Rechnung[]>("/api/rechnungen")
      .then(setRechnungen)
      .catch((e) => toast(e instanceof Error ? e.message : "Rechnungen konnten nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, [toast]);

  const aktiv = GRUPPEN.find((g) => g.wert === gruppe) ?? GRUPPEN[0];
  const listen = rechnungen.filter(aktiv.pruefe);
  const leer = !laden && listen.length === 0;

  return (
    <section className="rounded-2xl border border-line bg-surface shadow-card">
      <div className="flex flex-wrap items-center gap-2 p-2.5">
        <p className="text-sm font-semibold tracking-tight">Rechnungen</p>
        <Segmented
          wert={gruppe}
          ariaLabel="Rechnungsgruppe"
          optionen={GRUPPEN.map((g) => ({ wert: g.wert, titel: g.titel }))}
          onWaehle={(w) => setGruppe(w === "OFFEN" ? "OFFEN" : "UEBERFAELLIG")}
        />
        <span className="flex-1" />
        {!laden && (
          <span className="rounded-full bg-surface-soft px-2 py-0.5 text-2xs text-muted">
            {listen.length}
          </span>
        )}
      </div>

      {laden ? (
        <div className="p-4">
          <Skeleton anzahl={3} hoehe="h-12" />
        </div>
      ) : leer ? (
        <div className="p-4">
          <Leerzustand
            icon={FileText}
            titel={gruppe === "UEBERFAELLIG" ? "Keine überfälligen Rechnungen" : "Keine offenen Rechnungen"}
            text="Entwürfe und bezahlte Rechnungen bleiben im Mahnwesen verborgen — finalisierte Rechnungen erscheinen hier."
          />
        </div>
      ) : (
        <div className="px-4 pb-4">
          <div className="overflow-x-auto rounded-xl border border-line">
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
                  {gruppe === "UEBERFAELLIG" && onMahnung && <th className="text-right">Aktion</th>}
                </tr>
              </thead>
              <tbody>
                {listen.map((r) => (
                  <tr key={r.id} className="cursor-pointer" onClick={() => setFokusId(r.id)}>
                    <td className="font-semibold">{r.nummer ?? `Entwurf #${r.id}`}</td>
                    <td>
                      {r.kunde_vorname} {r.kunde_nachname}
                    </td>
                    <td className="tabular-nums">{datum(r.datum)}</td>
                    <td className="tabular-nums">
                      {datum(r.faellig)}
                      {r.ueberfaellig && <span className="ml-1.5 text-danger">überfällig</span>}
                    </td>
                    <td>
                      <StatusPill status={r.status} />
                    </td>
                    <td>
                      <StatusPill status={r.zahlungsstatus} />
                    </td>
                    <td className="zahl font-semibold">{money(r.brutto)}</td>
                    {gruppe === "UEBERFAELLIG" && onMahnung && (
                      <td className="text-right">
                        <Button
                          klein
                          variante="sekundaer"
                          icon={Printer}
                          onClick={(e) => {
                            e.stopPropagation();
                            onMahnung(r);
                          }}
                        >
                          Mahnung
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {fokusId !== null && (
        <RechnungDrawer
          id={fokusId}
          onSchliessen={() => setFokusId(null)}
          onGeaendert={neuLaden}
          onEdit={(id) => {
            setFokusId(null);
            navigate("rechnungen", { edit: String(id) });
          }}
        />
      )}
    </section>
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
  const [detailFehler, setDetailFehler] = useState(false);
  const [finalisieren, setFinalisieren] = useState(false);
  const [lade, setLade] = useState(false);
  const [druckAuswahl, setDruckAuswahl] = useState(false);
  const [druckLade, setDruckLade] = useState(false);
  /** Nummer direkt aus dem Finalisieren-Response — damit der Versand-Dialog
   *  sofort die richtige Nummer hat (ohne Wartezeit auf den Detail-Refetch). */
  const [finalisiertNummer, setFinalisiertNummer] = useState<string | null>(null);

  useEffect(() => {
    setDetailFehler(false);
    api<Record<string, unknown>>(`/api/rechnungen/${id}`)
      .then(setDetail)
      .catch((e) => {
        setDetailFehler(true);
        toast(e instanceof Error ? e.message : "Laden fehlgeschlagen.", true);
      });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!detail) {
    return (
      <Dialog offen onSchliessen={onSchliessen} titel="Rechnung">
        {detailFehler ? (
          <p className="py-4 text-center text-sm text-danger">Rechnung konnte nicht geladen werden.</p>
        ) : (
          <Skeleton anzahl={2} hoehe="h-10" />
        )}
      </Dialog>
    );
  }

  const rechnungDaten = ((detail.rechnung as Record<string, unknown> | undefined) ?? detail) as Record<string, unknown>;
  const kundeDaten = (detail.kunde as Record<string, unknown> | undefined) ?? {};
  const positionen = (detail.positionen as Array<Record<string, unknown>>) ?? [];
  const istEntwurf = rechnungDaten.status === "ENTWURF";
  const nummer = typeof rechnungDaten.nummer === "string" ? rechnungDaten.nummer : "";
  /** Frisch finalisierte Nummer hat Vorrang vor der (noch alten) Detail-Nummer. */
  const effektiveNummer = finalisiertNummer || nummer;

  /** Rechnung als PDF per E-Mail an den Kunden (mit Anhang). */
  const druckPdfPerEmail = async () => {
    setDruckLade(true);
    try {
      const email = String(kundeDaten.email ?? "").trim();
      if (!email) throw new Error("Kunde hat keine E-Mail-Adresse.");
      const base64 = await ladeBase64(`/api/druck/rechnung/${id}/pdf`);
      const s = await api<{ id: number }>("/api/email/sendungen", "POST", {
        an: email,
        betreff: effektiveNummer ? `Rechnung ${effektiveNummer}` : `Rechnung #${id}`,
        body: `Rechnung ${effektiveNummer || `#${id}`} im Anhang.`,
      });
      await api(`/api/email/sendungen/${s.id}/senden`, "POST", {
        anhaenge: [{ dateiname: `${effektiveNummer || `Rechnung-${id}`}.pdf`, base64 }],
      });
      toast(`Rechnung per E-Mail an ${email} gesendet.`);
      setDruckAuswahl(false);
      onGeaendert();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Versand fehlgeschlagen.", true);
    } finally {
      setDruckLade(false);
    }
  };

  /** Rechnung als Papier an den Drucker uebergeben. */
  const druckPapier = async () => {
    setDruckLade(true);
    try {
      const r = await api<{ ok: boolean; meldung: string }>(`/api/druck/rechnung/${id}/drucken`, "POST", {});
      toast(r.ok ? `An Drucker übergeben: ${r.meldung}` : `Drucken fehlgeschlagen: ${r.meldung}`, !r.ok);
      setDruckAuswahl(false);
      onGeaendert();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Drucken fehlgeschlagen.", true);
    } finally {
      setDruckLade(false);
    }
  };

  return (
    <>
      <Dialog offen onSchliessen={onSchliessen} titel={String(nummer || `Entwurf #${id}`)} breite="sm:max-w-2xl">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <StatusPill status={String(rechnungDaten.status ?? "")} />
          <StatusPill status={String(rechnungDaten.zahlungsstatus ?? "")} />
          <span className="flex-1" />
          <Button klein variante="sekundaer" icon={Printer} onClick={() => setDruckAuswahl(true)}>
            Drucken
          </Button>
          {/* Windows-Funktion: PDF inline oeffnen -> im PDF-Viewer drucken ->
              Windows-Druckdialog (z. B. "Microsoft Print to PDF" oder jeder
              installierte Windows-Drucker). */}
          <Button
            klein
            variante="sekundaer"
            onClick={() => window.open(`/api/druck/rechnung/${id}/pdf?inline=1`, "_blank")}
          >
            Als PDF drucken
          </Button>
          <a
            href={`/api/druck/rechnung/${id}/pdf`}
            className="rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-sm font-medium"
          >
            PDF
          </a>
          {nummer && (
            <>
              <a
                href={`/api/export/zugferd/${id}`}
                className="rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-sm font-medium"
              >
                ZUGFeRD
              </a>
              <a
                href={`/api/export/rechnungen/${id}/e-rechnung`}
                className="rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-sm font-medium"
              >
                E-Rechnung
              </a>
            </>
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

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm">
          <p>
            <span className="text-muted">Rechnungsdatum:</span> {datum(String(rechnungDaten.datum ?? ""))}
          </p>
          <p>
            <span className="text-muted">Fällig:</span> {datum(String(rechnungDaten.faellig ?? ""))}
          </p>
          <p>
            <span className="text-muted">Kunde:</span>{" "}
            {String((rechnungDaten.kunde_snapshot as Record<string, string> | undefined)?.nachname ?? "")}
          </p>
          <p>
            <span className="text-muted">Druck:</span> {statusLabel(String(rechnungDaten.druck_status ?? "")) || "—"}
          </p>
        </div>

        <div className="overflow-x-auto">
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
        </div>

        <div className="mt-3 flex justify-end gap-6 text-sm">
          <p>
            <span className="text-muted">Netto:</span> <span className="font-semibold">{money(Number(rechnungDaten.netto))}</span>
          </p>
          <p>
            <span className="text-muted">USt:</span> {money(Number(rechnungDaten.ust))}
          </p>
          <p>
            <span className="text-muted">Brutto:</span>{" "}
            <span className="font-semibold">{money(Number(rechnungDaten.brutto))}</span>
          </p>
        </div>

        {rechnungDaten.notiz ? (
          <p className="mt-3 rounded-xl bg-surface-soft p-3 text-sm whitespace-pre-line">{String(rechnungDaten.notiz)}</p>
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
            const r = await api<{ nummer: string; pdf?: { pfad?: string } | null }>(
              `/api/rechnungen/${id}/finalisieren`,
              "POST",
              {},
            );
            setFinalisiertNummer(r.nummer);
            toast(
              `Rechnung finalisiert: ${r.nummer}${r.pdf?.pfad ? ` — PDF: ${r.pdf.pfad}` : ""}`,
            );
            setFinalisieren(false);
            // Produktentscheidung 28.12.2026: nach dem Finalisieren fragen —
            // das PDF liegt im Rechnungsordner; jetzt E-Mail oder Drucker.
            setDruckAuswahl(true);
            onGeaendert();
            api<Record<string, unknown>>(`/api/rechnungen/${id}`).then(setDetail).catch(() => {});
          } catch (e) {
            toast(e instanceof Error ? e.message : "Finalisieren fehlgeschlagen.", true);
          } finally {
            setLade(false);
          }
        }}
      />

      <DruckauswahlDialog
        offen={druckAuswahl}
        onSchliessen={() => setDruckAuswahl(false)}
        titel="Rechnung drucken"
        text={`Rechnung ${effektiveNummer || `#${id}`} — als PDF per E-Mail senden oder als Papier an den Drucker übergeben.`}
        lade={druckLade}
        onPdfEmail={druckPdfPerEmail}
        onPapier={druckPapier}
      />
    </>
  );
}