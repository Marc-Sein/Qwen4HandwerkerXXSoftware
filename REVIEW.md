# REVIEW — HandwerksPro (Qwen4HandwerkerXXSoftware)

Selbst gehostete Handwerker-Software: modularer Monolith (Kernel + austauschbare
Module), Node ≥ 22.5 / TypeScript (ESM) / Fastify 5, PWA-Frontend via Vite,
SQLite (Entwicklung/Test) bzw. PostgreSQL (NAS), Docker-Deployment.
Stand: Version 0.19.0, Phasen 1–9 + Jahreswechsel-Nummernkontrolle +
Ergebnis-KPIs + Kassenbuch + Gutschrift + E-Rechnungs-Empfang + CAMT-Import +
KI-Audit-Log implementiert (28.12.2026).

## Kernidee (Domäne)

Terminkalender als Startbildschirm → vom Termin direkt in den Rechnungsmodus
(Kunde automatisch vorbelegt) → Rechnung schreiben/drucken → Buchhaltung arbeitet
automatisch (Kontoauszug-Abgleich, Mahnwesen, Dashboard). GoBD-feste,
transaktionssichere Numerierung; eingefrorene Kunden-/Firmen-Snapshots auf
Rechnungen.

## Architektur

- `src/kernel/` — Grundsystem: DB-Abstraktion (SQLite/PostgreSQL), versionierte
  Migrationen (`npm run migrate`), Argon2id-Auth mit server-seitigen Sessions und
  Rollen (ADMIN / NUR_LESEN), Audit-Log (append-only), Event-Bus mit
  Transactional-Outbox, Nummern-Service, Firmendaten/Einstellungen, CLI (migrate/seed).
- `src/modules/` — Fachmodule (Kunden, Kalender mit ereignisgesteuertem Ampelsystem
  ROT→GELB→GRUEN, Rechnung, Buchhaltung, Kassenbuch, Dashboard, Mahnwesen,
  Steuer/Export, KI- und E-Mail-Assistent); Modul-Vertrag in `docs/ENTWICKLUNG.md`.
- `frontend/` — PWA (Vite), `public/` — Assets/Drucksachen, `migration/` — SQL-
  Migrationen, `deploy/` + `Dockerfile` + `docker-compose.yml` — NAS-Deployment,
  `test/` — Vitest-Suite, `scripts/` — Seed/Hilfen, `backups/` — Sicherungen.
- API/Setup/Modul-Vertrag: `docs/ENTWICKLUNG.md`; Vision & Plan:
  `HandwerkerSoftware_Plan.md` (v2.0, inkl. Schwierigkeits-Ranking und Risiken);
  Versionshistorie: `CHANGELOG.md`.

## Betrieb

- Dev: `npm run dev` (tsx watch) + `npm run dev:frontend` (Vite).
- Build: `npm run build` (Frontend + tsc); Start: `npm run start`.
- Tests: `npm test` (vitest); Typecheck Frontend: `npm run typecheck:frontend`.
- DB: `npm run migrate`, `npm run seed`, Demo-Daten `npm run seed:demo`.
- Container: `docker compose up` (siehe docker-compose.yml / docs/ENTWICKLUNG.md).

## Fokus für den Reviewer (Optimierung & Ideengebung)

- **Performance:** DB-Abstraktion über zwei Engines (SQLite/PostgreSQL) — parity-
  riskante Queries, Indizes für Kalender-Zeitbereichs-Abfragen und Kunden-Mehrfeld-
  Suche (kurzlich über die gesamte Datenbank, s. CHANGELOG); Lastverhalten bei
  parallelen Rechnungs-Finalisierungen (transaktionssichere Nummern).
- **Zuverlässigkeit:** Event-Bus + Transactional-Outbox (Delivery-Garantien,
  Retry-Strategie), Audit-Log-Wachstum, Session-Rotation.
- **GoBD/Rechtssicherheit:** eingefrorene Snapshots, Nummerlücken-Konzept,
  Export-Formate (Phase 7), PDF-Druck-Pipelines.
- **Modulgrenzen:** Contract-Disziplin zwischen Kernel und Modulen, Test-Abdeckung
  pro Modul, Fehler-/Migration-Pfade.
- **Ideengebung erwünscht:** weitere Module (Zeiterfassung, Materialbewirtschaftung,
  Kundenportal), Offline-PWA-Verhalten, KI-Assistent-Ausbau, NAS-Backup-/
  Recovery-Konzept, Mehrmandantenfähigkeit.

## Hinweise

- `.env` / `.env.example` enthalten Konfiguration (Ports, DB-DSN, Mail); Secrets
  nicht committen (siehe .gitignore).
- `backups/`, `dist/`, `node_modules/` sind Arbeits-/Build-Artefakte und für den
  Review irrelevant (in der Review-Zip ohnehin nur getrackte Dateien).