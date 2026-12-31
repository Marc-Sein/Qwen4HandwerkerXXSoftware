/**
 * Kernel-Dienst "CalDAV" (Synology-NAS-Kalendersync).
 *
 * Minimaler CalDAV-Client ohne zusaetzliche Abhaengigkeiten, auf Basis von
 * global fetch:
 * - holeEvents():  calendar-query-REPORT (alle Events in einer Antwort,
 *                  schnell bei vielen Events); Fallback: PROPFIND (Depth 1)
 *                  + GET jedes .ics und Parsen der VEVENT-Bloecke.
 * - schreibeEvent: PUT des VEVENTs als .ics-Datei in die Sammlung.
 * - loescheEvent: DELETE der .ics-Datei (entfernt das VEVENT von der Sammlung).
 * Ohne Konfiguration (caldav_url in der DB leer) liefert
 * kalenderClientAusUmgebung() null; das Modul meldet dann ehrlich
 * "nicht konfiguriert". Alle Werte kommen aus der DB (Einstellungen).
 */

export interface CalEvent {
  uid: string;
  titel: string;
  beschreibung: string;
  beginn: string; // ISO "YYYY-MM-DDTHH:MM"
  ende: string;
  ort: string;
}

export interface KalenderClient {
  name: string;
  holeEvents(): Promise<CalEvent[]>;
  schreibeEvent(ev: CalEvent): Promise<void>;
  /** Entfernt das VEVENT mit dieser uid von der Sammlung (Phase 4, Memo 0.16.0). */
  loescheEvent(uid: string): Promise<void>;
}

export interface CalDavConfig {
  url: string; // z. B. http://nas:5006  (Synology Calendar CalDAV)
  user: string;
  pass: string;
  kalender: string; // Sammlungsname, z. B. "Kalender" oder Personal-Calendar-Pfad
}

// ---------------------------------------------------------------- iCal-Subsets

/** Zeilenfaltung aufheben (Fortsetzungszeilen beginnen mit Space/Tab). */
function entfalte(ical: string): string[] {
  const roh = ical.split(/\r\n|\n/);
  const zeilen: string[] = [];
  for (const zeile of roh) {
    if (/^[ \t]/.test(zeile) && zeilen.length > 0) {
      const idx = zeilen.length - 1;
      zeilen[idx] = (zeilen[idx] ?? "") + zeile.slice(1);
    } else if (zeile.trim().length > 0) {
      zeilen.push(zeile);
    }
  }
  return zeilen;
}

