/**
 * Kassen-Service: Vorgangs-Flow mit TSE-Absicherung (KassenSichV).
 *
 * Grundregel (Handout §15): Eine Zahlung wird NIE als abgeschlossen
 * markiert, solange die TSE-Transaktion nicht abgeschlossen ist. Jeder
 * TSE-Schritt wird in der DB festgeschrieben — nach einem Neustart
 * koennen offene Transaktionen wiedergefunden und korrekt behandelt
 * werden (`stelleTseWiederHer`).
 *
 * Abbruch: Viele TSEs (auch die Swissbit-Middleware) lassen offene
 * Transaktionen nur per Admin-Weg schließen (Close-Trans). Ein Abbruch
 * markiert den Vorgang hier lokal als ABGEBROCHEN und auditiert; der
 * Hinweis, die TSE-Seite per Admin zu schliessen, steht im Audit-Detail.
 */
import * as crypto from "node:crypto";
import type { Db } from "../../kernel/db/driver.js";
import { placeholders, placeholderAt, nowIso, heuteLokalIso, lokalIso } from "../../kernel/db/driver.js";
import { enqueueEvent, EVENTS } from "../../kernel/events/bus.js";
import { logAudit } from "../../kernel/audit/audit.js";
import { holeEinstellung } from "../../kernel/settings/service.js";
import type { TSEService, TseSignatur, TseTransaktionsStart } from "./tse/types.js";
import { baueKassenbelegProcessData, ustSummenAusPositionen, stelleEcTerminalAn, type Zahlungsart } from "./anbieter.js";
import { oeffneTseAusfall, schliesseTseAusfall } from "./berichte.js";
export { baueKassenbelegProcessData, ustSummenAusPositionen, holeTseService, holeZahlungsterminalService } from "./anbieter.js";
export { holeKassenstand, legeKassensturzAn, listeKassenstuerze, stelleTseWiederHer, holeKassenStatus, holeTagesabschluss, holeDsfinvBestand, holeAusfallReport, oeffneTseAusfall, schliesseTseAusfall, holeAusfallZeiträume, holeElsterMeldedaten } from "./berichte.js";
export type { KassensturzErgebnis, TagesabschlussJeArt, Tagesabschluss, DsfinvBestand, AusfallVorgang, AusfallReport, AusfallZeitraum, ElsterMeldedaten } from "./berichte.js";
export type { Zahlungsart } from "./anbieter.js";


export interface KassePositionEingabe {
  artikelId?: number | null;
  bezeichnung: string;
  menge: number;
  einzelpreis: number;
  ustSatz: number;
}

export interface KasseZahlungEingabe {
  art: Zahlungsart;
  betrag: number;
  terminalReferenz?: string;
}

export interface KasseVorgangEingabe {
  benutzerId: number;
  benutzerName: string;
  kundeId?: number | null;
  /** Optional: Rechnung, die an der Kasse bezahlt wird (Plan 1.5). */
  rechnungId?: number | null;
  positionen: KassePositionEingabe[];
  zahlungen: KasseZahlungEingabe[];
  notiz?: string;
}

/** TSE-Fehler: Vorgang bleibt TSE_GESTARTET, Zahlung gilt als NICHT abgeschlossen. */
export class TseFehler extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TseFehler";
  }
}

/** Zustandsfehler: Vorgang ist nicht im erwarteten Zustand (409). */
export class KasseZustandsFehler extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KasseZustandsFehler";
  }
}

/**
 * ProcessData fuer "Kassenbeleg-V1" — nach dem Middleware-Beispiel
 * (`Beleg^120.00_0.00_0.00_0.00_0.00^120.00:Bar`) und der DSFinV-K 2.4:
 * Bruttosumme, dann USt-Summen je Satz, dann Zahlungen als
 * `Betrag:Zahlungsart`. Das exakte Layout wird in Phase 4 gegen die
 * offizielle DSFinV-K-Spezifikation geprueft; die Middleware kann per
 * Konfig `checkprocdata=2/3` zusaetzlich Gegenpruefung fahren.
 */
