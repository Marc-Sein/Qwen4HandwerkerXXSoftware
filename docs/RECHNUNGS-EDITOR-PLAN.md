# Plan: Rechnungs-Editor — Rechnung schreiben als Brief-Programm

Stand: 22.12.2026 · Auftrag: „Das Rechnung schreiben muss ein Texteditor sein —
ich schreibe den Leuten quasi einen Brief, 20 Zeilen möglich, professionell wie in
einem Rechnungsprogramm — und alles muss vom Finanzamt her legal sein."

> **Update 29.12.2026 (Umsetzung steht):** Editor-Layout folgt dem
> Premium-Druck-Design: Briefkopf (Logo links, Name rechts, Kontakt
> zentriert), Informationsblock rechtsverankert (Rechnungsdatum zuerst,
> Verwendungszweck fett), Betreff als eigene Eingabezeile hinter
> „Rechnung —" (eigener Betreff winscht vor der Auto-Zeile aus Position 1,
> Migration `0006_rechnung_betreff`), vier Leistungszeilen ab Start,
> Arbeit/Material-Toggle pro Zeile (Schluessel/Karton, DB-Spalte `art`,
> Migration `0005_rechnung_post_art`) — Arbeit uebernimmt den Stundensatz
> aus den Einstellungen. Live-Vorschau spiegelt das PDF 1:1 (helles
> Dokument-Design statt Dunkelton); Summenblock geteilt mit dem
> Kassenbeleg; Brutto-Spalte „Summe"; globale Eingabe-Kapitalisierung.

## 1. Ist-Zustand und Lücken

- Rechnungs-Wizard (Desktop) = 4 Eingaben + Dropdowns + Positionsliste. Kein Freitext,
  kein Brief, keine Formatierung.
- `rechnung.notiz` ist max. 2000 Zeichen — für einen 20-Zeilen-Brief zu knapp und
  unsichtbar im Dokument.
- PDF (pdfkit) rendert Kopf + Positionen + Summen, aber keinen Brieftext.
- Rechtscheck fehlt ganz (Pflichtangaben nach § 14 UStG werden nirgends geprüft).

## 2. Rechtliche Grundlagen (Finanzamt)

**Pflichtangaben nach § 14 Abs. 4 UStG** (Gesetzestext geprüft):
1. Vollständiger Name + Anschrift von Lieferer UND Empfänger
2. Steuernummer des Finanzamts oder USt-IdNr. des Lieferanten
3. Ausstellungsdatum
4. Einmalige, fortlaufende Rechnungsnummer
5. Menge und Art der Gegenstände / Umfang der Leistung (handelsübliche Bezeichnung)
6. Zeitpunkt der Lieferung / Leistung
7. Entgelt aufgeschlüsselt nach Steuersätzen (inkl. vorheriger Minderungen)
8. Anzuwendender Steuersatz + Steuerbetrag bzw. Befreiungshinweis
9. (Gutschrift-Hinweis bei Gutschriften)

**Kleinunternehmer (§ 19 UStG):** keine USt-Ausweisung; Pflichthinweis
„Steuerbefreiung für Kleinunternehmer gemäß § 19 UStG"; Betrag als eine Summe.

**Kleinbetragsrechnung (≤ 250 €):** vereinfachte Pflichtangaben.

**E-Rechnung-Pflicht (B2B):** Empfangspflicht seit 1.1.2025; Ausstellungspflicht ab
1.1.2027 für Unternehmen > 800.000 € Vorjahresumsatz, ab 1.1.2028 für alle.
Formate XRechnung und ZUGFeRD ≥ 2.0.1 (ohne Profile MINIMUM und BASIC-WL) gelten als
umsatzsteuerlich ausreichend (BMF-FAQ). Der bestehende ZUGFeRD-Export bleibt.

**GoBD / § 14 Abs. 3:** Echtheit der Herkunft + Unversehrtheit des Inhalts — wird durch
den bestehenden Audit-Log und das Finalisieren (Statuswechsel, unveränderliche
Finalisierungs-Zeit) gewährleistet.

**DIN 5008 (freiwillig, aber Profi-Standard):** Geschäftsbrief-Aufbau — Briefkopf,
Anschriftfeld (Fenster), Informationsblock rechts, Betreff fett, Text, Fußzeile.
Die PDF-Renderung orientiert sich daran (Form B-Logik: Absenderblock, Empfängerblock,
Datum rechts, Betreffzeile).

Quellen:
- § 14 UStG (Gesetze im Internet): https://www.gesetze-im-internet.de/ustg_1980/__14.html
- BMF-FAQ E-Rechnung: https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html
- Haufe E-Rechnung 2027/2028 Fristen: https://www.haufe.de/finance/steuern-finanzen/e-rechnung-2027-pflichten-formate-und-fristen_190_697728.html
- Checkliste § 14 UStG: https://steuer-erklaerer.de/gesetzliche-pflichtangaben-auf-rechnungen/
- Kleinunternehmer-Muster: https://rechnungvorlage.de/kleinunternehmer-rechnung/
- DIN 5008 Aufbau/Maße: https://erechnung-leicht.de/ratgeber/rechnung-din-5008 und
  https://simplybills.de/blog/rechnung-din-5008-vorlage
- Xero „advanced invoice templates" (Felder + Statik-Text im Template):
  https://central.xero.com/s/article/Add-or-edit-advanced-invoices-quotes-templates
