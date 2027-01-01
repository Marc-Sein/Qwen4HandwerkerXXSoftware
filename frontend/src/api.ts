/** Dünner API-Client: Cookies, Klartext-Fehler, Sitzungs-Verlust-Callback. */
import { inQueue, neuSchluessel } from "./offline";

export interface Benutzer {
  name: string;
  rolle: string;
}

export class ApiError extends Error {}

let sitzungVerlorenHandler: (() => void) | null = null;
export function setSitzungVerloren(fn: (() => void) | null) {
  sitzungVerlorenHandler = fn;
}

export async function api<T>(pfad: string, methode = "GET", body?: unknown): Promise<T> {
  const init: RequestInit = { method: methode, credentials: "same-origin" };
  const schreibend = methode !== "GET" && methode !== "HEAD";
  const idempotenzSchluessel = schreibend ? neuSchluessel() : undefined;
  if (body !== undefined) {
    init.headers = { "content-type": "application/json", ...(idempotenzSchluessel ? { "x-idempotenz-schluessel": idempotenzSchluessel } : {}) };
    init.body = JSON.stringify(body);
  } else if (idempotenzSchluessel) {
    init.headers = { "x-idempotenz-schluessel": idempotenzSchluessel };
  }
  let res: Response;
  try {
    res = await fetch(pfad, init);
  } catch {
    // Nur Netzwerkfehler landen in der Offline-Queue — HTTP-Fehler sind
    // echte Antworten des Servers und werden nicht erneut gesendet.
    if (schreibend && idempotenzSchluessel) {
      inQueue(pfad, methode, body, idempotenzSchluessel);
      throw new ApiError("Offline: Änderung wird gespeichert und später gesendet.");
    }
    throw new ApiError("Server nicht erreichbar — bitte Verbindung prüfen.");
  }
  if (res.status === 401) {
    sitzungVerlorenHandler?.();
    throw new ApiError("Nicht angemeldet");
  }
  if (!res.ok) {
    let meldung = `HTTP ${res.status}`;
    try {
      const json = (await res.json()) as { fehler?: string };
      if (json.fehler) meldung = json.fehler;
    } catch {
      /* bleibt Default */
    }
    throw new ApiError(meldung);
  }
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError(`Server-Antwort nicht lesbar (HTTP ${res.status}).`);
  }
}

/**
 * Lädt ein Roht-Dokument (z. B. eine PDF) und liefert es als Base64 —
 * fuer E-Mail-Anhaenge (der Versand-Endpoint nimmt `anhaenge:[{dateiname,base64}]`).
 */
export async function ladeBase64(pfad: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(pfad, { credentials: "same-origin" });
  } catch {
    throw new ApiError("Server nicht erreichbar — bitte Verbindung prüfen.");
  }
  if (res.status === 401) {
    sitzungVerlorenHandler?.();
    throw new ApiError("Nicht angemeldet");
  }
  if (!res.ok) throw new ApiError(`Dokument nicht ladbar (HTTP ${res.status}).`);
  const buf = new Uint8Array(await res.arrayBuffer());
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    bin += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return btoa(bin);
}