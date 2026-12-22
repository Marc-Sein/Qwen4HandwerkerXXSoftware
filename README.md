# Qwen4HandwerkerXXSoftware

Selbstgebaute Handwerker-Software („HandwerksPro") — theoretisches Design,
Wartungs- & Erweiterungsplan **und** die Umsetzung als modularer Monolith.

## Kernidee

**Terminkalender als Startbildschirm** → vom Termin aus in den
**Rechnungsmodus** wechseln (Kundenname/Adresse werden automatisch in den
Firmenbriefkopf übernommen) → der Handwerker schreibt die Rechnung und druckt
sie → die **Buchhaltung arbeitet automatisch** (Kontoauszug-Abgleich, Mahnung
nach 1 Monat direkt aus dem Drucker, Dashboard).

## Inhalt

- `HandwerkerSoftware_Plan.md` — der vollständige Plan (Version 2.0):
  Vision & Arbeitsfluss, Modulararchitektur (Kernel + austauschbare Module),
  Kernmodule (Kalender mit Ampelsystem, Rechnungsmodus, GoBD-feste
  Nummerierung, Buchhaltung „Wer hat bezahlt?", Dashboard, Mahnwesen),
  KI-Assistent & E-Mail-Assistent, Schwierigkeits-Ranking, Bauphasen,
  Wartungsplan, Roadmap, Risiken, Checkliste, Umsetzungsstand (Kap. 15).
- `docs/ENTWICKLUNG.md` — Entwicklungsdoku: Setup, Architektur, Modul-Vertrag,
  API-Überblick, NAS-Deployment, Wartung.
- `CHANGELOG.md` — VersionsHistorie (semantische Versionierung).

## Umsetzungsstand

**Phase 1 „Grundsystem" und Phase 2 „Kalender" sind implementiert**
(Stand 22.12.2026, Version 0.2.0):
- Phase 1: Kernel mit DB-Abstraktion (SQLite für Entwicklung/Tests,
  PostgreSQL für das NAS), versionierten Migrationen, Argon2id-Auth mit
  server-seitigen Sitzungen und Rollen (ADMIN/NUR_LESEN), Audit-Log
  (append-only), Event-Bus mit Transactional-Outbox, Nummern-Service und
  Firmendaten/Einstellungen — plus das Modul „Kunden" (CRUD + Suche).
- Phase 2: Modul „Kalender" mit Zeitbereichs-Abfragen und ereignisgesteuertem
  Ampelsystem (ROT => GELB nach Rechnung, => GRUEN nach Zahlung; Farbe nie von
  Hand änderbar — Plan Kap. 4.1).
33 Tests laufen ohne externe Dienste.

Noch offen: Rechnungssystem (Phase 3), Zahlungssystem (Phase 4), … sowie das
PWA-Frontend. Details und ehrliche Limits: `CHANGELOG.md` und
`docs/ENTWICKLUNG.md` (Kap. 7 & 9).

## Schnellstart (Entwicklung)

```bash
npm install
Copy-Item .env.example .env       # optional anpassen
npm run migrate
npm run seed -- --name admin --pass DEINPASSWORT
npm run dev                       # http://localhost:3000
npm test                          # Testsuite (ohne Docker/Postgres)
```

## Betrieb (Zielplattform)

**Synology NAS** (Docker/Container Manager): `docker-compose.yml` (app + db +
proxy) liegt bereit; Zugriff von Windows & Android über LAN und Internet
(PWA folgt). Eine einzige Quelle der Wahrheit auf dem NAS. Secrets in `.env`
bzw. NAS-Secrets — nie im Repo.

Erstellt: 22.12.2026 — laufend aktualisiert.
