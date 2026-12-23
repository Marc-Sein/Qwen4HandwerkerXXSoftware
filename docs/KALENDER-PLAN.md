# Kalender-Plan — tausendfach verbessern

Stand: 22.12.2026 (Version 0.15.0). Der Kalender ist das Herzstück der App:
Startbildschirm, Ampelsystem, Rechnungs-Startpunkt und Bruecke zur Buchhaltung.
Dieser Plan sammelt Verbesserungsideen in klarer Reihenfolge — Wirkung gegen
Aufwand, damit jeder Schritt fuer sich allein Wert liefert.

## Bereits umgesetzt (0.13.x – 0.15.0)

- Monatsraster mit Ampel-Chips und Tagesdetails.
- Wochen- und Tagesansicht als Zeit-Raster (6–22 Uhr): Termine als Bloecke,
  Ueberlappungen werden nebeneinander gestapelt.
- Drag & Drop: im Monat auf Tag-Ebene, im Zeitgitter mit 30-Minuten-Snap;
  Dauer bleibt erhalten.
- Klick auf freie Zeit oeffnet das Anlegen-Formular mit vorbelegtem Zeitfenster.
- Suche nach Kunde oder Titel filtert alle Ansichten live.
- Rechnungs-Verknuepfung je Termin: vorhandene Rechnung oeffnet die
  Rechnungsliste, ohne Rechnung legt „Rechnung entwerfen" einen Entwurf mit
  Kunden- und Terminbezug an (Endpoint `GET /api/termine/:id/rechnungen`).
- ICS-Export der sichtbaren Auswahl fuer Apple-Kalender & Co.
- CalDAV-Sync mit Synology Calendar, ereignisgesteuertes Ampelsystem
  (ROT => GELB => GRUEN, nie von Hand), NAS-Sync-Knopf.

## P1 — naechster Ausbauschritt (hohe Wirkung, gerader Aufwand)

1. **Wiederkehrende Termine** (taeglich/woechentlich/monatlich).
   Migration `termin.wiederholung TEXT NOT NULL DEFAULT ''`, Expansion bei der
   Abfrage, Einzel-Aenderung einer Wiederholung bleibt moeglich.
   Wirkung: wiederkehrende Wartung/Pruefung entfaellt Doppel-Pflege.
2. **Sperren & Urlaub** als Blocker-Termine ohne Kundenzwang (graue Bloecke).
   Migration `termin.art TEXT NOT NULL DEFAULT 'ARBEIT'`; Blocker ohne Ampel.
3. **Konflikt-Warnung**: ueberlappende Termine farbig markieren plus Hinweis
   im Dashboard und in den Hinweise-Loop (`pruefeHinweise`).
4. **Erinnerungen**: Browser-Notification/Push fuer Termine in X Minuten ueber
   die PWA; Frist aus den Einstellungen.
5. **KI-Termin anlegen**: Natuerliche Sprache ("Montag 9 Uhr Montage bei
   Mueller") fuellt das Anlegen-Formular vor; KI bleibt Vorschlag, der Mensch
   bestaetigt.
6. **Adress-Routing**: Route-Link aus der Kunden-Adresse im Termin-Block
   (Maps-Link), spart Zeit am Baum.

## P2 — Professionalisierung

1. **Ressourcen-Planung**: mehrere Handwerker, Farbspalten pro Person,
   Kapazitaetsbalken pro Tag; Ueberbuchung sichtbar machen.
2. **Zeiterfassung aus Terminen**: ERLEDIGT (0.16.0) — Ist-Zeit am Termin
   nachtragen (Start/Stop oder manuell) und als Positionsvorlage in Rechnung
   oder Angebot uebernehmen (`zeitUEbernahme`; Stundensatz aus den
   Einstellungen). Button im Außendienst-Blatt: „Rechnung aus Notizen & Zeiten".
3. **Kunden-Selbstbuchung**: oeffentliche Buchungsseite mit Token-Link;
   schreibt Termin und erscheint im CalDAV-Export.
4. **Offline-first**: Termine im Cache der PWA-Shell, Schreib-Queue bei
   Abwesenheit des NAS, Sync sobald wieder verbunden.
5. **Zeit-Zonen**: UTC in der Datenbank, Anzeige in lokaler Zeit; korrekt bei
   Reisen und Sommerzeit.
6. **Performance**: Virtualisierung des Monatsrasters ab groesserer Terminzahl,
   damit auch grosse Auftraege fluessig bleiben.

## P3 — Ausbau

1. **Auslastungs-Analyse**: Buchungsgrad pro Woche/Monat als Chart im Dashboard.
2. **Angebote**: ERLEDIGT (0.16.0) — bewusst nicht als eigenes Modul, sondern
   im Rechnungs-Modul (Entscheidung: „arbeitstechnisch zusammen, fast
   identisch"): Termin -> Angebot -> Rechnung als Kette; eigenes Praefix,
   Entschluss Angenommen/Abgelehnt, Umwandlung in einen Rechnungsentwurf.
3. **Wartungsvertraege**: automatische Folge-Termine nach Erledigung.
4. **Fotos/Anhaenge am Termin** (Baufortschritt) — angehangt an das
   Dokumenten-Modul.
5. **Internationalisierung**: Datums-/Zeitformate konfigurierbar.
6. **Audit-Trail sichtbar**: Kalender-Aenderungen im UI einsehbar machen.

## Technische Leitplanken

- Bestehende Backend-Logik und Endpunkte bleiben; neue Felder nur ueber
  Migrationen mit sqlite- und postgres-Varianten.
- Die Ampel-Farbe bleibt ereignisgesteuert (Plan Kap. 4.1), nie per Hand.
- Keine Fake-Buttons und keine Fake-Erfolge: jede Funktion trifft echte Daten;
  fehlende Provider/Module werden klar gekennzeichnet.
- Frontend-Aenderungen bekommen Versions-Query und Service-Worker-Cache-Bump,
  damit der PWA-Shell nie veraltet arbeitet.
- Die Testsuite bleibt gruen; jede Backend-Aenderung bekommt einen Test.