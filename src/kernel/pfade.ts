/**
 * Zentrale Wurzel fuer alle Runtime-Schreibpfade (Nutzer-Wunsch 29.12.2026:
 * EIN Ordner, alles drin, geordnete Unterordner + Log-Ordner — statt
 * verstreut ueber die Projekt-Wurzel).
 *
 * DATEN_WURZEL (Env) setzt die Wurzel; ohne Set wird die Projekt-Wurzel
 * benutzt. Die Aufloesung ueber import.meta.url funktioniert fuer Dev
 * (src/kernel) und Produktion (dist/kernel) gleichermaßen: beide liegen zwei
 * Ebenen unter der Projekt-Wurzel — daher bleiben DB und Uploads immer im
 * selben Ordner, unabhaengig vom cwd.
 */
import { fileURLToPath } from "node:url";
import { join } from "node:path";

/** Projekt-Wurzel: Dev src/kernel/ und Prod dist/kernel loesen hier auf. */
const PROJEKT_WURZEL = fileURLToPath(new URL("../../", import.meta.url));

/** Die eine Wurzel fuer alle Runtime-Daten (Env DATEN_WURZEL, sonst Projekt-Wurzel). */
export function datenWurzel(): string {
  return (process.env.DATEN_WURZEL ?? "").trim() || PROJEKT_WURZEL;
}

/** Daten-Ordner (DB + Uploads): <root>/daten */
export function datenOrdner(): string {
  return join(datenWurzel(), "daten");
}

/** Datenbank-Datei: <root>/daten/handwerkspro.sqlite */
export function dbPfad(): string {
  return join(datenOrdner(), "handwerkspro.sqlite");
}

/** Demo-/Trainee-Datenbank (getrennt von der echten DB): <root>/daten/handwerkspro-demo.sqlite */
export function demoDbPfad(): string {
  return join(datenOrdner(), "handwerkspro-demo.sqlite");
}

/** Upload-Wurzel (Visitenkarten-Fotos etc.): <root>/daten/uploads */
export function uploadsWurzel(): string {
  return join(datenOrdner(), "uploads");
}

/** Backup-Ordner: Einstellung `backup_dir` (Nutzer-Eingabe, DB) — keine .env mehr;
 *  sonst <root>/backups. */
export function backupWurzel(einstellungWert?: string): string {
  const wert = (einstellungWert ?? "").trim();
  return wert.length > 0 ? wert : join(datenWurzel(), "backups");
}

/** Rechnungs-/Gutschrift-PDF-Ordner: Einstellung `rechnung_ordner` ueberschreibt, sonst <root>/druck/rechnungen */
export function rechnungenWurzel(einstellungWert?: string): string {
  const wert = (einstellungWert ?? "").trim();
  return wert.length > 0 ? wert : join(datenWurzel(), "druck", "rechnungen");
}

/** Druck-Ordner (Mahnungen/Kassenbelege/Kassenbuch): `druck_ordner`-Einstellung
 *  (DB) — keine .env mehr; sonst <root>/druck/drucksachen */
export function druckWurzel(einstellungWert?: string): string {
  const wert = (einstellungWert ?? "").trim();
  return wert.length > 0 ? wert : join(datenWurzel(), "druck", "drucksachen");
}

/** Log-Ordner: <root>/logs */
export function logWurzel(): string {
  return join(datenWurzel(), "logs");
}

/** Temp-Ordner: <root>/tmp */
export function tmpWurzel(): string {
  return join(datenWurzel(), "tmp");
}