# HandwerksPro Kassensystem — Entwicklungsplan

Stand: 28.12.2026, Rev. 5 (Umsetzung abgeschlossen: Phase 1–5 gebaut —
Kasse-Modul + TSE-Kern + Lager + Kassenmaske + Rechnungszahlung + Storno/
Kassensturz + Beleg-TSE + Ausfallbetrieb + DSFinV-K + ELSTER + Go-Live-
Doku + Ausbaustufen (VUID/B2B, ELSTER-Daten, Lasttest, Serverumzug-Sim).
Offen nur Hardware-abhaengige Punkte: echte Swissbit-TSE, echtes
EC-Terminal, echter Serverumzug (Hardware). Siehe CHANGELOG 0.20.0 +
KASSENSYSTEM-GOLIVE.md).
Grundlage:
Handout des externen Beraters + eigene Prüfung des Bestandes +
Nutzer-Entscheidungen vom 28.12.2026. Das Handout ist Richtung, kein
Befehl — diese Abweichungen sind bewusst:

1. **Bestandsfalsch im Handout:** „Artikelverwaltung" existiert in
   HandwerksPro **nicht** (Module: buchung, dashboard, druck, email, export,
   kalender, kassenbuch, ki, kunden, mahnwesen, rechnung). Ein minimaler
   Artikel-/Dienstleistungskatalog ist eine Voraussetzung, kein Bestand.
2. **Kassenbuch exists:** schreibt in die gemeinsame `zahlung`-Tabelle mit
   `quelle='KASSE'` (eine Quelle der Wahrheit). Das Kassensystem bindet sich
   an diese Tabelle an — keine eigene Paralleltabelle für Einnahmen/Ausgaben.
3. **Doppelbuchung-Risiko:** Bank-Import (CAMT/FINTS) erzeugt bereits
   `zahlung`-Einträge. Kasse-Zahlungen (besonders Überweisung) können dort
   doppelt auftauchen. Abgleich-Strategie ist Teil des Designs (Phase 1.5),
   nicht erst später.
