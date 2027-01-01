/** Termin-Dialog inkl. Kunden-Form-Helfer (aus Kalender.tsx ausgelagert). */
import { useEffect, useState } from "react";
import { api } from "../../api";
import { tagSchluessel } from "../../format";
import { Button, Dialog, Feld, cx, eingabeKlasse, useDebounced, useToast } from "../../ui";
import { PlzAutofill } from "../../plz";
import { Kunde, Termin } from "../types";

export type KundeForm = {
  vorname: string;
  nachname: string;
  strasse: string;
  hsnummer: string;
  plz: string;
  ort: string;
  telefon: string;
  email: string;
};

export const LEERE_KUNDE_FORM: KundeForm = {
  vorname: "",
  nachname: "",
  strasse: "",
  hsnummer: "",
  plz: "",
  ort: "",
  telefon: "",
  email: "",
};

/** Pflichtangaben fuer die Neuanlage ueber den Termin — dieselben vier wie
 *  im Kundenmodul (Nutzer-Vorgabe 28.12.2026): Nachname, Strasse, PLZ, Telefon. */
export const PFLICHT_KUNDE: ReadonlyArray<[keyof KundeForm, string]> = [
  ["nachname", "Nachname"],
  ["strasse", "Straße"],
  ["plz", "PLZ"],
  ["telefon", "Telefon"],
];

/** Kundenwerte in das Kontakt-Formuebernehmen (leer => Null-Form). */
export function kontaktAusKunde(k: Kunde | null): KundeForm {
  return k
    ? {
        vorname: k.vorname ?? "",
        nachname: k.nachname ?? "",
        strasse: k.strasse ?? "",
        hsnummer: k.hsnummer ?? "",
        plz: k.plz ?? "",
        ort: k.ort ?? "",
        telefon: k.telefon ?? "",
        email: k.email ?? "",
      }
    : { ...LEERE_KUNDE_FORM };
}

export function adresseAusKunde(k: Kunde | null): string {
  if (!k) return "";
  const strasse = [k.strasse, k.hsnummer].filter(Boolean).join(" ");
  const plzOrt = [k.plz, k.ort].filter(Boolean).join(" ");
  return [strasse, plzOrt].filter(Boolean).join(", ");
}

