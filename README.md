# Qwen4HandwerkerXXSoftware

Theoretisches Design, Wartungs- & Erweiterungsplan für eine selbstgebaute Handwerker-Software (Arbeitsname „HandwerksPro").

## Kernidee

**Terminkalender als Startbildschirm** → vom Termin aus in den **Rechnungsmodus** wechseln (Kundenname/Adresse werden automatisch in den Firmenbriefkopf übernommen) → der Handwerker schreibt die Rechnung und druckt sie → die **Buchhaltung arbeitet automatisch** (Kontoauszug-Abgleich, Mahnung nach 1 Monat direkt aus dem Drucker, Dashboard).

## Inhalt

`HandwerkerSoftware_Plan.md` — der vollständige Plan:

- Vision & Arbeitsfluss (`Terminkalender → Rechnung → Buchhaltungsautomatik`)
- Modulararchitektur: kleiner Kernel + austauschbare Module
- Kernmodule: Terminkalender mit Ampelsystem (rot/gelb/grün), Rechnungsmodus, fortlaufende Nummerierung (GoBD/Finanzamt 2026), Buchhaltung („Wer hat bezahlt?"), Dashboard, Mahnwesen, Backup
- KI-Assistent (LLM plant Termine & übernimmt Buchhaltung; Mensch gibt Termine ein und schreibt Rechnungen)
- E-Mail-Assistent (LLM liest & klassifiziert Mails; Steuerberater-Modus mit autonomem Unterlagenversand)
- Schwierigkeits-Ranking aller Module (offene Skala, Anker: Kalender 30, Buchhaltung 70, KI 85)
- Bauphasen: schwere Module in gleich komplexe kleine Schritte zerlegt (jeweils Faktor ~10–15)
- Technik: Docker auf Synology NAS, PWA für Windows & Android, Zugriff über LAN + Internet
- Wartungsplan, Erweiterungs-Roadmap, Risiken, Checkliste

## Betrieb

Zielplattform: **Synology NAS** (Docker/Container Manager), Zugriff von **Windows & Android** über LAN und Internet (PWA). Eine einzige Quelle der Wahrheit auf dem NAS.

## Status

Theoretisches Konzept / Planungsdokument — noch keine Implementierung.

Erstellt: 22.12.2026