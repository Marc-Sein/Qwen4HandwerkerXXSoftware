# Verfahrensdokumentation HandwerksPro (GoBD)

Stand: 31.12.2026 — Software-Version 1.4.0
Geltungsbereich: selbst gehostete Handwerker-Software „HandwerksPro"
(modularer Monolith: Kernel + austauschbare Module).

## 1. Systembeschreibung

**Zielplattform Version 1.0 (Nutzer-Entscheidung 29.12.2026):**
- **Laptop (Rechner):** App-Server (Node.js/TypeScript, Fastify) und
  SQL-Datenbank (PostgreSQL in Produktion, SQLite für Entwicklung/Tests).
- **NAS (Dateiablage):** Archiv (finalisierte Belege), erzeugte PDFs und
  Backups — passive, große Daten, sauber vom Rechner getrennt.
- Zugriff von Windows & Android über LAN (und optional Internet/VPN) per
  Browser (PWA). Alle Geräte sind nur Clients — eine einzige Quelle der
  Wahrheit auf dem Laptop.

**Module:** Kernel (Auth, DB/Abstraktion, Migrationen, Audit-Log,
Event-Bus mit Transactional-Outbox, Nummern-Service, Einstellungen/
Firmendaten) plus Fachmodule: Kunden, Kalender (Ampelsystem), Rechnung
(+ Angebote, Gutschriften), Buchhaltung (CSV/CAMT, Zahlungs-Zuordnung m:n),
Kassenbuch, Dashboard, Mahnwesen, Druck (PDF), Export (CSV/DATEV/ZUGFeRD),
KI-Assistent, E-Mail-Assistent, Notizen, Kontakte, Lager, Kasse.

## 2. Erfassung, Änderung, Löschung (GoBD-Kern)

- **Erfassung:** Termine, Kunden, Rechnungen/Angebote und Zahlungen werden
  im Browser erfasst; jede Aktion landet im Audit-Log (wer, wann, was).
- **Finalisierung einer Rechnung:** verleiht im **selben
  DB-Transaktionsschritt** (mit Zeilen-Sperre) die fortlaufende Nummer und
  friert Kunde-/Firmendaten als **Snapshots** ein. Eine finalisierte
  Rechnung wird weder gelöscht noch editiert.
- **Korrekturen:** laufen ausschließlich über **Gutschriften/Korrektur-
  rechnungen** (VOLL/TEIL) mit Bezug auf die Originalnummer; Status
  STORNIERT/KORRIGIERT; die offene Summe bleibt überall konsistent.
- **Nummernvergabe:** je Jahr ein eigener Nummernkreis
  (`nummern_kontingent`), `UNIQUE`-Constraint auf der Nummer, Vergabe
  transaktionssicher; Jahreswechsel-Nummernkontrolle
  (`GET /api/nummern/kontrolle`) prüft Kontingente, Format und Doppel-
  Nummern quer durch Rechnung/Angebot.
- **Kontoauszüge:** Importe sind **append-only** (niemals editiert);
  Korrekturen nur über neue Zuordnungen/Buchungen.
- **Eingangsbelege (E-Rechnungen, Mails):** Original unverändert
  gespeichert (GoBD), erkannte Felder nur als Vorschlag sichtbar.

## 3. Nachvollziehbarkeit (Audit & Events)

- **Audit-Log:** append-only (Application-Ebene ohne UPDATE/DELETE); erfasst
  Erstellungs-, Änderungs-, Zuordnungs-, Druck- und Versand-Ereignisse.
- **KI-Aktionen:** Akteur „KI" plus der bestätigende Mensch
  (`ki_aktion`, `GET /api/ki/audit`); KI schlägt nur über Kernel-Tools vor,
  finalisiert keine Rechnung und löscht keine finalen Datensätze.
