# Changelog

Alle nennenswerten Änderungen an diesem Projekt werden in dieser Datei
dokumentiert. Das Format orientiert sich an „Keep a Changelog"; die
Projektversionierung folgt semantischer Versionierung (Plan Kap. 9).

## [Unreleased]

### Geplant
- Phase 3: Rechnungssystem (Nummern-Service ist als Kernel-Dienst bereits bereit)
- PWA-Frontend (Phase laut Roadmap ab Kap. 12.9)
- Docker-Image auf dem NAS bauen und testen (Compose-Gerüst steht;
  Docker-Daemon auf der Entwicklungsmaschine: WSL-Registrierung defekt,
  Reboot steht aus)

## [0.2.0] - 2026-12-22

### Hinzugefügt
- Modul „Kalender" (Phase 2): `/api/termine` — Termine im Zeitbereich
  (Monats-/Wochenansicht), Einzelabruf, Anlegen und Ändern (ADMIN).
  Termine verknüpfen Kunden (FK), ohne Löschfunktion.
- Ampelsystem ereignisgesteuert (Plan Kap. 4.1): das Modul abonniert
  `RechnungFinalisiert` (ROT => GELB, nur wenn ROT) und `ZahlungZugeordnet`
  (=> GRUEN) über die Transactional-Outbox; die Farbe ist über die API nicht
  änderbar (abgeleiteter Zustand). Vorläufiger Event-Vertrag: Payloads tragen
  `terminIds`; Producer-Module (Rechnung Phase 3, Zahlung Phase 4) andocken
  später ohne Umbau.
- Tests: 7 weitere (CRUD, Validierung, Zeitbereich, Ampel-Umschaltung inkl.
  Rückfall-Schutz) — Suite jetzt 33 Tests.

## [0.1.0] - 2026-12-22

### Hinzugefügt
- Projektgerüst als modularer Monolith (Node.js/TypeScript/Fastify) laut
  Plan Kap. 3 (Kernel + austauschbare Module).
- Kernel — Datenbank-Abstraktion: SQLite (`node:sqlite`) für Entwicklung/Tests,
  PostgreSQL (`pg`) für Produktion auf dem NAS; versionierte Migrationen mit
  `schema_migrations`-Tabelle.
- Kernel — Authentifizierung: Argon2id (`hash-wasm`), server-seitige Sitzungen
  in der DB (httpOnly-Cookie, 7 Tage), Rollen ADMIN / NUR_LESEN mit
  Rollen-Gate per Hook.
- Kernel — Audit-Log (append-only): Login, Logout, Kunde anlegen/ändern,
  Firmendaten ändern, Einstellung ändern.
- Kernel — Event-Bus mit Transactional-Outbox: Events werden im selben
  Transaktionsschritt geschrieben; Hintergrund-Loop stellt zu
  (`RechnungFinalisiert`, `ZahlungZugeordnet`, `RechnungUeberfaellig`,
  `TerminAbgeschlossen` als Event-Namen reserviert, `KundeAngelegt` aktiv).
- Kernel — Nummern-Service: Zähler je Jahr (`nummern_kontingent`), Vergabe in
  Transaktion mit Zeilen-Sperre (PostgreSQL `FOR UPDATE`; SQLite
  `BEGIN IMMEDIATE`), frei konfigurierbarer Präfix, Jahreswechsel-Test.
- Kernel — Firmendaten (genau eine Zeile) und Einstellungen (Key/Value mit
  Plan-Defaults: Rechnungspräfix `HN`, Fälligkeit 14 Tage, Mahnfrist 30 Tage).
- Modul „Kunden": `/api/kunden` (Liste/Suche, Einzelabruf, Anlegen, Ändern —
  ohne Löschen, da Kunden referenziert werden), Event `KundeAngelegt` über die
  Outbox, Audit je Aktion. Erstes Modul nach dem Modul-Vertrag (Kap. 3.3):
  `module.json`-Manifest, eigene Migration, Autoload mit Feature-Flag.
- HTTP-API: `/api/health`, `/api/auth/*`, `/api/einstellungen/*`, `/api/audit`,
  `/api/kunden/*`.
- Deployment-Gerüst für das Synology NAS: `Dockerfile` (Multi-Stage),
  `docker-compose.yml` (app + db + proxy), `deploy/nginx.conf`, `.env.example`.
- CLI: `npm run migrate` (idempotent), `npm run seed` (erster Benutzer).
- Tests: 26 Stück (Auth/Rollen, Kunden, Einstellungen, Nummernvergabe inkl.
  Atomicity/Jahreswechsel, Outbox/Event-Bus, Migration-Runner) — laufen ohne
  Docker/Postgres über die Treiber-Abstraktion.

### Hinweise
- Das Docker-Image wurde auf der Entwicklungsmaschine (ohne Docker) noch nicht
  gebaut/getestet; `docker-compose.yml` zielt auf das NAS (DSM 7+,
  Container Manager). Vor Inbetriebnahme dort smoke-testen (Login, Kunde, Audit).
- Geheimnisse (DB-Passwort etc.) liegen in `.env` bzw. auf dem NAS — nie im Repo.
