# HandwerksPro — KassenSystem: Go-Live-Checkliste & Verfahrensdokumentation

Stand: Rev. 6, 01.01.2027 (KASSENSYSTEM-PLAN Phase 5 + Ausbaustufen +
Rollentrennung Kasse/Kassenbuch + Lager-Frontend mit EK/UVP-Preisen;
Testsuite unveraendert 241 gruen). Diese
Dokumentation ist die vereinfachte Verfahrensdokumentation (Verfahrenshandbuch)
fuer die Elektronische Aufzeichnungssysteme (Kasse) nach KassenSichV /
§ 146a AO.

---

## 1. Systemueberblick

- **Anwendung:** HandwerksPro (Fastify-Backend + React-Frontend),
  Modul "Kasse" (`src/modules/kasse`) und Modul "Kassenbuch"
  (`src/modules/kassenbuch`), Modul "Lager" (`src/modules/lager`).
- **Rollentrennung (Rev. 6):**
  - **Kasse** = aktive Vorgänge: Verkauf mit TSE, Kassen-Eintragsmaske
    (Einnahme/Ausgabe), Rechnungszahlung im Laden, Kassensturz (Knopf +
    Dialog).
  - **Kassenbuch** = Dokumentation der Kasse: Kassen-Vorgänge
    (Operationsliste mit Beleg-PDF und Storno), Kassen-Journal
    (Barzahlungen), Tages- und Monatsabschluss, DSFinV-K-Export.
  - **Einstellungen / Kasse & TSE:** ELSTER-Meldedaten und
    TSE-Ausfall-Zeiträume als Mini-Knöpfe mit Dialogen.
- **Aufzeichnungssystem:** Kassenmaske (Verkauf, Storno, Kassensturz,
  Tagesabschluss) mit TSE-Absicherung jedes Abschlusses.
- **TSE:** Anbieterunabhaengige Schnittstelle (`TSEService`).
  - **Stub** (Entwicklung/Test): deterministische HMAC-Signatur, NICHT
    zertifiziert. Fuer den Produktivbetrieb muss eine zertifizierte TSE
    (Swissbit-Middleware per TCP) konfiguriert sein.
  - **Produktion:** Swissbit USB via AXXIS-Middleware (TCP). Internet
    nicht erforderlich — die Kasse arbeitet immer (Offline-Fallback).
- **Datenhaltung:** SQLite (WAL) oder PostgreSQL. Eine Quelle der
  Wahrheit fuer Zahlungen: die gemeinsame `zahlung`-Tabelle
  (`quelle='KASSE'`, `importlauf` markiert Bargeld vs. EC/Ueberweisung).
  Das Kassenbuch hat keine eigene Tabelle — es liest `zahlung` (nur Bar)
  und dokumentiert damit die Kasse.

## 2. Go-Live-Checkliste

### 2.1 Hardware & TSE
- [ ] Zertifizierte TSE (Swissbit) eingebaut und per `tse_middleware_url`
      erreichbar (AXXIS-Middleware laeuft).
- [ ] `tse_anbieter` auf den echten Anbieter gesetzt (nicht "stub").
- [ ] `tse_client_id` + `tse_guid` gepflegt.
- [ ] `kasse_seriennummer` gesetzt (Seriennummer des Kassensystems).
- [ ] TSE-Status-Endpunkt meldet `zertifiziert: true`.
- [ ] EC-Terminal: echter Anbieter konfiguriert (oder Stub belassen, wenn
      EC vorerst nicht genutzt wird).

### 2.2 Daten & Migration
- [ ] Alle Migrationen laufen sauber (`schema_migrations`-Tabelle).
- [ ] Stammdaten (Firmendaten, Kunden, Artikel) angelegt.
- [ ] USt-Saetze geprueft (19 % / 7 % / steuerfrei).

### 2.3 Funktionstest (Kassen-Nachschau-Aehnlich)
- [ ] Verkauf abschliessen => TSE-Signatur, Vorgang ABGESCHLOSSEN.
- [ ] Bargeldverkauf => Kassenbuch-Eintrag + Kassenstand.
- [ ] EC-/Ueberweisungszahlung => kein Bargeldbestand (importlauf).
- [ ] Storno => Umkehrung (Lager EINGANG, Kassenstand mindert sich).
- [ ] Kassensturz => Differenz wird dokumentiert.
- [ ] Kassen-Eintrag (Ausgabe/Einnahme) => Journal-Eintrag + Kassenstand.
- [ ] Rechnung im Laden: Kunde waehlen => offene Rechnung => Position
      wird vorgefuellt => Kassieren nimmt genau den Rechnungsbetrag ein.
- [ ] Kassen-Verkauf mit Artikel => Lager-Bestand wird automatisch
      gebucht (Warenausgang).
