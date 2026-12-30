/** Einstellungen — Firmendaten, Druck/NAS, E-Mail, KI, Erinnerung + Hinweise + Design. */
import { useEffect, useState } from "react";
import { Check, FileText, RefreshCw, WifiOff } from "lucide-react";
import { api } from "../api";
import { datum, zeit } from "../format";
import {
  Button,
  Dialog,
  Feld,
  Skeleton,
  StatusPill,
  cx,
  eingabeKlasse,
  Segmented,
  useToast,
} from "../ui";
import type { AnsichtProps } from "./types";

const downloadLinkKlasse =
  "rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-[12.5px] font-medium";

interface Firma {
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  telefon: string;
  email: string;
  steuer_nr: string;
  ust_id: string;
  bank: string;
  kleinunternehmer?: boolean;
}

interface Hinweis {
  code: string;
  text: string;
  dringlichkeit: string;
}

interface ElsterMeldedaten {
  systemart: string;
  anzahlSysteme: number;
  kassenSeriennummer: string;
  tseAnbieter: string;
  tseSeriennummer: string;
  tseZertifiziert: boolean;
  anschaffungDatum: string;
  ausserbetriebnahmeDatum: string;
  hinweis: string;
}

interface AusfallZeitraum {
  id: number;
  ausfallBeginn: string;
  ausfallEnde: string | null;
  grund: string;
  meldung: string;
  anzahlBetroffeneVorgaenge: number;
  manuell: boolean;
  offen: boolean;
}

