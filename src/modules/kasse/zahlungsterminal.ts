/**
 * Zahlungsterminal-Schnittstelle (EC-Geraet) — analog zum TSE-Service.
 *
 * Wunsch des Nutzers: "die Kasse steuert direkt das EC-Geraet und gibt
 * den Preis vor". Der Service schickt den Betrag an das Terminal, wartet
 * auf die Bestaetigung und liefert eine Referenz, die in
 * `kasse_zahlung.terminal_referenz` festgeschrieben wird.
 *
 * Offline-Fallback (Plan 1.6): Ist das Terminal nicht erreichbar,
 * bleibt der Vorgang buchbar — manuelle EC-Erfassung oder Barzahlung.
 * Ein Terminal-Fehler blockiert die Kasse NICHT (nur ein TSE-Fehler tut
 * das, weil die Zahlung ohne Signatur nicht gilt).
 *
 * Echte Geraete (z. B. Ingenico/Verifone/SUMUP over LAN/USB) folgen als
 * weitere Implementierungen; die Schnittstelle bleibt gleich.
 */
import { nowIso } from "../../kernel/db/driver.js";

export interface TerminalZahlungStatus {
  erreichbar: boolean;
  meldung: string;
}

export interface TerminalZahlungErgebnis {
  /** true = Terminal hat die Zahlung bestaetigt. */
  bestaetigt: boolean;
  /** Geraete-/Transaktionsreferenz des Terminals (festzuschreiben). */
  referenz: string;
  zeit: string;
}

export interface ZahlungsterminalService {
  name: string;
  /** Geraet verbinden/pruefen (best effort). */
  initialisieren(): Promise<void>;
  status(): Promise<TerminalZahlungStatus>;
  /** Betrag an das Terminal senden und auf Bestaetigung warten. */
  zahlungSenden(betrag: number): Promise<TerminalZahlungErgebnis>;
}

/**
 * Stub fuer Entwicklung/Test: deterministische Referenz, immer
 * bestaetigt — `fehlerModus` laesst zahlungSenden werfen (Offline-Fall).
 */
export class StubZahlungsterminalService implements ZahlungsterminalService {
  readonly name = "stub-ec";

  constructor(private readonly fehlerModus = false) {}

  async initialisieren(): Promise<void> {
    /* Stub: nichts zu verbinden. */
  }

  async status(): Promise<TerminalZahlungStatus> {
    if (this.fehlerModus) {
      return { erreichbar: false, meldung: "EC-Terminal (Stub) im Fehlermodus — nicht erreichbar" };
    }
    return { erreichbar: true, meldung: "EC-Terminal (Stub) erreichbar" };
  }

  async zahlungSenden(betrag: number): Promise<TerminalZahlungErgebnis> {
    if (this.fehlerModus) {
      throw new Error("EC-Terminal (Stub) nicht erreichbar");
    }
    return {
      bestaetigt: true,
      referenz: `STUB-EC-${Math.round(betrag * 100)}`,
      zeit: nowIso(),
    };
  }
}