# Procurator → HandwerksPro — Schritt-für-Schritt-Anleitung

Einmaliger Migrationslauf (kein Import-Feature). Stand: 23.12.2026, **ausgeführt**
inkl. nachträglicher Dubletten-Bereinigung (23.12.2026, Schritt 6).
Diese Anleitung dokumentiert jeden Schritt so, dass er nachvollziehbar und
wiederholbar ist.

## Ergebnis (Ist-Zustand nach dem Lauf)

| Ziel-Tabelle        | Inhalt                                  | Zeilen |
|---------------------|------------------------------------------|--------|
| `kunde`             | Alle Kunden aus Procurator (echte Tabelle), **danach deduped** | +5793 importiert → **1764 nach Dedup** |
| `archiv_rechnung`   | Rechnungen + Gutschriften, letzte 10 J., alle **BEZAHLT** | 2572 |
| `archiv_beleg`      | Belege ohne Rechnungs-Art, letzte 10 J. | 3366 |
| `archiv_rechnungspost` | (leer — Positionen bewusst spaeter)  | 0 |
| `rechnung` (live)   | unveraendert                             | 15 |

**Dashboard: unveraendert** (Bestaetigung unten, Kap. 7).

---

## Festgelegte Entscheidungen

1. **Option B:** eigener Archiv-Bereich, **eigene Tabellen**, keine Beimischung in
   die Live-Daten.
2. **Alle Kundendaten** übernehmen (ohne Altersfilter) → echte `kunde`-Tabelle.
3. **Nur Rechnungen + Belege der letzten 10 Jahre** → Archiv-Tabellen.
4. **Alle importierten Rechnungen gelten als erledigt** (`status`/`zahlungsstatus`
   = `BEZAHLT`); Dashboard wird nicht beeinflusst.
5. **Kein Import-Modul/Feature** — einmaliger Agenten-Auftrag, danach nie wieder
   noetig.
6. **Dubletten zusammenfuehren** (23.12.2026 nachtraeglich): Mehrfach vorhandene
   Kunden mit identischem Name + Anschrift werden gemergt (Schritt 6, `dedup.mjs`).

---

## Voraussetzungen

- **Quellsoftware Procurator** auf Laufwerk **A:** (`A:\Datenbank` mit
  `PROCURATOR.mdf`, SQL-Server-Instanz `SQLEXPRESS` / MSSQL14).
- **SQL-Server-Dienst `MSSQL$SQLEXPRESS`** muss laufen. StartType auf
  *Automatisch* gesetzt; Dienst bei Bedarf starten:
  `Start-Service 'MSSQL$SQLEXPRESS'`.
- **Junction `D:\Datenbank` → `A:\Datenbank`**: Registry/Dienst referenzieren
  den alten Pfad `D:\Datenbank`. Falls `D:` fehlt, Junction anlegen:
  `New-Item -ItemType Junction -Path 'D:\Datenbank' -Target 'A:\Datenbank'`.
- **Node.js** mit `node:sqlite` (in Node 26 builtin) und `sqlcmd` (SQL-Tools).
- Ziel-DB: `Qwen4HandwerkerXXSoftware/data/handwerkspro.sqlite`.

### Wichtiger Verbindungstrick
Die Instanz lauscht nur auf einen **dynamischen TCP-Port** (SQL-Browser ist
gestoppt, Instanzname-Auflösung ist flaky). Verbindung immer ueber
`-S localhost,<Port>`:

```js
// Port per netstat + SQL-Server-PID erkennen (Listener = Foreign-Address ':0')
const pid = execFileSync('powershell',['-NoProfile','-Command','(Get-Process sqlservr).Id']).toString().trim();
const ns  = execFileSync('netstat',['-ano','-p','TCP']).toString();
// ... zeilenweise: lokale Adresse mit :<Port>, Frem adresse ':0' => Listener
```

Der Port zur Laufzeit war **60839** — kann sich nach SQL-Server-Neustart
aendern, daher immer neu erkennen.

---

## Schritt 1 — Inventar (nur lesend)

Bereits完成的 in der Plan-Datei `ARCHIV-IMPORT-PLAN.md` (Kap. 1/5): relevante
Quellen auf A: sind die **MSSQL-Datenbank `PROCURATOR`** (nicht die Access-.mdb).
Genutzte Tabellen:

- `Adress` (5871 Zeilen; `Art=1` = Kunden → 5793, `Art=2` = Lieferanten/Andere)
- `RechJournal` (2572 = Rechnung + Gutschrift)
- `Beleg` (5938) + `BelegArten` (40 Typen) + `BelegPos` (15814)
- `Anr` (Anreden-Decode-Tabelle)

