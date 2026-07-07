param(
  [string]$ComposeFile = "docker-compose.vm.yml",
  [string]$EnvFile = ".env.local.vm",
  [string]$BackupRoot = ".\backups",
  [string]$MongoDb = "veyviz",
  [string]$KeycloakDb = "keycloak",
  [string]$KeycloakUser = "keycloak"
)

$ErrorActionPreference = "Stop"

function Invoke-Compose {
  param([string[]]$Args)
  $composeArgs = @("compose", "-f", $ComposeFile, "--env-file", $EnvFile) + $Args
  & docker @composeArgs
}

function Write-AuditEvent {
  param(
    [string]$Action,
    [string]$Status,
    [hashtable]$Context
  )
  $auditPath = Join-Path "tools" "operations-audit.log"
  $event = @{
    ts = [DateTime]::UtcNow.ToString("o")
    action = $Action
    status = $Status
    context = $Context
  } | ConvertTo-Json -Compress -Depth 4
  Add-Content -Path $auditPath -Value $event
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupDir = Join-Path $BackupRoot $timestamp
Write-AuditEvent -Action "backup.run" -Status "started" -Context @{ backupDir = $backupDir; composeFile = $ComposeFile }
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $backupDir "mongo") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $backupDir "keycloak") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $backupDir "redis") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $backupDir "loki") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $backupDir "mqtt") | Out-Null

Write-Host "Creating MongoDB backup..."
Invoke-Compose @("exec", "-T", "mongo", "sh", "-lc", "mongodump --archive=/tmp/veyviz.archive.gz --gzip --db $MongoDb")
Invoke-Compose @("cp", "mongo:/tmp/veyviz.archive.gz", (Join-Path $backupDir "mongo/veyviz.archive.gz"))

Write-Host "Creating Keycloak Postgres backup..."
Invoke-Compose @("exec", "-T", "keycloak-db", "sh", "-lc", "pg_dump -U $KeycloakUser -d $KeycloakDb -Fc -f /tmp/keycloak.dump")
Invoke-Compose @("cp", "keycloak-db:/tmp/keycloak.dump", (Join-Path $backupDir "keycloak/keycloak.dump"))

Write-Host "Creating Redis snapshot..."
Invoke-Compose @("exec", "-T", "redis", "sh", "-lc", "redis-cli -a `"`$REDIS_PASSWORD`" --rdb /tmp/dump.rdb")
Invoke-Compose @("cp", "redis:/tmp/dump.rdb", (Join-Path $backupDir "redis/dump.rdb"))

Write-Host "Creating Loki snapshot..."
Invoke-Compose @("exec", "-T", "loki", "sh", "-lc", "tar -czf /tmp/loki-data.tar.gz /loki")
Invoke-Compose @("cp", "loki:/tmp/loki-data.tar.gz", (Join-Path $backupDir "loki/loki-data.tar.gz"))

Write-Host "Creating MQTT broker data snapshot..."
Invoke-Compose @("exec", "-T", "mqtt", "sh", "-lc", "tar -czf /tmp/mqtt-data.tar.gz /var/lib/vernemq")
Invoke-Compose @("cp", "mqtt:/tmp/mqtt-data.tar.gz", (Join-Path $backupDir "mqtt/mqtt-data.tar.gz"))

Write-Host "Creating MQTT PKI snapshot..."
Invoke-Compose @("exec", "-T", "mqtt", "sh", "-lc", "tar -czf /tmp/mqtt-pki.tar.gz /vernemq/etc/certs")
Invoke-Compose @("cp", "mqtt:/tmp/mqtt-pki.tar.gz", (Join-Path $backupDir "mqtt/mqtt-pki.tar.gz"))

$artifacts = @(
  "mongo/veyviz.archive.gz",
  "keycloak/keycloak.dump",
  "redis/dump.rdb",
  "loki/loki-data.tar.gz",
  "mqtt/mqtt-data.tar.gz",
  "mqtt/mqtt-pki.tar.gz"
)

$checksums = @{}
foreach ($artifact in $artifacts) {
  $artifactPath = Join-Path $backupDir $artifact
  if (!(Test-Path $artifactPath)) {
    throw "Missing backup artifact: $artifactPath"
  }
  $checksums[$artifact] = (Get-FileHash -Path $artifactPath -Algorithm SHA256).Hash.ToLowerInvariant()
}

$manifest = @{
  createdAtUtc = [DateTime]::UtcNow.ToString("o")
  composeFile = $ComposeFile
  envFile = $EnvFile
  includes = @("mongo", "keycloak", "redis", "loki", "mqtt_data", "mqtt_pki")
  artifacts = $artifacts
  checksumsSha256 = $checksums
}
$manifest | ConvertTo-Json -Depth 4 | Set-Content -Path (Join-Path $backupDir "manifest.json") -Encoding utf8

Write-Host "Backup completed at $backupDir"
Write-AuditEvent -Action "backup.run" -Status "completed" -Context @{ backupDir = $backupDir; includes = $manifest.includes }
