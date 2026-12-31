# Handwerker-Software — Theoretisches Design, Wartungs- & Erweiterungsplan

**Arbeitsname:** „HandwerksPro" (selbstgebaute Handwerker-Software)
**Status:** Theoretisches Konzept / Planungsdokument — **Version 2.0 (technisch korrigiert nach externer Review)**
**Datum:** 22.12.2026 (v2.0)
**Zielplattform (Version 1.0):** **Laptop** betreibt die Software inkl. SQL-Datenbank · **NAS** ist Dateiablage (Archiv, PDFs, Backups) — Nutzer-Entscheidung 29.12.2026 · Zugriff von Windows & Android über LAN und Internet

---

## 1. Vision & Ziel

Eine **selbst gehostete Handwerker-Software**, deren **erster Bildschirm der Terminkalender** ist. Vom Termin aus per Klick in den **Rechnungsmodus** zu wechseln: Kundenname und Adresse werden automatisch in den Firmenbriefkopf übernommen, der Handwerker schreibt die Rechnung und druckt sie. Die Software muss:

- **GoBD-/Finanzamt-fest** sein (eindeutige, unvererbare Rechnungsnummern, unveränderbare Aufbewahrung, 2026-konform),
- auf einem **Synology NAS** laufen (Docker),
- über **LAN und Internet** von **Windows und Android** per Browser erreichbar sein (PWA),
- ein **Ampelsystem im Kalender** haben: 🔴 rot (Termin offen) → 🟡 gelb (Rechnung geschrieben) → 🟢 grün (Kunde hat bezahlt),
- **einfachste, erweiterbare Buchhaltung** können: Kontoauszüge einscannen, mit Rechnungen abgleichen, Zahlungsstatus führen („Wer hat bezahlt?").
- ein **Dashboard** mit Finanzübersicht: Einnahmen/Ausgaben aus den Kontoauszügen, offene Rechnungen, Überfällige.
- **Buchhaltungsautomatik**: nach **1 Monat ohne Zahlung** automatisch eine **Mahnung** — die Mahnung kommt direkt aus dem Drucker.
- **modular** aufgebaut sein: einzelne Funktionen mühelos austauschen, zusätzliche Module einfach anschließen (Kapitel 3).
- **KI-gestützt** sein: ein LLM-Modul plant Termine (natürliche Sprache) und übernimmt die Buchhaltung; der Mensch gibt Termine weiterhin selbst ein und schreibt die Rechnungen.
- **E-Mail-KI**: eingehende Mails werden von der KI gelesen und vorbereitet — Eingangsrechnungen → Buchhaltung, Kundenanfragen → an den Menschen weitergeleitet, Werbung → archiviert; **Steuerberater-Wünsche bereitet die KI autonom vor und sendet**.

**Arbeitsfluss:** `Terminkalender → Rechnung → Buchhaltungsautomatik` (Zahlungsabgleich → Dashboard → Mahnwesen). Der Kalender ist der Einstieg; die Buchhaltung läuft im Hintergrund automatisch. Der **KI-Assistent** darf in beide Wege einsteigen — Termine per natürlicher Sprache planen, Buchhaltung übernehmen — ohne dass menschliche Eingabe und Rechnungsschreibung entfallen. Der **E-Mail-Assistent** ergänzt die Buchhaltung: eingehende Mails werden KI-gelesen, klassifiziert und geroutet; Steuerberater-Anfragen bereitet die KI autonom vor und sendet.

**Leitprinzip:** Eine einzige Quelle der Wahrheit auf dem NAS. Alle Geräte sind nur Browser-Clients — keine Synchronisation, keine Konflikte, keine App-Installation auf jedem Gerät. **Zuerst eine Software bauen, die ohne KI vollständig funktioniert** (Kalender, Rechnung, Zahlung, Archiv, Mahnwesen); die KI ist eine zusätzliche Bedien- und Automatisierungsschicht — die Software bleibt auch bei KI-Ausfall oder ohne lokales Modell nutzbar.

---

## 2. Systemübersicht (Architektur)

```
   Windows-PC / Tablet                 Android-Handy / Tablet
   (Browser, PWA)                      (Browser, PWA)
        │                                      │
        └──────────── LAN ──────┐   ┌──── Internet (HTTPS) ────┐
                                ▼   ▼
                   ┌────────────────────────────────┐
                   │   Laptop (App-Server)          │
                   │  ┌──────────────────────────┐  │
                   │  │ Reverse-Proxy (nginx)    │  │  ← HTTPS / Let's Encrypt
                   │  └───────────┬──────────────┘  │
                   │              ▼                 │
                   │  ┌──────────────────────────┐  │
                   │  │ App-Server (Backend +    │  │  ← Web-App, PDF-Erzeugung
                   │  │  Frontend, REST-API)     │  │
                   │  └───────────┬──────────────┘  │
                   │              ▼                 │
                   │  ┌──────────────────────────┐  │
                   │  │ SQL-Datenbank (Laptop)   │  │  ← Kunden, Termine, Rechnungen
                   │  └───────────┬──────────────┘  │
                   └──────────────┼─────────────────┘
                   ┌────────────────────────────────┐
                   │  NAS (Dateiablage)             │
                   │  Archiv · PDFs · Backups       │
                   └────────────────────────────────┘
```

**Begründung (Version 1.0, Nutzer-Entscheidung 29.12.2026):**
- **Laptop = Rechner:** App-Server und SQL-Datenbank laufen auf dem Laptop — eine Maschine, ein Zustand, kein Container-Overhead am Start.
- **NAS = Dateiablage:** Archiv (GoBD), erzeugte PDFs und Backups liegen auf dem NAS — große, passive Daten sauber vom Rechner getrennt.
- **PWA-Frontend**: identische Bedienung auf Windows und Android, installierbar („Zum Startbildschirm hinzufügen"), zentrale Aktualisierung auf dem Laptop — keine App-Stores, keine Versionskonflikte.
- **Eine Datenbank auf dem Laptop:** keine Verteilung, keine Sync-Probleme.
- **Modularer Monolith:** Alle Module laufen in **einem** Prozess (gemeinsame Infrastruktur, getrennte Modulbereiche) — keine Container pro Modul am Start. Weniger Fehlerquellen, einfachere Updates. Einzelne Module können später ausgelagert werden.

---

## 3. Modulararchitektur & Modulaufteilung

**Grundprinzip: kleiner Kernel + austauschbare Module.** Die Software wird in einen stabilen **Kernel** und eigenständige **Fachmodule** zerlegt. Module melden sich über klar definierte Schnittstellen am Kernel an und greifen niemals in dessen Innere. Dadurch können einzelne Funktionen mühelos ausgetauscht und neue Module ohne Berührung von bestehenden angeschlossen werden. **Betriebsform am Start: modularer Monolith** — alle Module in einem Prozess (gemeinsame Infrastruktur, getrennte Modulbereiche). Keine Container pro Modul; die Auslagerung einzelner Module in eigene Container bleibt später möglich.

### 3.1 Kernel (stabiler Kern)

Der Kernel enthält nur technisch neutrale Basisdienste:

- **Authentifizierung & Benutzerverwaltung** (Login, Rollen, 2FA)
- **Event-Bus mit Transactional-Outbox** — Events werden im **selben DB-Transaktionsschritt** wie die fachliche Änderung in eine Outbox-Tabelle geschrieben; ein Hintergrundprozess stellt zuverlässig zu. Das verhindert Inkonsistenzen wie „Rechnung schon gelb, Kalender noch rot". Events: `RechnungFinalisiert`, `ZahlungZugeordnet`, `RechnungUeberfaellig`, `TerminAbgeschlossen`
- **Datenzugriff** — Datenbank-Abstraktion, versionierte Migrationen
- **Nummern-Service** — fortlaufende Nummernvergabe, transaktionssicher (Zeilen-Sperre)
- **Einstellungen & Firmendaten**
- **Audit-Log** — append-only

Der Kernel weiß nichts über Rechnungen, Mahnwesen oder Dashboard — er liefert nur Events und Datenzugriff. Genau das macht den Kernel stabil und die Module austauschbar.

### 3.2 Modulaufteilung

| Modul | Verantwortung | Anbindung |
|---|---|---|
| **Kalender** | Termine, Ampelsystem (rot/gelb/grün) | verbraucht `RechnungFinalisiert`, `ZahlungBestaetigt` |
| **Rechnung** | Rechnung schreiben, Finalisieren | sendet `RechnungFinalisiert`; nutzt Kernel-Nummern-Service |
| **Buchhaltung** | Zahlungen, Abgleich, Kontoauszüge | steckbare `Zahlungsquellen`: CSV, CAMT.052/053, FinTS |
| **Mahnwesen** | 1-Monats-Regel, Mahnstufen, Druck-Queue | verbraucht `RechnungUeberfaellig`; sendet `MahnungGedruckt` |
| **Dashboard** | KPIs, offene/überfällige Rechnungen, Trends | rein lesende Aggregation über alle Module |
| **Druck** | PDF-Erzeugung, Drucker-Routing | Interface `Druckziel` — austauschbar (Netzwerkdrucker / E-Mail / Archiv) |
| **Export** | DATEV, CSV, ZUGFeRD | Interface `ExportFormat` — austauschbar |
| **Rechtliche Rechnungsvalidierung** | Prüft Rechnungs-Inhalte gegen § 14 UStG (Pflichtangaben, Leistungsdatum, USt-Angaben) | nutzt Rechnungsdaten; meldet Verstöße vor dem Druck |
| **Backup** | pg_dump, Hyper Backup, Restore-Test | Kernel-Dienst |
| **KI-Assistent** | Termine per natürlicher Sprache planen, Buchhaltung übernehmen, Finanz-Q&A | steckbarer `LLMProvider` (Cloud-API oder lokales Ollama); nur über Kernel-Tools |
| **E-Mail-Assistent** | eingehende Mails lesen & klassifizieren (LLM), routen; Steuerberater-Korrespondenz autonom bedienen | IMAP/SMTP-Anbindung; nutzt `LLMProvider` + Kernel-Tools |

### 3.3 Modul-Vertrag (wie Module angeschlossen werden)

Jedes Modul ist ein eigenständiges Paket mit:

- **`module.json`-Manifest:** Name, Version, benötigte Kernel-Version, verbrauchte/gesendete Events, Berechtigungen, eigene Tabellen.
- **Eigene Tabellen:** Ein Modul schreibt nur in eigene Tabellen; das Kernschema bleibt stabil.
- **Autoload-Registrierung:** Das Modul meldet sich beim Start an; Aktivierung/Deaktivierung pro Benutzer über Feature-Flags.
- **Versionierte Migrationen:** Jedes Modul bringt eigene Migrationsskripte mit.
- **Kopplungsfreiheit:** Module kommunizieren nur über Events/Interfaces — ein fehlerhaftes Modul beschädigt die anderen nicht direkt. Im Monolithen einfach gehandhabt, später als eigener Container auslagerbar.

### 3.4 Austauschen & Zuschalten — Beispiele

- **Austausch:** Der CSV-Import der Buchhaltung wird durch ein **FinTS-Bank-API-Modul** ersetzt — Kalender, Rechnung und Mahnwesen merken nichts (sie verbrauchen nur das Event `ZahlungZugeordnet`).
- **Austausch:** Das Druck-Modul wird getauscht: Netzwerkdrucker → E-Mail-Versand oder E-Rechnungs-Portal — das Mahnwesen-Modul ruft nur das Interface `Druckziel` auf.
- **Zuschalten:** Ein neues **Zeiterfassungs-Modul** abonniert `TerminAbgeschlossen` und schreibt in eigene Tabellen; das Dashboard liest die Daten über eine definierte Schnittstelle.
- **Neuentwicklung:** Weil Module über Events/Interfaces kommunizieren, kann ein einzelnes Modul in einer anderen Sprache als eigener Container neu geschrieben werden — ohne die Gesamtlösung umzubauen.

### 3.5 Folgen für Wartung & Betrieb

- Updates sind **modulweise** möglich — nur das geänderte Modul wird deployed.
- Fehler sind auf ein Modul **isolierbar**: schnellere Diagnose, gezielter Rollback.
- Die Roadmap (Kapitel 10) ist **pro Modul** geplant — jede Phase liefert komplette, testbare Module.
- **Standard: prozess-interner Monolith** (einfacher Betrieb, weniger Ressourcen auf dem NAS). Einzelne Module können später als eigene Container ausgelagert werden — der Vertrag bleibt in beiden Fällen derselbe.

---

## 4. Kernmodule

### 4.1 Terminkalender (Startbildschirm)

Der Kalender ist die Startseite nach dem Login.

- **Ansichten:** Monats-, Wochen-, Tagesansicht (Umschalter). Das Zeitachsenraster der Wochen-/Tagesansicht läuft zwischen **8 und 20 Uhr** im **15-Minuten-Takt** (die ruhigen Früh- und späten Stunden sind weggeschnitten — Nutzer-Entscheidung 28.12.2026) und ist **zoombar**: Standard 120 px pro Stunde, anpassbar per +/−-Buttons oder Strg+Mausrad (80–240 px, im Browser gemerkt). Stundenlinien bleiben immer sichtbar, die 15-Minuten-Linien erscheinen erst beim Reinzoomen (ab 128 px/Stunde) — die normale Ansicht bleibt ruhig. Klicks und Drag-&-Drop snappen unabhängig vom Zoom auf 15 Minuten.
- **Toolbar & Heute-Markierung (Nutzer-Entscheidung 28.12.2026):** Die Aktions-Buttons (ICS, NAS-Sync, Neuer Termin) stehen in der ersten Zeile direkt neben den Zoom-Buttons (größer/kleiner); die Suche hat eine eigene Zeile in voller Breite. Der heutige Tag ist ein **dezenter Blaugrau-Ton** (`heute-glas`: leicht heller als die Zelle, mit feinem Rahmen — der Blau/Grün-Edelstein entfällt, kein Glow); Datumszahl (Monat) und Tageskopf (Woche) in Orange.
- **Globales Farbschema (Nutzer-Vorgabe 28.12.2026):** Die gesamte App läuft auf einem ruhigen Blaugrau-Schema — Hintergrund `#172333`, Zellen `#202d3d`, Kopfzeile `#253347`, Rahmen `#344255`, Hover `#304158`, Text `#e5eaf0`, Sekundärtext `#9aa9ba`. Das frühere schwarze/grau Theme ist abgelöst. Ampel- und Orange-Akzentfarben bleiben unverändert. Die App ist dunkel-only (`color-scheme: dark` + `<meta name="color-scheme" content="dark">`), damit Dark-Reader die Farben nicht überschreiben.
- **Termin anlegen:** Kunde (aus Stammdaten oder Schnellanlage), Betreff, Adresse, Beschreibung, Dauer, Ort/Adresse des Einsatzorts. **Klick auf einen freien Slot** (Wochen-/Tagesansicht) bzw. **freien Tag** (Monats-/Agenda-Ansicht) öffnet direkt den Neuen-Termin-Dialog — Tag und Uhrzeit sind vorbelegt (Nutzer-Entscheidung 28.12.2026).
- **Ampelsystem (Farben/Status):**
  - 🔴 **Rot** — Termin offen: noch keine Rechnung geschrieben.
  - 🟡 **Gelb** — Rechnung finalisiert/geschrieben: Zahlung noch nicht bestätigt.
  - 🟢 **Grün** — Kunde hat bezahlt: Zahlung durch Abgleich mit dem Kontoauszug bestätigt.
  - Der Farbwechsel erfolgt **automatisch** durch das System (Rechnung finalisieren → rot wird gelb; Zahlung zugeordnet → gelb wird grün), nie von Hand.
- **Schnellzugriff:** Klick auf einen Termin öffnet die Detailansicht mit Buttons:
  - **„Rechnungsmodus"** (Hauptaktion),
  - „Bearbeiten", "Notiz", "Kunde anrufen/anmailen".
- Optional später: Terminbuchungslink für Kunden (siehe Erweiterungsplan).

### 4.2 Rechnungsmodus (Kernanforderung)

**Ablauf in 5 Schritten:**

1. Im Kalender einen Termin öffnen (z. B. *„Anton Müller, Straßenname 32, 12345 Berlin"*).
2. Auf **„Rechnung erstellen"** klicken.
3. Es öffnet sich ein Rechnungsformular, das **vorausgefüllt** ist:
   - **Firmenbriefkopf (eigene Firma):** Name, Adresse, Logo, Steuernummer/USt-IdNr., Kontoverbindung — aus den Einstellungen.
   - **Kundenblock:** Name + Adresse aus dem Termin, nach **DIN 5008** unter den Briefkopf gesetzt („Anton Müller, Straßenname 32, 12345 Berlin").
   - **Rechnungsdatum** = heute (voreingestellt), Fälligkeit = 14 Tage (einstellbar).
4. Handwerker fügt **Rechnungspositionen** hinzu (Beschreibung, Menge, Einzelpreis, USt-Satz). Summen (Netto, USt, Brutto) werden live berechnet.
5. **„Rechnung erstellen & numrieren"** → fortlaufende Nummer wird aus dem Zähler vergeben → **PDF-Vorschau → Drucken / Download / Versenden** → **der Termin im Kalender springt automatisch von 🔴 rot auf 🟡 gelb**.

**Wichtige Regel (Finanzamt-fest):**
- Ein **Entwurf** hat keine echte Nummer (Marker „ENTWURF").
- Die echte Nummer wird erst bei der **Finalisierung** („Rechnung erstellen") im selben Datenbank-Transaktionsschritt vergeben → **eindeutig & unvererbbar**. Eine absolut lückenlose Folge ist **nicht** gesetzlich zwingend (das BMF stellt ausdrücklich klar, dass eine lückenlose Nummernfolge nicht erforderlich ist) — sie ist wünschenswert, wird aber nicht erzwungen.
- Eine finalisierte Rechnung wird **niemals gelöscht oder editiert**. Korrekturen laufen über eine **Korrektur-/Gutschriftsrechnung** mit Bezug auf die Originalnummer; jede Nummernvergabe wird protokolliert.

### 4.3 Rechnungsnummerierung & Finanzamt-Festheit 2026

**Gesetzlicher Rahmen (korrigiert, v2.0):**
- **§ 14 UStG:** Jede Rechnung braucht eine **eindeutige, unvererbare Nummer** — eine **absolut lückenlose** Nummernfolge ist **nicht** gesetzlich zwingend (das BMF stellt ausdrücklich klar). Das Finanzamt akzeptiert die übliche Praxis: **je Jahr ein eigener Nummernkreis**.
- **GoBD:** Elektronische Aufzeichnungen müssen **unveränderbar, vollständig, lesbar, auffindbar** sein; Rechnungen grundsätzlich **8 Jahre** aufbewahren; prüfbare **Nachvollziehbarkeit** (wer, wann, was). GoBD verlangt neben technischer Unveränderbarkeit auch **organisatorische Abläufe** (→ Verfahrensdokumentation & IKS, Kapitel 8).
- **E-Rechnung:** **Empfangspflicht** für inländische B2B-Umsätze gilt seit **01.01.2025**. **Ausstellungspflicht:** Bis **Ende 2027** dürfen Unternehmen mit höchstens **800.000 € Vorjahresumsatz** die Übergangsregelung nutzen; **ab 2028** grundsätzlich Ausstellungspflicht für inländische B2B-Umsätze (vorbehaltlich gesetzlicher Ausnahmen). Für 2026 sollte die Software **ZUGFeRD-fähig** sein.
- **Kassenbuch:** Die besonderen TSE-Anforderungen (Kassenführungspflicht ab 2025) betreffen bestimmte **elektronische Kassensysteme** — ein normales Buchhaltungsprogramm fällt **nicht** automatisch darunter. Das Kassenbuch wird daher zunächst als **separates Buchungsmodul** geplant; eine elektronische Kassenfunktion später gesondert bewerten.

**Nummernvergabe-Design:**

| Aspekt | Festlegung |
|---|---|
| Format | `{Präfix}-{Jahr}-{Laufnummer}`, z. B. `HN-2026-00001` (Präfix frei konfigurierbar) |
| Zähler | DB-Tabelle `nummern_kontingent(jahr, letzte_nummer)` |
| Eindeutigkeit | Vergabe in **Datenbank-Transaktion mit Zeilen-Sperre** + `UNIQUE`-Constraint → keine Dopplern; lückenlose Folge wünschenswert, aber nicht erzwungen |
| Jahreswechsel | Zum **01.01.** automatischer neuer Zähler = 1 (per Trigger oder Job beim Jahreswechsel); Altes Jahr bleibt unverändert |
| Storno | Nie Nummer wiederverwenden → **Korrekturrechnung** (negativ) mit Verweis auf Original |
| Audit | Jede Vergabe protokolliert (Benutzer, Zeitstempel, Rechnung) |

**Pflichtangaben nach § 14 UStG (im Formular prüfen):** Name/Adresse des leistenden Unternehmers **und** des Empfängers, **Steuernummer/USt-IdNr. des leistenden Unternehmers** (nicht automatisch die beider Parteien), Rechnungsdatum, **eindeutige Rechnungsnummer**, Menge & Art der Leistung, **Leistungsdatum**, Einzelpreis, USt-Satz & -Betrag, Bruttobetrag. → Ein eigenes Modul **„Rechtliche Rechnungsvalidierung"** prüft die Rechnung gegen diese Angaben vor dem Druck.

### 4.4 Modus „Wer hat bezahlt?" & einfachste Buchhaltung

Ein eigener Modus/Schirm **„Wer hat bezahlt?"**:

1. **Kontoauszüge einscannen:** CSV-/CAMT.052/053-Export aus dem Online-Banking per Drag & Drop hochladen (PDF-Auszug per OCR ist späterer Kandidat).
2. **Buchungen parsen:** Datum, Betrag, Empfänger/Absender, Verwendungszweck.
3. **Automatischer Abgleich mit Rechnungen:**
   - **Exakter Treffer:** Rechnungsnummer im Verwendungszweck + passender Betrag → automatisch zugeordnet.
   - **Unschärfer Treffer:** passender Betrag + Kundenname im Verwendungszweck → **Vorschlag** zur Bestätigung.
   - **Nicht zuordenbar:** bleibt in der Liste „Offene Buchungen" für manuelle Zuordnung.
4. **Wirkung:** Rechnung → `BEZAHLT`; zugehöriger Termin im Kalender → **🟢 grün**. Bei Teilzahlungen → `TEILBEZAHLT` (Termin bleibt gelb bis Vollstand).

**Zahlungs-Zuordnung (m:n):** Eine Zahlung kann **mehreren Rechnungen** zugeordnet werden (Sammelpayoverweisung); eine Rechnung kann durch **mehrere Teilzahlungen** getilgt werden. Rückerstattungen und Korrekturen der Zuordnung werden separat erfasst (Tabelle `ZahlungsZuordnung`, Kapitel 5) — keine direkte Bindung Zahlung↔Rechnung.

**Einnahmen ≠ automatisch Umsatz:** Nicht jede Buchung ist Betriebseinnahme/-ausgabe (private Überweisung, Darlehen, Rückerstattung, zeitliche Abweichung zur Rechnung). Jede Buchung erhält daher eine **Kategorisierung mit Belegzuordnung und steuerlicher Einordnung** (betrieblich/private + steuerliche Klassifikation) — Voraussetzung für eine verlässliche EÜR.

**Einfachste Buchhaltung (Minimal-Umfang):**

| Feature | Inhalt |
|---|---|
| Zahlungsstatus pro Rechnung | OFFEN / TEILBEZAHLT / BEZAHLT / ÜBERFÄLLIG (automatisch aus Fälligkeit) |
| Kunden-Saldo | wer noch schuldet (Offene-Liste je Kunde) |
| EÜR-Grobvorschau | Monatssummen Einnahmen/Ausgaben für die Steuererklärung |
| Kassenbuch | Barzahlungen als eigene Einträge (DSKVO-Konformität) |
| Kontoauszug-Archiv | importierte Auszüge unveränderbar speichern (GoBD) |
| Export | CSV/DATEV-fähig für den Steuerberater |

**Regeln:**
- Ein importierter Kontoauszug wird **niemals editiert** (GoBD: Originaldaten bewahren); Korrekturen nur über neue Zuordnung/Buchung.
- Jede manuelle Zuordnung wird im **Audit-Log** erfasst (wer, wann, welche Rechnung).
- Abgleich ist **Vorschlag + Bestätigung**; erst die Bestätigung färbt den Termin grün (kein blindes Auto-Grün bei unklaren Beträgen).

### 4.5 Dashboard & Finanzübersicht

Ein Dashboard-Screen zeigt die Finanzlage auf einen Blick. Datenquelle: importierte Kontoauszüge, Rechnungen und Zahlungen — **keine doppelte Erfassung** (alles aus einer Quelle abgeleitet).

- **KPI-Kacheln:** Umsatz laufender Monat / Jahr, offene Rechnungen (Summe + überfällig), Zahlungseingänge & -ausgänge (aus Kontoauszügen), Kunden-Salden.
- **Listen:** überfällige Rechnungen (mit Tagen überfällig), anstehende Zahlungsfälligkeiten, nicht zugeordnete Zahlungen („offene Buchungen").
- **Auswertung:** monatliche Umsatzentwicklung (Diagramm), Top-Kunden nach Umsatz (optional).
- **Schnellzugriff:** direkt zur Rechnung / zum Kunden; Umweg zum Modus „Wer hat bezahlt?".

### 4.6 Mahnwesen & Buchhaltungsautomatik

**Rechtlicher Hinweis (§ 286 BGB):** Der Zahlungsverzug hängt u. a. von Fälligkeit, Mahnung und gesetzlichen Ausnahmen ab; die 30-Tage-Regel hat bei Verbrauchern zusätzliche Voraussetzungen. Deshalb **nicht blind automatisch mahnen**.

**Ablauf (bewusst weniger automatisch):**
1. System erkennt **überfällige Rechnungen** (Fälligkeit vorbei + unbezahlt).
2. System prüft, ob ein **Zahlungsverzug** vorliegt.
3. **KI erstellt einen Mahnvorschlag** (Text + Stufe).
4. **Mensch bestätigt die erste Mahnung** (Schutz vor einer Mahnung bei falsch zugeordneter Zahlung).
5. Druckauftrag geht in eine **Druckwarteschlange** (statt sofortigem Druckbefehl).
6. System **protokolliert den tatsächlichen Druck**.

- **Mahnstufen:** 1. Mahnung (freundliche Erinnerung), 2. Mahnung (förmlich, Frist + Mahngebühr), 3. Mahnung (Androhung Mahnverfahren/Inkasso). Stufen und Intervalle konfigurierbar; Default folgt der 1-Monats-Regel.
- **Wirkung:** Rechnung bekommt einen `mahnstufe`-Zähler; überfällige Rechnungen sind im Dashboard markiert; nach Zahlung wird die Mahnung beendet und der Termin grün.
- **GoBD:** Mahnungen werden unveränderbar zusammen mit der Rechnung archiviert.

### 4.7 Erweiterbarkeit der Buchhaltung

Grundsatz: Die Buchhaltung ist ein **modulares System** mit klaren Schnittstellen — neue Funktionen werden eigenständige Module, der Kern (Kalender/Rechnung/Nummern) bleibt unangetastet. Der allgemeine Modul-Vertrag (Manifest, Events, Migrationen) ist in der **Modulararchitektur (Kapitel 3)** definiert.

- **Modulprinzip:** Buchhaltungs-Module melden sich über definierte Schnittstellen an (z. B. `Zahlungsquelle`, `Buchungsregel`, `Exportformat`).
- **Geplante Anschlussstellen:** Bank-API (automatischer Kontoauszug-Import via FinTS/Banking-API), DATEV-Export, EÜR-Automatik, Payment-Dienstleister (PayPal/Stripe), Rechnungs-OCR, Multi-Mandantenfähigkeit.
- **Regeln:** Jedes Modul schreibt nur in eigene Tabellen; Kernschema bleibt stabil; versionierte Migrationen; Aktivierung/Deaktivierung pro Benutzer über Feature-Flags.

### 4.8 Weitere Basismodule (für den Betrieb nötig)

- **Stammdaten/Kunden:** Name, Addressen (Rechnung + Lieferadresse), Telefon, E-Mail, Notizen, projektbezogene Zuordnung.
- **Firmeneinstellungen:** Briefkopf, Logo, Bankverbindung, Steuernummer, USt-IdNr., Standardtexte, Fälligkeiten.
- **Archiv:** alle finalisierten Rechnungen, durchsuchbar, **8 Jahre** GoBD-Aufbewahrung (Rechnungen grundsätzlich 8 Jahre).
- **Rechtliche Rechnungsvalidierung:** prüft jede Rechnung gegen § 14 UStG (Pflichtangaben, Leistungsdatum, USt-Angaben) und meldet Verstöße vor dem Druck.
- **Kassenbuch (separates Buchungsmodul):** Barzahlungen als eigene Einträge; TSE-/elektronische-Kassen-Funktion später gesondert bewerten.
- **Benutzerverwaltung:** Login (Argon2-Hash), optional 2FA (TOTP); Rollen (Administrator / nur-Lesen).
- **Audit-Log:** unveränderliches Protokoll aller Erstellungs-/Änderungs-/Druck-Events.

### 4.9 KI-Assistent (LLM-gestützt)

Ein **KI-Assistenten-Modul**, das mit einem LLM arbeitet. Arbeitsteilung: **Das LLM plant Termine und übernimmt die Buchhaltung; der Mensch gibt weiterhin selbst Termine ein und schreibt die Rechnungen.**

**Arbeitsteilung:**

| Aufgabe | KI (LLM) | Mensch |
|---|---|---|
| Terminplanung | ✔ per natürlicher Sprache („Buche Müller Heizungswartung nächsten Dienstag 14 Uhr") | ✔ weiterhin auch manuell |
| Buchhaltung (Zahlungsabgleich, Einordnung) | ✔ führt den Abgleich durch, ordnet oder schlägt vor | ✔ bestätigt kritische Fälle |
| Finanz-Q&A („Wie viel ist offen?") | ✔ antwortet aus den Daten | — |
| Mahnvorschlag | ✔ formuliert Text & Stufe | ✔ gibt Druck/Versand frei |
| **Rechnung schreiben / finalisieren** | ✘ bereitet nur Daten vor | ✔ **bleibt beim Menschen** |
| E-Mail lesen & einordnen | ✔ liest, klassifiziert, bereitet vor; sendet Steuerberater-Unterlagen | ✔ korrigiert Fehlklassifikationen |
| Löschen/Korrigieren finaler Datensätze | ✘ | ✔ über Gutschrift |

**Bedienung:**
- **Eingabe:** Chat-Feld oder Befehlseingabe in der App — das LLM überführt natürliche Sprache in strukturierte Kernel-Aufrufe (Tool-/Function-Calling), z. B. `TerminAnlegen(kunde, titel, beginn)`.
- **Nur Tools:** Das LLM arbeitet ausschließlich über definierte Kernel-Tools (`TerminAnlegen`, `RechnungAbfragen`, `ZahlungZuordnen`, `DashboardFragen`) — kein direkter DB-Zugriff.
- **Provider austauschbar:** Cloud-API (z. B. OpenAI/Anthropic/OpenRouter) **oder** lokales LLM auf dem NAS (Ollama-Container) — als austauschbares `LLMProvider`-Modul (Kapitel 3).
- **Bestätigungsregeln (einstellbar):** hochsichere Treffer → automatisch; sonst Vorschlag + menschliche Bestätigung (konsistent zu Kapitel 4.4). Rechnungsfinalisierung bleibt immer Menschensache.

**GoBD & DSGVO:**
- Jede LLM-Aktion wird im Audit-Log mit Akteur `KI` + dem bestätigenden Menschen erfasst (Nachvollziehbarkeit).
- Das LLM löscht oder editiert keine finalen Datensätze — es schlägt nur über Tools vor.
- **DSGVO:** Kundendaten gehen an den Cloud-Provider → Vertrag mit Auftragsverarbeiter/Datenschutzerklärung nötig; lokales Ollama hält die Daten auf dem NAS (Trade-off: NAS-Hardware/RAM).

#### Lokale LLM-Modelle (Ollama) — Auswahl Stand 12/2026

Unser Aufgabenprofil sind **kurze, einzellige Tool-Aufrufe** (`TerminAnlegen`, `ZahlungZuordnen`, Q&A) mit menschlichem Bestätigungsgatter. Benchmarks (11/2026) zeigen: Modelle unter 7B sind für **mehrschrittige** Tool-Ketten unzuverlässig, für **einzellige Aufrufe** aber ausreichend — genau unser Fall. Faustregel: **Q4_K_M-Quantisierung ist die Produktionsuntergrenze**; Q3 und darunter beschädigen Tool-Zuverlässigkeit zuerst.

| Modell | Größe / Download (Q4) | RAM-Bedarf | Bewertung für NAS |
|---|---|---|---|
| **Qwen3.5 4B** *(Empfehlung Baseline)* | 3,3–4,0 GB | 6–8 GB | gute Deutschleistung, toolfähig; läuft CPU-only auf dem NAS |
| **Qwen3.5 9B** | 6,6–7,6 GB | 8–12 GB | bessere Qualität, wenn RAM-Reserven da sind; auf CPU langsamer |
| **Gemma 4 E4B** | 6,6–9,5 GB | 8–12 GB | gute Alternative, stark mehrsprachig |
| **Ministral 3 8B** | ~6,0 GB | 8 GB | Leichtgewicht-Alternative |
| **Nemotron 3 Nano 4B** | ~2,8 GB | 6 GB | Ultra-Leicht-Fallback |
| **Qwen3.5 0.8B / 2B** | 1,2 / ~3 GB | 4–6 GB | nur für sehr schwache NAS; geringe Zuverlässigkeit |
| **Gemma 4 27B / Qwen3.5 27B+** | ~16–18 GB | 24 GB+ bzw. GPU | höchste Tool-Zuverlässigkeit (~95 %); nur mit GPU oder 32-GB-NAS sinnvoll |

**Auswahl-Leitfaden:**
- NAS mit 8 GB RAM → **Qwen3.5 4B**; NAS mit 12–16 GB → **Qwen3.5 9B** oder Gemma 4 E4B.
- CPU-only-NAS: geringe Tokens/s erwarten — hier zumutbar, weil die Aufrufe kurze strukturierte JSON-Aufrufe sind; mit echten Prompts messen, bevor man sich festlegt.
- NAS zu schwach → **Ollama auf einem separaten GPU-PC im LAN** betreiben und über das austauschbare `LLMProvider`-Modul (Kapitel 3) anbinden — das NAS bleibt schlank; oder Hybrid: lokal für Privatsphäre + Cloud-API als Fallback.
- MoE-Modelle (z. B. Qwen3.6 35B-A3B) rechnen nur ~3–4B aktive Parameter pro Token → schnellere Antworten auf schwacher Hardware, brauchen aber alle Gewichte im RAM (~23 GB).

*Quellen (Stand 12/2026): [klymentiev.com — Best Local LLM 2026](https://klymentiev.com/blog/best-local-llm), [promptquorum.com — Tool-Calling-Benchmarks](https://www.promptquorum.com/power-local-llm/best-local-models-tool-calling-2026), [atomic.chat — 8-GB-Guide](https://atomic.chat/blog/guides/best-local-llm-8gb), [bestllmfor.com — Ollama auf Synology NAS](https://bestllmfor.com/guide/ollama-nas-synology/).*

### 4.10 E-Mail-Assistent (LLM liest, ordnet ein, bereitet vor)

Eingehende E-Mails werden vom LLM gelesen und vorbereitet. Anbindung über **IMAP/SMTP** (oder Gmail-API); die Mail-Credentials liegen sicher in Secrets (nicht im Repo). Empfehlung: **eigener Mail-Account/APP-Passwort nur für die Software** — nicht das private Postfach.

**Klassifizierung (LLM) — jede eingehende Mail bekommt eine Kategorie und ein Routing:**

| Kategorie | KI-Aktion |
|---|---|
| **Eingangsrechnung** (Lieferantenrechnung) | Absender, Betrag, Datum, Rechnungsnummer extrahieren → Buchhaltungseintrag (Aufwand); **Original unverändert speichern** (GoBD); ZUGFeRD-Anhang direkt übernehmen |
| **Kundenanfrage** | **an den Menschen weiterleiten**: Benachrichtigung (Push/Mail) + Listen-Eintrag „Wartet auf Mensch" |
| **Steuerberater** | Sondermodus (siehe unten) |
| **Werbung / Newsletter** | archivieren, keine Aktion |
| **Sonstiges / unklar** | an den Menschen weiterleiten (keine Rateversuche) |

**Steuerberater-Modus (KI und Steuerberater arbeiten stark zusammen):**
- Die KI liest E-Mails vom Steuerberater und erkennt Anliegen: „sendet mir alle Rechnungen aus Q4", „Kontoauszug Oktober", „Kassenbuch", „EÜR-Zusammenfassung".
- Die KI **bereitet die Unterlagen autonom aus den jeweiligen Modulen vor** (Rechnungs-Export als PDF/CSV, Kontoauszug-Export, EÜR-Grobvorschau) und **sendet sie per E-Mail**.
- **Autonomie-Stufen pro Kategorie konfigurierbar:** `auto` (direkt senden) / `approval` (Mensch gibt Versand frei) / `read-only` (nur Vorschlag). Empfohlener Default für den Steuerberater: `auto` für Standardanfragen (übliche Exporte), `approval` für ungewöhnliche Anfragen (neue Empfänger, große Mengen, fremde Themen).
- Jeder Steuerberater-Versand landet im Audit-Log (Akteur KI + Anliegen + gesendete Unterlagen).

**Regeln:**
- Die KI **löscht niemals Mails**; Originale (EML/PDF) werden unverändert gespeichert — GoBD.
- Fehlklassifikationen korrigiert der Mensch; die Korrektur wird geloggt (KI schlug vor, Mensch korrigierte) und fließt in Regeln/Prompts zurück.
- Ausgehende Mails (Kundenantworten, Mahn-E-Mails) werden ebenfalls von der KI vorbereitet — **Rechnungsfinalisierung bleibt Menschensache** (konsistent zu 4.9).
- **DSGVO:** Mail-Inhalte gehen an den Cloud-LLM → Auftragsverarbeitungsvertrag; lokales Ollama hält die Daten auf dem NAS.

---

## 5. Datenmodell (theoretisch)

```
Kunde         (id, anrede, vorname, nachname, strasse, hsnummer, plz, ort,
               telefon, email, notizen, angelegt_am)
Firma         (id, name, strasse, plz, ort, steuer_nr, ust_id, bank, logo, ...)   ← 1 Zeile
Termin        (id, kunde_id, titel, beschreibung, beginn, ende, ort_adresse,
               farbe[ROT|GELB|GRUEN],           ← Ampelsystem (abgeleiteter Zustand)
               status, created_by, created_at)
Rechnung      (id, nummer TEXT UNIQUE, jahr, kunde_id,
               datum, leistung_datum, faellig,
               status[ENTWURF|FINALISIERT|VERSENDET|TEILBEZAHLT|BEZAHLT|STORNIERT|KORRIGIERT],
               druck_status[OFFEN|IN_WARTESCHLANGE|GEDRUCKT|FEHLER|ZWEITAUSDRUCK],  ← getrennt vom Rechnungsstatus
               zahlungsstatus[OFFEN|TEILBEZAHLT|BEZAHLT|UEBERFAELLIG],
               mahnstufe SMALLINT DEFAULT 0,
               kunde_snapshot JSONB, firma_snapshot JSONB,   ← unveränderlicher Snapshot bei Finalisierung
               netto, ust, brutto, waehrung, created_by, created_at,
               finalisiert_am NULL)
Rechnungspost (id, rechnung_id, pos_nr, beschreibung, menge, einzelpreis,
               ust_satz)
RechnungTermin (rechnung_id, termin_id)                ← n:m: 1 Termin ↔ n Rechnungen, n Termine ↔ 1 Rechnung
NummernKontingent (jahr PRIMARY KEY, letzte_nummer)
Kontoauszug   (id, quelle, imported_at, buchungen JSONB)               ← unveränderbar (GoBD)
Zahlung       (id, kunde_id, betrag, buchungsdatum, kontoauszug_id,
               created_by, created_at)                    ← Zahlung ohne direkte Rechnungsbindung
ZahlungsZuordnung (id, zahlung_id, rechnung_id, zugeordneter_betrag,
                   zuordnung[AUTO|VORSCHLAG|MANUELL], korrigiert_by NULL)  ← m:n: Zahlung ↔ mehrere Rechnungen; Teilzahlungen, Erstattungen
Mahnung       (id, rechnung_id, stufe, frist_ab, datum,
               status[OFFEN|GEDRUCKT|VERSANDT|ERLEDIGT],
               erstellt_by, erstellt_at)
Outbox        (id, event_typ, payload JSONB, erstellt_am, verarbeitet_am NULL)  ← Transactional-Outbox (Event-Bus)
DruckAuftrag  (id, objekt_typ, objekt_id, ziel, status[OFFEN|IN_WARTESCHLANGE|GEDRUCKT|FEHLER],
               versuche SMALLINT, zweitausdruck BOOL, erstellt_am, gedruckt_am NULL)  ← Druckwarteschlange
KiAktion      (id, zeit, benutzer, prompt, aktion, tool,
               bestaetigt_by NULL, bestaetigt_am NULL,
               kontext JSONB)                      ← KI-Audit (append-only)
Email         (id, richtung[E|A], von, an, betreff, eingegangen_am,
               kategorie[RECHNUNG|KUNDENANFRAGE|STEUERBERATER|WERBUNG|SONSTIGES],
               klassifiziert_von[KI|MENSCH], verarbeitet_am NULL,
               aktion TEXT NULL, raw_ref)
EmailAnhang   (id, email_id, typ, datei_ref, rechnung_id NULL)   ← Original unveränderbar (GoBD)
KasseEintrag  (id, zeit, typ[E|A], betrag, artikel_ref, created_by)   ← Kassenbuch
AuditLog      (id, zeit, benutzer, aktion, objekt, detail)             ← append-only
Benutzer      (id, name, passwort_hash, rolle, active)
```

**Integritätsregeln:**
- `Rechnung.nummer` hat eine **UNIQUE-Constraint** (doppelte Nummern unmöglich); lückenlose Folge wünschenswert, aber nicht erzwungen.
- `Zahlung` ↔ `Rechnung` läuft über `ZahlungsZuordnung` (m:n) — keine direkte Bindung; Teilzahlungen & Erstattungen als eigene Zuordnungen.
- `Rechnung.kunde_snapshot`/`firma_snapshot` werden bei Finalisierung **eingefroren** — spätere Adress-/Stammdatenänderungen ändern finalisierte Rechnungen nicht.
- `Rechnung.status` und `Rechnung.druck_status` sind **getrennt** (Drucker kann offline sein, ohne den Rechnungsstatus zu ändern).
- `Termin` ↔ `Rechnung` ist n:m über `RechnungTermin`.
- `Outbox` wird im selben Transaktionsschritt wie die fachliche Änderung geschrieben; ein Hintergrundprozess stellt zuverlässig zu.
- `Rechnungspost.rechnung_id` mit `ON DELETE CASCADE` — aber finalisierte Rechnungen werden logisch nur als „STORNIERT/KORRIGIERT" markiert, physisch selten gelöscht.
- `AuditLog` ist **append-only** (kein UPDATE/DELETE auf Application-Ebene).
- `Kontoauszug`-Importe sind **append-only** (GoBD); Korrekturen nur über neue Zuordnungen/Buchungen.
- `Termin.farbe` ist abgeleiteter Zustand: Rechnung finalisiert → GELB, Zahlung bestätigt → GRUEN.
- `Mahnung` wird vom System **vorgeschlagen** (1-Monats-Regel); die **erste Mahnung bestätigt der Mensch**; `mahnstufe` steigt pro Mahnung; bei bestätigter Zahlung → Mahnung `ERLEDIGT`, Termin GRUEN.
- `KiAktion` ist **append-only**; jede KI-Aktion trägt Akteur `KI` + den bestätigenden Menschen (GoBD-Nachvollziehbarkeit).
- `Email`-Originale (EML/PDF) sind **unveränderbar** (GoBD); die Klassifikation kann der Mensch korrigieren — Korrektur wird geloggt.

---

## 6. Technische Umsetzung & Betrieb auf Synology NAS

### 6.1 Empfohlener Stack

| Schicht | Empfehlung | Begründung |
|---|---|---|
| Backend | **Node.js + TypeScript (Fastify)** oder Python (FastAPI) | schlank, Docker-freundlich, gute PDF-/DB-Bibliotheken |
| Datenbank | **SQL auf dem Laptop:** PostgreSQL (Produktion) / SQLite (Entwicklung & Tests) | transaktionssicher (Nummernvergabe); die DB-Abstraktion ist bereits implementiert und beide Engines werden getestet |
| Frontend | **React PWA** (responsive) | eine Codebasis für Windows + Android, installierbar |
| PDF | serverseitig (pdfkit, implementiert) | identisches Layout für Drucken & Archiv |
| Reverse-Proxy | nginx auf dem Laptop | HTTPS-Terminierung, ein einziger öffentlicher Port |
| Deployment | **Docker Compose auf dem Laptop** (optional) oder direkter Node-Prozess | versioniert, leicht zu aktualisieren/zu sichern; Dateivolumes zeigen auf den NAS-Share |

*Vereinfachungsoption:* Für einen einzelnen Handwerker ist **SQLite** vertretbar (eine Datei, trivial zu sichern). Trade-off: bei mehreren gleichzeitigen Benutzern/späteren Mandanten ist PostgreSQL robuster. Beide Engines sind implementiert und getestet (Parität über die DB-Abstraktion).

### 6.2 Voraussetzungen (Laptop + NAS, Version 1.0)

- **Laptop (Rechner):** Node ≥ 22.5,mind. 8 GB RAM empfohlen; feste interne IP im Router reservieren; USV bei Desktop-Setup optional.
- **NAS (Dateiablage):** Archiv (GoBD), erzeugte PDFs und Backups — keine Docker-Pflicht, einfach ein SMB-/WebDAV-Share oder Synology-Ordner mit Snapshots; ausreichender Speicher (8 Jahre Rechnungen einplanen).
- **Backup:** `scripts/backup.ps1` (pg_dump/SQLite-Kopie) schreibt mit `BACKUP_DIR` direkt auf den NAS-Share; Hyper Backup/Freigegebene Versionen als zweite Ebene.
- **Für lokales LLM (Ollama):** läuft auf dem Laptop oder einem separaten PC im LAN (steckbarer Provider); 8 GB+ RAM für 4B-Modelle. Siehe Kapitel 4.9.

### 6.3 Docker-Compose-Struktur (optional, auf dem Laptop)

```yaml
services:
  app:        # Backend + Frontend-Auslieferung, PDF-Erzeugung
  db:         # PostgreSQL — Volume auf dem Laptop
  proxy:      # nginx, HTTPS
  # Volumes für Archiv/PDFs/Backups zeigen auf den NAS-Share
  # optional:
  # uptime-kuma# Monitoring
  # ollama    # lokales LLM für den KI-Assistenten (Hardware-abhängig)
```

Alle Secrets (DB-Passwort, API-Keys) **nicht im Repo**, sondern über `.env`.

---

## 7. Zugriff über LAN & Internet

| Zugriffsweg | Umsetzung | Empfehlung |
|---|---|---|
| **LAN** | `http://Laptop-IP:PORT` | direkt, schnell, kein Internet nötig |
| **Internet (einfach)** | Dynamic-DNS auf dem Laptop + Reverse-Proxy + **Let's-Encrypt**-Zertifikat | bequem, aber öffentlicher Port → absichern |
| **Internet (sicher, empfohlen)** | **VPN**: Tailscale oder WireGuard auf dem Laptop | nur VPN-Nutzer kommen heran, kein öffentlicher Port |
| **Zwingend** | Starkes Passwort + **2FA (TOTP)**, optional IP-Allowlist | Schutz bei Internet-Freigabe |

**Empfehlung:** Für den Alltag LAN; für unterwegs **Tailscale**-VPN (einfachste sichere Variante, keine offenen Ports).

---

## 8. Backup- & GoBD-Konzept

| Ebene | Was | Methode | Frequenz |
|---|---|---|---|
| Datenbank | PostgreSQL-Dump | `pg_dump` per CronJob auf NAS | **nachts täglich** |
| Volumedaten | ganze App-/Upload-Volumes | **Hyper Backup** auf Zweitlaufwerk/NAS | täglich |
| Offsite | Backup-Dateien | in Cloud (z. B. Synology C2) oder zweites NAS | täglich/wöchentlich |
| Restore-Test | Backup zurückspielen | **manuell prüfen** | **quartalsweise** |

**GoBD-Hinweis:** Backups müssen **unveränderbar und prüfbar** sein (idealerweise Write-Once / versioniert). Rechnungen grundsätzlich **8 Jahre** aufbewahren.

**GoBD-Vervollständigung (v2.0):** Technische Unveränderbarkeit allein genügt nicht. Zusätzlich sind geplant:
1. **Verfahrensdokumentation** (wie die Software geführt und gesichert wird).
2. **Internes Kontrollsystem (IKS)** (Plausibilitäts- und Vier-Augen-Prüfungen).
3. **Nachvollziehbare Änderungen & Korrekturen** (Audit-Log, Gutschriften).
4. **Vollständiger Datenexport** für Betriebsprüfungen.
5. **Lesbare, reproduzierbare Archivierung**.
6. **Nachweisbare Backup- & Wiederherstellungsverfahren** (dokumentierter Restore-Test).

> **Wichtig:** Die Software kann GoBD-gerecht *konzipiert* werden — eine garantierte Finanzamt-Anerkennung lässt sich aber nicht allein durch den Code versprechen.

---

## 9. Wartungsplan (Betriebsplan)

| Rhythmus | Aufgabe | Werkzeuge |
|---|---|---|
| **Täglich (automatisch)** | DB-Dump, Log-Rotation, Backup-Prüfung | CronJob auf NAS, Uptime-Kuma-Alarm |
| **Wöchentlich** | Backup-Erfolg & Speicherplatz kontrollieren; Fehler-Logs lesen | NAS-Benachrichtigungen |
| **Monatlich** | **Update-Fenster:** DSM-Updates, Docker-Images aktualisieren, Zertifikatsablauf prüfen; vor Update **Backup + Staging-Test** | Container Manager, manuelles Changelog-Review |
| **Quartalsweise** | **Restore-Test** (Backup zurückspielen), Sicherheits-/Zugriffs-Review, DB-Wartung (`VACUUM`/`ANALYZE`, `PRAGMA integrity_check` bei SQLite) | manueller Check-Zettel |
| **Jährlich** | **Jahreswechsel-Nummernkontrolle** (neuer Zähler ab 01.01.), GoBD-Compliance-Review, Kapazitätsplanung (Festplatte/RAM), Passwort-Rotation, USV-Test | Checkliste |
| **Anlass-basiert** | Vor jedem Update: Snapshot/Backup; nach Update: Smoke-Test (Login, Termin, Rechnung, PDF) | Smoke-Test-Skript |

**Versions-Disziplin:** Semantische Versionierung (`MAJOR.MINOR.PATCH`), Git-Repo für den Code, **Changelog** pro Version, Updates immer erst auf einem Test-Container/Staging.

**Überwachung:** Uptime-Kuma oder ähnliches auf dem NAS alarmiert bei Ausfall; Benachrichtigung per E-Mail/Push.

---

## 10. Erweiterungs-Roadmap (Phasen)

| Phase | Inhalte |
|---|---|
| **1 — Grundsystem** | Login, Benutzerverwaltung, Datenbank, Kunden, Firmeneinstellungen, Audit-Log. **Zuerst bauen** — das Fundament ohne KI. |
| **2 — Kalender** | Termine, Kundenverknüpfung, Monats-/Wochenansicht, Ampelsystem. |
| **3 — Rechnungssystem** | Rechnungsentwürfe, Nummernvergabe (eindeutig, unvererbbar), Rechnungspositionen, PDF, Archiv. |
| **4 — Zahlungssystem** | Kontoauszüge, ZahlungsZuordnung (m:n), Teilzahlungen, Rückerstattungen, Kategorisierung (betrieblich/private). |
| **5 — Finanzübersicht** | Einnahmen, Ausgaben, offene Rechnungen, Kunden-Salden, Auswertungen. |
| **6 — Mahnwesen** | Fälligkeiten, Mahnstufen, Druckwarteschlange, Versand; Mensch bestätigt die erste Mahnung. |
| **7 — Steuer- & Exportfunktionen** | E-Rechnung, ZUGFeRD, DATEV, prüfbare Datenexporte. **Nicht zu lange aufschieben.** |
| **8 — KI-Assistent** | Terminplanung, Zahlungsabgleich, Finanzfragen. **Erst nach stabiler Kernsoftware.** |
| **9 — E-Mail-Assistent** | E-Mail-Klassifizierung, Eingangsrechnungen, Steuerberater-Kommunikation. **Zuletzt.** |

**Reihenfolge-Prinzip:** Zuerst eine vollständig funktionierende Grundsoftware **ohne KI** (Phase 1–7). Die KI (Phase 8–9) greift auf zuverlässige Funktionen zu, statt Fehler einer unfertigen Buchhaltung zu übernehmen. Zahlungserfassung/Abgleich kommt bewusst früh (Phase 4); E-Rechnung/DATEV wird nicht zu lange aufgehalten.

**Erweiterungs-Grundsätze:** Jede Phase ist eigenständig produktiv nutzbar; keine Neuinstallation nötig (nur `docker compose pull` + Migrationsskript); Migrationen versioniert (ein migriertes Schema pro Version). Der Arbeitsfluss `Terminkalender → Rechnung → Buchhaltungsautomatik` bleibt immer der Kern — neue Module hängen sich an, ersetzen ihn nie. Jedes schwere Modul wird dabei nach **Kapitel 12** in gleich komplexe Schritte (Faktor ~10–15) zerlegt — der Build erfolgt in kleinen, stetigen Schritten mit funktionierendem Zwischenergebnis.

---

## 11. Modulauswertung: Schwierigkeits-Ranking

**Skala (meine Kalibrierung):** 1–25 = trivial · 26–45 = einfach · 46–65 = mittel–hart · 66–90 = schwer · 91+ = experimentell. Dein Beispiel (Kalender 5, Buchhaltung 70, KI 110) dient als Anker; ich korrigiere, wo meine Einschätzung abweicht: Kalender ist nicht „5 Minuten" (mit Bibliothek einfach, aber die Datum-Logik bleibt) → **30**; KI-Integration ist keine Science-Fiction mehr (Function-Calling ist standardisiert) → **85**; Buchhaltung bleibt **70**.

**Ranking (schwierigster → einfachster):**

| # | Modul | Schwierigkeitsfaktor | Warum |
|---|---|---|---|
| 1 | **KI-Assistent (LLM-Integration)** | **85** | Function-Calling ist Standard; schwer sind Zuverlässigkeit (Halluzinationen), Deutschqualität bei kleinen lokalen Modellen, NAS-Evaluation |
| 2 | **E-Mail-Assistent** | **80** | Baut auf KI auf: IMAP/SMTP, Klassifizierung, Steuerberater-Modus mit Autonomie-Stufen |
| 3 | **Buchhaltung („Wer hat bezahlt?")** | **70** | Bankenformat-Vielfalt, unscharfer Abgleich, Teilzahlungen, GoBD — zuverlässig zum Laufen bringen ist hart |
| 4 | **Nummerierung & Finanzamt-Festheit** | **65** | Klein, aber höchster Korrektheitsanspruch: lückenlos, Sperren, Jahreswechsel |
| 5 | **Rechnungsmodus** | **60** | Vorausfüll-Logik, DIN 5008, Live-Summen, PDF |
| 6 | **Export (DATEV/CSV/ZUGFeRD)** | **60** | Formate sind zickig |
| 7 | **Kernel** | **55** | Fundament: Event-Bus, Nummern-Service, Migrationen |
| 8 | **Mahnwesen** | **50** | Regelmotor (Stufen/Intervalle), Druck-Queue |
| 9 | **PWA-Frontend (Feinschliff)** | **50** | Responsive UI über alle Module |
| 10 | **Dashboard** | **45** | Aggregation, Diagramme |
| 11 | **Druck** | **35** | PDF-Bibliothek, Netzwerkdrucker |
| 12 | **Terminkalender + Ampelsystem** | **30** | Datum-Logik (Zeitzonen, DST, Monatsgrenzen, Überlappungen); mit Bibliothek ist die UI fertig |
| 13 | **Archiv (GoBD)** | **30** | Suche, Unveränderbarkeit |
| 14 | **Benutzerverwaltung** | **25** | Standard-Auth (Argon2, 2FA) |
| 15 | **Backup** | **15** | pg_dump-Cron + Restore-Test |
| 16 | **Stammdaten/Kunden** | **12** | CRUD |
| 17 | **Firmeneinstellungen** | **10** | Einfaches CRUD + Logo |

**Kernaussage:** Die drei schwersten Module (KI 85, E-Mail 80, Buchhaltung 70) tragen das Gros der Schwierigkeit und des Risikos — alles darunter ist Standard-Engineering. Der Kalender fühlt sich leicht an (Bibliotheken liefern die UI), aber die Datum-Logik verdient Respekt (30, nicht 5).

---

## 12. Bauphasen: schwere Module in gleich kleine Schritte zerlegt

**Prinzip (Komplexitäts-Abflachung):** Jedes schwierige Modul aus dem Ranking (Faktor ≥ 50) wird in kleine Arbeitsschritte **gleicher, niedriger Komplexität (jeweils Faktor ~10–15)** zerlegt. Damit hat *jeder einzelne Arbeitsschritt* die gleiche, geringe Schwierigkeit — die „schweren" Module sind nur mehr Schritte derselben leichten Art.

**Regeln:**
- Jeder Schritt ist **einzeln testbar** und hinterlässt die Software in einem **funktionierenden Zustand** (kein „halb fertiges Modul" über Nacht).
- Immer mit dem **kleinsten Schritt** starten, nie das Modul am Stück bauen.
- Der hohe Modulfaktor (70/80/85) ist dann nur die **Anzahl** der Schritte — nicht deren Schwierigkeit. Pro Schritt bleibt es bei ~10–15.

### 12.1 Kernel (gesamt 55) → 6 Schritte
1. **(10)** Projektgerüst + Docker Compose (app + db) startet mit Healthcheck.
2. **(12)** Benutzertabelle + Login/Logout (Argon2).
3. **(12)** Datenbank-Abstraktion + erste versionierte Migration.
4. **(15)** Event-Bus (Publish/Subscribe) + ein Beispiel-Event.
5. **(10)** Audit-Log (append-only); alle Aktionen loggen.
6. **(10)** Einstellungen & Firmendaten (CRUD).

### 12.2 Nummerierung (gesamt 65) → 6 Schritte
1. **(10)** Nummern-Tabelle (Jahr, letzte Nummer) + manuelle Vergabe im Testskript.
2. **(15)** Vergabe in DB-Transaktion mit Zeilen-Sperre.
3. **(12)** UNIQUE-Constraint + Parallel-Vergabe-Test (keine Dopplern).
4. **(12)** Jahreswechsel: automatischer neuer Zähler ab 01.01. (Test mit Fake-Datum).
5. **(8)** Audit-Log pro Nummernvergabe.
6. **(12)** Lückenlos-Testsuite (Storno/Korrektur simulieren).

### 12.3 Rechnungsmodus (gesamt 60) → 6 Schritte
1. **(12)** Rechnungstabelle + Entwurf-CRUD (anlegen/bearbeiten).
2. **(12)** Kunden-Vorausfüllung aus Termin (Name/Adresse ins Formular).
3. **(15)** Positionen + Live-Summen (Netto/USt/Brutto).
4. **(12)** DIN-5008-Layout + Firmenbriefkopf aus Einstellungen.
5. **(15)** Finalisieren: Nummer vergeben + Statuswechsel + Termin rot→gelb.
6. **(12)** PDF-Vorschau + Druck.

### 12.4 Buchhaltung (gesamt 70) → 8 Schritte
1. **(12)** Kontoauszug-Upload (CSV) + unverändert speichern (GoBD).
2. **(15)** CSV-Parsing (Bankformate) → Buchungsliste.
3. **(15)** Exakter Abgleich: Rechnungsnummer im Verwendungszweck + Betrag → Auto-Zuordnung.
4. **(15)** Unscharfer Abgleich: Betrag + Kundenname → Vorschlagsliste.
5. **(12)** Bestätigungs-Flow: Mensch bestätigt → Rechnung BEZAHLT, Termin grün.
6. **(15)** Teilzahlungen & Erstattungen (Edge Cases).
7. **(12)** CAMT.053-Unterstützung (zweites Format).
8. **(10)** Manuelle Zuordnung für nicht zuordenbare Buchungen.

### 12.5 Mahnwesen (gesamt 50) → 6 Schritte
1. **(10)** Überfällig-Erkennung (Fälligkeit vorbei + unbezahlt) → Dashboard-Markierung.
2. **(12)** 1-Monats-Regel: automatische Mahnung (Mahnungs-Tabelle).
3. **(12)** Mahn-Textvorlage (Stufe 1) + PDF.
4. **(12)** Druck-Queue → Netzwerkdrucker.
5. **(12)** Stufen 2/3 + Intervalle (konfigurierbar).
6. **(8)** Bei Zahlung: Mahnung → ERLEDIGT.

### 12.6 KI-Assistent (gesamt 85) → 7 Schritte
1. **(12)** LLMProvider-Interface + ein Cloud-Provider; einfacher Chat funktioniert.
2. **(15)** Ein Kernel-Tool (`TerminAnlegen`) via Function-Calling.
3. **(15)** Natürliche Sprache → Tool: „Buche Müller Dienstag 14 Uhr" → Termin entsteht.
4. **(12)** Weitere Tools: `RechnungAbfragen`, `ZahlungZuordnen`.
5. **(12)** Bestätigungsregeln (hochsicher → auto, sonst Vorschlag).
6. **(10)** Audit: Akteur `KI` + bestätigender Mensch (KiAktion-Tabelle).
7. **(15)** Lokales Modell (Ollama) als alternativer Provider + Evaluation.

### 12.7 E-Mail-Assistent (gesamt 80) → 8 Schritte
1. **(12)** IMAP-Anbindung + eingehende Mails listen (read-only).
2. **(15)** LLM-Klassifizierung: Kategorie (Rechnung/Kundenanfrage/Steuerberater/Werbung/Sonstiges).
3. **(15)** Routing Eingangsrechnung → Buchhaltungseintrag (Original unverändert).
4. **(12)** Kundenanfrage → an Mensch weiterleiten (Benachrichtigung + Liste).
5. **(8)** Werbung → archivieren.
6. **(15)** Steuerberater-Modus: Anliegen erkennen (Rechnung/Kontoauszug angefordert).
7. **(15)** Autonome Vorbereitung + Versand (Autonomie-Stufen auto/approval/read-only).
8. **(12)** SMTP-Versand + Audit-Log.

### 12.8 Export (gesamt 60) → 4 Schritte
1. **(10)** CSV-Export (Rechnungen/Zahlungen).
2. **(12)** DATEV-CSV-Format.
3. **(15)** ZUGFeRD (PDF/A-3 mit XML).
4. **(12)** E-Rechnungs-Empfang: eingehendes ZUGFeRD parsen.

### 12.9 PWA-Frontend (gesamt 50) → 4 Schritte
1. **(12)** Responsive Layout-Shell (Navigation, Mobile).
2. **(10)** Manifest + Installierbarkeit („Zum Startbildschirm hinzufügen").
3. **(12)** Offline-Cache für Read-only-Ansichten.
4. **(10)** Feinschliff: Touch-Targets, Dark Mode.

**Kernaussage:** Durch diese Zerlegung bleibt jeder Arbeitsschritt bei Faktor ~10–15. Die schweren Module (70/80/85) sind keine monolithen Brocken, sondern Reihenfolgen leicht gleicher Schritte — die Software wächst in kleinen, stetigen Schritten, jeder mit funktionierendem Zwischenergebnis und Test.

**Einordnung (wichtig):** Die Zerlegung in Schritte mit Faktor ~10–15 ist eine **Arbeitsmethode**, die Entwicklung übersichtlicher und testbarer macht — sie **beseitigt aber nicht die Schwierigkeit der Integration zwischen den Modulen**. Die Schwierigkeitszahlen sind **subjektive Schätzungen**, keine belastbaren Entwicklungsaufwände; Zeitangaben (z. B. MVP 1–8 Wochen) sind eher **optimistische Ziele** als verlässliche Planung.

---

## 13. Risiken & Fallstricke

| Risiko | Gegenmaßnahme |
|---|---|
| NAS als **Single Point of Failure** | tägliche Backups + Offsite-Kopie + optional Zweit-NAS |
| **Stromausfall** beschädigt DB | USV + sauberes Shutdown; PostgreSQL Crash-Recovery |
| **Update bricht etwas** | vor jedem Update Backup + Staging-Test + Rollback-Plan |
| **Internet-Freigabe** unsicher | VPN (Tailscale/WireGuard) statt offenem Port; 2FA |
| **Nummernlücken/Doppel** durch Programmfehler | Transaktion + Zeilen sperre + `UNIQUE`-Constraint + Jahreswechsel-Test |
| **GoBD-Verstoß** (Editieren/Löschen finaler Rechnungen) | finalisierte Rechnungen unveränderbar; Korrekturen nur via Gutschrift; Audit-Log |
| **Zertifikatsablauf** → Zugriff bricht | automatische Let's-Encrypt-Erneuerung + Monats-Check |
| **Datenverlust durch Test** | Tests auf Kopie, nie auf Produktiv-DB |
| **KI halluziniert Termin/Zuordnung** | Bestätigungsregeln (Kap. 4.9); Rechnung bleibt Menschensache; Audit-Log |
| **DSGVO: Kundendaten beim Cloud-LLM** | lokales Ollama oder AV-Vertrag mit Provider; minimale Datenübergabe |
| **LLM-Provider fällt aus / kostet** | steckbarer Provider; Fallback auf rein manuellen Betrieb |
| **E-Mail falsch klassifiziert** | Korrektur durch Mensch (Audit-Log); unklare Mails gehen an den Menschen, nie Rateversuch |
| **Steuerberater-Mail automatisch falsch beantwortet** | Autonomie-Stufen (Default: `approval` bei ungewohnten Anfragen); jeder Versand im Audit-Log |
| **Mail-Credentials kompromittiert** | eigener App-Account/App-Passwort nur für die Software; Secrets separat |
| **Drucker nicht erreichbar bei Auto-Mahnung** | Druckwarteschlange mit Retry + Statusprotokoll (statt Sofortdruck) |
| **Mahnung bei falsch zugeordneter Zahlung** | Mensch bestätigt die erste Mahnung (Kap. 4.6) |

---

## 14. Checkliste / Nächste Schritte

- [x] NAS-Modell & Docker-Fähigkeit prüfen — **entschieden (Nutzer 29.12.2026):** Version 1.0 = Laptop betreibt App + SQL-Datenbank; NAS ist Dateiablage (Archiv, PDFs, Backups). Siehe Kap. 2 & 6.
- [x] Docker-Compose-Gerüst aufsetzen — fertig UND lokal getestet: Stack (app + postgres:17 + nginx-Proxy) gebaut, kompletter Arbeitsfluss gegen echtes PostgreSQL verifiziert (22.12.2026); Deployment-Ziel ist der Laptop (Compose optional), Dateivolumes auf den NAS-Share
- [x] Firmeneinstellungen & Briefkopf hinterlegen — CRUD fertig (`/api/einstellungen/firma`); echte Daten eintragen = Aufgabe des Nutzers
- [x] Kundenanlage + Terminkalender (MVP) — fertig: `/api/kunden` + `/api/termine` mit Ampelsystem (Farbe ereignisgesteuert, nie von Hand)
- [x] Rechnungsmodus vom Termin + fortlaufende Nummerierung + Transaktion — fertig: `/api/rechnungen` (Entwurf vom Termin, Kunden-Pre-fill, finale Nummer transaktionssicher via Kernel-Nummern-Service; PDF/Druck fehlt noch)
- [x] Ampelsystem im Kalender (rot → gelb nach Rechnung, gelb → grün nach vollständiger Zahlung) — fertig, ereignisgesteuert über die Outbox (`RechnungFinalisiert`, `ZahlungZugeordnet` mit `zahlungsstatus`). 0.18.0 (Nutzer-Entscheidung 28.12.2026): GRUEN erst bei BEZAHLT — Teilzahlung lässt den Termin auf GELB, der Vorgang ist erst bei voller Zahlung fertig
- [x] Modus „Wer hat bezahlt?" mit Kontoauszug-Abgleich — fertig für CSV (`/api/buchhaltung/*`, Abgleich über Rechnungsnummer im Zweck + Betrags-Vorschlag mit Bestätigung); CAMT.052/FinTS bleibt als steckbare Zahlungsquelle offen
- [x] Dashboard mit Finanz-KPIs — fertig: `/api/dashboard` (KPI-Kacheln, überfällige + bald fällige Rechnungen, nicht zugeordnete Zahlungen, Kunden-Salden; rein lesend). 0.18.0: zusätzlich Ergebnis-KPIs nach Zu-/Ausfluss-Prinzip (Einnahmen/Ausgaben/Überschuss je Monat und Jahr — dieselbe Quelle wie der EÜR-Export) und Auftragsbestand (angenommene Angebote, noch nicht umgewandelt)
- [x] Mahnwesen-Automatik: 1-Monats-Regel — fertig: Scan meldet mahnfaellige Rechnungen (`RechnungUeberfaellig`), Mahnvorschlag mit Textvorlage, Mensch bestätigt, Zahlung beendet Mahnung; echter Drucktreiber/PDF offen
- [x] KI-Modul: LLM-Provider anbinden (Cloud-API oder lokales Ollama) + Kernel-Tools — fertig: `src/kernel/ki/` (Provider-Interface + 4 Kernel-Tools) und Modul „KI" mit Agent-Schleife; Stub-Provider ohne Konfiguration, Evaluation auf echtem Ollama/Cloud-Modell ausstehend
- [ ] Lokales Testmodell: Ollama auf dem Laptop/separatem PC installieren, Qwen3.5 4B bewerten (Tempo + Tool-Calls)
- [x] KI-Audit-Log (Akteur KI + menschliche Bestätigung) — fertig (0.19.0): `GET /api/ki/audit`, menschliche Bestätigung von KI-Zahlungsvorschlägen im Assistenten-UI
- [x] E-Mail-Anbindung (IMAP/SMTP, eigener App-Account) + KI-Klassifizierung — fertig: Modul „E-Mail" mit Kernel-Dienst (imapflow/nodemailer + Stub), regelbasierte Klassifikation als Deterministen-Kern; KI-Klassifikation darueber liegt offen
- [ ] Steuerberater-Modus: autonomer Unterlagenversand mit Autonomie-Stufen (auto/approval/read-only) — **WIP für die Zukunft** (Nutzer-Entscheidung 29.12.2026); Grundfunktion (Steuerberater-Entwurf aus der E-Mail) existiert bereits
- [x] PDF-Erzeugung & Drucktest — fertig: `/api/druck/rechnung/:id/pdf` und `/api/druck/mahnung/:id/pdf` (pdfkit), Consumer `POST /api/druck/arbeiten` mit Retry bis 3 Versuchen; echter Netzwerkdrucker als Druckziel + ZUGFeRD-Einbettung in PDF/A-3 offen
- [x] Backup-Automatisierung — fertig lokal: `scripts/backup.ps1` (pg_dump/SQLite-Kopie, Aufbewahrung) + `scripts/restore.ps1` (idempotent, Restore-Test via `-ZielDb` verifiziert); NAS-Ziel via `BACKUP_DIR` später einhängen, Hyper Backup/Offsite bleiben NAS-Aufgabe
- [ ] LAN-Zugriff testen, danach VPN/Internet-Freigabe absichern
- [x] Jahreswechsel-Nummernkontrolle einplanen (01.01.) — fertig: `GET /api/nummern/kontrolle` prüft Kontingente, Nummernformat, Jahresbezug (Datum vs. Nummer vs. Zähler) und Doppel-Nummern über Rechnung/Angebot hinweg; Datumsänderung einer finalisierten Position issued die Nummer im neuen Jahr neu (auch als Sicherheitsnetz bei der Finalisierung); Tests in `test/jahreswechsel.test.ts`
- [x] ZUGFeRD-Export für E-Rechnung vorbereiten — fertig: `/api/export/zugferd/:id` erzeugt EN16931-XML (Factur-X); PDF/A-3-Einbettung folgt mit dem Druck-Modul, Empfangs-Parsing offen
- [x] ZahlungsZuordnung (m:n) statt direkter Zahlungsbindung — fertig (`zahlung_zuordnung`, AUTO/MANUELL, Bestätigung)
- [x] Rechnungs-Snapshot bei Finalisierung (unveränderlich) — fertig (Kunde+Firma als JSON-Snapshots)
- [x] Transactional-Outbox für Event-Bus — fertig (Outbox-Tabelle + Event-Loop)
- [x] Druckwarteschlange (DruckAuftrag) — fertig als Tabelle + API (`/api/mahnwesen/:id/druckauftrag`, `/api/mahnwesen/druckauftraege`); echter Drucktreiber folgt mit dem Druck-Modul
- [x] Rechtliches Validierungsmodul (§ 14 UStG) — fertig: `/api/export/validierung` prüft Pflichtangaben je finalisierter Rechnung (vor dem Druck anzeigbar)
- [x] Verfahrensdokumentation + IKS (GoBD) — fertig: `docs/VERFAHRENSDOKUMENTATION.md` (Verfahrensdoku, IKS-Teile, dokumentierter Restore-Test)
- [x] Kassenbuch als separates Buchungsmodul — fertig: Modul „Kassenbuch" (`GET/POST/DELETE /api/kassenbuch`) schreibt Barzahlungen (positiv = Einnahme, negativ = Ausgabe) in die gemeinsame `zahlung`-Tabelle (`quelle='KASSE'`) — Dashboard-Ergebnis-KPIs, EÜR-Export und Zahlungs-Zuordnung sehen sie ohne Sonderfall (eine Quelle der Wahrheit); Loeschen nur ohne bestaetigte Zuordnung, Audit-Spur; Frontend-Ansicht „Kassenbuch"

---

## 15. Umsetzungsstand (automatisch mitgeführt)

**Stand: 29.12.2026 — Software-Version 1.0.0.** Zielplattform festgelegt (Nutzer-Entscheidung 29.12.2026): **Laptop betreibt App + SQL-Datenbank, NAS ist Dateiablage** (Archiv, PDFs, Backups). Alle 222 Tests grün. Phase 1–9 implementiert, dazu Ausbaustufen: Notizen, Geschäftskontakte, Kunden-Karte (Geo), Kassensystem, Lager, Sprachnotizen **gestrichen** (Honor-Hardware noch verschlüsselt — wird nachgeliefert), Steuerberater-Modus **WIP für die Zukunft**.
Diese Liste wird bei jedem größeren Schritt mitgeführt; Details in
`CHANGELOG.md` und `docs/ENTWICKLUNG.md`.

| Roadmap-Phase (Kap. 10) | Status |
|---|---|
| 1 — Grundsystem | **Implementiert** (Backend): Login/Rollen, DB + Migrationen, Kunden-Modul, Firmeneinstellungen/Einstellungen, Audit-Log, Event-Bus mit Transactional-Outbox, Nummern-Service — Tests grün |
| 2 — Kalender | **Implementiert** (Backend): Termine mit Kundenverknüpfung, Zeitbereichs-Abfragen, Ampelsystem ereignisgesteuert (ROT=>GELB=>GRUEN über Outbox-Events; Farbe nie von Hand) |
| 3 — Rechnungssystem | **Implementiert** (Backend): Entwurf vom Termin (n:m `rechnung_termin`), Positionen mit Live-Summen, Finalisierung mit transaktionssicherer Nummer + Snapshots (GoBD) + `RechnungFinalisiert`-Event; PDF/Druck; 0.19.0: Gutschrift-Modul (VOLL/TEIL, GoBD-Korrektur nach Finalisierung, STORNIERT/KORRIGIERT, offene-Summe überall konsistent) |
| 4 — Zahlungssystem | **Implementiert** (Backend): CSV-Import mit Spalten-Erkennung, m:n-ZahlungsZuordnung (AUTO über Rechnungsnummer im Zweck; Betrags-Vorschlag mit Menschenbestätigung; manuell), Zahlungsstatus-Pflege, Modus „Wer hat bezahlt?", `ZahlungZugeordnet`-Event ans Ampelsystem; 0.19.0: CAMT.052/053-Import (`parseCamt` + `POST /api/buchhaltung/camt-import`) + Erstattungs-Edge-Cases (negative Buchungen, Rückgabe nach Zahlung) |
| 5 — Finanzübersicht | **Implementiert** (Backend): `/api/dashboard`-Aggregat (KPIs inkl. Ergebnis-KPIs nach Zu-/Ausfluss-Prinzip: Einnahmen/Ausgaben/Überschuss je Monat/Jahr, Auftragsbestand; überfällige/bald fällige Rechnungen, offene Buchungen, Kunden-Salden; rein lesend, ohne eigene Schreibpfade) |
| 6 — Mahnwesen | **Implementiert** (Backend): 1-Monats-Regel-Scan (`RechnungUeberfaellig`), automatische Mahnvorschläge mit Textvorlagen, Mensch bestätigt (Stufe steigt), Zahlung => ERLEDIGT, Druckwarteschlange; 0.19.0: echtes Netzwerkdrucker-Ziel via `drucker_url`-Einstellung (PDF-POST) |
| 7 — Steuer- & Export | **Implementiert** (Backend): CSV-Export für den Steuerberater (USt-Zusammenfassung + Rechnungsdetail, DATEV-fähig), ZUGFeRD/Factur-X-XML (EN16931) je finalisierter Rechnung, § 14 UStG-Prüfung vor dem Druck; 0.19.0: E-Rechnungs-Empfang (ZUGFeRD/Factur-X-Import + E-Mail-Anhang-Routing, GoBD-Original) + Schrift-Einbettung in allen PDFs (PDF/A-3-Vorstufe; strenge veraPDF-Validierung steht aus) |
| 8 — KI-Assistent | **Implementiert** (Backend): steckbarer LLM-Provider (OpenAI-kompatibel/Ollama/Stub), Kernel-Tools (terminAnlegen, rechnungAbfragen, zahlungZuordnen, dashboardFragen), Agent-Schleife, Audit mit Akteur KI; 0.19.0: KI-Audit-Log mit menschlicher Bestätigung von KI-Zahlungsvorschlägen + Evaluation-Harness (`scripts/ki-evaluation.ts`, 4/4 Fälle bestanden mit Subagent-Klon als LLM-Partner) |
| 9 — E-Mail-Assistent | **Implementiert** (Backend): IMAP/SMTP als austauschbare Interfaces (imapflow/nodemailer, Stub ohne Konfiguration), regelbasierte Klassifikation (Filter-Kette 29.12.2026: Kunden-DB => WERBUNG => Whitelist/Betreff => SONSTIGES), Zahlungsmails werden gekennzeichnet (Routung `ZAHLUNG_ERKENNT`) aber nicht mehr automatisch gebucht (Produktentscheidung: nur Bankauszug-Import und Kassenbuch erzeugen Zahlungen), Steuerberater-Entwurf mit Uebersicht offener Rechnungen; KI-Klassifikation als naechster Schritt offen |

**Bauphasen (Kap. 12) — abgeschlossen:**
- 12.1 Kernel: Schritte 1–6 umgesetzt (Gerüst+Compose, Benutzer/Login/Argon2id,
  DB-Abstraktion+Migrationen, Event-Bus+Outbox, Audit-Log, Einstellungen/Firmendaten).
- 12.2 Nummerierung: Schritte 1, 2, 4, 5 umgesetzt (Tabelle, transaktionssichere
  Vergabe mit Zeilen-Sperre, Jahreswechsel-Test, Audit-Anbindung); Schritt 3
  (UNIQUE auf `rechnung.nummer`) kommt mit Phase 3, Schritt 6 (Lückenlos-Testsuite)
  teilweise durch den Atomicity-Test abgedeckt. 0.18.0: Jahreswechsel-Nummernkontrolle
  nachgereicht — `src/kernel/numbering/kontrolle.ts` + `GET /api/nummern/kontrolle`
  (Kontingent je Jahr, Nummernformat, Jahresbezug, Doppel-Nummern quer durch
  Rechnung/Angebot), Re-Issue bei Jahreswechsel der Datumsänderung (Rechnung und
  Angebot, PUT + Finalisierungs-Sicherheitsnetz), Tests `test/jahreswechsel.test.ts`.
- Modul Kalender (Phase 2; in Kap. 12 nicht separat aufgeführt): umgesetzt —
  Termine-CRUD, Zeitbereichs-Abfragen, Ampelsystem per Event-Abonnement
  (`RechnungFinalisiert`, `ZahlungZugeordnet`) mit Tests.
- 12.3 Rechnung: Schritte 1–6 umgesetzt (Entwurfs-CRUD, Pre-fill aus Termin,
  Positionen + Live-Summen, Datenstruktur für Briefkopf, Finalisierung mit
  Nummernvergabe + Snapshots + Event); PDF-Layout/Druck als Schritt 6 erledigt
  über das Modul „Druck" (PDF per pdfkit, 0.19.0: Netzwerkdrucker-Ziel via
  `drucker_url`). Gutschrift als GoBD-Korrektur nach Finalisierung umgesetzt
  (0.19.0): VOLL/TEIL, eigene Nummerierung (`praefix_gutschrift`),
  STORNIERT/KORRIGIERT-Status, offene-Summe überall konsistent, UI im
  Rechnungs-Editor.
- Modul Buchhaltung (Phase 4; Kap. 12.4): Schritte 1–8 umgesetzt
  (CSV-Upload append-only, Parsing mit Kopfzeilen-Erkennung, exakter Abgleich
  über Rechnungsnummer, Betrags-Vorschlag, Bestätigungs-Flow => BEZAHLT +
  Termin gruen, manuelle Zuordnung). 0.19.0: Schritt 6 (Erstattungen)
  abgeschlossen (negative Buchungen mit Rechnungszuordnung als negative
  Auto-Zuordnung; Rueckgabe nach Zahlung als eigene Buchung), Schritt 7
  (CAMT.052/053-Import) umgesetzt (`parseCamt`, Doppel-Import-Schutz).
  Zusaetzlich: E-Rechnungs-Empfang (Eingangsbelege-Modul mit GoBD-Original).
- Modul Dashboard (Phase 5): umgesetzt — Aggregat-Endpoint mit KPI-Kacheln,
  Ueberfaellig- und Faellig-Bald-Listen, nicht zugeordnete Zahlungen und
  Kunden-Salden; rein lesend, mit Tests. 0.18.0: Ergebnis-KPIs (Einnahmen/
  Ausgaben/Ueberschuss je Monat und Jahr nach Zu-/Ausfluss-Prinzip, gleiche
  Quelle wie der Euer-Export) und Auftragsbestand (angenommene Angebote,
  nicht umgewandelt) ergänzend — Anforderung aus REVIEW-MEMO-0.16.0 §5
  ("Umsatz != Ergebnis"), umgesetzt nachdem Phase 1–2 (Geld-Richtigkeit)
  erledigt sind.
- Modul Mahnwesen (Phase 6; Kap. 12.5): umgesetzt — 1-Monats-Regel-Scan,
  Mahnstufen mit Textvorlagen aus Einstellungen, Mensch bestätigt die Mahnung,
  Zahlung beendet die Mahnung (ERLEDIGT), Druckwarteschlange mit Statusprotokoll.
  PDF-Rendering erledigt über das Modul „Druck"; 0.19.0: Netzwerkdrucker-Ziel
  via `drucker_url`-Einstellung (PDF-POST an das Ziel, sonst Datei-Ablage).
- Modul Export (Phase 7; Kap. 12.6): Schritte 1–3 umgesetzt (DATEV-fähiger
  CSV-Export fuer den Steuerberater; ZUGFeRD/Factur-X-XML nach EN16931 als
  Download), dazu § 14 UStG-Pruefung als eigenes Modul-Endpoint. 0.19.0:
  Schritt 3 (E-Rechnungs-Empfang) umgesetzt — ZUGFeRD/Factur-X als XML oder
  PDF importierbar (zlib-Stream-Extraktion, da pdf-lib Anhänge nur schreiben
  kann), EN16931-Standard UND eigenes Export-Format geparst, GoBD-Original
  unveraendert als Base64; E-Mail-Anhaenge werden automatisch als
  E-Rechnung geroutet. PDF/A-3: Schrift-Einbettung erledigt (Arial-TTF in
  allen PDFs); strenge veraPDF-Validierung (XMP/ICC-Profil) steht aus.
- Modul Druck (PDF-Erzeugung): umgesetzt — `GET /api/druck/rechnung/:id/pdf`,
  `GET /api/druck/mahnung/:id/pdf` und `GET /api/druck/gutschrift/:id/pdf`
  (pdfkit, Briefkopf aus Snapshots), austauschbares `Druckziel`-Interface,
  Consumer `POST /api/druck/arbeiten` mit Retry bis 3 Versuchen und
  Statusprotokoll. 0.19.0: echtes Netzwerkdrucker-Ziel (`drucker_url` =>
  PDF-POST an `httpDruckerZiel`), Arial-Schrift-Einbettung in allen PDFs
  (metrisch zu Helvetica — Layout unveraendert, ~18-KB-Subsets).
- Modul KI (Phase 8; Kap. 12.6): umgesetzt — Kernel-Dienst mit LLMProvider-
  Interface (OpenAI-kompatibel/Ollama/Stub), vier Kernel-Tools, Agent-Schleife,
  Audit mit Akteur „KI". 0.19.0: KI-Audit-Log (`GET /api/ki/audit`) mit
  menschlicher Bestätigung von KI-Zahlungsvorschlägen (UI im Assistenten);
  Evaluation-Harness `scripts/ki-evaluation.ts` (`npm run ki:eval`) — 4/4
  Faelle bestanden mit Subagent-Klon als LLM-Partner
  (`docs/ki-evaluation-results.md`); echter externer LLM-Provider bleibt
  Konfigurationsfrage.
- Modul E-Mail (Phase 9; Kap. 12.8/4.10): umgesetzt — IMAP/SMTP-Interfaces
  (imapflow/nodemailer + Stub), regelbasierte Klassifikation, Zahlungsmails
  als Buchung, Steuerberater-Entwurf; 0.19.0: eingehende Mails mit
  E-Rechnung-Anhängen werden automatisch in die Buchhaltung geroutet
  (Event `ERechnungEmpfangen`, Quellen-Tracking EMAIL); KI-Klassifikation offen.
- 12.7 Kassenbuch: umgesetzt (0.18.0) — eigenes Buchungsmodul fuer Barzahlungen;
  schreibt in die gemeinsame `zahlung`-Tabelle (`quelle='KASSE'`), damit
  Dashboard, Euer-Export und Zahlungs-Zuordnung ohne Sonderfall davon sehen;
  Verfahrensdokumentation bleibt offen.
- Integration-Kette (Prinzip "Integration vor Funktionen", REVIEW-MEMO §6.1):
  umgesetzt — `test/kette.test.ts` prueft die komplette Kette
  Kalender → Zeiterfassung → Rechnung → Zahlung → Mahnwesen → Kundenakte →
  Dashboard in einem Test, inklusive Ampel-Farben, Teilzahlung, CSV-Zahlung
  mit Auto-Zuordnung, Mahnstufen und Nummern-Kontrolle am Ende.
- 12.9 PWA-Frontend: umgesetzt (Public-Ordner `public/`: Login, Dashboard,
  Kunden, Termine mit Ampel, Rechnungen, Buchhaltung, Mahnwesen,
  Firmendaten; inzwischen React/Vite (`frontend/`, Build nach `public/`),
  Hash-Routing; Service-Worker-Shell + Manifest; visueller Check gegen den
  laufenden Stack).

**Bekannte Limits:** Docker-Compose-Stack ist lokal gebaut und getestet
(app + postgres:17 + nginx, kompletter Arbeitsfluss verifiziert); Zielplattform
1.0 ist der Laptop (Compose optional) — Deployment auf den Laptop ist die
offene Nutzerwegaufgabe, Dateivolumes zeigen auf den NAS-Share.
Steuerberater-Modus ist **WIP für die Zukunft** (Nutzer-Entscheidung 29.12.2026);
Sprachnotizen-Modul ist gestrichen, bis die Honor-Hardware verfügbar ist.
PWA-Frontend als Browser-Oberfläche über alle Module (React/Vite), kein 2FA,
kein Rate-Limiting (Prototype-Niveau, s. Doku Kap. 9). Strenge PDF/A-3-
Validierung (veraPDF) steht aus — Schrift-Einbettung ist erledigt.

---

*Dieses Dokument ist ein theoretisches Design/Plan (**Version 2.0**, technisch korrigiert nach externer Review) und keine fertige Implementierung. Die gesetzlichen Angaben (GoBD 8-Jahre-Aufbewahrung, § 14 UStG ohne Zwang zur Lückenlosigkeit, E-Rechnung-Fristen 2025/2027/2028, Kassenbuch/TSE) wurden nach dem aktuellen Gesetzestext abgeglichen — bitte dennoch vor Inbetriebnahme gegen aktuelle Fachquellen/Finanzamt-Informationen verifizieren. **Bewusst vertagt / WIP** (Nutzer-Entscheidungen): Steuerberater-Modus mit Autonomie-Stufen = WIP für die Zukunft; Sprachnotizen-Modul = gestrichen bis die Honor-Hardware (aktuell verschlüsselt) nachgeliefert wird; Sicherheitshärtung des E-Mail-/KI-Moduls (untrusted Inhalte, Allowlists); lokales Modell ggf. auf separatem PC.*