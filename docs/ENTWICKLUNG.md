# Entwicklungsdoku — HandwerksPro

Stand: 01.01.2027 — Version 1.5.0 (Phase 1–9 + Ausbaustufen: Grundsystem,
Kalender, Rechnung, Buchhaltung, Dashboard, Mahnwesen, Steuer- & Export,
Kasse/Kassenbuch, Druck, KI- und E-Mail-Assistent, Lager, Kontakte, Notizen).
Versionshistorie: `docs/CHANGELOG.md`. Der ursprüngliche Plan (v2.0) liegt
nur noch in der git-Historie.

---

## 1. Was das ist

HandwerksPro ist eine selbst gehostete Handwerker-Software als **modularer
Monolith**: ein stabiler Kernel (Auth, Audit-Log, Event-Bus/Outbox,
Nummern-Service, Einstellungen) plus austauschbare Fachmodule (erst: Kunden;
später: Kalender, Rechnung, Buchhaltung, Mahnwesen, …). Zielplattform
Version 1.0 (Nutzer-Entscheidung 29.12.2026): ein **Laptop** betreibt die
Software inkl. SQL-Datenbank; ein **NAS** ist Dateiablage (Archiv, PDFs,
Backups). Zugriff von Windows & Android per Browser (PWA).

**Leitplan (aus dem Plan v2.0):** Zuerst eine Software, die ohne KI vollständig
funktioniert. Die KI (Phase 8–9) setzt oben auf.

## 2. Voraussetzungen

- Node.js ≥ 22.5 (entwickelt mit Node 26; `node:sqlite` ist eingebaut)
- Für Tests/Entwicklung **kein** Docker und **kein** PostgreSQL nötig
  (SQLite-Treiber)
- Für Produktion: PostgreSQL 17 auf dem Laptop (Docker Compose optional —
  `docker-compose.yml` liegt bereit); Dateivolumes zeigen auf den NAS-Share

## 3. Schnellstart (Entwicklung)

```bash
npm install
Copy-Item .env.example .env        # oder: cp .env.example .env
npm run migrate                    # Schema anlegen (idempotent)
npm run seed -- --name admin --pass DEINPASSWORT
npm run dev                        # http://localhost:3000
npm test                           # 241 Tests, ohne externe Dienste
```

Ohne `.env` läuft alles mit Defaults: SQLite-Datei `daten/handwerkspro.sqlite`
unter der Daten-Wurzel (Default: Projekt-Wurzel, per `DATEN_WURZEL` setzbar),
Port 3000. Der Seed-Admin wird beim Start auch automatisch angelegt, wenn
`ADMIN_PASS` gesetzt ist und noch keine Benutzer existieren.

## 4. Konfiguration (Umgebungsvariablen)

| Variable | Bedeutung | Default |
|---|---|---|
| `DATEN_WURZEL` | Daten-Wurzel für alle Runtime-Pfade (DB, Uploads, Backups, Druck-PDFs, Logs, Temp) | Projekt-Wurzel |
| `DATABASE_URL` | `postgres://…` => PostgreSQL; leer => SQLite | leer (SQLite) |
| `SQLITE_PATH` | SQLite-Datei-Override (nur wenn `DATABASE_URL` leer) | `<DATEN_WURZEL>/daten/handwerkspro.sqlite` |
| `PORT` / `HOST` | HTTP-Server | `3000` / `0.0.0.0` |
| `ADMIN_NAME` / `ADMIN_PASS` | Auto-Seed des ersten Admins (nur wenn DB leer) | `admin` / leer |
| `LOG_LEVEL` | Fastify-Loglevel | `info` |
| `LOG_DATEI` | Log-Datei schreiben (leer => stdout) | leer |

