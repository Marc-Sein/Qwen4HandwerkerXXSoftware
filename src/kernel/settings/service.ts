/**
 * Kernel — Einstellungen & Firmendaten (Plan Kap. 3.1 & 4.8, Schritt 12.1.6).
 * Firmendaten: genau eine Zeile (Briefkopf-Grundlagen).
 * Einstellungen: Key/Value mit Defaults (Rechnungspräfix, Fälligkeit, Modul-Flags).
 */
import type { Db } from "../db/driver.js";
import { placeholders, nowIso } from "../db/driver.js";

export interface Firmendaten {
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
  /** Kleinunternehmer nach § 19 UStG: Rechnung ohne USt-Ausweisung. */
  kleinunternehmer?: boolean;
}

/** Zeilenform der Tabelle: kleinunternehmer als 0/1-Integer. */
interface FirmendatenZeile extends Omit<Firmendaten, "kleinunternehmer"> {
  kleinunternehmer: number;
}

export const FIRMENDATEN_LEER: Firmendaten = {
  name: "",
  strasse: "",
  plz: "",
  ort: "",
  telefon: "",
  email: "",
  steuer_nr: "",
  ust_id: "",
  bank: "",
  briefkopf_text: "",
  logo_ref: "",
  kleinunternehmer: false,
};

export async function holeFirmendaten(db: Db): Promise<Firmendaten> {
  const zeile = await db.one<FirmendatenZeile>(
    "SELECT name, strasse, plz, ort, telefon, email, steuer_nr, ust_id, bank, briefkopf_text, logo_ref, kleinunternehmer FROM firmendaten WHERE id = 1",
  );
  if (zeile) return { ...zeile, kleinunternehmer: zeile.kleinunternehmer === 1 };
  // Erste Anlage: Zeile mit Defaults anlegen — race-sicher (paralleler
  // erster Zugriff landet auf ON CONFLICT DO NOTHING, danach erneut lesen).
  await db.run(
    `INSERT INTO firmendaten (id, name, strasse, plz, ort, telefon, email, steuer_nr, ust_id, bank, briefkopf_text, logo_ref, kleinunternehmer)
     VALUES (${placeholders(db.dialect, 13)})
     ON CONFLICT (id) DO NOTHING`,
    [1, "", "", "", "", "", "", "", "", "", "", "", 0],
  );
  const neu = await db.one<FirmendatenZeile>(
    "SELECT name, strasse, plz, ort, telefon, email, steuer_nr, ust_id, bank, briefkopf_text, logo_ref, kleinunternehmer FROM firmendaten WHERE id = 1",
  );
  return neu ? { ...neu, kleinunternehmer: neu.kleinunternehmer === 1 } : { ...FIRMENDATEN_LEER };
}

export async function speichereFirmendaten(db: Db, daten: Firmendaten): Promise<Firmendaten> {
  await db.run(
    `INSERT INTO firmendaten (id, name, strasse, plz, ort, telefon, email, steuer_nr, ust_id, bank, briefkopf_text, logo_ref, kleinunternehmer)
     VALUES (${placeholders(db.dialect, 13)})
     ON CONFLICT (id) DO UPDATE SET
       name = excluded.name, strasse = excluded.strasse, plz = excluded.plz, ort = excluded.ort,
       telefon = excluded.telefon, email = excluded.email, steuer_nr = excluded.steuer_nr,
       ust_id = excluded.ust_id, bank = excluded.bank, briefkopf_text = excluded.briefkopf_text,
       logo_ref = excluded.logo_ref, kleinunternehmer = excluded.kleinunternehmer`,
    [
      1,
      daten.name,
      daten.strasse,
      daten.plz,
      daten.ort,
      daten.telefon,
      daten.email,
      daten.steuer_nr,
      daten.ust_id,
      daten.bank,
      daten.briefkopf_text,
      daten.logo_ref,
      daten.kleinunternehmer === true ? 1 : 0,
    ],
  );
  return holeFirmendaten(db);
}

