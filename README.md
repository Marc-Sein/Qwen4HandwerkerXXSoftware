# Qwen4HandwerkerXXSoftware

Selbstgebaute Handwerker-Software (â€žHandwerksPro") â€” theoretisches Design,
Wartungs- & Erweiterungsplan **und** die Umsetzung als modularer Monolith.

## Kernidee

**Terminkalender als Startbildschirm** â†’ vom Termin aus in den
**Rechnungsmodus** wechseln (Kundenname/Adresse werden automatisch in den
Firmenbriefkopf Ã¼bernommen) â†’ der Handwerker schreibt die Rechnung und druckt
sie â†’ die **Buchhaltung arbeitet automatisch** (Kontoauszug-Abgleich, Mahnung
nach 1 Monat direkt aus dem Drucker, Dashboard).

## Inhalt

- `HandwerkerSoftware_Plan.md` â€” der vollstÃ¤ndige Plan (Version 2.0):
  Vision & Arbeitsfluss, Modulararchitektur (Kernel + austauschbare Module),
  Kernmodule (Kalender mit Ampelsystem, Rechnungsmodus, GoBD-feste
  Nummerierung, Buchhaltung â€žWer hat bezahlt?", Dashboard, Mahnwesen),
  KI-Assistent & E-Mail-Assistent, Schwierigkeits-Ranking, Bauphasen,
  Wartungsplan, Roadmap, Risiken, Checkliste, Umsetzungsstand (Kap. 15).
- `docs/ENTWICKLUNG.md` â€” Entwicklungsdoku: Setup, Architektur, Modul-Vertrag,
  API-Ãœberblick, NAS-Deployment, Wartung.
- `CHANGELOG.md` â€” VersionsHistorie (semantische Versionierung).

## Umsetzungsstand

**Phase 1â€“9 sind implementiert** (Stand 22.12.2026, Version 0.14.0):
- Phase 1 â€žGrundsystem": Kernel mit DB-Abstraktion (SQLite fÃ¼r
  Entwicklung/Tests, PostgreSQL fÃ¼r das NAS), versionierten Migrationen,
  Argon2id-Auth mit server-seitigen Sitzungen und Rollen (ADMIN/NUR_LESEN),
  Audit-Log (append-only), Event-Bus mit Transactional-Outbox,
  Nummern-Service und Firmendaten/Einstellungen â€” plus das Modul â€žKunden".
- Phase 2 â€žKalender": Termine mit KundenverknÃ¼pfung, Zeitbereichs-Abfragen,
  ereignisgesteuertes Ampelsystem (ROT => GELB => GRUEN; Farbe nie von Hand â€”
  Plan Kap. 4.1).
- Phase 3 â€žRechnungssystem": Entwurf vom Termin aus (Kunde vorbelegt),
  Positionen mit serverseitigen Live-Summen, Finalisierung mit transaktionssicherer
  Nummer (Kernel-Nummern-Service), eingefrorenen Kunde/Firma-Snapshots (GoBD)
  und `RechnungFinalisiert`-Event an das Ampelsystem; finalisierte Rechnungen
  sind nicht editierbar.
- Phase 4 â€žBuchhaltung": Kontoauszug-CSV-Import (Header-Erkennung, deutsche
   und US-BetrÃ¤ge), m:n-ZahlungsZuordnung mit Abgleich-Engine (Rechnungsnummer
   im Zweck => automatisch; Betragsgleichheit => Vorschlag mit
   BestÃ¤tigung), Zahlungsstatus-Pflege, Modus â€žWer hat bezahlt?",
   `ZahlungZugeordnet`-Event fÃ¤rbt Termine gruen.
- Phase 5 â€žDashboard": FinanzÃ¼bersicht als ein Aggregat-Endpoint (KPIs,
   Ã¼berfÃ¤llige Rechnungen, offene Buchungen, Kunden-Salden), rein lesend.
- Phase 6 â€žMahnwesen": 1-Monats-Regel als Scan, MahnvorschlÃ¤ge mit
   Textvorlagen (Mensch bestÃ¤tigt), Mahnstufen 1â€“3, Zahlung beendet die
   Mahnung, Druckwarteschlange als Ãœbergabe an das Druck-Modul.
- Phase 7 â€žSteuer- & Export": CSV-Export fÃ¼r den Steuerberater (USt-
   Zusammenfassung + Rechnungsdetail, DATEV-fÃ¤hig), ZUGFeRD/Factur-X-XML
   nach EN16931 je finalisierter Rechnung, rechtliche PrÃ¼fung gegen Â§ 14 UStG.
