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
import { placeholders, placeholderAt, nowIso } from "../../kernel/db/driver.js";
import { enqueueEvent, EVENTS } from "../../kernel/events/bus.js";
import { logAudit } from "../../kernel/audit/audit.js";
import { holeEinstellung } from "../../kernel/settings/service.js";
import type { TSEService, TseSignatur, TseTransaktionsStart } from "./tse/types.js";
import { StubTseService } from "./tse/stub.js";
import { SwissbitMiddlewareTseService } from "./tse/swissbit.js";
import type { ZahlungsterminalService } from "./zahlungsterminal.js";
import { StubZahlungsterminalService } from "./zahlungsterminal.js";
import { ZvtZahlungsterminalService } from "./zahlungsterminal-zvt.js";

export type Zahlungsart = "BAR" | "EC" | "UEBERWEISUNG" | "SONSTIG";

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
export function baueKassenbelegProcessData(
  brutto: number,
  ustSummen: Record<number, number>,
  zahlungen: Array<{ art: Zahlungsart; betrag: number }>,
): string {
  const r2 = (n: number) => n.toFixed(2);
  const ust = [19, 7, 5, 0].map((s) => r2(ustSummen[s] ?? 0)).join("_");
  const zahlArtDe: Record<Zahlungsart, string> = {
    BAR: "Bar",
    EC: "EC",
    UEBERWEISUNG: "Ueberweisung",
    SONSTIG: "Sonstige",
  };
  const zahlungenText = zahlungen.map((z) => `${r2(z.betrag)}:${zahlArtDe[z.art]}`).join("^");
  return `Beleg^${r2(brutto)}_${ust}^${zahlungenText}`;
}

/** USt-Summen je Satz aus den Positionen ( fuer den Beleg-ProcessData ). */
export function ustSummenAusPositionen(
  positionen: Array<{ menge: number; einzelpreis: number; ustSatz: number }>,
): Record<number, number> {
  const summen: Record<number, number> = { 19: 0, 7: 0, 5: 0, 0: 0 };
  for (const p of positionen) {
    const netto = p.menge * p.einzelpreis;
    const ust = netto * (p.ustSatz / 100);
    const schluessel = [19, 7, 5, 0].includes(p.ustSatz) ? p.ustSatz : 19;
    summen[schluessel] = (summen[schluessel] ?? 0) + ust;
  }
  return summen;
}

/**
 * TSE-Service aus den Einstellungen bauen (Settings vor .env-Defaults).
 * "stub" => StubTseService; "swissbit-middleware" => TCP-Client.
 */
