/**
 * Swissbit-TSE ueber die AXXIS TSE-Middleware (TCP-Socket).
 *
 * Protokoll laut offizieller Middleware-Doku (tse-easy.de, v2.x):
 * Der Client sendet einen Request ` <Code>-<GUID>[-<TransNr>][@<Nutzdaten>] `;
 * die Antwort Felder sind mit "@" getrennt. Die Middleware uebersetzt die
 * GUID zurueck in die ClientID der Kasse.
 *
 *   A-<GUID>                          Transaktion starten   -> <TransNr>@<StartTime>
 *   B-<GUID>-<TransNr>@<Typ>@<Daten>  Update                -> <TransNr>@<UpdTime>@<SigNr>@<Signatur>
 *   C-<GUID>-<TransNr>@<Typ>@<Daten>  Abschluss             -> <TransNr>@<EndTime>@<SigNr>@<Signatur>
 *   D-<GUID>                          KeepAlive             -> "ping okay" | "TSE busy"
 *   E-<GUID>                          PublicKey (Base64)
 *   F-<GUID>                          TSE-Seriennummer (Octet-String)
 *   G-<GUID>                          SigAlgo@TimeFormat@SDK@Prog@System@Arch
 *   H-<GUID>                          ZertifikatEnde@Signaturen@Bloecke@Selftest
 *   I-<GUID>                          offene Transaktionen  -> <Anzahl>@<nr1>;<nr2>
 *
 * Wichtig aus der Doku: Die TSE-Firmware kann NICHT auslesen, welche
 * ClientID eine Transaktion geoeffnet hat — offene Transaktionen muss die
 * Kasse selbst merken. Deshalb persistiert der Kassen-Service jeden TSE-
 * Schritt in der DB (Neustart-Wiederherstellung).
 *
 * Hinweis: Die Middleware muss in der Konfigurationssektion "clients"
 * diese GUID/ClientID kennen, sonst lehnt sie den Request ab.
 */
import * as net from "node:net";
import type { TSEService, TseInfo, TseSignatur, TseStatus, TseTransaktionsStart } from "./types.js";

/** Request-Bau — pur, damit ohne Socket testbar. */
export function baueAnfrage(code: string, guid: string, transNr?: string, daten?: string): string {
  let anfrage = `${code}-${guid}`;
  if (transNr !== undefined) anfrage += `-${transNr}`;
  if (daten !== undefined) anfrage += `@${daten}`;
  return anfrage;
}

/** Antwort mit "@"-Feldern parsen; wirft bei zu wenigen Feldern. */
export function parseFelder(text: string, erwartet: number): string[] {
  const felder = text.trim().split("@");
  if (felder.length < erwartet) {
    throw new Error(`Unerwartete TSE-Antwort (${felder.length} von ${erwartet} Feldern): ${text}`);
  }
  return felder;
}

export interface SwissbitKonfiguration {
  host: string;
  port: number;
  /** ClientID der Kasse (Seriennummer) — wird mitgespeichert, der
   *  Request traegt die GUID (die Middleware uebersetzt). */
  clientId: string;
  guid: string;
  timeoutMs: number;
}

export class SwissbitMiddlewareTseService implements TSEService {
  readonly name = "swissbit-middleware";
  readonly zertifiziert = true;

  constructor(private readonly konfig: SwissbitKonfiguration) {}