- PDF-Druck: Rechnungen und Mahnungen als PDF (pdfkit), austauschbares
   Druckziel-Interface, Consumer fÃ¼r die Druckwarteschlange mit Retry.
   Echter Netzwerkdrucker und ZUGFeRD-Einbettung in PDF/A-3 offen.
- PWA-Frontend im Apple-Stil (Blau/Orange): helle Sidebar mit gruppielter
  Navigation, Dark-Mode (System-Präferenz oder Schalter, lokal gespeichert),
  Skeleton-Loading und sanfte View-Übergänge, mobil Drawer-Navigation,
  installierbar ueber Service-Worker-Shell. Termine als echte Kalender-App
  (Monatsraster, Ampel-Chips, Tagesdetails, Drag & Drop verschiebt Termine,
  Zeit-Raster in Woche/Tag, Klick auf freie Zeit = anlegen, Suche, ICS-Export,
  Rechnungs-Verknüpfung je Termin. CalDAV-Sync mit Synology Calendar). Kunden: links Anlegen + Livesuche,
  rechts aufklappbare Zeilen mit VIP-Herz, drei internen Bemerkungsfeldern
  und Buchhalter-Infos (Umsatz/Bezahlt/Offen). E-Mail-Board in drei
  Kategorien (Werbung/Kunden/Buchhaltung) mit Antwort-Entwuerfen.
  Dashboard mit Heute-Block; KI-Assistent als Chat mit Tool-Nachweis.
- Konfigurationszentrale "Einstellungen": Firmendaten, Drucker & NAS,
   E-Mail-Hosts, KI-Provider (Base-URL/Modell) und Erinnerungs-Loop
   (Rechnungsluecke-Warnung, Auto-Mahnung, Zuordnungs- und Backup-Warnung);
   Hinweise werden live berechnet (/api/hinweise). Passwoerter/Keys bleiben
   in .env.
- Phase 8 â€žKI-Assistent": steckbarer LLM-Provider (Cloud-API oder lokales
   Ollama; Stub ohne Konfiguration), Agent-Schleife nur Ã¼ber Kernel-Tools
   (Termine anlegen, Rechnungen abfragen, Zahlungen vorschlagen, Dashboard
   fragen); Audit-Log mit Akteur â€žKI"; menschliche BestÃ¤tigung bleibt Pflicht.
- Phase 9 â€žE-Mail-Assistent": IMAP-Quelle und SMTP-Absender als
   austauschbare Interfaces (imapflow/nodemailer, Stub ohne Konfiguration);
   eingehende Mails landen regelbasiert in
    Werbung/Kunden/Buchhaltung; Zahlungsmails werden als Buchung uebernommen;
    Steuerberater- und Kunden-Mails erhalten vorbereitete Antwort-Entwuerfe.
94 Tests laufen ohne externe Dienste.

Betrieb: Der Docker-Compose-Stack (app + PostgreSQL + nginx) ist auf der
Entwicklungsmaschine gebaut und getestet â€” kompletter Arbeitsfluss inklusive
Ampelsystem gegen echtes PostgreSQL verifiziert.

Noch offen: echter Netzwerkdrucker, ZUGFeRD-Einbettung in PDF/A-3,
E-Rechnungs-Empfang, NAS-Deployment. Details und ehrliche
Limits: `CHANGELOG.md` und `docs/ENTWICKLUNG.md` (Kap. 7 & 9).

## Schnellstart (Entwicklung)

```bash
npm install
Copy-Item .env.example .env       # optional anpassen
npm run migrate
npm run seed -- --name admin --pass DEINPASSWORT
npm run dev                       # http://localhost:3000
npm test                          # Testsuite (ohne Docker/Postgres)
```

## Betrieb (Zielplattform)

**Synology NAS** (Docker/Container Manager): `docker-compose.yml` (app + db +
proxy) liegt bereit; Zugriff von Windows & Android Ã¼ber LAN und Internet
(PWA folgt). Eine einzige Quelle der Wahrheit auf dem NAS. Secrets in `.env`
bzw. NAS-Secrets â€” nie im Repo.

Backup: `scripts/backup.ps1` (pg_dump/SQLite-Kopie in `BACKUP_DIR`) und
`scripts/restore.ps1` (inkl. Restore-Test in eine Testdatenbank) sind lokal
fertig und verifiziert; auf dem NAS zeigt `BACKUP_DIR` spÃ¤ter auf das
Hyper-Backup-Ziel bzw. einen Zweit-NAS-Share.

Erstellt: 22.12.2026 â€” laufend aktualisiert.
