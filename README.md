# HandwerksPro

Selbstgebaute Handwerker-Software als modularer Monolith (Kernel + austauschbare Module).
Stand: **Version 1.5.0** (01.01.2027, Refactor-Stand live auf dem NAS) – Produktivbetrieb auf dem NAS (Synology),
**Nachtrag 02.01.2027:** Kalender-Import rät keinen Kunden mehr — Sync importiert ohne Zuordnung,
„Kunde vorschlagen“-Knopf im Tages-Dialog schlägt vor, der Nutzer entscheidet (251 Tests grün).
**Live auf dem NAS seit 02.01. 12:36 (Commit `cd82750`);** 0007-Bestands-DB-Fix
(FK-Prüfung außerhalb der Transaktion) — 1.355 Termine erhalten.
Nutzung durch eine Person (+ Außendienst über HTTPS).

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
npm test                          # 241 Tests, ohne externe Dienste
```

## Betrieb

Produktivbetrieb auf dem NAS (Synology DS223j): systemd-Dienst
`handwerkspro`, SQLite-DB unter `/volume1/homes/mArc/handwerkpro/daten/`.
LAN (Büro): `http://192.168.178.250:3000`; Internet (Außendienst):
`https://handwerk.marcsein.synology.me`. Deploy: lokal bauen
(`npm run build`), Quellen + Artefakte per SSH-Tar aufs NAS, Dienst neu
starten. Der Laptop bleibt Entwicklungsumgebung (SQLite lokal, optional
PostgreSQL). Aktueller Stand und Netzwerkweg: `docs/STATUS.md`.
Backup/Restore: `scripts/backup.ps1`, `scripts/restore.ps1`.

Erstellt: 22.12.2026 — laufend aktualisiert.