/** Defaults laut Plan (Kap. 4.2/4.3/4.6). */
export const STANDARD_EINSTELLUNGEN: Readonly<Record<string, string>> = Object.freeze({
  praefix_rechnung: "HN",
  praefix_angebot: "AN",
  /** Praefix fuer Gutschriften (Korrekturen nach Finalisierung). */
  praefix_gutschrift: "GS",
  faelligkeit_tage: "14",
  /** Standard-Stundensatz für die Übernahme gebuchter Arbeitszeiten. */
  stundensatz: "60",
  /** Standard-USt-Satz für übernommenes Arbeitszeit (Prozent). */
  ust_satz: "19",
  mahnfrist_tage: "30",
  // Mahn-Textvorlagen (Plan Kap. 4.6): Platzhalter {firma}, {kunde},
  // {nummer}, {betrag}, {tage}, {frist_ab} — werden bei der Erzeugung
  // gerendert und auf der Mahnung eingefroren (GoBD).
  mahn_text_stufe_1:
    "Sehr geehrte Damen und Herren,\n\nfür die Rechnung {nummer} über {betrag} ist die Zahlung bis heute offen ({tage} Tage überfällig). Wir bitten um Überweisung bis {frist_ab}.\n\n{firma}",
  mahn_text_stufe_2:
    "Sehr geehrte Damen und Herren,\n\n2. Mahnung: die Rechnung {nummer} über {betrag} ist seit {tage} Tagen überfällig. Wir bitten um Zahlung bis {frist_ab}.\n\n{firma}",
  mahn_text_stufe_3:
    "Sehr geehrte Damen und Herren,\n\n3. Mahnung: die Rechnung {nummer} über {betrag} ist seit {tage} Tagen überfällig. Wir behalten uns das Mahnverfahren vor. Zahlung bis {frist_ab}.\n\n{firma}",
  // E-Mail des Mahnungsanwalts — „Fall für Anwalt" aus dem Mahnwesen geht dorthin.
  mahnanwalt_email: "",
  // E-Mail des Steuerberaters — der Kassenbuch-Monatsexport geht dorthin.
  steuerberater_email: "",
  "modul.kunden.aktiv": "1",
  "modul.einstellungen.aktiv": "1",
  // --- Druck / NAS / Backups ---
  druck_ordner: "",
  druck_ziel: "",
  /** Netzwerkdrucker: PDF-POST an diese URL (leer = PDF-Datei in den Ordner). */
  drucker_url: "",
  /** Netzwerkdrucker per Raw-TCP (z. B. "192.168.178.32" oder "192.168.178.32:9100").
   *  Hat Vorrang vor drucker_url; leer = drucker_url bzw. PDF-Datei-Ordner. */
  drucker_adresse: "",
  /** Rechnungsordner: finalisierte Rechnungen als PDF ablegen (Default "rechnungen"). */
  rechnung_ordner: "",
  nas_host: "",
  backup_dir: "",
  // --- E-Mail (alle Werte in der DB — keine .env mehr) ---
  email_imap_host: "",
  email_imap_user: "",
  email_imap_pass: "",
  email_imap_ordner: "",
  email_smtp_host: "",
  email_smtp_user: "",
  email_smtp_pass: "",
  email_smtp_port: "",
  /** "1" = SSL/TLS (Port 465), "0" = STARTTLS (Port 587). */
  email_smtp_secure: "0",
  // --- Bank-Direktanbindung (FinTS/HBCI); PIN auch als BANK_PIN in .env ---
  bank_url: "",
  bank_blz: "",
  bank_user: "",
  bank_pin: "",
  /** IBAN/BIC der Firmengeldbank — bei einem Bankwechsel hier anpassen.
   *  FinTS/BLZfinding braucht nur die BLZ; IBAN/BIC stehen fuer den
   *  Zahlungsverkehr (Rechnungen, Ueberweisungen) und fuer den Wechsel. */
  bank_iban: "",
  bank_bic: "",
  // --- Kasse / TSE (KassenSichV) ---
  /** TSE-Anbieter: "stub" (Entwicklung/Test, NICHT zertifiziert) oder
   *  "swissbit-middleware" (produktiv, TCP zur AXXIS-TSE-Middleware). */
  tse_anbieter: "stub",
  /** TCP-Adresse der TSE-Middleware, z. B. "127.0.0.1:25252". */
  tse_middleware_url: "",
  /** ClientID dieser Kasse = Seriennummer der Kasse (laut Middleware-Konfig). */
  tse_client_id: "",
  /** GUID dieser Kasse fuer die Middleware-Authentifizierung. */
  tse_guid: "",
  /** Seriennummer des Kassen-Systems fuer die Meldung nach §146a Abs. 4 AO. */
  kasse_seriennummer: "",
  /** Anschaffungsdatum des Kassen-Systems (§146a Abs. 4 AO / ELSTER-Datblatt). */
  kasse_anschaffung_datum: "",
  /** Außerbetriebnahme des Kassen-Systems (bei Ablösung; §146a Abs. 4 AO). */
  kasse_ausserbetriebnahme_datum: "",
  // --- EC-Zahlungsterminal ---
  /** EC-Terminal-Anbieter: "stub" (Entwicklung/Test) oder ein echtes Geraet (folgt). */
  ec_terminal_anbieter: "stub",
  /** Adresse/Konfiguration des EC-Terminals (anbiangerabhaengig). */
  ec_terminal_url: "",
  // --- KI (API-Key bleibt in .env) ---
  ki_provider: "",
  ki_base_url: "",
  ki_model: "",
  // --- Erinnerungs-Loop (Hinweise) ---
  erinnerung_rechnung_luecke_tage: "2",
  erinnerung_mahn_auto: "1",
  erinnerung_zuordnung_tage: "7",
  erinnerung_backup_tage: "14",
});

