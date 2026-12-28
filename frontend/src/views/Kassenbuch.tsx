/** Kassenbuch — Barzahlungen: Einnahmen (plus) und Ausgaben (minus). */
import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2, Wallet } from "lucide-react";
import { api } from "../api";
import { datum, money } from "../format";
import { Button, Karte, Leerzustand, Skeleton, useToast } from "../ui";
import type { AnsichtProps } from "./types";

interface KassenEintrag {
  id: number;
  buchungsdatum: string;
  empfaenger: string;
  zweck: string;
  betrag: number;
  erstelltAm: string;
  zugeordnet: boolean;
}

interface KassenAntwort {
  eintraege: KassenEintrag[];
  zusammenfassung: { einnahmen: number; ausgaben: number; saldo: number };
  kassenstand: number;
}

export default function KassenbuchView({ admin }: AnsichtProps) {
  const [daten, setDaten] = useState<KassenAntwort | null>(null);
  const toast = useToast();

  const [datumNeu, setDatumNeu] = useState(() => new Date().toISOString().slice(0, 10));
  const [betragNeu, setBetragNeu] = useState("");
  const [empfaengerNeu, setEmpfaengerNeu] = useState("");
  const [zweckNeu, setZweckNeu] = useState("");
  const [speichert, Speichert] = useState(false);

  const laden = useCallback(() => {
    api<KassenAntwort>("/api/kassenbuch")
      .then(setDaten)
      .catch((e) => toast(e instanceof Error ? e.message : "Laden fehlgeschlagen.", true));
  }, [toast]);

  useEffect(laden, [laden]);

  async function speichern(e: React.FormEvent) {
    e.preventDefault();
    if (!betragNeu.trim()) {
      toast("Bitte einen Betrag eingeben (Minus = Ausgabe).", true);
      return;
    }
    Speichert(true);
    try {
      await api("/api/kassenbuch", "POST", {
        buchungsdatum: datumNeu,
        betrag: betragNeu,
        empfaenger: empfaengerNeu.trim() || undefined,
        zweck: zweckNeu.trim() || undefined,
      });
      setBetragNeu("");
      setEmpfaengerNeu("");
      setZweckNeu("");
      laden();
      toast("Kassen-Eintrag gespeichert.", false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Speichern fehlgeschlagen.", true);
    } finally {
      Speichert(false);
    }
  }

  async function loeschen(id: number) {
    try {
      await api(`/api/kassenbuch/${id}`, "DELETE");
      laden();
      toast("Eintrag gelöscht.", false);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Löschen fehlgeschlagen.", true);
    }
  }

  const s = daten?.zusammenfassung;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-semibold tracking-tight">Kassenbuch</h2>
          <p className="text-[13px] text-muted">
            Barzahlungen — Einnahmen und Ausgaben landen in der gemeinsamen Buchhaltung
            (Dashboard und EÜR sehen sie mit).
          </p>
        </div>
        {daten && (
          <div className="flex gap-4 text-right">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Einnahmen</div>
              <div className="text-[15px] font-semibold text-success">{money(s?.einnahmen)}</div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Ausgaben</div>
              <div className="text-[15px] font-semibold text-danger">{money(s?.ausgaben)}</div>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Kassenstand</div>
              <div className="text-[15px] font-semibold">{money(daten.kassenstand)}</div>
            </div>
          </div>
        )}
      </div>

      {admin && (
        <Karte
          titel={
            <span className="flex items-center gap-2">
              <Plus size={15} className="text-accent" /> Eintrag anlegen
            </span>
          }
        >
          <form onSubmit={speichern} className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              Datum
              <input
                type="date"
                value={datumNeu}
                onChange={(e) => setDatumNeu(e.target.value)}
                className="rounded-xl border border-white/10 bg-surface-soft px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              Betrag (€)
              <input
                type="text"
                inputMode="decimal"
                placeholder="z. B. 178,50 oder -45,00"
                value={betragNeu}
                onChange={(e) => setBetragNeu(e.target.value)}
                className="rounded-xl border border-white/10 bg-surface-soft px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-muted">
              Empfänger / Zahler
              <input
                type="text"
                value={empfaengerNeu}
                onChange={(e) => setEmpfaengerNeu(e.target.value)}
                className="rounded-xl border border-white/10 bg-surface-soft px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 text-[12px] text-muted md:col-span-2">
              Zweck
              <input
                type="text"
                value={zweckNeu}
                onChange={(e) => setZweckNeu(e.target.value)}
                className="rounded-xl border border-white/10 bg-surface-soft px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </label>
            <div className="flex items-end md:col-span-5">
              <Button type="submit" icon={Plus} lade={speichert}>
                Eintrag speichern
              </Button>
            </div>
          </form>
          <p className="mt-2 text-[12px] text-muted">
            Positiver Betrag = Einnahme (z. B. Barzahlung eines Kunden), negativer Betrag = Ausgabe
            (z. B. Material bar bezahlt). Zuordenbare Eintraege findet ihr in der Buchhaltung.
          </p>
        </Karte>
      )}

      <Karte
        titel={
          <span className="flex items-center gap-2">
            <Wallet size={15} className="text-accent" /> Einträge
          </span>
        }
      >
        {!daten ? (
          <Skeleton anzahl={3} />
        ) : daten.eintraege.length === 0 ? (
          <Leerzustand
            icon={Wallet}
            titel="Kassenbuch ist leer"
            text="Noch keine Barzahlungen erfasst."
          />
        ) : (
          <ul className="divide-y divide-line">
            {daten.eintraege.map((e) => (
              <li key={e.id} className="flex items-center gap-3 py-2.5">
                <span className="w-24 flex-none text-[13px] tabular-nums text-muted">{datum(e.buchungsdatum)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] text-ink">
                    {e.zweck || e.empfaenger || "Kassen-Eintrag"}
                  </span>
                  {e.empfaenger && e.zweck && (
                    <span className="block truncate text-[12px] text-muted">{e.empfaenger}</span>
                  )}
                </span>
                {e.zugeordnet && (
                  <span className="flex-none rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
                    zugeordnet
                  </span>
                )}
                <span
                  className={
                    e.betrag >= 0
                      ? "flex-none text-[14px] font-semibold tabular-nums text-success"
                      : "flex-none text-[14px] font-semibold tabular-nums text-danger"
                  }
                >
                  {e.betrag >= 0 ? "+" : "−"}
                  {money(Math.abs(e.betrag))}
                </span>
                {admin && !e.zugeordnet && (
                  <button
                    onClick={() => loeschen(e.id)}
                    aria-label="Eintrag löschen"
                    title="Eintrag löschen"
                    className="flex-none rounded-full p-1.5 text-muted hover:bg-surface-soft hover:text-danger"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Karte>
    </div>
  );
}