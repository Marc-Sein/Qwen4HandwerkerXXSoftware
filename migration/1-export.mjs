// SCHRITT 1 — Export aus SQL Server (PROCURATOR) nach JSON-Staging.
// Verbindung läuft über den dynamischen TCP-Port der Instanz (localhost,<port>),
// weil SQL-Browser gestoppt ist und die Instanznamensauflösung sonst flaky ist.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const STAGING = 'C:/Users/mArcsein/Documents/Strata/Workspace/procurator-migration/staging';
mkdirSync(STAGING, { recursive: true });

// TCP-Port der laufenden SQL-Server-Instanz erkennen (Listener = Foreign-Address :0).
function detectSqlPort() {
  const pid = execFileSync('powershell', ['-NoProfile', '-Command', '(Get-Process sqlservr).Id']).toString().trim();
  const ns = execFileSync('netstat', ['-ano', '-p', 'TCP']).toString();
  const candidates = [];
  for (const line of ns.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('TCP')) continue;
    const parts = t.split(/\s+/);
    if (parts[parts.length - 1] !== pid) continue;
    const local = parts[1] || '';
    const foreign = parts[2] || '';
    const lp = local.includes(':') ? local.split(':').pop() : '';
    const fp = foreign.includes(':') ? foreign.split(':').pop() : '';
    if (/^\d+$/.test(lp)) candidates.push({ port: lp, listener: fp === '0' });
  }
  const listener = candidates.find((c) => c.listener);
  return (listener || candidates[0])?.port ?? null;
}

const port = detectSqlPort();
if (!port) throw new Error('SQL-Server-TCP-Port nicht erkannt — läuft die Instanz?');
console.log('SQL-Server-TCP-Port:', port);

// Query ausführen, JSON-Array zurückgeben.
// sqlcmd bricht lange Zeilen um (\r\n) — das sind die einzigen Steuerzeichen im
// Output (FOR JSON escapet Zeilenumbrüche in Daten bereits als \n). Alle raw
// \r/\n entfernen, dann JSON-Array extrahieren (Rest wie "(N Zeilen betroffen)"
// enthält keine Klammern und wird durch die [..]-Extraktion abgeschnitten).
function runSql(query) {
  const out = execFileSync('sqlcmd', [
    '-S', 'localhost,' + port, '-E', '-d', 'PROCURATOR',
    '-y', '0', '-f', '65001', '-Q', query,
  ], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const cleaned = out.replace(/[\r\n]/g, '');
  const s = cleaned.indexOf('[');
  const e = cleaned.lastIndexOf(']');
  if (s < 0 || e < 0) return [];
  return JSON.parse(cleaned.slice(s, e + 1));
}

function save(name, rows) {
  writeFileSync(`${STAGING}/${name}.json`, JSON.stringify(rows, null, 1));
  console.log(`${name}.json  ->  ${rows.length} Zeilen`);
}

// 1) Kunden: alle Adressen vom Typ Art=1 (Kunden).
save('adress', runSql(`
SELECT ID, Nummer, Vorname, Name, Anrede, Strasse, Plz, Ort, TelN, eMail, Steuernummer
FROM dbo.Adress WHERE Art = 1 ORDER BY ID FOR JSON PATH`));

// 2) Rechnungen: RechJournal (Rechnung + Gutschrift), nur letzte 10 Jahre.
save('rechnungen', runSql(`
SELECT ID, ID_Adr, RechNr,
       CONVERT(varchar(10), ReDatum, 23) AS ReDatum,
       Netto, MWST1, Brutto, Storno, ID_Status
FROM dbo.RechJournal
WHERE ReDatum >= DATEADD(year, -10, GETDATE())
ORDER BY ID FOR JSON PATH`));

// 3) Belege: alle Belege OHNE Rechnungs-/Gutschrift-Art, nur letzte 10 Jahre.
save('belege', runSql(`
SELECT b.ID, b.ID_Adr,
       CONVERT(varchar(10), b.Datum, 23) AS Datum,
       b.Nummer, b.Brutto, ba.Text AS BelegArt, b.Titel
FROM dbo.Beleg b
LEFT JOIN dbo.BelegArten ba ON b.ID_BelegArt = ba.ID
WHERE b.ID_BelegArt NOT IN (1,2,3,4,39,40,52,53,54)
  AND b.Datum >= DATEADD(year, -10, GETDATE())
ORDER BY b.ID FOR JSON PATH`));

console.log('Export fertig. Staging:', STAGING);