# HandwerksPro — Erstinstallation auf dem Laptop

Kurzfahrplan für die Erstinstallation. Keine Geheimnisse in dieser Datei —
die echten Werte stehen in `.env` (gitignored) bzw. auf dem USB-Stick /
`Desktop\GEHEIMNISSE\SEKRET.txt`.

## Voraussetzungen (auf dem Stick `A:\`)
- `node-v26.15.0-x64.msi` — Node ≥ 22.5 (hier v26)
- `strata-desktop.exe` (v0.2.44) — Strata als KI-Provider
- `Strata-Verbindung-Anleitung.txt` — Kurz-Anleitung

## Schritt für Schritt
1. **Node installieren** — `node-v26.15.0-x64.msi` vom Stick ausführen.
   Prüfen: `node -v` (muss ≥ 22.5 sein).
2. **Repo holen** — `git clone https://github.com/Marc-Sein/Qwen4HandwerkerXXSoftware`
   in einen Zielordner, dann `cd` dorthin.
3. **Abhängigkeiten** — `npm install`.
4. **`.env` anlegen** — `.env.example` nach `.env` kopieren und ausfüllen:
   - `NODE_ENV=production` — schaltet den passwortlosen Dev-Login ab.
   - `DATEN_WURZEL=C:\HandwerksPro` — ein Ordner, in dem alles liegt
     (daten/, backups/, druck/, logs/, tmp/).
   - `ADMIN_NAME=admin` + `ADMIN_PASS=<frisches Passwort>` — Seed-Admin beim
     ersten Start (wird ignoriert, sobald User existieren).
   - `DATABASE_URL=postgres://...` — **echte PostgreSQL-DB vom NAS** (siehe unten).
   - `BACKUP_DIR=\\nas\backup\handwerkspro` — Sicherungen auf den NAS-Share.
   - `LOG_DATEI=%DATEN_WURZEL%\logs\server.log` — Logs auf Platte statt Konsole.
   - KI: `KI_PROVIDER=openai`, `KI_BASE_URL=<Strata-URL>/v1`, `KI_API_KEY=<Key>`,
     `KI_MODEL=<Modell>` — Strata als OpenAI-kompatibler Provider. Core-Geschäft
     läuft auch OHNE Strata (Stub).
5. **Datenbank** — Laptop bekommt die **echte DB vom NAS** (PostgreSQL), nicht
   die SQLite-Testkiste. `DATABASE_URL` auf das NAS setzen, dann:
   `npm run migrate` (idempotent — anwendbar auf einer frischen u. auf einer
   vorhandenen DB).
6. **Starten** — `npm run build` (Frontend + Backend) dann `npm start`
   (liest `.env`, serviert auf `PORT=3000`).
7. **Prüfen** — Im Browser `http://localhost:3000`, Login mit `admin` + Passwort.

## Zwei Datenbanken (why)
- **SQLite** = Entwicklung/Tests: eingebaut in Node, keine Installation, jede
  Test-Datei bekommt eine frische `:memory:`-DB. `DATABASE_URL` leer ⇒
  SQLite-Datei unter `<DATEN_WURZEL>/daten/handwerkspro.sqlite`.
- **PostgreSQL** = Produktion auf dem NAS: echte Multi-User-DB mit Zeilen-
  sperren/Transaktionen. `DATABASE_URL=postgres://...` ⇒ dieser Treiber.
- Der Code bleibt in einem portablen SQL-Teilmengen-Dialekt — beide laufen.

## Aktueller Stand & Docker (01.01.2027)
- **NAS-Produktion läuft NATIV**, nicht in Docker: systemd-Dienst `handwerkspro`
  (User `mArc`) mit Node direkt, SQLite unter
  `/volume1/homes/mArc/handwerkpro/daten/handwerkspro.sqlite`, Dienst startet
  nach Reboot automatisch. Kein Container auf dem NAS im Einsatz.
- `Dockerfile` + `docker-compose.yml` im Repo-Root sind ein **optionaler Stack**
  (App + PostgreSQL 17 + nginx-Proxy, siehe `deploy/nginx.conf`) — für
  Multi-User-Produktion über PostgreSQL oder Tests gegen echte DB. Wer den
  Stack nimmt: `cp .env.example .env`, `POSTGRES_PASSWORD` setzen,
  `docker compose up -d`.
- PostgreSQL bleibt voll unterstützt (Dialekt-Umschaltung über `DATABASE_URL`);
  SQLite bleibt der Standard für Entwicklung, Tests und den NAS-Einzelplatz.

## Qualitätsgate (vor/after Änderungen)
- `npm run check` — Frontend-Typencheck + Backend-Typencheck + ESLint + Vitest.
- `npm run test:pg` — komplette Suite gegen echtes PostgreSQL
  (`TEST_DATABASE_URL` wird per `cross-env` gesetzt; Docker-PostgreSQL nötig).
- Aktuell: SQLite 241/241 + PostgreSQL 241/241 grün.

## Abnahme-Checkliste (morgen)
- [ ] Node ≥ 22.5 installiert (`node -v`).
- [ ] Repo geklont + `npm install` durchgelaufen.
- [ ] `.env` gesetzt (NODE_ENV, DATEN_WURZEL, ADMIN_PASS, DATABASE_URL, BACKUP_DIR).
- [ ] `npm run migrate` ohne Fehler gegen die NAS-DB.
- [ ] `npm start` läuft, Login funktioniert.
- [ ] Zweites Gerät + Handy erreichen die App im LAN.
- [ ] Backup + Restore probiert (Daten intakt).
- [ ] Strata als KI-Provider eingebunden (optional — Core läuft auch ohne).