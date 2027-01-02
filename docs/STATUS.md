# Aktueller Stand & Übergabe an das 3090-Ich

> **Für:** Die andere Instanz dieser Software (läuft zu Hause auf der 3090).
> **Zweck:** Damit du den aktuellen Stand + die richtige Einrichtung kennst,
> ohne dass Marc Dinge mehrfach erklären muss.
> **Stand:** 01.01.2027 — Version **1.5.0** (Refactor-Commit `56295a5`, live
> auf dem NAS deployt 13:12 mit Backup `pre-deploy-20270101-131119`;
> Health-Check OK, Live-`app.js`/`style.css` hash-identisch zum lokalen Build).
> **Nachtrag 02.01.2027 (manuelle Kunden-Zuordnung, LIVE auf dem NAS):**
> CalDAV-Sync importiert jeden Termin **ohne** Kunden-Zuordnung
> (`kunde_id` nullable, Migration `0007`). Neuer Knopf **„Kunde vorschlagen“**
> im Tages-Dialog: die App schätzt Kandidaten aus Titel/Beschreibung/Ort
> (Vollname > eindeutiger Nachname, Teilstrings zählen nie), der Nutzer
> entscheidet per Klick. `PUT kundeId=null` löscht die Zuordnung wieder.
> Damit ist der „wolfgang behindi → Erika Wolf“-Fehler strukturell weg.
> Tests 251 grün, Typecheck sauber. **Commit `cd82750` gepusht, NAS-Deploy
> 12:36 (Health-Check OK).** Migration 0007 auf der Bestands-DB: FK-Prüfung
> via `fkAus` außerhalb der Transaktion aus — sonst `DROP TABLE termin` =
> `FOREIGN KEY constraint failed` (Crash-Loop); 1.355 Termine erhalten.
> **Nachtrag 01.01.2027 (Spätnachmittag, bis Commit `d28e50d`+Cleanup):**
> Klick-Semantik im Kalender (Termin→Bearbeiten, Tag→Neu, Nummer→Tagesliste),
> Hover-Lift an Terminen, Monatsansicht zeigt alle Termine pro Tag,
> flackerfreie Skeletons + SW cache-first (instant Module, v202),
> Repo-Cleanup: `deu.traineddata` → `public/lang/deu.traineddata.gz`
> (Offline-OCR verdrahtet). **Docker:** NAS läuft NATIV (systemd+Node+SQLite);
> `Dockerfile`/`docker-compose.yml` = optionaler Stack, nicht im Einsatz.
> Vorheriger Release-Stand 31.12.2026: Feature-Commit `061b851` (live
> neu gestartet 23:31; Live-Smoke-Test bestanden, Testdaten aufgeraeumt).
> Release 1.5.0: „Neuer Termin" = Kunden-Maske — Kunden-Daten-Block im
> Termin-Dialog (jedes Feld sucht live wie im Kundenmodul), Kunde wird beim
> Speichern automatisch angelegt oder zugeordnet (Telefon-Dedupe).
> Details in `docs/CHANGELOG.md`.

---

## Was HandwerksPro ist

Büro- + Außendienst-Software für Handwerksbetriebe: Kunden, Termine, Rechnungen,
Angebote, Kasse mit TSE (KassenSichV), Mahnwesen, Buchhaltung/Bank, KI-Assistent,
E-Mail-Assistent, Kalender (CalDAV).
Stack: **Fastify + TypeScript** (Backend), **React/Vite** (Frontend), **SQLite**
(`node:sqlite`), Production optional PostgreSQL.

---

## Was hier eingerichtet wurde (Stand 30.12.2026)

- **Produktivbetrieb auf dem NAS** (Synology DS223j): App + SQLite-Daten unter
  `/volume1/homes/mArc/handwerkpro/`. Läuft als systemd-Dienst `handwerkspro`
  (User `mArc`), Port 3000, überlebt Reboot, startet automatisch.
  - LAN (Büro): `http://192.168.178.250:3000`
  - Internet (Außendienst): `https://handwerk.marcsein.synology.me`
