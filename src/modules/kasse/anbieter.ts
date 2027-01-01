/** Anbieter- und Beleg-Helfer der Kasse (aus kasse-service.ts ausgelagert). */
import type { Db } from "../../kernel/db/driver.js";
import { placeholders, placeholderAt } from "../../kernel/db/driver.js";
import { logAudit } from "../../kernel/audit/audit.js";
import { holeEinstellung } from "../../kernel/settings/service.js";
import type { TSEService } from "./tse/types.js";
import { StubTseService } from "./tse/stub.js";
import { SwissbitMiddlewareTseService } from "./tse/swissbit.js";
import type { ZahlungsterminalService } from "./zahlungsterminal.js";
import { StubZahlungsterminalService } from "./zahlungsterminal.js";
import { ZvtZahlungsterminalService } from "./zahlungsterminal-zvt.js";
export type Zahlungsart = "BAR" | "EC" | "UEBERWEISUNG" | "SONSTIG";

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
export async function stelleEcTerminalAn(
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
