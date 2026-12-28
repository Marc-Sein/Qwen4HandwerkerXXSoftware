/**
 * Stub-TSE fuer Entwicklung und Tests — deterministisch, NICHT
 * zertifiziert (klare Markierung ueber `zertifiziert = false`).
 *
 * Signatur = HMAC-SHA256 ueber (clientId|transNr|prozessTyp|prozessdaten|
 * zaehler). Der Zaehler kommt vom Aufrufer (Kassen-Service) aus der DB,
 * damit er auch nach Neustarts deterministisch waechst — Tests koennen
 * Signaturen reproduzieren pruefen.
 *
 * `fehlerModus` laesst startTransaktion/abschliessen werfen — damit sind
 * die Fehlerpfade (TSE nicht erreichbar, Neustart waehrend Transaktion)
 * testbar, ohne dass ein echtes Gerat benoetigt wird.
 */
import * as crypto from "node:crypto";
import { nowIso } from "../../../kernel/db/driver.js";
import type { TSEService, TseInfo, TseSignatur, TseStatus, TseTransaktionsStart } from "./types.js";

const STUB_SCHLUESSEL = "handwerkspro-stub-tse-schluessel-nicht-zertifiziert";

export class StubTseService implements TSEService {
  readonly name = "stub";
  readonly zertifiziert = false;

  constructor(
    private readonly zaehler: () => number | Promise<number>,
    private readonly fehlerModus = false,
  ) {}

  async initialisieren(): Promise<void> {
    /* Stub: nichts zu verbinden. */
  }

  async status(): Promise<TseStatus> {
    if (this.fehlerModus) {
      return { erreichbar: false, meldung: "TSE (Stub) im Fehlermodus — nicht erreichbar" };
    }
    return { erreichbar: true, meldung: "TSE (Stub) erreichbar — NICHT zertifiziert (nur Dev/Test)" };
  }

  async startTransaktion(clientId: string): Promise<TseTransaktionsStart> {
    if (this.fehlerModus) throw new Error("TSE (Stub) nicht erreichbar");
    return { transaktionsnummer: String(await this.zaehler()), zeit: nowIso() };
  }

  async aktualisieren(
    clientId: string,
    transaktionsnummer: string,
    prozessTyp: string,
    prozessdaten: string,
  ): Promise<TseSignatur> {
    if (this.fehlerModus) throw new Error("TSE (Stub) nicht erreichbar");
    return this.signiere(clientId, transaktionsnummer, prozessTyp, prozessdaten);
  }

  async abschliessen(
    clientId: string,
    transaktionsnummer: string,
    prozessTyp: string,
    prozessdaten: string,
  ): Promise<TseSignatur> {
    if (this.fehlerModus) throw new Error("TSE (Stub) nicht erreichbar");
    return this.signiere(clientId, transaktionsnummer, prozessTyp, prozessdaten);
  }

  async seriennummer(): Promise<string> {
    return "STUB-TSE-000000";
  }

  async info(): Promise<TseInfo> {
    return {
      seriennummer: "STUB-TSE-000000",
      signaturAlgorithmus: "HMAC-SHA256 (Stub, nicht zertifiziert)",
    };
  }

  async offeneTransaktionen(_clientId: string): Promise<string[]> {
    return [];
  }

  private async signiere(
    clientId: string,
    transaktionsnummer: string,
    prozessTyp: string,
    prozessdaten: string,
  ): Promise<TseSignatur> {
    const zaehler = await this.zaehler();
    const signatur = crypto
      .createHmac("sha256", STUB_SCHLUESSEL)
      .update(`${clientId}|${transaktionsnummer}|${prozessTyp}|${prozessdaten}|${zaehler}`)
      .digest("hex");
    return {
      transaktionsnummer,
      zeit: nowIso(),
      signaturZaehler: String(zaehler),
      signatur,
    };
  }
}