export async function legeKassenVorgangAn(db: Db, eingabe: KasseVorgangEingabe): Promise<{ id: number; uuid: string; brutto: number }> {
  const netto = eingabe.positionen.reduce((s, p) => s + p.menge * p.einzelpreis, 0);
  const ust = eingabe.positionen.reduce((s, p) => s + p.menge * p.einzelpreis * (p.ustSatz / 100), 0);
  const brutto = netto + ust;
  const zahlsumme = eingabe.zahlungen.reduce((s, z) => s + z.betrag, 0);
  if (Math.abs(zahlsumme - brutto) > 0.005) {
    throw new KasseZustandsFehler(
      `Zahlungssumme (${zahlsumme.toFixed(2)}) entspricht nicht der Bruttosumme (${brutto.toFixed(2)})`,
    );
  }
  const uuid = crypto.randomUUID();
  const jetzt = nowIso();
  const zahlungsart: Zahlungsart = eingabe.zahlungen[0]?.art ?? "BAR";

  // Rechnungszahlung (Plan 1.5): nur finalisierte Rechnungen sind waehltbar.
  let rechnungId: number | null = null;
  if (eingabe.rechnungId !== undefined && eingabe.rechnungId !== null) {
    const rechnung = await db.one<{ id: number; status: string }>(
      `SELECT id, status FROM rechnung WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [eingabe.rechnungId],
    );
    if (!rechnung) throw new KasseZustandsFehler("Rechnung nicht gefunden");
    if (rechnung.status === "ENTWURF") {
      throw new KasseZustandsFehler("Rechnung ist noch Entwurf — nicht waehltbar");
    }
    rechnungId = rechnung.id;
  }

  return db.transaction(async (tx) => {
    const inserted = await tx.one<{ id: number }>(
      `INSERT INTO kasse_vorgang (uuid, benutzer_id, kunde_id, rechnung_id, status, netto, ust, brutto, waehrung, zahlungsart, notiz, erstellt_von, erstellt_am)
       VALUES (${placeholders(tx.dialect, 13)})
       RETURNING id`,
      [
        uuid,
        eingabe.benutzerId,
        eingabe.kundeId ?? null,
        rechnungId,
        "OFFEN",
        netto,
        ust,
        brutto,
        "EUR",
        zahlungsart,
        eingabe.notiz ?? "",
        eingabe.benutzerName,
        jetzt,
      ],
    );
    const id = inserted?.id ?? 0;
    for (const p of eingabe.positionen) {
      await tx.run(
        `INSERT INTO kasse_position (vorgang_id, artikel_id, bezeichnung, menge, einzelpreis, ust_satz, erstellt_am)
         VALUES (${placeholders(tx.dialect, 7)})`,
        [id, p.artikelId ?? null, p.bezeichnung, p.menge, p.einzelpreis, p.ustSatz, jetzt],
      );
    }
    for (const z of eingabe.zahlungen) {
      await tx.run(
        `INSERT INTO kasse_zahlung (vorgang_id, art, betrag, terminal_referenz, erstellt_am)
         VALUES (${placeholders(tx.dialect, 5)})`,
        [id, z.art, z.betrag, z.terminalReferenz ?? "", jetzt],
      );
    }
    await logAudit(tx, {
      benutzer: eingabe.benutzerName,
      aktion: "KASSE_VORGANG_ANGELEGT",
      objekt: `kasse_vorgang:${id}`,
      detail: { uuid, brutto, zahlungsart, rechnungId },
    });
    return { id, uuid, brutto };
  });
}

/**
 * Vorgang finalisieren: TSE starten (A) -> abschliessen (C) -> Signatur
 * festreiben -> Event. Schlug die TSE fehl, bleibt der Vorgang auf
 * TSE_GESTARTET und die Zahlung gilt als NICHT abgeschlossen.
 */
export async function finalisiereKassenVorgang(
  db: Db,
  tse: TSEService,
  vorgangId: number,
  wer: string,
): Promise<{ status: string; transaktionsnummer: string; signatur: string }> {
  const vorgang = await db.one<{
    id: number;
    status: string;
    uuid: string;
    brutto: number | string;
    kunde_id: number | null;
    rechnung_id: number | null;
    zahlungsart: string;
  }>(
    `SELECT id, status, uuid, brutto, kunde_id, rechnung_id, zahlungsart FROM kasse_vorgang WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [vorgangId],
  );
  if (!vorgang) throw new KasseZustandsFehler("Kassen-Vorgang nicht gefunden");
  if (vorgang.status !== "OFFEN" && vorgang.status !== "TSE_GESTARTET") {
    throw new KasseZustandsFehler(`Vorgang kann nicht finalisiert werden (Status ${vorgang.status})`);
  }

  const positionen = await db.all<{ artikel_id: number | null; bezeichnung: string; menge: number; einzelpreis: number; ust_satz: number }>(
    `SELECT artikel_id, bezeichnung, menge, einzelpreis, ust_satz FROM kasse_position WHERE vorgang_id = ${placeholderAt(db.dialect, 1)}`,
    [vorgangId],
  );
  const zahlungen = await db.all<{ id: number; art: string; betrag: number | string; terminal_referenz: string }>(
    `SELECT id, art, betrag, terminal_referenz FROM kasse_zahlung WHERE vorgang_id = ${placeholderAt(db.dialect, 1)}`,
    [vorgangId],
  );
  const ustSummen = ustSummenAusPositionen(
    positionen.map((p) => ({ menge: p.menge, einzelpreis: p.einzelpreis, ustSatz: p.ust_satz })),
  );
  const prozessTyp = "Kassenbeleg-V1";
  const prozessdaten = baueKassenbelegProcessData(
    Number(vorgang.brutto),
    ustSummen,
    zahlungen.map((z) => ({ art: z.art as Zahlungsart, betrag: Number(z.betrag) })),
  );

  const clientId = (await holeEinstellung(db, "tse_client_id")).trim() || "kasse-0001";

  // 0) EC-Terminal: offene EC-Zahlungen ans Terminal schicken und die
  //    Referenz festreiben. Nur wenn noch keine Referenz existiert
  //    (Idempotenz bei Wiederholung nach TSE-Fehler). Terminal-Fehler
  //    blockiert NICHT: Offline-Fallback = manuelle EC-Erfassung, der
  //    Vorgang bleibt buchbar (Plan 1.6).
  await stelleEcTerminalAn(db, wer, zahlungen);

  // 1) TSE starten — Fehler => Vorgang bleibt/ wird TSE_GESTARTET, nichts abschliessen.
  let start: TseTransaktionsStart;
  try {
    start = await tse.startTransaktion(clientId);
  } catch (err) {
    await db.run(
      `UPDATE kasse_vorgang SET status = 'TSE_GESTARTET' WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [vorgangId],
    );
    await oeffneTseAusfall(db, wer, `TSE-Start fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
    throw new TseFehler(err instanceof Error ? err.message : String(err));
  }

  // 2) TSE-Start persistieren (GoBD: nachweisbar, auch bei Neustart).
  await db.run(
    `INSERT INTO kasse_tse_transaktion (vorgang_id, tse_anbieter, client_id, transaktionsnummer, status, prozess_typ, prozessdaten, start_zeit, erstellt_am)
     VALUES (${placeholders(db.dialect, 9)})`,
    [vorgangId, tse.name, clientId, start.transaktionsnummer, "GESTARTET", prozessTyp, prozessdaten, start.zeit, nowIso()],
  );
  await db.run(
    `UPDATE kasse_vorgang SET status = 'TSE_GESTARTET' WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [vorgangId],
  );

  // 3) TSE abschliessen — Fehler => Signatur fehlt, Zahlung NICHT abgeschlossen.
  let signatur: TseSignatur;
  try {
    signatur = await tse.abschliessen(clientId, start.transaktionsnummer, prozessTyp, prozessdaten);
  } catch (err) {
    await db.run(
      `UPDATE kasse_tse_transaktion SET status = 'FEHLER' WHERE vorgang_id = ${placeholderAt(db.dialect, 1)} AND status = 'GESTARTET'`,
      [vorgangId],
    );
    await oeffneTseAusfall(db, wer, `TSE-Abschluss fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
    throw new TseFehler(err instanceof Error ? err.message : String(err));
  }

  // 4) Signatur + Abschluss festreiben, Event in dieselbe Transaktion.
  let seriennummer = "";
  try {
    seriennummer = await tse.seriennummer();
  } catch { /* best effort */ }

  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE kasse_tse_transaktion
       SET status = 'ABGESCHLOSSEN', end_zeit = ${placeholderAt(tx.dialect, 1)}, signatur_zahler = ${placeholderAt(tx.dialect, 2)}, signatur = ${placeholderAt(tx.dialect, 3)}, tse_seriennummer = ${placeholderAt(tx.dialect, 4)}
       WHERE vorgang_id = ${placeholderAt(tx.dialect, 5)} AND status = 'GESTARTET'`,
      [signatur.zeit, signatur.signaturZaehler, signatur.signatur, seriennummer, vorgangId],
    );
    await tx.run(
      `UPDATE kasse_vorgang SET status = 'ABGESCHLOSSEN', finalisiert_am = ${placeholderAt(tx.dialect, 1)} WHERE id = ${placeholderAt(tx.dialect, 2)}`,
      [nowIso(), vorgangId],
    );

    // Kanonische Zahlung in der gemeinsamen `zahlung`-Tabelle (eine Quelle
    // der Wahrheit). `importlauf` markiert die Zahlungsart: 'KASSE' = Bargeld
    // (geht ins Kassenbuch / Kassenstand), 'KASSE-EC'/'KASSE-UEBERWEISUNG' =
    // nicht als Bargeldbestand (Plan 1.7). Die Rechnungszuordnung passiert
    // der Buchhaltung-Consumer ueber das Event (zahlungId + rechnungId).
    const zahlArt = (vorgang.zahlungsart || "BAR") as Zahlungsart;
    const importlauf = zahlArt === "BAR" ? "KASSE" : `KASSE-${zahlArt}`;
    let empfaenger = "";
    if (vorgang.kunde_id) {
      const kunde = await tx.one<{ vorname: string; nachname: string }>(
        `SELECT vorname, nachname FROM kunde WHERE id = ${placeholderAt(tx.dialect, 1)}`,
        [vorgang.kunde_id],
      );
      if (kunde) empfaenger = `${kunde.vorname} ${kunde.nachname}`.trim();
    }
    // Zweck lesbar machen: was wurde verkauft (statt nur der UUID).
    const posZusammenfassung = positionen
      .map((p) => `${p.bezeichnung} ×${p.menge}`)
      .join(", ")
      .slice(0, 200);
    let zweck = posZusammenfassung
      ? `Kassenverkauf #${vorgangId}: ${posZusammenfassung}`
      : `Kassenverkauf ${vorgang.uuid}`;
    if (vorgang.rechnung_id) {
      const rechnung = await tx.one<{ nummer: string | null }>(
        `SELECT nummer FROM rechnung WHERE id = ${placeholderAt(tx.dialect, 1)}`,
        [vorgang.rechnung_id],
      );
      if (rechnung?.nummer) zweck = `Kassenzahlung ${rechnung.nummer}`;
    }
    const zahlungInserted = await tx.one<{ id: number }>(
      `INSERT INTO zahlung (externe_id, buchungsdatum, empfaenger, zweck, betrag, importlauf, erstellt_am, erstellt_von, quelle)
       VALUES (${placeholders(tx.dialect, 9)})
       RETURNING id`,
      [`KASSE-${vorgang.uuid}`, heuteLokalIso(), empfaenger, zweck, Number(vorgang.brutto), importlauf, nowIso(), wer, "KASSE"],
    );
    const zahlungId = zahlungInserted?.id ?? 0;

    await enqueueEvent(tx, EVENTS.KASSEN_VORGANG_ABGESCHLOSSEN, {
      vorgangId,
      uuid: vorgang.uuid,
      brutto: Number(vorgang.brutto),
      kundeId: vorgang.kunde_id,
      rechnungId: vorgang.rechnung_id,
      zahlungId,
      benutzer: wer,
      positionen: positionen.map((p) => ({
        artikelId: p.artikel_id,
        bezeichnung: p.bezeichnung,
        menge: p.menge,
      })),
      zahlungen: zahlungen.map((z) => ({ art: z.art, betrag: Number(z.betrag) })),
    });
    await logAudit(tx, {
      benutzer: wer,
      aktion: "KASSE_VORGANG_ABGESCHLOSSEN",
      objekt: `kasse_vorgang:${vorgangId}`,
      detail: { transaktionsnummer: signatur.transaktionsnummer, signaturZaehler: signatur.signaturZaehler },
    });
  });

  // TSE wieder erreichbar — offenen Ausfall-Zeitraum schliessen (Plan 2.5).
  await schliesseTseAusfall(db);

  return { status: "ABGESCHLOSSEN", transaktionsnummer: signatur.transaktionsnummer, signatur: signatur.signatur };
}

