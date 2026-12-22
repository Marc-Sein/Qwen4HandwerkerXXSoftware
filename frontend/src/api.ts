/** Dünner API-Client: Cookies, Klartext-Fehler, Sitzungs-Verlust-Callback. */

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
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(pfad, init);
  } catch {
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
  return (await res.json()) as T;
}