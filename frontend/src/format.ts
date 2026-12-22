/** Formatierung: Geld, Datum, Zeit — deutsch, konsistent. */

export function money(wert: number | string | null | undefined): string {
  const zahl = Number(wert ?? 0);
  return `${zahl.toFixed(2).replace(".", ",")} €`;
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