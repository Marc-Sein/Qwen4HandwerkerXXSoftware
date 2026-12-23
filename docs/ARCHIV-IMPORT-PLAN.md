# EINMALIGER MIGRATIONSAUFTRAG — Procurator → HandwerksPro (Agenten-Auftrag)

Stand: 23.12.2026 — **AUSGEFÜHRT.** Die Migration ist durchgelaufen und
verifiziert. Konkrete Durchführung + reproduzierbare Anleitung siehe
`procurator-migration/ANLEITUNG.md`. Ergebnis: 5793 Kunden, 2572 Rechnungen,
3366 Belege importiert; Dashboard unverändert.
Quellsoftware: Procurator (alte Handwerker-Software; Access-MDB-Dateien +
MSSQL14.SQLEXPRESS, Daten auf Laufwerk A:). Ziel: dieses Repository.

---

## 1. Gedanken (geändert: kein Import-Feature, sondern ein einmaliger Auftrag)

**Kein wiederverwendbares Import-Modul / keine Import-Funktion.** Die Migration
ist ein **einmaliger Auftrag für einen Agenten**. Sobald die Daten einmal im
System sind, wird der Auftrag **nie wieder gebraucht** — es gibt keinen Knopf,
keinen wiederholbaren Import, kein „Archiv"-Verwaltungs-Feature.

Feste Entscheidungen (bleiben aus/frueher unveraendert):

1. **Option B:** Eigener Archiv-Bereich — **eigene Tabellen**, keine
   Beimischung in die Live-Daten.
2. **Alle Kundendaten uebernehmen** (Kunden unabhaengig vom Alter) → in die
   echte `kunde`-Tabelle (suchbar, fuer neue Arbeit nutzbar).
3. **Rechnungen + Belege nur der letzten 10 Jahre** → in die Archiv-Tabellen.
4. **Alle uebernommenen Rechnungen gelten als erledigt** (Zahlungsstatus
   BEZAHLT) — als „Archiv" gekennzeichnet, nicht als Live-Fall.
5. **Dashboard, Mahnwesen, Buchhaltung und Hinweise bleiben unberuehrt.**

## 2. Was entfaellt (gegenueber demfrueheren Import-Modul-Plan)

- **Kein Import-Endpunkt** als Produkt-Feature (`POST /api/archiv/import` entfaellt).
- **Keine Idempotenz-/Re-Run-Maschinerie** — es wird genau einmal geschrieben.
- **Kein Feature-Flag** (`modul.archiv.aktiv` entfaellt).
- **Keine `archiv_import_lauf`-Tabelle** — der Agent liefert einen Bericht,
  keine dauerhafte Lauf-Historie.
- **Kein eigenes „Archiv"-Modul mit autoload/Manifest** — die Archiv-Tabellen
  sind eine **einmalige Schema-Ergaenzung**, kein vollwertiges Modul.
- **Kein Pflicht-Frontend-Modul** — Abruf der Historie happens ueber DB /
  KI-Assistent (siehe Kap. 6); ein separates UI ist optional, nicht Pflicht.

## 3. Was bleibt (Datenmodell + Entscheidungen)

- **Kunden → echte `kunde`-Tabelle** (bestehendes Schema, unveraendert).
  Import-Kunden werden ueber ein Marker-Feld erkennbar (z. B. `notizen` /
  `erstellt_von = "IMPORT"`), damit sie von neu angelegten Kunden
  unterscheidbar bleiben.
- **Rechnungen + Belege → eigene Archiv-Tabellen** (einmalige Schema-Ergaenzung),
  alle als **BEZAHLT/erledigt**, Original-Nummer als TEXT (kein Nummern-Service).
- **10-Jahres-Filter** auf Rechnungen/Belege; **alle** Kunden ohne Altersfilter.
- **Dashboard-Immunitaet** durch getrennte Tabellen (siehe Kap. 4).

Der Agent haelt das Kunden-Dedup-Mapping **waehrend des einmaligen Laufs**
(temporar, nicht dauerhaft persistiert). Eine dauerhafte Mapping-Tabelle ist
optional (nur falls Herkunfts-Tracebarkeit gewuenscht) — Standard ist: keine.

## 4. Warum getrennte Tabellen die Dashboard-Immunitaet garantieren

