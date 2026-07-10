$ErrorActionPreference = 'Stop'

$requiredEnvironment = @(
  'MOBILE_V1_SCENARIO',
  'MOBILE_V1_BASE_URL',
  'MOBILE_V1_RUN_ID',
  'MOBILE_V1_ENVIRONMENT',
  'MOBILE_V1_TENANT_ALIAS',
  'MOBILE_V1_AUTH_CONTEXTS_JSON',
  'MOBILE_V1_AUDIT_IDS',
  'MOBILE_V1_OWNER',
  'MOBILE_V1_APPROVED_BY',
  'MOBILE_V1_REQUEST_TIMEOUT'
)

$missing = @($requiredEnvironment | Where-Object { [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($_)) })
if ($missing.Count -gt 0) {
  throw "Missing required Mobile v1 pilot environment variables: $($missing -join ', ')"
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$summaryDirectory = Join-Path $repoRoot 'artifacts\mobile-v1\load-evidence\run'
$k6Command = if ([string]::IsNullOrWhiteSpace($env:K6_BIN)) { 'k6' } else { $env:K6_BIN }

if (-not (Get-Command $k6Command -ErrorAction SilentlyContinue)) {
  throw 'k6 is required to run the Mobile v1 pilot load gate.'
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js is required to validate the Mobile v1 pilot summary.'
}

New-Item -ItemType Directory -Force -Path $summaryDirectory | Out-Null

Push-Location $repoRoot
try {
  & $k6Command run 'tools/load-tests/scenarios/mobile-v1-pilot.js'
  $k6ExitCode = $LASTEXITCODE

  $validatorExitCode = 0
  if ($env:MOBILE_V1_SCENARIO -eq 'mobile-v1-pilot-mixed') {
    & node 'tools/quality/mobile-v1-load-summary-check.mjs'
    $validatorExitCode = $LASTEXITCODE
  }

  if ($k6ExitCode -ne 0 -or $validatorExitCode -ne 0) {
    exit 1
  }
} finally {
  Pop-Location
}
