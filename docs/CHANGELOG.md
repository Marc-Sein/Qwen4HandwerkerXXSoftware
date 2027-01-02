# Changelog

Alle nennenswerten Änderungen an diesem Projekt werden in dieser Datei
dokumentiert. Das Format orientiert sich an „Keep a Changelog"; die
Projektversionierung folgt semantischer Versionierung (Plan Kap. 9).

## [Unreleased] - 2027-01-02

### Hinzugefuegt
- **Manuelle Kunden-Zuordnung statt Auto-Raten (Kalender):** Der CalDAV-Sync
  importiert jetzt **jedes** Ereignis ohne Kunden-Zuordnung (`kunde_id`
  nullable, Migration `0007_kalender_kunde_nullable`). Im Tages-Dialog
  schlägt der Knopf **„Kunde vorschlagen“** Kandidaten vor
  (`GET /api/termine/:id/kunden-vorschlaege`: Vollname als ganze Wörter >
  eindeutiger Nachname als ganzes Wort; Teilstrings wie „Wolf“ in
  „Wolfgang“ zählen nie) — der Nutzer entscheidet per Klick.
  `PUT /api/termine/:id` mit `kundeId: null` loescht die Zuordnung wieder.
  Damit kann ein Termin nie mehr falsch zugeordnet werden
  (Regression: „wolfgang behindi“ war faelschlich Erika Wolf).
  Tests: 251 gruen.
- **0007-Fix (Bestands-DB):** Migration `0007_kalender_kunde_nullable` crasht
  auf bestehenden Datenbanken (`rechnung`/`baustellen`/`kalender_feld`
  referenzieren `termin` per FK → `DROP TABLE termin` illegal, Dienst im
  Restart-Loop: `FOREIGN KEY constraint failed`). Neuer Runner-Flag `fkAus`:
  `PRAGMA foreign_keys` VOR/NACH der Transaktion umschalten (in der
  Transaktion wirkungslos). Auf dem NAS live verifiziert, Commit `cd82750`,
  1.355 Termine erhalten.

