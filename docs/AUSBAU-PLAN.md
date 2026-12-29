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

- [x] **1.1 Backend-Modul `notizen`:** Tabelle `notiz` (id, text,
  kunde_id nullable, datum nullable, erledigt bool default false,
  erstellt_am). API: Liste (Filter: kunde_id, erledigt), Anlegen,
  Erledigen, Aendern, Loeschen. Tests.
- [x] **1.2 Frontend „Notizen":** Navigationspunkt, Liste mit
  Schnelleingabe (Textfeld + Enter), Erledigt-Haken, Loeschen. Keine
  Projekt-Manager-Funktionen — nur ein Zettel, der einen Tag nicht
  vergisst.
- [x] **1.3 Dashboard-Anbindung:** unerledigte Notizen mit Datum
  heute/vergangen erscheinen als Zeile im Dashboard („Heute faellig"),
  Erledigen wischt sie weg.
- [x] **1.4 Kundenbezug:** Notizen mit kunde_id werden im Kunden-Modul
  in der rechten Haelfte mit angezeigt (zusammen mit Phase 3.4).

## Phase 2 — Visitenkarten (GESCHAFTSKONTAKTE, nicht Kunden)

Ziel: Kartei fuer Geschaeftskontakte: Vertreter,
Industrie-Ansprechpartner, Transportunternehmen, Kollegen u.a.
Eigene Datenbank, bewusst getrennt von der Kunden-DB (Kunden haben
ihre Daten bereits).

- [x] **2.1 Backend-Modul `kontaktkarte`:** Tabelle `kontaktkarte`
  (id, firma, person, telefon, email, strasse, plz, ort, notiz,
  foto_path nullable, erstellt_am). API: Liste mit Suche (firma/person/
  telefon), CRUD. Tests.
- [x] **2.2 Frontend „Kontakte":** Navigationspunkt; Kartenliste mit
  Suche; manuelles Anlegen ueber Eingabefelder (ohne Kamera moeglich —
  der Weg, den der Nutzer auch vorschlaegt); Foto per Handy-Kamera
  (Datei-Input mit capture) hochladen und als Vorschaubild speichern
  (data/uploads/karten).
- [x] **2.3 Kartenpflege:** Detailansicht aendern/loeschen; Dopplerschutz
  ueber Telefonnummer (Hinweis statt Block).
- [x] **2.4 (optional) OCR aus Foto:** Foto → Text-extraktion und
  Formular-Vorbefuellung, Mensch korrigiert. Offline mit tesseract.js
  oder Cloud-Option ueber die Einstellungen; erst nach 2.1–2.3.

## Phase 3 — Kunden-Modul: Karten-Knopf + rechte Haelfte

Ziel: Kundenadresse als Karte/Strassenansicht sehen, rechte Haelfte
des Kunden-Moduls nuetzlich fuellen (Karte + offene Betraege + Notizen).

- [x] **3.1 Geocoding keylos:** Endpunkt `POST /api/kunden/:id/geo`
  nutzt OpenStreetMap-Nominatim (Adresse → lat/lon); Ergebnis in
  neue Spalten lat/lon der Kunde-Tabelle (Migration), Cache-Verhalten.
- [x] **3.2 Karten-Knopf:** Button „Karte" neben dem VIP-Knopf; rechte
  Haelfte zeigt die OSM-Karte mit Marker (Embed ohne API-Key).
- [x] **3.3 (optional) Google/Apple:** Feld `google_maps_key` in den
  Einstellungen; wenn gesetzt, Google-Maps-Embed/Street-View statt OSM.
  Hinweis: Apple Maps hat keine oeffentliche Street-View-API — Google
  ist die Street-View-Quelle, OSM der keylose Fallback.
- [x] **3.4 Kunden-360 in der rechten Haelfte:** Karte + offene
  Rechnungen/Zahlungsstatus + Kunden-Notizen (aus Phase 1.4) — die
  rechte Haelfte wird zur Kunden-Anschrift statt Deko.

## Phase 4 — Sprachnotizen auf der Honor-Karte (Geraet-zentriert)

Ziel und Vision (Nuancierung 29.12.2026): Die Sprachnotiz basiert auf
dem Honor-Geraet (AI-Assistent, Modell „ELC-ME00"), flach wie eine
Visitenkarte. Einsatzbilder:

- **Kundengespraech:** Geraet beim Gesprach ablegen → danach im Buero
  Sync → Transkription landet im Sprachnotiz-Modul, verknuepft mit dem
  Kunden (rechte Haelfte).
- **Vertretertreffen:** Geraet liegt auf dem Tisch, lauft mit; im Buero
  Sync → Transkript als Sprachnotiz, verknuepft mit dem Geschaeftskontakt
  aus dem Visitenkarten-Modul (Phase 2).
- PWA-Mikrofon bleibt Fallback fuer Diktier-Notizen ohne Geraet.

Schritte (Geraet zuerst, weil es der Hauptweg ist):

- [x] **4.1 Research Geraet-Schnittstelle:** Wie bekommt das Honor-Geraet
  Audio/Transkript aus dem Buero? Moegliche Wege: Sync-App auf PC mit
  Export-Ordner, Share/API, oder nur Audio-Export. Ergebnis: ein
  Adapter-Vertrag (Format, Uebertragungsweg, Zeitstempel, Geraet-ID).
  Kein Code in diesem Schritt — nur Doku + Entscheidung.
- [ ] **4.2 Sync-Adapter:** Import aus dem gewaehlten Weg (z.B.
  Beobachtungs-Ordner `data/sync/` oder API-Endpoint) — jede Transkription
  wird als Sprachnotiz-Entwurf angelegt (text, zeit,quelle="honor",
  optionale kunde_id/kontaktkarte_id aus Zuordnung im Buero oder per
  Zuordnungs-Schritt in der UI).
- [ ] **4.3 Sprachnotiz-Modul receiving:** Transkripte als editierbare
  Notizen (Mensch korrigiert vor dem Speichern — Transkripte sind Rohentwuefe);
  bei Kundenbezug Anzeige in der rechten Haelfte des Kunden-Moduls,
  bei Kontaktbezug in der Karten-Detailansicht.
- [ ] **4.4 PWA-Fallback + Server-Transkription als Option:**
  Mikrofon-Button (MediaRecorder) fuer Diktate ohne Geraet;
  Einstellungen `transkription: aus | lokal | cloud` (lokal =
  faster-whisper auf dem NAS, cloud = API-Key-Feld) fuer Faelle, in denen
  das Geraet nur Audio liefert (Abhaengig vom Research 4.1).
- [ ] **4.5 Datenschutz-Notiz:** Transkripte von Gesprachen koennen
  Personen-namen und Zusagen enthalten; Loeschen/Archivieren der
  Sprachnotiz folgt der Notiz-Logik (Phase 1), kein GoBD-Zwang — aber
  Loeschen ist einmal und endgueltig.

## Reihenfolge und Aufwand

Empfohlen: **1 → 2 → 3 → 4**. 2.4 und 3.3 sind optionale Ausbaustufen
(nach den Grundschritten). Phase 4 beginnt mit Research (4.1), nicht mit
Code — der Geraeteweg ist der Hauptweg, die PWA-Aufnahme der Fallback.
Grobe Groessenordnung: 1 = kleinste Phase (ein Tag-Work), 2 = mittel,
3 = mittel, 4 = am groessten (Hardware-Research zuerst).

Nach jeder Phase: CHANGELOG-Eintrag + Versions-Bump (naechste 0.23.0 usf.),
dieses Dokument mit Haken aktualisieren.