- [ ] Beleg-PDF mit TSE-Feldern ausdruckbar.
- [ ] DSFinV-K-Export oeffnet XLSX (Prufung mit BZSt-Tool).
- [ ] ELSTER-Meldedaten geprueft (Seriennummern, TSE-Art).

### 2.4 Backup & Wiederherstellung
- [ ] `scripts/backup.ps1` laeuft (WAL-Checkpoint vor Kopie).
- [ ] `BACKUP_DIR` auf sicheren Ziel-Ordner/NAS-Share gezeigt.
- [ ] Restore-Test durchgefuert (`scripts/restore.ps1`, quartalsweise).
- [ ] Aufbewahrungsfrist (RetentionTage) festgelegt.

### 2.5 Rechtliches
- [ ] Verfahrensdokumentation (dieses Dokument) unterzeichnet/abgelegt.
- [ ] Meldepflicht nach § 146a Abs. 4 AO beruecksichtigt (Anzeige bei
      Anschaffung/Ausserbetriebnahme — ELSTER-Meldedaten als Datblatt).
- [ ] Pruefbarkeitgewaehrleistung: Aufzeichnungen unveraenderlich
      (append-only), Storno statt Loeschung.

## 3. Verfahrensdokumentation (vereinfacht)

### 3.1 Erfassung eines Verkaufs
1. Artikel/Positionen in der Kassenmaske erfassen.
2. Zahlungsart waehlen (Bar/EC/Ueberweisung/Sonstige).
3. "Kassieren" => TSE-Transaktion wird gestartet und abgeschlossen;
   Vorgang wird auf ABGESCHLOSSEN gesetzt; kanonische Zahlung wird in
   `zahlung` geschrieben; Event `KassenVorgangAbgeschlossen` wird
   an Lager/Kassenbuch/Buchhaltung ausgeliefert.

### 3.2 Storno / Teilrueckerstattung
- Abgeschlossener Vorgang wird NICHT geloescht, sondern ueber
  "Storno" als neuer STORNIERT-Vorgang mit Bezug umgekehrt (GoBD).
- Teilrueckerstattung: Storno mit optionalem Betrag (< Brutto).

### 3.3 Kassensturz
- Gezaehltes Bargeld gegen rechnerischen Bestand (Bargeld-Zahlungen
  `importlauf='KASSE'`). Differenz wird dokumentiert (keine stille
  Korrektur).

### 3.4 Tagesabschluss
- Summen je Zahlungsart + Abbruch-/Storno-Kennzahlen fuer den Tag.

### 3.5 Ausfallbetrieb
- Faellt die TSE aus, arbeitet die Kasse weiter (Offline-Fallback).
  Betroffene Vorgaenge (TSE nicht abgeschlossen) sind ueber
  `GET /api/kasse/ausfall` dokumentierbar (BMF-Vorgaben).

### 3.6 Export fuer das Finanzamt
- **DSFinV-K:** `GET /api/kasse/dsfinvk?von=&bis=` (XLSX nach BZSt-
  Spezifikation 2.3/2.4) fuer Ausspruefung/Kassen-Nachschau (Z3-Zugriff).
- **ELSTER:** `GET /api/kasse/elster-meldedaten` (Datblatt nach
  § 146a Abs. 4 AO) — manuelle Eingabe, keine automatische Uebermittlung.

### 3.7 Kassen-Eintrag (Einnahme / Ausgabe) und Journal
- Auslagen und private Entnahmen (Kaffee, Material) werden ueber die
  Eintragsmaske in der **Kasse** gebucht (Minus-Betrag = Ausgabe).
- Der Eintrag landet als kanonische Zahlung in `zahlung`
  (`quelle='KASSE'`, `importlauf='KASSE'`) und erscheint sofort im
  **Kassen-Journal (Barzahlungen)** im Kassenbuch — Kassenstand
  aktualisiert sich unmittelbar.
- Kassen-Eintraege sind keine Kassenvorgaenge und daher nicht
  TSE-signiert; signiert werden Verkauf und Storno (KassenSichV).
- Loeschen im Journal nur fuer nicht zugeordnete Eintraege (GoBD:
  zugeordnete Zahlungen aendern sich nicht).

### 3.8 Dokumentation der Kasse (Kassenbuch)
- **Kassen-Vorgänge:** Operationsliste aller Kassen-Vorgaenge
  (Verkauf/Storno/Abbruch) mit Beleg-PDF und Storno-Aktion (Admin).
- **Kassen-Journal (Barzahlungen):** Bargeld-Zahlungen aus
  abgeschlossenen Vorgaenge + manuelle Kassen-Eintraege, mit Saldo und
  Einnahmen/Ausgaben-Zusammenfassung.