- **EC-Zahlungsterminal — echte Anbindung (kein Stub mehr):**
  Verifone **V660c-A** über Kassenprotokoll **ZVT/TCP** (Plain-TCP, kein TLS),
  Terminal `192.168.178.64:22000`.
  - Implementiert in `src/modules/kasse/zahlungsterminal-zvt.ts`.
  - Eingebunden in `src/modules/kasse/kasse-service.ts`
    (`holeZahlungsterminalService`, Anbieter `zvt`/`verifone`).
  - Protokoll: Authorization `06 01` (Betrag = 6 Byte BCD in Cent) → Terminal
    nimmt an (`80 00 00`) → Kunde zahlt → Status-Information `04 0F` →
    Completion `06 0F` (Erfolg) / Abort `06 1E`.
  - **Offline-Fallback bleibt:** Terminal-Fehler blockiert die Kasse nicht
    (Audit `KASSE_EC_TERMINAL_OFFLINE`, manuelle EC-Erfassung möglich).
  - Live-Test 30.12.: Authorization wird angenommen; ohne Karte-Antippen
    bricht das Terminal nach ~35 s ab (korrektes Timeout-Verhalten).
- **Firmendaten vervollständigt** (DB `firmendaten` id=1): Inhaber Marc Lauder,
  Adresse, Telefon, E-Mail, Steuernummer, USt-IdNr + Bankdaten (Oldenburgische
  Landesbank AG, BLZ, IBAN, BIC).
- **EINE Wahrheit: die Datenbank (NEU 30.12.2026, v1.3.0):** Der Live-Betrieb
  liest **keine `.env`-Einstellungen** mehr. Alle User-Settings (E-Mail, Bank-PIN,
  CalDAV, Drucker, KI, backup_dir, druck_ordner) kommen aus der DB; Speichern im
  Frontend schreibt die DB. `.env` bleibt nur fuer Infra (PORT, HOST,
  DATABASE_URL, SQLITE_PATH, DATEN_WURZEL, LOG_*, NODE_ENV, ADMIN_*). Einmaliger
  Seed `seedAusUmgebung(db)` uebernimmt `.env`-Werte nur fuer Schluessel ohne
  vorhandene DB-Zeile. Neue DB-Keys: `email_imap_ordner`, `email_smtp_port`,
  `email_smtp_secure` (im Einstellungsformular pflegbar, auf dem NAS bereits
  gefuellt: smtp_port=465, smtp_secure=1).