export async function holeTseService(db: Db): Promise<TSEService> {
  const anbieter = (await holeEinstellung(db, "tse_anbieter")).trim() || "stub";
  if (anbieter === "swissbit-middleware") {
    const url = (await holeEinstellung(db, "tse_middleware_url")).trim();
    const [host, portRaw] = url.split(":");
    return new SwissbitMiddlewareTseService({
      host: host || "127.0.0.1",
      port: Number(portRaw || "25252"),
      clientId: (await holeEinstellung(db, "tse_client_id")).trim(),
      guid: (await holeEinstellung(db, "tse_guid")).trim(),
      timeoutMs: 5000,
    });
  }
  return new StubTseService(async () => {
    // Concurrency-sicher (Lasttest 5.1): Count(*)+1 hatte eine Race zwischen
    // Zaehler-Lesen und spaeterem Insert — zwei parallele Finalisierungen
    // lasen denselben Count und bekamen die gleiche Nummer. Stattdessen
    // Counter-Zeile (nummern_kontingent, Jahr 0 = TSE-Bereich) mit
    // Zeilen-Sperre: PG FOR UPDATE serialisiert, SQLite transaktional.
    // Deterministisch wachsend, eindeutige aufsteigende Nummern.
    return db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO nummern_kontingent (jahr, letzte_nummer) VALUES (${placeholders(tx.dialect, 1)}, 0)
         ON CONFLICT (jahr) DO NOTHING`,
        [0],
      );
      const sperre = tx.dialect === "postgres" ? " FOR UPDATE" : "";
      const zeile = await tx.one<{ letzte_nummer: number }>(
        `SELECT letzte_nummer FROM nummern_kontingent WHERE jahr = ${placeholders(tx.dialect, 1)}${sperre}`,
        [0],
      );
      const naechste = Number(zeile?.letzte_nummer ?? 0) + 1;
      await tx.run(
        `UPDATE nummern_kontingent SET letzte_nummer = ${placeholderAt(tx.dialect, 1)} WHERE jahr = ${placeholderAt(tx.dialect, 2)}`,
        [naechste, 0],
      );
      return naechste;
    });
  });
}

/**
 * EC-Terminal-Service aus den Einstellungen bauen. Aktuell nur Stub;
 * echte Geraete folgen (Schnittstelle wie beim TSE-Service).
 */
export async function holeZahlungsterminalService(db: Db): Promise<ZahlungsterminalService> {
  const anbieter = (await holeEinstellung(db, "ec_terminal_anbieter")).trim() || "stub";
  if (anbieter === "stub-fehler") {
    // Nur fuer Tests: Terminal immer nicht erreichbar (Offline-Fallback-Pfad).
    return new StubZahlungsterminalService(true);
  }
  if (anbieter === "stub") {
    return new StubZahlungsterminalService();
  }
  if (anbieter === "zvt" || anbieter === "verifone") {
    const url = (await holeEinstellung(db, "ec_terminal_url")).trim();
    const teile = url.split(":");
    const host = teile[0] || "";
    const port = Number(teile[1]) || 22000;
    if (!host) {
      throw new Error("EC-Terminal (ZVT): ec_terminal_url fehlt (erwartet host:port)");
    }
    return new ZvtZahlungsterminalService(host, port);
  }
  // Unbekannter Anbieter => Stub mit Warnung (kein harter Fehler).
  return new StubZahlungsterminalService();
}

/**
 * Offene EC-Zahlungen eines Vorgangs ans Terminal schicken.
 * - Nur Zahlungen OHNE bestehende terminal_referenz (Idempotenz).
 * - Terminal-Fehler => Offline-Fallback: Referenz bleibt leer, der
 *   Vorgang bleibt buchbar (manuelle EC-Erfassung).
 * - Erfolg => Referenz in kasse_zahlung festgeschrieben.
 */
async function stelleEcTerminalAn(
  db: Db,
  wer: string,
  zahlungen: Array<{ id: number; art: string; betrag: number | string; terminal_referenz: string }>,
): Promise<void> {
  const offeneEc = zahlungen.filter((z) => z.art === "EC" && !z.terminal_referenz);
  if (offeneEc.length === 0) return;
  const terminal = await holeZahlungsterminalService(db);
  for (const z of offeneEc) {
    try {
      const ergebnis = await terminal.zahlungSenden(Number(z.betrag));
      if (!ergebnis.bestaetigt) {
        throw new Error("Terminalzahlung nicht bestaetigt");
      }
      await db.run(
        `UPDATE kasse_zahlung SET terminal_referenz = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
        [ergebnis.referenz, z.id],
      );
      await logAudit(db, {
        benutzer: wer,
        aktion: "KASSE_EC_TERMINAL_BESTAETIGT",
        objekt: `kasse_zahlung:${z.id}`,
        detail: { referenz: ergebnis.referenz, betrag: Number(z.betrag), terminal: terminal.name },
      });
    } catch (err) {
      // Offline-Fallback: Vorgang bleibt buchbar, manuelle EC-Erfassung.
      await logAudit(db, {
        benutzer: wer,
        aktion: "KASSE_EC_TERMINAL_OFFLINE",
        objekt: `kasse_zahlung:${z.id}`,
        detail: { fehler: err instanceof Error ? err.message : String(err), hinweis: "manuelle EC-Erfassung noetig" },
      });
    }
  }
}

/**
 * Kassen-Vorgang anlegen (Status OFFEN). Betraege werden aus den
 * Positionen berechnet; die Zahlungssumme muss der Bruttosumme
 * entsprechen (keine Teilsummen-Randherei im Service).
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
      [`KASSE-${vorgang.uuid}`, nowIso().slice(0, 10), empfaenger, zweck, Number(vorgang.brutto), importlauf, nowIso(), wer, "KASSE"],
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
 *   Zahlung in der urspruenglichen Zahlungsart. USt-Anteil wird ueber 19%
 *   genaehert (der Exact-Split steht im Audit).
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
  const bereitsStorniert = await db.one<{ id: number }>(
    `SELECT id FROM kasse_vorgang
      WHERE storniert_von_vorgang_id = ${placeholderAt(db.dialect, 1)} AND status = 'STORNIERT'`,
    [vorgangId],
  );
  if (bereitsStorniert) {
    throw new KasseZustandsFehler("Vorgang ist bereits storniert");
  }

  const brutto = Number(vorgang.brutto);
  const teil = opts?.betrag !== undefined;
  const stornoBetrag = teil ? Math.min(Math.abs(Number(opts!.betrag)), brutto) : brutto;
  if (stornoBetrag <= 0) {
    throw new KasseZustandsFehler("Stornobetrag muss groesser als 0 sein");
  }

  // Summen des Stornos (negativ).
  let netto: number;
  let ust: number;
  const stornoBrutto = -stornoBetrag;
  if (teil) {
    const ustAnteil = Math.round((stornoBetrag - stornoBetrag / 1.19) * 100) / 100;
    ust = -ustAnteil;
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
      [`KASSE-${uuid}`, jetzt.slice(0, 10), empfaenger, stornoZweck(vorgangId, teil, positionen), stornoBrutto, importlauf, jetzt, wer, "KASSE"],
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
        hinweis: teil ? "USt-Anteil ueber 19% genaehert" : undefined,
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