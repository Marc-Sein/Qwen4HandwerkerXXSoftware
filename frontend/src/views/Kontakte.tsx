/** Kontakte (AUSBAU-PLAN Phase 2) — Geschaeftskontakte-Kartei im
 *  Visitenkarten-Stil: Vertreter, Industrie-Ansprechpartner,
 *  Transportunternehmen, Kollegen. Bewusst getrennt vom Kundenstamm.
 *  Manuelle Anlage per Eingabefeldern, Foto per Handy-Kamera (Upload als
 *  Base64), Suche ueber Firma/Person/Telefon/Ort. */
import { useEffect, useRef, useState } from "react";
import { Camera, RefreshCw, Save, ScanText, Search, Trash2, UserPlus } from "lucide-react";
import { api } from "../api";
import { Button, Feld, IconButton, Leerzustand, Skeleton, cx, eingabeKlasse, useToast } from "../ui";
import { PlzAutofill } from "../plz";
import type { AnsichtProps } from "./types";

interface Karte {
  id: number;
  firma: string;
  person: string;
  telefon: string;
  email: string;
  strasse: string;
  plz: string;
  ort: string;
  notiz: string;
  referenz: string;
  foto_path: string;
  erstellt_am: string;
}

const leereKarte = (): Karte => ({
  id: 0,
  firma: "",
  person: "",
  telefon: "",
  email: "",
  strasse: "",
  plz: "",
  ort: "",
  notiz: "",
  referenz: "",
  foto_path: "",
  erstellt_am: "",
});

