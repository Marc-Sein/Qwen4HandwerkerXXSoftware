# HandwerksPro — KassenSystem: Go-Live-Checkliste & Verfahrensdokumentation

Stand: Rev. 4 (KASSENSYSTEM-PLAN Phase 5). Diese Dokumentation ist die
vereinfachte Verfahrensdokumentation (Verfahrenshandbuch) fuer die
Elektronische Aufzeichnungssysteme (Kasse) nach KassenSichV / § 146a AO.

---

## 1. Systemueberblick

- **Anwendung:** HandwerksPro (Fastify-Backend + React-Frontend),
  Modul "Kasse" (`src/modules/kasse`).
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

## 4. Bekannte Einschraenkungen (erster Schliff)
- **Stub-TSE** ist nicht zertifiziert — fuer den Produktivbetrieb echte
  Swissbit-TSE konfigurieren.
- **Storno ohne eigene TSE-Transaktion** (strict KassenSichV): der Storno
  bezieht sich auf den TSE-signierten Ursprung; eine eigene Storno-TSE-
  Transaktion ist eine Ausbaustufe.
- **Ausfallbeginn/-ende** als eigene Zeiträume: Ausbaustufe (derzeit
  betroffene Vorgaenge + Live-TSE-Status).
- **EC-Terminal** ist ein Stub, bis ein echtes Geraet benannt wird.
- **Kleinunternehmer** (§ 19 UStG): DSFinV-K-Export haelt sich an die
  konfigurierten USt-Saetze; eine eigene Kleinunternehmer-Logik ist
  eine Ausbaustufe.