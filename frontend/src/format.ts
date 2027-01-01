/** Formatierung: Geld, Datum, Zeit — deutsch, konsistent. */

export function money(wert: number | string | null | undefined): string {
  const zahl = typeof wert === "string" ? parseDeutschZahl(wert) : Number(wert ?? 0);
  if (!Number.isFinite(zahl)) return "— €";
  return `${zahl.toFixed(2).replace(".", ",")} €`;
}

/** Deutsches Zahlenformat robust parsen: "1.234,56" -> 1234.56, "1,5" -> 1.5,
 *  "1.234" (Tausender) -> 1234, ungültig -> NaN (statt stiller 0). */
export function parseDeutschZahl(text: string | number | null | undefined): number {
  if (typeof text === "number") return text;
  if (text == null) return NaN;
  const t = String(text).trim().replace(/\s+/g, "");
  if (!t) return NaN;
  if (t.includes(",") && t.includes(".")) {
    return Number(t.replace(/\./g, "").replace(",", "."));
  }
  if (t.includes(",")) {
    // Ein Komma = Dezimaltrennzeichen; mehrere Kommas = Tausender.
    const teile = t.split(",");
    if (teile.length === 2 && teile[1].length <= 2) return Number(`${teile[0]}.${teile[1]}`);
    return Number(teile.join(""));
  }
  if (t.includes(".")) {
    // "1.234" mit Punkt und 3 Stellen danach = Tausender; sonst Dezimalpunkt.
    const teile = t.split(".");
    if (teile.length === 2 && teile[1].length === 3 && teile[1].startsWith("0") === false) {
      // Ambiguity: 1.234 als Tausender ist in de-DE üblich; 1.23 bleibt Dezimal.
      return Number(teile.join(""));
    }
    return Number(t);
  }
  return Number(t);
}

/** Lokales (nicht UTC) heutiges Datum "YYYY-MM-DD" — morgens in Berlin
 * sonst der Vortag (toISOString ist UTC). */
export function heuteLokal(): string {
  const d = new Date();
  return tagSchluessel(d);
}

/** "2026-12-22" oder ISO-Datetime => "22.12.2026" */
export function datum(iso: string | null | undefined): string {
  if (!iso) return "";
  return String(iso).slice(0, 10).split("-").reverse().join(".");
}

const WOCHE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MONAT = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

/** Date => "Montag, 22. Dezember 2026" */
export function datumLang(d: Date): string {
  return `${WOCHE[d.getDay()]}, ${d.getDate()}. ${MONAT[d.getMonth()]} ${d.getFullYear()}`;
}

export function tagSchluessel(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** ISO-Datetime => "09:00" */
export function zeit(iso: string | null | undefined): string {
  return iso ? String(iso).slice(11, 16) : "";
}

export function begruessung(d: Date): string {
  const h = d.getHours();
  if (h < 11) return "Guten Morgen";
  if (h < 17) return "Guten Tag";
  return "Guten Abend";
}

/** Überfälligkeits-Tage => Alltagssatz. */
export function ueberfaelligText(tage: number): string {
  if (tage <= 0) return "heute fällig";
  if (tage === 1) return "1 Tag überfällig";
  return `${tage} Tage überfällig`;
}

/** Tage bis zur Fälligkeit => Alltagssatz (künftige Fälligkeit, kein Überfällig). */
export function faelligInText(tage: number): string {
  if (tage <= 0) return "heute fällig";
  if (tage === 1) return "morgen fällig";
  return `in ${tage} Tagen fällig`;
}