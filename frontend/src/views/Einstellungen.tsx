/**
 * Einstellungen — Akkordeon-Liste: alle Bereiche sind standardmaessig
 * eingeklappt und werden per Klick aufgeklappt.
 * EINE Wahrheit (v1.3.0): alle Werte liegen in der Datenbank, .env ist nur
 * einmaliger Seed bei der Installation.
 */
import { Abschnitt, FirmaForm, MitarbeiterListe, BulkForm, KiForm, DichteKontrolle, DemoKontrolle } from "./einstellungen/Formulare";
import { useEffect, useState } from "react";
import { FileText, RefreshCw, WifiOff } from "lucide-react";
import { api } from "../api";
import { datum, zeit } from "../format";
import { Button, Dialog, Skeleton, StatusPill, cx, useToast } from "../ui";
import type { AnsichtProps } from "./types";

export const downloadLinkKlasse =
  "rounded-xl border border-line bg-surface-soft px-3 py-1.5 text-sm font-medium";

export interface Firma {
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  telefon: string;
  email: string;
  steuer_nr: string;
  ust_id: string;
  bank: string;
  briefkopf_text: string;
  logo_ref: string;
  kleinunternehmer?: boolean;
}

export interface Hinweis {
  code: string;
  text: string;
  dringlichkeit: string;
}

/** Aufgelöste Ordnerpfade vom Server (wo liegen wirklich alle Dateien). */
export interface OrdnerPfade {
  wurzel: string;
  daten: string;
  datenbank: string;
  uploads: string;
  backups: string;
  rechnungen: string;
  drucksachen: string;
  logs: string;
  tmp: string;
}

/** Alle Module (manifest.name) fuer die Feature-Flags modul.<name>.aktiv. */
export const MODULE: ReadonlyArray<{ name: string; titel: string }> = [
  { name: "kunden", titel: "Kunden" },
  { name: "kontakte", titel: "Kontakte & Visitenkarten" },
  { name: "rechnung", titel: "Rechnungen & Angebote" },
  { name: "buchhaltung", titel: "Buchhaltung & Bank" },
  { name: "mahnwesen", titel: "Mahnwesen" },
  { name: "export", titel: "Export (Steuer)" },
  { name: "druck", titel: "Druck" },
  { name: "ki", titel: "KI-Assistent" },
  { name: "email", titel: "E-Mail-Assistent" },
  { name: "dashboard", titel: "Dashboard" },
  { name: "kassenbuch", titel: "Kassenbuch" },
  { name: "kasse", titel: "Kasse & TSE" },
  { name: "lager", titel: "Lager" },
  { name: "notizen", titel: "Notizen" },
  { name: "kalender", titel: "Kalender" },
];

export interface ElsterMeldedaten {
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

export interface AusfallZeitraum {
  id: number;
  ausfallBeginn: string;
  ausfallEnde: string | null;
  grund: string;
  meldung: string;
  anzahlBetroffeneVorgaenge: number;
  manuell: boolean;
  offen: boolean;
}

export default function Einstellungen({ admin, demoModus, onDemoWechsel }: AnsichtProps) {
  const toast = useToast();
  const [firma, setFirma] = useState<Firma | null>(null);
  const [einstellungen, setEinstellungen] = useState<Record<string, string>>({});
  const [hinweise, setHinweise] = useState<Hinweis[] | null>(null);
  const [ordnerPfade, setOrdnerPfade] = useState<OrdnerPfade | null>(null);
  const [laden, setLaden] = useState(true);
  const [speichernLaeuft, setSpeichernLaeuft] = useState(false);
  const [pruefeLaeuft, setPruefeLaeuft] = useState(false);

  const neuLaden = () => {
    setLaden(true);
    Promise.all([
      api<Firma>("/api/einstellungen/firma"),
      api<Record<string, string>>("/api/einstellungen"),
      api<Hinweis[] | { hinweise: Hinweis[] }>("/api/hinweise"),
      api<OrdnerPfade>("/api/einstellungen/ordner").catch(() => null),
    ])
      .then(([f, e, h, o]) => {
        setFirma(f);
        setEinstellungen(e);
        setHinweise(Array.isArray(h) ? h : h.hinweise ?? []);
        setOrdnerPfade(o);
      })
      .catch((err) => toast(err instanceof Error ? err.message : "Einstellungen konnten nicht geladen werden.", true))
      .finally(() => setLaden(false));
  };
  useEffect(neuLaden, [toast]);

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
    return <Skeleton anzahl={4} hoehe="h-12" />;
  }

