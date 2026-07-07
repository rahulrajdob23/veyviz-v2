param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^(\d{1,3}\.){3}\d{1,3}$')]
  [string]$RedisHost,

  [string]$RedisPort = '6379',

  [string]$ValuesFile = 'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',

  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $ValuesFile)) {
  throw "Values file not found: $ValuesFile"
}

$resolved = Resolve-Path -LiteralPath $ValuesFile
$lines = [System.Collections.Generic.List[string]]::new()
foreach ($line in Get-Content -LiteralPath $resolved) {
  $lines.Add($line)
}

$runtimeIndex = -1
for ($i = 0; $i -lt $lines.Count; $i++) {
  if ($lines[$i] -eq 'runtimePlaceholders:') {
    $runtimeIndex = $i
    break
  }
}
if ($runtimeIndex -lt 0) {
  throw 'runtimePlaceholders block not found.'
}

$endIndex = $lines.Count
for ($i = $runtimeIndex + 1; $i -lt $lines.Count; $i++) {
  if ($lines[$i] -match '^\S.*:$') {
    $endIndex = $i
    break
  }
}

$desired = [ordered]@{
  'topology-redis-host' = $RedisHost
  'topology-redis-port' = $RedisPort
  'alerts-redis-host' = $RedisHost
  'alerts-redis-port' = $RedisPort
  'analytics-redis-host' = $RedisHost
  'analytics-redis-port' = $RedisPort
  'watchlist-redis-host' = $RedisHost
  'watchlist-redis-port' = $RedisPort
  'integration-dispatcher-redis-ip' = $RedisHost
  'live-video-redis-ip' = $RedisHost
}

foreach ($key in $desired.Keys) {
  $value = $desired[$key]
  $replacement = "  ${key}: '$value'"
  $found = $false

  for ($i = $runtimeIndex + 1; $i -lt $endIndex; $i++) {
    if ($lines[$i] -match "^\s{2}$([regex]::Escape($key)):\s*") {
      $lines[$i] = $replacement
      $found = $true
      break
    }
  }

  if (-not $found) {
    $lines.Insert($endIndex, $replacement)
    $endIndex++
  }
}

if ($DryRun) {
  Write-Host "Would update $resolved with Redis host $RedisHost and port $RedisPort"
  foreach ($key in $desired.Keys) {
    Write-Host "  ${key}: $($desired[$key])"
  }
  exit 0
}

Set-Content -LiteralPath $resolved -Value $lines -Encoding UTF8
Write-Host "Updated $resolved with Redis host $RedisHost and port $RedisPort"

