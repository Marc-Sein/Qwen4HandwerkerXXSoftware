<#
HandwerksPro - Restore (Plan Kap. 8, Restore-Test quartalsweise).

Spielt den neusten (oder einen bestimmten) Backup zurueck:
- Postgres: in die laufende Datenbank handwerkspro (oder per -ZielDb in eine
  Testdatenbank - so happens der Restore-Test ohne Risiko).
- SQLite: Dateikopie zuruecklegen (App vorher stoppen).

Der Dump enthaelt --clean --if-exists, dadurch ist der Restore idempotent.

Aufruf:  pwsh scripts/restore.ps1 [-BackupDir <pfad>] [-Datei <name>] [-ZielDb <datenbank>]
#>
[CmdletBinding()]
param(
  [string]$BackupDir = $env:BACKUP_DIR,
  [string]$Datei = "",
  [string]$ZielDb = "handwerkspro"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
if ([string]::IsNullOrWhiteSpace($BackupDir)) {
  $wurzel = if (-not [string]::IsNullOrWhiteSpace($env:DATEN_WURZEL)) { $env:DATEN_WURZEL } else { $root }
  $BackupDir = Join-Path $wurzel "backups"
}

function Test-PostgresCompose {
  $zeilen = docker compose ps --format "{{.Name}} {{.State}}" 2>$null
  foreach ($zeile in $zeilen) {
    if ($zeile -match "db-1\s+running") { return $true }
  }
  return $false
}

if (-not (Test-Path $BackupDir)) { throw "Backup-Verzeichnis $BackupDir existiert nicht." }

if ([string]::IsNullOrWhiteSpace($Datei)) {
  $neuste = Get-ChildItem $BackupDir -Filter "handwerkspro-*" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $neuste) { throw "Keine Backup-Datei in $BackupDir gefunden." }
  $Datei = $neuste.Name
}
$quelle = Join-Path $BackupDir $Datei
if (-not (Test-Path $quelle)) { throw "Backup-Datei $quelle existiert nicht." }

if (Test-PostgresCompose) {
  if ($ZielDb -ne "handwerkspro") {
    # Testdatenbank fuer den Restore-Test anlegen (Fehlschlag ok, wenn vorhanden).
    docker compose exec -T db createdb -U handwerkspro $ZielDb 2>$null | Out-Null
  }
  Get-Content $quelle -Raw | docker compose exec -T db psql -U handwerkspro -d $ZielDb -v ON_ERROR_STOP=0 |
    Select-Object -Last 3
  $pruefung = docker compose exec -T db psql -U handwerkspro -d $ZielDb -t -c "SELECT COUNT(*) FROM rechnung;"
  Write-Output "Restore nach '$ZielDb' aus '$Datei' - Rechnungen in der Ziel-DB: $($pruefung.Trim())"
} else {
  $sqlitePfad = $env:SQLITE_PATH
  if ([string]::IsNullOrWhiteSpace($sqlitePfad)) {
    $wurzel = if (-not [string]::IsNullOrWhiteSpace($env:DATEN_WURZEL)) { $env:DATEN_WURZEL } else { $root }
    $ziel = Join-Path $wurzel "daten\handwerkspro.sqlite"
  } else {
    $ziel = Join-Path $root $sqlitePfad
  }
  if ($quelle.EndsWith(".sqlite")) {
    Copy-Item $quelle $ziel -Force
    Write-Output "Restore (SQLite): $quelle -> $ziel"
  } else {
    throw "Kein laufender Postgres-Container; fuer .sql-Dumps wird docker compose gebraucht."
  }
}