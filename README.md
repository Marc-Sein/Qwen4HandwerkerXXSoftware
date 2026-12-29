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
- docs/KASSENSYSTEM-GOLIVE.md — Betriebshandbuch Kassensystem (Go-Live).
- CHANGELOG.md — VersionsHistorie (semantische Versionierung).

Erledigte Pläne (Kalender, Kassensystem-Design, Rechnungs-Editor,
Archiv-Import, Review-Memos) sind entfernt — git-Historie bleibt der
Archiv; die CHANGELOG führt die Entscheidungen weiter.

## Umsetzungsstand

**Phase 1–9 implementiert + Ausbaustufen** (Stand 29.12.2026, Version 1.0.0):
- Phase 1 „Grundsystem": Kernel mit DB-Abstraktion (SQLite für
  Entwicklung/Tests, PostgreSQL für das NAS), versionierten Migrationen,
  Argon2id-Auth mit server-seitigen Sitzungen und Rollen (ADMIN/NUR_LESEN),
  Audit-Log (append-only), Event-Bus mit Transactional-Outbox,
  Nummern-Service und Firmendaten/Einstellungen — plus das Modul „Kunden".
- Phase 2 „Kalender": Termine mit Kundenverknüpfung, Zeitbereichs-Abfragen,
  ereignisgesteuertes Ampelsystem (ROT => GELB => GRUEN; Farbe nie von Hand —
  Plan Kap. 4.1).
- Phase 3 „Rechnungssystem": Entwurf vom Termin aus (Kunde vorbelegt),
  Positionen mit serverseitigen Live-Summen, Finalisierung mit transaktionssicherer
  Nummer (Kernel-Nummern-Service), eingefrorenen Kunde/Firma-Snapshots (GoBD)
  und `RechnungFinalisiert`-Event an das Ampelsystem; finalisierte Rechnungen
  sind nicht editierbar. Seit 0.16.0: Angebote laufen im selben Modul über
  dasselbe Schreibblatt (eigene Nummerierung mit eigenem Präfix, Entschluss
  Angenommen/Abgelehnt nach dem Finalisieren, Umwandlung in einen neuen
  Rechnungsentwurf); gebuchte Arbeitszeiten aus der Zeiterfassung lassen sich
  per `zeitUEbernahme` in Rechnung oder Angebot übernehmen (Stundensatz aus
  den Einstellungen).
- Phase 4 „Buchhaltung": Kontoauszug-CSV-Import (Header-Erkennung, deutsche
   und US-Beträge), m:n-ZahlungsZuordnung mit Abgleich-Engine (Rechnungsnummer
   im Zweck => automatisch; Betragsgleichheit => Vorschlag mit
   Bestätigung), Zahlungsstatus-Pflege, Modus „Wer hat bezahlt?",
   `ZahlungZugeordnet`-Event färbt Termine gruen. Seit 0.16.0 zusätzlich
   Bank-Direktanbindung ueber FinTS/HBCI (PinTan-Verfahren):
   `GET /api/buchhaltung/bank/status` und `POST /api/buchhaltung/bank-import`
   (Default: letzte 30 Tage); der CSV-Import bleibt unverändert. Ehrliches
   Limit: Banken mit TAN-Medium koennen einen TanRequiredError werfen —
   der Import meldet das ehrlich statt zu erfinden.
- Phase 5 „Dashboard": Finanzübersicht als ein Aggregat-Endpoint (KPIs,
   überfällige Rechnungen, offene Buchungen, Kunden-Salden), rein lesend.
- Phase 6 „Mahnwesen": 1-Monats-Regel als Scan, Mahnvorschläge mit
   Textvorlagen (Mensch bestätigt), Mahnstufen 1–3, Zahlung beendet die
   Mahnung, Druckwarteschlange als Übergabe an das Druck-Modul.
- Phase 7 „Steuer- & Export": CSV-Export für den Steuerberater (USt-
   Zusammenfassung + Rechnungsdetail, DATEV-fähig), ZUGFeRD/Factur-X-XML
   nach EN16931 je finalisierter Rechnung, rechtliche Prüfung gegen § 14 UStG.
- PDF-Druck: Rechnungen und Mahnungen als PDF (pdfkit), austauschbares
   Druckziel-Interface, Consumer für die Druckwarteschlange mit Retry.
   Echter Netzwerkdrucker und ZUGFeRD-Einbettung in PDF/A-3 offen.