- **Tages-/Monatsabschluss + DSFinV-K-Export** als Berichte im
  Kassenbuch; Eintraege machst du in der Kasse.

## 4. Bekannte Einschraenkungen (erster Schliff)
- **Stub-TSE** ist nicht zertifiziert — fuer den Produktivbetrieb echte
  Swissbit-TSE konfigurieren (`tse_anbieter=swissbit-middleware` +
  `tse_middleware_url` + `tse_client_id` + `tse_guid`; der TCP-Client
  `SwissbitMiddlewareTseService` ist bereits gebaut, nur Hardware fehlt).
- **EC-Terminal** ist ein Stub (`StubZahlungsterminalService`), bis ein
  echtes Geraet benannt ist. Die Schnittstelle `ZahlungsterminalService`
  steht; echte Geraete (Ingenico/Verifone/SUMUP ueber LAN/USB) folgen als
  weitere Implementierungen.
- **Kleinunternehmer** (§ 19 UStG): DSFinV-K-Export haelt sich an die
  konfigurierten USt-Saetze; eine eigene Kleinunternehmer-Logik ist
  eine Ausbaustufe.

## 5. Erledigte Ausbaustufen (Rev. 5)
- **Storno mit eigener TSE-Transaktion** (Phase 3.1, strikte KassenSichV):
  jeder Storno laeuft ueber eine eigene TSE-Transaktion; bei TSE-Fehler
  Rollback (Route 502). Ausfall-Zeitraum wird beim Storno erfasst.
- **Ausfall-Zeiträume** (Phase 2.5): Tabelle `kasse_ausfall` dokumentiert
  TSE-Ausfall-Zeiträume automatisch (Oeffnen bei TSE-Fehler, Schliessen bei
  naechstem erfolgreichen TSE-Vorgang). Route
  `GET /api/kasse/ausfall/zeiträume` + Anzeige in der Kassenmaske.
- **Kunden VUID / B2B** (Rev. 5): `vuid`-Feld (USt-IdNr.) mit
  Normalisierung, Suche `?vuid=`, B2B-Badge in der Kundenliste.
- **ELSTER Anschaffung/Ausserbetriebnahme** (Phase 4.3): eigene Felder im
  Datblatt (`anschaffungDatum`, `ausserbetriebnahmeDatum`) +
  Eingabefelder in "Kasse & TSE".
- **Haertung** (Phase 5.1): Lasttest zwei gleichzeitige Benutzer
  (parallele Finalisierung, eindeutige TSE-Nummern) +
  Serverumzug-Simulation (`test/serverumzug.test.ts`).

## 6. Erledigte Ausbaustufen (Rev. 6)
- **Rollentrennung Kasse / Kassenbuch / Einstellungen:**
  Kasse = aktive Vorgaenge (Verkauf mit TSE, Eintragsmaske,
  Rechnungszahlung im Laden, Kassensturz als Knopf mit Dialog);
  Kassenbuch = Dokumentation (Vorgaenge-Liste, Journal, Tages-/
  Monatsabschluss, DSFinV-K-Export); ELSTER-Meldedaten und
  TSE-Ausfall-Zeitraeume als Mini-Knoepfe im Feld "Kasse & TSE".
- **Kassen-Vorgaenge-Liste nach Kassenbuch verschoben:** die
  Operationsliste (Beleg-PDF, Storno/Abbrechen fuer Admin) sitzt jetzt
  im Kassenbuch; die Kasse bleibt reine Operation. Journal-Karte
  umbenannt in "Kassen-Journal (Barzahlungen)" — kein Doppelname mehr.
- **Eintragsmaske in der Kasse:** Einnahme/Ausgabe (Bar) direkt an der
  Kasse buchen; POST `/api/kassenbuch` schreibt kanonisch nach
  `zahlung`, Kassenstand aktualisiert sich sofort.
- **Rechnungszahlung im Laden:** Kunde waehlen => offene Rechnungen
  werden geladen => Wahl fuellt die Position mit Rechnungsbetrag vor
  => "Kassieren & signieren" nimmt genau den offenen Betrag ein.
- **Lager-Frontend-Modul** (neuer Navigationseintrag "Lager"):
  Artikel-Verwaltung (anlegen/aendern/archivieren), Bestandsbewegungen
  (Eingang/Ausgang/Korrektur) mit Historie, Suche,
  Niedrigbestand-Warnung; **EK-/UVP-Preise** am Artikel
  (Migration `0002_lager_preise`: `ek_preis`, `uvp_preis`);
  globaler Suche (Strg+K) um Artikel ergaenzt; Bestandsabzug beim
  Kassen-Verkauf bleibt automatisch (Event `KassenVorgangAbgeschlossen`).
- **Testsuite:** 241 Tests gruen (inkl. EK/UVP-Anlegen+Aendern).