/**
 * Kernel — Jahreswechsel-Nummernkontrolle (Plan Kap. 14, Eintrag
 * "Jahreswechsel-Nummernkontrolle einplanen (01.01.)").
 *
 * Reine Lese-Pruefung der Nummern-Konsistenz ueber die Jahresgrenze hinweg:
 *  1. Format: jede vergebene Nummer folgt Praefix-Jahr-Lfd (5-stellig).
 *  2. Das Jahr in der Nummer stimmt mit dem jahr-Feld der Zeile ueberein.
 *  3. Das jahr-Feld stimmt mit dem Jahr des DokumentsDATUMs ueberein.
 *  4. Der Kontingent-Zaehler je Jahr ist monoton (letzte_nummer >= hoechste
 *     vergebene Laufnummer) und fuer jedes benutzte Jahr vorhanden.
 *  5. Keine Nummer kommt in Rechnung UND Angebot doppelt vor.
 *
 * Zeilen mit NULL-Feldern (z. B. Alt-Importe) werden uebersprungen — die
 * Pruefung gilt den Invarianten, die die App selbst garantiert.
 * Behebung läuft ueber die Module (Re-Issue beim Jahreswechsel-Datumwechsel,
 * siehe src/modules/rechnung/index.ts); diese Funktion aendert nichts.
 */
import type { Db } from "../db/driver.js";

/** Format einer vergebenen Nummer: Praefix-Jahr-Lfd (5-stellig). */
const NUMMER_PATTERN = /^(.*)-(\d{4})-(\d{5})$/;

/** Jahr aus einer Nummer extrahieren; null wenn Format unklar. */
export function jahrAusNummer(nummer: string): number | null {
  const treffer = NUMMER_PATTERN.exec(nummer);
  return treffer ? Number(treffer[2]) : null;
}

export interface NummernBefund {
  /** Welche Pruefung den Befund meldet. */
  pruefung: "nummernformat" | "jahr_feld_abweichend" | "jahr_datum_abweichend" | "zaehler_zurueck" | "kontingent_fehlt" | "doppelte_nummer";
  tabelle: "rechnung" | "angebot" | "nummern_kontingent";
  id: number | null;
  nummer: string | null;
  detail: string;
}

export interface NummernKontrolleErgebnis {
  ok: boolean;
  gepruefteNummern: number;
  befunde: NummernBefund[];
  /** Aktuelles Kontingent je Jahr (zur Transparenz). */
  kontingent: Array<{ jahr: number; letzte_nummer: number }>;
}

interface DokumentZeile {
  id: number;
  nummer: string | null;
  jahr: number | null;
  datum: string;
}

/** Hoechste vergebene Laufnummer je Jahr aus den Dokumentzeilen. */
function maxLaufnummerJeJahr(zeilen: DokumentZeile[]): Map<number, number> {
  const max: Map<number, number> = new Map();
  for (const zeile of zeilen) {
    if (!zeile.nummer) continue;
    const treffer = NUMMER_PATTERN.exec(zeile.nummer);
    if (!treffer) continue;
    const jahr = Number(treffer[2]);
    const lfd = Number(treffer[3]);
    const bisher = max.get(jahr) ?? 0;
    if (lfd > bisher) max.set(jahr, lfd);
  }
  return max;
}

