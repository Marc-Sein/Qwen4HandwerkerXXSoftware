# Review-Memo & Zukunftsplan — HandwerksPro 0.16.0

**Datum:** 2026-12-23
**Anlass:** Externes Review (statische Quellcode-Prüfung) + eigene Verifikation gegen den Code
**Status:** Abgeschlossen — **Phase 1–5 erledigt** (2026-12-25, Auslieferung als 0.17.0). Dieses Dokument bleibt die Grundlage für die Remaining-Arbeit.

**Nachtrag 28.12.2026 (0.18.0):** Die drei offenen Punkte aus diesem Memo sind abgearbeitet:
§5 "Umsatz != Ergebnis" → Dashboard zeigt jetzt Einnahmen/Ausgaben/Überschuss
(Monat+Jahr, Zu-/Ausfluss-Prinzip, gleiche Quelle wie der EÜR-Export) und
Auftragsbestand — umgesetzt, weil Phase 1–2 (Geld-Richtigkeit) erledigt sind.
§6.1 "Integration vor Funktionen" → `test/kette.test.ts` prüft die komplette
Kette Kalender → Zeiterfassung → Rechnung → Zahlung → Mahnwesen → Kundenakte →
Dashboard in einem Test. Dazu die beiden Plan-Punkte Kap. 14:
Jahreswechsel-Nummernkontrolle (`/api/nummern/kontrolle`, Re-Issue bei
Datumsänderung, Tests) und das Kassenbuch-Modul (Barzahlungen in die
gemeinsame `zahlung`-Tabelle, `quelle='KASSE'` — bewusst KEIN neues Domain-Modul
mit eigener Tabelle/Events, sondern Konsolidierung auf einer Quelle, §6.5).

---

## 1. Kurzfazit: Ist das Review relevant?

**Ja, stark relevant.** Die meisten konkreten Punkte des Reviewers stimmen bei Prüfung am Code. Vor allem die drei Top-"Tagesgeschäft"-Fehler (doppelte Bankbuchung, unbegrenzte Zahlungszuordnung, doppelte Zeitabrechnung) sind **im Code bestätigt**.

**Der wertvollste strategische Punkt** (stimme voll zu): Die Schwachstellen liegen nicht in einzelnen Modulen, sondern an den **Übergängen zwischen den Modulen**. Die Kette

`Kalender → Zeiterfassung → Rechnung → Zahlungseingang → Mahnwesen → Kundenakte → Dashboard`

muss zuverlässig durchgehend funktionieren. Integrations-Richtigkeit vor neuen Funktionen.

---

## 2. Verifizierte Befunde (Stand 2026-12-23, gegen Code geprüft)

### A. Bestätigte echte Fehler — hohe Priorität

| # | Befund | Fundstelle | Status |
|---|--------|------------|--------|
| 1 | **Bankumsätze können mehrfach importiert werden.** Jeder Umsatz wird mit `externe_id = null` gespeichert, kein Duplikat-Check. Derselbe Zeitraum zweimal importiert → doppelte Buchungen, verfälscht Zuordnungen & Übersicht. | `src/modules/buchhaltung/index.ts:288-294` | ✅ bestätigt |
| 2 | **Manuelle Zahlungszuordnung nicht begrenzt.** `POST /api/buchhaltung/zuordnungen` prüft nicht, ob der zugeordnete Betrag noch verfügbar ist. Eine 500-€-Zahlung kann mehrfach/überhöht zugeordnet werden. | `src/modules/buchhaltung/index.ts:469-513` | ✅ bestätigt |
| 3 | **Auto-Zuordnung vertraut der Rechnungsnummer zu stark.** Findet sie die Nummer im Verwendungszweck, wird sofort bestätigt (`bestaetigt=1`) mit dem vollen Zahlungsbetrag — **ohne** Abgleich mit dem offenen Rechnungsbetrag. | `src/modules/buchhaltung/index.ts:205-216` | ✅ bestätigt |
| 4 | **Kunden-Salden falsch / inkonsistent.** `gesamt_bezahlt` zählt auch unbestätigte Zuordnungen mit (kein `bestaetigt=1`-Filter); `offener_betrag` zieht Teilzahlungen nicht ab. Das Dashboard rechnet anders (`brutto − zugeordnet`). → Kundenübersicht ≠ Dashboard. | `src/modules/kunden/index.ts:87-93` vs. `buchhaltung:609-631` | ✅ bestätigt |
| 5 | **Arbeitszeiten können mehrfach abgerechnet werden.** `holeZeitPositionen()` holt alle abgeschlossenen `zeit_eintrag`-Zeilen eines Termins, ohne "bereits abgerechnet"-Kennzeichnung. Zwei Rechnungen aus demselben Termin → dieselben Stunden doppelt. | `src/modules/rechnung/index.ts:215-220` | ✅ bestätigt |

### B. Bestätigt, kleinere Punkte