export default function Einstellungen({ admin }: AnsichtProps) {
  const toast = useToast();
  const [firma, setFirma] = useState<Firma | null>(null);
  const [einstellungen, setEinstellungen] = useState<Record<string, string>>({});
  const [hinweise, setHinweise] = useState<Hinweis[] | null>(null);
  const [laden, setLaden] = useState(true);
  const [speichernLaeuft, setSpeichernLaeuft] = useState(false);
  const [pruefeLaeuft, setPruefeLaeuft] = useState(false);

  const neuLaden = () => {
    setLaden(true);
    Promise.all([
      api<Firma>("/api/einstellungen/firma"),
      api<Record<string, string>>("/api/einstellungen"),
      api<Hinweis[] | { hinweise: Hinweis[] }>("/api/hinweise"),
    ])
      .then(([f, e, h]) => {
        setFirma(f);
        setEinstellungen(e);
        setHinweise(Array.isArray(h) ? h : h.hinweise ?? []);
      })
      .catch((err) => toast(err instanceof Error ? err.message : "Einstellungen konnten nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, []);

  const speichern = async (payload: Record<string, unknown>, meldung: string) => {
    setSpeichernLaeuft(true);
    try {
      await api("/api/einstellungen/firma", "PUT", payload);
      toast(meldung);
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Speichern fehlgeschlagen.", true);
    } finally {
      setSpeichernLaeuft(false);
    }
  };

  const bulkSpeichern = async (werte: Record<string, string>) => {
    setSpeichernLaeuft(true);
    try {
      await api("/api/einstellungen/bulk", "PUT", { werte });
      toast("Gespeichert.");
      neuLaden();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Speichern fehlgeschlagen.", true);
    } finally {
      setSpeichernLaeuft(false);
    }
  };

  // ELSTER-Meldedaten + TSE-Ausfall-Zeiträume: Mini-Knöpfe im TSE-Feld, Daten bei Bedarf.
  const [elsterOffen, setElsterOffen] = useState(false);
  const [elster, setElster] = useState<ElsterMeldedaten | null>(null);
  const [elsterLade, setElsterLade] = useState(false);
  const [ausfallOffen, setAusfallOffen] = useState(false);
  const [ausfallZeiträume, setAusfallZeiträume] = useState<AusfallZeitraum[]>([]);
  const [ausfallLade, setAusfallLade] = useState(false);

  const oeffneElsterDialog = () => {
    setElsterOffen(true);
    setElsterLade(true);
    api<ElsterMeldedaten>("/api/kasse/elster-meldedaten")
      .then(setElster)
      .catch((e) => toast(e instanceof Error ? e.message : "ELSTER-Meldedaten fehlgeschlagen.", true))
      .finally(() => setElsterLade(false));
  };

  const oeffneAusfallDialog = () => {
    setAusfallOffen(true);
    setAusfallLade(true);
    api<AusfallZeitraum[]>("/api/kasse/ausfall/zeiträume")
      .then(setAusfallZeiträume)
      .catch((e) => toast(e instanceof Error ? e.message : "Ausfall-Zeiträume fehlgeschlagen.", true))
      .finally(() => setAusfallLade(false));
  };

  if (laden || !firma) {
    return <Skeleton anzahl={3} hoehe="h-32" />;
  }

  const hListe = hinweise ?? [];

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {/* Firmendaten */}
      <Abschnitt titel="Firmendaten">
        <FirmaForm firma={firma} admin={admin} laeuft={speichernLaeuft} onSpeichern={speichern} />
      </Abschnitt>

      {/* Darstellung */}
      <Abschnitt titel="Darstellung">
        <p className="text-[12.5px] text-muted">Gilt für dieses Gerät.</p>
        <div className="mt-3 flex flex-col gap-3">
          <DichteKontrolle />
        </div>
      </Abschnitt>

      {/* Druck & NAS */}
      <Abschnitt titel="Drucker & NAS">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            druck_ordner: "Ausgabeordner (PDF)",
            drucker_adresse: {
              label: "Netzwerkdrucker (Auswahl)",
              optionen: {
                "192.168.178.32": "Brother HL-L3210CW",
                "192.168.178.49": "Epson ET-4850",
                "": "PDF-Datei (kein Netzwerkdrucker)",
              },
              custom: true,
            },
            drucker_url: "Netzwerkdrucker — PDF-POST an diese URL (leer = PDF-Datei)",
            druck_ziel: "Druckziel-Name",
            rechnung_ordner: "Rechnungsordner (PDF)",
            nas_host: "NAS-Host",
            backup_dir: "Backup-Ordner",
            caldav_url: "CalDAV-URL",
            caldav_user: "CalDAV-Benutzer",
            caldav_pass: "CalDAV-Passwort",
            caldav_kalender: "CalDAV-Kalender (Ordnername auf dem NAS)",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Drucker oben auswählen (Brother / Epson / PDF-Datei) — gilt fuer alle Drucke. Kalender-NAS-Sync (CalDAV): Werte direkt hier eintippen — keine .env nötig."
        />
      </Abschnitt>

      {/* E-Mail */}
      <Abschnitt titel="E-Mail">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            email_imap_host: "IMAP-Host",
            email_imap_user: "IMAP-Benutzer",
            email_imap_pass: "IMAP-Passwort",
            email_imap_ordner: "IMAP-Ordner (leer = Standard)",
            email_smtp_host: "SMTP-Host",
            email_smtp_user: "SMTP-Benutzer",
            email_smtp_pass: "SMTP-Passwort",
            email_smtp_port: "SMTP-Port (z. B. 465 oder 587)",
            email_smtp_secure: {
              label: "SMTP-Verschuesselung",
              optionen: { "0": "STARTTLS (Port 587)", "1": "SSL/TLS (Port 465)" },
            },
            steuerberater_email: "Steuerberater E-Mail",
            email_buchhaltung_whitelist: "Buchhaltungs-Whitelist (kommagetrennte Absender-Adressen)",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Zugangsdaten direkt hier eintippen — keine .env nötig. Die Steuerberater-Adresse bekommt den Kassenbuch-Monatsexport. Die Buchhaltungs-Whitelist entscheidet mit: Mails von diesen Absendern landen immer in der Buchhaltung-Kategorie (z. B. Bank, Steuerbuero)."
        />
      </Abschnitt>

      {/* Bank (Direktanbindung) */}
      <Abschnitt titel="Bank (Direktanbindung)">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            bank_url: "FinTS-URL",
            bank_blz: "Bankleitzahl",
            bank_user: "Bank-Benutzer",
            bank_pin: "Bank-PIN",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="PinTan-Verfahren. Die FinTS-URL findet man bei der Bank (z. B. Sparkasse/Volksbank); die PIN kann auch als BANK_PIN in .env stehen — wie bei Mail und KI."
        />
      </Abschnitt>

      {/* Kasse & TSE (KassenSichV) */}
      <Abschnitt titel="Kasse & TSE (KassenSichV)">
        <div className="mb-3 flex flex-wrap gap-2">
          <Button icon={FileText} onClick={oeffneElsterDialog} variante="sekundaer">
            ELSTER-Meldedaten
          </Button>
          <Button icon={WifiOff} onClick={oeffneAusfallDialog} variante="sekundaer">
            TSE-Ausfall-Zeiträume
          </Button>
        </div>
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            tse_anbieter: "TSE-Anbieter — stub = Entwicklung/Test (nicht zertifiziert), swissbit-middleware = produktiv",
            tse_middleware_url: "TSE-Middleware-URL (z. B. 127.0.0.1:25252)",
            tse_client_id: "TSE-Client-ID = Seriennummer dieser Kasse",
            tse_guid: "TSE-GUID (Middleware-Authentifizierung)",
            kasse_seriennummer: "Kassen-System-Seriennummer (Meldung §146a Abs. 4 AO)",
            kasse_anschaffung_datum: "Kassen-System: Anschaffung (JJJJ-MM-TT, §146a Abs. 4 AO)",
            kasse_ausserbetriebnahme_datum: "Kassen-System: Außerbetriebnahme (JJJJ-MM-TT, leer = in Betrieb)",
            ec_terminal_anbieter: "EC-Terminal-Anbieter — stub = Entwicklung/Test",
            ec_terminal_url: "EC-Terminal-Adresse",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Hardware-TSE (z. B. Swissbit USB) macht die Kasse zertifiziert — sie arbeitet auch ohne Internet. Ohne Einrichtung laeuft der Stub (Entwicklung/Test)."
        />
      </Abschnitt>

      {/* Rechnung & Angebote */}
      <Abschnitt titel="Rechnung & Angebote">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            praefix_rechnung: "Rechnungs-Präfix",
            praefix_angebot: "Angebots-Präfix",
            stundensatz: "Stundensatz (€)",
            ust_satz: "USt-Satz (%) — Standard für Rechnungen und Kasse",
            faelligkeit_tage: "Zahlungsziel (Tagen)",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Der Stundensatz wird gebraucht, wenn gebuchte Zeiten aus der Zeiterfassung in Rechnung bzw. Angebot übernommen werden. Der USt-Satz ist der Standard fuer neue Kassen-Zeilen (19/7/5/0)."
        />
      </Abschnitt>

      {/* Karte & Foto-Text (AUSBAU-PLAN 2.4 + 3.3) */}
      <Abschnitt titel="Karte & Foto-Text">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            google_maps_key: "Google-Maps-API-Key (Street-View-Karte im Kunden-Modul)",
            ocr_modus: "OCR-Modus fuer Visitenkarten-Fotos (aus | lokal)",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Ohne Google-Key zeigt die Kundenkarte OpenStreetMap (keylos, mit Marker). OCR liest den Text von Visitkarten-Fotos lokal auf dem Server (tesseract.js); der Wert aus schaltet den OCR-Knopf in den Kontakten ab."
        />
      </Abschnitt>

      {/* Export für den Steuerberater (REVIEW-MEMO-0.16.0 Phase 3) */}
      <Abschnitt titel="Export für den Steuerberater">
        <div className="flex flex-wrap gap-2">
          <a href="/api/export/steuer" className={downloadLinkKlasse}>Steuer-CSV</a>
          <a href="/api/export/datev" className={downloadLinkKlasse}>DATEV-CSV</a>
          <a href="/api/export/euer" className={downloadLinkKlasse}>EÜR-CSV</a>
        </div>
        <p className="mt-2 text-[12px] text-muted">
          Steuer-CSV: USt-Zusammenfassung + Rechnungsdetail. DATEV-CSV: Buchungssätze mit
          Kontenzuordnung — in DATEV einmalig als Importvorlage zuordnen. EÜR-CSV:
          Einnahmen/Ausgaben je Monat nach Zu-/Ausfluss-Prinzip aus den importierten
          Konto-Umsätzen (leer, solange keine Umsätze importiert wurden).
        </p>
        <div className="mt-3">
          <BulkForm
            admin={admin}
            laeuft={speichernLaeuft}
            werte={{
              datev_erloeskonto: "Erlöskonto",
              datev_ust_key_19: "DATEV-Key USt 19 %",
              datev_ust_key_7: "DATEV-Key USt 7 %",
              datev_ust_key_5: "DATEV-Key USt 5 %",
            }}
            current={einstellungen}
            onSpeichern={bulkSpeichern}
            hinweis="Konten und DATEV-Steuerkeys für den DATEV-Export. Vorschläge: 8400 / 3421 / 3422 / 3423 — im DATEV-Import-Mapping anpassbar."
          />
        </div>
      </Abschnitt>

      {/* Mahnwesen */}
      <Abschnitt titel="Mahnwesen">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            mahnanwalt_email: "Mahnanwalt E-Mail",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="An diese Adresse geht die Akte, wenn im Mahnwesen 'Fall für Anwalt' geschickt wird."
        />
      </Abschnitt>

      {/* KI */}
      <Abschnitt titel="QWen4">
        <KiForm
          admin={admin}
          laeuft={speichernLaeuft}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
        />
      </Abschnitt>

      {/* Erinnerung + Hinweise */}
      <Abschnitt titel="Erinnerungs-Loop">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            erinnerung_rechnung_luecke_tage: "Rechnungslücke-Warnung ab (Tagen)",
            erinnerung_zuordnung_tage: "Zuordnung-Warnung ab (Tagen)",
            erinnerung_backup_tage: "Backup-Alt-Warnung ab (Tagen)",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          extra={{
            name: "erinnerung_mahn_auto",
            label: "Auto-Mahnung bei Überfälligkeit",
            type: "bool" as const,
          }}
        />
        <div className="mt-4 flex items-center gap-2">
          <h3 className="flex-1 text-[13px] font-semibold">Aktuelle Hinweise</h3>
          {admin && (
            <Button
              klein
              variante="sekundaer"
              icon={RefreshCw}
              lade={pruefeLaeuft}
              onClick={async () => {
                setPruefeLaeuft(true);
                try {
                  await api("/api/hinweise/pruefen", "POST");
                  toast("Hinweise geprüft.");
                  neuLaden();
                } catch (e) {
                  toast(e instanceof Error ? e.message : "Prüfen fehlgeschlagen.", true);
                } finally {
                  setPruefeLaeuft(false);
                }
              }}
            >
              Jetzt prüfen
            </Button>
          )}
        </div>
        <div className="mt-2 flex flex-col gap-2">
          {hListe.length === 0 ? (
            <p className="rounded-xl bg-success-soft px-3 py-2 text-[12.5px] text-success">Keine Hinweise — alles im grünen Bereich.</p>
          ) : (
            hListe.map((h) => (
              <div
                key={h.code}
                className={cx(
                  "rounded-xl border px-3 py-2 text-[12.5px]",
                  h.dringlichkeit === "HOCH"
                    ? "border-danger/40 bg-danger-soft text-danger"
                    : h.dringlichkeit === "MITTEL"
                      ? "border-amber/40 bg-amber-soft text-amber"
                      : "border-line bg-surface-soft text-ink-soft",
                )}
              >
                <span className="font-semibold">{h.code}</span> — {h.text}
              </div>
            ))
          )}
        </div>
      </Abschnitt>

      {/* ELSTER-Meldedaten (§ 146a Abs. 4 AO) — Mini-Knopf im TSE-Feld */}
      <Dialog offen={elsterOffen} onSchliessen={() => setElsterOffen(false)} titel="ELSTER-Meldedaten">
        {elsterLade ? (
          <Skeleton anzahl={2} hoehe="h-12" />
        ) : elster ? (
          <>
            <dl className="grid grid-cols-1 gap-2 text-[13px] sm:grid-cols-2">
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-[11px] text-muted">Systemart</dt>
                <dd className="text-ink">{elster.systemart}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-[11px] text-muted">Anzahl Systeme</dt>
                <dd className="text-ink tabular-nums">{elster.anzahlSysteme}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-[11px] text-muted">Kassen-Seriennummer</dt>
                <dd className="text-ink">{elster.kassenSeriennummer}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-[11px] text-muted">TSE</dt>
                <dd className="text-ink">
                  {elster.tseAnbieter}
                  {elster.tseZertifiziert ? " (zertifiziert)" : " (nicht zertifiziert)"}
                </dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2 sm:col-span-2">
                <dt className="text-[11px] text-muted">TSE-Seriennummer</dt>
                <dd className="text-ink">{elster.tseSeriennummer}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-[11px] text-muted">Anschaffung</dt>
                <dd className="text-ink">{elster.anschaffungDatum}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-[11px] text-muted">Außerbetriebnahme</dt>
                <dd className="text-ink">{elster.ausserbetriebnahmeDatum}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[12px] text-muted">{elster.hinweis}</p>
          </>
        ) : (
          <p className="text-[13px] text-muted">Keine Meldedaten vorhanden.</p>
        )}
      </Dialog>

      {/* TSE-Ausfall-Zeiträume (BMF-Vorgaben) — Mini-Knopf im TSE-Feld */}
      <Dialog offen={ausfallOffen} onSchliessen={() => setAusfallOffen(false)} titel="TSE-Ausfall-Zeiträume">
        {ausfallLade ? (
          <Skeleton anzahl={2} hoehe="h-12" />
        ) : ausfallZeiträume.length === 0 ? (
          <p className="text-[13px] text-muted">Keine Ausfall-Zeiträume dokumentiert.</p>
        ) : (
          <>
            <p className="text-[13px] text-muted">
              Zeiträume, in denen die TSE nicht erreichbar war — dokumentiert nach BMF-Vorgaben
              (GoBD: kein Löschen).
            </p>
            <ul className="mt-3 space-y-2">
              {ausfallZeiträume.map((z) => (
                <li key={z.id} className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] text-ink tabular-nums">
                      {datum(z.ausfallBeginn)} {zeit(z.ausfallBeginn)}
                      {z.offen ? " — laufend" : ` bis ${datum(z.ausfallEnde)} ${zeit(z.ausfallEnde)}`}
                    </span>
                    <StatusPill status={z.offen ? "OFFEN" : "ABGESCHLOSSEN"} />
                  </div>
                  <p className="mt-1 text-[12px] text-muted">
                    {z.anzahlBetroffeneVorgaenge} betroffene Vorgänge
                    {z.meldung ? ` — ${z.meldung}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          </>
        )}
      </Dialog>
    </div>
  );
}

function Abschnitt({ titel, children }: { titel: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4 shadow-card">
      <h2 className="mb-3 text-[15px] font-semibold tracking-tight">{titel}</h2>
      {children}
    </section>
  );
}

function FirmaForm({
  firma,
  admin,
  laeuft,
  onSpeichern,
}: {
  firma: Firma;
  admin: boolean;
  laeuft: boolean;
  onSpeichern: (p: Record<string, unknown>, m: string) => void;
}) {
  const [felder, setFelder] = useState<Record<string, string>>({
    ...firma,
    kleinunternehmer: firma.kleinunternehmer ? "1" : "0",
  });
  useEffect(
    () => setFelder({ ...firma, kleinunternehmer: firma.kleinunternehmer ? "1" : "0" }),
    [firma],
  );
  const setzen = (k: string, v: string) => setFelder((f) => ({ ...f, [k]: v }));

  return (
    <form
      className="grid grid-cols-2 gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSpeichern({ ...felder, kleinunternehmer: felder.kleinunternehmer === "1" }, "Firmendaten gespeichert.");
      }}
    >
      <Feld label="Name"><input className={eingabeKlasse} value={felder.name ?? ""} onChange={(e) => setzen("name", e.target.value)} /></Feld>
      <Feld label="Straße"><input className={eingabeKlasse} value={felder.strasse ?? ""} onChange={(e) => setzen("strasse", e.target.value)} /></Feld>
      <Feld label="PLZ"><input className={eingabeKlasse} value={felder.plz ?? ""} onChange={(e) => setzen("plz", e.target.value)} /></Feld>
      <Feld label="Ort"><input className={eingabeKlasse} value={felder.ort ?? ""} onChange={(e) => setzen("ort", e.target.value)} /></Feld>
      <Feld label="Telefon"><input className={eingabeKlasse} value={felder.telefon ?? ""} onChange={(e) => setzen("telefon", e.target.value)} /></Feld>
      <Feld label="E-Mail"><input className={eingabeKlasse} value={felder.email ?? ""} onChange={(e) => setzen("email", e.target.value)} /></Feld>
      <Feld label="Steuer-Nr."><input className={eingabeKlasse} value={felder.steuer_nr ?? ""} onChange={(e) => setzen("steuer_nr", e.target.value)} /></Feld>
      <Feld label="USt-IdNr."><input className={eingabeKlasse} value={felder.ust_id ?? ""} onChange={(e) => setzen("ust_id", e.target.value)} /></Feld>
      <label className="col-span-2 flex items-center gap-2 text-[13px] text-muted">
        <input
          type="checkbox"
          className="accent-[color:var(--accent)]"
          checked={felder.kleinunternehmer === "1"}
          onChange={(e) => setzen("kleinunternehmer", e.target.checked ? "1" : "0")}
        />
        Kleinunternehmer (§ 19 UStG) — Rechnungen ohne Umsatzsteuer ausstellen
      </label>
      <div className="col-span-2 flex items-end justify-end gap-2">
        {admin ? (
          <Button type="submit" lade={laeuft} icon={Check}>Speichern</Button>
        ) : (
          <span className="text-[12px] text-muted">Nur Admin kann ändern.</span>
        )}
      </div>
    </form>
  );
}

function BulkForm({
  admin,
  laeuft,
  werte,
  current,
  onSpeichern,
  hinweis,
  extra,
}: {
  admin: boolean;
  laeuft: boolean;
  werte: Record<string, string | { label: string; optionen: Record<string, string>; custom?: boolean }>;
  current: Record<string, string>;
  onSpeichern: (w: Record<string, string>) => void;
  hinweis?: string;
  extra?: { name: string; label: string; type: "bool" };
}) {
  const [felder, setFelder] = useState<Record<string, string>>({});
  // Felder, deren Select-Wert "Andere Adresse…" ist (dann wird ein Textfeld gezeigt).
  const [manuell, setManuell] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const f: Record<string, string> = {};
    for (const k of Object.keys(werte)) f[k] = current[k] ?? "";
    if (extra) f[extra.name] = extra.type === "bool" ? (current[extra.name] === "0" ? "0" : "1") : current[extra.name] ?? "";
    setFelder(f);
    setManuell({});
  }, [current, werte, extra]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <form
      className="grid grid-cols-2 gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSpeichern(felder);
      }}
    >
      {Object.entries(werte).map(([name, def]) => {
        if (typeof def === "string") {
          return (
            <Feld key={name} label={def}>
              <input className={eingabeKlasse} value={felder[name] ?? ""} onChange={(e) => setFelder((f) => ({ ...f, [name]: e.target.value }))} />
            </Feld>
          );
        }
        const istManuell = !!manuell[name];
        const optionen = Object.entries(def.optionen);
        const kenntWert = optionen.some(([w]) => w === (felder[name] ?? ""));
        const zeigeManuell = istManuell || !kenntWert;
        return (
          <Feld key={name} label={def.label}>
            <select
              className={eingabeKlasse}
              value={zeigeManuell ? "__manuell__" : felder[name]}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "__manuell__") {
                  setManuell((m) => ({ ...m, [name]: true }));
                } else {
                  setManuell((m) => ({ ...m, [name]: false }));
                  setFelder((f) => ({ ...f, [name]: v }));
                }
              }}
            >
              {optionen.map(([wert, titel]) => (
                <option key={wert} value={wert}>
                  {titel}
                </option>
              ))}
              {def.custom && <option value="__manuell__">Andere Adresse…</option>}
            </select>
            {zeigeManuell && (
              <input
                className={cx(eingabeKlasse, "mt-2")}
                value={felder[name] ?? ""}
                placeholder="IP oder IP:Port, z. B. 192.168.178.32"
                onChange={(e) => setFelder((f) => ({ ...f, [name]: e.target.value }))}
              />
            )}
          </Feld>
        );
      })}
      {extra && (
        <Feld label={extra.label}>
          <select className={eingabeKlasse} value={felder[extra.name] ?? "1"} onChange={(e) => setFelder((f) => ({ ...f, [extra.name]: e.target.value }))}>
            <option value="1">An</option>
            <option value="0">Aus</option>
          </select>
        </Feld>
      )}
      <div className="col-span-2 flex items-end justify-end gap-2">
        {hinweis ? <p className="flex-1 text-[11.5px] text-muted">{hinweis}</p> : <span className="flex-1" />}
        {admin ? (
          <Button type="submit" lade={laeuft} icon={Check}>Speichern</Button>
        ) : (
          <span className="text-[12px] text-muted">Nur Admin kann ändern.</span>
        )}
      </div>
    </form>
  );
}

function KiForm({
  admin,
  laeuft,
  current,
  onSpeichern,
}: {
  admin: boolean;
  laeuft: boolean;
  current: Record<string, string>;
  onSpeichern: (w: Record<string, string>) => void;
}) {
  const [felder, setFelder] = useState<Record<string, string>>({});
  useEffect(
    () =>
      setFelder({
        ki_provider: current.ki_provider ?? "",
        ki_base_url: current.ki_base_url ?? "",
        ki_model: current.ki_model ?? "",
        ki_api_key: current.ki_api_key ?? "",
      }),
    [current],
  );
  return (
    <form
      className="grid grid-cols-2 gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSpeichern(felder);
      }}
    >
      <Feld label="Provider">
        <select className={eingabeKlasse} value={felder.ki_provider ?? ""} onChange={(e) => setFelder((f) => ({ ...f, ki_provider: e.target.value }))}>
          <option value="">Umgebung / Auto (.env)</option>
          <option value="ollama">Ollama (lokal)</option>
          <option value="openai">OpenAI-kompatibel</option>
        </select>
      </Feld>
      <Feld label="Modell"><input className={eingabeKlasse} value={felder.ki_model ?? ""} onChange={(e) => setFelder((f) => ({ ...f, ki_model: e.target.value }))} placeholder="z. B. qwen3.5:4b" /></Feld>
      <div className="col-span-2">
        <Feld label="Base-URL"><input className={eingabeKlasse} value={felder.ki_base_url ?? ""} onChange={(e) => setFelder((f) => ({ ...f, ki_base_url: e.target.value }))} placeholder="z. B. http://nas.local:11434/v1" /></Feld>
      </div>
      <div className="col-span-2">
        <Feld label="API-Key"><input className={eingabeKlasse} value={felder.ki_api_key ?? ""} onChange={(e) => setFelder((f) => ({ ...f, ki_api_key: e.target.value }))} placeholder="schlüssel hier eintippen" /></Feld>
      </div>
      <div className="col-span-2 flex items-end justify-end gap-2">
        <p className="flex-1 text-[11.5px] text-muted">Alle Werte direkt hier speichern — keine .env nötig.</p>
        {admin ? <Button type="submit" lade={laeuft} icon={Check}>Speichern</Button> : <span className="text-[12px] text-muted">Nur Admin kann ändern.</span>}
      </div>
    </form>
  );
}

function DichteKontrolle() {
  const [dichte, setDichte] = useState<string>(() => document.documentElement.getAttribute("data-density") === "kompakt" ? "kompakt" : "normal");
  return (
    <div className="flex items-center gap-3">
      <span className="flex-1 text-[13px]">Darstellungsdichte</span>
      <Segmented
        wert={dichte}
        ariaLabel="Darstellungsdichte"
        optionen={[
          { wert: "normal", titel: "Komfortabel" },
          { wert: "kompakt", titel: "Kompakt" },
        ]}
        onWaehle={(w) => {
          setDichte(w);
          document.documentElement.setAttribute("data-density", w);
          localStorage.setItem("hp-dichte", w);
        }}
      />
    </div>
  );
}