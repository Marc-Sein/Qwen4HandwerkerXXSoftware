/**
 * Kernel-Event-Bus mit Transactional-Outbox (Plan Kap. 3.1).
 * Events werden im selben DB-Transaktionsschritt wie die fachliche Änderung
 * in die Outbox-Tabelle geschrieben; ein Hintergrundprozess stellt zuverlässig zu.
 */
import type { Db } from "../db/driver.js";
import { placeholders, placeholderAt, nowIso } from "../db/driver.js";

/** Event-Typen laut Plan (Kap. 3.1) + ein Beispiel-Event für Phase 1. */
export const EVENTS = {
  KUNDEN_ANGELEGT: "KundeAngelegt",
  RECHNUNG_FINALISIERT: "RechnungFinalisiert",
  ZAHLUNG_ZUGEORDNET: "ZahlungZugeordnet",
  RECHNUNG_UEBERFAELLIG: "RechnungUeberfaellig",
  TERMIN_ABGESCHLOSSEN: "TerminAbgeschlossen",
  GUTSCHRIFT_FINALISIERT: "GutschriftFinalisiert",
  /** E-Rechnung als Email-Anhang erkannt (Phase 4): Original + Erkennung. */
  E_RECHNUNG_EMPFANGEN: "ERechnungEmpfangen",
  /** Kassen-Vorgang finalisiert (Kasse-Modul): TSE-transaktion abgeschlossen. */
  KASSEN_VORGANG_ABGESCHLOSSEN: "KassenVorgangAbgeschlossen",
  /** Lager-Buchung gebucht (Lager-Modul): Bestand eines Artikels geaendert. */
  LAGER_BEWEGUNG_GEBUCHT: "LagerBewegungGebucht",
} as const;

export type EventTyp = (typeof EVENTS)[keyof typeof EVENTS];

/** Event in die Outbox schreiben — MUSS innerhalb der fachlichen Transaktion aufgerufen werden. */
export async function enqueueEvent(
  tx: Db,
  eventTyp: string,
  payload: unknown,
): Promise<void> {
  await tx.run(
    `INSERT INTO outbox (event_typ, payload, erstellt_am) VALUES (${placeholders(tx.dialect, 3)})`,
    [eventTyp, JSON.stringify(payload ?? null), nowIso()],
  );
}

export type EventHandler = (payload: any) => Promise<void> | void;

export class EventBus {
  private handlers = new Map<string, EventHandler[]>();

  subscribe(eventTyp: string, handler: EventHandler): void {
    const list = this.handlers.get(eventTyp) ?? [];
    list.push(handler);
    this.handlers.set(eventTyp, list);
  }

  /**
   * Stellt offene Outbox-Einträge an die Abonnenten zu und markiert sie verarbeitet.
   * Wird vom Hintergrundprozess (alle paar Sekunden) sowie manuell aufgerufen.
   */
  async dispatchPending(db: Db, limit = 100): Promise<number> {
    const offen = await db.all<{ id: number; event_typ: string; payload: string }>(
      `SELECT id, event_typ, payload FROM outbox
       WHERE verarbeitet_am IS NULL
       ORDER BY id
       LIMIT ${limit}`,
    );
    for (const eintrag of offen) {
      // Pro Event isolieren: ein werfender Handler darf weder die Schleife
      // abbrechen noch Folge-Events blockieren. Fehlerhafte Einträge bleiben
      // unmarkiert (Retry im nächsten Lauf), der Rest wird verarbeitet.
      try {
        const handlers = this.handlers.get(eintrag.event_typ) ?? [];
        let payload: unknown;
        try {
          payload = JSON.parse(eintrag.payload);
        } catch {
          payload = null;
        }
        for (const handler of handlers) {
          await handler(payload);
        }
        await db.run(
          `UPDATE outbox SET verarbeitet_am = ${placeholderAt(db.dialect, 1)} WHERE id = ${placeholderAt(db.dialect, 2)}`,
          [nowIso(), eintrag.id],
        );
      } catch (err) {
        console.error("[event-dispatch]", eintrag.id, eintrag.event_typ, err);
      }
    }
    return offen.length;
  }
}

/** Hintergrundprozess: stellt Outbox-Events regelmäßig zu (Plan Kap. 3.1). */
export function startEventLoop(db: Db, bus: EventBus, intervalMs = 5000): NodeJS.Timeout {
  return setInterval(() => {
    bus
      .dispatchPending(db)
      .catch((err) => console.error("[event-loop]", err));
  }, intervalMs);
}