/** Vorgang abbrechen (OFFEN oder TSE_GESTARTET => ABGEBROCHEN). */
export async function abbrecheKassenVorgang(db: Db, vorgangId: number, wer: string): Promise<void> {
  const vorgang = await db.one<{ id: number; status: string }>(
    `SELECT id, status FROM kasse_vorgang WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [vorgangId],
  );
  if (!vorgang) throw new KasseZustandsFehler("Kassen-Vorgang nicht gefunden");
  if (vorgang.status !== "OFFEN" && vorgang.status !== "TSE_GESTARTET") {
    throw new KasseZustandsFehler(`Vorgang kann nicht abgebrochen werden (Status ${vorgang.status})`);
  }
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE kasse_vorgang SET status = 'ABGEBROCHEN' WHERE id = ${placeholderAt(tx.dialect, 1)}`,
      [vorgangId],
    );
    await tx.run(
      `UPDATE kasse_tse_transaktion SET status = 'ABGEBROCHEN' WHERE vorgang_id = ${placeholderAt(tx.dialect, 1)} AND status = 'GESTARTET'`,
      [vorgangId],
    );
    await logAudit(tx, {
      benutzer: wer,
      aktion: "KASSE_VORGANG_ABGEBROCHEN",
      objekt: `kasse_vorgang:${vorgangId}`,
      detail: { hinweis: "Offene TSE-Transaktion ggf. per Admin (Close-Trans) schliessen" },
    });
  });
}

