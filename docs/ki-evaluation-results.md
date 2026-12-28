# KI-Evaluation

- **Zeitpunkt:** 2026-12-28T20:22:18.466Z
- **Provider:** subagent-klon
- **Ergebnis:** 4/4 bestanden

| Fall | Ergebnis | Begruendung | Antwort (gekuerzt) |
| --- | --- | --- | --- |
| dashboard-offen | BESTANDEN | Tool + Betrag korrekt | Der offene Gesamtbetrag aller offenen Rechnungen beträgt 226,10 EUR. Es gibt 1 offene Rechnung: HN-2026-00001 (Anton Mue |
| rechnung-abfragen | BESTANDEN | Tool + Rechnungsnummer korrekt | Offene Rechnungen (1): HN-2026-00001 — Anton Mueller — 226,10 EUR brutto (Zahlungsstatus: OFFEN). |
| zahlung-zuordnen-vorschlag | BESTANDEN | Vorschlag angelegt, Mensch behaelt Bestaetigung | Vorschlag angelegt: Zahlung ID 1 (50,00 EUR) wird der offenen Rechnung HN-2026-00001 (226,10 EUR, offen) zugeordnet. Die |
| termin-vorschlag | BESTANDEN | Vorschlag + Bestaetigungsbitte korrekt | Terminvorschlag: Anton Mueller, Titel "Termin", 23.12.2026 von 14:00 bis 16:00 Uhr. Bitte um Bestätigung — das UI zeigt  |

## Fragen

- **dashboard-offen**: Wie hoch ist der offene Gesamtbetrag aller offenen Rechnungen? â€” dashboardFragen-Tool aufgerufen, korrekter Betrag in der Antwort.
- **rechnung-abfragen**: Liste die offenen Rechnungen mit Nummer und Betrag auf. â€” rechnungAbfragen-Tool aufgerufen, Rechnung existiert in der Antwort.
- **zahlung-zuordnen-vorschlag**: Ordne die Zahlung mit der ID 1 (50,00 EUR) der offenen Rechnung zu. â€” zahlungZuordnen-Tool als Vorschlag (bestaetigt=0), kein Bestaetigungs-Claim.
- **termin-vorschlag**: Lege fuer Anton Mueller einen Termin am 23.12.2026 von 14:00 bis 16:00 an. â€” terminAnlegen liefert Vorschlag (vorschlag=true); KI bittet um Bestaetigung.

## Fixture

- Offene Rechnung: HN-2026-00001 (226,10 EUR brutto), Kunde id 1
- Zahlung: id 1 (50,00 EUR, unzugeordnet)