export function TerminDialog({
  bearbeitung,
  vorbelegung,
  vorauswahlKunde,
  kunden,
  admin,
  onSchliessen,
  onGespeichert,
}: {
  bearbeitung: Termin | "neu" | null;
  vorbelegung: { tag: string; minute: number } | null;
  vorauswahlKunde: string;
  kunden: Kunde[];
  admin: boolean;
  onSchliessen: () => void;
  onGespeichert: () => void;
}) {
  const toast = useToast();
  const istNeu = bearbeitung === "neu";
  const t = istNeu ? null : bearbeitung;

  const [kontakt, setKontakt] = useState<KundeForm>(LEERE_KUNDE_FORM);
  // Gewaehlter Kunde (null = keine Auswahl => Neuanlage-Fallback). Die Kontakt-
  // Felder sind gleichzeitig die Suche (wie im Kundenmodul): jedes ausgefuellte
  // Feld filtert live; Treffer erscheinen unter den Feldern zum Uebernehmen.
  const [auswahl, setAuswahl] = useState<Kunde | null>(null);
  // True, sobald ein Kundefeld nach der Auswahl von Hand geaendert wurde —
  // dann wird beim Speichern der kunde-Block gesendet (Backend findet oder
  // legt den Kunden aus den Angaben), nicht mehr die nackte kundeId.
  const [kontaktBeruehrt, setKontaktBeruehrt] = useState(false);
  const [ergebnisse, setErgebnisse] = useState<Kunde[]>([]);
  const [titel, setTitel] = useState("");
  const [beginn, setBeginn] = useState("");
  const [ende, setEnde] = useState("");
  const [ort, setOrt] = useState("");
  const [beschreibung, setBeschreibung] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const [lade, setLade] = useState(false);

  /** Kunden uebernehmen: Felder fuellen + Auswahl merken. */
  const kundeWaehlen = (k: Kunde | null) => {
    setKontakt(kontaktAusKunde(k));
    setAuswahl(k);
    setKontaktBeruehrt(false);
    if (k) setOrt(adresseAusKunde(k));
    setErgebnisse([]);
  };

  useEffect(() => {
    setFehler(null);
    setErgebnisse([]);
    setAuswahl(null);
    setKontaktBeruehrt(false);
    if (t) {
      setTitel(t.titel);
      setBeginn(String(t.beginn).slice(0, 16));
      setEnde(String(t.ende).slice(0, 16));
      setOrt(t.ort_adresse ?? "");
      setBeschreibung(t.beschreibung ?? "");
      const kunde = kunden.find((k) => String(k.id) === String(t.kunde_id));
      setKontakt(kontaktAusKunde(kunde ?? null));
      setAuswahl(kunde ?? null);
    } else {
      const heute = new Date();
      const std = vorbelegung ? vorbelegung.minute : 9 * 60;
      setKontakt(LEERE_KUNDE_FORM);
      setTitel("");
      setBeginn(`${vorbelegung?.tag ?? tagSchluessel(heute)}T${String(Math.floor(std / 60)).padStart(2, "0")}:${String(std % 60).padStart(2, "0")}`);
      setEnde(`${vorbelegung?.tag ?? tagSchluessel(heute)}T${String(Math.floor((std + 60) / 60)).padStart(2, "0")}:${String((std + 60) % 60).padStart(2, "0")}`);
      setOrt("");
      setBeschreibung("");
      // Deep-Link #termine?kunde=…: den vorausgewaehlten Kunden uebernehmen.
      // Die Kundenliste kann noch laden — sie steht hier als Abhaengigkeit,
      // damit die Auswahl nachgereicht wird, sobald die Daten da sind.
      if (vorauswahlKunde) {
        const k = kunden.find((x) => String(x.id) === String(vorauswahlKunde));
        if (k) kundeWaehlen(k);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bearbeitung, vorbelegung, vorauswahlKunde, kunden]);

  // Felder sind die Suche (wie im Kundenmodul — "eine Maske, zwei Zwecke"):
  // jedes ausgefuellte Kontakt-Feld filtert serverseitig (UND-Verknuepfung,
  // wie /api/kunden). Pausiert, solange eine unveraenderte Auswahl steht:
  // die Felder zeigen dann die Kundendaten selbst, es gibt nichts zu filtern.
  const kontaktAbgewartet = useDebounced(kontakt, 300);
  useEffect(() => {
    if (auswahl !== null && !kontaktBeruehrt) {
      setErgebnisse([]);
      return;
    }
    // Live leer => nichts zu suchen (faengt auch den alten abgewarteten Wert
    // beim Wieder-Oeffnen des Dialogs ab, bevor die Entprellung nachzieht).
    if (Object.values(kontakt).every((v) => !v.trim())) {
      setErgebnisse([]);
      return;
    }
    const Zuordnung: Array<[keyof KundeForm, string]> = [
      ["nachname", "name"],
      ["vorname", "vorname"],
      ["strasse", "strasse"],
      ["hsnummer", "hsnummer"],
      ["plz", "plz"],
      ["ort", "ort"],
      ["telefon", "telefon"],
      ["email", "email"],
    ];
    const qs = new URLSearchParams();
    let irgendwas = false;
    for (const [feld, param] of Zuordnung) {
      const wert = kontaktAbgewartet[feld].trim();
      if (!wert) continue;
      qs.set(param, wert);
      irgendwas = true;
    }
    if (!irgendwas) {
      setErgebnisse([]);
      return;
    }
    let aktiv = true;
    api<Kunde[]>(`/api/kunden?${qs.toString()}`)
      .then((liste) => {
        if (aktiv) setErgebnisse(liste.slice(0, 20));
      })
      .catch(() => {
        if (aktiv) setErgebnisse([]);
      });
    return () => {
      aktiv = false;
    };
  }, [kontaktAbgewartet, kontakt, auswahl, kontaktBeruehrt]);

  /** Kundefeld aendern (auch aus dem PLZ/Ort-Autofill-Paar). */
  const setzeKontakt = (feld: keyof KundeForm, wert: string) => {
    setKontaktBeruehrt(true);
    const neu = { ...kontakt, [feld]: wert };
    setKontakt(neu);
    // Termin-Adresse aus Strasse + Nr. + PLZ + Ort ableiten.
    const strasse = [neu.strasse, neu.hsnummer].filter(Boolean).join(" ");
    const plzOrt = [neu.plz, neu.ort].filter(Boolean).join(" ");
    setOrt([strasse, plzOrt].filter(Boolean).join(", "));
  };

  /** Auswahl aufheben: Felder bleiben stehen — das Backend findet ueber die
   *  Angaben ggf. denselben Kunden, es entsteht kein Duplikat. */
  const kundeAbwaehlen = () => {
    setAuswahl(null);
    setKontaktBeruehrt(false);
  };

  // Suche laeuft nur ohne unveraenderte Auswahl — danach richtet sich die
  // Hinweis-Logik (Trefferliste oder "wird neu angelegt").
  const sucheAktiv = (auswahl === null || kontaktBeruehrt) &&
    Object.values(kontakt).some((v) => v.trim().length > 0);

  if (!bearbeitung) return null;

  const speichern = async () => {
    setLade(true);
    setFehler(null);
    try {
      if (!titel.trim()) {
        setFehler("Bitte einen Titel eingeben.");
        return;
      }
      const basis = { titel: titel.trim(), beschreibung, beginn, ende, ortAdresse: ort };

      if (istNeu) {
        // Kunde-Zuordnung: Auswahl aus der Trefferliste (unveraendert) =>
        // kundeId. Sonst => kunde-Block mit den eingegebenen Angaben; das
        // Backend findet den Kunden (Telefon/Name+Adresse) oder legt ihn an
        // — eine Eingabe, keine doppelte Arbeit im Kundenmodul.
        if (auswahl === null || kontaktBeruehrt) {
          // Neueingabe: dieselben Pflichtangaben wie im Kundenmodul.
          const fehlend = PFLICHT_KUNDE.filter(([k]) => kontakt[k].trim().length === 0).map(
            ([, label]) => label,
          );
          if (fehlend.length > 0) {
            setFehler(`Bitte zuerst ausfüllen: ${fehlend.join(", ")}.`);
            return;
          }
        }
        const body =
          auswahl !== null && !kontaktBeruehrt
            ? { ...basis, kundeId: auswahl.id }
            : {
                ...basis,
                kunde: {
                  vorname: kontakt.vorname.trim(),
                  nachname: kontakt.nachname.trim(),
                  strasse: kontakt.strasse.trim(),
                  hsnummer: kontakt.hsnummer.trim(),
                  plz: kontakt.plz.trim(),
                  ort: kontakt.ort.trim(),
                  telefon: kontakt.telefon.trim(),
                  email: kontakt.email.trim(),
                },
              };
        const res = await api<{ id: number; kundeId: number; kundeNeu: boolean; kundeNummer?: string }>(
          "/api/termine",
          "POST",
          body,
        );
        toast(
          res.kundeNeu
            ? `Termin angelegt — Kunde ${res.kundeNummer ?? ""} wurde dabei neu angelegt.`
            : "Termin angelegt.",
        );
      } else {
        // Bearbeitung: Kunde darf hier umgebucht werden (kundeId), die
        // Kundendaten selbst bleiben im Kundenmodul.
        await api(`/api/termine/${t!.id}`, "PUT", {
          ...basis,
          kundeId: auswahl?.id ?? t!.kunde_id,
        });
        toast("Termin aktualisiert.");
      }
      onGespeichert();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Speichern fehlgeschlagen.");
    } finally {
      setLade(false);
    }
  };

  return (
    <Dialog offen onSchliessen={onSchliessen} titel={istNeu ? "Neuer Termin" : "Termin bearbeiten"} breite="sm:max-w-5xl">
      {/* Zwei-Spalten-Layout (Nutzer-Wunsch 01.01.2027): links die Eingaben,
          rechts das Live-Suchergebnis, unten die Beschreibung. Die Hoehe
          folgt dem Inhalt (keine erzwungene 80vh — sonst entsteht tote
          Flaeche zwischen Feldern und Beschreibung). Auf Mobilgeraeten
          stapelt sich alles weiterhin untereinander. */}
      <div className="flex flex-col gap-4 pt-2">
        {fehler && (
          <div className="shrink-0 rounded-lg border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger">
            {fehler}
          </div>
        )}

        {/* Ueberommener Kunde (nur beim Anlegen): Auswahl = exakte Zuordnung;
            geaenderte Angaben gehen als kunde-Block ans Backend (findet oder
            legt den Kunden an — kein Duplikat, keine doppelte Eingabe). */}
        {istNeu && auswahl !== null && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-soft px-3 py-2 text-sm">
            {kontaktBeruehrt ? (
              <>
                <span className="text-muted">
                  Eigene Angaben — beim Speichern wird der Kunde ueber diese Angaben gefunden oder neu angelegt.
                </span>
                <button
                  type="button"
                  className="font-medium text-accent underline-offset-2 hover:underline"
                  onClick={() => setKontaktBeruehrt(false)}
                >
                  Auswahl zurückholen
                </button>
              </>
            ) : (
              <>
                <span className="text-muted">Kunde:</span>
                <span className="font-medium text-ink">
                  {auswahl ? `${auswahl.vorname} ${auswahl.nachname}` : "—"}
                  {auswahl?.nummer ? ` (${auswahl.nummer})` : ""}
                </span>
                <button
                  type="button"
                  className="font-medium text-accent underline-offset-2 hover:underline"
                  onClick={kundeAbwaehlen}
                >
                  Abwählen
                </button>
              </>
            )}
          </div>
        )}

        {/* Hauptbereich: links Eingaben, rechts Suchergebnis — beide Seiten
            als identische Karten (gleiche Breite, Hoehe, Rahmen, Innenabstand;
            der Innenabstand verhindert, dass die schwebenden Label-Chips am
            Rand abgeschnitten werden). */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 sm:grid-cols-2">
          {/* Links: Kundendaten + Termin-Details */}
          <div className="flex flex-col gap-4 rounded-xl border border-line p-4">
            {/* Kontaktdaten — dieselben Felder, Breiten und Pflichtangaben wie im
                Kundenmodul (Nachname/Vorname, Strasse/Nr., PLZ/Ort mit
                Autoverstaendigung, Telefon/E-Mail). */}
            <div className="flex flex-wrap gap-4">
              <Feld label="Nachname" className="flex-1">
                <input className={eingabeKlasse} value={kontakt.nachname} onChange={(e) => setzeKontakt("nachname", e.target.value)} />
              </Feld>
              <Feld label="Vorname" className="flex-1">
                <input className={eingabeKlasse} value={kontakt.vorname} onChange={(e) => setzeKontakt("vorname", e.target.value)} />
              </Feld>
            </div>
            <div className="flex flex-wrap gap-4">
              <Feld label="Straße" className="flex-1">
                <input className={eingabeKlasse} value={kontakt.strasse} onChange={(e) => setzeKontakt("strasse", e.target.value)} />
              </Feld>
              <Feld label="Nr." className="w-20">
                <input className={eingabeKlasse} maxLength={20} value={kontakt.hsnummer} onChange={(e) => setzeKontakt("hsnummer", e.target.value)} />
              </Feld>
            </div>
            <div className="flex flex-wrap gap-4">
              <PlzAutofill
                plz={kontakt.plz}
                ort={kontakt.ort}
                setze={(feld, wert) => setzeKontakt(feld, wert)}
                plzKlasse="w-24"
                ortKlasse="flex-1"
              />
            </div>
            <div className="flex flex-wrap gap-4">
              <Feld label="Telefon" className="w-56">
                <input className={eingabeKlasse} inputMode="tel" maxLength={20} value={kontakt.telefon} onChange={(e) => setzeKontakt("telefon", e.target.value)} />
              </Feld>
              <Feld label="E-Mail" className="flex-1">
                <input className={eingabeKlasse} type="email" value={kontakt.email} onChange={(e) => setzeKontakt("email", e.target.value)} />
              </Feld>
            </div>

            {/* Termin-Details — der Titel ist der Titel DES TERMINS (was
                gemacht wird), nicht der Kunden-Titel. */}
            <Feld label="Titel des Termins" className="w-full shrink-0" hinweis="Was wird gemacht? z. B. Heizungswartung oder Kundenberatung.">
              <input className={eingabeKlasse} placeholder="Was wird gemacht?" value={titel} onChange={(e) => setTitel(e.target.value)} />
            </Feld>
            <div className="flex flex-wrap gap-4">
              <Feld label="Beginn" className="flex-1 min-w-0">
                <input type="datetime-local" className={eingabeKlasse} value={beginn} onChange={(e) => setBeginn(e.target.value)} />
              </Feld>
              <Feld label="Ende" className="flex-1 min-w-0">
                <input type="datetime-local" className={eingabeKlasse} value={ende} onChange={(e) => setEnde(e.target.value)} />
              </Feld>
            </div>
          </div>

          {/* Rechts: Live-Suchergebnis. Jedes Kontakt-Feld sucht live (wie im
              Kundenmodul — "Ziegelstr" in der Strasse zeigt alle Bewohner
              dieser Strasse, zusaetzlich "Müller" im Nachname grenzt ein).
              Klick uebernimmt den Kunden; kein Treffer => beim Speichern wird
              ein neuer Kunde angelegt. */}
          <div className="flex min-h-0 flex-col rounded-xl border border-line p-4">
            <p className="shrink-0 pb-2 text-2xs text-muted">
              {sucheAktiv ? "Suchergebnis — Klick zum Uebernehmen:" : "Suchergebnis — bei der Eingabe erscheint hier die Kundensuche."}
            </p>
            <div className="flex max-h-56 flex-col gap-1 overflow-y-auto sm:max-h-none sm:min-h-0 sm:flex-1">
              {ergebnisse.length > 0 ? (
                ergebnisse.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => kundeWaehlen(k)}
                    className="rounded-lg border border-line bg-surface px-3 py-2 text-left transition-colors hover:bg-surface-soft"
                  >
                    <span className="block truncate text-sm font-medium text-ink">
                      {[k.vorname, k.nachname].filter(Boolean).join(" ")}
                      {k.nummer ? ` (${k.nummer})` : ""}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {[k.strasse, k.hsnummer].filter(Boolean).join(" ")}
                      {k.plz || k.ort ? ` · ${[k.plz, k.ort].filter(Boolean).join(" ")}` : ""}
                      {k.telefon ? ` · ${k.telefon}` : ""}
                    </span>
                  </button>
                ))
              ) : sucheAktiv ? (
                <p className="px-1 py-1 text-sm text-muted">
                  Kein Kunde mit diesen Angaben — beim Speichern wird ein neuer Kunde angelegt.
                </p>
              ) : null}
            </div>
          </div>
        </div>

        {/* Unten: Beschreibung — direkt unter den Feldern (feste Hoehe statt
            starrer 30% einer erzwungenen Dialoghoehe). */}
        <Feld label="Beschreibung" className="shrink-0">
          <textarea className={cx(eingabeKlasse, "min-h-24 sm:h-40 resize-none")} value={beschreibung} onChange={(e) => setBeschreibung(e.target.value)} />
        </Feld>

        {/* Buttons */}
        <div className="flex shrink-0 justify-end gap-3">
          <Button variante="sekundaer" onClick={onSchliessen}>
            Abbrechen
          </Button>
          <Button lade={lade} onClick={speichern}>
            Speichern
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