function entescape(wert: string): string {
  return wert
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

/** XML-Escaping rueckgaengig machen — das calendar-data aus einem REPORT ist
 *  XML-escapt (&lt; &gt; &quot; &apos; &#..; &amp;). &amp; muss zuletzt. */
function xmlDecode(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function escapeIcs(wert: string): string {
  return wert
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** "20261223T140000" => "2026-12-23T14:00" (Floating Time, wie Synology). */
function icsZuIso(wert: string): string {
  const gematcht = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?/.exec(wert.trim());
  if (!gematcht) return wert;
  const [, j, m, t, hh, mm] = gematcht;
  return `${j}-${m}-${t}T${hh ?? "00"}:${mm ?? "00"}`;
}

function isoZuIcs(wert: string): string {
  const gematcht = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(wert.trim());
  if (!gematcht) return wert.replace(/[-:]/g, "");
  const [, jahr, monat, tag, stunde, minute] = gematcht;
  return `${jahr}${monat}${tag}T${stunde}${minute}00`;
}

export function parseVevents(ical: string): CalEvent[] {
  const zeilen = entfalte(ical);
  const events: CalEvent[] = [];
  let aktuell: Partial<CalEvent> | null = null;
  for (const zeile of zeilen) {
    const ober = zeile.toUpperCase();
    if (ober.startsWith("BEGIN:VEVENT")) {
      aktuell = {};
      continue;
    }
    if (ober.startsWith("END:VEVENT")) {
      if (aktuell && aktuell.uid && aktuell.beginn && aktuell.ende) {
        events.push({
          uid: aktuell.uid,
          titel: aktuell.titel ?? "",
          beschreibung: aktuell.beschreibung ?? "",
          beginn: aktuell.beginn,
          ende: aktuell.ende,
          ort: aktuell.ort ?? "",
        });
      }
      aktuell = null;
      continue;
    }
    if (!aktuell) continue;
    const trenner = zeile.indexOf(":");
    if (trenner < 0) continue;
    const name = (zeile.slice(0, trenner).split(";")[0] ?? "").toUpperCase();
    const wert = entescape(zeile.slice(trenner + 1));
    if (name === "UID") aktuell.uid = wert;
    else if (name === "SUMMARY") aktuell.titel = wert;
    else if (name === "DESCRIPTION") aktuell.beschreibung = wert;
    else if (name === "LOCATION") aktuell.ort = wert;
    else if (name === "DTSTART") aktuell.beginn = icsZuIso(wert);
    else if (name === "DTEND") aktuell.ende = icsZuIso(wert);
  }
  return events;
}

export function baueVevent(ev: CalEvent): string {
  const dtstamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//HandwerksPro//DE",
    "BEGIN:VEVENT",
    `UID:${ev.uid}`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART:${isoZuIcs(ev.beginn)}`,
    `DTEND:${isoZuIcs(ev.ende)}`,
    `SUMMARY:${escapeIcs(ev.titel)}`,
    `DESCRIPTION:${escapeIcs(ev.beschreibung)}`,
    `LOCATION:${escapeIcs(ev.ort)}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

// ---------------------------------------------------------------- Echter Client

export function calDavClient(cfg: CalDavConfig): KalenderClient {
  const basis = cfg.url.replace(/\/+$/, "");
  const sammlung = `${basis}/${encodeURIComponent(cfg.kalender)}`;
  const auth = `Basic ${Buffer.from(`${cfg.user}:${cfg.pass}`).toString("base64")}`;

  async function anfrage(url: string, methode: string, body?: string, headers?: Record<string, string>): Promise<Response> {
    const res = await fetch(url, {
      method: methode,
      headers: { authorization: auth, ...(headers ?? {}) },
      body,
    });
    if (!res.ok) {
      // Alle Fehler werfen — ein leerer Kalender ([]) würde sonst als
      // „alle Termine gelöscht" missinterpretiert werden.
      throw new Error(`CalDAV ${methode} ${url} => HTTP ${res.status}`);
    }
    return res;
  }

  return {
    name: `caldav (${cfg.url})`,
    async holeEvents() {
      // Vorzug: ein calendar-query-REPORT holt ALLE Events in einer Antwort
      // (Synology ~5s fuer 1700+ Events) statt PROPFIND + GET pro Event
      // (bei vielen Events Minuten). Fallback fuer Server ohne REPORT:
      // PROPFIND + parallele GETs.
      try {
        const query = `<?xml version="1.0" encoding="UTF-8"?>
<C:calendar-query xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:D="DAV:">
  <D:prop><D:getetag/><C:calendar-data/></D:prop>
  <C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT"/></C:comp-filter></C:filter>
</C:calendar-query>`;
        const res = await anfrage(sammlung, "REPORT", query, {
          "content-type": "application/xml",
          depth: "1",
        });
        const xml = await res.text();
        const events: CalEvent[] = [];
        for (const m of xml.matchAll(/<C:calendar-data>([\s\S]*?)<\/C:calendar-data>/gi)) {
          events.push(...parseVevents(xmlDecode(m[1] ?? "")));
        }
        return events;
      } catch (err) {
        // Fallback nur bei „Methode nicht unterstützt" (405/501). Andere
        // Fehler (Auth, 5xx) sind echte Fehler, kein leerer Kalender.
        const msg = err instanceof Error ? err.message : String(err);
        if (!/HTTP (405|501)\b/.test(msg)) throw err;
        const listing = await anfrage(sammlung, "PROPFIND", undefined, { depth: "1" });
        const xml = await listing.text();
        const hrefs = [...xml.matchAll(/<[\w:]*href[^>]*>([^<]+)<\/[\w:]*href>/gi)]
          .map((m) => m[1] ?? "")
          .filter((h) => h.length > 0);
        const icsHrefs = hrefs.filter((h) => /\.ics$/i.test(h.trim()));
        const events: CalEvent[] = [];
        const parallel = 10;
        for (let start = 0; start < icsHrefs.length; start += parallel) {
          const batch = icsHrefs.slice(start, start + parallel);
          const texte = await Promise.all(
            batch.map(async (href) => {
              // Fehler nicht als "" schlucken: eine Teil-Liste würde als
              // Löschungen interpretiert. Lieber Fehler werfen.
              const absolut = href.startsWith("http") ? href.trim() : new URL(href.trim(), sammlung).toString();
              const datei = await anfrage(absolut, "GET");
              return await datei.text();
            }),
          );
          for (const t of texte) {
            if (t.length > 0) events.push(...parseVevents(t));
          }
        }
        return events;
      }
    },
    async schreibeEvent(ev) {
      const uidDatei = encodeURIComponent(ev.uid);
      await anfrage(`${sammlung}/${uidDatei}.ics`, "PUT", baueVevent(ev), {
        "content-type": "text/calendar; charset=utf-8",
      });
    },
    async loescheEvent(uid) {
      const uidDatei = encodeURIComponent(uid);
      const res = await fetch(`${sammlung}/${uidDatei}.ics`, {
        method: "DELETE",
        headers: { authorization: auth },
      });
      // 404 (Datei existiert bereits nicht) ist fuer uns ein Erfolg.
      if (!res.ok && res.status !== 404) {
        throw new Error(`CalDAV DELETE ${uidDatei}.ics => HTTP ${res.status}`);
      }
    },
  };
}

// ---------------------------------------------------------------- Stub fuer Tests

/**
 * Stub-Client fuer Tests: `holeEvents` liefert den internen Store (per
 * `setzeEvents` veraenderbar — simuliert Aenderungen/Löschungen auf dem NAS),
 * `geschrieben`/`geloescht` sind reine Mitschnitte fuer Assertions.
 */
export function stubKalenderClient(
  vorhandene: CalEvent[],
): KalenderClient & {
  geschrieben: CalEvent[];
  geloescht: string[];
  setzeEvents(events: CalEvent[]): void;
} {
  const geschrieben: CalEvent[] = [];
  const geloescht: string[] = [];
  let store = [...vorhandene];
  return {
    name: "stub-caldav",
    geschrieben: geschrieben,
    geloescht: geloescht,
    async holeEvents() {
      return [...store];
    },
    async schreibeEvent(ev) {
      geschrieben.push(ev);
    },
    async loescheEvent(uid) {
      geloescht.push(uid);
      store = store.filter((e) => e.uid !== uid);
    },
    setzeEvents(events) {
      store = [...events];
    },
  };
}

/**
 * Client aus den Einstellungen (ueberschreibungen, im Browser eintippbar,
 * aus der DB); null, wenn keine URL bekannt ist. Keine .env mehr.
 */
export function kalenderClientAusUmgebung(
  ueberschreibungen: { url?: string; user?: string; pass?: string; kalender?: string } = {},
): KalenderClient | null {
  const url = (ueberschreibungen.url ?? "").trim();
  if (url.length === 0) return null;
  return calDavClient({
    url,
    user: (ueberschreibungen.user ?? "").trim(),
    pass: (ueberschreibungen.pass ?? "").trim(),
    kalender: (ueberschreibungen.kalender ?? "").trim() || "Kalender",
  });
}