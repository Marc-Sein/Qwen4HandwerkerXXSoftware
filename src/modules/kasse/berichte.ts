/** Kassen-Berichte und -Status (aus kasse-service.ts ausgelagert). */
import type { Db } from "../../kernel/db/driver.js";
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import { logAudit } from "../../kernel/audit/audit.js";
import { holeEinstellung } from "../../kernel/settings/service.js";
import type { TSEService } from "./tse/types.js";
import { holeTseService, type Zahlungsart } from "./anbieter.js";

export interface KassensturzErgebnis {
  id: number;
  stichtag: string;
  gezaeht: number;
  rechnerisch: number;
  differenz: number;
}

/**
 * Rechnerischer Bargeldbestand (Kassenstand) bis inkl. Stichtag: Summe der
 * Bargeld-Zahlungen (quelle 'KASSE', importlauf 'KASSE' — manuelle Eintraege
 * + Kasse-BAR). EC/Ueberweisung zaehlen nicht mit (kein Bargeld, Plan 1.7).
 */
export async function holeKassenstand(db: Db, bis: string): Promise<number> {
  const zeile = await db.one<{ saldo: number | string }>(
    `SELECT COALESCE(SUM(betrag), 0) AS saldo FROM zahlung
      WHERE quelle = 'KASSE' AND importlauf = 'KASSE' AND buchungsdatum <= ${placeholderAt(db.dialect, 1)}`,
    [bis],
  );
  return Math.round(Number(zeile?.saldo ?? 0) * 100) / 100;
}

/** Kassensturz erfassen: gezahltes Bargeld gegen rechnerischen Bestand. */
export async function legeKassensturzAn(
  db: Db,
  stichtag: string,
  gezaeht: number,
  wer: string,
  notiz?: string,
): Promise<KassensturzErgebnis> {
  const rechnerisch = await holeKassenstand(db, stichtag);
  const differenz = Math.round((gezaeht - rechnerisch) * 100) / 100;
  const jetzt = nowIso();
  const inserted = await db.one<{ id: number }>(
    `INSERT INTO kassensturz (stichtag, gezaeht, rechnerisch, differenz, notiz, erstellt_von, erstellt_am)
     VALUES (${placeholders(db.dialect, 7)})
     RETURNING id`,
    [stichtag, gezaeht, rechnerisch, differenz, notiz ?? "", wer, jetzt],
  );
  await logAudit(db, {
    benutzer: wer,
    aktion: "KASSENSTURZ_ANGELEGT",
    objekt: `kassensturz:${inserted?.id}`,
    detail: { stichtag, gezaeht, rechnerisch, differenz },
  });
  return { id: inserted?.id ?? 0, stichtag, gezaeht, rechnerisch, differenz };
}

/** Bisherige Kassenstuerze (neueste zuerst). */
export async function listeKassenstuerze(
  db: Db,
): Promise<Array<KassensturzErgebnis & { notiz: string; erstelltVon: string; erstelltAm: string }>> {
  const zeilen = await db.all<{
    id: number;
    stichtag: string;
    gezaeht: number | string;
    rechnerisch: number | string;
    differenz: number | string;
    notiz: string;
    erstellt_von: string;
    erstellt_am: string;
  }>(
    `SELECT id, stichtag, gezaeht, rechnerisch, differenz, notiz, erstellt_von, erstellt_am
       FROM kassensturz ORDER BY stichtag DESC, id DESC LIMIT 50`,
  );
  return zeilen.map((z) => ({
    id: z.id,
    stichtag: z.stichtag,
    gezaeht: Math.round(Number(z.gezaeht) * 100) / 100,
    rechnerisch: Math.round(Number(z.rechnerisch) * 100) / 100,
    differenz: Math.round(Number(z.differenz) * 100) / 100,
    notiz: z.notiz,
    erstelltVon: z.erstellt_von,
    erstelltAm: z.erstellt_am,
  }));
}

