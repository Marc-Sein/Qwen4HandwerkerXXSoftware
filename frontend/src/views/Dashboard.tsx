/** Dashboard — Morgenscockpit: heute, Geld, Überfälliges, offene Buchungen. */
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  CircleAlert,
  ClipboardList,
  Clock,
  FileText,
  Inbox,
  ReceiptText,
  Scale,
  TrendingDown,
  Wallet,
} from "lucide-react";
import { api } from "../api";
import { navigate } from "../router";
import { begruessung, datum, datumLang, money, zeit, ueberfaelligText } from "../format";
import { ampelLabel } from "../labels";
import { AmpelDot, Karte, Leerzustand, Skeleton, useToast } from "../ui";
import type { AnsichtProps, Termin } from "./types";

interface DashboardDaten {
  kpis: {
    umsatzMonat: number;
    umsatzJahr: number;
    zahlungseingaengeMonat: number;
    zahlungseingaengeJahr: number;
    ausgabenMonat: number;
    ausgabenJahr: number;
    ueberschussMonat: number;
    ueberschussJahr: number;
    auftragsbestand: { anzahl: number; summe: number };
    offeneRechnungen: { anzahl: number; summe: number };
    ueberfaellig: { anzahl: number; summe: number; aeltesteTage: number };
  };
  ueberfaellig: Array<{
    id: number;
    nummer: string | null;
    kunde: string;
    brutto: number;
    zugeordnet: number;
    offen: number;
    faellig: string;
    tageUeberfaellig: number;
  }>;
  faelligBald: Array<{
    id: number;
    nummer: string | null;
    kunde: string;
    brutto: number;
    zugeordnet: number;
    offen: number;
    faellig: string;
    tageBisFaellig: number;
  }>;
  offeneBuchungen: Array<{ id: number; buchungsdatum: string; empfaenger: string; zweck: string; betrag: number }>;
  kundenSalden: Array<{ kundeId: number; name: string; offenerBetrag: number; bezahlterBetrag: number }>;
}