export async function pruefeNummernKontrolle(db: Db): Promise<NummernKontrolleErgebnis> {
  const rechnungen = await db.all<DokumentZeile>(
    "SELECT id, nummer, jahr, datum FROM rechnung WHERE nummer IS NOT NULL",
  );
  const angebote = await db.all<DokumentZeile>(
    "SELECT id, nummer, jahr, datum FROM angebot WHERE nummer IS NOT NULL",
  );
  const kontingentZeilen = await db.all<{ jahr: number; letzte_nummer: number }>(
    "SELECT jahr, letzte_nummer FROM nummern_kontingent",
  );

  const befunde: NummernBefund[] = [];
  let gepruefteNummern = 0;

  const pruefeTabelle = (tabelle: "rechnung" | "angebot", zeilen: DokumentZeile[]): void => {
    for (const zeile of zeilen) {
      gepruefteNummern += 1;
      const nummer = zeile.nummer ?? "";
      const treffer = NUMMER_PATTERN.exec(nummer);
      if (!treffer) {
        befunde.push({
          pruefung: "nummernformat",
          tabelle,
          id: zeile.id,
          nummer,
          detail: `Nummer "${nummer}" folgt nicht dem Format Praefix-Jahr-Lfd (5-stellig)`,
        });
        continue;
      }
      const jahrAusDerNummer = Number(treffer[2]);
      if (zeile.jahr !== null && zeile.jahr !== jahrAusDerNummer) {
        befunde.push({
          pruefung: "jahr_feld_abweichend",
          tabelle,
          id: zeile.id,
          nummer,
          detail: `jahr-Feld ist ${zeile.jahr}, die Nummer traegt ${jahrAusDerNummer}`,
        });
      }
      const jahrAusDemDatum = Number(zeile.datum.slice(0, 4));
      if (
        zeile.jahr !== null &&
        Number.isFinite(jahrAusDemDatum) &&
        zeile.jahr !== jahrAusDemDatum
      ) {
        befunde.push({
          pruefung: "jahr_datum_abweichend",
          tabelle,
          id: zeile.id,
          nummer,
          detail: `jahr-Feld ist ${zeile.jahr}, das Datum liegt in ${jahrAusDemDatum}`,
        });
      }
    }
  };

  pruefeTabelle("rechnung", rechnungen);
  pruefeTabelle("angebot", angebote);

  // 4) Kontingent-Zahler: monoton und vollstaendig fuer benutzte Jahre.
  const maxJeJahr = new Map<number, number>();
  for (const [jahr, lfd] of maxLaufnummerJeJahr(rechnungen)) {
    maxJeJahr.set(jahr, Math.max(maxJeJahr.get(jahr) ?? 0, lfd));
  }
  for (const [jahr, lfd] of maxLaufnummerJeJahr(angebote)) {
    maxJeJahr.set(jahr, Math.max(maxJeJahr.get(jahr) ?? 0, lfd));
  }
  const kontingentByJahr = new Map<number, number>();
  for (const zeile of kontingentZeilen) {
    kontingentByJahr.set(zeile.jahr, zeile.letzte_nummer);
  }
  for (const [jahr, maxLfd] of maxJeJahr) {
    const letzte = kontingentByJahr.get(jahr);
    if (letzte === undefined) {
      befunde.push({
        pruefung: "kontingent_fehlt",
        tabelle: "nummern_kontingent",
        id: null,
        nummer: null,
        detail: `Jahr ${jahr} wird in Dokumenten benutzt, hat aber keine Kontingent-Zeile`,
      });
    } else if (letzte < maxLfd) {
      befunde.push({
        pruefung: "zaehler_zurueck",
        tabelle: "nummern_kontingent",
        id: null,
        nummer: null,
        detail: `Kontingent ${jahr}: letzte_nummer ${letzte} liegt hinter der hoechsten vergebenen Laufnummer ${maxLfd}`,
      });
    }
  }

  // 5) Doppelte Nummern ueber Rechnung und Angebot hinweg.
  const rechnungNummern = new Set<string>();
  for (const zeile of rechnungen) {
    if (zeile.nummer) rechnungNummern.add(zeile.nummer);
  }
  for (const zeile of angebote) {
    if (zeile.nummer && rechnungNummern.has(zeile.nummer)) {
      befunde.push({
        pruefung: "doppelte_nummer",
        tabelle: "angebot",
        id: zeile.id,
        nummer: zeile.nummer,
        detail: `Nummer "${zeile.nummer}" steht auch in der Rechnung-Tabelle`,
      });
    }
  }

  return {
    ok: befunde.length === 0,
    gepruefteNummern,
    befunde,
    kontingent: kontingentZeilen.map((z) => ({ jahr: z.jahr, letzte_nummer: z.letzte_nummer })),
  };
}