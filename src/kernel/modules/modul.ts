/**
 * Kernel — Modul-Vertrag (Plan Kap. 3.3).
 * Jedes Modul ist ein eigenständiges Paket mit Manifest, eigenen Tabellen
 * (eigene Migrationen), Autoload-Registrierung und Kopplungsfreiheit über Events.
 */
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/driver.js";
import type { AuditEintrag } from "../audit/audit.js";
import type { EventBus } from "../events/bus.js";

export interface ModulManifest {
  name: string;
  version: string;
  /** Mindest-Kernel-Version, gegen die das Modul gebaut wurde */
  kernelVersion: string;
  beschreibung: string;
  /** Event-Typen, die das Modul verbraucht (abonniert) */
  eventsVerbraucht: readonly string[];
  /** Event-Typen, die das Modul sendet (über die Outbox) */
  eventsGesendet: readonly string[];
  /** Benötigte Berechtigungen/Rollen */
  berechtigungen: readonly string[];
  /** Eigene Tabellen des Moduls */
  tabellen: readonly string[];
}

export interface ModulMigration {
  name: string;
  sql: string;
  /** Optional: SQLite-eigener SQL (ersetzt `sql` auf SQLite) */
  sqlite?: string;
  /** Optional: PostgreSQL-eigener SQL (ersetzt `sql` auf PostgreSQL) */
  postgres?: string;
  /** SQLite: FK-Prüfung während der Migration aus (Tabelle neu aufbauen) */
  fkAus?: boolean;
}

/** Was der Kernel jedem Modul bereitstellt (nie direkter DB-Ingriff ins Kernelinnere). */
export interface ModulKontext {
  db: Db;
  logAudit: (eintrag: AuditEintrag) => Promise<void>;
  events: EventBus;
  /** Einstellung lesen (Defaults laut Plan angewendet) */
  einstellung: (schluessel: string) => Promise<string>;
}

export interface HandwerkerModul {
  manifest: ModulManifest;
  migrationen: readonly ModulMigration[];
  register(app: FastifyInstance, ctx: ModulKontext): Promise<void> | void;
}