| # | Befund | Fundstelle | Status |
|---|--------|------------|--------|
| 6 | **Feld.tsx setzt 19 % USt fest** für aus Feldnotizen erzeugte Positionen — sollte den `ust_satz`-Einstellungswert nutzen. | `frontend/src/views/Feld.tsx:177` | ✅ bestätigt |
| 7 | **ZUGFeRD nutzt Steuerkategorie-Code `S` für alle Steuersätze** — sollte differenzieren (S/Z/E, ermäßigter Satz, Kleinunternehmer §19 UStG). | `src/modules/export/index.ts:236` | ✅ bestätigt |
| 8 | **Steuernummer und USt-IdNr werden vermischt** — `firma.steuer_nr \|\| firma.ust_id`; in EN16931 sind das zwei getrennte Registrations-IDs. | `src/modules/export/index.ts:184` | ✅ bestätigt |
| 9 | **KI-Tool `terminAnlegen` legt direkt an** — keine Benutzer-Bestätigung, nur minimale Validierung (keine Datumsprüfung, kein `ende > beginn`, umgeht den Kalender-Endpoint). | `src/kernel/ki/tools.ts:75-110` | ✅ bestätigt |

### C. Plausibel (Reviewer), im Detail nicht voll verifiziert

| # | Befund | Status |
|---|--------|--------|
| 10 | **CalDAV ist kein echter bidirektionaler Sync.** Import (neu) + Export (neu, `caldav_uid IS NULL`) existieren; **Änderungen** bestehender Termine werden weder zurück aufs NAS gepusht noch vom NAS übernommen. | ✅ Richtung bestätigt (`kalender/index.ts:266-371`) |
| 11 | **Zeiterfassung nicht mit Mitarbeitern verknüpft.** Zeit hängt am Termin, nicht an einer Person; gleichzeitige Erfassung mehrerer Monteure nicht sauber abbildbar. | plausibel |
| 12 | **E-Mail-Antwortentwürfe sind fest programmierte Textbausteine;** dem Frontend fehlt die vollständige Bearbeitungs-/Versandoberfläche für Entwürfe. (Hinweis: ein vorbereiteter Entwurf für **Steuerberater-Anfragen** existiert bereits — `email/index.ts:119`.) | teilweise bestätigt |
| 13 | **DATEV-Export ist eine CSV-Übersicht, keine echte DATEV-Buchungssatzdatei** mit Kontenzuordnung. | plausibel |
| 14 | **ZUGFeRD ist eigenständige XML, keine PDF/A-3 mit eingebettetem XML.** | plausibel |

---

## 3. Was der Reviewer bewusst NICHT empfiehlt (Ich stimme zu)

- **Keine neuen Module** — erst einmal konsolidieren, was es gibt.
- **Rechnungsarchitektur nicht umbauen** — sie ist solid (Entwurf-/Finalisierungstrennung, eingefrorene Kunden-/Firmendaten, unveränderliche finalisierte Rechnungen). Schnittstellen & Geschäftslogik verbessern.
- **Kalender behalten und ausbauen** — Außendienst → Zeiterfassung → Rechnung ist eine der stärksten Ideen.
- **Kunden nicht zum Voll-CRM machen** — lieber eine gute Kundenakte, die Infos aus anderen Modulen bündelt.
- **Steuer/Export vorerst als Prototyp** behandeln — realistische Bezeichnungen, nicht "fertige DATEV-/ZUGFeRD-Schnittstelle".

---

## 4. Zukunfts-To-do-Plan (priorisiert)

### Phase 1 — Geld-Richtigkeit (Buchhaltung + Kunden) · höchste Priorität ✅ erledigt
- [x] **Bankimport-Duplikatschutz** — `externe_id` setzen bzw. Duplikat-Check / Unique-Constraint, damit erneuter Import keine Doppelbuchungen erzeugt.
- [x] **Zahlungszuordnung begrenzen** — bei manueller Zuordnung (und Bestätigung) prüfen, dass der Betrag den noch verfügbaren Rest der Zahlung nicht überschreitet.
- [x] **Auto-Zuordnung: Betragsabgleich** — bei nur numerischer Übereinstimmung nicht automatisch bestätigen; Zahlungsbetrag gegen offenen Rechnungsbetrag prüfen (Teil-/Überzahlung behandeln).
- [x] **Kunden-Salden korrigieren** — `gesamt_bezahlt` nur aus bestätigten Zuordnungen; `offener_betrag` zieht Teilzahlungen ab; **Kundenübersicht und Dashboard angleichen** (eine Quelle der Wahrheit).

### Phase 2 — Zeit-/Rechnungs-Richtigkeit ✅ erledigt
- [x] **Doppelabrechnung Arbeitszeiten schützen** — abgerechnete `zeit_eintrag`-Zeilen kennzeichnen (oder pro Rechnung nachverfolgen), damit dieselben Stunden nicht in zwei Rechnungen landen.
- [x] **Feld.tsx: `ust_satz`-Einstellung** statt fest 19 % nutzen.