export default function Kontakte(_props: AnsichtProps) {
  const [karten, setKarten] = useState<Karte[]>([]);
  const [laden, setLaden] = useState(true);
  const [suche, setSuche] = useState("");
  const [formular, setFormular] = useState<Karte | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const fotoInput = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const lade = (q: string) => {
    api<Karte[]>(`/api/kontakte${q ? `?q=${encodeURIComponent(q)}` : ""}`)
      .then(setKarten)
      .catch(() => setKarten([]))
      .finally(() => setLaden(false));
  };

  useEffect(() => {
    lade(suche);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suche]);

  const setzen = (feld: keyof Karte, wert: string) =>
    setFormular((f) => (f ? { ...f, [feld]: wert } : f));

  const speicher = async () => {
    if (!formular) return;
    setSpeichert(true);
    try {
      const daten = {
        firma: formular.firma.trim(),
        person: formular.person.trim(),
        telefon: formular.telefon.trim(),
        email: formular.email.trim(),
        strasse: formular.strasse.trim(),
        plz: formular.plz.trim(),
        ort: formular.ort.trim(),
        notiz: formular.notiz.trim(),
        referenz: formular.referenz.trim(),
      };
      if (formular.id === 0) {
        await api("/api/kontakte", "POST", daten);
        toast("Karte angelegt.");
      } else {
        await api(`/api/kontakte/${formular.id}`, "PATCH", daten);
        toast("Karte aktualisiert.");
      }
      setFormular(null);
      lade(suche);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Speichern fehlgeschlagen.", true);
    } finally {
      setSpeichert(false);
    }
  };

  const loesche = async (k: Karte) => {
    try {
      await api(`/api/kontakte/${k.id}`, "DELETE");
      if (formular?.id === k.id) setFormular(null);
      lade(suche);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Loeschen fehlgeschlagen.", true);
    }
  };

  /** OCR (AUSBAU-PLAN 2.4): Text aus dem Foto lesen und leere Felder
   *  vorbefuellen — der Mensch korrigiert danach (Nutzer-Wunsch). */
  const ocrholen = async () => {
    if (!formular || formular.id === 0) return;
    setSpeichert(true);
    try {
      const r = await api<{ text: string }>(`/api/kontakte/${formular.id}/ocr`, "POST", {});
      const zeilen = (r.text ?? "").split(/\r?\n/).map((z) => z.trim()).filter(Boolean);
      const email = zeilen.find((z) => /@/.test(z));
      // Telefonnummer irgendwo in der Zeile extrahieren (OCR-Rauschen wie
      // "TeL05461 ..." darf mitlaufen).
      const telefon = zeilen.map((z) => z.match(/(\+?\d[\d\s()/+-]{6,})/)).find(Boolean)?.[0]?.trim() ?? "";
      const plzOrt = zeilen.find((z) => /^\d{5}\s+[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß .-]+$/.test(z));
      const namen = zeilen.filter(
        (z) => !z.includes("@") && !(telefon && z.includes(telefon)) && z !== plzOrt,
      );
      setFormular((f) =>
        f
          ? {
              ...f,
              firma: f.firma.trim() ? f.firma : (namen[0] ?? ""),
              person: f.person.trim() ? f.person : (namen[1] ?? ""),
              email: f.email.trim() ? f.email : (email ?? ""),
              telefon: f.telefon.trim() ? f.telefon : (telefon ?? ""),
              ...(plzOrt
                ? {
                    plz: f.plz.trim() ? f.plz : (plzOrt.split(" ")[0] ?? ""),
                    ort: f.ort.trim() ? f.ort : (plzOrt.split(" ").slice(1).join(" ") ?? ""),
                  }
                : {}),
            }
          : f,
      );
      toast("OCR-Text uebernommen — Felder bitte pruefen.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "OCR fehlgeschlagen.", true);
    } finally {
      setSpeichert(false);
    }
  };

  const fotoHochladen = async (datei: File) => {
    if (!formular) return;
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Datei konnte nicht gelesen werden."));
        reader.readAsDataURL(datei);
      });
      if (formular.id === 0) {
        // Noch nicht gespeichert: erst Karte anlegen, dann Foto haengen.
        const angelegt = await api<{ id: number }>("/api/kontakte", "POST", {
          firma: formular.firma.trim(),
          person: formular.person.trim(),
          telefon: formular.telefon.trim(),
          email: formular.email.trim(),
          strasse: formular.strasse.trim(),
          plz: formular.plz.trim(),
          ort: formular.ort.trim(),
          notiz: formular.notiz.trim(),
          referenz: formular.referenz.trim(),
        });
        await api(`/api/kontakte/${angelegt.id}/foto`, "POST", { daten: base64 });
        setFormular({ ...formular, id: angelegt.id, foto_path: "neu" });
      } else {
        await api(`/api/kontakte/${formular.id}/foto`, "POST", { daten: base64 });
        setFormular({ ...formular, foto_path: `neu-${Date.now()}` });
      }
      lade(suche);
      toast("Foto gespeichert.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Foto-Upload fehlgeschlagen.", true);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
        <h2 className="text-[15px] font-semibold tracking-tight">Kontakte</h2>
        <p className="mt-1 max-w-xl text-[12.5px] text-muted">
          Geschaeftskontakte — Vertreter, Industrie-Ansprechpartner,
          Transportunternehmen, Kollegen. Eigene Kartei, bewusst getrennt vom
          Kundenstamm. Foto per Handy-Kamera haengen, Werte per Eingabefeld
          pflegen.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              className={cx(eingabeKlasse, "pl-9")}
              placeholder="Suche in Firma, Person, Telefon, Ort"
              value={suche}
              onChange={(e) => setSuche(e.target.value)}
            />
          </div>
          <Button icon={UserPlus} onClick={() => setFormular(leereKarte())}>
            Neue Karte
          </Button>
          {formular && (
            <Button klein variante="sekundaer" icon={RefreshCw} onClick={() => setFormular(null)}>
              Formular schliessen
            </Button>
          )}
        </div>

        {formular && (
          <div className="mt-4 rounded-xl border border-line bg-surface-soft p-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Feld label="Firma">
                <input className={eingabeKlasse} value={formular.firma} onChange={(e) => setzen("firma", e.target.value)} />
              </Feld>
              <Feld label="Person">
                <input className={eingabeKlasse} value={formular.person} onChange={(e) => setzen("person", e.target.value)} />
              </Feld>
              <Feld label="Telefon">
                <input className={eingabeKlasse} inputMode="tel" value={formular.telefon} onChange={(e) => setzen("telefon", e.target.value)} />
              </Feld>
              <Feld label="E-Mail">
                <input className={eingabeKlasse} type="email" value={formular.email} onChange={(e) => setzen("email", e.target.value)} />
              </Feld>
              <Feld label="Strasse">
                <input className={eingabeKlasse} value={formular.strasse} onChange={(e) => setzen("strasse", e.target.value)} />
              </Feld>
              <PlzAutofill
                plz={formular.plz}
                ort={formular.ort}
                setze={(feld, wert) => setzen(feld, wert)}
              />
              <div className="md:col-span-2">
                <Feld label="Referenz (Lieferanten-Kundennummer / Vertragsnummer)">
                  <input
                    className={eingabeKlasse}
                    value={formular.referenz}
                    onChange={(e) => setzen("referenz", e.target.value)}
                  />
                </Feld>
              </div>
              <div className="md:col-span-2">
                <Feld label="Notiz">
                  <textarea
                    className={cx(eingabeKlasse, "min-h-16")}
                    value={formular.notiz}
                    onChange={(e) => setFormular((f) => (f ? { ...f, notiz: e.target.value } : f))}
                  />
                </Feld>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button icon={Save} lade={speichert} onClick={speicher}>
                {formular.id === 0 ? "Karte anlegen" : "Karte updaten"}
              </Button>
              <Button variante="sekundaer" icon={Camera} onClick={() => fotoInput.current?.click()}>
                Foto aufnehmen / waehlen
              </Button>
              {formular.id !== 0 && formular.foto_path && (
                <Button variante="sekundaer" icon={ScanText} lade={speichert} onClick={ocrholen}>
                  Text aus Foto (OCR)
                </Button>
              )}
              <input
                ref={fotoInput}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const datei = e.target.files?.[0];
                  if (datei) fotoHochladen(datei);
                  e.target.value = "";
                }}
              />
              {formular.foto_path && (
                <img
                  src={`/api/kontakte/${formular.id}/foto`}
                  alt="Visitenkarte"
                  className="h-16 w-auto rounded-lg border border-line object-cover"
                />
              )}
            </div>
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2">
          {laden ? (
            <Skeleton anzahl={4} />
          ) : karten.length === 0 ? (
            <div className="md:col-span-2">
              <Leerzustand icon={UserPlus} titel="Keine Kontakte" text="Noch keine Geschaeftskontakte angelegt — oben den Knopf Neue Karte druecken." />
            </div>
          ) : (
            karten.map((k) => (
              <div key={k.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2">
                {k.foto_path ? (
                  <img src={`/api/kontakte/${k.id}/foto`} alt="" className="h-12 w-12 flex-none rounded-lg border border-line object-cover" />
                ) : (
                  <span className="flex h-12 w-12 flex-none items-center justify-center rounded-lg border border-dashed border-line text-muted">
                    <Camera size={16} />
                  </span>
                )}
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => setFormular(k)}
                >
                  <span className="block truncate text-[13px] font-semibold">
                    {k.firma || k.person || "—"}
                  </span>
                  <span className="block truncate text-[11.5px] text-muted">
                    {[k.person, k.telefon, k.ort].filter(Boolean).join(" · ")}
                  </span>
                </button>
                <IconButton
                  label="Loeschen"
                  icon={Trash2}
                  onClick={() => loesche(k)}
                />
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}