  const hListe = hinweise ?? [];

  return (
    <div className="grid gap-3">
      {/* Firmendaten */}
      <Abschnitt titel="Firmendaten" untertitel="Name, Adresse, Bank, Briefkopf, Geschäftsform (Umsatzsteuer)">
        <FirmaForm firma={firma} admin={admin} laeuft={speichernLaeuft} onSpeichern={speichern} />
      </Abschnitt>

      {/* Mitarbeiter — ein Mitarbeiter, zwei Rollen */}
      <Abschnitt titel="Mitarbeiter" untertitel="Fachrolle: Büro/Verkauf oder Außendienst/Techniker (System-Rolle bleibt ADMIN/NUR_LESEN)">
        <MitarbeiterListe admin={admin} />
      </Abschnitt>

      {/* EVE — Externe VIP Emails (früher Mahnwesen + E-Mail-Teil) */}
      <Abschnitt titel="EVE — Externe VIP Emails" untertitel="Mahnanwalt, Steuerberater, Buchhaltungs-Whitelist">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            mahnanwalt_email: { label: "Mahnanwalt E-Mail", typ: "email" },
            steuerberater_email: { label: "Steuerberater E-Mail", typ: "email" },
            email_buchhaltung_whitelist: {
              label: "Buchhaltungs-Whitelist (kommagetrennte Absender-Adressen)",
              typ: "textflaeche",
            },
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Externe Absender: An den Mahnanwalt geht die Akte bei 'Fall für Anwalt'. Der Steuerberater bekommt den Kassenbuch-Monatsexport. Die Buchhaltungs-Whitelist entscheidet mit: Mails von diesen Absendern landen immer in der Buchhaltung-Kategorie (z. B. Bank, Steuerbüro)."
        />
      </Abschnitt>

      {/* Mahnwesen — Fristen & Textvorlagen */}
      <Abschnitt titel="Mahnwesen — Fristen & Textvorlagen" untertitel="Mahnfrist und Texte der Mahnstufen 1–3">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            mahnfrist_tage: { label: "Mahnfrist (Tagen)", typ: "zahl", min: 1, max: 365 },
            mahn_text_stufe_1: { label: "Textvorlage Stufe 1", typ: "textflaeche" },
            mahn_text_stufe_2: { label: "Textvorlage Stufe 2", typ: "textflaeche" },
            mahn_text_stufe_3: { label: "Textvorlage Stufe 3", typ: "textflaeche" },
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Platzhalter in den Texten: {firma}, {kunde}, {nummer}, {betrag}, {tage}, {frist_ab}. Beim Erzeugen einer Mahnung werden sie gerendert und auf der Mahnung eingefroren (GoBD)."
        />
      </Abschnitt>

      {/* Darstellung */}
      <Abschnitt titel="Darstellung" untertitel="Darstellungsdichte und Demo-Modus">
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-sm text-muted">Darstellungsdichte — gilt für dieses Gerät.</p>
            <div className="mt-2">
              <DichteKontrolle />
            </div>
          </div>
          <div className="border-t border-line pt-4">
            <DemoKontrolle
              admin={admin}
              demoModus={Boolean(demoModus)}
              onDemoWechsel={onDemoWechsel}
            />
          </div>
        </div>
      </Abschnitt>

      {/* Module (Feature-Flags modul.<name>.aktiv) */}
      <Abschnitt titel="Module" untertitel="Module ein- und ausschalten (Änderung wirkt nach Dienst-Neustart)">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={Object.fromEntries(
            MODULE.map((m) => [
              `modul.${m.name}.aktiv`,
              { label: m.titel, typ: "auswahl" as const, optionen: { "1": "An", "0": "Aus" } },
            ]),
          )}
          current={Object.fromEntries(
            MODULE.map((m) => [`modul.${m.name}.aktiv`, einstellungen[`modul.${m.name}.aktiv`] || "1"]),
          )}
          onSpeichern={bulkSpeichern}
          hinweis="Jedes Modul lässt sich komplett abschalten (verschwindet aus Menü und API). Änderung greift nach dem nächsten Neustart des Dienstes 'handwerkspro'."
        />
      </Abschnitt>

      {/* Druck & NAS */}
      <Abschnitt titel="Drucker & NAS" untertitel="Netzwerkdrucker, alle Ordner, CalDAV, Backups">
        {ordnerPfade && (
          <div className="mb-3 rounded-xl border border-line bg-surface-soft px-3 py-2 text-xs text-muted">
            <p className="mb-1 font-medium text-ink-soft">Alle Ordner liegen unter der Daten-Wurzel — ein Ordner, alles drin:</p>
            <p className="break-all">Wurzel: <span className="text-ink-soft">{ordnerPfade.wurzel}</span></p>
            <p className="break-all">Backups: {ordnerPfade.backups} · Rechnungen: {ordnerPfade.rechnungen} · Drucke: {ordnerPfade.drucksachen}</p>
            <p className="mt-1">Feld leer lassen = dieser Standard-Ordner wird automatisch benutzt.</p>
          </div>
        )}
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            drucker_adresse: {
              label: "Netzwerkdrucker (Auswahl)",
              typ: "auswahl",
              optionen: {
                "192.168.178.32": "Brother HL-L3210CW",
                "192.168.178.49": "Epson ET-4850",
                "": "PDF-Datei (kein Netzwerkdrucker)",
              },
              custom: true,
              customLabel: "Andere IP-Adresse…",
              placeholder: "IP oder IP:Port, z. B. 192.168.178.32",
            },
            drucker_url: {
              label: "Netzwerkdrucker per URL (Fallback)",
              placeholder: "leer = PDF-Datei-Ordner",
            },
            druck_ordner: "Ausgabeordner (PDF)",
            druck_ziel: "Druckziel-Name",
            rechnung_ordner: "Rechnungsordner (PDF)",
            nas_host: "NAS-Host",
            backup_dir: "Backup-Ordner",
            caldav_url: "CalDAV-URL",
            caldav_user: "CalDAV-Benutzer",
            caldav_pass: { label: "CalDAV-Passwort", typ: "passwort" },
            caldav_kalender: "CalDAV-Kalender (Ordnername auf dem NAS)",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Alle Drucke laufen über die Drucker-Auswahl oben (Netzwerkdrucker per Raw-TCP oder PDF-Datei). 'Drucker per URL' ist der Fallback und wird nur benutzt, wenn keine Auswahl gesetzt ist — die Auswahl hat Vorrang. Alle Ordner (Drucke, Rechnungen, Backups) liegen standardmäßig unter der Daten-Wurzel — oben angezeigt. Alle Werte liegen in der Datenbank."
        />
      </Abschnitt>

      {/* E-Mail */}
      <Abschnitt titel="E-Mail" untertitel="IMAP-/SMTP-Zugangsdaten">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            email_imap_host: "IMAP-Host",
            email_imap_user: { label: "IMAP-Benutzer", typ: "email" },
            email_imap_pass: { label: "IMAP-Passwort", typ: "passwort" },
            email_imap_ordner: "IMAP-Ordner (leer = Standard)",
            email_smtp_host: "SMTP-Host",
            email_smtp_user: { label: "SMTP-Benutzer", typ: "email" },
            email_smtp_pass: { label: "SMTP-Passwort", typ: "passwort" },
            email_smtp_port: { label: "SMTP-Port", typ: "zahl", min: 1, max: 65535 },
            email_smtp_secure: {
              label: "SMTP-Verschlüsselung",
              typ: "auswahl",
              optionen: { "0": "STARTTLS (Port 587)", "1": "SSL/TLS (Port 465)" },
            },
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="E-Mail-Assistent: echte Mails per IMAP abrufen und klassifizieren. Alle Werte liegen in der Datenbank (EINE Wahrheit). Externe Empfänger (Steuerberater, Mahnanwalt, Buchhaltung) stehen unter 'EVE — Externe VIP Emails'."
        />
      </Abschnitt>

      {/* Bank (Direktanbindung) */}
      <Abschnitt titel="Bank (Direktanbindung)" untertitel="FinTS/HBCI im PinTan-Verfahren">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            bank_url: "FinTS-URL",
            bank_blz: "Bankleitzahl",
            bank_user: "Bank-Benutzer",
            bank_pin: { label: "Bank-PIN", typ: "passwort" },
            bank_iban: "IBAN",
            bank_bic: "BIC",
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="PinTan-Verfahren. Die FinTS-URL findet man bei der Bank (z. B. Oldenburgische Landesbank, Sparkasse, Volksbank). Bei einem Bankwechsel: FinTS-URL, BLZ, Benutzer, PIN, IBAN und BIC hier austauschen — keine Quellcode-Änderung nötig. Alle Werte liegen in der Datenbank."
        />
      </Abschnitt>

      {/* Kasse & TSE (KassenSichV) */}
      <Abschnitt titel="Kasse & TSE (KassenSichV)" untertitel="TSE, EC-Terminal, ELSTER-Meldedaten, Kasse-System">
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
            tse_anbieter: {
              label: "TSE-Anbieter",
              typ: "auswahl",
              optionen: {
                stub: "Stub (Entwicklung/Test — nicht zertifiziert)",
                "swissbit-middleware": "Swissbit-Middleware (produktiv)",
              },
            },
            tse_middleware_url: { label: "TSE-Middleware-URL", placeholder: "z. B. 127.0.0.1:25252" },
            tse_client_id: "TSE-Client-ID = Seriennummer dieser Kasse",
            tse_guid: "TSE-GUID (Middleware-Authentifizierung)",
            kasse_seriennummer: "Kassen-System-Seriennummer (Meldung §146a Abs. 4 AO)",
            kasse_anschaffung_datum: { label: "Kassen-System: Anschaffung (§146a Abs. 4 AO)", typ: "datum" },
            kasse_ausserbetriebnahme_datum: {
              label: "Kassen-System: Außerbetriebnahme (leer = in Betrieb)",
              typ: "datum",
            },
            ec_terminal_anbieter: {
              label: "EC-Terminal-Anbieter",
              typ: "auswahl",
              optionen: {
                stub: "Stub (Entwicklung/Test)",
                zvt: "Verifone V660c — ZVT/TCP (produktiv)",
                "stub-fehler": "Stub — simulierter Fehler (Test)",
              },
            },
            ec_terminal_url: { label: "EC-Terminal-Adresse", placeholder: "z. B. 192.168.178.64:22000" },
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Hardware-TSE (z. B. Swissbit USB) macht die Kasse zertifiziert — sie arbeitet auch ohne Internet. Ohne Einrichtung läuft der Stub (Entwicklung/Test). Ein Fehler am EC-Terminal blockiert die Kasse nicht (Offline-Fallback mit manuelle EC-Erfassung); nur ein TSE-Fehler tut das."
        />
      </Abschnitt>

      {/* Rechnung & Angebote */}
      <Abschnitt titel="Rechnung & Angebote" untertitel="Präfixe, Stundensatz, USt-Satz, Zahlungsziel">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            praefix_rechnung: "Rechnungs-Präfix",
            praefix_angebot: "Angebots-Präfix",
            praefix_gutschrift: "Gutschriften-Präfix",
            stundensatz: { label: "Stundensatz (€)", typ: "zahl", min: 0, max: 10000 },
            ust_satz: { label: "USt-Satz (%) — Standard für Rechnungen und Kasse", typ: "zahl", min: 0, max: 100 },
            faelligkeit_tage: { label: "Zahlungsziel (Tagen)", typ: "zahl", min: 1, max: 365 },
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Der Stundensatz wird gebraucht, wenn gebuchte Zeiten aus der Zeiterfassung in Rechnung bzw. Angebot übernommen werden. Der USt-Satz ist der Standard für neue Kassen-Zeilen (19/7/5/0)."
        />
      </Abschnitt>

      {/* Karte & Foto-Text */}
      <Abschnitt titel="Karte & Foto-Text" untertitel="Google-Maps-Key und OCR für Visitenkarten">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            google_maps_key: {
              label: "Google-Maps-API-Key (Street-View-Karte im Kunden-Modul)",
              typ: "passwort",
            },
            ocr_modus: {
              label: "OCR-Modus für Visitenkarten-Fotos",
              typ: "auswahl",
              optionen: { aus: "Aus (Knopf in den Kontakten aus)", lokal: "Lokal (tesseract.js auf dem Server)" },
            },
          }}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
          hinweis="Ohne Google-Key zeigt die Kundenkarte OpenStreetMap (keylos, mit Marker). OCR liest den Text von Visitkarten-Fotos lokal auf dem Server."
        />
      </Abschnitt>

      {/* Export für den Steuerberater */}
      <Abschnitt titel="Export für den Steuerberater" untertitel="Steuer-CSV, DATEV-CSV, EÜR-CSV und Konten-Zuordnung">
        <div className="flex flex-wrap gap-2">
          <a href="/api/export/steuer" className={downloadLinkKlasse}>Steuer-CSV</a>
          <a href="/api/export/datev" className={downloadLinkKlasse}>DATEV-CSV</a>
          <a href="/api/export/euer" className={downloadLinkKlasse}>EÜR-CSV</a>
        </div>
        <p className="mt-2 text-xs text-muted">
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

      {/* KI */}
      <Abschnitt titel="Qwen4" untertitel="KI-Provider, Modell, Base-URL und API-Key">
        <KiForm
          admin={admin}
          laeuft={speichernLaeuft}
          current={einstellungen}
          onSpeichern={bulkSpeichern}
        />
      </Abschnitt>

      {/* Erinnerung + Hinweise */}
      <Abschnitt titel="Erinnerungs-Loop" untertitel="Warnfristen und Auto-Mahnung, aktuelle Hinweise">
        <BulkForm
          admin={admin}
          laeuft={speichernLaeuft}
          werte={{
            erinnerung_rechnung_luecke_tage: { label: "Rechnungslücke-Warnung ab (Tagen)", typ: "zahl", min: 0, max: 365 },
            erinnerung_zuordnung_tage: { label: "Zuordnung-Warnung ab (Tagen)", typ: "zahl", min: 0, max: 365 },
            erinnerung_backup_tage: { label: "Backup-Alt-Warnung ab (Tagen)", typ: "zahl", min: 0, max: 365 },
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
          <h3 className="flex-1 text-sm font-semibold">Aktuelle Hinweise</h3>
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
            <p className="rounded-xl bg-success-soft px-3 py-2 text-sm text-success">Keine Hinweise — alles im grünen Bereich.</p>
          ) : (
            hListe.map((h) => (
              <div
                key={h.code}
                className={cx(
                  "rounded-xl border px-3 py-2 text-sm",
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
            <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-2xs text-muted">Systemart</dt>
                <dd className="text-ink">{elster.systemart}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-2xs text-muted">Anzahl Systeme</dt>
                <dd className="text-ink tabular-nums">{elster.anzahlSysteme}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-2xs text-muted">Kassen-Seriennummer</dt>
                <dd className="text-ink">{elster.kassenSeriennummer}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-2xs text-muted">TSE</dt>
                <dd className="text-ink">
                  {elster.tseAnbieter}
                  {elster.tseZertifiziert ? " (zertifiziert)" : " (nicht zertifiziert)"}
                </dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2 sm:col-span-2">
                <dt className="text-2xs text-muted">TSE-Seriennummer</dt>
                <dd className="text-ink">{elster.tseSeriennummer}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-2xs text-muted">Anschaffung</dt>
                <dd className="text-ink">{elster.anschaffungDatum}</dd>
              </div>
              <div className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                <dt className="text-2xs text-muted">Außerbetriebnahme</dt>
                <dd className="text-ink">{elster.ausserbetriebnahmeDatum}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-muted">{elster.hinweis}</p>
          </>
        ) : (
          <p className="text-sm text-muted">Keine Meldedaten vorhanden.</p>
        )}
      </Dialog>

      {/* TSE-Ausfall-Zeiträume (BMF-Vorgaben) — Mini-Knopf im TSE-Feld */}
      <Dialog offen={ausfallOffen} onSchliessen={() => setAusfallOffen(false)} titel="TSE-Ausfall-Zeiträume">
        {ausfallLade ? (
          <Skeleton anzahl={2} hoehe="h-12" />
        ) : ausfallZeiträume.length === 0 ? (
          <p className="text-sm text-muted">Keine Ausfall-Zeiträume dokumentiert.</p>
        ) : (
          <>
            <p className="text-sm text-muted">
              Zeiträume, in denen die TSE nicht erreichbar war — dokumentiert nach BMF-Vorgaben
              (GoBD: kein Löschen).
            </p>
            <ul className="mt-3 space-y-2">
              {ausfallZeiträume.map((z) => (
                <li key={z.id} className="rounded-xl border border-line bg-surface-soft px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-ink tabular-nums">
                      {datum(z.ausfallBeginn)} {zeit(z.ausfallBeginn)}
                      {z.offen ? " — laufend" : ` bis ${datum(z.ausfallEnde)} ${zeit(z.ausfallEnde)}`}
                    </span>
                    <StatusPill status={z.offen ? "OFFEN" : "ABGESCHLOSSEN"} />
                  </div>
                  <p className="mt-1 text-xs text-muted">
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

/** Einklappbarer Abschnitt: standardmaessig zu (listenartig), Klick klappt auf. */