### Geaendert
- **Politur — Rechnung/Angebot/Gutschrift/Kasse (Vollanalyse 01.01.2027):**
  - **PUT umging die USt-Geschaeftsform:** `PUT /api/rechnungen/:id` und
    `PUT /api/angebote/:id` berechneten geaenderte Positionen ohne
    `normiereUstSatz` — ein Kleinunternehmer konnte per Edit 19% speichern,
    eine USt-Pflicht 0% (beim Anlegen wurde beides abgelehnt/erzwungen).
    Jetzt gilt die Durchsetzung auch beim Editieren.
  - **Angebot-Anlage war die Luecke:** `POST /api/angebote` durchsetzte die
    Geschaeftsform bisher gar nicht (KU bekam 19%, USt-Pflicht 0%);
    jetzt identisch zur Rechnung — Summen und spaetere Umwandlung sind
    wieder korrekt.
  - **Rechnung-PUT buuchte Zeiten nicht um:** Beim Wechsel der `terminIds`
    blieben uebernommene `zeit_eintrag`-Zeilen der alten Termine dauerhaft
    blockiert (`abgerechnet_rechnung_id`), die neuen Termine waren frei —
    Risiko der Doppelabrechnung. Jetzt: alte werden freigegeben, neue dem
    Entwurf zugewiesen (nur wenn der Entwurf ueberhaupt Zeiten traegt).
  - **Gutschrift-Anlage war nicht transaktional:** Kopf und Positionen
    wurden einzeln geschrieben — ein Fehler konnte eine Gutschrift ohne
    Positionen hinterlassen. Jetzt eine Transaktion.
  - **`ermittleKundeId` duldete keine Duplikate:** `terminIds: [5, 5]`
    wurde als „Termine existieren nicht" abgelehnt; die Pruefung laeuft
    jetzt auf der einmaligen Menge.
  - **Kasse — Teilrueckerstattung war Einmal-Sperre:** Nach der ersten
    Teilrueckerstattung blockierte jeder weitere Storno („bereits
    storniert"). Jetzt kumulativ: beliebig oft bis zum Vollbetrag
    (Cent-Toleranz), Betrag wird auf das noch Offene gekappt; der
    Vollstorno nach Teilrueckerstattung zeigt einen passenden Hinweis.
    Doku-Kommentar + Audit-Hinweis entsprechen der anteiligen USt-
    Berechnung (kein „19% genaehert" mehr).
  - **Idempotenz-Tabelle wuchs unbegrenzt:** `src/kernel/idempotenz.ts`
    raeumt jetzt opportunistisch auf — beim Speichern (gedrosselt auf
    einmal pro Tag und Prozess) verschwinden Schluessel, die älter als
    30 Tage sind. 30 Tage bewusst gewaehlt: Offline-Replays koennen
    Tage spaet kommen. Neue Tests `test/idempotenz.test.ts` (3).
  - **Regressionstests +3** (`rechnung.test.ts`: USt-Regeln per PUT,
    Zeit-Umbuchung; `kasse.test.ts`: Mehrfach-Teilrueckerstattung) sowie
    `idempotenz.test.ts` (Rund-Trip, Aufräumen) — 247 Tests gruen,
    Typecheck + Lint sauber.
- **Kalender — Termin-Dialog zweispaltig umgebaut (Nutzer-Wunsch
  01.01.2027):** Der Dialog ist deutlich groesser (`sm:max-w-5xl`,
  `sm:h-[80vh]`). Links stehen die Eingabefelder (Kundendaten + Titel/
  Beginn/Ende, bei Bedarf scrollbar), rechts das Live-Suchergebnis als
  eigenes Panel (statt der bisherigen Trefferliste unter den Feldern),
  unten belegen die Beschreibung die unteren 30% der Dialoghoehe. Auf
  Mobilgeraeten stapelt sich alles weiterhin untereinander. Reines
  Layout-Umbauen — Logik (Live-Suche, kundeId/kunde-Block, Pflicht-
  pruefung) unveraendert. Nachgang (Nutzer-Feedback): links/rechts als
  identische Karten (gleiche Groesse, Rahmen, Innenabstand) — die
  schwebenden Label-Chips werden nicht mehr am Rand abgeschnitten,
  beide Seiten haben Luft zum oberen Rand. Nachgang 2 (Nutzer-Feedback):
  erzwungene Dialoghoehe entfernt — die Karten folgen dem Inhalt, die
  Beschreibung steht direkt unter den Feldern (feste Hoehe statt
  starrer 30%); das Feld „Titel" heißt jetzt „Titel des Termins" mit
  Hinweis „Was wird gemacht?" (Placeholder) — es ist der Termin-Titel,
  nicht der Kunden-Titel.
- **Kalender — Wochen-/Tag-Ansicht waren leer (Nutzer-Bericht 01.01.2027):**
  Die Zeit-Ansicht berechnete die Block-Position mit Epoch-Minuten statt
  mit der lokalen Stunde (`start/60000 - START_STUNDE*60`), wodurch jeder
  Termin-Block ~60 Mio. Pixel unter das Raster geschoben wurde — im DOM
  vorhanden, fuer den Nutzer unsichtbar; Monat war nie betroffen (keine
  Positions-Berechnung dort). Fix: `getHours()*60 + getMinutes() -
  START_STUNDE*60`. Visuell verifiziert: roter Block 09:00–10:00 in der
  Wochen- und Tag-Ansicht.
- **Cache-Buster (Nutzer-Problem 01.01.2027):** nach dem Klick-Deploy
  sah ein Client in Woche/Tag eine leere Fassung (Monat ok) —
  Verdacht: haengender alter Cache/Service-Worker. Die ausgelieferte
  Index.html referenziert app.js/style.css jetzt mit ?v=<Buildzeit>;
  damit umgeht auch ein Cache-First-Worker die veraltete Fassung.
- **Kalender — Klick-Semantik praecisiert (Nutzer-Wunsch 01.01.2027):**
  Klick auf einen Tag (Monats-/Zeitansicht) oeffnet direkt den Neuen-
  Termin-Dialog mit diesem Tag (09:00) vorbelegt — auch wenn der Tag
  schon Termine hat. Klick auf einen Termin-Chip/-Block oeffnet die
  Bearbeitung genau dieses Termins (statt der Tagesliste). Klick auf
  die Tagesnummer oeffnet die Tagesliste (Tages-Dialog mit
  Bearbeiten/Erledigt/Absagen/Rechnung). Ohne ADMIN-Recht: Tag =>
  Tagesliste, Termin => Feld-Sheet.
- **Refactor ohne Verhaltensänderung (Commit `56295a5`):** Frontend-Views
  aufgeteilt (`einstellungen/Formulare`, `kalender/Ansicht` + `TerminDialog` +
  `zeit`, `kasse/helfer`, `kunden/DetailAnsicht`); Backend-Helfer ausgelagert
  (`src/modules/buchhaltung/csv.ts`, `src/modules/druck/pdf-builder.ts` +
  `pdf-helpers.ts`, `src/modules/kasse/anbieter.ts` + `berichte.ts`,
  `src/modules/rechnung/helpers.ts`). Frontend neu gebaut (`public/`).
- **Idempotenz-Schlüssel für Schreib-Endpunkte:** neuer Kernel
  `src/kernel/idempotenz.ts` (`idempotenz_schluessel`, lazy angelegt);
  Doppel-Klicks/Retry bei Kalender- und Kunden-Anlage werden abgefangen.
- **Offline-Modul im Frontend:** `frontend/src/offline.ts` (Offline-Status
  für die PWA); `api.ts` nutzt es.
- **Kalender — Hover-Hervorhebung an Terminen (Nutzer-Wunsch 01.01.2027):**
  Monats-Chips, Wochen-/Tag-Blocks und Tageslisten-Karten heben sich beim
  Überfahren federnd (`os-spring`) mit Schatten, Akzent-Ring und Aufhellen an,
  Dazu Tooltip „… — anklicken zum Bearbeiten". Die reine Zell-Hervorhebung
  reichte nicht — das Ziel muss vor dem Klick erkennbar sein.
- **Kalender — Monatsansicht zeigt ALLE Termine pro Tag (Nutzer-Bericht
  01.01.2027):** Der 3er-Cap mit „+N weitere" entfällt; Zeilen wachsen mit dem
  Inhalt, der Kalender-Wrapper scrollt intern bei sehr vollen Monaten.
- **Ladezustand flackerfrei + Module instant (Nutzer-Feedback 01.01.2027):**
  Skeleton-Balken pulsieren nicht mehr (statische Balken, „Flackern ist nicht
  very human"); der Service-Worker (v202) bedient JS/CSS cache-first mit
  Hintergrund-Auffrischung, HTML bleibt Netzwerk-first — Modulwechsel kommen
  aus dem Cache statt neu vom Netz (NAS-Antwortzeiten waren nie das Problem:
  Health ~200 ms, die 2–3 s waren Transfer über die Fritz-Relay-Strecke).
- **Repo-Cleanup + Offline-OCR (Nutzer-Frage nach Restbeständen 01.01.2027):**
  `deu.traineddata` (2 MB, Root) wurde nicht gebraucht (tesseract.js holte
  „deu" per CDN). Wandert nach `public/lang/deu.traineddata.gz` und wird über
  `langPath` in `src/modules/kontakte/index.ts` verdrahtet — OCR am NAS geht
  damit auch ohne Internet; Root-Datei gelöscht.
- **Doku — Docker-Einordnung:** NAS läuft NATIV (systemd + Node + SQLite);
  `Dockerfile`/`docker-compose.yml` sind der optionale Stack (Postgres +
  nginx), nicht im NAS-Einsatz. DEPLOY.md ergänzt, STATUS.md nachgeführt.

### Behoben
- **"Heute" war UTC statt Ortszeit (Backend):** Alle "heute"-Berechnungen
  über `toISOString().slice(0,10)` fielen zwischen 00:00 und 02:00
  Ortszeit auf den Vortag — betroffen: Faelligkeit/Ueberfaelligkeit
  (Rechnung, Mahnwesen, Hinweise), Dashboard-KPIs, Buchhaltungs-Defaults
  und die Bank-Datums-Normalisierung (FinTS). Fix: Kernel-Helfer
  `heuteLokalIso()`/`lokalIso()` in `src/kernel/db/driver.ts`, alle
  Stellen umgestellt (rechnung, mahnwesen, dashboard, hinweise,
  buchhaltung, fints, kasse, kassenbuch, druck). Test-Helfer ebenfalls
  lokal — sonst Flakes in den Nachtstunden.
- **Mahnwesen — Auto-Eskalation blieb nach Stufe 1 stecken:**
  `ueberfaellig_gemeldet_am` wurde nie zurueckgesetzt, der 15-Minuten-Scan
  konnte Stufe 2/3 daher nie automatisch vorschlagen. Fix: Flag faellt
  bei der Bestaetigung; entsteht kein Vorschlag (Mahnintervall laeuft
  noch), faellt das Flag ebenfalls — der Scan versucht es im Takt erneut.
- **Kasse — Teilstorno rechnete USt mit hartem 1.19:** Bei 7%-USt oder
  Kleinunternehmer war der USt-Anteil eines Teilstornos falsch. Fix:
  anteilige Berechnung vom Original-Vorgang (Invariante
  netto + ust = brutto bleibt erhalten).
- **Frontend — Lint-Warnungen auf 0:** `toast` in die Dependency-Arrays
  der Lade-Effects aufgenommen (toast ist stabil — kein
  Verhaltenswechsel), zweiuefluessige eslint-disable-Kommentare entfernt.

### Hinzugefuegt
- **Tests:** unverändert 241 grün (`npm run check`).
- **Live-Deployment 01.01.2027 (NAS):** Deploy mit Backup
  `pre-deploy-20270101-131119`; Dienst `handwerkspro` neu gestartet,
  Health-Check OK, Live-`app.js`/`style.css` hash-identisch zum lokalen Build.

## [1.5.0] - 2026-12-31

### Geaendert
- **Kalender — „Neuer Termin" jetzt konsistent zum Kundenmodul** (Nutzer-Wunsch
  31.12.2026): Der Termin-Dialog enthält den Kunden-Daten-Block (Nachname,
  Vorname, Straße/Nr., PLZ/Ort mit Autovervollständigung, Telefon, E-Mail) —
  gleiche Felder, gleiche Breiten und gleiche Anordnung wie im Kundenmodul.
  Das separate Feld „Kunde suchen" entfällt.
- **Jedes Kontakt-Feld ist zugleich Suchfeld:** Live-Suche über `/api/kunden`
  (300 ms Entprellung; alle ausgefüllten Felder werden UND-verknüpft —
  „Ziegelstr" in der Straße + „Müller" im Nachname = Filter auf Müller in der
  Ziegelstraße). Klick auf einen Treffer übernimmt den Kunden; ohne Treffer
  wird beim Speichern ein neuer Kunde angelegt.
- **Backend — Kalender-Modul:** `POST/PUT /api/termine` akzeptiert `kundeId`
  oder einen `kunde`-Block. Neuer geteilter Helper `findeOderLegeKunde`
  (`src/modules/kunden/index.ts`): Matching zuerst über die Telefonnummer
  (kanonisch: nur Ziffern, `00`→`0`, `49`-Präfix→`0`), sonst über
  Name+Straße+PLZ; findet keinen Kunden, wird über denselben Weg wie
  `POST /api/kunden` ein neuer angelegt (K-Nummer identisch).
  Antwort: `{ id, kundeId, kundeNeu }` (+ `kundeNummer` bei Neuanlage).
  `PUT /api/termine/:id` kann den Termin auf einen anderen Kunden umbuchen.
- **Events:** Das Kalender-Modul sendet seit dieser Version `KundeAngelegt`
  (`{ kundeId, name }`), wenn beim Anlegen eines Termins ein neuer Kunde
  entsteht (gleicher Event wie beim Kunden-Modul).

### Hinzugefuegt
- **Tests:** 4 neue Faelle in `test/kalender.test.ts` (Kunden-Block-Anlage mit
  K-Nummer + Audit-Eintrag `KUNDEN_ANLEGEN`; Dedupe bei `+49`/`0170`-Varianten
  => gleiche Kunden-ID; 400 ohne Kunden-Angaben; PUT-Umbuchen).
  Tests: 241 gruen.
- **Live-Deployment 31.12.2026 (NAS):** Smoke-Test gegen die Produktiv-API
  bestanden — Termin mit vorhandenem Kunden (201), Kunden-Block => neuer Kunde
  `K-0003`, Dedupe von `+49 151…` vs `0151/…` => gleicher Kunde. Testdaten
  danach entfernt.

## [1.4.2] - 2026-12-31

### Behoben
- **Transaktions-Races:** SQLite-Transaktionen werden serialisiert (Mutex-Kette);
  Postgres-Savepoints bekommen eindeutige Namen pro Ebene.
- **CalDAV-Fehler nicht mehr als leerer Kalender:** Fehler (Auth/5xx) werden
  geworfen statt `[]`; Fallback nur bei 405/501.
- **Demo-Sync aktualisiert:** Upserts statt `INSERT OR IGNORE`, inkl.
  `kleinunternehmer`; Synchronisierung bei jedem Wechsel in die Demo-DB.
- **Mahnwesen:** nur bei offenem Betrag > 0,50 Cent mahnen.
- **Rechnung:** USt wird pro Zeile gerundet, damit Zeilen- und Gesamtsumme
  cent-genau übereinstimmen.
- **Frontend Geld/Datum:** zentrales `parseDeutschZahl` (`1.234,56`/`1,5`),
  lokales Datum statt UTC (`heuteLokal`/`tagSchluessel`), Dialog mit
  Focus-Trap, Kapitalisierung nur für echte Textfelder (keine Passwörter/ß).
- **Migration-Drift:** zentrale Modul-/Migration-Liste für index, CLI und
  Tests; Seed idempotent. Event-Dispatch isoliert pro Event,
  `holeFirmendaten` race-sicher, KI-Datum/Betrag validiert.

### Hinzugefuegt
- **Regressionstests `test/sqlite-transaction.test.ts`** (2 Fälle): parallele
  Transaktionen und verschachtelte Savepoints. Tests: 237 grün.

## [1.4.1] - 2026-12-31

### Behoben
- **Demo-Modus bleibt nicht mehr auf der falschen DB (bulletproof).** Bis
  v1.4.0 schaltete nur der Login die Datenbank; eine alte Sitzung, ein
  Server-Neustart oder der manuelle Schalter konnten die App auf der
  Demo-DB halten, obwohl ein normales Konto (z. B. Lauder) angemeldet war.
  Ursachen:
  - Der DB-Wechsel lief nur bei `POST /api/auth/login` — Session-Restore
    und Neustart schalteten nie.
  - Der Wechsel passierte VOR der Passwortpruefung: ein fehlgeschlagener
    Login schaltete die DB trotzdem.
  - Benutzer/Sitzungen wurden nur beim ersten Anlegen der Demo-DB kopiert
    (nach einem Zuruecksetzen 401-Falle).

### Geaendert
- **Invariant: Das angemeldete Konto bestimmt die Datenbank.** Der Auth-Hook
  (`src/kernel/server.ts`) loest Sitzungen ueber `demo.holeBenutzerVonToken`
  auf und schaltet das Ziel bei JEDER authentifizierten Anfrage neu um
  (Self-Heal): `demo`/`demo` => Demo-DB, alle anderen Konten => echte DB.
  Eine Session kann waehrenddessen in BEIDEN DBs gefunden werden (kein 401,
  kein erzwungener Re-Login).
- Fehlgeschlagener Login stellt die vorherige DB wieder her (Revert im
  Login-Handler). Dev-Login wechselt vor dem Lookup in die echte DB.
- Konsistenz-Sync (Benutzer/Sitzungen/Firmendaten/Einstellungen, echt ->
  demo, idempotent per INSERT OR IGNORE) laeuft jetzt bei JEDEM Wechsel in
  die Demo-DB, nicht nur beim ersten Anlegen.
- Demo-Routen (`/api/demo`, `/api/demo/zuruecksetzen`) von `src/index.ts`
  nach `buildServer` verschoben — Auth-Hook gilt automatisch, Tests koennen
  die Routen direkt bauen.
- **Kunden: Sicherheitsabfrage vor dem Löschen als App-Modal**
  (`frontend/src/views/Kunden.tsx`, Nutzer-Wunsch 31.12.2026) statt
  `window.confirm` — der Browser kann `confirm` unterdruecken ("keine
  weiteren Dialoge anzeigen"), der `BestaetigungsDialog` kommt immer. Der
  Dialog nennt die Folge (Notizen gehen weg; Kassen-Vorgaenge und
  Archiv-Zeilen bleiben entkoppelt erhalten). Backend-409 bei Belegen/
  Terminen bleibt wie gehabt.
- **Feldbeschriftungen einheitlich (Nutzer-Wunsch 31.12.2026):** Alle
  Formularfelder nutzen jetzt das gemeinsame `Feld`-Pattern mit
  schwebender Beschriftung. Textarea-Labels heben sich genauso an die
  Oberkante wie Input-Labels (ursache: CSS-Specificity — die
  Textarea-Regel uebertonte die gehobene Lage, der Chip deckte die
  erste Textzeile ab, sichtbar z. B. bei "Textvorlage Stufe 1-3" in
  Einstellungen). Die statischen `<label>`-Felder in der Kasse
  (Gezähltes Bargeld, Monat, E-Mail-Adresse) wurden auf das
  Feld-Pattern umgestellt. Such-/Schnell Erfassungs-Felder (Kasse-Tabelle,
  Kalender-Filter, Notizen-Quick-Add, KI-Frage) bleiben bewusst
  Platzhalter-basiert.

### Hinzugefuegt
- **Regressionstests `test/demo.test.ts`** (6 Faelle): Login-Wechsel in beide
  Richtungen, Self-Heal nach manuellem Schalter, Sitzung aus der anderen DB,
  fehlgeschlagener Login aendert die DB nicht, keine Vermischung von
  Echt-/Demo-Daten, Zuruecksetzen mit frischem Seed.

## [1.4.0] - 2026-12-31

### Hinzugefuegt
- **Demo-Modus (konto-gesteuert, NEU):** Die Anmeldung `demo`/`demo` wechselt die
  gesamte App automatisch in einen Demo-Modus mit eigener Datenbank
  (`daten/handwerkspro-demo.sqlite`). Die Demo-DB wird beim ersten Demo-Login
  angelegt und mit Benutzern/Sitzungen/Firmendaten/Einstellungen aus der echten
  DB kopiert (INSERT OR IGNORE) plus Demo-Benutzer und 2 Beispieldaten-Kunden.
  Ein normaler Account (z. B. `Lauder`) wechselt automatisch zurueck zur echten
  DB. Demo-Name-Erkennung case-insensitive. Manuelle Umschaltung bleibt unter
  Einstellungen -> Darstellung vorhanden.
  - Neue Kernel-Module: `src/kernel/db/wechsel.ts` (wechselbarer-DB-Proxy,
    `schaffWechselDb`) und `src/kernel/demo/service.ts`
    (`schaffeDemoVerwaltung`: aktiviere/deaktiviere/zuruecksetzen/
    stelleAufKontoUm).
  - `src/kernel/pfade.ts`: `demoDbPfad()`.
  - Login-Route (`src/kernel/server.ts`) ruft vor `login()`
    `demo.stelleAufKontoUm(name)` auf.
  - Auth-Login case-insensitive: `WHERE LOWER(name) = LOWER(?)`.

### Geaendert
- **Rechnungen: Kunde nicht mehr zufaellig vorbelegt.** Die Kunden-Vorauswahl
  kommt nur noch aus dem Query-Parameter `?kunde=` (`frontend/src/views/
  Rechnungen.tsx`).
- **Service-Worker auf network-first (v195):** Deployments sind sofort sichtbar;
  der Cache dient nur noch als Offline-Fallback. Vorher cache-first (v194), was
  trotz STRG+F5 alte `app.js` ausliefern konnte.

### Behoben
- **Login written nicht mehr grossgeschrieben:** Der globale
  Erstbuchstabe-gross-Handler (`frontend/src/main.tsx`) ueberspringt Felder mit
  `data-gross="aus"`; die Login-Felder haben zusaetzlich `autoCapitalize="none"`,
  `autoCorrect="off"`, `spellCheck={false}`. Ursache war der JS-Handler, nicht
  das Betriebssystem.

### Bekannt (keine Code-Aenderung)
- **EC-Terminal im Demo-Modus:** Der Demo-Modus switcht nur die Datenbank; die
  EC-Terminal-Konfiguration (`ec_terminal_anbieter=zvt`,
  `ec_terminal_url=192.168.178.64:22000`) ist in echter und Demo-DB identisch,
  deshalb spricht der Demo-Modus dasselbe echte Terminal an. Bestaetigt der
  Terminal die Zahlung nicht (Offline-Fallback), entsteht Audit
  `KASSE_EC_TERMINAL_OFFLINE` — wie designed.

## [1.3.0] - 2026-12-30

### Geändert
- **Einstellungen: eine Wahrheit — die Datenbank.** Der Live-Betrieb liest
  keine `.env`-Einstellungen mehr. Alle User-Settings (E-Mail, Bank-PIN,
  CalDAV, Drucker, KI, backup_dir, druck_ordner) kommen aus der DB; Speichern
  im Frontend schreibt die DB; App-Start liest die DB. `.env` bleibt nur fuer
  Infra (PORT, HOST, DATABASE_URL, SQLITE_PATH, DATEN_WURZEL, LOG_*, NODE_ENV,
  ADMIN_*). Entfernte `.env`-Fallbacks: E-Mail, KI, Bank, CalDAV, Druck, Pfade;
  toter Code `mailAusUmgebung()` geloescht. SMTP-Port/-Verschluesselung und
  IMAP-Ordner sind jetzt DB-Keys (`email_smtp_port`, `email_smtp_secure`,
  `email_imap_ordner`) und im Einstellungs-Formular pflegbar.

### Hinzugefügt
- **`seedAusUmgebung(db)`**: einmalige Uebernahme von `.env`-Werten in die DB
  beim Start — nur fuer Schluessel ohne vorhandene DB-Zeile (vorhandene Werte
  bleiben unangetastet; DB > .env). Regressionstest in `einstellungen.test.ts`.

## [1.2.0] - 2026-12-30

### Hinzugefügt
- **Netzwerkdrucker per Raw-TCP (Port 9100):** Neue Einstellung
  `drucker_adresse` (z. B. "192.168.178.32") — PDF-Rohdaten direkt an
  Brother/Epson-Netzwerkdrucker. Prioritaet: drucker_adresse (Raw-TCP) >
  drucker_url (PDF-POST) > PDF-Datei-Ordner; jeweils DB > .env
  (DRUCK_ADRESSE). Frontend-Feld in Einstellungen -> "Drucker & NAS".
  Live-Test 30.12.: Brother HL-L3210CW (192.168.178.32) + Epson
  (192.168.178.49) beide ok.
- **Kalender-Sync (CalDAV) repariert + beschleunigt:** holeEvents nutzt
  einen calendar-query-REPORT (alle Events in einer Antwort, ~5 s statt
  ~10 min bei 1700+ Events); der Sync-Handler lädt vorhandene Termine
  einmal (Set/Map) statt pro Event ein Einzel-Select. Kalender-Name kommt
  aus der DB (`caldav_kalender`), nicht mehr nur aus .env.

### Geändert
- backupWurzel: DB-Einstellung `backup_dir` hat Vorrang vor BACKUP_DIR
  (Konsequenz der Regel DB > .env).

## [1.1.0] - 2026-12-30

### Geändert
- **Alle Runtime-Pfade gebuendelt unter einer Daten-Wurzel** (Nutzer-Wunsch
  29.12.2026 — ein Ordner, alles drin statt verteilter Ordner): zentrale
  Pfadaufloesung src/kernel/pfade.ts. DB, Uploads, Backups, Rechnungs-/
  Druck-PDFs, Logs und Temp leiten sich von DATEN_WURZEL ab (Default:
  Projekt-Wurzel). Struktur: daten/ (DB + Uploads), backups/,
  druck/rechnungen/ + druck/drucksachen/, logs/, tmp/. Bestehende Overrides
  (SQLITE_PATH, BACKUP_DIR, DRUCK_AUSGABE, Einstellungen rechnung_ordner/
  druck_ordner) bleiben gueltig.
- **Log-Datei optional (LOG_DATEI):** Produktion kann Logs in den Log-Ordner
  der Daten-Wurzel schreiben lassen; Default bleibt stdout.
- **Backup-/Restore-Skripte** folgen der neuen Wurzel (DATEN_WURZEL-faehig,
  SQLite-Default daten/handwerkspro.sqlite).

### Hinzugefügt
- DATEN_WURZEL + LOG_DATEI in .env.example dokumentiert; .gitignore um
  daten/, druck/, logs/, tmp/ ergaenzt; docs/ENTWICKLUNG.md aktualisiert.

## [1.0.0] - 2026-12-29

### Geändert
- **Zielplattform Version 1.0 festgelegt** (Nutzer-Entscheidung 29.12.2026):
  Laptop betreibt die Software inkl. SQL-Datenbank; NAS ist Dateiablage
  (Archiv, PDFs, Backups). Plan Kap. 2/6/7 auf Laptop+NAS-Modell umgestellt.
- **Sprachnotizen-Modul gestrichen** (Nutzer-Entscheidung 29.12.2026):
  die Honor-Hardware ist noch verschlüsselt; die Sprachnotiz wird
  nachgeliefert. Ausbau-Plan Phase 4 als gestrichen markiert, Research-Doku
  (4.1) bleibt als Referenz liegen.
- **Steuerberater-Modus = WIP für die Zukunft** (Nutzer-Entscheidung
  29.12.2026): Grundfunktion (Steuerberater-Entwurf aus der E-Mail)
  bleibt, autonome Versände mit Autonomie-Stufen sind Zukunft.

### Hinzugefügt
- **Verfahrensdokumentation (GoBD):** `docs/VERFAHRENSDOKUMENTATION.md` —
  Systembeschreibung, Erfassung/Änderung/Löschung, Audit & Events,
  IKS-Teile (Vier-Augen-Prüfungen, Plausibilitätsprüfungen,
  Zwei-Engine-Parität), dokumentiertes Backup-/Restore-Verfahren,
  Zugriff/Berechtigungen, ehrliche Grenzen. Checkliste „Verfahrensdoku + IKS"
  damit abgehakt.

### Behoben
- **Tests grün (222/222):** `test/migrate.test.ts` — Erwartungsliste um
  `0005_kunden_geo` ergänzt (Kunden-Modul hat 5 Migrationen);
  `test/email.test.ts` — an die Filter-Kette 29.12.2026 angepasst
  (`klassifiziereMitKunden` => `klassifiziereMail` mit Whitelist-Argument;
  Bank/Steuerbuero via `email_buchhaltung_whitelist`; unbekannte Absender
  => SONSTIGES statt Rueckfall auf KUNDE).
- **Plan-Korrekturen:** KI-Audit-Log als erledigt nachgetragen
  (seit 0.19.0 umgesetzt); E-Mail-Phase-Stand korrigiert (Zahlungsmails
  werden gekennzeichnet, nicht mehr automatisch gebucht).

## [0.23.0] - 2026-12-29

### Hinzugefügt
- **Notizen-Modul** (AUSBAU-PLAN Phase 1): neuer Module `src/modules/notizen`
  mit Tabelle `notiz` (Migration `0001_notizen`) — Text, optionaler Kunden-
  bezug und Faelligkeitsdatum; API Liste/Anlegen/Aendern/Loeschen;
  Frontend-Ansicht „Notizen" mit Schnelleingabe; unerledigte Notizen mit
  Datum heute/vergangen erscheinen im Dashboard („Notizen faellig").
- **Kontakte-Modul** (AUSBAU-PLAN Phase 2): Geschaeftskontakte-Kartei
  (Vertreter, Industrie-Ansprechpartner, Transportunternehmen, Kollegen)
  als eigene Module `src/modules/kontakte` mit Tabelle `kontaktkarte`
  (Migration `0001_kontakte`) — bewusst getrennt vom Kundenstamm; Suche,
  manuelle Anlage, Aendern/Loeschen, Foto-Upload per Handy-Kamera
  (Base64-Endpoint, Auslieferung als Bild); Frontend-Ansicht „Kontakte".
- **Kunden-Karte** (AUSBAU-PLAN Phase 3): Geocoding-Endpoint
  `POST /api/kunden/:id/geo` via OpenStreetMap-Nominatim (keylos),
  neue Spalten lat/lon (Migration `0005_kunden_geo`); Frontend:
  „Karte"-Knopf neben dem VIP-Feld, rechte Haelfte des Kunden-Moduls
  zeigt die Adresse als OSM-Karte mit Marker, offene Betraege und
  Kunden-Notizen.

### Geändert
- **Rechnung-Migrationen 0005/0006 waren nie registriert** (Dateien existierten,
  das `migrationen`-Array des Moduls fuer sie nicht) — `art`- und
  `betreff`-Spalten fehlten in der DB; Registrierung nachgereicht.
- Service-Worker auf v182.

## [0.22.0] - 2026-12-29

### Hinzugefügt
- **Rechnungen-Editor: Arbeit/Material-Toggle pro Leistungszeile**
  (Symbol-Button im Kasse-Stil: Schraubenschluessel = Arbeit, Karton =
  Material). Im Arbeits-Modus ersetzen „Arbeitszeit (h)" und „Stundenlohn"
  die Feldbeschriftungen; beim Umschalten auf Arbeit wird der Stundensatz
  aus den Einstellungen uebernommen. Neue DB-Spalte `art` auf
  `rechnungspost` (Migration `0005_rechnung_post_art`), Zeituebernahme
  setzt ARBEIT. Standard maessig vier Leistungszeilen im Editor.
- **Eigener Betreff** („Rechnung — …"): Eingabefeld mit Platz fuer 3-5
  Woerter hinter der Betreff-Zeile; leer = Auto-Zeile aus Position 1 bleibt
  sichtbar und wird gedruckt; ausgefuellt winscht vor der Auto-Zeile und
  landet im PDF. Neue Spalten `betreff` auf `rechnung` und `angebot`
  (Migration `0006_rechnung_betreff`).
- **Globale Eingabe-Kapitalisierung:** in allen Frontend-Textfeldern wird
  der erste Buchstabe beim Tippen/Einfuegen automatisch gross geschrieben
  (very-human-Design, Nutzer-Wunsch).

### Geändert
- **Druck-Design „Premium-Pass" ueber alle Belege hinweg:** einheitlicher
  Briefkopf (Logo links, Firmenname rechts, Kontaktzeile zentriert in
  Grau 8.5pt), geteilter Summenblock (Strich → USt → Netto → Abstand →
  Endsumme) fuer Rechnung und Kassenbeleg, Kassenbeleg mit
  „Danke fuer Ihren Einkauf. Vorsicht Stufe.", Zahlungseingange auf einer
  Zeile (Label rechtsbuendig, Wert rechtsbuenig).
- **Rechnung/Gutschrift-PDF:** Informationsblock rechtsverankert
  (Rechnungsdatum zuerst, „Verwendungszweck:" fett statt Rechnungsnummer),
  Betreff/Anrede-Abstand (2 bzw. 3 Zeilen), Rechnungsteil hoeher; Brief
  als Einzeiler (Ansaetze zusammengezogen, Anrede entfernt, Grossbuchstabe);
  Tabellenspalte „Summe" mit Brutto-Werten, Einzelpreis als Brutto-Anzeige.
- **Rechnungen-Frontend-Vorschau** entspricht jetzt dem PDF-Output
  (Briefkopf, Informationsblock, Summenblock, Fuszeile) — ein Dokumenten-
  system: Backend-PDF ist die Wahrheit, die Vorschau spiegelt sie.
- **Tabellen-Feinschliff:** USt-Kopfueberschrift ohne Prozentzeichen
  (das % steht pro Zeile hinter dem Wert), Zahlen in Menge/Einzelpreis/
  Arbeitszeit/USt zentriert in der Spalte, Summen-Spalte rechtsbuendig.

## [0.21.0] - 2026-12-29

### Hinzugefügt
- **Lager-Frontend-Modul** (Navigation „Lager"): Artikel-Verwaltung
  (anlegen/aendern/archivieren), Bestandsbewegungen (Eingang/Ausgang/
  Korrektur) mit Historie, Artikelsuche, Niedrigbestand-Warnung;
  **EK-/UVP-Preise** am Artikel (Migration `0002_lager_preise`:
  `ek_preis`, `uvp_preis`); globale Suche (Strg+K) um Artikel ergaenzt.
  Tests: 222 (inkl. EK/UVP-Anlegen+Aendern).
- **Rechnungszahlung im Laden:** Kunde in der Kasse waehlen => offene
  Rechnungen werden geladen => Auswahl fuellt die Position mit dem
  Rechnungsbetrag vor => „Kassieren & signieren" nimmt genau den
  offenen Betrag ein.

### Geändert
- **Rollentrennung Kasse / Kassenbuch / Einstellungen:** Kasse = aktive
  Vorgaenge (Verkauf mit TSE, Kassen-Eintragsmaske Einnahme/Ausgabe,
  Kassensturz als Knopf mit Dialog); Kassenbuch = Dokumentation der Kasse
  (Vorgaenge-Liste mit Beleg/Storno, Kassen-Journal, Tages-/
  Monatsabschluss, DSFinV-K-Export); ELSTER-Meldedaten und
  TSE-Ausfall-Zeitraeume als Mini-Knoepfe im Feld „Kasse & TSE".
- **Kassen-Vorgaenge-Liste aus der Kasse ins Kassenbuch verschoben**;
  Journal-Karte umbenannt in „Kassen-Journal (Barzahlungen)" — kein
  Doppelname mehr. Kassenbuch hat keine eigene Tabelle, sondern liest
  die kanonische `zahlung`-Tabelle (nur Bar-Anteil).

### Dokumentation
- **Go-Live-Doku auf Rev. 6** (`docs/KASSENSYSTEM-GOLIVE.md`):
  Rollentrennung, Verfahren Kassen-Eintrag/Journal (3.7), Dokumentation
  der Kasse (3.8), Erledigte Ausbaustufen Rev. 6 (Abschnitt 6),
  Funktionstest-Checkliste ergaenzt (Kassen-Eintrag, Rechnung im Laden,
  Lager-Bestandsabzug).

## [0.20.0] - 2026-12-28

### Hinzugefügt
- **Kasse-Modul mit TSE-Kern** (KassenSichV/§ 146a AO, KASSENSYSTEM-PLAN
  Phase 2.1–2.3): neues Modul `src/modules/kasse` mit Tabellen
  `kasse_vorgang`, `kasse_position`, `kasse_zahlung`, `kasse_tse_transaktion`
  (Migration `0001_kasse`). Vorgangs-Flow: anlegen (OFFEN) => finalisieren
  (TSE-Start A => Abschluss C => Signatur in DB => Event
  `KassenVorgangAbgeschlossen`, Status ABGESCHLOSSEN) => abbrechen
  (ABGEBROCHEN). Grundregel: keine Zahlung gilt als abgeschlossen, solange
  die TSE-Transaktion nicht abgeschlossen ist — TSE-Fehler hinterlaesst den
  Vorgang auf TSE_GESTARTET (Endpunkt liefert 502). Jede TSE-Rechnung mit
  UUID (Idempotenz). Neustart-Wiederherstellung (`stelleTseWiederHer`):
  offene TSE-Transaktionen werden beim Start treatment; bei zertifizierter
  TSE wird die Gerate-Seite abgefragt (Command I).
- **TSE-Adapter**: `TSEService`-Schnittstelle mit zwei Implementierungen —
  (1) Stub (deterministische HMAC-SHA256-Signatur, `zertifiziert = false`,
  fuer Entwicklung/Tests, Fehlermodus fuer Test der Fehlerpfade) und
  (2) Swissbit ueber AXXIS-TSE-Middleware (TCP: Commands A/B/C/D/E/F/G/H/I,
  GUID/ClientID-Mapping, `zertifiziert = true`). ProcessData nach
  Middleware-Beispiel (`Beleg^<brutto>_<ust19>_<ust7>_<ust5>_<ust0>^<betrag>:<art>`);
  exakte DSFinV-K-2.4-Pruefung folgt in Phase 4.
- **Einstellungen**: `tse_anbieter` (stub|swissbit-middleware),
  `tse_middleware_url`, `tse_client_id`, `tse_guid`, `kasse_seriennummer`.
- **Routes**: POST/GET `/api/kasse/vorgang`, GET `/api/kasse/vorgang/:id`,
  POST `.../abschliessen`, POST `.../abbrechen`, GET `/api/kasse/tse/status`.
- Tests: `test/kasse.test.ts` (10 Tests: Flow, Idempotenz 409, Summen-Check,
  Abbruch, TSE-Fehlerpfad, Wiederherstellung, ProcessData-Format,
  Swissbit-Protokoll-Helfer, Status-Endpunkt). Gesamtsuite: 186 Tests.
- **Event-Consumer (Modul-Kopplung ohne direkte Abhaengigkeit):**
  - Lager-Modul abonniert `KassenVorgangAbgeschlossen`: jeder Verkauf
    bucht den Bestand als Warenausgang ab (Belegbezug Kasse, Plan 1.2/1.5).
  - Kassenbuch-Modul abonniert `KassenVorgangAbgeschlossen`: die BAR-Summe
    wird als Eintrag mit `quelle='KASSE'` in die gemeinsame `zahlung`-
    Tabelle geschrieben (eine Quelle der Wahrheit; EC/UEBERWEISUNG laufen
    ueber Terminal/Bank, nicht als Bargeldbestand — Plan 1.7).
  - `KassenVorgangAbgeschlossen`-Payload angereichert (positionen mit
    artikelId, zahlungen, kundeId, benutzer) — Consumer brauchen keine
    Cross-Modul-Tabellenleses.
- **EC-Zahlungsterminal (erster Schliff, Plan 1.6):**
  `src/modules/kasse/zahlungsterminal.ts` (ZahlungsterminalService-
  Schnittstelle + Stub) und Integration in `finalisiereKassenVorgang`:
  offene EC-Zahlungen werden ans Terminal geschickt, die Referenz in
  `kasse_zahlung.terminal_referenz` festgeschrieben (nur ohne bestehende
  Referenz = Idempotenz bei Wiederholung). Offline-Fallback: Terminal-
  Fehler blockiert NICHT (manuelle EC-Erfassung), der Vorgang bleibt
  buchbar. Settings `ec_terminal_anbieter`/`ec_terminal_url`. Echtes
  Geraet (Protokoll) folgt.
- Tests: `test/kasse.test.ts` +3 (Bar=>Kassenbuch, EC=>Referenz, EC-
  Offline-Fallback), `test/lager.test.ts` +1 (Verkauf bucht ab).
  Gesamtsuite: 199 Tests.
- **Kassenmaske (UI, Plan 1.4):** neuer Tab "Kasse" mit View
  `frontend/src/views/Kasse.tsx` — Artikelsuche aus dem Lager (Live-
  Suche), Positionen-Editor mit freien Positionen, Live-Summe,
  Zahlungsart-Umschaltung (Bar/EC/Überweisung), Kundenwahl oder anonym,
  "Kassieren & signieren" (legt Vorgang an + TSE-Abschluss in einem
  Rutsch), TSE-Status-Badge (warnt bei Stub/Ausfall), Vorgangsliste mit
  Abbrechen-Knopf. Neue Status-Labels (TSE_GESTARTET => "Wird signiert",
  ABGEBROCHEN => "Abgebrochen"), Einstellungen-Abschnitt "Kasse & TSE"
  mit allen TSE-/EC-Feldern. SW-Cache v68. Browser-Smoke: kompletter
  Verkauf (Artikel suchen => hinzufuegen => kassieren => "Abgeschlossen")
  läuft durch.
- **Rechnungszahlung an der Kasse (Plan 1.5):** Migration
  `0002_kasse_rechnung` (`rechnung_id` an `kasse_vorgang`). Der Kassen-
  Abschluss schreibt die **kanonische Zahlung** in die gemeinsame
  `zahlung`-Tabelle (`quelle='KASSE'`, `externe_id='KASSE-<uuid>'`,
  `importlauf='KASSE'` = Bargeldbestand, `'KASSE-EC'/'KASSE-UEBERWEISUNG'`
  = nicht als Bargeld — Plan 1.7). Ist der Vorgang mit einer Rechnung
  verknüpft, ordnet der Buchhaltung-Consumer die Zahlung zu (bestaetigt,
  art MANUELL), setzt den Zahlungsstatus (OFFEN/TEILBEZAHLT/BEZAHLT) und
  sendet `ZahlungZugeordnet` (Mahnwesen => Erledigt); idempotent via
  Existence-Check. Der fruehere Kassenbuch-Event-Consumer ist entfallen
  (das Kassenbuch zeigt `importlauf='KASSE'`, keine Doppelbuchung).
  `GET /api/rechnungen` ganha `kunde_id`- und `offen`-Filter; die
  Kassenmaske laedt bei Kundenwahl die offenen Rechnungen und verknuepft
  die Zahlung. Tests: `test/kasse.test.ts` +4 (voll/Teil/Entwurf/EC-
  importlauf). Gesamtsuite: 203 Tests.
- **Basis-Tagesabschluss (Plan 1.9):** `holeTagesabschluss` + Route
  `GET /api/kasse/tagesabschluss?von=&bis=` (Default heute) liefert
  Summen je Zahlungsart (Anzahl + Brutto der abgeschlossenen Vorgänge),
  Gesamt (Netto/USt/Brutto) und Abbruch-/Storno-Kennzahlen. UI:
  "Tagesabschluss (heute)"-Karte in der Kassenmaske. Tests +2.
  Gesamtsuite: 205 Tests.
- **Kassenbeleg-PDF + Druck (Plan 1.8):** `baueKassenbelegPdf` im
  Druck-Modul (Firmenkopf, Beleg-Daten, Positionen, Summen, Zahlungsart —
  ohne TSE-Rohdaten) + Routen `GET /api/druck/kasse/:id/pdf` und
  `POST /api/druck/kasse/:id/drucken` (Druckziel-Interface + Audit
  `KASSENBELEG_GEDRUCKT`). UI: Beleg-Button (PDF) bei abgeschlossenen
  Kassen-Vorgängen. Die Rechnungs-E-Rechnung (`/api/export/rechnungen/
  :id/e-rechnung`) steht fuer Kassen-Verkaeufe mit Rechnungsbezug bereit.
  Tests +1. Gesamtsuite: 206 Tests.
- **Storno + Teilrückstattung + Kassensturz (Phase 3.1–3.3):**
  `storniereKassenVorgang` — Vollstorno als neuer STORNIERT-Vorgang mit
  Bezug (`storniert_von_vorgang_id`) + negativen Positionen/Zahlungen/
  Summen (Ursprung bleibt ABGESCHLOSSEN, GoBD); Teilrückstattung via
  optionalem `betrag`. Umkehrungen: Lager-Consumer bucht bei Storno
  EINGANG, negative kanonische Zahlung mindert den Bargeldbestand,
  Rechnungsbezug kehrt um. Route `POST /api/kasse/vorgang/:id/stornieren`
  (Doppelstorno 409). Kassensturz: Migration `0003_kasse_kassensturz`,
  `holeKassenstand`/`legeKassensturzAn`/`listeKassenstuerze` + Routen
  `GET/POST /api/kasse/kassensturz`. UI: Storno-Button + Kassensturz-
  Karte in der Kassenmaske. Tests +4. Gesamtsuite: 210 Tests.
- **Beleg-TSE-Felder (Plan 2.4, § 6 KassenSichV):** `baueKassenbelegPdf`
  liest die TSE-Daten aus `kasse_tse_transaktion` (Transaktionsnummer,
  Signaturzähler, Signatur gekürzt, TSE-Seriennummer, Anbieter) +
  `kasse_seriennummer`-Einstellung und druckt sie als
  "Technische Sicherheitseinrichtung"-Block auf den Kassenbeleg. Stub-TSE
  deterministisch (nicht zertifiziert, honest ausgewiesen); echte
  Hardware-TSE liefert die echte Signatur.
- **Ausfallbetrieb (Plan 2.5, BMF):** `holeAusfallReport` listet alle
  Vorgaenge, deren TSE-Transaktion nicht abgeschlossen ist (Status FEHLER
  oder GESTARTET — keine Signatur), plus den aktuellen TSE-Status. Route
  `GET /api/kasse/ausfall`. Tests +1. Gesamtsuite: 211 Tests.
- **DSFinV-K-Export (Phase 4.1):** `src/modules/kasse/dsfinv.ts`
  (`baueDsfinvExport`, exceljs) erzeugt eine XLSX-Datei mit den
  DSFinV-K-Blaettern nach der offiziellen BZSt-Spezifikation (v2.3/2.4):
  Bonkopf/Bonkopf_USt/Bonkopf_Zahlarten/Bon_Referenzen/Bonpos/Bonpos_USt/
  TSE_Transaktionen + Stammdaten (Kassen/TSE/Orte/USt) + Schluesselwerte
  (Zahlart/GV-Typ/Waehrungen) — exakte Spaltennamen aus der dekodierten
  Spezifikation. Route `GET /api/kasse/dsfinvk?von=&bis=`. UI:
  Export-Button (Monat) in der Kassenmaske. Tests +2. Gesamtsuite:
  213 Tests.
- **ELSTER-Meldedaten (Phase 4.3, § 146a Abs. 4 AO):** `holeElsterMeldedaten` liefert Systemart, Anzahl Systeme, Kassen-Seriennummer, TSE-Anbieter + -Seriennummer + Zertifizierungsstatus als Datblatt (manuelle ELSTER-Eingabe, keine automatische Uebermittlung). Route `GET /api/kasse/elster-meldedaten`. UI: ELSTER-Karte in der Kassenmaske. Tests +1. Gesamtsuite: 214 Tests.
- **Phase 5 — Härtung & Produktivsetzung:** 5.2 Backup/Restore bereits vorhanden und WAL-kompatibel (scripts/backup.ps1 mit WAL-Checkpoint TRUNCATE + scripts/restore.ps1). 5.3 Go-Live-Checkliste + Verfahrensdokumentation: docs/KASSENSYSTEM-GOLIVE.md (vereinfachtes Verfahrenshandbuch + Checkliste + bekannte Einschraenkungen). 5.1 Test-Abdeckung dokumentiert (offen nur Hardware-Punkte). KASSENSYSTEM-PLAN auf Rev. 5 — Umsetzung abgeschlossen.
- **Lager-Modul** (KASSENSYSTEM-PLAN Phase 1.1/1.2): neues Modul
  `src/modules/lager` mit Tabellen `artikel` (SKU unique, Bezeichnung,
  Verkaufspreis, USt-Satz, Bestand, Mindestbestand, aktiv) und
  `lager_bewegung` (append-only: EINGANG/AUSGANG/KORREKTUR mit Begruendung,
  optional Belegbezug Kasse/Rechnung, Benutzer). Grundregel: Bestand ist der
  kumulierte Stand der Bewegungen; Artikel werden nie geloescht
  (aktiv=0 = archiviert); kein Minusstand bei Ausgang. Event
  `LagerBewegungGebucht`. Routes: GET/POST `/api/lager/artikel`,
  GET/PUT `/api/lager/artikel/:id`, GET `/api/lager/artikel/:id/bewegungen`,
  POST `/api/lager/bewegung`, GET `/api/lager/bewegungen`,
  GET `/api/lager/niedrig` (Unterbestand-Warnung). Tests:
  `test/lager.test.ts` (9 Tests). Gesamtsuite: 195 Tests.
- **DSFinV-K Exportdialog** (KASSENSYSTEM-PLAN Phase 4.2): vollwertiger
  Dialog in der Kassenmaske — freier Zeitraum (von/bis), Datenbestand-Pruefung
  (`GET /api/kasse/dsfinvk/bestand`: Anzahl Vorgaenge, Summe, TSE-Abdeckung,
  Ausfall/Storno) und XLSX-Export mit Audit-Protokoll (`DSFINVK_EXPORT`).
  Tests in `test/kasse.test.ts`. Gesamtsuite: 216 Tests.
- **Storno mit eigener TSE-Transaktion** (KASSENSYSTEM-PLAN Phase 3.1):
  Voll- und Teilrueckerstattung erhalten jetzt eine EIGENE, signierte
  TSE-Transaktion (Start A => Abschluss C => Signatur in `kasse_tse_transaktion`,
  ProcessData `Beleg^<negativ>...`). Strikte KassenSichV: der Storno gilt erst
  mit Signatur als gebucht — ein TSE-Fehler rollt die gesamte Storno-Transaktion
  zurueck (Endpunkt liefert 502). Gesamtsuite: 217 Tests.
- **Ausfall-Zeiträume** (KASSENSYSTEM-PLAN Phase 2.5, BMF-Vorgaben): neue
  Tabelle `kasse_ausfall` dokumentiert Zeiträume, in denen die TSE nicht
  erreichbar war (Ausfallbeginn/-ende + betroffene Vorgänge). Automatische
  Erfassung: TSE-Fehler oeffnet einen Zeitraum, der naechste erfolgreiche
  TSE-Vorgang schliesst ihn wieder. Route `GET /api/kasse/ausfall/zeiträume`
  + Anzeige in der Kassenmaske. SW-Cache v80. Gesamtsuite: 218 Tests.
- **Kunden: USt-IdNr. (VUID) / B2B-Kennzeichnung** (Ausbaustufe Rev. 5):
  Migration `0004_kunden_vuid` (`vuid`-Feld an `kunde`). VUID wird
  normalisiert (Großbuchstaben) bei Anlage und Aenderung; Suche per
  `?vuid=`-Parameter. Kundenliste zeigt ein B2B-Badge wenn VUID gesetzt.
  Formularfeld "USt-IdNr. (B2B)" in der Kundenmaske. Gesamtsuite: 219 Tests.
- **ELSTER: Anschaffung / Aeusserbetriebnahme** (KASSENSYSTEM-PLAN Phase 4.3,
  Ausbaustufe Rev. 5): eigene Einstellungen `kasse_anschaffung_datum` und
  `kasse_ausserbetriebnahme_datum`; `holeElsterMeldedaten` liefert sie als
  eigene Felder (`anschaffungDatum`, `ausserbetriebnahmeDatum`) im Datblatt.
  Eingabefelder in "Kasse & TSE", Anzeige in der ELSTER-Karte.
  Gesamtsuite: 220 Tests.
- **Haertungstests** (KASSENSYSTEM-PLAN Phase 5.1): Lasttest mit zwei
  gleichzeitigen Benutzern (parallele Finalisierung => beide OK, eindeutige
  TSE-Transaktionsnummern, `BEGIN IMMEDIATE` serialisiert) +
  Serverumzug-Simulation (`test/serverumzug.test.ts`: WAL-Checkpoint +
  Datei-Kopie als Backup, Restore auf "neuen Server", Daten intact +
  Kasse funktioniert weiter). SW-Cache v81. Gesamtsuite: 221 Tests.

### Behoben
- **Service-Worker-Updates propagierten nicht zuverlässig**: der Cache-First-
  Fetch-Handler in `public/sw.js` fing auch den eigenen Update-Check ab und
  servierte `sw.js` aus dem Cache, wodurch neue SW-Versionen bei installierten
  Clients nie erkannt/installiert wurden. `sw.js` ist jetzt aus dem Handler
  ausgenommen (Update-Check kommt immer frisch vom Netz); Cache-Version auf v78
  angehoben.

## [0.19.0] - 2026-12-28

### Hinzugefügt
- **Gutschrift-Modul** (Plan Kap. 14; GoBD-Korrektur nach Finalisierung):
  `POST /api/rechnungen/:id/gutschrift` legt einen Gutschrift-Entwurf an —
  Art `VOLL` übernimmt alle Positionen (Rechnung wird STORNIERT), Art `TEIL`
  nimmt nur die korrigierten Positionen an (Rechnung wird KORRIGIERT, Rest
  bleibt offen). `GET /api/gutschriften`, `GET/PUT/DELETE /api/gutschriften/:id`
  (Entwurf editierbar, finalisiert schreibgeschützt — 409),
  `POST /api/gutschriften/:id/finalisieren` vergibt die Nummer mit Prefix
  `GS` (eigene Einstellung `praefix_gutschrift`, Standard "GS") und setzt
  den Rechnungsstatus. Neue Tabellen `gutschrift` + `gutschriftspost`
  (Migration `0004_rechnung_gutschrift`), Events `GutschriftFinalisiert`,
  Gutschrift-PDF über das Druck-Modul. Die offene-Summe-Logik zieht
  finalisierte Gutschriften überall ab (Buchhaltung, Mahnwesen, Dashboard,
  Kunden, Export — eine Quelle der Wahrheit). Frontend: "Gutschrift anlegen"
  im Rechnungs-Editor mit VOLL/TEIL-Auswahl, Begründung, Notiz und
  Positionen-Editor für TEIL; Gutschriften-Liste mit PDF-Link.
  Tests: `test/rechnung.test.ts` (Gutschrift-Flows), `test/gutschrift.test.ts`.
- **Erstattungs-Edge-Cases** (REVIEW §"Erstattung"): Negative Buchungen mit
  Rechnungsnummer erzeugen negative Auto-Zuordnungen; echte Erstattungen
  (Rückgabe nach Zahlung) werden als eigene Buchung mit Verweis auf die
  Ursprungsrechnung geführt — die Quelle der Wahrheit bleibt konsistent.
- **CAMT.052/053-Import** (EBA-Financial-Service-Interface): `src/modules/buchhaltung/bank/camt.ts`
  parst `parseCamt(xml)` zu `BankUmsatz[]`; Endpoint
  `POST /api/buchhaltung/camt-import` übernimmt Zahlungen in die
  `zahlung`-Tabelle (Doppel-Import-Schutz über Eindeutigkeit der
  Transaktions-Referenzen). Damit kommt das Bankkonto ohne FinTS-Direktbank
  first-class in die Buchhaltung.
- **E-Rechnungs-Empfang** (XRechnung/ZUGFeRD/Factur-X, Pflicht ab 2025):
  `src/modules/buchhaltung/eingangsrechnung.ts` erkennt den Belegtyp
  (`erkenneEingangBeleg`), extrahiert das eingebettete XML aus PDFs
  (zlib-Stream-Inflation — pdf-lib 1.17.1 kann Anhänge nur schreiben,
  nicht lesen) und parst EN16931-Standard-XML UND unser eigenes
  Export-Format (`parseZugferd`). Migration `0003_buchhaltung_eingangsrechnung`
  speichert das Original unverändert als Base64 (GoBD), geparste Felder sind
  Vorschläge (Status ERKANNT). Endpoints:
  `POST /api/buchhaltung/e-rechnung-import` (XML oder PDF),
  `GET /api/buchhaltung/eingangsrechnungen`. E-Mail-Modul routet eingehende
  Mails mit E-Rechnung-Anhängen automatisch über das Event
  `ERechnungEmpfangen` in die Buchhaltung (Quellen-Tracking EMAIL).
  Frontend: "E-Rechnungen"-Sektion in der Buchhaltung mit Import-Button
  und Liste. Tests: `test/erechnung.test.ts` (8).
- **Netzwerkdrucker-Ziel** (echtes Druckziel statt nur Datei):
  Neue Einstellung `drucker_url`; `src/modules/druck` POSTet fertige PDFs
  an `httpDruckerZiel(url)` (z. B. IPP-/Cups-Endpoint oder PDF-Server),
  sonst Datei-Ablage. Frontend: Feld "Netzwerkdrucker" unter
  "Drucker & NAS". Tests in `test/druck.test.ts`.
- **Schrift-Einbettung in allen PDFs** (PDF/A-3-Vorstufe): Arial- und
  Arial-Bold-TTF aus `public/fonts` werden über pdfkit-`registerFont`
  unter den Standard-Namen registriert — die Ausgabe enthält jetzt echte
  TrueType-Fonts (metrisch zu Helvetica, Layout unverändert, ~18 KB Subsets).
  Docker-Runtime kopiert `public/` mit, damit die Fonts im Container
  verfügbar sind.
- **KI-Audit-Log + menschliche Kontrolle**: `GET /api/ki/audit` liefert die
  KI-Audit-Einträge (`KI`-Benutzer bzw. `KI_ANFRAGE`/`KI_TOOL_*`-Aktionen);
  für `KI_TOOL_ZAHLUNGZUORDNEN` wird die menschliche Bestätigung
  (`bestaetigt`/`von`/`am`) angehängt. Bestätigung per
  `PUT /api/buchhaltung/zuordnungen/:id/bestaetigen` (setzt
  `bestaetigt_von` auf den aktuellen Benutzer). Frontend: ausklappbares
  KI-Audit-Log im Assistenten mit Bestätigen-Knopf für KI-Zahlungsvorschläge.
- **KI-Evaluation mit Subagent als Testpartner**: `scripts/ki-evaluation.ts`
  (Modes: `setup`, `tool`, `score`, Default-Provider-Modus) prüft den
  Agenten gegen eine Fixture-Datenbank (Kunde, offene Rechnung, Teilzahlung);
  vier Fälle (Dashboard-Frage, Rechnungsabfrage, Zahlungsvorschlag,
  Terminvorschlag) — `npm run ki:eval`. Der Subagent dieses Kontexts wurde
  als LLM-Partner eingeteilt (Provider "subagent-klon") und hat die echte
  Agent-Schleife gegen die Werkzeug-API gefahren: **4/4 Fälle bestanden**
  (`docs/ki-evaluation-results.md`).

### Geändert
- **Dev-Login ohne Passwort** (Nutzer-Entscheidung 28.12.2026: „Passwortsache
  bei der Entwicklung erstmal raus"): Ausserhalb Produktion/Test akzeptiert
  `POST /api/auth/login` leere Felder und loggt den ersten ADMIN ein
  (`loginOhnePasswort` im Auth-Dienst); zusaetzlich `GET /api/auth/dev-login`
  (nur Dev) fuer Browser-Smoke-Tests ohne Passworteingabe. Das Frontend-Login
  laesst auf localhost die Pflicht-Checks weg und zeigt einen Hinweis.
  **Vor dem Release wieder Pflicht machen** (Kommentare in `server.ts` und
  `App.tsx` markieren die Stelle).
- **Testbestand**: 26 Dateien, **176 Tests** (vorher 152). `npx tsc --noEmit`
  und `npx tsc -p frontend/tsconfig.json --noEmit` bleiben sauber.

## [0.18.0] - 2026-12-28

### Hinzugefügt
- **Jahreswechsel-Nummernkontrolle** (Plan Kap. 14, jährliche Wiederkehr):
  `GET /api/nummern/kontrolle` (`src/kernel/numbering/kontrolle.ts`) prüft
  das Jahres-Kontingent (neuer Zähler ab 01.01.), das Nummernformat, den
  Jahresbezug (Nummer vs. `jahr`-Feld vs. Dokumentdatum) und Doppel-Nummern
  quer durch Rechnung und Angebot. Ändert ein Dokument sein Datum in ein
  anderes Jahr, wird die Nummer im neuen Jahr neu ausgegeben — bei Rechnung
  und Angebot per PUT sowie als Sicherheitsnetz bei der Finalisierung
  (altgemalte Nummern alter Jahre werden dann neu numeriert). Tests:
  `test/jahreswechsel.test.ts` (Rollover der Kontingente, Re-Issue bei
  Datumsänderung, Finalisierungs-Sicherheitsnetz, Befunde-Sortierung).
- **Dashboard-Ergebnis-KPIs** (REVIEW-MEMO-0.16.0 §5 „Umsatz != Ergebnis"):
  `/api/dashboard` liefert jetzt Einnahmen/Ausgaben/Überschuss je Monat und
  Jahr nach Zu-/Ausfluss-Prinzip — dieselbe Quelle wie der EÜR-Export
  (Tabelle `zahlung`; positive Buchungen = Einnahmen, negative = Ausgaben) —
  sowie den Auftragsbestand (angenommene Angebote, noch nicht umgewandelt:
  Anzahl + Summe). Frontend: entsprechende KPI-Kacheln auf dem Dashboard.
  Bewusste Ehrlichkeit: ohne Bank-/Kassenbuch-Daten sind die Ergebnis-KPIs
  leer — sie spiegeln Ist-Zuflüsse, nicht Rechnungs-Umsätze.
- **Kassenbuch-Modul** (Plan Kap. 14): `GET/POST/DELETE /api/kassenbuch` —
  Barzahlungen als eigenes Buchungsmodul. Entwurflich KEINE neue Tabelle:
  Einträge schreiben in die gemeinsame `zahlung`-Tabelle
  (`quelle='KASSE'`), damit Dashboard-Ergebnis-KPIs, EÜR-Export und
  Zahlungs-Zuordnung („Wer hat bezahlt?") sie ohne Sonderfall sehen —
  eine Quelle der Wahrheit (REVIEW-MEMO §6.5 „keine neuen Module" ist damit
  im Geist erfüllt: keine eigene Tabelle, keine eigenen Events, nur eine
  dünne API auf bestehender Infrastruktur). Betrag akzeptiert Zahl oder
  deutschen String („178,50"); Minus = Ausgabe. Loeschen nur ohne
  bestaetigte Zuordnung (409), Audit-Spur über
  `KASSE_EINTRAG_ANGELEGT`/`KASSE_EINTRAG_GELOESCHT`. Frontend-Ansicht
  „Kassenbuch" unter Finanzen (Einnahmen/Ausgaben/Kassenstand, Anlegen für
  ADMIN). Tests: `test/kassenbuch.test.ts` (6).
- **Kassenbuch-Monatsende** (Steuerberater-Export): `GET /api/kassenbuch/pdf?monat=JJJJ-MM`
  erzeugt das Kassenbuch als PDF — chronologische Einträge, Perioden-Summen und
  Kassenstand per Monatsende — zum Download; `POST /api/kassenbuch/drucken?monat=`
  legt dieselbe PDF in den Ausgabeordner (Papier-Weg). Frontend: „Monatsende"-Knopf
  in der Kassenbuch-Ansicht mit Monatswahl; Versand per E-Mail an die neue
  `steuerberater_email`-Einstellung oder als Papier an den Drucker (derselbe
  Druckauswahl-Dialog wie bei Rechnung/Mahnung). Tests ergänzt in
  `test/kassenbuch.test.ts` (insgesamt 7).
- **Integrations-Ketten-Test** (REVIEW-MEMO §6.1 „Integration vor Funktionen"):
  `test/kette.test.ts` prüft die komplette Kette Kalender → Zeiterfassung →
  Rechnung → Zahlung → Mahnwesen → Kundenakte → Dashboard in einem Test —
  inkl. Ampel-Farben (ROT→GELB→GRUEN), Teilzahlung, CSV-Zahlung mit
  Auto-Zuordnung, Restzahlung, Mahnstufen inkl. Audit, Doppel-Import-Schutz,
  Kunden-Saldo-Konsistenz und Nummern-Kontrolle am Ende.
- **Rechnungsversand (Nutzer-Entscheidung 28.12.2026)**: Finalisieren legt
  das Rechnungs-PDF jetzt automatisch im Rechnungsordner ab (neue Einstellung
  `rechnung_ordner` unter "Drucker & NAS", Default "rechnungen"; helper
  `schreibeRechnungPdfInOrdner` im Druck-Modul). Danach fragt ein Dialog —
  im Detail-Drawer der Rechnungsliste sowie im Schreibeditor — ob die
  Rechnung per E-Mail (bestehende Sendungs-Infrastruktur mit PDF-Anhang)
  oder als Papier an den Drucker übergeben wird. Ein PDF-Fehler macht die
  Finalisierung nicht ruegaengig — die DB bleibt massgeblich (GoBD); jedes
  Ergebnis steht im Audit (`RECHNUNG_PDF_ERSTELLT`).

### Geändert
- **Kunden/Rechnungen: "Rechnung schreiben"-Knopf neben "Kunde updaten"
  (Nutzer-Wunsch 28.12.2026)**: Wählt im Kunden-Modul einen Treffer, erscheint
  rechts neben "Kunde updaten" ein "Rechnung schreiben"-Knopf. Er wechselt ins
  Rechnungen-Modul (`#rechnungen?kunde=<id>`) und wählt den Kunden voraus —
  Empfänger, Adressblock und Kundennummer sind sofort gefüllt; eine Rechnung
  ist damit ohne vorherigen Termin möglich. Das Rechnungen-Modul lädt den
  Vorausgewählten zusätzlich per `GET /api/kunden/:id`, damit er verfügbar ist,
  auch wenn er nicht zu den ersten 200 der sortierten Liste gehört (LIMIT).
- **Kunden: Treffer-Klick füllt die Maske, "Kunde updaten" speichert
  (Nutzer-Wunsch 28.12.2026)**: Der Bleistift-Knopf je Trefferzeile und der
  Bearbeitungs-Drawer entfallen. Ein Klick auf einen Kunden lädt dessen
  vollständige Daten (Kundennummer, Anrede, VIP, Name, Adresse, Telefon,
  E-Mail, Bemerkungen, Notizen) in die obere Such-/Neuanlage-Maske; die
  Vorgänge erscheinen weiterhin in den unteren Dritteln. Erscheint dann ein
  "Kunde updaten"-Knopf (neben "Felder zurücksetzen"), der die geänderten
  Feldwerte per `PUT /api/kunden/:id` speichert. Solange ein Kunde gewählt
  ist, pausiert die Suche — die Ergebnisliste bleibt beim Editieren stabil;
  "Felder zurücksetzen" beendet den Bearbeitungsmodus. Damit ist das Modul
  "Kunden" erstmals durchgängig ohne Popup bedienbar.
- **Kunden: Drei-Segmente auf volle Breite + Notizen füllt nach unten
  (Nutzer-Feedback 28.12.2026)**: Die drei Segmente teilen jetzt die volle
  Breite der Sektion — vorher schrumpfte das Grid als Flex-Item auf
  Inhaltsbreite und alle Segmente klebten links. Das Notizen-Feld füllt den
  verfügbaren vertikalen Platz unter den übrigen Feldern der Maske.
- **Kunden: unteres Drittel als Drei-Segmente (Nutzer-Wunsch 28.12.2026)**:
  Links die Trefferliste, Mitte die Vorgänge des gewählten Kunden, rechts
  das Detail des gewählten Vorgangs (Rechnung mit Positionen/Summen oder
  Mahnung). Ein Klick auf einen Kunden wählt ihn (Vorgänge erscheinen in
  der Mitte); der Bleistift-Knopf je Zeile öffnet weiterhin den
  Bearbeitungs-Drawer.
- **Kunden-Maske umgestellt (Nutzer-Wunsch 28.12.2026)**: "Neuer Kunde" und
  "Felder zurücksetzen" stehen ganz links ("Neuer Kunde" zuerst), der
  Hinweistext rechts. Die Eingabefelder beschränken sich auf die linke
  Hälfte; PLZ und Ort erhalten eine eigene Zeile (Straße/Nr. davor).
- **Kunden: Anrede als Auswahlliste (Nutzer-Wunsch 28.12.2026)**: Das Feld
  "Anrede" ist in der Such-/Neuanlage-Maske und im Bearbeitungs-Drawer ein
  Dropdown mit den Optionen Herr/Frau (Standard), Firma, Herr, Frau,
  Familie, Delfin und Pflanze. Der Standard groundet die Suche nicht —
  erst eine manuell gewaelte Anrede filtert mit. Abweichende Alt-Anreden
  bleiben im Drawer als zusaetzliche Option erhalten.
- **Kunden-Modul: eine Maske fuer Suche UND Neuanlage (Nutzer-Wunsch
  28.12.2026)**: Der eigene Bereich mit dem "Neuer Kunde"-Knopf entfaellt;
  der Knopf sitzt jetzt im Kopfbereich der Suchmaske ("Suche & Neuanlage").
  Die Suchfelder umfassen alle Kundenfelder (Anrede, Vorname, Nachname,
  Strasse, Hausnummer [NEU im Suchfeld], PLZ, Ort, Telefon, E-Mail,
  Bemerkung 1-3, Notizen, VIP) und dienen gleichzeitig als Eingabefelder:
  "Neuer Kunde" legt den Kunden direkt aus den aktuellen Feldwerten an —
  ohne Popup. Pflicht laut Nutzer: Nachname, Strasse, PLZ, Telefon (fehlende
  Felder werden gemeldet, nichts gespeichert). Das Backend filtert jetzt
  zusaetzlich per Anrede, Hausnummer, Bemerkungen und Notizen (LIKE) sowie
  VIP (?vip=0|1, Exaktmatch); POST/PUT unveraendert. Der Bearbeitungs-Drawer
  bleibt fuer vorhandene Kunden. Test `test/kunden.test.ts` um Mehrfeld-Suche
  (Hausnummer + VIP, UND) erweitert. SW-Cache v50.
- **E-Mail-Modul: Zahlungsmails werden nur noch sortiert (Nutzer-Entscheidung
  28.12.2026)**: Die automatische Buchung eingehender Zahlungsmails entfaellt
  — Kunden zahlen nicht per E-Mail, und die erzeugten Eintraege waren weder
  einem Kunden noch einer Rechnung zuzuordnen. Die Klassifikation bleibt
  (Routing-Marke `ZAHLUNG_ERKENNT` fuer den manuellen Abgleich); Gutschriften
  kommen als PDF und sind ein seltener Sonderfall (~1x jaehrlich). Test
  `test/email.test.ts` entsprechend angepasst.
- **Ampelsystem (Nutzer-Entscheidung 28.12.2026)**: GRUEN gibt es jetzt erst
  bei vollstaendiger Bezahlung (BEZAHLT) — eine Teilzahlung (TEILBEZAHLT)
  laesst den Termin auf GELB, weil der Vorgang erst mit voller Zahlung
  fertig ist. Das Zahlungs-Event `ZahlungZugeordnet` traegt zusaetzlich
  `zahlungsstatus`; der Kalender-Handler faerbt nur bei BEZAHLT GRUEN. Das
  Mahnwesen hatte diese Logik bereits (es liest den Status und beendet die
  Mahnung erst bei BEZAHLT) — damit sind beide Event-Konsumenten konsistent.
  Tests: `kalender.test.ts` (Teilzahlung laesst GELB stehen),
  `buchhaltung.test.ts` (manuelle Teilzahlung => GELB), `kette.test.ts`
  (Ampel-Check mitten in der Kette).
- **Mahnwesen**: Der Audit-Eintrag eines Mahnvorschlags passiert jetzt in
  `createVorschlagFuerRechnung` (nicht mehr nur im HTTP-Route) — auch der
  automatische Scan hinterlässt damit eine Audit-Spur
  (`MAHNUNG_VORGESCHLAGEN`).
- **Dashboard-Tests** verwenden jetzt Datums relativ zum heutigen Tag
  (überleben den Jahreswechsel); der Bank-Test („unerreichbare Bank => 502")
  bekommt ein explizites 20s-Timeout — DNS-Auflösung von `fints.invalid`
  kann unter Parallel-Last die 5s-Defaultmarke sprengen (Flake-Härtung).
- **Terminkalender (Nutzer-Wünsche 28.12.2026)**: Die Wochen-/Tagesansicht
  bekommt ein höheres, ruhigeres und **zoombares** Zeitachsenraster —
  standardmäßig 120 px pro Stunde (zuvor 56 px), anpassbar per „+/−"-Buttons
  in der Toolbar oder Strg+Mausrad (80–240 px, der Wert wird im Browser
  gemerkt). Stundenlinien bleiben immer sichtbar; die 15-Minuten-Linien
  kommen erst beim Reinzoomen (ab 128 px/Stunde) — bei normaler Zoomstufe
  ein ruhiges Bild ohne die vielen hellen Linien. Klicks und Drag-&-Drop
  snapen auf 15 Minuten (zuvor 30 Minuten), unabhängig vom Zoom. Ein Klick
  auf einen freien Slot öffnet den Neuen-Termin-Dialog mit Tag und Uhrzeit
  vorbelegt; in der Monats- und der mobilen Agenda-Ansicht öffnet ein Klick
  auf einen freien Tag direkt denselben Dialog (zuvor: eine leere Tagesliste).
- **Terminkalender-Zeitraum (Nutzer-Wunsch 28.12.2026)**: Die Wochen-/Tages-
  ansicht läuft jetzt von 8 bis 20 Uhr (zuvor 6–22) — die ruhigen Früh- und
  spaeten Stunden sind oben und unten weggeschnitten, das Raster wird kuerzer
  und fokussierter. Termine ausserhalb dieses Fensters werden in der
  Zeitansicht abgeschnitten, bleiben in Monats- und Agenda-Ansicht aber
  weiter sichtbar.
- **Kalender-Toolbar umgebaut (Nutzer-Wunsch 28.12.2026)**: ICS, NAS-Sync
  und Neuer Termin stehen jetzt in der ersten Zeile direkt neben den Zoom-
  Buttons (größer/kleiner) — keine zweite UntermZeile mehr. Die Suche zieht
  in eine eigene Zeile voller Breite (ihre `w-full`-Breite erzwang zuvor ein
  dreizeiliges Umbrechen). Der Wochen-Titel lässt das Jahr weg
  („28.12. – 03.01."), damit alle Bedienelemente in eine Zeile passen.
- **Heute-Markierung im Kalender — Blau/Grün-Edelstein (Nutzer-Wunsch
  28.12.2026)**: die braune Accent-Fläche („Durchfall nach indischem Curry")
  ist fort. Heute ist ein Blau/Grün-Glas-Look (`heute-glas` in styles.css):
  heller Spekular-Glanz oben, Blau→Türkis→Grün-Verlauf, Glow und Glas-Blur —
  wie ein Edelstein. Die Datumszahl (Monat) wird zum Neon→Grün-Verlauf, der
  Tageskopf (Woche) und die Agenda in Neon-Blau gefärbt. Der
  Service-Worker-Cache wurde auf v44 angehoben.
- **Server-Fehler-Handler**: ehrliche Statuscodes — Fastify-Werfer (z. B.
  kaputtes JSON => 400) behalten ihren Statuscode; nur echte interne Fehler
  bleiben 500 (zuvor verdeckte der Handler alle Fehler mit 500).
- **Globales Farbschema auf Blaugrau umgestellt (Nutzer-Vorgabe
  28.12.2026)**: Das schwarze/grau Theme (`#000000`, `#1c1c1e`, `#2c2c2e`)
  weicht einem ruhigen Blaugrau-Schema — Hintergrund `#172333`, Zellen
  `#202d3d`, Kopfzeile `#253347`, Rahmen `#344255`, Hover `#304158`, Text
  `#e5eaf0`, Sekundaer-text `#9aa9ba`. Ampel- und Orange-Akzentfarben
  bleiben unveraendert. Heute-Markierung dezent in neuen Farben (der
  Blau/Gruen-Edelstein entfaellt). Kalender-Kopfzeile `#253347`,
  Heute-Akzente orange. Login-Gradient und Sekundaer-Button-Hover an die
  neue Palette angepasst.
- **Service-Worker- und Cache-Fixes**: Ein Syntaxfehler am Dateianfang von
  `sw.js` verhinderte saemtliche SW-Updates — behoben; Cache auf v46
  angehoben; Auto-Reload bei `controllerchange` eingebaut (`main.tsx`),
  damit SW-Updates sofort greifen. Server-Cache-Header: CSS jetzt
  `no-cache` (zuvor `max-age=300`, hielt die alte graue Shell bis 5 Minuten
  fest). Zusaetzlich `<meta name="color-scheme" content="dark">` in der
  `index.html`, damit Dark-Reader die dunkle Seite respektieren.
- **Sidebar kompakter: Branding + Modulliste um ~27 % verdichtet
  (Nutzer-Wunsch 28.12.2026)**: Desktop-Sidebar und mobiler Drawer sind
  deutlich straffer: Nav-Items von 36 auf 28 px Höhe (`py-2` auf `py-1`,
  Textgröße 13,5 px auf 13 px, Zwischen-Abstand entfällt), Gruppen-Abstand
  `mb-4` auf `mb-2`, Gruppen-Überschriften `pb-1` auf `pb-0.5`, Branding-Icon
  `h-8` auf `h-7`, Details-Knopf kompakter. Die Modulliste schrumpft von ~445
  auf ~327 px (~27 %), das Branding-Panel von ~68 auf ~50 px. Items bleiben
  bei 28 px Höhe (touch-tauglich); die anvisigten ~30 % wären nur durch
  weitere Verkrüpfung der Items erreichbar. Verifiziert im Browser
  (1280x800), Desktop und Mobil identisch.

### Behoben
- **Backup-Skript (`scripts/backup.ps1`)**: Vor der SQLite-Kopie laeuft jetzt
  `PRAGMA wal_checkpoint(TRUNCATE)` — im WAL-Modus koennen nicht
  checkpointete Transaktionen sonst in der `.sqlite-wal-Datei` liegen und
  fehlten im Backup (im Test war die -wal-Datei groesser als die
  Hauptdatei). Zudem brach die Docker-Pruefung auf Maschinen ohne laufenden
  Docker-Daemon mit NativeCommandError ab — sie faengt das jetzt ab und waehlt
  den SQLite-Pfad. Verifiziert: Backup 28.12.2026, Kopie vollstaendig.
- **Kalender-Layout (Nutzer-Meldung 28.12.2026)**: Monatsansicht nahm nur die
  halbe Seite ein, Woche/Tag waren groesser als der Monitor — behoben. Die
  App-Shell ist auf Desktop fixiert (`md:h-screen` + `md:overflow-hidden`,
  `main` scrollt intern), die Kalender-Wurzel fuellt per Flex-Kette exakt
  die uebrige Hoehe — keine Pixel-Konstanten. Monat: das Raster dehnt sich
  auf die Resthoehe (`grid-rows-[repeat(6,minmax(92px,1fr))]`, Mindestzelle
  92px, interner Scroll bei knapper Hoehe). Woche/Tag: das Zeit-Raster
  scrollt intern in der Kartenhoehe, die Tageskoepfe bleiben fix. Mobil
  unveraendert (Seitenscroll). Verifiziert im Browser (1280x800): Monat
  vollstaendig ohne Ueberlauf, Woche passt (Seitenscroll 0/800), internes
  Scrollen funktioniert, Dashboard bleibt intakt.
- **Empfängersuche und globale Suche finden jeden Kunden
  (Nutzer-Meldung 28.12.2026)**: `GET /api/kunden` war auf `LIMIT 200`
  begrenzt (Sortierung `vip DESC, nachname, vorname`). Die Empfänger-Suche
  im Rechnungen-Modul und die globale Suche (Strg+K) filtern clientseitig
  gegen diese Liste — Kunden außerhalb der ersten 200 waren für die Suche
  unsichtbar: ein korrekter Suchbegriff blieb leer, obwohl der Kunde
  existierte (Beispiel: „Anton Müller", K-0002, kein VIP). Der `LIMIT`
  entfällt; die API liefert jetzt alle Kunden, jede Suche trifft jeden
  Eintrag. Suchfelder, `vip`-Filter und Sortierung des Endpunkts bleiben
  unverändert. Verifiziert: 1766 Kunden werden ausgeliefert, „K-0002" findet
  Anton Müller in der Empfänger-Suche.

## [0.17.0] - 2026-12-25

### Hinzugefügt
- **REVIEW-MEMO-0.16.0 Phase 4 — Kalender & Sync**: bidirektionaler
  CalDAV-Sync (Push lokaler Änderungen aufs NAS, Pull vom NAS mit
  „Remote gewinnt"-Konfliktregel, Soft-Storno bei Remote-Löschung, neues
  `DELETE /api/termine/:id` inkl. Mitlöschen von Zeiten/Notizen/
  Rechnungs-Verknüpfungen + best-effort NAS-Löschung); Zeiterfassung an
  Mitarbeiter gekoppelt (`zeit_eintrag.mitarbeiter`, Migration 0006 mit
  Backfill aus `erstellt_von`; Start/manueller Eintrag schreiben den
  Mitarbeiter, die Feld-Anzeige zeigt „von {mitarbeiter}").
- **REVIEW-MEMO-0.16.0 Phase 5 — E-Mail & KI-Politur**: E-Mail-Entwürfe sind
  editierbar (`PUT /api/email/sendungen/:id`, nur vor Versand) und aus der
  UI versendbar; das KI-Tool `terminAnlegen` legt nicht mehr direkt an,
  sondern liefert einen Vorschlag, der im UI per Bestätigungskarte angelegt
  oder verworfen wird (dann echter `/api/termine`-Endpoint mit normaler
  Validierung + Audit durch den Menschen).
- **REVIEW-MEMO-0.16.0 Phase 3 — Steuer- & Export-ausbau** (Steuerberater als
  Qualitätsgate):
  - `GET /api/export/datev` — DATEV-fähiger Export: Buchungssätze je
    Rechnung (Erlös-Zeile auf `datev_erloeskonto`, Default 8400; je USt-Satz
    eine Steuerkey-Zeile, Defaults 3421/3422/3423 — als Einstellungen
    `datev_erloeskonto`, `datev_ust_key_19/7/5` pflegbar), deutsche Formate,
    als DATEV-Importvorlage zuordenbar.
  - `GET /api/export/euer?jahr=` — EÜR-fähige Daten: Einnahmen/Ausgaben je
    Monat nach Zu-/Ausfluss-Prinzip aus den importierten Bankumsätzen
    (`zahlung`); positive Buchungen = Einnahmen, negative = Ausgaben.
    Ehrliches Limit: ohne Bank-Import leer — das Kassenbuch-Modul ist geplant.
  - `GET /api/export/rechnungen/:id/e-rechnung` — E-Rechnung als PDF mit
    eingebettetem ZUGFeRD/Factur-X-XML (pdf-lib; PDF/A-3-Struktur mit
    XMP-Metadaten). Ehrliches Limit: strenge veraPDF-Validierung verlangt
    eingebettete TrueType-Schriften — die pdfkit-Ausgabe nutzt
    Standard-Schriften; TTF-Umstellung des Druck-Moduls folgt.
  - Kleinunternehmer (§ 19 UStG): Flag auf den Firmendaten wird jetzt
    persistiert (Migration 0002 Kernel — Typ und PUT-Schema existierten
    bereits, nur die DB-Spalte fehlte). ZUGFeRD weist bei Kleinunternehmern
    CategoryCode "Z", Percent 0.00 und ExemptionReason aus; die § 14-Prüfung
    meldet eine USt-Ausweisung bei Kleinunternehmern als Verstoß.
  - UI: "E-Rechnung"-Link in der Rechnungsliste; Abschnitt "Export für den
    Steuerberater" in den Einstellungen (Steuer-/DATEV-/EÜR-CSV +
    Konten-/Key-Pflege).
- **Demo-Seed** (`npm run seed:demo` → `scripts/seed-beispiel.ts`): füllt die App
  idempotent mit Beispielkunden samt Rechnungen in allen Zuständen (überfällig,
  offen, bezahlt, Entwurf), Mahnstufen 1–2 (rote „Letzte Mahnung"-Zeilen ab der
  Mahnfrist + „Fall für Anwalt"-Reife) und Terminen, damit jedesUX Inhalt hat.
  Vorhandene Beispielkunden (E-Mail `@beispiel.de`) werden ersetzt; die
  Rechnungsnummern laufen über das echte Nummern-Kontingent.
- **Procurator → HandwerksPro-Migration + Dubletten-Bereinigung**: einmaliger Import
  (5793 Kunden, 2572 Rechnungen, 3366 Belege) dokumentiert in `migration/ANLEITUNG.md`;
  danach Dubletten zusammengeführt (5804 → 1764 Kunden) via `migration/dedup.mjs`.

### Geändert
- **CalDAV-Sync bidirektional** (Phase 4): `PUT /api/termine/:id` markiert
  synchrone Termine als „dirty" (`caldav_synced_am = NULL`, Migration 0005);
  der Sync-Endpoint liefert jetzt `{importiert, exportiert, aktualisiert,
  uebertragen, storniert, ohneKundeZurueckgewiesen, client}`.
- **KI `terminAnlegen` validiert wie der Kalender-Endpoint** (Phase 5):
  ISO-Datumsprüfung, `ende > beginn`, existierender Kunde — bei Verletzung
  deutsche Fehlermeldung statt Blind-Insert; der System-Prompt weist den
  Assistenten an, den Vorschlag zur Bestätigung anzubieten.
- **ZUGFeRD/Factur-X (REVIEW-MEMO-0.16.0 Phase 3)**: USt-IdNr (`schemeID="VA"`)
  und Steuernummer (`schemeID="0202"`) werden getrennt ausgewiesen statt
  vereinheitlicht; CategoryCode je Satz ("Z" bei 0 %, "S" bei Regelsätzen —
  EN16931 differenziert die Höhe per Percent, nicht per Code).
- **REVIEW-MEMO-0.16.0 Phase 2 — Zeitschutz**: gebuchte Zeiten werden bei der
  Rechnungsanlage reserviert (`zeit_eintrag.abgerechnet_rechnung_id`, Migration
  0004 Kalender) und beim Löschen eines Entwurfs wieder freigegeben;
  `holeZeitPositionen` ignoriert reservierte Zeiten; Angebote markieren nicht.
  Neuer Endpoint `DELETE /api/rechnungen/:id` (nur ENTWURF, Audit
  RECHNUNG_GELOESCHT). Der USt-Satz im Feld-Blatt kommt aus den Einstellungen
  statt fest 19 %.
- **REVIEW-MEMO-0.16.0 Phase 1 — Geld-Richtigkeit**: CSV-Import erkennt
  Duplikate vor dem Insert (je Zeile) und meldet sie; automatische und manuelle
  Zuordnungen werden auf den verfügbaren Rest einer Rechnung begrenzt
  (409 mit Restangabe statt Überzahlung); `importiereUmsaetze` liefert
  `{importierte, duplikate, zuordnungen}`.
- **Kundensalden vereinheitlicht** (Phase 1): `gesamt_bezahlt` und
  `offener_betrag` der Kunden aggregieren jetzt nur bestätigte Zuordnungen —
  identisch mit Dashboard und „Wer hat bezahlt" (eine Quelle der Wahrheit).
- **CLI-Migrationen** (`npm run migrate` / `npm run seed`) registrieren jetzt die
  vollständige Modul-Liste wie der App-Einstiegspunkt (früher fehlten
  Mahnwesen/Export/Druck/KI/E-Mail/Dashboard — auf frischer Anlage hätten
  deren Tabellen gefehlt).
- **Kundensuche als Mehrfeld-Maske**: acht Suchfelder (Kundennummer, Nachname, Vorname,
  Straße, PLZ, Ort, Telefon, E-Mail) mit UND-Verknüpfung; jedes ausgefüllte Feld wird
  zusammen gesucht. Sortierung nach Name/Straße/Ort. Ersetzt die Ein-Feld-Suche.

### Behoben
- **Kalender-Sync-Button im Frontend** (Phase 4): rief bisher
  `/api/termine/sync` (existierte nicht → 404); jetzt `/api/kalender/sync`
  mit Anzeige aller Sync-Zähler.
- **„Re: Re:"-Präfix in der E-Mail-Listenansicht** (Phase 5): Antwort-Entwürfe
  wurden doppelt präfixiert; das hartcodierte Präfix ist entfernt.
- **Kundensuche durchsucht die gesamte Datenbank**: Das Backend durchsucht jetzt alle
  Kunden statt nur der ersten 200 Einträge (Fix: „Lauder"/„Niemann" fanden sonst keine
  Treffer außerhalb der Top-200).
- **Teil-/Überzahlungen bei der Zahlungszuordnung** (Phase 1): eine Zahlung kann
  nicht mehr mehr zuordnen als offen ist (cap auf `rechnung.offen`); der
  Betragsabgleich toleriert den Rest einer Teilzahlung.

### Geplant
- CAMT.052/053-Import als steckbare Zahlungsquelle (FinTS/HBCI steht seit 0.16.0)
- Erstattungen/Rückerstattungen bei der Zuordnung berücksichtigen
- E-Rechnungs-Empfang: eingehendes ZUGFeRD parsen (Plan Kap. 12.6)
- Echter Netzwerkdrucker als Druckziel + ZUGFeRD-Einbettung in PDF/A-3
- Eingebettete TrueType-Schriften für strikte PDF/A-3-Validierung (veraPDF)
- Befreiungskennzeichen je Position für CategoryCode "E" (§ 4 UStG)
- KI-Klassifikation der E-Mails (regelbasierte Klassifikation steht)
- Kassenbuch als separates Buchungsmodul, Verfahrensdokumentation/IKS (GoBD)
- Docker-Image auf dem NAS bauen und testen (lokal verifiziert; NAS steht aus)

## [0.16.0] - 2026-12-23

### Hinzugefügt
- **Angebote im Rechnungs-Modul** (Entscheidung: „das passt arbeitstechnisch
  zusammen und ist fast identisch"): gleiches Schreibblatt mit Umschalter
  Rechnung/Angebot, eigene Tabellen (`angebot`, `angebotspost`,
  `angebot_termin`) und eigene Nummerierung (Präfix aus den Einstellungen,
  Standard „AN"), Entschluss Angenommen/Abgelehnt nach dem Finalisieren und
  Umwandlung in einen neuen Rechnungsentwurf — Kunde, Termine, Positionen und
  Brief wandern mit; das Angebot wird als „In Rechnung gewandelt" gekennzeichnet.
  Neue Endpunkte: `POST/GET/PUT /api/angebote`, `POST /api/angebote/:id/finalisieren`,
  `POST /api/angebote/:id/entscheid`, `POST /api/angebote/:id/umwandeln`,
  `GET /api/termine/:id/zeit-positionen`.
- **Zeiterfassung → Rechnung/Angebot**: `zeitUEbernahme: true` übernimmt die
  gebuchten Arbeitszeiten der Termine als Positionen (Stundensatz und USt-Satz
  aus den Einstellungen, nur beendete Zeiten). Im Außendienst-Blatt („Feld")
  heißt der Button jetzt „Rechnung aus Notizen & Zeiten" und funktioniert auch
  ohne Notizen; im Rechnungs-/Angebots-Editor steht „Zeiten übernehmen" bereit.
- **Bank-Direktanbindung (FinTS/HBCI)**: PinTanClient-Anbindung über die
  Einstellungen (`bank_url`, `bank_blz`, `bank_user`, `bank_pin`; PIN auch als
  `BANK_PIN` in .env). Neue Endpunkte `GET /api/buchhaltung/bank/status` und
  `POST /api/buchhaltung/bank-import` (Default: letzte 30 Tage). Der Abruf
  läuft durch die bestehende Abgleich-Engine (Vorschläge/Auto-Zuordnungen);
  der CSV-Import bleibt unverändert. Ehrliches Limit: PIN/TAN-Verfahren;
  Banken mit TAN-Medium können einen TanRequiredError werfen — der Import
  meldet das klar statt zu erfinden.
- Einstellungen: neue Abschnitte „Bank (Direktanbindung)" und
  „Rechnung & Angebote" (Präfixe, Stundensatz, USt-Satz, Zahlungsziel).
- UI: Angebots-Liste im Angebots-Modus, Status-Pillen für Angenommen/
  Abgelehnt/In Rechnung gewandelt, Bank-Sektion in der Buchhaltung.
- Mahnwesen: hinter jeder überfälligen Rechnung ein „Mahnung"-Knopf — eine
  Bestätigung genügt: Mahnvorschlag wird angelegt (oder der offene verwendet),
  bestätigt, in die Druckwarteschlange gelegt und abgearbeitet; hat der Kunde
  eine E-Mail-Adresse, wird die Mahnung zusätzlich per E-Mail verschickt
  (ohne Adresse oder ohne SMTP ehrliche Meldung, dass nur gedruckt wurde).

### Geändert
- `POST /api/rechnungen` akzeptiert `zeitUEbernahme` (gebuchte Zeiten werden
  serverseitig als Positionen angehängt).
- Die Rechnungstabelle bekommt die Spalte `angebot_id` (Referenz auf das
  Ursprungs-Angebot); Migration 0003 (Rechnung) bzw. 0002 (Buchhaltung:
  `zahlung.quelle` für CSV/FINTS-Herkunft).
- Mahnwesen-Rechnungsliste: nur noch **Überfällig** und **Offen**, umgeschaltet
  per Multi-Button — Entwürfe und bezahlte Rechnungen sind ausgeblendet, und
  der „Rechnung schreiben"-Button oben ist weg (Schreiben lebt im Rechnungs-Modul).
- Mahnwesen umgebaut: „Mahnkandidaten — Liste der Schande" zeigt alle
  Rechnungen/Kunden, die eine Mahnung bekommen haben, in zwei Teilen:
  „Mahnungen erhalten" (Übersicht) und „Letzte Mahnung" (Rot ab 30 Tagen,
  Knopf „Letzte Mahnung" druckt und verschickt sie erneut). Neuer Abschnitt
  „Fall für Anwalt": nach 30 Tagen ohne Zahlung geht die Akte per Knopf
  an die Mahanwalt-E-Mail. Neue Einstellung `mahnanwalt_email`;
  `GET /api/mahnwesen` liefert `mahnfrist_tage` mit. Die
  Druckerwarteschlange-Sektion entfällt — der „Druckauftrag"-Knopf in den
  Mahnungen arbeitet die Warteschlange sofort ab.

## [0.15.0] - 2026-12-22

### Hinzugefügt
- Kalender zum Herzstück ausgebaut: Zeit-Raster-Gitter in Wochen- und
  Tagesansicht (Termine als Blöcke, Überlappungen nebeneinander gestapelt),
  Drag & Drop mit 30-Minuten-Snap im Zeitgitter, Klick auf freie Zeit öffnet
  das Anlegen-Formular mit vorbelegtem Zeitfenster, Suche nach Kunde/Titel
  filtert alle Ansichten, ICS-Export der sichtbaren Auswahl.
- Rechnungs-Verknüpfung je Termin: vorhandene Rechnung öffnet die
  Rechnungsliste, ohne Rechnung legt „Rechnung entwerfen" einen Entwurf mit
  Kunden- und Terminbezug an (neuer Endpoint `GET /api/termine/:id/rechnungen`).
- Roadmap-Doku `docs/KALENDER-PLAN.md`.

## [0.14.0] - 2026-12-22

### Hinzugefügt
- UI-Redesign: linke Sidebar mit gruppielter Navigation (Übersicht/Planung/
  Stammdaten/Finanzen/Werkzeug), auf Mobil Geräten als Drawer; Dark-Mode mit
  System-Präferenz und Schalter (lokal gespeichert); Skeleton-Loading und
  sanfte View-Übergänge; Fokus-Ringe.
- Dashboard-Block „Heute": Termine des Tages mit Ampel und Kunde.
- KI-Assistent als Chat-Verlauf: eigene/Assistent-Blasen, Lade-Indikator,
  Tool-Aufrufe als aufklappbarer Nachweis (Vorschlag vs. Ausführung klar).
- Kalender: Drag & Drop verschiebt Termine auf andere Tage (Zeit bleibt
  gleich, PUT auf bestehendem Endpoint).

## [0.13.1] - 2026-12-22

### Geändert
- Kunden-Tab umgebaut: linke Spalte „Kunde anlegen & suchen" (Formular in
  Blau-Verlauf, Livesuche über Nachname/Vorname/Ort/Straße filtert die
  Liste rechts sofort), rechte Seite als Zeilen Liste (Nachname/Vorname/
  Straße); Klick klappt die Vollansicht auf (Adressfelder, Buchhalter-Infos,
  drei schmale Bemerkungsfelder, VIP-Herz) mit Button „Rechnungen angucken",
  der alle Rechnungen und Mahnungen des Kunden listet
  (neuer Endpoint `GET /api/kunden/:id/vorgaenge`).
- Weniger Weiß: getönter Bereichs-Hintergrund, farbige Zeilen-Akzente,
  VIP-Kanten rot.

## [0.12.0] - 2026-12-22

### Hinzugefügt
- **E-Mail-Board in drei Kategorien**: Werbung / Kunden / Buchhaltung statt
  endloser Liste; Klick auf eine Karte öffnet die Mail-Vollansicht mit
  Antwort-Entwurf-Button. Klassifikation erkennt Kunden zuerst (E-Mail-Adresse
  oder Name im Text), dann Werbemuster, dann Geschäfts-/Buchhaltungsmuster.
  Migration 0002 (Email) überführt alte Kategorien nach Buchhaltung/Kunde.
  Neue Route `POST /api/email/:id/antwort-entwurf`.
- **Kalender-App + NAS-Sync**: Monatsraster im Apple-Stil mit Ampel-Chips,
  Tagesdetails, Termin-Anlage und CalDAV-Sync (PROPFIND/REPORT/PUT/GET) gegen
  Synology Calendar; Konfiguration über CALDAV_URL/CALDAV_USER/CALDAV_PASS/
  CALDAV_KALENDER. Migration 0002 (Kalender) mit `caldav_uid`-Spalte.
- **Apple-Style-Redesign aller Tabs**: Glasige Kopfleiste, Pill-Navigation,
  runde Karten, Blau/Orange als Primärfarben; PWA-Shell v4.
- **Konfigurationszentrale in den Einstellungen**: Firmendaten, Drucker & NAS,
  E-Mail (Hosts; Passwörter bleiben in .env), KI (Provider/Base-URL/Modell;
  Key in .env) und Erinnerungs-Loop. Neue Route
  `PUT /api/einstellungen/bulk`; Provider-/Mail-/Druck-Konfiguration liest
  zuerst die DB-Einstellungen, dann .env.
- **Erinnerungs-Loop mit Hinweisen**: `GET /api/hinweise` und
  `POST /api/hinweise/pruefen` liefern live Warnungen (Rechnungslücke
  "seit X Tagen keine Rechnung", überfällige Rechnungen inkl. Auto-Mahn-Status,
  nicht zugeordnete Zahlungen, Backup-Alter). Mahn-Scan respektiert
  `erinnerung_mahn_auto`.
- **Kunden-Karten**: Avatar, VIP-Herz-Schalter, drei interne Bemerkungsfelder
  und Buchhalter-Infos (Umsatz gesamt, bezahlt, offen, Rechnungsanzahl) als
  Aggregat-Subqueries. Migration 0002 (Kunden). Karten-Layouts auch für
  Rechnungen, Buchhaltung und Mahnwesen.

### Geändert
- Testsuite auf 92 Tests erweitert (E-Mail-Board, CalDAV, Kunden-Erweiterung,
  Hinweise/Bulk-Einstellungen).

## [0.11.1] - 2026-12-22

### Behoben
- PWA-Update-Mechanik: `sw.js` und `app.js` werden jetzt mit
  `cache-control: no-cache` ausgeliefert (zuvor max-age=300, wodurch der
  Service-Worker-Update fuer bis zu 5 Minuten unentdeckt blieb); Service-
  Worker-Cache auf v2 gehoben; `index.html` referenziert `app.js` mit
  Versions-Query (Cache-Bust bei jedem Release).
- E-Mail-Ansicht im PWA-Frontend: Das Synchronisieren-Ergebnis wurde durch
  ein direktes `render()` sofort wieder ueberschrieben; stattdessen werden
  nur die Listen (#mail-liste/#sendungen-liste) aktualisiert, die Meldung
  bleibt stehen.

### Verifiziert
- Kompletter Endpunkt-Smoke auf dem Docker-Compose-Stack gegen echtes
  PostgreSQL: Health, Login, Kunden, Termine, Rechnung-Draft+Finalisierung
  (HN-2026-00003/00004), CSV-Import mit AUTO-Zuordnung, Zuordnungsliste,
  Mahn-Vorschlag/Bestaetigung/Druckauftrag, Druck-Consumer (verarbeitet:1),
  Mahnungs-PDF, Steuer-CSV, ZUGFeRD-XML, § 14 UStG-Pruefung, KI-Tools/Anfrage
  (Stub), E-Mail-Synchronisieren (Stub), Dashboard.
- Backup (45 KB Dump) und Restore in eine Testdatenbank erneut verifiziert.
- Frontend visuell geprueft: KI- und E-Mail-Tab rendern live, Sync-Meldung
  bleibt stehen.

## [0.11.0] - 2026-12-22

### Hinzugefügt
- Modul „E-Mail" (Phase 9, Plan Kap. 4.10):
  - Kernel-Dienst `src/kernel/mail/service.ts`: austauschbare `MailQuelle`
    (imapflow + mailparser) und `MailAbsender` (nodemailer); Stub-
    Implementationen ohne Konfiguration; regelbasierte, deterministische
    Klassifikation (RECHNUNG/ZAHLUNG/MAHNUNG/STEUERBERATER/SONSTIGES).
  - `POST /api/email/synchronisieren`: eingehende Mails abholen,
    klassifizieren, routen — Zahlungsmails werden als Buchung übernommen,
    Steuerberater-Anfragen erhalten einen vorbereiteten Antwort-Entwurf
    (mit Uebersicht offener Rechnungen), den der Mensch sendet.
  - `GET /api/email[/:id]`, `GET/POST /api/email/sendungen`,
    `POST /api/email/sendungen/:id/senden` (Statusprotokoll mit Retry-Zaehler).
  - E-Mail-Tab im PWA-Frontend; `.env.example` um MAIL_*-Schluessel ergaenzt.
- Tests: 5 weitere — Suite jetzt 82 Tests.

### Verifiziert
- E-Mail-Endpunkte auf dem Docker-Compose-Stack gegen echtes PostgreSQL:
  Synchronisieren mit Stub-Quelle liefert ehrliche Nullwerte, Listen leer.

## [0.10.0] - 2026-12-22

### Hinzugefügt
- Modul „KI" (Phase 8, Plan Kap. 4.9/12.6):
  - Kernel-Dienst `src/kernel/ki/provider.ts`: austauschbares `LLMProvider`
    (OpenAI-kompatible Cloud-API oder lokales Ollama via
    `KI_PROVIDER`/`KI_BASE_URL`/`KI_API_KEY`/`KI_MODEL`; deterministischer
    Stub ohne Konfiguration).
  - Kernel-Tools `src/kernel/ki/tools.ts`: `terminAnlegen`,
    `rechnungAbfragen`, `zahlungZuordnen` (Vorschlag, Mensch bestätigt),
    `dashboardFragen` — das LLM arbeitet nur darüber (kein direkter
    DB-Zugriff); jedes Tool-Protokoll im Audit-Log mit Akteur „KI".
  - `POST /api/ki/anfrage` (Agent-Schleife, max. 5 Tool-Runden) und
    `GET /api/ki/tools`; KI-Tab im PWA-Frontend.
  - Dashboard-Aggregat als exportierte Funktion (geteilt von Route und Tool).
- Tests: 7 weitere — Suite jetzt 77 Tests.

### Verifiziert
- KI-Endpunkte auf dem Docker-Compose-Stack gegen echtes PostgreSQL:
  Tool-Liste und Agent-Schleife mit Stub-Provider liefern die ehrliche
  Konfigurations-Hinweis-Antwort.

## [0.9.0] - 2026-12-22

### Hinzugefügt
- PWA-Frontend (Public-Ordner `public/`, statische Auslieferung im Kernel):
  Login, Dashboard, Kunden, Termine (mit Ampel), Rechnungen (Entwurf,
  Finalisieren, PDF-, ZUGFeRD-Verweise), Buchhaltung (CSV-Import,
  Zuordnungen bestätigen, Zahlungen), Mahnwesen (Kandidaten, Bestätigen,
  Druckauftrag, Warteschlange abarbeiten), Firmendaten. Vanilla-JS mit
  Hash-Routing, Service Worker (Shell offline) und Web-Manifest.
- `GET /api/buchhaltung/zuordnungen` — Listen-Endpoint für das Frontend
  (Vorschläge zuerst, mit Rechnungs- und Zahlungsbezug).
- Dockerfile: `public/` wird ins Runtime-Image übernommen.
- Tests: 6 weitere (Frontend-Auslieferung + Zuordnungen-Listen) —
  Suite jetzt 70 Tests.

### Verifiziert
- Visueller Check im Browser gegen den laufenden Stack: Dashboard,
  Rechnungen und Mahnwesen rendern die Live-Daten (KPIs, Überfälligkeits-
  Liste, Mahnung BESTAETIGT, Warteschlange ERLEDIGT).

## [0.8.0] - 2026-12-22

### Hinzugefügt
- Modul „Druck" (Plan Kap. 2.3 & 12.3 Schritt 6):
  - PDF-Erzeugung per pdfkit: `GET /api/druck/rechnung/:id/pdf` und
    `GET /api/druck/mahnung/:id/pdf` (Briefkopf aus Snapshots, Positionen,
    Summen, Bankverbindung; Mahnung mit Stufe, Frist und eingefrorenem Text).
  - Austauschbares `Druckziel`-Interface (aktuell PDF-Datei-Abgabe via
    `DRUCK_AUSGABE`; Netzwerkdrucker/E-Mail/Portal später steckbar).
  - `POST /api/druck/arbeiten` (ADMIN): Consumer für die Druckwarteschlange
    mit Retry bis 3 Versuche und Statusprotokoll (Plan Kap. 6).
- Tests: 5 weitere — Suite jetzt 64 Tests.

### Verifiziert
- PDF-Endpunkte und Warteschlangen-Consumer auf dem Docker-Compose-Stack
  gegen echtes PostgreSQL: Rechnung-PDF (2,1 KB, `%PDF-1.3`), Mahnung-PDF,
  `arbeiten` => ERLEDIGT + Datei im Ausgabeordner.

## [0.7.0] - 2026-12-22

### Hinzugefügt
- Modul „Export" (Phase 7, Plan Kap. 7/12.6):
  - `GET /api/export/steuer` — CSV für den Steuerberater (USt-Zusammenfassung
    je Satz + Rechnungsdetail, DATEV-fähig: Semikolon, deutsche Zahl-/
    Datumsformate, UTF-8-BOM), optionaler Zeitraum `?von=&bis=`.
  - `GET /api/export/zugferd/:rechnungId` — ZUGFeRD/Factur-X-XML nach
    EN16931 je finalisierter Rechnung (PDF/A-3-Einbettung folgt mit dem
    Druck-Modul).
  - `GET /api/export/validierung` — rechtliche Prüfung gegen § 14 UStG
    (Pflichtangaben je finalisierter Rechnung, vor dem Druck anzeigbar).
- Backup- & Restore-Skripte (Plan Kap. 8): `scripts/backup.ps1` (PostgreSQL-
  Dump per docker compose oder SQLite-Kopie, Aufbewahrungsfrist) und
  `scripts/restore.ps1` (idempotenter Restore via `--clean --if-exists`,
  Restore-Test in eine Testdatenbank). Zielordner konfigurierbar via
  `BACKUP_DIR` — auf dem NAS später auf das Hyper-Backup-Ziel zeigen.
- Tests: 6 weitere Export-Tests — Suite jetzt 59 Tests.

### Verifiziert
- Export-Endpunkte auf dem Docker-Compose-Stack gegen echtes PostgreSQL:
  Steuer-CSV (Korrektsummen), ZUGFeRD-XML (Struktur + Nummern), § 14-Prüfung
  meldet die tatsächlichen Lücken im Live-Datenbestand korrekt.

## [0.6.0] - 2026-12-22

### Hinzugefügt
- Modul „Mahnwesen" (Phase 6, Plan Kap. 4.6/12.5):
  - 1-Monats-Regel als Scan (`pruefeMahnfaellig`, beim Start und alle
    15 Minuten): meldet mahnfaellige Rechnungen per `RechnungUeberfaellig`
    (Outbox-Event); der Subscriber erzeugt automatisch einen Mahnvorschlag.
  - Mahnstufen 1–3 (freundlich / förmlich / Mahnverfahren) mit Textvorlagen
    aus den Einstellungen (`mahn_text_stufe_1..3`, Platzhalter werden bei
    der Erzeugung gerendert und auf der Mahnung eingefroren — GoBD).
  - Mensch bestätigt die Mahnung (`BESTAETIGT`, `mahnstufe` steigt auf der
    Rechnung); bestaetigte Zahlung beendet alle Mahnungen (`ERLEDIGT`).
  - Druckwarteschlange (`druck_auftrag`) als Uebergabe an das kuenftige
    Druck-Modul (Plan Kap. 2.3); Statusprotokoll mit Retry-Zaehler.
- Tests: 4 weitere (1-Monats-Regel inkl. Doppelmeldung, Bestaetigung +
  Druckauftrag + Audit, Zahlung => ERLEDIGT, Vorschlagsliste + NUR_LESEN) —
  Suite jetzt 53 Tests.

### Verifiziert
- Kompletter Mahn-Fluss auf dem Docker-Compose-Stack gegen echtes
  PostgreSQL: ueberfaellige Rechnung => automatischer Vorschlag =>
  Bestaetigung => Druckauftrag (WARTET) => Warteschlange.

## [0.5.0] - 2026-12-22

### Hinzugefügt
- Modul „Dashboard" (Phase 5): `GET /api/dashboard` als Aggregat für die
   künftige PWA — KPI-Kacheln (Umsatz Monat/Jahr, Zahlungseingänge Monat,
   offene + überfällige Rechnungen mit ältesten Tagen), Listen (überfällige
   Rechnungen, anstehende Fälligkeiten, nicht zugeordnete Zahlungen) und
   Kunden-Salden. Rein lesend, für alle Rollen; alles aus einer Quelle
   abgeleitet (keine doppelte Erfassung).
- Tests: 3 weitere (KPI-Rechnung, offene Buchungen/Salden, NUR_LESEN-Zugriff) —
  Suite jetzt 49 Tests.

### Behoben (PostgreSQL-Kompatibilität, erste echte Prüfung per Docker Compose)
- `runMigrations` gilt jetzt an die übergebene Abhängigkeits-Reihenfolge statt
  an der Namenssortierung (SQLite tolerierte die falsche Reihenfolge,
  PostgreSQL erzeugte 42P01 auf den FK der Buchhaltung auf `rechnung`).
- Admin-Auto-Seed: `COUNT(*)` liefert auf PostgreSQL einen bigint-String —
  `Number()`-normalisiert, damit der Seed in beiden Dialekten läuft.
- Kernel-Updates (Sitzungs-Zugriff, Nummernzähler, Outbox-Markierung)
  verwenden positionale `placeholderAt` statt doppeltem `placeholders(1)`
  (PostgreSQL: „bind message supplies 2 parameters, requires 1").
- Dashboard-Kunden-Salden verschwinden nicht mehr nach vollständiger Zahlung.

### Verifiziert
- Docker-Compose-Stack (app + postgres:17 + nginx-Proxy) gebaut und gestartet
  auf der Entwicklungsmaschine; kompletter Arbeitsfluss über den Proxy
  (Port 8080) gegen echtes PostgreSQL: Login, Kunde, Termin, Rechnungs-
  Entwurf mit Live-Summen, Finalisierung `HN-2026-00001`, CSV-Import mit
  AUTO-Zuordnung, Zahlungsstatus, Ampel rot => gelb => grün, Dashboard.

## [0.4.0] - 2026-12-22

### Hinzugefügt
- Modul „Buchhaltung" (Phase 4): `/api/buchhaltung/csv-import` —
  Kontoauszug-CSV mit Header-Aliass-Erkennung (Datum/Buchungsdatum/Wertung,
  Empfaenger/Auftraggeber, Zweck/Verwendungszweck), Trennzeichen-Erkennung
  (; vs ,), deutschen und US-Betraegsen ("1.234,56", "1234.56"),
  Datumsumstellung DD.MM.YYYY => ISO. Importe sind append-only (GoBD).
- Abgleich-Engine: Rechnungsnummer im Verwendungszweck => AUTO-Zuordnung
  (sofort bestaetigt); Betragsgleichheit mit genau einer offenen Rechnung =>
  Vorschlag (Bestaetigung durch Menschen, kein Rateversuch bei Unklarheit).
- `/api/buchhaltung/zuordnungen` (manuelle Zuordnung, ADMIN) und
  `/api/buchhaltung/zuordnungen/:id/bestaetigen` (Vorschlag bestaetigen).
- Jede bestaetigte Zuordnung berechnet den Zahlungsstatus der Rechnung neu
  (OFFEN/TEILBEZAHLT/BEZAHLT) und sendet `ZahlungZugeordnet` in denselben
  Transaktionsschritt — das Ampelsystem faerbt damit gelb => gruen.
- `/api/buchhaltung/zahlungen[?von=&bis=]` (Importliste) und
  `/api/buchhaltung/wer-hat-bezahlt` (Kundenuebersicht: offene/bezahlte
  Betraege, Anzahl offener Rechnungen, Ueberfaellig-Flag).
- Tests: 6 weitere (CSV-Parser/Datum/Betrag, Auto-Zuordnung, Vorschlag +
  Bestaetigung, manuelle Zuordnung, Uebersicht, Fehlerfall) — Suite jetzt
  46 Tests.

## [0.3.0] - 2026-12-22

### Hinzugefügt
- Modul „Rechnung" (Phase 3): `/api/rechnungen` — Entwurf anlegen (Kunde direkt
  oder aus Terminen vorbelegt, n:m-Verknüpfung `rechnung_termin`), Liste mit
  Status-Filter und Ueberfaellig-Flag, Details (Positionen, Termine, Snapshots),
  Aendern nur im Entwurfsstatus (finalisiert: 409 — GoBD, Korrektur per
  Gutschrift folgt).
- Finalisierung: Nummer transaktionssicher ueber den Kernel-Nummern-Service
  (`naechsteNummer`, Zeilen-Sperre), Kundendaten- und Firmendaten-Snapshots
  werden eingefroren, `leistung_datum` per COALESCE gesetzt, Event
  `RechnungFinalisiert { rechnungId, terminIds }` in denselben
  Transaktionsschritt (Transactional-Outbox) — das Kalender-Ampelsystem faerbt
  damit rote Termine gelb. Audit je Nummernvergabe (`NUMMER_VERGEBEN`) und
  Finalisierung.
- Summenberechnung serverseitig (Netto/USt/Brutto, 2 Nachkommastellen) bei
  Anlage und Aenderung.
- Tests: 7 weitere (Entwurf vom Termin, Validierung, Editiersperre,
  Nummernfolge, Praefix aus Einstellungen, Ueberfaelligkeit, Ampel-Event) —
  Suite jetzt 40 Tests.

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