Runtime-Struktur unter der Daten-Wurzel (Nutzer-Entscheidung 29.12.2026 —
„ein Ordner, alles drin"): `daten/` (SQLite + Uploads), `backups/`,
`druck/rechnungen/` + `druck/drucksachen/` (PDF-Ausgabe), `logs/`, `tmp/`.
Alle Ordner sind in der `.gitignore`; zentrale Auflösuung in
`src/kernel/pfade.ts`.

Geheimnisse gehören in `.env` (nicht im Repo) bzw. in die Einstellungen; die
Globale-Konvention gilt: Langfrist-Geheimnisse nach
`Desktop\GEHEIMNISSE`, `.env` nur als Laufzeit-Konfiguration.

## 5. Architektur

```
src/
  index.ts                 # Einstieg: migrate → seed → server → event-loop
  kernel/
    db/                    # Treiber-Abstraktion (sqlite.ts, postgres.ts), Migration-Runner
    migrations/            # Kernel-Schema (0001_kernel)
    auth/                  # Argon2id + Sitzungen (service.ts, password.ts)
    audit/                 # Audit-Log (append-only)
    events/                # Event-Bus + Transactional-Outbox + Hintergrund-Loop
    numbering/             # Nummern-Service (Zähler je Jahr, Zeilen-Sperre)
    settings/              # Firmendaten + Einstellungen (Key/Value, Defaults)
    modules/               # Modul-Vertrag (Manifest, Kontext, Autoload)
    server.ts              # Fastify-App: Health, Auth, Einstellungen, Audit, Module
    cli/                   # migrate.ts, seed.ts
  modules/
    kunden/                # Modul „Kunden" (module.json, Migration, Routen)
    kalender/              # Modul „Kalender" (module.json, Migration, Routen,
                           #   Event-Abonnements für das Ampelsystem)
    rechnung/              # Modul „Rechnung" (module.json, Migration, Routen,
                           #   Finalisierung via Kernel-Nummern-Service + Outbox)
    buchung/               # Modul „Buchhaltung" (module.json, Migration, Routen,
                           #   CSV-Import + Abgleich-Engine + ZahlungZugeordnet-Event)
    mahnwesen/             # Modul „Mahnwesen" (module.json, Migration, Routen,
                           #   1-Monats-Regel-Scan + Mahnstufen + Druckwarteschlange)
    export/                # Modul „Export" (module.json, rein lesend,
                           #   Steuer-CSV + ZUGFeRD-XML + § 14 UStG-Pruefung)
    druck/                 # Modul „Druck" (module.json, PDF per pdfkit,
                           #   Druckziel-Interface + Warteschlangen-Consumer)
    ki/                    # Modul „KI" (module.json, Agent-Schleife ueber
                           #   Kernel-Tools; Provider steckbar)
    email/                 # Modul „E-Mail" (module.json, Migration, Routen,
                           #   IMAP/SMTP-Interfaces + Klassifikation + Routing)
    dashboard/             # Modul „Dashboard" (module.json, rein lesend,
                           #   Aggregat-Endpoint /api/dashboard, keine Migration)
public/                  # PWA-Frontend (index.html, app.js, style.css,
                         #   sw.js, manifest.json, icon.svg) — statisch
                         #   über den Kernel ausgeliefert
test/                      # Vitest-Suite (94 Tests)
```

### 5.1 Modul-Vertrag (Plan Kap. 3.3)

Jedes Modul ist ein Paket unter `src/modules/<name>/` mit:

- `module.json` — Manifest (Name, Version, Kernel-Version, verbrauchte/
  gesendete Events, Berechtigungen, eigene Tabellen),
- `migrations/` — eigene versionierte Migrationen (nur eigene Tabellen),
- `index.ts` — exportiert `HandwerkerModul { manifest, migrationen, register }`.

Der Kernel übergibt jedem Modul einen `ModulKontext` (DB, Audit, Event-Bus,
Einstellungen) — kein direkter Zugriff ins Kernelinnere. Module werden beim
Start autoloadet; pro Modul schaltet ein Feature-Flag
(`einstellung: modul.<name>.aktiv = "0"`) es ab.

**Neues Modul anschließen:** Ordner anlegen, Manifest + Migration + `index.ts`
schreiben, in `src/index.ts` zur `moduleListe` hinzufügen. Bestehende Module
merken nichts (Kopplung nur über Events).

### 5.2 Datenbank: zwei Dialekte, eine portablen SQL-Teilmenge

- **SQLite (`node:sqlite`)** — Entwicklung & Tests: keine externen Dienste,
  Transaktionen via `BEGIN IMMEDIATE` (serialisiert Schreibende → Nummern-Sperre
  ist implizit gegeben).
- **PostgreSQL (`pg`)** — Produktion auf dem Laptop: Nummernvergabe mit expliziter
  Zeilen-Sperre (`SELECT … FOR UPDATE`).

Alle Migrationen und Abfragen bleiben in einer portablen SQL-Teilmenge:
Zeitstempel als ISO-8601-TEXT, JSON als TEXT, Primärschlüssel über das
Migrations-Token `{{AUTOINCREMENT}}` (SQLite `AUTOINCREMENT` vs. PostgreSQL
`GENERATED BY DEFAULT AS IDENTITY`). Platzhalter werden je Dialekt gebaut
(`?` vs. `$1…`).

### 5.3 Auth & Rollen

- Argon2id via `hash-wasm` (reines WASM, keine Native-Builds): 19 MiB Speicher,
  2 Iterationen, 32-Byte-Hash, encoded-Format (Parameter im Hash eingebettet).
- Sitzungen server-seitig (Tabelle `sitzung`), Token in httpOnly-Cookie
  (`sameSite=lax`, 7 Tage). Logout entfernt die Zeile.
- Rollen: `ADMIN` (schreiben) und `NUR_LESEN` (nur GET/HEAD/OPTIONS + Logout),
  erzwungen per Fastify-Hook.

### 5.4 Audit-Log & Outbox

- `audit_log` ist append-only (kein UPDATE/DELETE im Code). Getestet werden
  LOGIN/LOGOUT, KUNDEN_ANLEGEN/AENDERN, FIRMENDATEN_AENDERN,
  EINSTELLUNG_AENDERN, TERMIN_ANLEGEN/TERMIN_AENDERN, RECHNUNG_ANLEGEN/
  AENDERN/FINALISIEREN, NUMMER_VERGEBEN, BANKIMPORT, ZAHLUNG_ZUORDNEN/
  BESTAETIGEN.
- Outbox: `enqueueEvent(tx, …)` nur **innerhalb** der fachlichen Transaktion
  (sonst keine Atomicität). Der Hintergrund-Loop (`startEventLoop`, 5 s) stellt
  zu und markiert `verarbeitet_am`. Tests decken Rollback- und Zustell-Fälle ab.

## 6. API-Überblick (Phase 1–9 + Druck + Frontend)

`GET /` liefert die PWA-Shell (`public/index.html`), alle Assets statisch
über den Kernel; unbekannte `/api/`-Pfade antworten mit 404-JSON. Das
Frontend spricht dieselben REST-Endpunkte wie nachstehend.

| Methode | Pfad | Zweck | Rolle |
|---|---|---|---|
| GET | `/api/health` | Health (ohne Auth) | — |
| POST | `/api/auth/login` | Anmeldung → Sitzungs-Cookie | — |
| POST | `/api/auth/logout` | Abmeldung | beide |
| GET | `/api/auth/me` | aktiver Benutzer | angemeldet |
| GET | `/api/kunden[?q=]` | Liste/Suche (Name/Vorname/Ort) | angemeldet |
| GET | `/api/kunden/:id` | Einzel-Kunde | angemeldet |
| POST | `/api/kunden` | Kunde anlegen (Event `KundeAngelegt`) | ADMIN |
| PUT | `/api/kunden/:id` | Kunde ändern | ADMIN |
| GET | `/api/einstellungen/firma` | Firmendaten | angemeldet |
| PUT | `/api/einstellungen/firma` | Firmendaten ändern | ADMIN |
| GET | `/api/einstellungen` | alle Einstellungen (mit Defaults) | angemeldet |
| PUT | `/api/einstellungen` | eine Einstellung ändern | ADMIN |
| GET | `/api/audit` | Audit-Log (neueste 200) | ADMIN |
| GET | `/api/termine?von=&bis=` | Termine im Zeitbereich (Kalenderansichten) | angemeldet |
| GET | `/api/termine/:id` | Einzel-Termin (inkl. Kundendaten) | angemeldet |
| POST | `/api/termine` | Termin anlegen (Farbe startet ROT) | ADMIN |
| PUT | `/api/termine/:id` | Termin ändern (Farbe nicht änderbar) | ADMIN |
| POST | `/api/rechnungen` | Rechnungs-Entwurf (kundeId oder terminIds; `zeitUEbernahme: true` übernimmt gebuchte Zeiten) | ADMIN |
| GET | `/api/rechnungen[?status=&ueberfaellig=1&kunde_id=&offen=1]` | Liste mit Filtern (`offen=1` nur nicht voll bezahlte finalisierte Rechnungen, `kunde_id` filtert) | angemeldet |
| GET | `/api/rechnungen/:id` | Details (Positionen, Termine, Snapshots) | angemeldet |
| PUT | `/api/rechnungen/:id` | Entwurf ändern (finalisiert: 409) | ADMIN |
| POST | `/api/rechnungen/:id/finalisieren` | Finalisieren (Nummer + Snapshots + Event) | ADMIN |
| POST | `/api/rechnungen/:id/gutschrift` | Gutschrift-Entwurf anlegen (Art VOLL/TEIL; nur nach Finalisierung) | ADMIN |
| GET | `/api/gutschriften[?status=]` | Gutschriften-Liste | angemeldet |
| GET | `/api/gutschriften/:id` | Gutschrift-Details (Positionen, Ursprungsrechnung) | angemeldet |
| PUT | `/api/gutschriften/:id` | Gutschrift-Entwurf ändern (finalisiert: 409) | ADMIN |
| DELETE | `/api/gutschriften/:id` | Gutschrift-Entwurf löschen (finalisiert: 409) | ADMIN |
| POST | `/api/gutschriften/:id/finalisieren` | Finalisieren (Nummer via `praefix_gutschrift`; Rechnung => STORNIERT/KORRIGIERT + Event) | ADMIN |
| POST | `/api/kasse/vorgang` | Kassen-Vorgang anlegen (Positionen + Zahlungen; Zahlungssumme muss der Bruttosumme entsprechen; optional `rechnung_id` = Rechnungszahlung) | ADMIN |
| GET | `/api/kasse/vorgang[?status=]` | Kassen-Vorgänge listen (max. 200) | angemeldet |
| GET | `/api/kasse/vorgang/:id` | Kassen-Vorgang-Details (Positionen, Zahlungen, TSE-Daten) | angemeldet |
| POST | `/api/kasse/vorgang/:id/abschliessen` | TSE-Flow (Start => Abschluss => Signatur festreiben); TSE-Fehler = 502, Zahlung gilt als NICHT abgeschlossen | ADMIN |
| POST | `/api/kasse/vorgang/:id/abbrechen` | Vorgang abbrechen (OFFEN/TSE_GESTARTET => ABGEBROCHEN) | ADMIN |
| POST | `/api/kasse/vorgang/:id/stornieren` | Storno/Teilrückstattung (optional `betrag`); STORNIERT-Vorgang mit Bezug, Umkehrung gebucht | ADMIN |
| GET | `/api/kasse/kassensturz` | Rechnerischer Bargeldbestand + bisherige Kassenstürze | angemeldet |
| POST | `/api/kasse/kassensturz` | Kassensturz erfassen (`gezaeht`); Differenz gegen rechnerischen Stand | ADMIN |
| GET | `/api/kasse/ausfall` | Ausfallbetrieb: TSE-Status + Vorgänge mit unvollständiger TSE (BMF) | angemeldet |
| GET | `/api/kasse/dsfinvk[?von=&bis=]` | DSFinV-K-Export (XLSX, BZSt-Spezifikation 2.3/2.4); Default heute | angemeldet |
| GET | `/api/kasse/elster-meldedaten` | ELSTER-Datblatt (§ 146a Abs. 4 AO): Systemart, Seriennummern, TSE-Art | angemeldet |
| GET | `/api/kasse/tagesabschluss[?von=&bis=]` | Basis-Tagesabschluss (Summen je Zahlungsart, Default heute) | angemeldet |
| GET | `/api/kasse/tse/status` | TSE-Status + Meldedaten (§ 146a Abs. 4 AO) | angemeldet |
| GET | `/api/lager/artikel[?suche=&nurAktive=0]` | Artikel listen (Suche per SKU/Bezeichnung) | angemeldet |
| POST | `/api/lager/artikel` | Artikel anlegen (SKU unique, doppeltes SKU = 409) | ADMIN |
| GET | `/api/lager/artikel/:id` | Artikel-Details | angemeldet |
| PUT | `/api/lager/artikel/:id` | Artikel ändern (aktiv=0 = archivieren, kein Löschen) | ADMIN |
| GET | `/api/lager/artikel/:id/bewegungen` | Bestandsbewegungen eines Artikels | angemeldet |
| POST | `/api/lager/bewegung` | Bewegung buchen (EINGANG/AUSGANG/KORREKTUR; kein Minusstand; Belegbezug Kasse/Rechnung möglich) | ADMIN |
| GET | `/api/lager/bewegungen[?artikelId=]` | Bewegungen listen | angemeldet |
| GET | `/api/lager/niedrig` | Artikel mit Bestand <= Mindestbestand | angemeldet |
| POST | `/api/angebote` | Angebots-Entwurf (gleiches Blatt wie die Rechnung; `zeitUEbernahme` möglich) | ADMIN |
| GET | `/api/angebote[?status=]` | Angebotsliste | angemeldet |
| GET | `/api/angebote/:id` | Angebots-Details (Positionen, Termine, Umwandlung) | angemeldet |
| PUT | `/api/angebote/:id` | Angebot ändern (finalisiert: 409) | ADMIN |
| POST | `/api/angebote/:id/finalisieren` | Angebot finalisieren (Nummer + Snapshots, kein Ampel-Event) | ADMIN |
| POST | `/api/angebote/:id/entscheid` | Entschluss ANGENOMMEN/ABGELEHNT (nur nach Finalisierung) | ADMIN |
| POST | `/api/angebote/:id/umwandeln` | In neuen Rechnungsentwurf umwandeln (Angebot => UMGEWANDELT) | ADMIN |
| GET | `/api/termine/:id/zeit-positionen` | Vorschau: gebuchte Zeiten des Termins als Positionen | angemeldet |
| POST | `/api/buchhaltung/csv-import` | Kontoauszug-CSV importieren (Abgleich läuft automatisch) | ADMIN |
| POST | `/api/buchhaltung/camt-import` | CAMT.052/053-XML importieren (EBA-Format, Doppel-Import-Schutz) | ADMIN |
| POST | `/api/buchhaltung/e-rechnung-import` | E-Rechnung (ZUGFeRD/Factur-X) als XML oder PDF importieren; Original bleibt unverändert (GoBD), geparste Felder = Vorschläge | ADMIN |
| GET | `/api/buchhaltung/eingangsrechnungen` | erkannte Eingangsbelege listen | angemeldet |
| GET | `/api/buchhaltung/bank/status` | Ist die Bank-Direktanbindung konfiguriert? | angemeldet |
| POST | `/api/buchhaltung/bank-import` | Umsätze per FinTS abrufen (Default letzte 30 Tage; PIN/TAN) | ADMIN |
| GET | `/api/buchhaltung/zahlungen[?von=&bis=]` | Importierte Zahlungen (neueste 200) | angemeldet |
| POST | `/api/buchhaltung/zuordnungen` | manuelle Zahlungszuordnung | ADMIN |
| PUT | `/api/buchhaltung/zuordnungen/:id/bestaetigen` | Betrags-Vorschlag bestätigen | ADMIN |
| GET | `/api/buchhaltung/wer-hat-bezahlt` | Kundenübersicht offen/bezahlt | angemeldet |
| GET | `/api/dashboard` | Finanz-Aggregat: KPIs, überfällige/bald fällige Rechnungen, offene Buchungen, Kunden-Salden | angemeldet |
| GET | `/api/mahnwesen/vorschlaege` | mahnfaellige Rechnungen nach 1-Monats-Regel (mit gerendertem Text) | angemeldet |
| POST | `/api/mahnwesen/vorschlaege/:rechnungId` | Mahnvorschlag anlegen (VORGESCHLAGEN) | ADMIN |
| GET | `/api/mahnwesen` | Mahnungen auflisten | angemeldet |
| POST | `/api/mahnwesen/:id/bestaetigen` | Mahnung bestätigen (Mahnstufe steigt) | ADMIN |
| POST | `/api/mahnwesen/:id/druckauftrag` | Druckauftrag anlegen (nur für bestätigte Mahnungen) | ADMIN |
| GET | `/api/mahnwesen/druckauftraege` | Druckwarteschlange | angemeldet |
| GET | `/api/export/steuer[?von=&bis=]` | CSV für den Steuerberater (USt-Summe + Rechnungsdetail, DATEV-fähig) | angemeldet |
| GET | `/api/export/zugferd/:rechnungId` | ZUGFeRD/Factur-X-XML (EN16931) je finalisierter Rechnung | angemeldet |
| GET | `/api/export/validierung[?rechnungId=]` | § 14 UStG-Prüfung der Pflichtangaben | angemeldet |
| GET | `/api/druck/rechnung/:id/pdf` | Rechnung als PDF (pdfkit) | angemeldet |
| GET | `/api/druck/mahnung/:id/pdf` | Mahnung als PDF (Stufe, Frist, eingefrorener Text) | angemeldet |
| GET | `/api/druck/gutschrift/:id/pdf` | Gutschrift als PDF | angemeldet |
| GET | `/api/druck/kasse/:id/pdf` | Kassenbeleg als PDF (ohne TSE-Rohdaten) | angemeldet |
| POST | `/api/druck/kasse/:id/drucken` | Kassenbeleg an das Druckziel uebergeben | ADMIN |
| POST | `/api/druck/arbeiten` | Druckwarteschlange abarbeiten (Retry bis 3 Versuche, Ziel via `DRUCK_AUSGABE`) | ADMIN |
| GET | `/api/buchhaltung/zuordnungen` | Zuordnungen listen (Vorschläge zuerst, mit Rechnungs-/Zahlungsbezug) | angemeldet |
| GET | `/api/ki/tools` | Kernel-Tool-Definitionen + aktiver LLM-Provider | angemeldet |
| POST | `/api/ki/anfrage` | KI-Agent-Schleife (max. 5 Tool-Runden; Audit mit Akteur KI) | ADMIN |
| GET | `/api/ki/audit[?limit=]` | KI-Audit-Log; KI-Zahlungsvorschläge mit menschlicher Bestätigung (`bestaetigt`/`von`/`am`) | ADMIN |
| POST | `/api/email/synchronisieren` | IMAP-Quelle abholen, klassifizieren, routen (Stub ohne Konfiguration) | ADMIN |
| GET | `/api/email[/:id]` | eingehende Mails listen / Einzel-Mail | angemeldet |
| GET/POST | `/api/email/sendungen` | ausgehende Sendungen listen / Entwurf anlegen | angemeldet/ADMIN |
| POST | `/api/email/sendungen/:id/senden` | ueber SMTP-Absender senden (Statusprotokoll) | ADMIN |

**Event-Verträge:** Das Kalender-Modul abonniert `RechnungFinalisiert` und
`ZahlungZugeordnet`; Payloads tragen `{ terminIds: number[] }` (plus
`rechnungId`/`zahlungId`). Beide werden tatsächlich gesendet —
`RechnungFinalisiert` bei jeder Finalisierung (in derselben Transaktion wie die
Nummernvergabe), `ZahlungZugeordnet` bei jeder bestätigten Zahlungszuordnung
(auto oder manuell). Seit Phase 6 sendet der Mahn-Scan `RechnungUeberfaellig`
(`{ rechnungId }`) für mahnfaellige Rechnungen; das Mahnwesen-Modul abonniert
`RechnungUeberfaellig` (automatischer Mahnvorschlag) und `ZahlungZugeordnet`
(Zahlung => Mahnung ERLEDIGT). Seit 0.19.0: `GutschriftFinalisiert`
(`{ gutschriftId, rechnungId, art }`, Producer Rechnung-Modul; Consumer
Buchhaltung-Modul aktualisiert die offene-Summe-Beziehung) und
`ERechnungEmpfangen` (`{ emailId, von, dateiname, inhaltB64 }`, Producer
E-Mail-Modul bei erkanntem E-Rechnung-Anhang; Consumer Buchhaltung-Modul legt
den Eingangsbeleg an). Seit 0.20.0: `KassenVorgangAbgeschlossen`
(`{ vorgangId, uuid, brutto, kundeId, benutzer, positionen[], zahlungen[] }`,
Producer Kasse-Modul bei erfolgreichem TSE-Abschluss; Consumer: Lager-Modul
bucht den Verkauf als Warenausgang, Kassenbuch-Modul bucht die BAR-Summe als
`quelle='KASSE'`-Eintrag). Und `LagerBewegungGebucht` (`{ bewegungId,
artikelId, typ, menge, bestand, referenzTyp, referenzId }`, Producer
Lager-Modul bei jeder Buchung).
Seit 1.5.0 sendet auch das Kalender-Modul `KundeAngelegt` (`{ kundeId, name }`),
wenn beim Anlegen eines Termins ueber den Kunden-Daten-Block ein neuer Kunde
entsteht — derselbe Event wie beim Kunden-Modul bei `POST /api/kunden`.
Weitere Producer-Module andocken ohne Umbau —
ereignisgesteuert nach Plan Kap. 3.1.

## 7. Betrieb (Laptop + NAS, Version 1.0)

```bash
# auf dem Laptop (PowerShell; Docker optional):
cp .env.example .env            # POSTGRES_PASSWORD setzen
docker compose up -d --build    # oder: npm run build && npm run start
```

- `app` (dieses Image) + `db` (postgres:17-alpine, Volume `handwerkspro-db`)
  + `proxy` (nginx, LAN-Port 8080 → app:3000). Ohne Docker: direkter
  Node-Prozess (`npm run start`) gegen die lokale PostgreSQL-Instanz.
- TLS terminiert der eigene nginx-Proxy (bewusst ohne Zertifikate am Start —
  einfacher LAN-Betrieb); für Internet-Zugriff VPN (Tailscale/WireGuard).
- Migrationen laufen beim Serverstart automatisch (idempotent); erster Admin
  über `ADMIN_NAME`/`ADMIN_PASS` in `.env` oder `docker compose exec app node
  dist/kernel/cli/seed.js --name admin --pass …`.

**Verifiziert (22.12.2026, Entwicklungsmaschine):** Der Compose-Stack
(`docker compose up -d --build`) wurde gegen einen echten Docker-Daemon
(postgres:17 + nginx-Proxy auf Port 8080) gebaut und gestartet; der komplette
Arbeitsfluss über den Proxy wurde gegen **PostgreSQL** durchgespielt (Login,
Kunde, Termin, Rechnungs-Entwurf, Finalisierung `HN-2026-00001`, CSV-Import mit
AUTO-Zuordnung, Zahlungsstatus, Ampel rot => gelb => grün, Dashboard).

**Dialekt-Verträge für PostgreSQL** (in der echten Prüfung aufgetreten und
behoben — bei neuen Modulen beachten):
- Migrationen werden in der **übergebenen Reihenfolge** angewendet (Abhängigkeit
  zwischen Modulen via Fremdschlüssel; nicht nach Name sortieren).
- `COUNT(*)`/`SUM(numeric)` kommen als Strings an — mit `Number()` normalisieren.
- Positionale Platzhalter: `placeholderAt(dialect, pos)` statt mehrfach
  `placeholders(dialect, 1)` in derselben Anweisung.

Vor dem produktiven Einsatz auf dem Laptop: `docker compose up` + Smoke-Test
(Login, Kunde anlegen, Audit-Eintrag prüfen).

## 8. Wartung (Plan Kap. 9)

- Vor jedem Update: Backup (`pg_dump` bzw. SQLite-Datei-Kopie) + Staging-Test.
- `npm test` ist der Smoke-Test für Schema- und Kernel-Änderungen.
- Semantische Versionierung; jede relevante Änderung in `CHANGELOG.md`.
- Restore-Test quartalsweise (dokumentierter Vorgang, s. Plan Kap. 8).

**Backup- & Restore-Skripte (Plan Kap. 8, lokal fertig; NAS-Ziel später):**
- `scripts/backup.ps1` erzeugt per `docker compose` einen PostgreSQL-Dump
  (`pg_dump --clean --if-exists`, idempotent wieder spielbar) oder eine
  SQLite-Dateikopie, legt ihn in `BACKUP_DIR` (Default `<DATEN_WURZEL>/backups`) und
  räumt Bestände älter als `-RetentionTage` (Default 14) auf.
- `scripts/restore.ps1` spielt den neuesten (oder per `-Datei` gewählten)
  Dump zurück; `-ZielDb <name>` restores in eine Testdatenbank — so happens
  der quartalsweise Restore-Test ohne Risiko auf der Live-Datenbank.
  Verifiziert am 22.12.2026: Dump (36 KB) → Restore in `handwerkspro_test`
  → `COUNT(*) rechnung = 2` → Test-DB gelöscht.
- NAS: `BACKUP_DIR` in `.env` auf den NAS-Share zeigen lassen (z. B.
  `\\nas\backup\handwerkspro`); die Skripte selbst ändern sich nicht.
  Hyper Backup (Volumes) + Offsite bleiben NAS-Aufgaben. Verfahren und
  dokumentierter Restore-Test: `docs/VERFAHRENSDOKUMENTATION.md` (Kap. 5).

## 9. Bekannte Grenzen (bewusst, Prototype-Niveau)

- Kein CSRF-Schutz über SameSite hinaus, kein Rate-Limiting, kein 2FA
  (Plan Kap. 4.8 „optional später").
- Sitzungen ohne Expiration-Verlängerung (fest 7 Tage).
- PWA-Frontend existiert (Shell offline per Service Worker), aber ohne
  Offline-Schreibbetrieb — API-Aufrufe brauchen Verbindung.
- Rechnungsnummern tragen einen UNIQUE-Constraint (seit Phase 3); der
  Nummern-Service vergibt Nummern transaktionssicher mit Zeilen-Sperre
  (`FOR UPDATE` auf PostgreSQL, `BEGIN IMMEDIATE` auf SQLite).