- QuickBooks-Innenanpassung: https://quickbooks.intuit.com/learn-support/en-global/help-article/sales-receipt-formats/customise-invoices-quickbooks-online/L3n8Z8WVH_ROW_en

## 3. Zielbild

**Desktop (Office):** Der Rechnungs-Editor ersetzt den Wizard und ist zweispaltig:

Links (Editor):
- Kopf: Kunde (Such-Select), Ausstellungsdatum, Fälligkeitsdatum, Leistungszeitraum
  (aus verknüpften Terminen vorbelegt), Rechnungshinweis.
- **Brief-Editor (Texteditor):** contenteditable-Fläche mit Symbolleiste
  (Fett, Kursiv, Unterstreichen, Aufzählung, Absatz), „Anrede einfügen"
  („Sehr geehrte Frau Krause," / „Sehr geehrter Herr Bergmann,"),
  „Grußformel einfügen", „Firmenanschrift einfügen". Freie Länge (20+ Zeilen),
  Entwürfe werden automatisch mitgespeichert.
- **Positionsliste:** Zeilen mit Beschreibung (Mehrziling), Menge, Einzelpreis,
  USt-Satz (19/7/0), Zeile löschen/verschieben; „Position hinzufügen";
  Summen Netto/USt/Brutto live.
- **Rechts-Check (legal):** Live-Checkliste § 14 Abs. 4 mit Ampel:
  Abschriften beider Seiten, Steuernummer/USt-IdNr., Datum, fortlaufende Nummer,
  Leistungszeitpunkt, Steueraufschlüsselung + Satz + Betrag, Kleinunternehmer-Hinweis
  (falls Firma als Kleinunternehmer markiert), Pflichtfeld-Prüfung vor Finalisieren.

Rechts (Vorschau): Live-Vorschau des Dokuments im Dunkeltón (Briefkopf, Empfänger-
block, Datum, Betreff, Brief, Leistungstabelle, Steueraufschlüsselung, Summen,
Zahlungsziel + Bankverbindung als Fußzeile) — 1:1 das, was später als PDF steht.

Aktionen: Entwurf speichern · Finalisieren (mit Rechtscheck-Gate) · PDF/ZUGFeRD-Links.

**Handy:** bleibt wie jetzt (Feld-Sheet legt Entwurf mit Positionen aus Notizen an;
der Brief entsteht im Büro). Produktentscheidung: Handy = Kalender-Zentrum.

## 4. Technik

**Backend**
- Migration `0002_rechnung_brief.ts` (Modul rechnung):
  `ALTER TABLE rechnung ADD COLUMN brief TEXT NOT NULL DEFAULT ''` (sqlite+postgres).
- Schemas: `brief: z.string().max(20000).optional()` in Anlegen/Aendern;
  GET-Details liefern `brief` zurück.
- Firmeneinstellung `firma_kleinunternehmer` (bool) für den § 19-Hinweis.
- PDF (pdfkit, `baueRechnungPdf`): DIN-5008-artiger Aufbau:
  Absenderblock (Firma), Empfängerblock, Datum rechts, Betreff fett
  („Rechnung Nr. … — <Kunde>"), Anrede + Briefabsätze (HTML → Absätze/Liste),
  Leistungstabelle (Bezeichnung, Menge, Einzelpreis, USt), Steueraufschlüsselung,
  Summen, Kleinunternehmer-Hinweis falls markiert, Fußzeile Bank/Steuernummer.
- ZUGFeRD-Export unverändert (strukturierte Daten aus Positionen); Brief optional als
  XML-Kommentar/Notiz.

**Frontend**
- `Rechnungen.tsx`: Wizard durch `RechnungsEditor` ersetzen (Editor + Positionsliste +
  Rechtscheck + Live-Vorschau). Brief als HTML-String in State, Speichern lädt es in
  die contenteditable-Fläche.
- Keine neue npm-Dependency: contenteditable + document.execCommand für Formatierung
  (Browser-eigen, ohne Editor-Lib).
- Mobile-Pfad unverändert.

**Tests**
- Rechnungstest: brief round-trip (anlegen → lesen → ändern).
- Drucktest: PDF enthält Brieftext (Puffer enthält den String).
- Rechtscheck-Logik als reine Funktion testen (fehlende Pflichtangaben → Liste).
- Bestehende 94 Tests bleiben grün.

## 5. Arbeitspakete (Reihenfolge)

1. Backend: Migration + Schemas + GET/PUT brief + firma_kleinunternehmer.
2. PDF-Rnderung: Brief-Renderen + DIN-5008-Kopf + Kleinunternehmer-Hinweis.
3. Frontend: RechnungsEditor (Brief-Editor, Positionen, Rechtscheck, Vorschau).
4. Legal-Gate beim Finalisieren + Hinweise-Liste in UI.
5. Tests, Typecheck, Build, SW-Cache-Bump, Browser-Verifikation, Commit + Push.

## 6. Bewusst nicht drin (jetzt)

- Mehrseitige Brief-Paginierung im Editor (PDF kann umbrechen, Editor zeigt Flow).
- Vorlagen-Bibliothek (Textbausteine je Branche) — später möglich.
- Mobile-Rechnungsbearbeitung (bewusst: Büro-Arbeit).