export async function holeEinstellung(db: Db, schluessel: string): Promise<string> {
  const zeile = await db.one<{ wert: string }>(
    `SELECT wert FROM einstellung WHERE schluessel = ${placeholders(db.dialect, 1)}`,
    [schluessel],
  );
  if (zeile) return zeile.wert;
  return STANDARD_EINSTELLUNGEN[schluessel] ?? "";
}

export async function alleEinstellungen(db: Db): Promise<Record<string, string>> {
  const zeilen = await db.all<{ schluessel: string; wert: string }>(
    "SELECT schluessel, wert FROM einstellung",
  );
  const ergebnis: Record<string, string> = { ...STANDARD_EINSTELLUNGEN };
  for (const zeile of zeilen) {
    ergebnis[zeile.schluessel] = zeile.wert;
  }
  return ergebnis;
}

export async function speichereEinstellung(db: Db, schluessel: string, wert: string): Promise<void> {
  await db.run(
    `INSERT INTO einstellung (schluessel, wert, geaendert_am) VALUES (${placeholders(db.dialect, 3)})
     ON CONFLICT (schluessel) DO UPDATE SET wert = excluded.wert, geaendert_am = excluded.geaendert_am`,
    [schluessel, wert, nowIso()],
  );
}

/** Mehrere Schlüssel auf einmal (Settings-Formular im Frontend). */
export async function speichereEinstellungenBulk(
  db: Db,
  werte: Readonly<Record<string, string>>,
): Promise<void> {
  // Transaktional: ein Fehler darf keinen halben Bulk-Stand hinterlassen.
  await db.transaction(async (tx) => {
    for (const [schluessel, wert] of Object.entries(werte)) {
      await speichereEinstellung(tx, schluessel, String(wert).slice(0, 2000));
    }
  });
}

/**
 * .env → DB (einmalige Uebernahme). Die DB ist die EINZIGE Wahrheit fuer
 * Einstellungen; .env dient nur als INITIAL-Quelle fuer Installationen, die
 * noch keine DB-Werte haben. Uebernommen wird NUR, wenn der Schluessel in der
 * DB noch UEBERHAUPT nicht existiert — ein vorhandener (auch leerer) DB-Wert
 * wird nie ueberschrieben. Nach dem ersten Start haengt der Live-Betrieb nur
 * noch an der DB.
 */
const UMgebungZuEinstellung: Readonly<Record<string, string>> = {
  MAIL_IMAP_HOST: "email_imap_host",
  MAIL_SMTP_HOST: "email_smtp_host",
  MAIL_IMAP_USER: "email_imap_user",
  MAIL_IMAP_PASS: "email_imap_pass",
  MAIL_IMAP_ORDNER: "email_imap_ordner",
  MAIL_SMTP_USER: "email_smtp_user",
  MAIL_SMTP_PASS: "email_smtp_pass",
  MAIL_SMTP_PORT: "email_smtp_port",
  MAIL_SMTP_SECURE: "email_smtp_secure",
  BANK_PIN: "bank_pin",
  BANK_IBAN: "bank_iban",
  BANK_BIC: "bank_bic",
  CALDAV_URL: "caldav_url",
  CALDAV_USER: "caldav_user",
  CALDAV_PASS: "caldav_pass",
  CALDAV_KALENDER: "caldav_kalender",
  DRUCK_URL: "drucker_url",
  DRUCK_ADRESSE: "drucker_adresse",
  BACKUP_DIR: "backup_dir",
  DRUCK_AUSGABE: "druck_ordner",
  KI_PROVIDER: "ki_provider",
  KI_BASE_URL: "ki_base_url",
  KI_MODEL: "ki_model",
  KI_API_KEY: "ki_api_key",
};

export async function seedAusUmgebung(db: Db): Promise<void> {
  for (const [envName, schluessel] of Object.entries(UMgebungZuEinstellung)) {
    const wert = (process.env[envName] ?? "").trim();
    if (wert.length === 0) continue;
    const vorhanden = await db.one<{ schluessel: string }>(
      `SELECT schluessel FROM einstellung WHERE schluessel = ${placeholders(db.dialect, 1)}`,
      [schluessel],
    );
    if (!vorhanden) {
      await speichereEinstellung(db, schluessel, wert);
    }
  }
}