**Datenspanne:** 2019–2024 → liegt komplett innerhalb der letzten 10 Jahre, der
10-Jahres-Filter laesst alles rein.

---

## Schritt 2 — Export aus SQL Server  (`1-export.mjs`)

`1-export.mjs` erkennt den Port und exportiert drei Datensätze per
`sqlcmd ... FOR JSON PATH` nach `staging/*.json`:

| Datei             | Quelle / Filter                                                  | Zeilen |
|-------------------|------------------------------------------------------------------|--------|
| `adress.json`     | `Adress WHERE Art=1`                                              | 5793 |
| `rechnungen.json` | `RechJournal WHERE ReDatum >= heute-10J`                          | 2572 |
| `belege.json`     | `Beleg WHERE ID_BelegArt NOT IN (1,2,3,4,39,40,52,53,54) AND Datum >= heute-10J` | 3366 |

**Gelöste Eigenheiten (nicht erneut versuchen):**
- `-o <datei>` + `-E` → Fehler *"-E und -U/-P schliessen sich aus"* → **Stdout-
  Capture** statt `-o`.
- `mssql`/tedious ueber Instanzname → "Failed to connect"; ueber Port fehlt
  Windows-Auth-Konfiguration → **sqlcmd mit `-E`** bleibt der Weg.
- sqlcmd **bricht lange Zeilen um** (`\r\n`) → `JSON.parse` wirft "Bad control
  character". FOR JSON escapet Data-Newlines bereits → **alle rohen `\r\n`
  entfernen**, dann `[`..`]` extrahieren.
- `-f 65001` + Stdout liefert korrekte Umlaute (getestet: "Osnabrück", "Körver",
  "Roß").

Ausführen:
```powershell
node procurator-migration/1-export.mjs
```

---

## Schritt 3 — Ziel-DB sichern

```powershell
Copy-Item ...\data\handwerkspro.sqlite ...\procurator-migration\handwerkspro.vor-import.sqlite
```
Rückfall = diese Datei zurückspielen.

---

## Schritt 4 — Import  (`2-import.mjs`)

`2-import.mjs` oeffnet die SQLite-DB und:

1. **Archiv-Tabellen anlegen** (idempotent, `CREATE TABLE IF NOT EXISTS`):
   `archiv_rechnung`, `archiv_rechnungspost`, `archiv_beleg` — je mit
   `UNIQUE(quelle, quell_id)` fuer Repeat-Lauf-Sicherheit.
2. **Kunden** → `kunde`:
   - Marker `erstellt_von = 'IMPORT'`, `notizen = "Procurator-Import (AdrID <ID>)"`.
   - `nummer` = Original-Procurator-Nummer (keine UNIQUE-Constraint auf
     `kunde.nummer`, also Konflikt-frei).
   - Anrede-Decode: `{1:Herr, 2:Frau, 3:Firma, 4:Fräulein, 5:Firma, 6:'', 7:Familie, 8:Herr, 9:Herr/Frau}`.
   - Idempotenz: vorhandene Import-Kunden werden ueber `AdrID` im Mapping
     wiederverwendet (bei erneutem Lauf keine Duplikate).
   - **Mapping `Adress.ID → kunde.id`** wird im Lauf gepflegt (temporär, nicht
     persistiert — gemäss Plan).
3. **Rechnungen** → `archiv_rechnung`: `status`/`zahlungsstatus` = `BEZAHLT`,
   `ust = brutto - netto`, `kunde_snapshot` (GoBD-Einfrierung), `INSERT OR IGNORE`.
4. **Belege** → `archiv_beleg`: `kunde_id` **nullable** (Kasse-Einnahme/Ausgabe
   haben `ID_Adr = -1/NULL`), `INSERT OR IGNORE`.

Ausführen:
```powershell
node procurator-migration/2-import.mjs
```

---

## Schritt 5 — Verifikation  (`verify.mjs`, `check-dashboard.mjs`)

Bestätigt (23.12.2026):
- **Zähler:** kunde_import 5793, kunde_gesamt 5804, archiv_rechnung 2572,
  archiv_beleg 3366, archiv_rechnungspost 0.
- **Umlaute** in DB korrekt: "Osnabrück", "Körver", "Roß /Berghegger", "Rücker".
- **Live-`rechnung` unverändert:** 15 Zeilen; `kunde_id` in Live-Rechnung nur
  [1..11] (Original-Kunden), **0** zu Import-Kunden.
- **Belege ohne Kunde:** 1655 (Kasse), `kunde_id` nullable funktioniert.

```powershell
node procurator-migration/verify.mjs
node procurator-migration/check-dashboard.mjs
```

---

## Schritt 6 — Dubletten mergen (`dedup.mjs`)

