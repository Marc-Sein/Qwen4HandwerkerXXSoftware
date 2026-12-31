# HandwerksPro

Selbstgebaute Handwerker-Software als modularer Monolith (Kernel + austauschbare Module).
Stand: **Version 1.4.1** (31.12.2026) – läuft lokal, wird von einer Person genutzt.

## Kernidee

**Terminkalender als Startbildschirm** → vom Termin aus in den
**Rechnungsmodus** wechseln (Kunde automatisch vorbelegt) → Rechnung schreiben
und drucken → Buchhaltung arbeitet automatisch (Kontoauszug-Abgleich,
Mahnung nach 1 Monat, Dashboard).

## Module

Kunden, Kalender (CalDAV, Ampelsystem), Rechnung/Angebot/Gutschrift,
Buchhaltung (CSV-Import, FinTS/HBCI, CAMT), Kasse/TSE, Kassenbuch,
Mahnwesen, Dashboard, Druck, Export (CSV/DATEV, ZUGFeRD), KI-Assistent,
E-Mail-Assistent, Lager, Kontakte, Notizen.

Details und ehrliche Limits: `docs/CHANGELOG.md`.

## Dokumentation (nur noch lebende Doku)

- `docs/STATUS.md` — aktueller Stand, Betrieb auf Laptop/NAS, offene Punkte
- `docs/ENTWICKLUNG.md` — Setup, Architektur, Modul-Vertrag, API-Überblick, Wartung
- `docs/CHANGELOG.md` — Versionshistorie (alle Entscheidungen, inkl. erledigter Pläne)
- `docs/KASSENSYSTEM-GOLIVE.md` — Go-Live-Checkliste & Verfahrenshandbuch Kasse
- `docs/VERFAHRENSDOKUMENTATION.md` — GoBD-Verfahrensdokumentation
- `DEPLOY.md` — Erstinstallation auf dem Laptop

Erledigte Pläne und Review-Memos sind entfernt – sie bleiben in der
git-Historie; die CHANGELOG führt die Entscheidungen weiter.

## Schnellstart (Entwicklung)

```bash
npm install
Copy-Item .env.example .env       # optional anpassen
npm run migrate
npm run seed -- --name admin --pass DEINPASSWORT
npm run dev                       # http://localhost:3000
npm test                          # 229 Tests, ohne externe Dienste
```

## Betrieb

Laptop betreibt App + Datenbank (SQLite lokal, optional PostgreSQL),
NAS ist Dateiablage (Archiv, PDFs, Backups). Aktueller Stand und
Netzwerkweg: `docs/STATUS.md`. Backup/Restore: `scripts/backup.ps1`,
`scripts/restore.ps1`.

Erstellt: 22.12.2026 — laufend aktualisiert.
