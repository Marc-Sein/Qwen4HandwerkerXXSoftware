/**
 * Offline-Queue: Schreib-Aktionen (POST/PUT/DELETE), deren fetch wegen
 * fehlender Verbindung scheitert, werden hier zwischengespeichert und bei
 * Reconnect automatisch erneut gesendet. Jede Aktion traegt einen
 * Idempotenz-Schluessel, damit ein Replay nach einem halb erfolgreichen
 * Versuch serverseitig nicht doppelt angelegt wird.
 */

export interface OfflineEintrag {
  id: string;
  pfad: string;
  methode: string;
  body: unknown;
  idempotenzSchluessel: string;
  erstelltAm: string;
}

const SCHLUESSEL = "handwerkspro-offline-queue";

export function neuSchluessel(): string {
  return `offline-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ladeQueue(): OfflineEintrag[] {
  try {
    const roh = localStorage.getItem(SCHLUESSEL);
    if (!roh) return [];
    const liste = JSON.parse(roh) as OfflineEintrag[];
    return Array.isArray(liste) ? liste : [];
  } catch {
    return [];
  }
}

function speichereQueue(liste: OfflineEintrag[]) {
  try {
    localStorage.setItem(SCHLUESSEL, JSON.stringify(liste));
  } catch {
    /* Speicher voll — Eintrag geht verloren, aber keine Ausnahme */
  }
}

export function wartendeAnzahl(): number {
  return ladeQueue().length;
}

export function inQueue(pfad: string, methode: string, body: unknown, idempotenzSchluessel: string) {
  const liste = ladeQueue();
  liste.push({ id: neuSchluessel(), pfad, methode, body, idempotenzSchluessel, erstelltAm: new Date().toISOString() });
  speichereQueue(liste);
}

/** Sendet alle wartenden Eintraege der Reihe nach. Stoppt bei Netzwerkfehler
 *  oder HTTP-Fehler (Eintrag bleibt in der Queue). Liefert die Anzahl
 *  erfolgreich nachgesendeter Aktionen. */
export async function synchronisiere(): Promise<number> {
  let gesendet = 0;
  for (;;) {
    const liste = ladeQueue();
    const eintrag = liste[0];
    if (!eintrag) break;
    let res: Response;
    try {
      res = await fetch(eintrag.pfad, {
        method: eintrag.methode,
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "x-idempotenz-schluessel": eintrag.idempotenzSchluessel,
        },
        body: eintrag.body !== undefined ? JSON.stringify(eintrag.body) : undefined,
      });
    } catch {
      break; // noch offline
    }
    if (!res.ok) break; // HTTP-Fehler: Eintrag bleibt, Nutzer entscheidet
    speichereQueue(liste.slice(1));
    gesendet++;
  }
  return gesendet;
}

export function loescheQueue() {
  try {
    localStorage.removeItem(SCHLUESSEL);
  } catch {
    /* ignore */
  }
}