Der Import erzeugte Dubletten: mehrere `kunde`-Zeilen mit **identischem Namen und
identischer Anschrift** (Quell-Duplikate in Procurator; identische `erstellt_am`
bestaetigt einen gemeinsamen Importlauf). Bereinigung am 23.12.2026 nachtraeglich.

**Merge-Regeln (`dedup.mjs`):**
- **Gruppe:** normalisierter Schluessel = `nachname + vorname + strasse + plz + ort`
  (trim + lower). `hsnummer` bleibt ausserhalb des Schluessels, damit
  Hausnummer-Abweichungen das Merge nicht verhindern.
- **Ueberlebender Datensatz:** kleinste `id` der Gruppe (erstes Vorkommen — traegt
  i. Allg. auch die Relationen).
- **Relationen umhaengen:** `rechnung`, `archiv_rechnung`, `archiv_beleg`, `termin`,
  `angebot` — jede `kunde_id`-Referenz der Dubletten wird auf den Ueberlebenden
  gesetzt. (Rechnungen/Belege selbst sind nicht doppelt — je `quell_id` einmalig.)
- **Feld-Merge:** leere Felder des Ueberlebenden werden aus der Gruppe gefuellt
  (niedrigste id mit Wert); `vip` = Maximum der Gruppe.
- **Loschen:** alle uebrigen (Dubletten-)Zeilen der Gruppe.

**Ergebnis (23.12.2026):**
- Dubletten-Gruppen: **1454** (1417 davon exakte Kopien).
- Geloeschte Zeilen: **4040**. `kunde`: 5804 → **1764**.
- Umgehaengte Relationen: 6 (3 `archiv_rechnung`, 3 `archiv_beleg`).
- **0 verwaiste `kunde_id`-Referenzen** (Im-Skript-Verifikation).
- Stichprobe: "Lauder, Marc" 5x → **1x**; "Lauder, Marrie" 4x → **1x**.

**Backup vorher:** `data/handwerkspro.vor-dedup.sqlite` (per `VACUUM INTO`).

Ausfuehren:
```powershell
node procurator-migration/dedup.mjs           # trockener Lauf (nur Vorschau)
node procurator-migration/dedup.mjs --apply   # ausfuehren + schreiben
```

Rueckfall: `handwerkspro.vor-dedup.sqlite` zurueckspielen (siehe Kap. 9).

---

## 7. Warum das Dashboard unberuehrt bleibt (belegt)

Das Dashboard (`src/modules/dashboard/index.ts`) liest nur `rechnung`, `zahlung`,
`zahlung_zuordnung`, `kunde`:
- **Umsatz / offene Rechnungen / Zahlungseingänge** → aus `rechnung`/`zahlung`
  (Live) → unveraendert (15 Rechnungen, 8 offene).
- **`kundenSalden`** wird ueber alle `kunde` gebildet, aber nur
  `.filter(k => k.offenerBetrag > 0 || k.bezahlterBetrag > 0)`. Import-Kunden
  haben **keine Live-Rechnung** → Saldo 0/0 → werden herausgefiltert.
- App-Code referenziert `archiv_rechnung`/`archiv_beleg** nirgends
  (grep: 0 Treffer) → Archiv ist vollstaendig isoliert.

**Konsequenz:** Kein Dashboard-Code angefasst; alle KPIs identisch vor/nach.

---

## 8. BewussteOFFene Punkte / spatere Erweiterung

- **`archiv_rechnungspost` bleibt leer** (Rechnungspositionen nicht mitimportiert).
  Die Verknuepfung `Beleg.ID = BelegPos.ID_BelegInf` ist sauber, aber die
  Beschreibungsquelle ist unklar — spaetere Erweiterung, falls Positionen
  gewuenscht.
- **Kein Archiv-UI** (gemäss Auftrag). Abruf der Historie ueber DB-Abfrage oder
  (optional spaeter) ein KI-Tool "Frage das Archiv".
- **Kein Dauer-Mapping** `Adress.ID → kunde.id` persistiert (nur im Lauf).

---

## 9. Rueckfall

Ziel-DB aus dem Backup wiederherstellen:
```powershell
# Gesamten Import rueckgaengig machen (vor Dubletten-Bereinigung):
Copy-Item ...\procurator-migration\handwerkspro.vor-import.sqlite `
          ...\data\handwerkspro.sqlite -Force
# Nur die Dubletten-Bereinigung rueckgaengig machen:
Copy-Item ...\data\handwerkspro.vor-dedup.sqlite `
          ...\data\handwerkspro.sqlite -Force
```
Danach `npm run migrate` (falls das Migration-System die Archiv-Tabellen erneut
anlegt) — die Archiv-Tabellen sind additive, kein Datenverlust der Live-Daten.