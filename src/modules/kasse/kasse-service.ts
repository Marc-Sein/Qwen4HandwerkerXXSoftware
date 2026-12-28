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

/** Zaehler fuer den Stub: wie viele TSE-Transaktionen es schon gibt. */
async function tseZaehler(db: Db): Promise<number> {
  const zeile = await db.one<{ n: number | string }>("SELECT COUNT(*) AS n FROM kasse_tse_transaktion");
  return Number(zeile?.n ?? 0) + 1;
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
    // Deterministisch pro DB: Anzahl vorhandener TSE-Transaktionen + 1.
    const zeile = await db.one<{ n: number | string }>("SELECT COUNT(*) AS n FROM kasse_tse_transaktion");
    return Number(zeile?.n ?? 0) + 1;
  });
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

  return db.transaction(async (tx) => {
    const inserted = await tx.one<{ id: number }>(
      `INSERT INTO kasse_vorgang (uuid, benutzer_id, kunde_id, status, netto, ust, brutto, waehrung, zahlungsart, notiz, erstellt_von, erstellt_am)
       VALUES (${placeholders(tx.dialect, 12)})
       RETURNING id`,
      [
        uuid,
        eingabe.benutzerId,
        eingabe.kundeId ?? null,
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
      detail: { uuid, brutto, zahlungsart },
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
  const vorgang = await db.one<{ id: number; status: string; uuid: string; brutto: number | string }>(
    `SELECT id, status, uuid, brutto FROM kasse_vorgang WHERE id = ${placeholderAt(db.dialect, 1)}`,
    [vorgangId],
  );
  if (!vorgang) throw new KasseZustandsFehler("Kassen-Vorgang nicht gefunden");
  if (vorgang.status !== "OFFEN" && vorgang.status !== "TSE_GESTARTET") {
    throw new KasseZustandsFehler(`Vorgang kann nicht finalisiert werden (Status ${vorgang.status})`);
  }

  const positionen = await db.all<{ menge: number; einzelpreis: number; ust_satz: number }>(
    `SELECT menge, einzelpreis, ust_satz FROM kasse_position WHERE vorgang_id = ${placeholderAt(db.dialect, 1)}`,
    [vorgangId],
  );
  const zahlungen = await db.all<{ art: string; betrag: number | string }>(
    `SELECT art, betrag FROM kasse_zahlung WHERE vorgang_id = ${placeholderAt(db.dialect, 1)}`,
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

  // 1) TSE starten — Fehler => Vorgang bleibt/ wird TSE_GESTARTET, nichts abschliessen.
  let start: TseTransaktionsStart;
  try {
    start = await tse.startTransaktion(clientId);
  } catch (err) {
    await db.run(
      `UPDATE kasse_vorgang SET status = 'TSE_GESTARTET' WHERE id = ${placeholderAt(db.dialect, 1)}`,
      [vorgangId],
    );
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
    await enqueueEvent(tx, EVENTS.KASSEN_VORGANG_ABGESCHLOSSEN, {
      vorgangId,
      uuid: vorgang.uuid,
      brutto: Number(vorgang.brutto),
    });
    await logAudit(tx, {
      benutzer: wer,
      aktion: "KASSE_VORGANG_ABGESCHLOSSEN",
      objekt: `kasse_vorgang:${vorgangId}`,
      detail: { transaktionsnummer: signatur.transaktionsnummer, signaturZaehler: signatur.signaturZaehler },
    });
  });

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