<#
HandwerksPro - Backup (Plan Kap. 8).

Erzeugt einen PostgreSQL-Dump (per docker compose) oder eine SQLite-Dateikopie
und legt ihn in BACKUP_DIR (Default: <DATEN_WURZEL>/backups bzw. <repo>/backups).

Auf dem NAS spaeter BACKUP_DIR auf das Hyper-Backup-Ziel bzw. einen
Zweit-NAS-Share zeigen lassen (z. B. /volume1/backup/handwerkspro) - das
Skript aendert sich nicht, nur die Umgebungsvariable.

Der Dump laeuft mit --clean --if-exists: restore.ps1 kann ihn sicher
wiederholen (idempotent), was den quartalsweisen Restore-Test erleichtert.

Aufruf:  pwsh scripts/backup.ps1 [-BackupDir <pfad>] [-RetentionTage <n>]
#>
[CmdletBinding()]
param(
  [string]$BackupDir = $env:BACKUP_DIR,
  [int]$RetentionTage = 14
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
if ([string]::IsNullOrWhiteSpace($BackupDir)) {
  $wurzel = if (-not [string]::IsNullOrWhiteSpace($env:DATEN_WURZEL)) { $env:DATEN_WURZEL } else { $root }
  $BackupDir = Join-Path $wurzel "backups"
}
if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Path $BackupDir | Out-Null }

$zeit = Get-Date -Format "yyyyMMdd-HHmmss"

function Test-PostgresCompose {
  try {
    $zeilen = @(docker compose ps --format "{{.Name}} {{.State}}" 2>$null)
  } catch {
    # Docker laeuft nicht oder ist nicht erreichbar — SQLite-Pfad verwenden.
    return $false
  }
  foreach ($zeile in $zeilen) {
    if ($zeile -match "db-1\s+running") { return $true }
  }
  return $false
}

if (Test-PostgresCompose) {
  $ziel = Join-Path $BackupDir "handwerkspro-$zeit.sql"
  docker compose exec -T db pg_dump --clean --if-exists -U handwerkspro handwerkspro |
    Set-Content -Path $ziel -Encoding utf8
  $groesse = (Get-Item $ziel).Length
  Write-Output "Backup (PostgreSQL): $ziel ($groesse Bytes)"
} else {
  $sqlitePfad = $env:SQLITE_PATH
  if ([string]::IsNullOrWhiteSpace($sqlitePfad)) {
    $wurzel = if (-not [string]::IsNullOrWhiteSpace($env:DATEN_WURZEL)) { $env:DATEN_WURZEL } else { $root }
    $quell = Join-Path $wurzel "daten\handwerkspro.sqlite"
  } else {
    $quell = Join-Path $root $sqlitePfad
  }
  if (-not (Test-Path $quell)) {
    throw "Weder ein laufender Postgres-Container (docker compose) noch die SQLite-Datei $quell gefunden."
  }
  $ziel = Join-Path $BackupDir "handwerkspro-$zeit.sqlite"
  # WAL-Modus (sqlite.ts setzt journal_mode=WAL): Nicht checkpointete
  # Transaktionen liegen in der .sqlite-wal-Datei und waeren sonst im Backup
  # fehl (im Test lag die -wal-Datei groesser als die Hauptdatei). Ein
  # Checkpoint schiebt sie vorher in die Hauptdatei, damit die Kopie vollstaendig ist.
  node -e "const{DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);db.exec('PRAGMA wal_checkpoint(TRUNCATE);');db.close();" $quell
  Copy-Item $quell $ziel
  Write-Output "Backup (SQLite-Kopie, WAL-Checkpoint vorab): $ziel"
}

# Aufbewahrung: Bestandsdateien aelter als RetentionTage loeschen.
$grenze = (Get-Date).AddDays(-$RetentionTage)
$alt = Get-ChildItem $BackupDir -Filter "handwerkspro-*" | Where-Object { $_.LastWriteTime -lt $grenze }
foreach ($datei in $alt) { Remove-Item $datei.FullName; Write-Output "Aufraeumen: $($datei.Name)" }

Write-Output "Backup-Verzeichnis: $BackupDir"