- PWA-Frontend im Apple-Stil (Blau/Orange): helle Sidebar mit gruppielter
  Navigation, Dark-Mode (System-Pr�ferenz oder Schalter, lokal gespeichert),
  Skeleton-Loading und sanfte View-�berg�nge, mobil Drawer-Navigation,
  installierbar ueber Service-Worker-Shell. Termine als echte Kalender-App
  (Monatsraster, Ampel-Chips, Tagesdetails, Drag & Drop verschiebt Termine,
  Zeit-Raster in Woche/Tag, Klick auf freie Zeit = anlegen, Suche, ICS-Export,
  Rechnungs-Verkn�pfung je Termin. CalDAV-Sync mit Synology Calendar). Kunden: links Anlegen + Livesuche,
  rechts aufklappbare Zeilen mit VIP-Herz, drei internen Bemerkungsfeldern
  und Buchhalter-Infos (Umsatz/Bezahlt/Offen). E-Mail-Board in drei
  Kategorien (Werbung/Kunden/Buchhaltung) mit Antwort-Entwuerfen.
  Dashboard mit Heute-Block; KI-Assistent als Chat mit Tool-Nachweis.
- Konfigurationszentrale "Einstellungen": Firmendaten, Drucker & NAS,
   E-Mail-Hosts, KI-Provider (Base-URL/Modell), Bank-Direktanbindung
   (FinTS-URL/BLZ/Benutzer/PIN) und Rechnung & Angebote (Präfixe,
   Stundensatz, USt-Satz, Zahlungsziel) sowie Erinnerungs-Loop
   (Rechnungsluecke-Warnung, Auto-Mahnung, Zuordnungs- und Backup-Warnung);
   Hinweise werden live berechnet (/api/hinweise). Passwoerter/Keys bleiben
   in .env (oder in den Einstellungen, wie bei Mail/KI/Bank).
- Phase 8 „KI-Assistent": steckbarer LLM-Provider (Cloud-API oder lokales
   Ollama; Stub ohne Konfiguration), Agent-Schleife nur über Kernel-Tools
   (Termine anlegen, Rechnungen abfragen, Zahlungen vorschlagen, Dashboard
   fragen); Audit-Log mit Akteur „KI"; menschliche Bestätigung bleibt Pflicht.
- Phase 9 „E-Mail-Assistent": IMAP-Quelle und SMTP-Absender als
   austauschbare Interfaces (imapflow/nodemailer, Stub ohne Konfiguration);
   eingehende Mails landen regelbasiert in KUNDE/WERBUNG/BUCHHALTUNG/SONSTIGES
    (Filter-Kette mit Buchhaltungs-Whitelist); Zahlungsmails werden
    gekennzeichnet, nicht mehr automatisch gebucht; Steuerberater- und
    Kunden-Mails erhalten vorbereitete Antwort-Entwuerfe.
222 Tests laufen ohne externe Dienste.

Betrieb: Der Docker-Compose-Stack (app + PostgreSQL + nginx) ist auf der
Entwicklungsmaschine gebaut und getestet — kompletter Arbeitsfluss inklusive
Ampelsystem gegen echtes PostgreSQL verifiziert.

Noch offen: Deployment auf den Laptop (Zielplattform 1.0), LAN-/VPN-Test,
strenge PDF/A-3-Validierung (veraPDF), KI-Klassifikation fuer E-Mails,
Steuerberater-Modus (WIP fuer die Zukunft), Sprachnotizen (wird nachgeliefert
— Hardware noch verschluesselt). Details und ehrliche Limits:
`CHANGELOG.md`, `docs/ENTWICKLUNG.md` (Kap. 7 & 9) und
`docs/VERFAHRENSDOKUMENTATION.md`.

## Schnellstart (Entwicklung)

```bash
npm install
Copy-Item .env.example .env       # optional anpassen
npm run migrate
npm run seed -- --name admin --pass DEINPASSWORT
npm run dev                       # http://localhost:3000
npm test                          # Testsuite (ohne Docker/Postgres)
```

## Betrieb (Zielplattform Version 1.0)

**Laptop + NAS** (Nutzer-Entscheidung 29.12.2026): Der Laptop betreibt die
Software (App-Server + SQL-Datenbank; Docker Compose optional, im Repo
vorbereitet); das NAS ist Dateiablage (Archiv, PDFs, Backups). Zugriff von
Windows & Android ueber LAN und Internet per PWA. Eine einzige Quelle der
Wahrheit auf dem Laptop. Secrets in `.env` — nie im Repo.

Backup: `scripts/backup.ps1` (pg_dump/SQLite-Kopie; `BACKUP_DIR` zeigt auf
den NAS-Share) und `scripts/restore.ps1` (inkl. Restore-Test in eine
Testdatenbank) sind lokal fertig und verifiziert; dokumentiert in
`docs/VERFAHRENSDOKUMENTATION.md` (Kap. 5).

Erstellt: 22.12.2026 — laufend aktualisiert.
