/**
 * Zentrale Modul-/Migration-Liste — einzige Quelle für src/index.ts, CLI
 * (migrate/seed) und Tests. Reihenfolge ist Abhängigkeits-Reihenfolge
 * (Mahnwesen ergänzt das Rechnung-Schema, daher vor Dashboard).
 */
import * as kernel0001 from "../migrations/0001_kernel.js";
import * as kernel0002 from "../migrations/0002_kernel_firmendaten_kleinunternehmer.js";
import * as kernel0003 from "../migrations/0003_plz_verzeichnis.js";
import * as kernel0004 from "../migrations/0004_benutzer_fachrolle.js";
import { kundenModul } from "../../modules/kunden/index.js";
import { kalenderModul } from "../../modules/kalender/index.js";
import { rechnungModul } from "../../modules/rechnung/index.js";
import { buchungModul } from "../../modules/buchhaltung/index.js";
import { mahnwesenModul } from "../../modules/mahnwesen/index.js";
import { exportModul } from "../../modules/export/index.js";
import { druckModul } from "../../modules/druck/index.js";
import { kiModul } from "../../modules/ki/index.js";
import { emailModul } from "../../modules/email/index.js";
import { dashboardModul } from "../../modules/dashboard/index.js";
import { kassenbuchModul } from "../../modules/kassenbuch/index.js";
import { kasseModul } from "../../modules/kasse/index.js";
import { lagerModul } from "../../modules/lager/index.js";
import { notizenModul } from "../../modules/notizen/index.js";
import { kontakteModul } from "../../modules/kontakte/index.js";
import { baustellenModul } from "../../modules/baustellen/index.js";
import type { HandwerkerModul } from "./modul.js";
import type { Migration } from "../db/migrate.js";

export const MODULE_LISTE: readonly HandwerkerModul[] = [
  kundenModul,
  kalenderModul,
  rechnungModul,
  buchungModul,
  mahnwesenModul,
  exportModul,
  druckModul,
  kiModul,
  emailModul,
  dashboardModul,
  kassenbuchModul,
  kasseModul,
  lagerModul,
  notizenModul,
  kontakteModul,
  baustellenModul,
];

export function alleMigrationen(): Migration[] {
  return [
    { name: kernel0001.name, sql: kernel0001.sql },
    { name: kernel0002.name, sql: kernel0002.sql },
    { name: kernel0003.name, sql: kernel0003.sql },
    { name: kernel0004.name, sql: kernel0004.sql },
    ...MODULE_LISTE.flatMap((m) => m.migrationen),
  ];
}