### Phase 3 — Steuer & Export · **Steuerberater zuerst** (siehe §5) ✅ erledigt
- [x] **USt-Logik vereinheitlichen** — korrekte Steuerkategorie-Codes je Satz (S/Z/E, ermäßigt), korrekte Kleinunternehmer-(§19-UStG-)Behandlung; Steuernummer vs. USt-IdNr in ZUGFeRD trennen.
- [x] **DATEV-fähiger Export, den der Steuerberaternutzer wirklich gebrauchen kann** — echte Buchungssatz-Datei oder sauber importierbare CSV (deutsche Formate, Kontenzuordnung).
- [x] **ZUGFeRD / E-REchnung** — PDF/A-3 mit eingebettetem XML (Compliance für B2B-Eingangsrechnungen).
- [x] **EÜR-fähige Daten** — Einnahmen/Ausgaben-Trennung, monatlicher Überschuss, Gewinnermittlung (für Kleinunternehmer/EÜR).

### Phase 4 — Kalender & Sync ✅ erledigt
- [x] **Bidirektionalen CalDAV-Sync vervollständigen** — Änderungen bestehender Termine aufs NAS pushen, NAS-Änderungen übernehmen.
- [x] **Zeiterfassung an Mitarbeiter (Mitarbeiter) koppeln** — gleichzeitige Erfassung mehrerer Monteure sauber abbilden.

### Phase 5 — E-Mail & KI-Politur ✅ erledigt
- [x] **E-Mail-Oberfläche fertigstellen** — Bearbeitungs-/Versandfläche für Antwortentwürfe (nicht nur fest Textbausteine).
- [x] **KI `terminAnlegen`: Vorschau + Bestätigung** — Preview vor dem Anlegen, gleiche Validierung wie der Kalender-Endpoint.

---

## 5. Steuerberater-Perspektive (besonders für Export/Steuer)

**Hintergrund:** Die Hauptkommunikation läuft über den **Steuerberater**. Die Exporte sollen deshalb so gestaltet sein, dass der Steuerberater glücklich ist — nicht nur "technisch vollständig", sondern **für dessen Alltag benutzbar**.

Konsequenzen für Phase 3 (und die Geld-Richtigkeits-Phasen):
- **Korrekte USt hat höchste Priorität** — der Steuerberater stellt die Voranmeldung daraus auf. Korrekte Steuerkategorie-Codes, korrekte Kleinunternehmer-Behandlung, klar getrennte Steuernummer vs. USt-IdNr. Falsche USt = Nacharbeit für den Steuerberater.
- **DATEV-fähig, importierbar** — der Steuerberater nutzt DATEV (oder seqo/Lexware). Der Export muss ohne manuelle Nacharbeit importierbar sein: korrekte deutsche Formate, konsistente Konten-/Zuordnungslogik.
- **EÜR-Daten** — wenn EÜR/Kleinunternehmer zutrifft, braucht der Steuerberater saubere Einnahmen-/Ausgaben-Daten und monatlichen Überschuss, nicht nur Umsatz.
- **E-Rechnung (ZUGFeRD)** — ab 2025 für B2B in Deutschland Pflicht. Ein korrektes ZUGFeRD PDF/A-3 heißt: der Steuerberater kann Eingangs-E-Rechnungen reibungslos verarbeiten.
- **Umsatz ≠ Ergebnis** — es geht dem Steuerberater um das wirtschaftliche Ergebnis. Das Dashboard sollte später Einnahmen, Ausgaben, Überschuss und Auftragsbestand zeigen — **aber erst, wenn die Buchhaltungslogik stimmt** (Phase 1–2 zuerst).
- **Audit-fähig** — nachverfolgbare, korrekte Daten schaffen Vertrauen beim Steuerberater. Audit-Log und eingefrorene Rechnungsdaten sind bereits eine Stärke — behalten und ausbauen.

---

## 6. Übergreifende Prinzipien

1. **Integration vor Funktionen.** Die Kette `Kalender → Zeiterfassung → Rechnung → Zahlungseingang → Mahnwesen → Kundenakte → Dashboard` muss zuverlässig laufen. Übergänge testen, nicht nur Module.
2. **Geld-Richtigkeit zuerst.** Doppelte Bankbuchung und falsche Salden sind die schmerzhaftesten Tagesgeschäft-Fehler. Phase 1–2 vor alles andere.
3. **Eine Quelle der Wahrheit.** Kundenübersicht und Dashboard müssen dieselben Zahlen zeigen (tun sie aktuell nicht).
4. **Steuerberater als Qualitätsgate.** Jede Export-/Steuer-Änderung an der Frage messen: "Kann der Steuerberater das ohne Nacharbeit nutzen?"
5. **Keine neuen Module.** Bestehendes konsolidieren und stabilisieren.