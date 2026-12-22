# Demo-Daten für HandwerksPro (UTF-8, keine BOM-Probleme via Byte-Body)
$ErrorActionPreference = "Stop"
$base = "http://localhost:3000"

function Post($pfad, $objekt) {
  $json = $objekt | ConvertTo-Json -Depth 6
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Uri "$base$pfad" -Method Post -ContentType "application/json; charset=utf-8" -Body $bytes -WebSession $sess
}
function Put($pfad, $objekt) {
  $json = $objekt | ConvertTo-Json -Depth 6
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Uri "$base$pfad" -Method Put -ContentType "application/json; charset=utf-8" -Body $bytes -WebSession $sess
}

$null = Invoke-RestMethod -Uri "$base/api/auth/login" -Method Post -ContentType "application/json" -Body '{"name":"admin","passwort":"vg49rm8wuk7lfaqzpio5"}' -SessionVariable sess

# --- Firma (Einstellungen) ---
Put "/api/einstellungen/firma" @{
  name = "Innungsbetrieb Krawietz GmbH"; strasse = "Werkstraße 14"; plz = "12627"; ort = "Berlin"
  telefon = "030 1234567"; email = "office@innungsbetrieb-krawietz.de"
  steuer_nr = "28/614/12345"; ust_id = "DE123456789"; bank = "12030000 | 1234567890"
}

# --- Kunden ---
$k1 = Post "/api/kunden" @{ vorname="Anton";  nachname="Müller";    strasse="Müllerstraße"; hsnummer="32";    plz="12345"; ort="Berlin";    telefon="0170 1234567"; email="mueller@example.de"; bemerkung_1="Zahlt immer pingelig per Überweisung"; vip=1 }
$k2 = Post "/api/kunden" @{ vorname="Sabine"; nachname="Krause";    strasse="Gartenweg";     hsnummer="7";     plz="10115"; ort="Berlin";    telefon="0171 9876543"; email="krause@example.de" }
$k3 = Post "/api/kunden" @{ vorname="Thomas"; nachname="Bergmann";  strasse="Industriestraße"; hsnummer="12";  plz="14467"; ort="Potsdam";   telefon="0331 2223344"; email="bergmann@gmbh.de"; anrede="Herr"; bemerkung_1="Firmenkunde, Rabatt 5%" }
$k4 = Post "/api/kunden" @{ vorname="Elena";  nachname="Vogt";      strasse="Lindenallee";   hsnummer="4a";    plz="10247"; ort="Berlin";    email="vogt@example.de" }

# --- Termine (heute = 2026-12-22) ---
$t1 = Post "/api/termine" @{ kundeId=$k1.id; titel="Heizungswartung jährlich"; beginn="2026-12-22T09:00"; ende="2026-12-22T11:00"; ortAdresse="Müllerstraße 32, 12345 Berlin" }
$t2 = Post "/api/termine" @{ kundeId=$k2.id; titel="Badezimmer – Nacharbeit Dichtung"; beginn="2026-12-22T14:00"; ende="2026-12-22T16:00"; ortAdresse="Gartenweg 7, 10115 Berlin" }
$t3 = Post "/api/termine" @{ kundeId=$k3.id; titel="Elektroprüfung nach VDE"; beginn="2026-12-23T10:00"; ende="2026-12-23T12:00"; ortAdresse="Industriestraße 12, 14467 Potsdam" }
$t4 = Post "/api/termine" @{ kundeId=$k1.id; titel="Ölungsprüfung Wärmepumpe"; beginn="2026-12-27T08:00"; ende="2026-12-27T09:00"; ortAdresse="Müllerstraße 32, 12345 Berlin" }
$t5 = Post "/api/termine" @{ kundeId=$k2.id; titel="Sanitärarbeiten Bad (neu)"; beginn="2026-11-20T09:00"; ende="2026-11-20T12:00"; ortAdresse="Gartenweg 7, 10115 Berlin" }
$t6 = Post "/api/termine" @{ kundeId=$k3.id; titel="Messetechnik Sanierung"; beginn="2026-11-10T08:00"; ende="2026-11-10T15:00"; ortAdresse="Industriestraße 12, 14467 Potsdam" }

# --- Rechnung 1: überfällig (finalisiert, unbezahlt) -> Mahnkandidat ---
$r1 = Post "/api/rechnungen" @{ kundeId=$k2.id; terminIds=@($t5.id); datum="2026-11-20"; leistungDatums="2026-11-20"; faellig="2026-11-27";
  positionen=@(@{ beschreibung="Sanierungsarbeiten Badezimmer (Dichtung, Fliesen, Abnahme)"; menge=1; einzelpreis=2450; ustSatz=19 }) }
$null = Post "/api/rechnungen/$($r1.id)/finalisieren" @{}

# --- Rechnung 2: finalisiert + bezahlt -> Termin grün ---
$r2 = Post "/api/rechnungen" @{ kundeId=$k3.id; terminIds=@($t6.id); datum="2026-11-10"; leistungDatums="2026-11-10"; faellig="2026-11-24";
  positionen=@(@{ beschreibung="Elektroprüfung + Messprotokoll nach VDE"; menge=1; einzelpreis=1580; ustSatz=19 }) }
$null = Post "/api/rechnungen/$($r2.id)/finalisieren" @{}

# --- Rechnung 3: Entwurf (offen, rot) ---
$r3 = Post "/api/rechnungen" @{ kundeId=$k1.id; terminIds=@($t1.id);
  positionen=@(@{ beschreibung="Heizungswartung jährlich inkl. Prüfprotokoll"; menge=1; einzelpreis=189.50; ustSatz=19 }) }

# --- Buchhaltung: CSV-Import (1 exakte Zahlung, 1 offene Buchung) ---
$csv = "Datum;Empfänger;Verwendungszweck;Betrag`n20.12.2026;Thomas Bergmann;Rechnung HN-2026-00002;1.880,20`n21.12.2026;Bauriese Berlin;Materialpauschale;75,00`n"
$null = Post "/api/buchhaltung/csv-import" @{ csvText=$csv }

# --- Mahnwesen: Vorschlag für die überfällige Rechnung 1 ---
$kandidaten = Invoke-RestMethod -Uri "$base/api/mahnwesen/vorschlaege" -WebSession $sess
foreach ($k in $kandidaten.kandidaten) {
  $null = Post "/api/mahnwesen/vorschlaege/$($k.rechnungId)" @{}
}

Write-Output "Demo-Daten angelegt:"
Write-Output "Kunden: $($k1.id), $($k2.id), $($k3.id), $($k4.id)"
Write-Output "Termine: $($t1.id)-$($t6.id)"
Write-Output "Rechnungen: r1=$($r1.id) r2=$($r2.id) r3=$($r3.id)"
$kandidaten2 = Invoke-RestMethod -Uri "$base/api/mahnwesen/vorschlaege" -WebSession $sess
Write-Output "Mahnkandidaten: $($kandidaten2.kandidaten.Count)"