/**
 * Neustart-Wiederherstellung: offene TSE-Transaktionen (Status
 * GESTARTET) wiederfinden und korrekt behandeln. Bei zertifizierter TSE
 * wird die Gerate-Seite abgefragt (Command I); was dort nicht mehr
 * offen ist, wird lokal als ABGEBROCHEN gefuehrt. Beim Stub: alles
 * ABGEBROCHEN (der Stub hat keine gerate-seitige Offenliste).
 */
export async function stelleTseWiederHer(db: Db, tse: TSEService): Promise<{ wiederhergestellt: number; offen: number }> {
  const offen = await db.all<{ id: number; vorgang_id: number; transaktionsnummer: string; client_id: string }>(
    `SELECT id, vorgang_id, transaktionsnummer, client_id FROM kasse_tse_transaktion WHERE status = 'GESTARTET'`,
  );
  let gerateOffen: string[] = [];
  if (tse.zertifiziert && offen.length > 0) {
    try {
      gerateOffen = await tse.offeneTransaktionen(offen[0]?.client_id ?? "");
    } catch { /* Gerat nicht erreichbar — nichts aendern */ }
  }
  let wiederhergestellt = 0;
  for (const zeile of offen) {
    if (tse.zertifiziert && gerateOffen.includes(zeile.transaktionsnummer)) {
      continue; // gerate-seitig noch offen — spaeter erneut versuchen
    }
    await db.run(
      `UPDATE kasse_tse_transaktion SET status = 'ABGEBROCHEN' WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [zeile.id],
    );
    await db.run(
      `UPDATE kasse_vorgang SET status = 'ABGEBROCHEN' WHERE id = ${placeholderAt(db.dialect, 1)} AND status = 'TSE_GESTARTET'`,
      [zeile.vorgang_id],
    );
    await logAudit(db, {
      benutzer: "SYSTEM",
      aktion: "KASSE_TSE_WIEDERHERGESTELLT",
      objekt: `kasse_vorgang:${zeile.vorgang_id}`,
      detail: { transaktionsnummer: zeile.transaktionsnummer, anbieter: tse.name },
    });
    wiederhergestellt += 1;
  }
  return { wiederhergestellt, offen: offen.length - wiederhergestellt };
}

/** Status + TSE-Infos fuer Anzeige/Meldedaten (§146a Abs. 4 AO). */
export async function holeKassenStatus(db: Db): Promise<{
  anbieter: string;
  zertifiziert: boolean;
  erreichbar: boolean;
  meldung: string;
  seriennummer?: string;
  kassenSystemSeriennummer: string;
}> {
  const tse = await holeTseService(db);
  const status = await tse.status();
  let seriennummer: string | undefined;
  if (status.erreichbar) {
    try {
      seriennummer = await tse.seriennummer();
    } catch { /* best effort */ }
  }
  return {
    anbieter: tse.name,
    zertifiziert: tse.zertifiziert,
    erreichbar: status.erreichbar,
    meldung: status.meldung,
    seriennummer,
    kassenSystemSeriennummer: (await holeEinstellung(db, "kasse_seriennummer")).trim(),
  };
}

// ---- Tagesabschluss (Plan 1.9) ----

export interface TagesabschlussJeArt {
  art: Zahlungsart;
  anzahl: number;
  summe: number;
}

export interface Tagesabschluss {
  von: string;
  bis: string;
  /** Abgeschlossene Vorgänge im Zeitraum. */
  vorgaenge: number;
  netto: number;
  ust: number;
  brutto: number;
  /** Summen je Zahlungsart (nur abgeschlossene Vorgänge). */
  jeZahlungsart: TagesabschlussJeArt[];
  /** Abgebrochene Vorgänge im Zeitraum (nach Erstellungsdatum). */
  abgebrochen: number;
  abgebrochenSumme: number;
  /** Stornierte Vorgänge im Zeitraum (nach Storno-Datum). */
  storniert: number;
  storniertSumme: number;
}

/**
 * Basis-Tagesabschluss: Summen je Zahlungsart + Abbruch-/Storno-Kennzahlen
 * fuer einen Zeitraum. Abgeschlossen = finalisierte Vorgänge (TSE-Signatur
 * vorhanden); der Zeitraum wird ueber das Finalisierungs-Datum aufgespannt.
 */
export async function holeTagesabschluss(db: Db, von: string, bis: string): Promise<Tagesabschluss> {
  const jeArtZeilen = await db.all<
    { zahlungsart: string; anzahl: number | string; summe: number | string }
  >(
    `SELECT zahlungsart, COUNT(*) AS anzahl, COALESCE(SUM(brutto), 0) AS summe
       FROM kasse_vorgang
      WHERE status = 'ABGESCHLOSSEN'
        AND substr(finalisiert_am, 1, 10) >= ${placeholderAt(db.dialect, 1)}
        AND substr(finalisiert_am, 1, 10) <= ${placeholderAt(db.dialect, 2)}
      GROUP BY zahlungsart`,
    [von, bis],
  );
  const gesamt = await db.one<{
    netto: number | string;
    ust: number | string;
    brutto: number | string;
    anzahl: number | string;
  }>(
    `SELECT COALESCE(SUM(netto), 0) AS netto, COALESCE(SUM(ust), 0) AS ust,
            COALESCE(SUM(brutto), 0) AS brutto, COUNT(*) AS anzahl
       FROM kasse_vorgang
      WHERE status = 'ABGESCHLOSSEN'
        AND substr(finalisiert_am, 1, 10) >= ${placeholderAt(db.dialect, 1)}
        AND substr(finalisiert_am, 1, 10) <= ${placeholderAt(db.dialect, 2)}`,
    [von, bis],
  );
  const abbruch = await db.one<{ anzahl: number | string; summe: number | string }>(
    `SELECT COUNT(*) AS anzahl, COALESCE(SUM(brutto), 0) AS summe
       FROM kasse_vorgang
      WHERE status = 'ABGEBROCHEN'
        AND substr(erstellt_am, 1, 10) >= ${placeholderAt(db.dialect, 1)}
        AND substr(erstellt_am, 1, 10) <= ${placeholderAt(db.dialect, 2)}`,
    [von, bis],
  );
  const storno = await db.one<{ anzahl: number | string; summe: number | string }>(
    `SELECT COUNT(*) AS anzahl, COALESCE(SUM(brutto), 0) AS summe
       FROM kasse_vorgang
      WHERE status = 'STORNIERT'
        AND substr(storniert_am, 1, 10) >= ${placeholderAt(db.dialect, 1)}
        AND substr(storniert_am, 1, 10) <= ${placeholderAt(db.dialect, 2)}`,
    [von, bis],
  );

  const reihenfolge: Zahlungsart[] = ["BAR", "EC", "UEBERWEISUNG", "SONSTIG"];
  const jeZahlungsart: TagesabschlussJeArt[] = reihenfolge.map((art) => {
    const zeile = jeArtZeilen.find((z) => z.zahlungsart === art);
    return {
      art,
      anzahl: Number(zeile?.anzahl ?? 0),
      summe: Math.round(Number(zeile?.summe ?? 0) * 100) / 100,
    };
  });

  return {
    von,
    bis,
    vorgaenge: Number(gesamt?.anzahl ?? 0),
    netto: Math.round(Number(gesamt?.netto ?? 0) * 100) / 100,
    ust: Math.round(Number(gesamt?.ust ?? 0) * 100) / 100,
    brutto: Math.round(Number(gesamt?.brutto ?? 0) * 100) / 100,
    jeZahlungsart,
    abgebrochen: Number(abbruch?.anzahl ?? 0),
    abgebrochenSumme: Math.round(Number(abbruch?.summe ?? 0) * 100) / 100,
    storniert: Number(storno?.anzahl ?? 0),
    storniertSumme: Math.round(Number(storno?.summe ?? 0) * 100) / 100,
  };
}

// ---- DSFinV-K Exportdialog: Datenbestand-Pruefung (Plan 4.2) ----

export interface DsfinvBestand {
  von: string;
  bis: string;
  anzahlVorgaenge: number;
  summeBrutto: number;
  anzahlTseAbgeschlossen: number;
  anzahlAusfall: number;
  anzahlStorniert: number;
  /** Alle abgeschlossenen Vorgänge haben eine vollständige TSE-Signatur. */
  tseVollstaendig: boolean;
}

/**
 * Datenbestand fuer den Zeitraum [von, bis]: Anzahl abgeschlossener
 * Vorgaenge + Summe, TSE-Abdeckung, Ausfall-Faelle und Storni. Damit kann
 * der Nutzer den Bestand vor dem DSFinV-K-Export pruefen.
 */
export async function holeDsfinvBestand(db: Db, von: string, bis: string): Promise<DsfinvBestand> {
  const gesamt = await db.one<{ anzahl: number | string; brutto: number | string }>(
    `SELECT COUNT(*) AS anzahl, COALESCE(SUM(brutto), 0) AS brutto
       FROM kasse_vorgang
      WHERE status = 'ABGESCHLOSSEN'
        AND substr(finalisiert_am, 1, 10) >= ${placeholderAt(db.dialect, 1)}
        AND substr(finalisiert_am, 1, 10) <= ${placeholderAt(db.dialect, 2)}`,
    [von, bis],
  );
  const tseAbgeschlossen = await db.one<{ n: number | string }>(
    `SELECT COUNT(*) AS n
       FROM kasse_vorgang v
       JOIN kasse_tse_transaktion t ON t.vorgang_id = v.id
      WHERE v.status = 'ABGESCHLOSSEN'
        AND substr(v.finalisiert_am, 1, 10) >= ${placeholderAt(db.dialect, 1)}
        AND substr(v.finalisiert_am, 1, 10) <= ${placeholderAt(db.dialect, 2)}
        AND t.status = 'ABGESCHLOSSEN'`,
    [von, bis],
  );
  const ausfall = await db.one<{ n: number | string }>(
    `SELECT COUNT(*) AS n
       FROM kasse_tse_transaktion t
       JOIN kasse_vorgang v ON v.id = t.vorgang_id
      WHERE t.status IN ('GESTARTET', 'FEHLER')
        AND substr(v.erstellt_am, 1, 10) >= ${placeholderAt(db.dialect, 1)}
        AND substr(v.erstellt_am, 1, 10) <= ${placeholderAt(db.dialect, 2)}`,
    [von, bis],
  );
  const storno = await db.one<{ n: number | string }>(
    `SELECT COUNT(*) AS n
       FROM kasse_vorgang
      WHERE status = 'STORNIERT'
        AND substr(storniert_am, 1, 10) >= ${placeholderAt(db.dialect, 1)}
        AND substr(storniert_am, 1, 10) <= ${placeholderAt(db.dialect, 2)}`,
    [von, bis],
  );
  const anzahl = Number(gesamt?.anzahl ?? 0);
  const tseAb = Number(tseAbgeschlossen?.n ?? 0);
  return {
    von,
    bis,
    anzahlVorgaenge: anzahl,
    summeBrutto: Math.round(Number(gesamt?.brutto ?? 0) * 100) / 100,
    anzahlTseAbgeschlossen: tseAb,
    anzahlAusfall: Number(ausfall?.n ?? 0),
    anzahlStorniert: Number(storno?.n ?? 0),
    tseVollstaendig: anzahl > 0 && tseAb === anzahl,
  };
}

// ---- Ausfallbetrieb (Plan 2.5, BMF-Vorgaben) ----

export interface AusfallVorgang {
  id: number;
  uuid: string;
  erstelltAm: string;
  brutto: number;
  zahlungsart: string;
  vorgangStatus: string;
  tseStatus: string;
}

export interface AusfallReport {
  tse: {
    anbieter: string;
    zertifiziert: boolean;
    erreichbar: boolean;
    meldung: string;
  };
  /** Vorgaenge, deren TSE-Transaktion nicht abgeschlossen ist (Ausfall). */
  betroffeneVorgaenge: AusfallVorgang[];
  anzahl: number;
}

/**
 * Ausfallbetrieb (BMF): Wenn die TSE ausfaellt, arbeitet die Kasse weiter
 * (Offline-Fallback), aber betroffene Vorgaenge muessen dokumentierbar
 * sein. Der Report lists alle Vorgaenge, deren TSE-Transaktion NICHT
 * abgeschlossen ist (Status FEHLER oder GESTARTET — keine Signatur),
 * plus den aktuellen TSE-Status. Ausfallbeginn/-ende als eigene Zeiträume
 * (dedizierte Tabelle) ist eine spaetere Ausbaustufe — die affected-
 * Vorgaenge + der Live-TSE-Status sind der erste Schliff.
 */
export async function holeAusfallReport(db: Db): Promise<AusfallReport> {
  const tse = await holeKassenStatus(db);
  const vorgaenge = await db.all<{
    id: number;
    uuid: string;
    erstellt_am: string;
    brutto: number | string;
    zahlungsart: string;
    vorgang_status: string;
    tse_status: string;
  }>(
    `SELECT v.id, v.uuid, v.erstellt_am, v.brutto, v.zahlungsart,
            v.status AS vorgang_status, t.status AS tse_status
       FROM kasse_vorgang v
       JOIN kasse_tse_transaktion t ON t.vorgang_id = v.id
      WHERE t.status IN ('FEHLER', 'GESTARTET')
      ORDER BY v.id DESC
      LIMIT 200`,
  );
  return {
    tse: {
      anbieter: tse.anbieter,
      zertifiziert: tse.zertifiziert,
      erreichbar: tse.erreichbar,
      meldung: tse.meldung,
    },
    betroffeneVorgaenge: vorgaenge.map((v) => ({
      id: v.id,
      uuid: v.uuid,
      erstelltAm: v.erstellt_am,
      brutto: Math.round(Number(v.brutto) * 100) / 100,
      zahlungsart: v.zahlungsart,
      vorgangStatus: v.vorgang_status,
      tseStatus: v.tse_status,
    })),
    anzahl: vorgaenge.length,
  };
}

// ---- Ausfall-Zeiträume (Plan 2.5, BMF-Vorgaben) ----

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

/**
 * Oeffnet einen Ausfall-Zeitraum (TSE nicht erreichbar), falls noch keiner
 * offen ist. Wird beim TSE-Fehler (Verkauf-Finalisierung / Storno) aufgerufen.
 * GoBD: der Zeitraum bleibt erhalten (kein Ueberschreiben/Loeschen).
 */
export async function oeffneTseAusfall(db: Db, wer: string, meldung: string): Promise<void> {
  const offen = await db.one<{ id: number }>(
    "SELECT id FROM kasse_ausfall WHERE ausfall_ende IS NULL ORDER BY id DESC LIMIT 1",
  );
  if (offen) return;
  await db.run(
    `INSERT INTO kasse_ausfall (ausfall_beginn, grund, meldung, erstellt_von, erstellt_am)
     VALUES (${placeholders(db.dialect, 5)})`,
    [nowIso(), "tse-ausfall", meldung.slice(0, 500), wer, nowIso()],
  );
}

/**
 * Schliesst einen offenen Ausfall-Zeitraum (TSE wieder erreichbar) und zaehlt
 * die im Zeitraum erstellten Vorgaenge. Wird nach erfolgreichem TSE-Abschluss
 * aufgerufen.
 */
export async function schliesseTseAusfall(db: Db): Promise<void> {
  const offen = await db.one<{ id: number; ausfall_beginn: string }>(
    "SELECT id, ausfall_beginn FROM kasse_ausfall WHERE ausfall_ende IS NULL ORDER BY id DESC LIMIT 1",
  );
  if (!offen) return;
  const betroffen = await db.one<{ n: number | string }>(
    `SELECT COUNT(*) AS n FROM kasse_vorgang
      WHERE erstellt_am >= ${placeholderAt(db.dialect, 1)} AND erstellt_am <= ${placeholderAt(db.dialect, 2)}`,
    [offen.ausfall_beginn, nowIso()],
  );
  await db.run(
    `UPDATE kasse_ausfall SET ausfall_ende = ${placeholderAt(db.dialect, 1)}, anzahl_betroffene_vorgaenge = ${placeholderAt(db.dialect, 2)}
     WHERE id = ${placeholderAt(db.dialect, 3)}`,
    [nowIso(), Number(betroffen?.n ?? 0), offen.id],
  );
}

/** Listet alle Ausfall-Zeiträume (neueste zuerst). */
export async function holeAusfallZeiträume(db: Db): Promise<AusfallZeitraum[]> {
  const zeilen = await db.all<{
    id: number;
    ausfall_beginn: string;
    ausfall_ende: string | null;
    grund: string;
    meldung: string;
    anzahl_betroffene_vorgaenge: number | string;
    manuell: number | string;
  }>(
    "SELECT id, ausfall_beginn, ausfall_ende, grund, meldung, anzahl_betroffene_vorgaenge, manuell FROM kasse_ausfall ORDER BY id DESC LIMIT 200",
  );
  return zeilen.map((z) => ({
    id: z.id,
    ausfallBeginn: z.ausfall_beginn,
    ausfallEnde: z.ausfall_ende,
    grund: z.grund,
    meldung: z.meldung,
    anzahlBetroffeneVorgaenge: Number(z.anzahl_betroffene_vorgaenge ?? 0),
    manuell: Number(z.manuell ?? 0) === 1,
    offen: z.ausfall_ende === null,
  }));
}

// ---- ELSTER-Meldedaten (Plan 4.3, § 146a Abs. 4 AO) ----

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

/**
 * Meldedaten nach § 146a Abs. 4 AO: Systemart, Anzahl der Systeme,
 * Seriennummern (Kassensystem + TSE), TSE-Art. Als Datblatt — der
 * Unternehmer traegt sie manuell in ELSTER ein; keine automatische
 * Uebermittlung. Anschaffung/Ausserbetriebnahme werden als eigene Felder
 * aus den Einstellungen gelesen (Ausbaustufe Rev. 5).
 */
export async function holeElsterMeldedaten(db: Db): Promise<ElsterMeldedaten> {
  const kassenSeriennummer = (await holeEinstellung(db, "kasse_seriennummer")).trim();
  const tseAnbieter = (await holeEinstellung(db, "tse_anbieter")).trim() || "stub";
  const anschaffungDatum = (await holeEinstellung(db, "kasse_anschaffung_datum")).trim();
  const ausserbetriebnahmeDatum = (await holeEinstellung(db, "kasse_ausserbetriebnahme_datum")).trim();
  const tse = await db.one<{ tse_seriennummer: string | null }>(
    `SELECT tse_seriennummer FROM kasse_tse_transaktion
      WHERE tse_seriennummer IS NOT NULL AND tse_seriennummer <> ''
      ORDER BY id DESC LIMIT 1`,
  );
  const status = await holeKassenStatus(db);
  return {
    systemart: "Elektronisches Aufzeichnungssystem (KassenSichV)",
    anzahlSysteme: 1,
    kassenSeriennummer: kassenSeriennummer || "(nicht gesetzt)",
    tseAnbieter,
    tseSeriennummer: (tse?.tse_seriennummer ?? "").trim() || "(noch keine zertifizierte TSE-Transaktion)",
    tseZertifiziert: status.zertifiziert,
    anschaffungDatum: anschaffungDatum || "(nicht gesetzt)",
    ausserbetriebnahmeDatum: ausserbetriebnahmeDatum || "(in Betrieb)",
    hinweis:
      "Meldedaten nach § 146a Abs. 4 AO — manuelle Eingabe in ELSTER, keine automatische Uebermittlung.",
  };
}