- **Kalender-Sync (CalDAV) repariert + beschleunigt (NEU 30.12.2026):**
  Handy (CalDAV) + PC (Outlook) + HandwerksPro synchen ueber den NAS-Kalender.
  - Echter CalDAV-Weg: `https://marcsein.synology.me:5001/caldav.php/mArc/home`
    (Handy nutzt den; NAS-intern `http://localhost:5000/caldav.php/mArc`).
  - Kalender-Ordner heißt `home` (Anzeigename „Kalendar_Firma"), nicht „Kalender".
  - `holeEvents` nutzt einen **calendar-query-REPORT** (alle Events in einer
    Antwort) statt PROPFIND + GET pro Event: **127 s → ~4 s** bei 1700+ Events.
  - Sync-Handler lädt vorhandene Termine einmal (Set/Map) statt ~3500 Einzel-Selects.
  - `caldav_url/user/pass/kalender` kommen aus der DB (DB > `.env`);
    `caldav_kalender` jetzt auch im Einstellungsformular.
- **GitHub-Quellen-Repo aktuell:** `Marc-Sein/Qwen4HandwerkerXXSoftware` (Branch
  `main`). Quellen-Updates werden per Git gepusht.
- **Demo-Modus konto-gesteuert (v1.4.0) + bulletproof-Haertelung (v1.4.1,
  31.12.2026):** Login `demo`/`demo` wechselt in eine separate Demo-DB
  (`daten/handwerkspro-demo.sqlite`, geseed + Demo-User + 2 Beispieldaten-
  Kunden). **Das angemeldete Konto bestimmt die DB jetzt bei JEDER
  authentifizierten Anfrage** (Self-Heal im Auth-Hook) — Session-Restore,
  Neustart und manueller Schalter koennen die App nicht mehr dauerhaft auf
  der falschen DB halten. Sitzungen werden in beiden DBs aufgelöst (kein
  401/Re-Login-Zwang); fehlgeschlagene Logins lassen die DB unveraendert.
  Keine Vermischung: Geschaeftsdaten leben nur in einer DB;
  Benutzer/Sitzungen/Firmendaten/Einstellungen werden bei jedem Wechsel
  echt -> demo gespiegelt (nie zurueck). Regressionstests: `test/demo.test.ts`
  (6 Faelle). Live-Check NAS 31.12. bestanden: festgefahrenene Lauder-Sitzung
  heilt zur echten DB (2045 Kunden), `demo`/`demo` in die Demo-DB (3 Kunden).
  Login-Grossschreibung behoben (JS-Handler ueberspringt `data-gross="aus"` +
  Feld-Attribute `autoCapitalize=none` etc.). Service-Worker auf network-first
  (v195) — Deployments sofort sichtbar.
- **Neuer Termin = Kunden-Maske (NEU 31.12.2026, v1.5.0):** Der Termin-Dialog
  ist konsistent zum Kundenmodul: gleicher Kunden-Daten-Block (gleiche Felder,
  Breiten, Anordnung), jedes Kontakt-Feld ist zugleich Live-Suchfeld
  (UND-Verknuepfung wie im Kundenmodul), das separate „Kunde suchen"-Feld
  entfaellt. Kunde beim Speichern automatisch anlegen oder zuordnen:
  `POST/PUT /api/termine` nimmt `kundeId` oder `kunde`-Block; Helper
  `findeOderLegeKunde` matcht erst ueber die Telefonnummer (kanonisch),
  sonst Name+Strasse+PLZ; Neuanlage mit der selben K-Nummer wie das
  Kundenmodul + Event `KundeAngelegt`. Umbuchen per PUT moeglich.
  Live-Getestet 31.12. auf dem NAS (201-Anlegen, Dedupe, K-Nummer `K-0003`).
- **Refactor + Idempotenz (NEU 01.01.2027, Commit `56295a5`):** Frontend-Views
  aufgeteilt (`einstellungen/Formulare`, `kalender/Ansicht` + `TerminDialog`
  + `zeit`, `kasse/helfer`, `kunden/DetailAnsicht`), Backend-Helfer ausgelagert
  (Buchhaltung-CSV, Druck-PDF, Kasse-Anbieter/Berichte, Rechnung-Helfer),
  Offline-Modul im Frontend (`frontend/src/offline.ts`). Schreib-Endpunkte
  (Kalender/Kunden) bekommen Idempotenz-Schlüssel (`src/kernel/idempotenz.ts`,
  Tabelle lazy angelegt). Live deployt 13:12 mit Backup
  `pre-deploy-20270101-131119`, Health-Check OK, Tests 241 gruen.
- **Netzwerkweg / Fernzugriff via Fritzbox-DynDNS (NEU 30.12.2026):**
  Zugriff von aussen aufs NAS ohne Tunnel-Software und ohne das NAS zu belasten.
  - **Weg:** Büro-Fritzbox (FRITZ!Box 7530 AX, 24/7-Strom) via **MyFRITZ!/DynDNS**.
    Kein Tunnel-SW (Büro-PC hat keinen Dauerstrom); NAS nicht zusätzlich belasten
    (wenig RAM) — deshalb Fritzbox.
  - **MyFRITZ!-Adresse:** `k8xcbr0868vk8pgl.myfritz.net` → Public-IP `89.166.140.170`.
  - **Portfreigaben** (alle → NAS `192.168.178.250`): extern `443→443` (HTTPS),
    `5001→5001` (DSM-Fallback), **`2222→22` (SSH, NEU)**.
  - **SSH von aussen (getestet 30.12.2026, Exit 0, Hostname „NAS"):**
    `ssh mArc@k8xcbr0868vk8pgl.myfritz.net -p 2222` (Passwort in `SEKRET.txt`).
- **Drucker eingebunden (NEU 30.12.2026):** Zwei Netzwerkdrucker im LAN
  gefunden + angebunden (Raw-TCP, Port 9100, PDF-Direktdruck):
  - **Brother HL-L3210CW** — `192.168.178.32` (aktiv eingestellt).
  - **Epson** (integrierter WLAN-Printserver) — `192.168.178.49`.
  - Einstellung `drucker_adresse` (DB, hat Vorrang vor `drucker_url`/
    `DRUCK_URL`): IP oder „IP:Port". Wechsel Brother <-> Epson = Wert in
    Einstellungen -> „Drucker & NAS" aendern. Leer = PDF-Datei-Ordner.
  - Live-Test vom NAS aus: beide Drucker `{"ok":true}`.
- **Build-Workflow:** Wird **lokal** auf dem Büro-PC gebaut (NAS hat nur 2 GB
  RAM), Artefakte per SCP + tar aufs NAS. Tests: `npx vitest run` (251 gruen,
  Stand 02.01.2027).

---

## Wichtige Fakten (Umgebung)

| Was | Wert |
|-----|------|
| Büro-PC (Windows) | 192.168.178.201 — hier wird an der Quelle gearbeitet |
| NAS (Synology DS223j) | 192.168.178.250 — App :3000, SSH-Benutzer `mArc` |
| 3090 (zuhause) | eigene Dev-Umgebung; NAS-Zugriff via Fritzbox `k8xcbr0868vk8pgl.myfritz.net:2222` (SSH) — kein Tunnel-SW (Büro-PC ohne Dauerstrom) |
| EC-Terminal (ZVT/TCP) | 192.168.178.64:22000 |
| Fritzbox (Router) | 192.168.178.1 — MyFRITZ!: `k8xcbr0868vk8pgl.myfritz.net` |
| Öffentlich (Internet) | 89.166.140.170 — SSH: extern `2222` → NAS `22` |
| Strata-KI (Provider) | `http://u8lbnckdhonmgpsw.myfritz.net:47832/v1` |

---

## Geheimnisse — WO, nicht WAS

Alle Passwörter/Keys liegen in **`C:\Users\mArc\Desktop\GEHEIMNISSE\SEKRET.txt`**
(Büro-PC). Dort sind vollständig hinterlegt: HandwerksPro-Benutzer, NAS-SSH,
Fritzbox, mail.de, Strata-KI-Key, GitHub-PAT.
Auf dem NAS liegt die `.env` mit den echten Werten.
**Im Repo bewusst KEINE Geheimnisse:** `.env` und `.env.bak*` sind in der
`.gitignore`; `.env.example` enthält nur Schlüssel-Namen + Platzhalter.

---

## Offene Punkte

- **Händler-Passwort am EC-Terminal** ist noch die Werkseinstellung — vor
  Produktivbetrieb ggf. ändern (Marc fragen).
- **Buchhalter-Email** (`steuerberater_email`) + **Mahnanwalt-Email**
  (`mahnanwalt_email`): trägt Marc selbst in den Einstellungen ein.
- **Optional:** `ec_terminal_anbieter` als Dropdown (statt Textfeld) in den
  Einstellungen — mehr Komfort.

---

## Wie weitergearbeitet wird (Quellen-Update)

1. Repo klonen:
   `git clone https://github.com/Marc-Sein/Qwen4HandwerkerXXSoftware`
   (auf dem Büro-PC: `credential.helper=store` + PAT in `~/.git-credentials`
   → kein Token-Prompt mehr).
2. NAS-Quelle per Tar über SSH hierholen + ins Klon entpacken
   (`node_modules`/`dist`/`data`/`.git` ausschliessen).
3. `.env.bak*` ist gitignoret (enthält Geheimnisse) — nicht committen.
4. Commit + Push. **GitHub akzeptiert für Git-Operationen kein Passwort, nur einen
   PAT** (Classic mit Scope `repo`, oder Fine-grained mit `Contents: Read/Write`).

**Build & Deploy auf dem NAS:**
```bash
export PATH=/usr/local/bin:/usr/bin:/bin:$PATH
cd /volume1/homes/mArc/handwerkpro/app
npm run build                     # typecheck:frontend + vite build + tsc
printf '%s\n' 'NAS-PW' | sudo -S systemctl restart handwerkspro
sleep 8
curl -s http://localhost:3000/api/health
```

**Hinweise:**
- Dev-Login (passwortlos) gilt nur, wenn `NODE_ENV` nicht `production`/`test` ist.
- Terminal-Fehler blockiert die Kasse nicht (nur TSE-Fehler tut das).
- Bei Fragen: Marc fragt nicht gern zweimal — Kontext selbstständig wiederverwerten.