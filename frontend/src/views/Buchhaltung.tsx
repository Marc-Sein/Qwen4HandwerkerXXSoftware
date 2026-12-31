/** Buchhaltung — Bank-Direktanbindung (FinTS), Drag&Drop-CSV-Import, Vorschläge bestätigen, manuelle Zuordnung. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FileUp, Landmark, Link2, UploadCloud } from "lucide-react";
import { api } from "../api";
import { datum, money } from "../format";
import { zuordnungArtLabel } from "../labels";
import {
  Button,
  Skeleton,
  StatusPill,
  cx,
  eingabeKlasse,
  useToast,
} from "../ui";
import type { AnsichtProps, Rechnung } from "./types";

interface BankStatus {
  konfiguriert: boolean;
  hinweis?: string;
  host?: string;
}

interface Zuordnung {
  id: number;
  zahlung_id: number;
  rechnung_id: number;
  betrag: number;
  art: string;
  bestaetigt: number;
  rechnung_nummer: string | null;
  rechnung_brutto: number;
  zahlungsstatus: string;
  buchungsdatum: string;
  empfaenger: string;
  zweck: string;
}

interface Zahlung {
  id: number;
  buchungsdatum: string;
  empfaenger: string;
  zweck: string;
  betrag: number;
}

/** Eingangsbeleg (E-Rechnung) — GET /api/buchhaltung/eingangsrechnungen. */
interface Eingangsrechnung {
  id: number;
  lieferant: string;
  nummer: string;
  datum: string;
  netto: number;
  ust: number;
  brutto: number;
  waehrung: string;
  status: string;
  quelle: string;
  format: string;
  original_dateiname: string | null;
}

