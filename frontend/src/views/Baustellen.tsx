/**
 * Baustellen — eigene Einheit für Kunde + Adresse, mit Termin-Anzahl und
 * Rechnungs-Anzahl (über rechnung_termin). Termin-Verknüpfung hier; der
 * Termin selbst bleibt im Kalender.
 */
import { useEffect, useState } from "react";
import { Building2, Plus, Trash2 } from "lucide-react";
import { api } from "../api";
import { Button, Feld, Leerzustand, cx, eingabeKlasse, useToast } from "../ui";
import type { AnsichtProps } from "./types";

interface Baustelle {
  id: number;
  kunde_id: number;
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  notiz: string;
  termin_anzahl: number;
  rechnung_anzahl: number;
}

export default function BaustellenView(_props: AnsichtProps) {
  const toast = useToast();
  const [liste, setListe] = useState<Baustelle[]>([]);
  const [kunden, setKunden] = useState<Array<{ id: number; nachname: string; vorname: string }>>([]);
  const [form, setForm] = useState<{ kundeId: string; name: string; strasse: string; plz: string; ort: string; notiz: string }>({ kundeId: "", name: "", strasse: "", plz: "", ort: "", notiz: "" });

  const laden = async () => {
    setListe(await api<Baustelle[]>("/api/baustellen"));
    setKunden(await api<Array<{ id: number; nachname: string; vorname: string }>>("/api/kunden?limit=200"));
  };
  useEffect(() => { laden().catch((e) => toast(e instanceof Error ? e.message : String(e), true)); }, [toast]);

  const anlegen = async () => {
    if (!form.kundeId || !form.name.trim()) { toast("Kunde und Name sind Pflicht.", true); return; }
    try {
      await api("/api/baustellen", "POST", { kundeId: Number(form.kundeId), name: form.name.trim(), strasse: form.strasse, plz: form.plz, ort: form.ort, notiz: form.notiz });
      toast("Baustelle angelegt.");
      setForm({ kundeId: "", name: "", strasse: "", plz: "", ort: "", notiz: "" });
      await laden();
    } catch (e) { toast(e instanceof Error ? e.message : String(e), true); }
  };

  const loeschen = async (id: number) => {
    if (!window.confirm("Baustelle wirklich löschen?")) return;
    try { await api(`/api/baustellen/${id}`, "DELETE"); toast("Baustelle gelöscht."); await laden(); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), true); }
  };

  return (
    <div className="space-y-4">
      <form className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-lg border border-line bg-surface p-4" onSubmit={(e) => { e.preventDefault(); void anlegen(); }}>
        <Feld label="Kunde">
          <select className={eingabeKlasse} value={form.kundeId} onChange={(e) => setForm((f) => ({ ...f, kundeId: e.target.value }))}>
            <option value="">— wählen —</option>
            {kunden.map((k) => <option key={k.id} value={k.id}>{k.nachname}, {k.vorname}</option>)}
          </select>
        </Feld>
        <Feld label="Baustellen-Name"><input className={eingabeKlasse} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="z. B. Dachsanierung Musterstraße" /></Feld>
        <Feld label="Straße"><input className={eingabeKlasse} value={form.strasse} onChange={(e) => setForm((f) => ({ ...f, strasse: e.target.value }))} /></Feld>
        <Feld label="PLZ / Ort"><input className={eingabeKlasse} value={`${form.plz} ${form.ort}`} onChange={(e) => { const [p, ...rest] = e.target.value.split(" "); setForm((f) => ({ ...f, plz: p ?? "", ort: rest.join(" ") })); }} placeholder="12345 Musterstadt" /></Feld>
        <div className="col-span-2"><Feld label="Notiz"><textarea className={cx(eingabeKlasse, "min-h-16")} value={form.notiz} onChange={(e) => setForm((f) => ({ ...f, notiz: e.target.value }))} /></Feld></div>
        <div className="col-span-2 flex justify-end"><Button type="submit" icon={Plus}>Baustelle anlegen</Button></div>
      </form>

      <div className="rounded-lg border border-line bg-surface p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Building2 size={16} /> Baustellen</h2>
        {liste.length === 0 ? <Leerzustand icon={Building2} titel="Keine Baustellen" text="Noch keine Baustellen. Lege oben eine an — Termine verknüpfst du im Kalender." /> : (
          <ul className="mt-3 divide-y divide-line">
            {liste.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-medium">{b.name}</span>
                <span className="text-muted text-xs">{b.strasse} {b.plz} {b.ort}</span>
                <span className="text-xs text-muted">{b.termin_anzahl} Termine · {b.rechnung_anzahl} Rechnungen</span>
                <button type="button" className="ml-auto text-danger" aria-label={`Baustelle ${b.name} löschen`} onClick={() => void loeschen(b.id)}><Trash2 size={16} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
