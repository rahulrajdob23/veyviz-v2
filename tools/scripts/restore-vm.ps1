param(
  [Parameter(Mandatory = $true)][string]$BackupDir,
  [string]$ComposeFile = "docker-compose.vm.yml",
  [string]$EnvFile = ".env.local.vm",
  [string]$MongoDb = "veyviz",
  [string]$KeycloakDb = "keycloak",
  [string]$KeycloakUser = "keycloak",
  [string]$HealthUrl = "https://hub.localtest.me/api/healthz"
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

function Verify-Checksum {
  param(
    [string]$Path,
    [string]$Expected
  )
  if (!(Test-Path $Path)) {
    throw "Backup artifact missing: $Path"
  }
  if ([string]::IsNullOrWhiteSpace($Expected)) {
    throw "Missing expected checksum for $Path"
  }
  $actual = (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $Expected.Trim().ToLowerInvariant()) {
    throw "Checksum mismatch for $Path (expected $Expected, got $actual)"
  }
}

if (!(Test-Path $BackupDir)) {
  throw "Backup directory not found: $BackupDir"
}
Write-AuditEvent -Action "restore.run" -Status "started" -Context @{ backupDir = $BackupDir; composeFile = $ComposeFile }

$mongoArchive = Join-Path $BackupDir "mongo/veyviz.archive.gz"
$keycloakDump = Join-Path $BackupDir "keycloak/keycloak.dump"
$redisDump = Join-Path $BackupDir "redis/dump.rdb"
$lokiArchive = Join-Path $BackupDir "loki/loki-data.tar.gz"
$mqttDataArchive = Join-Path $BackupDir "mqtt/mqtt-data.tar.gz"
$mqttPkiArchive = Join-Path $BackupDir "mqtt/mqtt-pki.tar.gz"

$manifestPath = Join-Path $BackupDir "manifest.json"
if (!(Test-Path $manifestPath)) {
  throw "Backup manifest not found: $manifestPath"
}
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
$checksums = $manifest.checksumsSha256
if (-not $checksums) {
  throw "Manifest does not contain checksumsSha256"
}

Write-Host "Verifying artifact checksums..."
Verify-Checksum -Path $mongoArchive -Expected $checksums."mongo/veyviz.archive.gz"
Verify-Checksum -Path $keycloakDump -Expected $checksums."keycloak/keycloak.dump"
Verify-Checksum -Path $redisDump -Expected $checksums."redis/dump.rdb"
Verify-Checksum -Path $lokiArchive -Expected $checksums."loki/loki-data.tar.gz"
Verify-Checksum -Path $mqttDataArchive -Expected $checksums."mqtt/mqtt-data.tar.gz"
Verify-Checksum -Path $mqttPkiArchive -Expected $checksums."mqtt/mqtt-pki.tar.gz"

Write-Host "Restoring MongoDB..."
Invoke-Compose @("cp", $mongoArchive, "mongo:/tmp/veyviz.archive.gz")
Invoke-Compose @("exec", "-T", "mongo", "sh", "-lc", "mongorestore --archive=/tmp/veyviz.archive.gz --gzip --drop --db $MongoDb")

Write-Host "Restoring Keycloak Postgres..."
Invoke-Compose @("cp", $keycloakDump, "keycloak-db:/tmp/keycloak.dump")
Invoke-Compose @("exec", "-T", "keycloak-db", "sh", "-lc", "pg_restore -U $KeycloakUser -d $KeycloakDb --clean --if-exists /tmp/keycloak.dump")

Write-Host "Restoring Redis snapshot..."
Invoke-Compose @("stop", "redis")
Invoke-Compose @("cp", $redisDump, "redis:/data/dump.rdb")
Invoke-Compose @("start", "redis")

Write-Host "Restoring Loki snapshot..."
Invoke-Compose @("cp", $lokiArchive, "loki:/tmp/loki-data.tar.gz")
Invoke-Compose @("exec", "-T", "loki", "sh", "-lc", "rm -rf /loki/* && tar -xzf /tmp/loki-data.tar.gz -C /")

Write-Host "Restoring MQTT broker data..."
Invoke-Compose @("cp", $mqttDataArchive, "mqtt:/tmp/mqtt-data.tar.gz")
Invoke-Compose @("exec", "-T", "mqtt", "sh", "-lc", "rm -rf /var/lib/vernemq/* && tar -xzf /tmp/mqtt-data.tar.gz -C /")

Write-Host "Restoring MQTT PKI..."
Invoke-Compose @("cp", $mqttPkiArchive, "mqtt:/tmp/mqtt-pki.tar.gz")
Invoke-Compose @("exec", "-T", "mqtt", "sh", "-lc", "rm -rf /vernemq/etc/certs/* && tar -xzf /tmp/mqtt-pki.tar.gz -C /")

Write-Host "Verifying restored MQTT assets..."
$mqttDataCount = (Invoke-Compose @("exec", "-T", "mqtt", "sh", "-lc", "find /var/lib/vernemq -type f | wc -l")).Trim()
if ([int]$mqttDataCount -le 0) {
  throw "MQTT data restore verification failed: no files found in /var/lib/vernemq"
}
$mqttPkiCount = (Invoke-Compose @("exec", "-T", "mqtt", "sh", "-lc", "find /vernemq/etc/certs -type f | wc -l")).Trim()
if ([int]$mqttPkiCount -le 0) {
  throw "MQTT PKI restore verification failed: no files found in /vernemq/etc/certs"
}

Write-Host "Running post-restore health check..."
$status = curl.exe -sk -o NUL -w "%{http_code}" $HealthUrl
if ($status -ne "200") {
  Write-AuditEvent -Action "restore.run" -Status "failed" -Context @{ backupDir = $BackupDir; reason = "health_check_failed"; status = $status }
  throw "Health check failed at $HealthUrl (status $status)"
}

Write-Host "Restore completed successfully from $BackupDir"
Write-AuditEvent -Action "restore.run" -Status "completed" -Context @{ backupDir = $BackupDir; healthUrl = $HealthUrl }
