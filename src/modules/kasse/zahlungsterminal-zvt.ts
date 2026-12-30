/**
 * ZVT-Zahlungsterminal — Kassenprotokoll ZVT (VdTH) ueber TCP/IP.
 *
 * Herstellerunabhaengiges Protokoll zwischen Kasse (ECR) und Kartenterminal
 * (PT). Die Kasse schickt den Betrag (Authorization 06 01), der Kunde zahlt
 * am Terminal, das Terminal meldet das Ergebnis per Status-Information
 * (04 0F) und schliesst mit Completion (06 0F, Erfolg) oder Abort (06 1E).
 *
 * Transport TCP/IP: APDU roh (ohne DLE/STX/ETX/CRC):
 *   Steuerfeld (2 Byte: Klasse+Instr) + Laenge (1 Byte) + Daten.
 * Bestaetigung der Kasse: 80 00 00.
 *
 * Betrag (Tag 04): 6 Byte BCD packed, Wert in Cent.
 * Result-Code (Tag 27 in 04 0F): 00 = Erfolg.
 *
 * Offline-Fallback: Ist das Terminal nicht erreichbar oder antwortet nicht,
 * wird geworfen — der Kassen-Vorgang bleibt buchbar (stelleEcTerminalAn faengt
 * das ab und auditiert KASSE_EC_TERMINAL_OFFLINE).
 */
import * as net from "node:net";
import { nowIso } from "../../kernel/db/driver.js";
import type {
  ZahlungsterminalService,
  TerminalZahlungStatus,
  TerminalZahlungErgebnis,
} from "./zahlungsterminal.js";

/** Betrag (Euro) als 6-Byte-BCD-Integer in Cent. */
function betragBcd(betrag: number): Buffer {
  const cents = Math.round(betrag * 100);
  const buf = Buffer.alloc(6);
  let v = cents;
  for (let i = 5; i >= 0; i--) {
    const lo = v % 10;
    v = Math.floor(v / 10);
    const hi = v % 10;
    v = Math.floor(v / 10);
    buf[i] = hi * 16 + lo;
  }
  return buf;
}

function hexKurz(b: Buffer): string {
  return [...b].map((x) => x.toString(16).padStart(2, "0").toUpperCase()).join("");
}

export class ZvtZahlungsterminalService implements ZahlungsterminalService {
  readonly name = "zvt";

  constructor(private readonly host: string, private readonly port: number) {}

  async initialisieren(): Promise<void> {
    /* Verbindung wird je Vorgang geoeffnet. */
  }

  async status(): Promise<TerminalZahlungStatus> {
    return await new Promise((resolve) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      let done = false;
      const fin = (erreichbar: boolean, meldung: string) => {
        if (done) return;
        done = true;
        sock.destroy();
        resolve({ erreichbar, meldung });
      };
      sock.setTimeout(3000);
      sock.on("connect", () => fin(true, "EC-Terminal (ZVT) erreichbar (" + this.host + ":" + this.port + ")"));
      sock.on("timeout", () => fin(false, "EC-Terminal (ZVT): Zeitueberschreitung"));
      sock.on("error", (e) => fin(false, "EC-Terminal (ZVT) nicht erreichbar: " + e.message));
    });
  }

  async zahlungSenden(betrag: number): Promise<TerminalZahlungErgebnis> {
    const sock = net.createConnection({ host: this.host, port: this.port });
    await new Promise<void>((resolve, reject) => {
      sock.setTimeout(5000);
      sock.once("connect", () => { sock.setTimeout(0); resolve(); });
      sock.once("timeout", () => reject(new Error("ZVT: Zeitueberschreitung bei Verbindung")));
      sock.once("error", (e) => reject(e));
    });

    return await new Promise<TerminalZahlungErgebnis>((resolve, reject) => {
      let buffer = Buffer.alloc(0);
      let bestaetigt: boolean | null = null;
      let referenz = "";
      let fertig = false;

      const timer = setTimeout(() => {
        if (!fertig) { cleanup(); reject(new Error("ZVT: keine Terminalantwort (Zeitueberschreitung)")); }
      }, 180000);

      const cleanup = () => { fertig = true; clearTimeout(timer); sock.destroy(); };
      const sendAck = () => sock.write(Buffer.from([0x80, 0x00, 0x00]));

      // Status-Information (04 0F): [27<result-code>] [tx-data...]
      const parseStatus = (daten: Buffer) => {
        if (daten.length < 2 || daten[0] !== 0x27) return;
        bestaetigt = daten[1] === 0x00;
        const tx = daten.subarray(2);
        const festeLaenge: Record<number, number> = {
          0x04: 6, 0x0b: 3, 0x0c: 3, 0x0d: 2, 0x17: 2, 0x19: 1, 0x29: 4, 0x49: 2, 0x87: 2,
        };
        const teile: string[] = [];
        let i = 0;
        while (i < tx.length) {
          const tag = tx[i] ?? 0;
          if (tag === 0x0b) teile.push("T" + hexKurz(tx.subarray(i + 1, i + 4)));
          else if (tag === 0x87) teile.push("B" + hexKurz(tx.subarray(i + 1, i + 3)));
          else if (0x29 === tag) teile.push("G" + hexKurz(tx.subarray(i + 1, i + 5)));
          const laenge = festeLaenge[tag];
          i += laenge !== undefined ? 1 + laenge : 1;
        }
        if (teile.length > 0) referenz = teile.join("-");
      };

      sock.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 3) {
          let laenge = buffer[2] ?? 0;
          let kopf = 3;
          if (laenge === 0xff) {
            if (buffer.length < 6) break;
            laenge = (buffer[3] ?? 0) + (buffer[4] ?? 0) * 256;
            kopf = 6;
          }
          if (buffer.length < kopf + laenge) break;
          const apdu = buffer.subarray(0, kopf + laenge);
          buffer = buffer.subarray(kopf + laenge);
          const klasse = apdu[0];
          const instr = apdu[1];
          const daten = apdu.subarray(kopf);
          if (klasse === 0x04 && instr === 0x0f) {
            parseStatus(daten);
            sendAck();
          } else if (klasse === 0x06 && instr === 0x0f) {
            sendAck();
            if (bestaetigt === null) bestaetigt = true;
            cleanup();
            resolve({ bestaetigt: bestaetigt ?? true, referenz: referenz || "ZVT-" + Date.now(), zeit: nowIso() });
          } else if (klasse === 0x06 && instr === 0x1e) {
            sendAck();
            cleanup();
            resolve({ bestaetigt: false, referenz: referenz || "", zeit: nowIso() });
          }
          // sonstige APDUs (z. B. Intermediate-Status) werden ignoriert.
        }
      });

      sock.on("error", (e) => { if (!fertig) { cleanup(); reject(e); } });
      sock.on("close", () => { if (!fertig) { cleanup(); reject(new Error("ZVT: Verbindung geschlossen")); } });

      // Authorization (06 01): Tag 04 + Betrag-BCD.
      const daten = Buffer.concat([Buffer.from([0x04]), betragBcd(betrag)]);
      sock.write(Buffer.concat([Buffer.from([0x06, 0x01, daten.length]), daten]));
    });
  }
}