export default function Buchhaltung({ admin }: AnsichtProps) {
  const toast = useToast();
  const [zuordnungen, setZuordnungen] = useState<Zuordnung[]>([]);
  const [zahlungen, setZahlungen] = useState<Zahlung[]>([]);
  const [offeneRechnungen, setOffeneRechnungen] = useState<Rechnung[]>([]);
  const [laden, setLaden] = useState(true);
  const [importLaeuft, setImportLaeuft] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [bankStatus, setBankStatus] = useState<BankStatus | null>(null);
  const [bankImportLaeuft, setBankImportLaeuft] = useState(false);
  /** E-Rechnungs-Empfang (0.19.0): Import + erkannte Eingangsbelege. */
  const [eingangsrechnungen, setEingangsrechnungen] = useState<Eingangsrechnung[]>([]);
  const [eRechnungLaeuft, setERechnungLaeuft] = useState(false);
  const [verteilenZahlungId, setVerteilenZahlungId] = useState<number | null>(null);
  const [verteilenBetraege, setVerteilenBetraege] = useState<Record<number, string>>({});
  const dateiFeld = useRef<HTMLInputElement>(null);
  const eRechnungDateiFeld = useRef<HTMLInputElement>(null);

  const neuLaden = () => {
    setLaden(true);
    Promise.all([
      api<Zuordnung[]>("/api/buchhaltung/zuordnungen"),
      api<Zahlung[]>("/api/buchhaltung/zahlungen"),
      api<Rechnung[]>("/api/rechnungen"),
      api<Eingangsrechnung[]>("/api/buchhaltung/eingangsrechnungen").catch(() => [] as Eingangsrechnung[]),
    ])
      .then(([z, za, r, er]) => {
        setZuordnungen(z);
        setZahlungen(za);
        setOffeneRechnungen(r.filter((x) => x.status !== "ENTWURF" && x.zahlungsstatus !== "BEZAHLT"));
        setEingangsrechnungen(er);
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Buchhaltung konnte nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, []);

  const zugeordneteZahlungsIds = useMemo(
    () => new Set(zuordnungen.map((z) => z.zahlung_id)),
    [zuordnungen],
  );
  const nichtZugeordnet = zahlungen.filter((z) => !zugeordneteZahlungsIds.has(z.id));

  const importieren = async (datei: File) => {
    setImportLaeuft(true);
    try {
      const text = await datei.text();
      const r = await api<{ importiert: number; zuordnungen: unknown[] }>("/api/buchhaltung/csv-import", "POST", {
        csvText: text,
        dateiname: datei.name,
      });
      toast(`Import: ${r.importiert} Buchungen, ${r.zuordnungen.length} Vorschläge/Auto-Zuordnungen.`);
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Import fehlgeschlagen.", true);
    } finally {
      setImportLaeuft(false);
    }
  };

  /** E-Rechnung (ZUGFeRD-Factur-X als XML oder PDF) importieren.
   *  Das Original bleibt unveraendert erhalten (GoBD); die erkannten Felder
   *  sind Vorschlaege (Status ERKANNT) — es wird nichts automatisch gebucht. */
  const importiereERechnung = async (datei: File) => {
    setERechnungLaeuft(true);
    try {
      const body: Record<string, unknown> = { dateiname: datei.name };
      if (datei.name.toLowerCase().endsWith(".pdf")) {
        const bytes = new Uint8Array(await datei.arrayBuffer());
        let binary = "";
        for (let i = 0; i < bytes.length; i += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }
        body.pdfBase64 = btoa(binary);
      } else {
        body.xml = await datei.text();
      }
      const r = await api<Record<string, unknown>>("/api/buchhaltung/e-rechnung-import", "POST", body);
      toast(
        `E-Rechnung erkannt: ${String(r.lieferant ?? "?")} ${String(r.nummer ?? "")} — ${money(Number(r.brutto ?? 0))} (Vorschlag, Status ERKANNT).`,
      );
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "E-Rechnung-Import fehlgeschlagen.", true);
    } finally {
      setERechnungLaeuft(false);
    }
  };

  // ---- Bank-Direktanbindung (FinTS) ----
  useEffect(() => {
    api<BankStatus>("/api/buchhaltung/bank/status").then(setBankStatus).catch(() => setBankStatus(null));
  }, []);

  const bankImportieren = async () => {
    setBankImportLaeuft(true);
    try {
      const r = await api<{ importiert: number; zuordnungen: unknown[] }>(
        "/api/buchhaltung/bank-import",
        "POST",
        {},
      );
      toast(`Bank-Import: ${r.importiert} Buchungen, ${r.zuordnungen.length} Vorschläge/Auto-Zuordnungen.`);
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Bankabruf fehlgeschlagen.", true);
    } finally {
      setBankImportLaeuft(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Bank-Direktanbindung (FinTS) */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="flex items-center gap-2 px-4 pt-4 text-[15px] font-semibold tracking-tight">
          <Landmark size={15} className="text-accent" /> Bank (Direktanbindung)
        </h2>
        <div className="flex flex-wrap items-center gap-3 p-4 pt-3">
          {bankStatus === null ? (
            <Skeleton anzahl={1} hoehe="h-8" />
          ) : bankStatus.konfiguriert ? (
            <>
              <p className="min-w-0 flex-1 text-[12.5px] text-muted">
                FinTS-Zugang hinterlegt ({bankStatus.host}) — „Umsätze abrufen" holt die letzten 30 Tage und ordnet sie automatisch vor.
              </p>
              <Button icon={Landmark} lade={bankImportLaeuft} onClick={() => void bankImportieren()}>
                Umsätze abrufen
              </Button>
            </>
          ) : (
            <p className="min-w-0 flex-1 text-[12.5px] text-muted">
              {bankStatus.hinweis ?? "Keine Bank konfiguriert."}
            </p>
          )}
        </div>
      </section>

      {/* Import (CSV) */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const datei = e.dataTransfer.files?.[0];
          if (datei) importieren(datei);
        }}
        className={cx(
          "flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed p-6 text-center transition",
          dragOver ? "border-accent bg-accent-soft" : "border-line bg-surface",
        )}
      >
        <UploadCloud size={26} className="text-accent" />
        <p className="text-[14px] font-semibold">Kontoauszug hierher ziehen</p>
        <p className="text-[12.5px] text-muted">CSV mit Datum, Empfänger, Zweck und Betrag — Spaltennamen werden erkannt.</p>
        <input
          ref={dateiFeld}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => {
            const datei = e.target.files?.[0];
            if (datei) importieren(datei);
            e.target.value = "";
          }}
        />
        <Button variante="sekundaer" klein icon={FileUp} lade={importLaeuft} onClick={() => dateiFeld.current?.click()}>
          Datei auswählen
        </Button>
      </div>

      {/* E-Rechnungs-Empfang (ZUGFeRD/Factur-X) */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="px-4 pt-4 text-[15px] font-semibold tracking-tight">E-Rechnungen</h2>
        <div className="flex flex-wrap items-center gap-3 p-4 pt-3">
          <p className="min-w-0 flex-1 text-[12.5px] text-muted">
            ZUGFeRD/Factur-X (XML oder PDF) importieren — das Original bleibt unverändert (GoBD),
            erkannte Felder sind Vorschläge.
          </p>
          <input
            ref={eRechnungDateiFeld}
            type="file"
            accept=".xml,.pdf"
            className="hidden"
            onChange={(e) => {
              const datei = e.target.files?.[0];
              if (datei) void importiereERechnung(datei);
              e.target.value = "";
            }}
          />
          <Button
            variante="sekundaer"
            klein
            icon={FileUp}
            lade={eRechnungLaeuft}
            onClick={() => eRechnungDateiFeld.current?.click()}
          >
            E-Rechnung importieren
          </Button>
        </div>
        <div className="px-4 pb-4">
          {eingangsrechnungen.length === 0 ? (
            <p className="text-[13px] text-muted">Noch keine Eingangsbelege erkannt.</p>
          ) : (
            <ul className="divide-y divide-line">
              {eingangsrechnungen.map((er) => (
                <li key={er.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">
                      {er.lieferant || "—"} · {er.nummer || "—"}
                    </span>
                    <span className="block text-[11.5px] text-muted">
                      {datum(er.datum)} · {er.original_dateiname ?? "—"} · {er.format} via {er.quelle}
                    </span>
                  </span>
                  <StatusPill status={er.status} />
                  <span className="w-24 flex-none text-right tabular-nums text-[13px]">{money(Number(er.brutto))}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Teilzahlung verteilen */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="px-4 pt-4 text-[15px] font-semibold tracking-tight">Teilzahlung verteilen</h2>
        <div className="p-4 pt-3 space-y-3">
          <label className="block text-[13px] text-muted">Zahlung
            <select className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2" value={verteilenZahlungId ?? ""} onChange={(e) => setVerteilenZahlungId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">— wählen —</option>
              {zahlungen.map((z) => <option key={z.id} value={z.id}>{datum(z.buchungsdatum)} · {z.zweck || z.empfaenger} · {money(z.betrag)}</option>)}
            </select>
          </label>
          {verteilenZahlungId && (
            <>
              <p className="text-[12px] text-muted">Beträge je offene Rechnung eintragen — Summe darf den Zahlungsrest nicht überschreiten. Offener Rest je Rechnung wird im Backend geprüft.</p>
              {offeneRechnungen.map((r) => (
                <label key={r.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="font-medium">{r.nummer}</span>
                  <span className="text-muted">{r.kunde_nachname}, {r.kunde_vorname}</span>
                  <input className="ml-auto w-32 rounded-lg border border-line bg-surface px-3 py-2 text-right tabular-nums" placeholder="0,00" value={verteilenBetraege[r.id] ?? ""} onChange={(e) => setVerteilenBetraege((m) => ({ ...m, [r.id]: e.target.value }))} />
                </label>
              ))}
              <Button onClick={async () => {
                const teile = Object.entries(verteilenBetraege).filter(([, v]) => v.trim()).map(([id, v]) => ({ rechnungId: Number(id), betrag: Number(v.replace(",", ".")) }));
                if (!verteilenZahlungId || teile.length === 0) { toast("Bitte Zahlung und mindestens eine Rechnung wählen.", true); return; }
                try { const r = await api<{ rest: number }>("/api/buchhaltung/zuordnungen/verteilen", "POST", { zahlungId: verteilenZahlungId, teile }); toast(`Verteilt. Rest der Zahlung: ${money(r.rest)}`); setVerteilenBetraege({}); neuLaden(); }
                catch (e) { toast(e instanceof Error ? e.message : "Fehler", true); }
              }}>Verteilen</Button>
            </>
          )}
        </div>
      </section>

      {/* Vorschläge & Bestätigungen */}
      <section className="rounded-2xl border border-line bg-surface shadow-card">
        <h2 className="px-4 pt-4 text-[15px] font-semibold tracking-tight">Zuordnungen & Vorschläge</h2>
        <div className="p-4 pt-3">
          {laden ? (
            <Skeleton anzahl={2} hoehe="h-12" />
          ) : zuordnungen.length === 0 ? (
            <p className="text-[13px] text-muted">Noch keine Zuordnungen.</p>
          ) : (
            <ul className="divide-y divide-line">
              {zuordnungen.map((z) => (
                <li key={z.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <span className="w-28 flex-none font-semibold text-[13px]">{z.rechnung_nummer ?? "—"}</span>
                  <span className="min-w-0 flex-1 text-[12.5px] text-muted">
                    {datum(z.buchungsdatum)} · {z.empfaenger || "—"} · {z.zweck || "—"}
                  </span>
                  <StatusPill status={z.bestaetigt === 1 ? "BESTAETIGT" : "VORGESCHLAGEN"} />
                  <span className="text-[12px] text-muted">{zuordnungArtLabel(z.art)}</span>
                  <span className="w-24 flex-none text-right tabular-nums">{money(z.betrag)}</span>
                  {admin && z.bestaetigt !== 1 && (
                    <Button
                      klein
                      icon={Check}
                      onClick={async () => {
                        try {
                          await api(`/api/buchhaltung/zuordnungen/${z.id}/bestaetigen`, "PUT");
                          toast("Zuordnung bestätigt — Termin wird grün.");
                          neuLaden();
                        } catch (e) {
                          toast(e instanceof Error ? e.message : "Fehler", true);
                        }
                      }}
                    >
                      Bestätigen
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Manuelle Zuordnung */}
      <ManuelleZuordnung
        zahlungen={nichtZugeordnet}
        rechnungen={offeneRechnungen}
        admin={admin}
        onGeaendert={neuLaden}
      />
    </div>
  );
}

function ManuelleZuordnung({
  zahlungen,
  rechnungen,
  admin,
  onGeaendert,
}: {
  zahlungen: Zahlung[];
  rechnungen: Rechnung[];
  admin: boolean;
  onGeaendert: () => void;
}) {
  const toast = useToast();
  const [wahl, setWahl] = useState<Record<number, { rechnungId: string; betrag: string }>>({});

  return (
    <section className="rounded-2xl border border-line bg-surface shadow-card">
      <h2 className="px-4 pt-4 text-[15px] font-semibold tracking-tight">Offene Buchungen — manuell zuordnen</h2>
      <div className="p-4 pt-3">
        {zahlungen.length === 0 ? (
          <p className="text-[13px] text-muted">Alle Eingänge sind zugeordnet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {zahlungen.map((z) => (
              <li key={z.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-soft p-2.5">
                <span className="w-24 flex-none text-[12.5px] tabular-nums">{datum(z.buchungsdatum)}</span>
                <span className="min-w-0 flex-1 text-[12.5px]">
                  <span className="font-medium">{z.empfaenger || "Unbekannt"}</span>
                  <span className="text-muted"> · {z.zweck || "—"}</span>
                </span>
                <span className="font-semibold tabular-nums">{money(z.betrag)}</span>
                {admin && (
                  <>
                    <select
                      className={cx(eingabeKlasse, "h-8 w-44 text-[12.5px]")}
                      value={wahl[z.id]?.rechnungId ?? ""}
                      onChange={(e) => setWahl((w) => ({ ...w, [z.id]: { ...w[z.id], rechnungId: e.target.value } }))}
                    >
                      <option value="">Rechnung wählen …</option>
                      {rechnungen.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.nummer ?? `#${r.id}`} · {r.kunde_vorname} {r.kunde_nachname} · {money(r.brutto)}
                        </option>
                      ))}
                    </select>
                    <Button
                      klein
                      icon={Link2}
                      disabled={!wahl[z.id]?.rechnungId}
                      onClick={async () => {
                        try {
                          await api("/api/buchhaltung/zuordnungen", "POST", {
                            zahlungId: z.id,
                            rechnungId: Number(wahl[z.id].rechnungId),
                            betrag: wahl[z.id]?.betrag ? Number(wahl[z.id].betrag) : undefined,
                          });
                          toast("Zahlung zugeordnet.");
                          onGeaendert();
                        } catch (e) {
                          toast(e instanceof Error ? e.message : "Zuordnung fehlgeschlagen.", true);
                        }
                      }}
                    >
                      Zuordnen
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}