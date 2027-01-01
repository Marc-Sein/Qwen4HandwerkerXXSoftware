/** Kalender-Zeitraum und Zoom-Konstanten (aus Kalender.tsx ausgelagert). */

export const START_STUNDE = 8;
export const ENDE_STUNDE = 20;
// Kalender-Zoom (Pixel pro Stunde). Standard groesser (Nutzer-Wunsch 28.12.2026:
// "zu klein zum lesen"), per +/-Buttons oder Strg+Mausrad anpassbar und persistiert.
export const STUNDEN_HOEHE_DEFAULT = 120;
export const ZOOM_MIN = 80;
export const ZOOM_MAX = 240;
// Viertelstunden-Linien erst bei dieser Stundenhoehe zeigen — bei normaler
// Zoomstufe nur Stundenlinien (ruhigeres Bild), beim Reinzoomen das 15-Minuten-Raster.
export const VIERTELSTUNDEN_AB = 128;

export const WOCHE_KURZ = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

export function addTage(d: Date, n: number) {
  const k = new Date(d);
  k.setDate(k.getDate() + n);
  return k;
}
export function isoWoche(d: Date): number {
  const z = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const tag = z.getUTCDay() || 7;
  z.setUTCDate(z.getUTCDate() + 4 - tag);
  const jahresAnfang = new Date(Date.UTC(z.getUTCFullYear(), 0, 1));
  return Math.ceil(((z.getTime() - jahresAnfang.getTime()) / 86400000 + 1) / 7);
}