Das Dashboard liest (verifiziert in `src/modules/dashboard/index.ts`) nur
`rechnung`, `zahlung`, `zahlung_zuordnung` und `kunde`. Archiv-Tabellen werden
von keiner dieser Aggregaten gelesen → **Null Einfluss, ohne dass
Dashboard-Code angefasst werden muss.** Kunden-Salden entstehen aus
`rechnung`; archivierte Rechnungen liegen nicht in `rechnung` → Salden bleiben
unverfaelscht. Derselbe Mechanismus schuetzt Mahnwesen-Scan, „Wer hat bezahlt?"
und den Hinweise-Service.

## 5. Der Agenten-Auftrag (was der Agent EINMAL tut)

Der Auftrag ist ein einmaliger, selbststaendiger Job. Reihenfolge:

1. **Inventar (nur lesend auf A:):** Pruefen, welche MDB-/MSSQL-Datei welche
   Entitaet haelt (Kunden, Rechnungen, Belege). Format-Check der MDB-Dateien
   (Jet 3.x/4.x vs. ACE). Erst danach Mapping festlegen — **welche Datei ist
   Source of Truth pro Entitaet.**
2. **Extraktion + Bereinigung:** Relevante Tabellen lesen; Kodierung
   Windows-1252/ANSI → UTF-8; Trim/Whitespace-Kollabierung; Datum → ISO-8601;
   Betraege Dezimalkomma → Punkt; **Dedup** ueber normalisierten
   Name+PLZ/Ort+Strasse.
3. **10-Jahres-Filter:** Rechnungen/Belege mit `datum >= heute − 10 Jahre`;
   Kunden ohne Datumsfilter.
4. **Schema einmalig anlegen:** Archiv-Tabellen erstellen (einmalige
   Migration oder direkt — siehe Kap. 6/7).
5. **Daten schreiben (einmalig):**
   - Kunden in `kunde` (Dedup gegen vorhandene Zeilen; Marker `erstellt_von
     = "IMPORT"`).
   - Rechnungen/Belege in die Archiv-Tabellen, `status`/`zahlungsstatus`
     fest **BEZAHLT**, `kunde_id` aus dem waehrend des Laufs gepflegten Mapping.
6. **Verifikation:** Zaehler pruefen (wie viele Kunden/Rechnungen/Belege),
   Umlaute pruefen, **Dashboard-Immunitaet pruefen** (Dashboard-Zaehlor unveraendert).
7. **Bericht + Abschluss:** Der Agent liefert eine Zusammenfassung (Zahlen,
   Ueberprungene, unklare Dedup-Treffer). Danach ist der Auftrag **erledigt
   und wird nie wieder gebraucht.**

## 6. Datenmodell (eigene Tabellen, einmalige Schema-Ergaenzung)

```sql
-- Archivierte Rechnungen (letzte 10 Jahre), immer erledigt
CREATE TABLE IF NOT EXISTS archiv_rechnung (
  id {{AUTOINCREMENT}},
  quelle TEXT NOT NULL,            -- 'procurator'
  quell_id TEXT NOT NULL,
  kunde_id INTEGER NOT NULL REFERENCES kunde(id),
  alte_nummer TEXT NOT NULL,       -- Original-Nummer als TEXT, kein
                                    -- Nummern-Service => kein Konflikt
  datum TEXT NOT NULL,
  leistung_datum TEXT,
  netto REAL NOT NULL DEFAULT 0,
  ust REAL NOT NULL DEFAULT 0,
  brutto REAL NOT NULL DEFAULT 0,
  waehrung TEXT NOT NULL DEFAULT 'EUR',
  status TEXT NOT NULL DEFAULT 'BEZAHLT',
  zahlungsstatus TEXT NOT NULL DEFAULT 'BEZAHLT',
  kunde_snapshot TEXT,             -- GoBD-Treue: Namen/Adresse eingefroren
  firma_snapshot TEXT,
  notiz TEXT NOT NULL DEFAULT 'Import aus Procurator',
  importiert_am TEXT NOT NULL,
  UNIQUE (quelle, quell_id)
);

CREATE TABLE IF NOT EXISTS archiv_rechnungspost (
  id {{AUTOINCREMENT}},
  archiv_rechnung_id INTEGER NOT NULL REFERENCES archiv_rechnung(id) ON DELETE CASCADE,
  pos_nr INTEGER NOT NULL,
  beschreibung TEXT NOT NULL,
  menge REAL NOT NULL,
  einzelpreis REAL NOT NULL,
  ust_satz REAL NOT NULL
);

-- Belege (letzte 10 Jahre), optional Rechnungsbezug
CREATE TABLE IF NOT EXISTS archiv_beleg (
  id {{AUTOINCREMENT}},
  quelle TEXT NOT NULL,
  quell_id TEXT NOT NULL,
  kunde_id INTEGER NOT NULL REFERENCES kunde(id),
  archiv_rechnung_id INTEGER REFERENCES archiv_rechnung(id),  -- nullable
  datum TEXT NOT NULL,
  typ TEXT NOT NULL DEFAULT '',
  betrag REAL NOT NULL DEFAULT 0,
  beschreibung TEXT NOT NULL DEFAULT '',
  datei TEXT NOT NULL DEFAULT '',  -- optionaler Pfad zum Scan/PDF
  importiert_am TEXT NOT NULL,
  UNIQUE (quelle, quell_id)
);
```