  /** Ein Request senden und die Antwort als Text zurueckgeben. */
  private anfrage(request: string): Promise<string> {
    const { host, port, timeoutMs } = this.konfig;
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port });
      let buffer = "";
      let settled = false;
      const finish = (err: Error | null, text?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (err) reject(err);
        else resolve(text ?? "");
      };
      const timer = setTimeout(() => finish(new Error(`TSE-Middleware hat nicht geantwortet (${host}:${port})`)), timeoutMs);
      socket.setTimeout(timeoutMs);
      socket.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
      });
      socket.on("error", (err: Error) => finish(err));
      socket.on("close", () => finish(null, buffer));
      socket.on("timeout", () => finish(new Error(`TSE-Middleware Zeitueberschreitung (${host}:${port})`)));
      socket.write(`${request}\r\n`);
    });
  }

  async initialisieren(): Promise<void> {
    const antwort = await this.anfrage(baueAnfrage("D", this.konfig.guid));
    if (!antwort.includes("ping okay")) {
      throw new Error(`TSE-Middleware nicht bereit: ${antwort || "keine Antwort"}`);
    }
  }

  async status(): Promise<TseStatus> {
    try {
      const antwort = await this.anfrage(baueAnfrage("D", this.konfig.guid));
      if (antwort.includes("ping okay")) {
        return { erreichbar: true, meldung: "TSE-Middleware erreichbar" };
      }
      return { erreichbar: false, meldung: `TSE busy: ${antwort}` };
    } catch (err) {
      return { erreichbar: false, meldung: err instanceof Error ? err.message : String(err) };
    }
  }

  async startTransaktion(_clientId: string): Promise<TseTransaktionsStart> {
    const antwort = await this.anfrage(baueAnfrage("A", this.konfig.guid));
    const felder = parseFelder(antwort, 2);
    return { transaktionsnummer: felder[0]!, zeit: felder[1]! };
  }

  async aktualisieren(
    clientId: string,
    transaktionsnummer: string,
    prozessTyp: string,
    prozessdaten: string,
  ): Promise<TseSignatur> {
    const antwort = await this.anfrage(
      baueAnfrage("B", this.konfig.guid, transaktionsnummer, `${prozessTyp}@${prozessdaten}`),
    );
    return this.signaturAusAntwort(antwort);
  }

  async abschliessen(
    clientId: string,
    transaktionsnummer: string,
    prozessTyp: string,
    prozessdaten: string,
  ): Promise<TseSignatur> {
    const antwort = await this.anfrage(
      baueAnfrage("C", this.konfig.guid, transaktionsnummer, `${prozessTyp}@${prozessdaten}`),
    );
    return this.signaturAusAntwort(antwort);
  }

  async seriennummer(): Promise<string> {
    const antwort = await this.anfrage(baueAnfrage("F", this.konfig.guid));
    return antwort.trim();
  }

  async info(): Promise<TseInfo> {
    const info: TseInfo = {};
    try {
      info.oeffentlicherSchluessel = (await this.anfrage(baueAnfrage("E", this.konfig.guid))).trim() || undefined;
    } catch { /* best effort */ }
    try {
      info.seriennummer = (await this.anfrage(baueAnfrage("F", this.konfig.guid))).trim() || undefined;
    } catch { /* best effort */ }
    try {
      const g = parseFelder(await this.anfrage(baueAnfrage("G", this.konfig.guid)), 6);
      info.signaturAlgorithmus = g[0];
    } catch { /* best effort */ }
    try {
      const h = parseFelder(await this.anfrage(baueAnfrage("H", this.konfig.guid)), 4);
      info.zertifikatEnde = h[0];
      info.signaturAnzahl = h[1];
      info.naechsterSelbsttest = h[3];
    } catch { /* best effort */ }
    return info;
  }

  async offeneTransaktionen(_clientId: string): Promise<string[]> {
    const antwort = await this.anfrage(baueAnfrage("I", this.konfig.guid));
    const felder = parseFelder(antwort, 2);
    const liste = felder[1]?.trim() ?? "";
    if (!liste) return [];
    return liste.split(";").map((s) => s.trim()).filter(Boolean);
  }

  private signaturAusAntwort(antwort: string): TseSignatur {
    const felder = parseFelder(antwort, 4);
    return {
      transaktionsnummer: felder[0]!,
      zeit: felder[1]!,
      signaturZaehler: felder[2]!,
      signatur: felder[3]!,
    };
  }
}