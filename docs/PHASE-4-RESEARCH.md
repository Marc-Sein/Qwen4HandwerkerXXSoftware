# Phase-4-Research: Honor-Geraet (Sprachnotiz) — Adapter-Vertrag

Stand: 29.12.2026 — Ergebnis von Schritt 4.1 aus dem AUSBAU-PLAN.
Reiner Research-Schritt: Doku + Entscheidung, kein Code.

## Geraete-Identitaet

Das Geraet in der Hand ist die **HONOR CHOICE KUMI AI Note**
(Modulfamilie **ELC-ME00 / ELC-ME01**, FCC 2BGPH-ELCME01, Hersteller
Shenzhen Tenxinbona): flach wie eine Visitenkarte, ~2,89 mm dick, ~30 g,
Aluminium, Magnetring fuer die Rueckseite vom Handy. Freertos-Betrieb
(kein Android), Bluetooth + WiFi 2,4/5 GHz, interner Speicher 4 oder 64 GB,
bis ~24 h Aufnahme, Aufnahmetaste mit Vibrations-Feedback und **Tagging**
(wichtige Momente waehrend der Aufnahme markierbar, Spaeterkennung in der
App). Quellen:
- https://www.honor.com/uk/honor-choice/ai-note/
- https://www.honor.com/my/honor-choice/ai-note/
- https://manuals.plus/kumi/honor-choice-ai-note-manual
- Handbuch-PDF (Amazon): https://m.media-amazon.com/images/I/C11k2299zGL.pdf

## Wie kommt Audio/Transkript aus dem Geraet?

**Offizieller Weg (Handbuch, Abschnitt „Export"):** Bluetooth + WLAN
einschalten, Geraet ueber die **offizielle NebulaRec-App** koppeln
(bei Honor als „HONOR CHOICE AI Note" gebundelt), Aufnahmen vom Geraet
**per Funk aufs Handy synchronisieren**. Die App liefert zusaetzlich
Speech-to-Text, KI-Zusammenfassungen und Mindmaps; Wi-Fi-Uebertragung
ist laut Honor bei 5-h-Aufnahmen deutlich schneller als bei Konkurrenten.
Das Handbuch nennt keine USB-Massenspeicher-Export-Option — nur den
Funkweg ueber die App. Ob die App Transkript-Dateien exportiert (txt/json)
oder nur Audio teilt, ist die offene Live-Frage (unten).

## Live-Probe auf diesem PC (29.12.2026)

- `adb devices`: Daemon lief, **keine Geraete** (das KUMI ist kein
  Android-Geraet, also auch nicht per ADB interessant).
- Volume-Liste: keine neue Disk durch das KUMI ( nur die bekannten
  Laufwerke S/D/K/C/A/F).
- PnP-Geraete: kein KUMI/ELC-Eintrag; nur das HONOR-Magic-V6-Handy
  (WPD, gerade nicht verbunden) als Honor-Beleg auf diesem Rechner.
Fazit: Das KUMI haengt aktuell weder per USB noch als Netzlaufwerk hier;
der Funkweg ueber das Handy-App ist der Hauptweg.

## Adapter-Vertrag (Entscheidung fuer Schritt 4.2)

Damit 4.2 nicht von einer App-Interna-Abhaengigkeit laeuft, fixiert der
Vertrag ein **Beobachtungs-Ordner-Protokoll**; alle Uebertragungswege
munden darauf:

- **Ordner:** `data/sync/honor/<geraet-id>/` auf dem Server-NAS
  (per SMB-Share vom Handy oder per USB-Kopie vom PC aus fuellbar).
  `<geraet-id>` = Name des Unterordners = Geraetekennung.
- **Dateien:** Audio `*.m4a | *.mp3 | *.wav` und optional Sidecar
  `<basename>.json` mit `{ "zeit": ISO-8601, "transkript": "...",
  "quelle": "honor" }`. Neben Sidecars werden auch reine Transkript-Dateien mit
  Endung `.txt`/`.docx` akzeptiert (dann `zeit` = Datei-mtime).
- **Zeitstempel:** Sidecar-`zeit` > Datei-mtime > „unbekannt" (Notiz
  bleibt editierbar, Mensch korrigiert — Transkripte sind Rohentwuerfe).
- **Ingest (4.2/4.3):** jede frische Datei im Beobachtungs-Ordner wird
  als **Sprachnotiz-Entwurf** angelegt (text = Sidecar-Transkript oder
  leer + Audio als Anhang-Pfad), optional mit `kunde_id`/`kontaktkarte_id`
  ueber einen Zuordnungs-Schritt in der UI. Der Mensch editiert vor dem
  Speichern (Phase 4.3).
- **Fallbacks:** USB-Kopie (falls das KUMI beim Docken als Laufwerk
  erscheint — Live-Check unten) fuellt denselben Ordner; PWA-Mikrofon
  (4.4) bleibt der Notfall- Weg ohne Geraet.

## Offene Live-Checks (Geraet liegt in der Hand)

1. **USB-Dock:** KUMI per USB am PC/Handy anschauen — erscheint ein
   Laufwerk/volume? (Handbuch verschweigt es; falls ja: Weg B aktiv.)
2. **NebulaRec-App:** Export-/Teilen-Optionen fuer Aufnahmen **und**
   Transkripte pruefen: gibt es „Export als Text/Datei" oder nur
   Audio-Share? (Entscheidet, ob Sidecars automatisch oder per Hand
   nachgeliefert werden.)
3. **Sync-Ordner der App:** exported die App Aufnahmen in ein Handy-
   Verzeichnis, das sich per SMB/Sync auf das NAS spiegeln laesst?

Sobald 1–3 beantwortet sind, ist 4.2 (Sync-Adapter) concrete implementierbar.