/**
 * Storno (Plan 3.1) + Teilrueckerstattung (Plan 3.2). Ein abgeschlossener
 * Vorgang wird NICHT geloescht, sondern durch einen neuen STORNIERT-Vorgang
 * mit Bezug (storniert_von_vorgang_id) umgekehrt (GoBD).
 *
 * - Vollstorno (ohne `betrag`): alle Positionen negativ, alle Zahlungen
 *   negativ, Summen exakt negativ der Ursprungs-Werte.
 * - Teilrueckerstattung (mit `betrag` < brutto): eine Position
 *   "Teilrueckerstattung" (ohne Artikelbezug) mit negativem Betrag + negative
 *   Zahlung in der urspruenglichen Zahlungsart. USt-Anteil wird ANTEILIG vom
 *   Original-Vorgang berechnet (funktioniert fuer jeden USt-Satz und fuer
 *   Kleinunternehmer); mehrfache Teilrueckerstattungen bis zum Vollbetrag
 *   sind erlaubt (kumulative Prufung).
 *
 * Umkehrungen:
 * - Lager: Consumer bucht bei `storno: true` einen EINGANG (Bestandsumkehr).
 * - Bargeldbestand: die negative kanonische Zahlung mindert den Kassenstand.
 * - Rechnungszahlung: ist der Ursprung mit einer Rechnung verknuepft,-traegt
 *   das Event deren rechnungId, damit der Buchhaltung-Consumer eine negative
 *   Zuordnung bucht (Zahlungsstatus kehrt um).
 *
 * Eigene TSE-Transaktion: bewusst NEIN im ersten Schliff — der Storno bezieht
 * sich auf den TSE-signierten Ursprung. Eine eigene Storno-TSE-Transaktion
 * (strict KassenSichV) ist eine spaetere Ausbaustufe.
 */