Bewusst **ohne DELETE** auf Kundenbezug (Kunde wird referenziert, wie im
`kunden`-Modul). `archiv_rechnung` hat keine UNIQUE auf `alte_nummer`
(Altdaten koennen Duplikat-Nummern haben — das ist erlaubt).

**Keine `archiv_kunde`-Mapping-Tabelle im Standard** (dedup happens im
Agenten-Lauf). Optional, falls Herkunfts-Tracebarkeit gewuenscht: eine
schlanke `archiv_kunde(quelle, quell_id, kunde_id)`-Tabelle.

## 7. Schema anlegen — wie

Zwei cleanere Optionen fuer eine einmalige Schema-Ergaenzung:

- **(a) Einmalige Migration** im bestehenden Migration-System (als einfache
  `000X_archiv.ts` mit den obigen Tabellen) — bleibt schema-konsistent und
  wird bei jedem Start idempotent angewendet. **Empfohlen**, weil das Repo
  bereits versionierte Migrationen hat.
- **(b) Der Agent legt die Tabellen direkt an** (einmaliges DDL) — noch
  weniger footprint, aber ausserhalb des Migration-Systems.

Der Agent fuellt in beiden Faellen die Daten **einmalig**.

## 8. Abruf der Historie danach (kein Import-UI noetig)

Die Historie liegt in der DB und ist **abrufbar** — ohne Import-Knopf:

- **Per DB-Abfrage:** Die Archiv-Tabellen sind normal querybar.
- **Ueber den KI-Assistenten (empfohlener Weg):** Das System hat bereits einen
  KI-Assistenten mit Kernel-Tools. Ein schlankes „Frage das Archiv"-Tool
  (Kunde suchen, dessen archivierte Rechnungen/Belege zeigen) macht die
  Historie alltagstauglich abrufbar — **optional**, aber der natuerliche Weg.
- **Minimaler Read-only-View (optional):** Eine einfache Liste/Suche im
  Frontend, falls visuelles Nachschlagen gewuenscht ist. Kein Pflicht-Feature.

Da es ein einmaliger Auftrag ist, gibt es **kein „Archiv"-Modul mit Manifest,
Feature-Flag und Verwaltungs-UI** — nur die Tabellen + (optional) ein
KI-Tool oder ein simpler View.

## 9. Risiken und offene Punkte

- **MDB-Format-Alter** (Jet 3 vs. 4 vs. ACE) → Reader-Wahl; Fallback-Konvertierung.
- **MSSQL-Express-Daten:** Ordner enthaelt Instanz-DBs — Anhaengen/Restaurieren
  im Inventar-Schritt klaeren.
- **Tabellen-Semantik unbekannt** → Inventar entscheidet Source of Truth.
- **Kundendedup-Qualitaet** ueber 10+ Jahre (Namensvarianten) → normalisierte
  Keys + Review-Liste fuer unklare Treffer (der Agent meldet diese im Bericht).
- **Belege ohne Rechnungsbezug** → FK nullable, trotzdem uebernehmbar.
- **Stichtag:** welches Datumsfeld definiert die 10 Jahre (Rechnungsdatum).
- **GoBD:** Archiv ist keine GoBD-Ablage; alte Nummer + Datum + Betraege bleiben
  als TEXT/Daten erhalten, keine Umnummerierung.
- **Nummern-Service:** unangetastet (Archivnummern als TEXT in eigener Tabelle).
- **Backup:** Archiv liegt in derselben DB → `backup.ps1`/`restore.ps1`
  decken es mit ab.

## 10. Aufwand (theoretisch, einmalig)

- **Inventar + Extraktion:** mittel — Formatanalyse dominiert (einmalig).
- **Schema + Daten schreiben:** klein–mittel — der Agent erledigt das in einem
  Lauf; kein Modul-Bau, kein UI-Zwang.
- **Verifikation + Bericht:** klein.
- **Gesamt:** ein einmaliger Agenten-Auftrag; danach **nie wieder noetig**.