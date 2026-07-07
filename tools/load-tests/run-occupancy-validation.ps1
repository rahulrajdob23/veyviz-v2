param(
  [string]$EnvFile = "",
  [string]$ResultsDir = "",
  [string]$BaseUrl = "",
  [string]$RedisUrl = "",
  [string]$Tenant = "",
  [switch]$ValidateOnly,
  [switch]$InsecureSkipTlsVerify
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Read-EnvFile([string]$Path) {
  $values = [ordered]@{}

  if (-not $Path) {
    return $values
  }

  foreach ($rawLine in Get-Content -LiteralPath $Path) {
    $line = $rawLine.Trim()
    if (-not $line -or $line.StartsWith('#')) {
      continue
    }

    $parts = $line.Split('=', 2)
    if ($parts.Length -ne 2) {
      continue
    }

    $key = $parts[0].Trim()
    $value = $parts[1].Trim()
    if (
      ($value.StartsWith('"') -and $value.EndsWith('"')) -or
      ($value.StartsWith("'") -and $value.EndsWith("'"))
    ) {
      $value = $value.Substring(1, $value.Length - 2)
    }

    if ($key) {
      $values[$key] = $value
    }
  }

  return $values
}

function Set-ProcessEnv([System.Collections.IDictionary]$Values) {
  foreach ($entry in $Values.GetEnumerator()) {
    [System.Environment]::SetEnvironmentVariable($entry.Key, [string]$entry.Value)
  }
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).ProviderPath
$envValues = Read-EnvFile $EnvFile

if ($BaseUrl) {
  $envValues["BASE_URL"] = $BaseUrl
}
if ($RedisUrl) {
  $envValues["REDIS_URL"] = $RedisUrl
}
if ($Tenant) {
  $envValues["LOADTEST_TENANT"] = $Tenant
}
if ($InsecureSkipTlsVerify.IsPresent) {
  $envValues["INSECURE_SKIP_TLS_VERIFY"] = "true"
}

Set-ProcessEnv $envValues

if (-not $ResultsDir) {
  $timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $ResultsDir = Join-Path $repoRoot "artifacts\load-tests\occupancy\$timestamp"
}

$resultsRoot = (New-Item -ItemType Directory -Force -Path $ResultsDir).FullName
$args = @(
  "--filter",
  "@veyviz/topology",
  "exec",
  "node",
  "scripts/occupancy-load-validate.mjs",
  "--results-dir",
  $resultsRoot
)

if ($ValidateOnly.IsPresent) {
  $args += "--validate-only"
}

Write-Host "Running occupancy validation..."
Write-Host "Results:" $resultsRoot

& pnpm @args
if ($LASTEXITCODE -ne 0) {
  throw "Occupancy validation exited with code $LASTEXITCODE"
}

Write-Host "Completed occupancy validation."