export default function Dashboard({ benutzer, admin }: AnsichtProps) {
  const [daten, setDaten] = useState<DashboardDaten | null>(null);
  const [heuteTermine, setHeuteTermine] = useState<Termin[]>([]);
  const toast = useToast();

  const laden = () => {
    const heute = new Date().toISOString().slice(0, 10);
    const morgen = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    Promise.all([
      api<DashboardDaten>("/api/dashboard"),
      api<Termin[]>(`/api/termine?von=${heute}&bis=${morgen}`),
    ])
      .then(([d, t]) => {
        setDaten(d);
        setHeuteTermine(t.filter((x) => String(x.beginn).slice(0, 10) === heute));
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Laden fehlgeschlagen.", true));
  };

  useEffect(laden, []);

  const k = daten?.kpis;
  const heuteTermineOffen = heuteTermine.filter((t) => t.status === "OFFEN");

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-[22px] font-semibold tracking-tight">
          {begruessung(new Date())}, {benutzer.name}.
        </h2>
        <p className="text-[13px] text-muted">{datumLang(new Date())}</p>
      </div>

      {/* Heute */}
      <Karte
        titel={
          <span className="flex items-center gap-2">
            <Clock size={15} className="text-accent" /> Heute
          </span>
        }
        aktionen={
          <button
            onClick={() => navigate("termine", { tag: new Date().toISOString().slice(0, 10) })}
            className="flex items-center gap-1 text-[12.5px] font-medium text-accent hover:underline"
          >
            Im Kalender öffnen <ArrowUpRight size={13} />
          </button>
        }
      >
        {!daten ? (
          <Skeleton anzahl={1} hoehe="h-20" />
        ) : heuteTermine.length === 0 ? (
          <Leerzustand icon={CalendarDays} titel="Heute ist frei" text="Keine Termine angesetzt." />
        ) : (
          <ul className="divide-y divide-line">
            {heuteTermine.map((t) => (
              <li key={t.id} className="flex items-center gap-3 py-2.5">
                <AmpelDot farbe={t.farbe} />
                <span className="w-12 flex-none text-[13px] font-semibold tabular-nums">{zeit(t.beginn)}</span>
                <button
                  className="min-w-0 flex-1 text-left"
                  onClick={() => navigate("termine", { tag: String(t.beginn).slice(0, 10) })}
                >
                  <span className="block truncate text-[13.5px] font-medium text-ink">{t.titel}</span>
                  <span className="block truncate text-[12px] text-muted">
                    {t.kunde_vorname} {t.kunde_nachname} · {ampelLabel(t.farbe)}
                  </span>
                </button>
                {admin && t.status === "OFFEN" && (
                  <button
                    onClick={async () => {
                      try {
                        await api(`/api/termine/${t.id}`, "PUT", { status: "ABGESCHLOSSEN" });
                        toast("Termin als erledigt markiert.");
                        laden();
                      } catch (err) {
                        toast(err instanceof Error ? err.message : "Fehler", true);
                      }
                    }}
                    className="rounded-lg border border-line bg-surface-soft px-2.5 py-1 text-[12px] font-medium hover:bg-bg-soft"
                  >
                    Erledigt
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Karte>

      {/* KPI-Reihe */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
        icon={Wallet}
        titel="Umsatz Monat"
        wert={k ? money(k.umsatzMonat) : "…"}
        untertitel={k ? `Jahr: ${money(k.umsatzJahr)}` : ""}
        onClick={() => navigate("mahnwesen")}
      />
      <Kpi
        icon={ReceiptText}
        titel="Zahlungseingänge Monat"
        wert={k ? money(k.zahlungseingaengeMonat) : "…"}
        untertitel={k ? `Jahr: ${money(k.zahlungseingaengeJahr)}` : ""}
        onClick={() => navigate("buchhaltung")}
      />
      <Kpi
        icon={FileText}
        titel="Offene Rechnungen"
        wert={k ? `${k.offeneRechnungen.anzahl}` : "…"}
        untertitel={k ? money(k.offeneRechnungen.summe) : ""}
        onClick={() => navigate("mahnwesen", { status: "OFFEN" })}
      />
      <Kpi
        icon={CircleAlert}
        titel="Überfällig"
        ton="danger"
        wert={k ? `${k.ueberfaellig.anzahl}` : "…"}
        untertitel={k && k.ueberfaellig.anzahl > 0 ? `${money(k.ueberfaellig.summe)} · ${ueberfaelligText(k.ueberfaellig.aeltesteTage)}` : "Alles im Rahmen"}
        onClick={() => navigate("mahnwesen", { status: "UEBERFAELLIG" })}
      />
      <Kpi
        icon={Scale}
        titel="Ergebnis Monat"
        ton={k && k.ueberschussMonat < 0 ? "danger" : "neutral"}
        wert={k ? money(k.ueberschussMonat) : "…"}
        untertitel={k ? `Jahr: ${money(k.ueberschussJahr)}` : ""}
        onClick={() => navigate("buchhaltung")}
      />
      <Kpi
        icon={TrendingDown}
        titel="Ausgaben Monat"
        wert={k ? money(k.ausgabenMonat) : "…"}
        untertitel={k ? `Jahr: ${money(k.ausgabenJahr)}` : ""}
        onClick={() => navigate("buchhaltung")}
      />
      <Kpi
        icon={ClipboardList}
        titel="Auftragsbestand"
        wert={k ? `${k.auftragsbestand.anzahl}` : "…"}
        untertitel={
          k && k.auftragsbestand.anzahl > 0
            ? `${money(k.auftragsbestand.summe)} angenommene Angebote`
            : "Keine offene Auftragsbestand"
        }
        onClick={() => navigate("rechnungen", { art: "ANGEBOT" })}
      />
      </div>

      {/* Überfällige Rechnungen */}
      <Karte titel="Überfällige Rechnungen">
        {!daten ? (
          <Skeleton anzahl={1} hoehe="h-16" />
        ) : daten.ueberfaellig.length === 0 ? (
          <Leerzustand icon={FileText} titel="Nichts Überfälliges" text="Alle Rechnungen sind fristgerecht." />
        ) : (
          <ul className="divide-y divide-line">
            {daten.ueberfaellig.map((r) => (
              <li key={r.id}>
                <button
                  onClick={() => navigate("mahnwesen", { fokus: String(r.id) })}
                  className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-surface-soft rounded-xl px-2"
                >
                  <span className="w-28 flex-none font-semibold text-[13px]">{r.nummer ?? "—"}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px]">{r.kunde}</span>
                  <span className="flex-none text-[12px] text-danger">
                    {ueberfaelligText(r.tageUeberfaellig)} · fällig {datum(r.faellig)}
                  </span>
                  <span className="w-24 flex-none text-right font-semibold tabular-nums">{money(r.offen)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Karte>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Bald fällig */}
        <Karte titel="Bald fällig">
          {!daten ? (
            <Skeleton anzahl={1} hoehe="h-16" />
          ) : daten.faelligBald.length === 0 ? (
            <p className="py-3 text-[13px] text-muted">Nichts fällig in den nächsten 14 Tagen.</p>
          ) : (
            <ul className="divide-y divide-line">
              {daten.faelligBald.map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-2.5">
                  <span className="w-28 flex-none font-semibold text-[13px]">{r.nummer ?? "—"}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px]">{r.kunde}</span>
                  <span className="flex-none text-[12px] text-muted">
                    fällig {datum(r.faellig)} ({ueberfaelligText(r.tageBisFaellig)})
                  </span>
                  <span className="w-24 flex-none text-right tabular-nums">{money(r.offen)}</span>
                </li>
              ))}
            </ul>
          )}
        </Karte>

        {/* Offene Buchungen */}
        <Karte
          titel="Offene Buchungen"
          aktionen={
            <button onClick={() => navigate("buchhaltung")} className="text-[12.5px] font-medium text-accent hover:underline">
              Jetzt zuordnen
            </button>
          }
        >
          {!daten ? (
            <Skeleton anzahl={1} hoehe="h-16" />
          ) : daten.offeneBuchungen.length === 0 ? (
            <p className="py-3 text-[13px] text-muted">Alle Eingänge sind zugeordnet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {daten.offeneBuchungen.map((z) => (
                <li key={z.id} className="flex items-center gap-3 py-2.5">
                  <Inbox size={15} className="flex-none text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]">{z.empfaenger}</span>
                    <span className="block truncate text-[12px] text-muted">
                      {datum(z.buchungsdatum)} · {z.zweck || "—"}
                    </span>
                  </span>
                  <span className="flex-none tabular-nums">{money(z.betrag)}</span>
                </li>
              ))}
            </ul>
          )}
        </Karte>
      </div>

      {/* Kunden-Salden */}
      <Karte titel="Wer hat bezahlt? — Salden">
        {!daten ? (
          <Skeleton anzahl={2} hoehe="h-12" />
        ) : (
          <ul className="divide-y divide-line">
            {[...daten.kundenSalden]
              .sort((a, b) => b.offenerBetrag - a.offenerBetrag)
              .map((s) => (
                <li key={s.kundeId} className="flex items-center gap-3 py-2.5">
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{s.name}</span>
                  <span className="w-32 flex-none text-right tabular-nums text-[12px] text-muted">
                    bezahlt {money(s.bezahlterBetrag)}
                  </span>
                  <span
                    className={
                      s.offenerBetrag > 0
                        ? "w-32 flex-none text-right tabular-nums text-[13px] font-semibold text-danger"
                        : "w-32 flex-none text-right tabular-nums text-[13px] font-semibold text-success"
                    }
                  >
                    offen {money(s.offenerBetrag)}
                  </span>
                  <button
                    onClick={() => navigate("kunden", { q: s.name })}
                    className="rounded-lg border border-line bg-surface-soft px-2.5 py-1 text-[12px] font-medium hover:bg-bg-soft"
                  >
                    Kunde
                  </button>
                </li>
              ))}
          </ul>
        )}
      </Karte>
    </div>
  );
}

function Kpi({
  icon: Icon,
  titel,
  wert,
  untertitel,
  ton = "neutral",
  onClick,
}: {
  icon: typeof Wallet;
  titel: string;
  wert: string;
  untertitel?: string;
  ton?: "neutral" | "danger";
  onClick?: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="rounded-2xl border border-line bg-surface p-4 text-left shadow-card transition hover:-translate-y-0.5 hover:shadow-pop"
    >
      <span className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
        <Icon size={13} /> {titel}
      </span>
      <span
        className={
          ton === "danger" ? "block text-[22px] font-semibold text-danger" : "block text-[22px] font-semibold tracking-tight"
        }
      >
        {wert}
      </span>
      {untertitel && <span className="mt-0.5 block text-[12px] text-muted">{untertitel}</span>}
    </button>
  );
}