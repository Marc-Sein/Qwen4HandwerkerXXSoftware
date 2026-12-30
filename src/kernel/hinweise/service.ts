/**
 * Kernel-Dienst "Hinweise" (Erinnerungs-Loop, Settings-Gruppe
 * erinnerung_*): berechnet Warnungen/Hinweise live aus der Datenbank —
 * Rechnungsluecke, ueberfaellige Rechnungen (Mahn-Hinweis), nicht
 * zugeordnete Zahlungen, Backup-Alter. Das Frontend zeigt sie als
 * Karten; ein Loop kann sie periodisch pruefen und Audit-Log pflegen.
 */
import { readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../db/driver.js";
import { placeholders } from "../db/driver.js";
import { holeEinstellung } from "../settings/service.js";
import { backupWurzel } from "../pfade.js";

export interface Hinweis {
  code: string;
  text: string;
  dringlichkeit: "INFO" | "WARNUNG";
}

const TAG_MS = 86_400_000;

function heuteSchluessel(): string {
  return new Date().toISOString().slice(0, 10);
}

function tageSeit(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / TAG_MS));
}

export async function pruefeHinweise(db: Db): Promise<Hinweis[]> {
  const hinweise: Hinweis[] = [];

  // 1) Rechnungsluecke: "seit X Tagen keine Rechnung geschrieben"
  const lueckeTage = Number(await holeEinstellung(db, "erinnerung_rechnung_luecke_tage"));
  if (Number.isFinite(lueckeTage) && lueckeTage > 0) {
    const letzte = await db.one<{ erstellt_am: string | null }>(
      "SELECT MAX(erstellt_am) AS erstellt_am FROM rechnung",
    );
    const letztes = letzte?.erstellt_am ? new Date(letzte.erstellt_am).getTime() : null;
    const alterTage = letztes === null ? Number.POSITIVE_INFINITY : Math.floor((Date.now() - letztes) / TAG_MS);
    if (alterTage >= lueckeTage) {
      hinweise.push({
        code: "RECHNUNG_LUECKE",
        dringlichkeit: "WARNUNG",
        text:
          letztes === null
            ? "Noch keine Rechnung geschrieben."
            : `Seit ${alterTage} Tagen keine Rechnung geschrieben (Schwelle ${lueckeTage} Tage).`,
      });
    }
  }

  // 2) Ueberfaellige Rechnungen: Mahn-Hinweis (Auto-Mahn-Status dazu)
  const mahnAuto = (await holeEinstellung(db, "erinnerung_mahn_auto")).trim() === "1";
  const ueberfaellig = await db.all<{ id: number; nummer: string | null; kunde: string; faellig: string }>(
    `SELECT r.id, r.nummer, k.vorname || ' ' || k.nachname AS kunde, r.faellig
     FROM rechnung r JOIN kunde k ON k.id = r.kunde_id
     WHERE r.nummer IS NOT NULL
       AND r.status IN ('FINALISIERT','VERSENDET','TEILBEZAHLT','KORRIGIERT')
       AND r.zahlungsstatus <> 'BEZAHLT'
       AND r.faellig < ${placeholders(db.dialect, 1)}`,
    [heuteSchluessel()],
  );
  if (ueberfaellig.length > 0) {
    const aelteste = Math.max(...ueberfaellig.map((r) => tageSeit(r.faellig)));
    hinweise.push({
      code: "MAHN_UEBERFAELLIG",
      dringlichkeit: "WARNUNG",
      text:
        `${ueberfaellig.length} ueberfaellige Rechnung(en), aelteste ${aelteste} Tage` +
        (mahnAuto ? " — Auto-Mahn aktiv." : " — Auto-Mahn aus: im Mahnwesen mahnen."),
    });
  }

  // 3) Nicht zugeordnete Zahlungen
  const zuordnungTage = Number(await holeEinstellung(db, "erinnerung_zuordnung_tage"));
  if (Number.isFinite(zuordnungTage) && zuordnungTage > 0) {
    const grenze = new Date(Date.now() - zuordnungTage * TAG_MS).toISOString().slice(0, 10);
    const offen = await db.all<{ id: number }>(
      `SELECT z.id FROM zahlung z
       LEFT JOIN zahlung_zuordnung zzu ON zzu.zahlung_id = z.id
       WHERE zzu.id IS NULL AND z.buchungsdatum < ${placeholders(db.dialect, 1)}`,
      [grenze],
    );
    if (offen.length > 0) {
      hinweise.push({
        code: "ZUORDNUNG_LUECKE",
        dringlichkeit: "WARNUNG",
        text: `${offen.length} Zahlung(en) seit ueber ${zuordnungTage} Tagen nicht zugeordnet.`,
      });
    }
  }

  // 4) Backup-Alter
  const backupTage = Number(await holeEinstellung(db, "erinnerung_backup_tage"));
  if (Number.isFinite(backupTage) && backupTage > 0) {
    const ordner = backupWurzel(await holeEinstellung(db, "backup_dir"));
    if (!existsSync(ordner)) {
      hinweise.push({
        code: "BACKUP_FEHLT",
        dringlichkeit: "WARNUNG",
        text: `Kein Backup-Ordner gefunden (${ordner}). backup_dir-Einstellung setzen oder Backup-Skript ausfuehren.`,
      });
    } else {
      const dateien = await readdir(ordner);
      const backups = dateien.filter((d) => d.startsWith("handwerkspro-"));
      if (backups.length === 0) {
        hinweise.push({ code: "BACKUP_FEHLT", dringlichkeit: "WARNUNG", text: "Noch kein Backup vorhanden." });
      } else {
        let neuesteMs = 0;
        for (const datei of backups) {
          const info = await stat(join(ordner, datei));
          neuesteMs = Math.max(neuesteMs, info.mtimeMs);
        }
        const alterTage = Math.floor((Date.now() - neuesteMs) / TAG_MS);
        if (alterTage >= backupTage) {
          hinweise.push({
            code: "BACKUP_ALT",
            dringlichkeit: "WARNUNG",
            text: `Letztes Backup vor ${alterTage} Tagen (Schwelle ${backupTage} Tage).`,
          });
        }
      }
    }
  }

  return hinweise;
}