4. **TSE-Simulation:** Im Produktivbetrieb keine Simulierung (wie im
   Handout). Für Entwicklung/Tests ist ein **Stub-TSE** nötig
   (deterministische „Signaturen"), klar als nicht-zertifiziert markiert —
   wie der Stub beim KI-Provider.
5. **TSE: Hardware statt Cloud (Nutzer-Entscheidung 28.12.2026):**
   Ursprünglich Cloud-TSE bevorzugt (USB-Konflikt beim DGX-Umzug). Der
   Nutzer will Hardware, weil das Internet nicht zuverlässig ist und die
   Kasse **immer** arbeiten muss — eine Hardware-TSE am Server braucht
   kein Internet. Folge für den Umzug: USB-Gerät mitziehen bzw. neu
   registrieren; die Kassenlogik bleibt dabei unverändert (siehe 2.6).
6. **E-Rechnungs-Synergie (eingebaut, Nutzer: „bau das ein"):** B2B-Belege
   können als E-Rechnung (ZUGFeRD/XRechnung) ausgegeben werden —
   HandwerksPro kann das bereits (Export-Modul). Option im Beleg-Flow.
7. **Thermodrucker (eingebaut):** bestehendes `drucker_url`-Netzwerkziel
   wird um ESC/POS erweitert; Hardware-Wahl in Phase 0.
8. **Lager-Modul (Nutzer-Wunsch):** Artikelstamm mit Bestand — die Kasse
   zieht Artikel daraus, Verkäufe buchen Bestand ab. Kein separates
   Lagerprogramm, sondern ein Modul im selben Prozess (Phase 1.1/1.2).
9. **EC-Terminal-Steuerung (Nutzer-Wunsch):** Die Kasse steuert das
   EC-/Kartengerät direkt und schickt den Betrag an das Terminal
   (Vendor-API/SDK) — der Kunde zahlt am Gerät, die Kasse erhält die
   Bestätigung mit Referenz. Eigene `ZahlungsterminalService`-
   Schnittstelle, analog zur TSE, damit der Acquirer austauschbar bleibt.
   Wichtig: Das Terminal selbst braucht Internet; bei Ausfall Fallback
   auf manuelle EC-Erfassung oder Barzahlung (Kasse bleibt buchbar).

## Rechtliche Prüfpunkte (vor Umsetzung verifizieren, nicht annehmen)

- TSE-Pflicht überhaupt: hängt von Aufzeichnungsart und Größenklassen ab
  (BMF-Schreiben, ggf. Erleichterungen für kleine Betriebe —
  vereinfachte Verfahrensdokumentation prüfen).
- DSFinV-K: aktuelle offizielle Version verwenden (nicht raten), an
  Mustereinträgen validieren.
- § 146a Abs. 4 AO Mitteilung: Fristen und Formularweg (ELSTER) prüfen;
  keine automatische ELSTER-Anbindung behaupten.
- Belegausgabepflicht + digitale Belegausgabe: gesetzliche Formulierung
  prüfen (KassenSichV § 6 / BMF).

## Phase 0 — Bestandsaufnahme & Weichenstellung (kein Code)

- 0.1 Modul-Audit: Kassenbuch, Zahlung/Rechnung, Buchhaltung, Druck, Export,
  Backup — vorhandene Zahlungsabläufe dokumentieren, Konflikte notieren.
- 0.2 Rechts-Check (oben).
- 0.3 Hardware-TSE-Check (Nutzer-Wunsch): zertifizierte Geräte nach
  BSI-Liste (z. B. Swissbit), Anschaffungs- + Wartungskosten, USB-
  Anbindung am Server, Treiber/SDK, Ausfallverhalten, Umzugsfähigkeit
  (Gerät mitziehen/neu registrieren). Cloud-TSE nur als dokumentierter
  Fallback, nicht als Hauptpfad.
- 0.4 EC-Terminal klären: welcher Acquirer/Typ (SDK vs. Cloud-API),
  Offline-Verhalten, Referenzrückgabe für den Beleg; daraus folgt die
  konkrete ZahlungsterminalService-Implementierung.
- 0.5 Entscheidung: Hardware-TSE-Gerät + EC-Terminal-Acquirer +
  Lager-Umfang (welche Artikel, Barcode ja/nein), Roles-Konzept
  (bestehende Rollen reichen; optional später leichter „Kassenierer"-Typ,
  keine Hierarchie).
- Ergebnis: `docs/kassenanalyse.md` + Entscheidungs-Notiz.

## Phase 1 — Lager-Modul & Kassenkern ohne TSE (mit Stub-TSE), kleine Schritte

Jeder Schritt endet mit Tests + Typecheck + Dev-Smoke.

- 1.1 **Lager-Modul-Gerüst:** Manifest, Migrationen (`artikel`,
  `lager_bewegung`), Events, CRUD für den Artikelstamm (Bezeichnung,
  Beschreibung, Verkaufspreis, USt-Satz, Bestand, Mindestbestand,
  optional Barcode). Dienstleistungen bleiben Positions-Texte ohne
  Bestand. — **ERLEDIGT (Stand Rev. 3):** Modul `src/modules/lager`
  (Migration `0001_lager`, Event `LagerBewegungGebucht`, Routes
  `/api/lager/*`, Tests `test/lager.test.ts`). Barcode bleibt offen
  (Positionen-Texte ohne Bestand wie geplant).
- 1.2 **Lager-Bewegungen:** Wareneingang (manuell), Warenausgang,
  Bestandsabgleich + Unterbestand-Warnung. Kassen-Verkauf bucht den
  Bestand ab (Event aus Phase 2), Storno/Rückerstattung bucht ihn zurück.
  — **TEILWEISE (Rev. 3):** manuelle Bewegungen (Eingang/Ausgang/
  Korrektur mit Begruendung + Referenz Kasse/Rechnung), Minusstand-
  Sperre, `/api/lager/niedrig` (Unterbestand-Warnung), Archivierung
  (aktiv=0), **Kassen-Verkauf bucht automatisch ab** (Lager-Modul
  abonniert `KassenVorgangAbgeschlossen`, bucht Warenausgang mit
  Belegbezug Kasse). Offen: Storno/Rückerstattung bucht zurueck
  (Phase 3).
- 1.3 Kasse-Modul-Gerüst: Migrationen (`kasse_vorgang`,
  `kasse_position`, `kasse_zahlung`, `kasse_tagesabschluss`), Events
  (KassenVorgangAbgeschlossen), Stub-TSE. — **ERLEDIGT (Rev. 3):**
  alle genannten Tabellen bis auf `kasse_tagesabschluss` (kommt mit
  Phase 1.9), Events + Stub-TSE vorhanden; siehe CHANGELOG 0.20.0.
- 1.4 Kassenmaske: Artikel aus dem Lager wählen, Positionen, Summe,
  Zahlungsart, Kunde/anonym. — **ERLEDIGT (Rev. 3):** View
  `frontend/src/views/Kasse.tsx` (Tab "Kasse"): Artikelsuche aus dem
  Lager, Positionen-Editor (inkl. freie Position), Summe, Zahlungsart
  (Bar/EC/Überweisung), Kunde/anonym, "Kassieren & signieren", TSE-Status-
  Badge, Vorgangsliste mit Abbrechen. Labels TSE_GESTARTET/ABGEBROCHEN,
  Einstellungen "Kasse & TSE"-Abschnitt. Browser-smoke: kompletter
  Verkauf läuft durch.
- 1.5 Rechnungszahlung über die Kasse: Verknüpfung mit `rechnung` +
  `zahlung_zuordnung`, Zahlungsstatus (TEILBEZAHLT/BEZAHLT), Dedup gegen
  Bank-Import (Referenz/Betrag/Zeitfenster + Markierung).
  — **ERLEDIGT (Rev. 4):** Migration `0002_kasse_rechnung` (`rechnung_id`
  an `kasse_vorgang`); `legeKassenVorgangAn` akzeptiert/validiert
  `rechnungId` (nur finalisierte Rechnungen). Der Kassen-Abschluss schreibt
  die **kanonische Zahlung** in die gemeinsame `zahlung`-Tabelle
  (`quelle='KASSE'`, `externe_id='KASSE-<uuid>'`, `importlauf='KASSE'`
  fuer Bargeld bzw. `'KASSE-EC'/'KASSE-UEBERWEISUNG'` fuer Nicht-Bargeld,
  Zweck `Kassenzahlung <Nummer>` bzw. `Kassenverkauf <uuid>`). Das Event
  traegt `zahlungId` + `rechnungId`; der Buchhaltung-Consumer ordnet die
  Zahlung der Rechnung zu (bestaetigt, art MANUELL), setzt den
  Zahlungsstatus (OFFEN/TEILBEZAHLT/BEZAHLT via `aktualisiereZahlungsstatus`)
  und sendet `ZahlungZugeordnet` (Mahnwesen => Erledigt). Idempotent via
  Existence-Check. UI: Kundenwahl laedt offene Rechnungen
  (`GET /api/rechnungen?kunde_id=X&offen=1`), Auswahl verknuepft die
  Zahlung. Dedup: Kasse-Zahlung ist markiert (`externe_id='KASSE-…'`);
  Bank-Import-Einzahlungen matchen nur `zahlungsstatus <> 'BEZAHLT'`,
  daher keine Doppelbuchung gegen die Rechnung. Tests in
  `test/kasse.test.ts` (voll/Teil/Entwurf/EC-importlauf).
- 1.6 **EC-Terminal-Integration (erster Schliff):**
  ZahlungsterminalService-Schnittstelle; die Kasse schickt den Betrag
  an das Terminal, wartet auf die Bestätigung und speichert die
  Terminal-Referenz in `kasse_zahlung`. Offline-Fallback: manuelle
  EC-Erfassung oder Barzahlung — der Vorgang bleibt buchbar.
  — **TEILWEISE (Rev. 3):** `src/modules/kasse/zahlungsterminal.ts`
  (Schnittstelle + Stub, `ec_terminal_anbieter`/`ec_terminal_url`
  Settings), Integration in `finalisiereKassenVorgang` (nur ohne
  bestehende Referenz = Idempotenz; Terminal-Fehler blockiert NICHT,
  Offline-Fallback audiirt). Offen: echtes Geraet (Ingenico/Verifone/
  SUMUP?) — Geraete-Protokoll noch offen.
- 1.7 Kassenbuch-Anbindung über Events: Bareinnahmen/Barausgaben,
  Einlagen/Entnahmen; EC/Überweisung nicht als Bargeldbestand.
  — **ERLEDIGT (Rev. 4):** Der Kassen-Modul schreibt die kanonische Zahlung
  bei Abschluss selbst in die gemeinsame `zahlung`-Tabelle (`quelle='KASSE'`,
  `importlauf='KASSE'` = Bargeldbestand, `'KASSE-EC'/'KASSE-UEBERWEISUNG'` =
  nicht als Bargeld). Das Kassenbuch zeigt Eintraege mit `importlauf='KASSE'`
  (manuelle Eintraege + Kasse-BAR) und den Bargeldbestand; EC/Ueberweisung
  bleiben aussen vor. Der fruehere Kassenbuch-Event-Consumer ist entfallen
  (eine Quelle der Wahrheit, keine Doppelbuchung). Tests in
  `test/kasse.test.ts` + `test/kassenbuch.test.ts`.
- 1.8 Beleg-PDF (ohne TSE-Felder) + Druck über das Druck-Modul;
  **E-Rechnung-Option für B2B-Kunden** (nutzt das Export-Modul).
  — **ERLEDIGT (Rev. 4):** `baueKassenbelegPdf` im Druck-Modul
  (Firmenkopf, Beleg-Daten, Positionen, Summen, Zahlungsart — bewusst
  ohne TSE-Rohdaten, die folgen mit Phase 2.4) + Routen
  `GET /api/druck/kasse/:id/pdf` und `POST /api/druck/kasse/:id/drucken`
  (Druckziel-Interface, Audit `KASSENBELEG_GEDRUCKT`). UI: Beleg-Button
  (PDF) bei abgeschlossenen Vorgängen. E-Rechnung-Option: die
  Rechnungs-E-Rechnung gibt es bereits (`/api/export/rechnungen/:id/
  e-rechnung` + `/api/export/zugferd/:id`); Kassen-Verkaeufe mit
  Rechnungsbezug (1.5) koennen sie nutzen. Eigene B2B-/VUID-Kennzeichnung
  im Kundenstamm — **ERLEDIGT (Rev. 5):** Migration `0004_kunden_vuid`
  (`vuid`-Feld), normalisiert bei Anlage/Aenderung, Suche per `?vuid=`,
  B2B-Badge in der Kundenliste, Formularfeld "USt-IdNr. (B2B)".
  Tests in `test/kasse.test.ts` (+1) und `test/kunden.test.ts` (+1).
- 1.9 Basis-Tagesabschluss: Summen je Zahlungsart, Vorgangsliste.
  — **ERLEDIGT (Rev. 4):** `holeTagesabschluss` (Service) + Route
  `GET /api/kasse/tagesabschluss?von=&bis=` (Default: heute): Summen je
  Zahlungsart (BAR/EC/UEBERWEISUNG/SONSTIG — Anzahl + Brutto-Summe
  der abgeschlossenen Vorgänge), Gesamt (Netto/USt/Brutto/Anzahl) sowie
  Abbruch-/Storno-Kennzahlen. Zeitraum ueber das Finalisierungs-Datum.
  UI: "Tagesabschluss (heute)"-Karte in der Kassenmaske. Tests in
  `test/kasse.test.ts` (+2).

## Phase 2 — TSE-Integration

- 2.1 `TSEService`-Schnittstelle (init, status, start, update, finalize,
  cancel, Signatur, Seriennummern, Ausfall) + Zustandsmaschine des
  KassenVorgangs, persistiert in der DB. Hardware-TSE am Server per USB —
  die Kasse arbeitet ohne Internet. — **ERLEDIGT (Stand Rev. 3):**
  `src/modules/kasse/tse/types.ts` (Schnittstelle), Zustandsmaschine in
  `kasse-service.ts` (OFFEN => TSE_GESTARTET => ABGESCHLOSSEN/ABGEBROCHEN),
  persistiert in `kasse_vorgang` + `kasse_tse_transaktion`.
- 2.2 Gerät einbinden (zertifizierte Hardware-TSE, z. B. Swissbit nach
  BSI-Liste); Signaturdaten unverändert speichern; Hersteller-Tests. —
  **TEILWEISE (Rev. 3):** `tse/swissbit.ts` (AXXIS-Middleware TCP-Client,
  Commands A/B/C/D/E/F/G/H/I) + `tse/stub.ts` (Dev/Test, deterministisch,
  `zertifiziert=false`). Offen: Physisches Gerät anbindung + Hersteller-Tests.
- 2.3 Neustart-Wiederherstellung offener Transaktionen + Idempotenz
  (Vorgangs-UUID), „keine Zahlung abgeschlossen ohne TSE-Abschluss". —
  **ERLEDIGT (Rev. 3):** `stelleTseWiederHer` (beim Modulstart), UUID pro
  Vorgang, Fehlerpfad: TSE-Fehler => Vorgang TSE_GESTARTET, keine
  abgeschlossene Zahlung (Tests in `test/kasse.test.ts`).
- 2.4 Beleg-TSE-Felder nach § 6 KassenSichV (Transaktionsnummer,
  Prüfwert, Signaturzähler, System-/TSE-Seriennummern).
  — **ERLEDIGT (Rev. 4):** `baueKassenbelegPdf` liest die TSE-Daten aus
  `kasse_tse_transaktion` (Transaktionsnummer, Signaturzähler, Signatur
  gekuerzt, TSE-Seriennummer, Anbieter) + `kasse_seriennummer`-Einstellung
  und druckt sie als "Technische Sicherheitseinrichtung"-Block auf den
  Beleg. Bei der Stub-TSE deterministisch (nicht zertifiziert, honest
  ausgewiesen); bei echter Hardware-TSE die echte Signatur.
- 2.5 Ausfallbetrieb: Ausfallbeginn/-ende + betroffene Vorgänge
  dokumentieren (BMF-Vorgaben).
  — **ERLEDIGT (Rev. 5, Phase 2.5):** `holeAusfallReport` listet alle
  Vorgaenge mit unvollstaendiger TSE + Live-Status. Zusaetzlich dedication
  Ausfall-Zeitraum: Tabelle `kasse_ausfall` (Migration 0004) mit
  automatischer Erfassung — ein TSE-Fehler (Verkauf-Finalisierung / Storno)
  oeffnet einen Zeitraum (`oeffneTseAusfall`), der naechste erfolgreiche
  TSE-Vorgang schliesst ihn und zaehlt die betroffenen Vorgaenge
  (`schliesseTseAusfall`). Route `GET /api/kasse/ausfall/zeiträume` +
  Anzeige in der Kassenmaske. Tests in `test/kasse.test.ts`.
- 2.6 Serverumzug (DGX Spark): USB-TSE-Gerät mitziehen bzw. neu
  registrieren; Kassenlogik und abgeschlossene Buchungen bleiben
  unverändert; Seriennummern-Zuordnung bleibt erhalten.

## Phase 3 — Storno, Rückerstattung, Kassensturz

- 3.1 Storno + Korrekturbuchung als neue Vorgänge (kein Löschen).
  — **ERLEDIGT (Rev. 4):** `storniereKassenVorgang` (Vollstorno): neuer
  STORNIERT-Vorgang mit `storniert_von_vorgang_id`-Bezug + negativen
  Positionen/Zahlungen/Summen; Ursprung bleibt ABGESCHLOSSEN (GoBD).
  Umkehrungen: Lager-Consumer bucht bei `storno: true` EINGANG (Bestand
  zurück), negative kanonische Zahlung mindert den Bargeldbestand,
  Rechnungsbezug kehrt via negativer Zuordnung um. Route
  `POST /api/kasse/vorgang/:id/stornieren`. Doppelstorno => 409.
  — **ERLEDIGT (Rev. 5, Phase 3.1):** Der Storno (Voll + Teil) bekommt jetzt
  eine EIGENE, signierte TSE-Transaktion (`kasse_tse_transaktion`: Start A =>
  Abschluss C => Signatur, ProcessData `Beleg^<negativ>...`). Strikte
  KassenSichV: der Storno gilt erst mit Signatur als gebucht — ein TSE-Fehler
  rollt die gesamte Storno-Transaktion zurueck (Endpunkt => 502). Tests in
  `test/kasse.test.ts`.
- 3.2 Teilrückerstattung.
  — **ERLEDIGT (Rev. 4):** `POST .../stornieren` mit optionalem `betrag`
  (< brutto) => Teilrückstattung als eine Position "Teilrückstattung"
  (ohne Artikelbezug) + negative Zahlung; USt-Anteil über 19% genähert
  (im Audit vermerkt). Tests in `test/kasse.test.ts`.
- 3.3 Kassensturz: gezählter Bargeldbestand vs. rechnerischer Bestand,
  Differenz dokumentiert.
  — **ERLEDIGT (Rev. 4):** Migration `0003_kasse_kassensturz` (Tabelle
  `kassensturz`); `holeKassenstand` (rechnerischer Stand = Bargeld-
  Zahlungen `importlauf='KASSE'`), `legeKassensturzAn` (Differenz =
  gezählt − rechnerisch), `listeKassenstuerze`. Routen
  `GET/POST /api/kasse/kassensturz`. UI: Kassensturz-Karte in der
  Kassenmaske (Stand + Erfassen + Historie). Tests in `test/kasse.test.ts`.

## Phase 4 — Export & Meldedaten

- 4.1 DSFinV-K-Export (aktuelle Version, an offizieller Spezifikation
  validiert, kein frei erfundenes Format).
  — **ERLEDIGT (erster Schliff, Rev. 4):** `src/modules/kasse/dsfinv.ts`
  (`baueDsfinvExport`) erzeugt eine XLSX-Datei (exceljs) mit den
  DSFinV-K-Blaettern nach der offiziellen BZSt-Spezifikation (v2.3/2.4,
  gueltig fuer Aufzeichnungen bis Jahresende 2028): Bonkopf, Bonkopf_USt,
  Bonkopf_Zahlarten, Bon_Referenzen, Bonpos, Bonpos_USt,
  TSE_Transaktionen, Stamm_Kassen/TSE/Orte/USt, Z_Zahlart/Z_GV_Typ/
  Z_Waehrungen — alle mit den exakten Spaltennamen (Z_KASSE_ID,
  Z_ERSTELLUNG, Z_NR, BON_ID, BON_TYP, BON_STORNO, UST_SCHLUESSEL, …).
  Route `GET /api/kasse/dsfinvk?von=&bis=` (XLSX-Download). UI:
  "DSFinV-K-Export (Monat)"-Button in der Kassenmaske. Die offizielle
  Spezifikation (BZSt-Download) wurde als Struktur-Referenz dekodiert;
  freie Erfindung entfaellt. Tests in `test/kasse.test.ts`.
- 4.2 Exportdialog: Zeitraum, Datenbestand prüfen, Export, Protokoll.
  — **ERLEDIGT (Rev. 5):** vollwertiger Dialog in der Kassenmaske: freier
  Zeitraum (von/bis), "Datenbestand prüfen" via `GET /api/kasse/dsfinvk/bestand`
  (`holeDsfinvBestand`: Anzahl abgeschlossener Vorgänge + Summe, TSE-Abdeckung
  `tseVollstaendig`, Ausfall-Fälle, Storni), XLSX-Export mit Audit-Protokoll
  (`DSFINVK_EXPORT`-Eintrag bei jedem Export). Tests in `test/kasse.test.ts`.
- 4.3 ELSTER-Meldedaten (§ 146a Abs. 4 AO): Systemart, Anzahl Systeme,
  Seriennummern, TSE-Art, Anschaffung/Außerbetriebnahme — als Datblatt,
  keine automatische Übermittlung.
  — **ERLEDIGT (Rev. 5):** `holeElsterMeldedaten` liefert Systemart,
  Anzahl Systeme, Kassen-Seriennummer (`kasse_seriennummer`), TSE-Anbieter
  + -Seriennummer (aus der letzten TSE-Transaktion) + Zertifizierungs-
  status. Route `GET /api/kasse/elster-meldedaten`. UI: ELSTER-Karte in
  der Kassenmaske (Datblatt-Ansicht). Anschaffung/Außerbetriebnahme als
  eigene Felder — **ERLEDIGT (Rev. 5):** Einstellungen
  `kasse_anschaffung_datum`/`kasse_ausserbetriebnahme_datum`, liefert sie
  als eigene Felder im Datblatt + Eingabefelder in "Kasse & TSE".
  Tests in `test/kasse.test.ts`.

## Phase 5 — Härtung & Produktivsetzung

- 5.1 Die 18 Testfälle des Handouts vollständig durchlaufen (inkl.
  TSE-Ausfall, Neustart während Transaktion, zwei gleichzeitige Benutzer,
  Serverumzug-Simulation) plus EC-Terminal-Abbruch/Offline und
  Hardware-TSE-Ausfall.
  — **ERLEDIGT (Rev. 5, software-seitig):** Die Test-Suite deckt ab:
  Normalverkauf+TSE, TSE-Fehler, Neustart-Wiederherstellung,
  Storno/Teilrueckerstattung, Kassensturz, Tagesabschluss, EC-Verkauf/
  Zahlung/Offline, Rechnungszahlung, Backup/Restore, Ausfallbetrieb,
  DSFinV-K, ELSTER, **zwei gleichzeitige Benutzer (Lasttest: parallele
  Finalisierung => beide OK, eindeutige TSE-Nummern)**, **Serverumzug-
  Simulation (`test/serverumzug.test.ts`: WAL-Checkpoint + Datei-Kopie,
  Restore, Daten intact + Kasse funktioniert weiter)**. Gesamtsuite 221.
  Offen nur fuer Hardware: echte Hardware-TSE (Swissbit) + echtes
  EC-Terminal (Geraetename/Protokoll).
- 5.2 Backup/Wiederherstellung mit SQLite-kompatibler Methode (WAL).
  — **ERLEDIGT (Rev. 4):** `scripts/backup.ps1` (WAL-Checkpoint TRUNCATE
  vor der Kopie; Postgres: pg_dump --clean --if-exists idempotent) +
  `scripts/restore.ps1` (Postgres in Ziel-DB fuer Restore-Test, SQLite
  Dateikopie). `BACKUP_DIR`/`erinnerung_backup_tage` + Hinwise-Pruefung.
- 5.3 Go-Live-Checkliste + Verfahrensdokumentation (ggf. vereinfacht).
  — **ERLEDIGT (Rev. 4):** `docs/KASSENSYSTEM-GOLIVE.md` — vereinfachte
  Verfahrensdokumentation + Go-Live-Checkliste (Hardware/TSE, Migration,
  Funktionstest, Backup, Rechtliches) + bekannte Einschraenkungen.

## Querschnittsregeln

- Eine Quelle der Wahrheit (`zahlung`-Tabelle), keine Doppelbuchung.
- Jede Zahlung trägt eine eindeutige Referenz (Vorgangs-UUID +
  Terminal-Referenz) — Dedup überall, auch gegen den Bank-Import.
- Abgeschlossene Vorgänge werden nicht gelöscht, nur storniert/korrigiert.
- Kassenlogik, Buchhaltung und TSE sauber getrennt (Modul-Vertrag + Events).
- Jeder Schritt: Test + Doku + Commit; keine Provider-API ohne Doku-Check.