# Ausbau-Plan: Notizen · Visitenkarten · Kundenkarte · Sprachnotiz

Stand: 29.12.2026 — LEBENDES DOKUMENT: bei jedem abgeschlossenen Schritt
hier den Haken setzen und den Stand aktualisieren; das Dokument wandert
mit den Schritten mit und wird am Ende geloescht (git-Historie bleibt).

## Leitplanken (fuer jeden Schritt)

- **Kleine, fortschreitende Schritte:** jeder Schritt laeuft ende-zu-ende
  und ist manuell pruefbar, bevor der naechste startet.
- Ein Dokumenten-/Datensystem: Backend ist die Wahrheit, Frontend spiegelt.
- Eigene Migration pro neuem Feld/Tabele (Nummerierung wie bisher).
- Nach jedem Schritt: `npx tsc` (backend + frontend), Frontend-Build,
  SW-Bump bei Frontend-Aenderung, Server-Neustart bei Backend-Aenderung,
  Commit + Push.
- Tests mit jedem neuen Endpunkt (bestehende Test-Struktur, gegenwaertig
  222 Tests).

## Phase 1 — Notizen (Todo-/Notiz-Modul)

Ziel: Dinge, die weder im Terminkalender noch in der Rechnung stehen,
uerberleben den Tag. Optional mit Kunde und Datum verknuepft.

- [ ] **1.1 Backend-Modul `notizen`:** Tabelle `notiz` (id, text,
  kunde_id nullable, datum nullable, erledigt bool default false,
  erstellt_am). API: Liste (Filter: kunde_id, erledigt), Anlegen,
  Erledigen, Aendern, Loeschen. Tests.
- [ ] **1.2 Frontend „Notizen":** Navigationspunkt, Liste mit
  Schnelleingabe (Textfeld + Enter), Erledigt-Haken, Loeschen. Keine
  Projekt-Manager-Funktionen — nur ein Zettel, der einen Tag nicht
  vergisst.
- [ ] **1.3 Dashboard-Anbindung:** unerledigte Notizen mit Datum
  heute/vergangen erscheinen als Zeile im Dashboard („Heute faellig"),
  Erledigen wischt sie weg.
- [ ] **1.4 Kundenbezug:** Notizen mit kunde_id werden im Kunden-Modul
  in der rechten Haelfte mit angezeigt (zusammen mit Phase 3.4).

## Phase 2 — Visitenkarten (GESCHAFTSKONTAKTE, nicht Kunden)

Ziel: Kartei fuer Geschaeftskontakte: Vertreter,
Industrie-Ansprechpartner, Transportunternehmen, Kollegen u.a.
Eigene Datenbank, bewusst getrennt von der Kunden-DB (Kunden haben
ihre Daten bereits).

- [ ] **2.1 Backend-Modul `kontaktkarte`:** Tabelle `kontaktkarte`
  (id, firma, person, telefon, email, strasse, plz, ort, notiz,
  foto_path nullable, erstellt_am). API: Liste mit Suche (firma/person/
  telefon), CRUD. Tests.
- [ ] **2.2 Frontend „Kontakte":** Navigationspunkt; Kartenliste mit
  Suche; manuelles Anlegen ueber Eingabefelder (ohne Kamera moeglich —
  der Weg, den der Nutzer auch vorschlaegt); Foto per Handy-Kamera
  (Datei-Input mit capture) hochladen und als Vorschaubild speichern
  (data/uploads/karten).
- [ ] **2.3 Kartenpflege:** Detailansicht aendern/loeschen; Dopplerschutz
  ueber Telefonnummer (Hinweis statt Block).
- [ ] **2.4 (optional) OCR aus Foto:** Foto → Text-extraktion und
  Formular-Vorbefuellung, Mensch korrigiert. Offline mit tesseract.js
  oder Cloud-Option ueber die Einstellungen; erst nach 2.1–2.3.

## Phase 3 — Kunden-Modul: Karten-Knopf + rechte Haelfte

Ziel: Kundenadresse als Karte/Strassenansicht sehen, rechte Haelfte
des Kunden-Moduls nuetzlich fuellen (Karte + offene Betraege + Notizen).

- [ ] **3.1 Geocoding keylos:** Endpunkt `POST /api/kunden/:id/geo`
  nutzt OpenStreetMap-Nominatim (Adresse → lat/lon); Ergebnis in
  neue Spalten lat/lon der Kunde-Tabelle (Migration), Cache-Verhalten.
- [ ] **3.2 Karten-Knopf:** Button „Karte" neben dem VIP-Knopf; rechte
  Haelfte zeigt die OSM-Karte mit Marker (Embed ohne API-Key).
- [ ] **3.3 (optional) Google/Apple:** Feld `google_maps_key` in den
  Einstellungen; wenn gesetzt, Google-Maps-Embed/Street-View statt OSM.
  Hinweis: Apple Maps hat keine oeffentliche Street-View-API — Google
  ist die Street-View-Quelle, OSM der keylose Fallback.
- [ ] **3.4 Kunden-360 in der rechten Haelfte:** Karte + offene
  Rechnungen/Zahlungsstatus + Kunden-Notizen (aus Phase 1.4) — die
  rechte Haelfte wird zur Kunden-Anschrift statt Deko.

## Phase 4 — Sprachnotiz mit Transkription

Ziel: Diktieren statt Tippen; Audio und Transkript landen als
durchsuchbare Notiz. Hardware-Idee: Honor-AI-Assistent
(Modell „ELC-ME00") als Aufzeichnungs-/Transkriptionsquelle.

- [ ] **4.1 Aufnahme in der PWA:** Mikrofon-Button bei Notizen und beim
  Kunden; MediaRecorder nimmt auf, Datei liegt in data/uploads/audio
  und haengt an der Notiz (also auch ohne Transkript nutzbar).
- [ ] **4.2 Transkription server-seitig:** Option in den Einstellungen
  (`transkription: aus | lokal | cloud`); lokal = faster-whisper auf dem
  NAS, cloud = API-Key-Feld (z.B. Deepgram/OpenAI). Ergebnis wird
  editierbarer Text in der Notiz (Mensch korrigiert vor dem Speichern).
- [ ] **4.3 Honor-Hardware-Integration:** zuerst Research: welche
  Schnittstelle bietet der Honor-AI-Assistent (ELC-ME00) — Export als
  Text per Share/API/Ordner, oder nur Audio? Daraus ein Adapter-Vertrag,
  dann Anbindung (Import-Ordner oder API-Endpoint). Bis dahin 4.1/4.2
  decken den Bedarfsdeckungsgrad allein.
- [ ] **4.4 Fluss:** Audio/Transkript → editierbarer Notiztext →
  Speichern; bei Kundenbezug landet die Notiz in der rechten Haelfte.

## Reihenfolge und Aufwand

Empfohlen: **1 → 2 → 3 → 4**. 2.4 und 3.3 sind optionale Ausbaustufen
(nach den Grundschritten). 4.3 beginnt mit Research, nicht mit Code.
Grobe Groessenordnung: 1 = kleinste Phase (ein Tag-Work), 2 = mittel,
3 = mittel, 4 = am groessten (Hardware-Research zuerst).

Nach jeder Phase: CHANGELOG-Eintrag + Versions-Bump (naechste 0.23.0 usf.),
dieses Dokument mit Haken aktualisieren.