- **Event-Bus mit Transactional-Outbox:** fachliche Änderung und Event
  werden im selben Transaktionsschritt geschrieben; ein Hintergrundprozess
  stellt zuverlässig zu (keine „Rechnung gelb, Kalender rot"-Lücken).
  Ereignisse: `RechnungFinalisiert`, `ZahlungZugeordnet`,
  `RechnungUeberfaellig`, `TerminAbgeschlossen`, `ERechnungEmpfangen`.

## 4. Internes Kontrollsystem (IKS)

- **Vier-Augen-Prinzip (bewusst):** Rechnung finalisieren bleibt
  Menschensache; Zahlungsabgleich ist Vorschlag + Menschenbestätigung
  (erst die Bestätigung färbt den Termin grün); die erste Mahnung bestätigt
  der Mensch; KI-Zahlungsvorschläge brauchen menschliche Bestätigung.
- **Plausibilitätsprüfungen:** Hinweise-Modul (`/api/hinweise`) berechnet
  live Rechnungslücken-Warnungen, Zuordnungs- und Backup-Warnungen;
  Jahreswechsel-Nummernkontrolle; § 14 UStG-Prüfung vor dem Druck.
- **Zwei-Engine-Parität:** SQLite und PostgreSQL werden gegen die gleiche
  Testsuite gefahren (222 Tests), sodass die Produktiv-DB nicht als erste
  echte Plattform fungiert.
- **Kassenbuch:** Barzahlungen schreiben in die gemeinsame `zahlung`-
  Tabelle (`quelle='KASSE'`) — eine Quelle der Wahrheit für Dashboard,
  EÜR-Export und Zahlungs-Zuordnung; Löschen nur ohne bestätigte Zuordnung.

## 5. Backup & Wiederherstellung (dokumentiert)

- **Tägliche Sicherung:** `scripts/backup.ps1` (pg_dump bzw. SQLite-Kopie,
  Aufbewahrungsfristen konfigurierbar); `BACKUP_DIR` zeigt auf den
  NAS-Share.
- **Restore:** `scripts/restore.ps1` (idempotent); Restore-Test in eine
  Ziel-DB via `-ZielDb` verifiziert — der dokumentierte Restore-Test ist
  Bestandteil dieser Verfahrensdokumentation.
- **Zweite Ebene (NAS-Aufgabe):** Hyper Backup / versionierte Freigaben /
  Offsite-Kopie; Aufbewahrung finalisierter Rechnungen grundsätzlich
  8 Jahre (GoBD).
- **Wartungsrhythmus:** siehe Plan Kap. 9 (wöchentlich Backup-Erfolg,
  monatlich Update-Fenster mit Backup+Staging, quartalsweise Restore-Test).

## 6. Zugriff & Berechtigungen

- Login mit Argon2id-Hash, server-seitige Sessions; Rollen ADMIN und
  NUR_LESEN (lesende Benutzer können keine Schreibpfade ausführen).
- Secrets (DB-Passwort, Mail-/KI-/Bank-Zugangsdaten) in `.env` bzw. den
  Einstellungen — nicht im Repo; eigener Mail-App-Account empfohlen.
- Bewusst vertagt (Prototyp-Niveau): 2FA, Rate-Limiting,
  Sicherheitshärtung der E-Mail-/KI-Module (untrusted Inhalte, Allowlists).

## 7. Ehrliche Grenzen

- GoBD-gerecht **konzipiert**; eine garantierte Finanzamt-Anerkennung lässt
  sich nicht allein durch den Code versprechen.
- Strenge PDF/A-3-Validierung (veraPDF) steht aus — Schrift-Einbettung ist
  erledigt (PDF/A-3-Vorstufe).
- E-Mail-Zahlungen werden nicht mehr automatisch gebucht (Produktent-
  scheidung): nur Bankauszug-Import und Kassenbuch erzeugen Zahlungen;
  Zahlungsmails sind als `ZAHLUNG_ERKENNT` gekennzeichnet und für die
  manuelle Zuordnung sichtbar.
- Steuerberater-Modus mit Autonomie-Stufen: WIP für die Zukunft.
- Sprachnotizen-Modul: gestrichen, wird nachgeliefert, sobald die
  Honor-Hardware (aktuell verschlüsselt) verfügbar ist.