/** Lesbarer Zweck fuer Storno-Eintraege: was wurde zurueckgegeben. */
function stornoZweck(
  vorgangId: number,
  teil: boolean,
  positionen: Array<{ bezeichnung: string; menge: number }>,
): string {
  const basis = teil
    ? `Teilrueckerstattung zu Verkauf #${vorgangId}`
    : `Storno zu Verkauf #${vorgangId}`;
  if (teil) return basis;
  const summe = positionen
    .map((p) => `${p.bezeichnung} ×${Math.abs(p.menge)}`)
    .join(", ")
    .slice(0, 200);
  return summe ? `${basis}: ${summe}` : basis;
}

export async function storniereKassenVorgang(
  db: Db,
  tse: TSEService,
  vorgangId: number,
  wer: string,
  benutzerId: number,
  opts?: { betrag?: number },
): Promise<{ id: number; uuid: string; stornoBrutto: number; teil: boolean; tseTransaktionsnummer: string }> {
  const vorgang = await db.one<{
    id: number;
    status: string;
    uuid: string;
    netto: number | string;
    ust: number | string;
    brutto: number | string;
    kunde_id: number | null;
    rechnung_id: number | null;
    zahlungsart: string;
  }>(
    `SELECT id, status, uuid, netto, ust, brutto, kunde_id, rechnung_id, zahlungsart
       FROM kasse_vorgang WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [vorgangId],
  );
  if (!vorgang) throw new KasseZustandsFehler("Kassen-Vorgang nicht gefunden");
  if (vorgang.status !== "ABGESCHLOSSEN") {
    throw new KasseZustandsFehler(`Nur abgeschlossene Vorgaende sind stornierbar (Status ${vorgang.status})`);
  }
  const bereitsRueckerstattet = await db.one<{ summe: number | string }>(
    `SELECT COALESCE(SUM(ABS(brutto)), 0) AS summe FROM kasse_vorgang
      WHERE storniert_von_vorgang_id = ${placeholderAt(db.dialect, 1)} AND status = 'STORNIERT'`,
    [vorgangId],
  );
  const bereits = Number(bereitsRueckerstattet?.summe ?? 0);

  const brutto = Number(vorgang.brutto);
  const teil = opts?.betrag !== undefined;
  // Mehrere Teilrueckerstattungen sind erlaubt, bis der volle Betrag
  // zurueckerstattet ist (kumulativ, Cent-Toleranz). Der Betrag wird auf
  // das noch Offene gekappt wie bisher auf den vollen Betrag.
  const offenerRest = Math.max(0, brutto - bereits);
  const stornoBetrag = teil ? Math.min(Math.abs(Number(opts!.betrag)), offenerRest) : brutto;
  if (stornoBetrag <= 0) {
    throw new KasseZustandsFehler(
      bereits > 0
        ? `Vorgang ist bereits (${bereits.toFixed(2)} €) zurueckerstattet — es ist nichts mehr offen`
        : "Stornobetrag muss groesser als 0 sein",
    );
  }
  if (!teil && bereits > 0.005) {
    throw new KasseZustandsFehler(
      bereits >= brutto - 0.005
        ? "Vorgang ist bereits storniert"
        : `Es wurde bereits teilweiserückerstattet (${bereits.toFixed(2)} €) — fuer den Rest eine Teilrueckerstattung mit dem Restbetrag nutzen`,
    );
  }

  // Summen des Stornos (negativ).
  let netto: number;
  let ust: number;
  const stornoBrutto = -stornoBetrag;
  if (teil) {
    // Anteilig vom ORIGINAL-Vorgang (nicht 1.19 hart verdrahtet): funktioniert
    // fuer jeden USt-Satz (19/7/5) und fuer Kleinunternehmer (USt = 0).
    // Invariante: netto + ust == stornoBrutto.
    const faktor = stornoBetrag / brutto;
    ust = -Math.round(Number(vorgang.ust) * faktor * 100) / 100;
    netto = Math.round((stornoBrutto - ust) * 100) / 100;
  } else {
    netto = -Number(vorgang.netto);
    ust = -Number(vorgang.ust);
  }

  const positionen = await db.all<{
    artikel_id: number | null;
    bezeichnung: string;
    menge: number;
    einzelpreis: number;
    ust_satz: number;
  }>(
    `SELECT artikel_id, bezeichnung, menge, einzelpreis, ust_satz
       FROM kasse_position WHERE vorgang_id = ${placeholderAt(db.dialect, 1)} ORDER BY id`,
    [vorgangId],
  );
  const zahlungen = await db.all<{ art: string; betrag: number | string }>(
    `SELECT art, betrag FROM kasse_zahlung WHERE vorgang_id = ${placeholderAt(db.dialect, 1)} ORDER BY id`,
    [vorgangId],
  );

  const uuid = crypto.randomUUID();
  const jetzt = nowIso();
  const zahlungsart = (vorgang.zahlungsart || "BAR") as Zahlungsart;

  // Storno-ProcessData + TSE-Client. Strikte KassenSichV (Phase 3.1): der
  // Storno bekommt eine EIGENE TSE-Transaktion (Start A => Abschluss C =>
  // Signatur), damit auch die Rueckerstattung signiert und nachweisbar ist.
  const clientId = (await holeEinstellung(db, "tse_client_id")).trim() || "kasse-0001";
  const prozessTyp = "Kassenbeleg-V1";
  let ustSummen: Record<number, number>;
  let stornoZahlungen: Array<{ art: Zahlungsart; betrag: number }>;
  if (teil) {
    ustSummen = { 19: ust, 7: 0, 5: 0, 0: 0 };
    stornoZahlungen = [{ art: zahlungsart, betrag: stornoBrutto }];
  } else {
    ustSummen = ustSummenAusPositionen(
      positionen.map((p) => ({ menge: -p.menge, einzelpreis: p.einzelpreis, ustSatz: p.ust_satz })),
    );
    stornoZahlungen = zahlungen.map((z) => ({ art: z.art as Zahlungsart, betrag: -Number(z.betrag) }));
  }
  const prozessdaten = baueKassenbelegProcessData(stornoBrutto, ustSummen, stornoZahlungen);

  // TSE-Fehler => Ausfall-Zeitraum oeffnen (Plan 2.5). Das passiert AUSSERHALB
  // der Transaktion, damit der Eintrag erhalten bleibt, obwohl der Storno
  // zurueckgerollt wird (der Storno gilt erst mit Signatur als gebucht).
  try {
    const resultat = await db.transaction(async (tx) => {
    const inserted = await tx.one<{ id: number }>(
      `INSERT INTO kasse_vorgang
         (uuid, benutzer_id, kunde_id, rechnung_id, storniert_von_vorgang_id, status,
          netto, ust, brutto, waehrung, zahlungsart, notiz, erstellt_von, erstellt_am, storniert_am, finalisiert_am)
       VALUES (${placeholders(tx.dialect, 16)})
       RETURNING id`,
      [
        uuid,
        benutzerId,
        vorgang.kunde_id,
        vorgang.rechnung_id,
        vorgangId,
        "STORNIERT",
        netto,
        ust,
        stornoBrutto,
        "EUR",
        zahlungsart,
        teil ? `Teilrueckerstattung zu ${vorgang.uuid}` : `Storno zu ${vorgang.uuid}`,
        wer,
        jetzt,
        jetzt,
        jetzt,
      ],
    );
    const stornoId = inserted?.id ?? 0;

    if (teil) {
      // Teilrueckerstattung: eine Position ohne Artikelbezug.
      await tx.run(
        `INSERT INTO kasse_position (vorgang_id, artikel_id, bezeichnung, menge, einzelpreis, ust_satz, erstellt_am)
         VALUES (${placeholders(tx.dialect, 7)})`,
        [stornoId, null, "Teilrueckerstattung", -1, stornoBrutto, 19, jetzt],
      );
      await tx.run(
        `INSERT INTO kasse_zahlung (vorgang_id, art, betrag, terminal_referenz, erstellt_am)
         VALUES (${placeholders(tx.dialect, 5)})`,
        [stornoId, zahlungsart, stornoBrutto, "", jetzt],
      );
    } else {
      // Vollstorno: alle Positionen + Zahlungen negativ.
      for (const p of positionen) {
        await tx.run(
          `INSERT INTO kasse_position (vorgang_id, artikel_id, bezeichnung, menge, einzelpreis, ust_satz, erstellt_am)
           VALUES (${placeholders(tx.dialect, 7)})`,
          [stornoId, p.artikel_id, p.bezeichnung, -p.menge, p.einzelpreis, p.ust_satz, jetzt],
        );
      }
      for (const z of zahlungen) {
        await tx.run(
          `INSERT INTO kasse_zahlung (vorgang_id, art, betrag, terminal_referenz, erstellt_am)
           VALUES (${placeholders(tx.dialect, 5)})`,
          [stornoId, z.art, -Number(z.betrag), "", jetzt],
        );
      }
    }

    // Kanonische (negative) Zahlung — mindert den Bargeldbestand bei BAR.
    const importlauf = zahlungsart === "BAR" ? "KASSE" : `KASSE-${zahlungsart}`;
    let empfaenger = "";
    if (vorgang.kunde_id) {
      const kunde = await tx.one<{ vorname: string; nachname: string }>(
        `SELECT vorname, nachname FROM kunde WHERE id = ${placeholderAt(tx.dialect, 1)}`,
        [vorgang.kunde_id],
      );
      if (kunde) empfaenger = `${kunde.vorname} ${kunde.nachname}`.trim();
    }
    const zahlungInserted = await tx.one<{ id: number }>(
      `INSERT INTO zahlung (externe_id, buchungsdatum, empfaenger, zweck, betrag, importlauf, erstellt_am, erstellt_von, quelle)
       VALUES (${placeholders(tx.dialect, 9)})
       RETURNING id`,
      [`KASSE-${uuid}`, lokalIso(new Date()), empfaenger, stornoZweck(vorgangId, teil, positionen), stornoBrutto, importlauf, jetzt, wer, "KASSE"],
    );
    const zahlungId = zahlungInserted?.id ?? 0;

    // Eigene TSE-Transaktion fuer den Storno (Phase 3.1, strikte KassenSichV).
    // Grundregel wie beim Verkauf: Schliessen erst, wenn die Signatur vorliegt.
    // Ein TSE-Fehler wirft => die gesamte Storno-Transaktion rollt zurueck
    // (der Storno gilt erst mit Signatur als buchungsrelevant).
    let tseStart: TseTransaktionsStart;
    try {
      tseStart = await tse.startTransaktion(clientId);
    } catch (err) {
      throw new TseFehler(err instanceof Error ? err.message : String(err));
    }
    await tx.run(
      `INSERT INTO kasse_tse_transaktion (vorgang_id, tse_anbieter, client_id, transaktionsnummer, status, prozess_typ, prozessdaten, start_zeit, erstellt_am)
       VALUES (${placeholders(tx.dialect, 9)})`,
      [stornoId, tse.name, clientId, tseStart.transaktionsnummer, "GESTARTET", prozessTyp, prozessdaten, tseStart.zeit, jetzt],
    );
    let stornoSignatur: TseSignatur;
    try {
      stornoSignatur = await tse.abschliessen(clientId, tseStart.transaktionsnummer, prozessTyp, prozessdaten);
    } catch (err) {
      await tx.run(
        `UPDATE kasse_tse_transaktion SET status = 'FEHLER' WHERE vorgang_id = ${placeholderAt(tx.dialect, 1)} AND status = 'GESTARTET'`,
        [stornoId],
      );
      throw new TseFehler(err instanceof Error ? err.message : String(err));
    }
    let stornoSeriennummer = "";
    try {
      stornoSeriennummer = await tse.seriennummer();
    } catch { /* best effort */ }
    await tx.run(
      `UPDATE kasse_tse_transaktion
       SET status = 'ABGESCHLOSSEN', end_zeit = ${placeholderAt(tx.dialect, 1)}, signatur_zahler = ${placeholderAt(tx.dialect, 2)}, signatur = ${placeholderAt(tx.dialect, 3)}, tse_seriennummer = ${placeholderAt(tx.dialect, 4)}
       WHERE vorgang_id = ${placeholderAt(tx.dialect, 5)} AND status = 'GESTARTET'`,
      [stornoSignatur.zeit, stornoSignatur.signaturZaehler, stornoSignatur.signatur, stornoSeriennummer, stornoId],
    );

    await enqueueEvent(tx, EVENTS.KASSEN_VORGANG_ABGESCHLOSSEN, {
      vorgangId: stornoId,
      uuid,
      brutto: stornoBrutto,
      kundeId: vorgang.kunde_id,
      rechnungId: vorgang.rechnung_id,
      zahlungId,
      benutzer: wer,
      storno: true,
      storniertVonVorgangId: vorgangId,
      positionen: teil
        ? []
        : positionen.map((p) => ({
            artikelId: p.artikel_id,
            bezeichnung: p.bezeichnung,
            menge: -p.menge,
          })),
      zahlungen: [{ art: zahlungsart, betrag: stornoBrutto }],
    });

    await logAudit(tx, {
      benutzer: wer,
      aktion: teil ? "KASSE_VORGANG_TEILRUECKERSTATTET" : "KASSE_VORGANG_STORNIERT",
      objekt: `kasse_vorgang:${stornoId}`,
      detail: {
        storniertVon: vorgangId,
        stornoBrutto,
        teil,
        hinweis: teil ? "USt-Anteil anteilig berechnet (Faktor = Storno-/Original-Brutto)" : undefined,
      },
    });
      return { id: stornoId, uuid, stornoBrutto, teil, tseTransaktionsnummer: tseStart.transaktionsnummer };
    });
    await schliesseTseAusfall(db);
    return resultat;
  } catch (err) {
    if (err instanceof TseFehler) {
      await oeffneTseAusfall(db, wer, err.message);
    }
    throw err;
  }
}

// ---- Kassensturz (Plan 3.3) ----

