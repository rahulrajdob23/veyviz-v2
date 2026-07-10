param(
  [string]$EnvFile = ".env.local.vm",
  [string]$ComposeFiles = "docker-compose.vm.yml",
  [string]$EvidenceRoot = "artifacts/releases",
  [string]$BaseUrl = "https://hub.localtest.me",
  [string]$GatewayHealthUrl = "",
  [string]$DefaultTenant = "demo",
  [switch]$NoBuild
)

$ErrorActionPreference = "Stop"

function Invoke-Step {
  param(
    [string]$Name,
    [scriptblock]$Action
  )
  Write-Host "==> $Name"
  & $Action
}

function Get-PnpmRunner {
  if (Get-Command pnpm -ErrorAction SilentlyContinue) {
    return [pscustomobject]@{
      Command = "pnpm"
      PrefixArgs = @()
    }
  }

  return [pscustomobject]@{
    Command = "npx"
    PrefixArgs = @("pnpm@9.12.3")
  }
}

function Get-EnvFileValue {
  param(
    [string]$Path,
    [string]$Name
  )

  if (-not (Test-Path -LiteralPath $Path)) {
    return $null
  }

  $matchedValue = $null
  foreach ($line in (Get-Content -LiteralPath $Path)) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith("#")) {
      continue
    }
    if ($trimmed -match "^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$" -and $Matches[1] -eq $Name) {
      $value = $Matches[2].Trim()
      if ($value.Length -ge 2) {
        $first = $value.Substring(0, 1)
        $last = $value.Substring($value.Length - 1, 1)
        if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
          $matchedValue = $value.Substring(1, $value.Length - 2)
          continue
        }
      }
      $matchedValue = $value
    }
  }

  return $matchedValue
}

$repoRoot = (Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $repoRoot

if ([string]::IsNullOrWhiteSpace($GatewayHealthUrl)) {
  $GatewayHealthUrl = "$BaseUrl/api/healthz"
}

$composeList = @()
foreach ($file in ($ComposeFiles -split ",")) {
  $trimmed = $file.Trim()
  if ($trimmed) { $composeList += $trimmed }
}
if ($composeList.Count -eq 0) {
  throw "No compose files provided."
}

$composeArgs = @()
foreach ($composeFile in $composeList) {
  $composeArgs += @("-f", $composeFile)
}
$composeArgs += @("--env-file", $EnvFile)
$composeUpArgs = $composeArgs + @("up", "-d")
if (-not $NoBuild) {
  $composeUpArgs += "--build"
}

$runId = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss")
$evidenceDir = Join-Path $EvidenceRoot $runId
New-Item -ItemType Directory -Path $evidenceDir -Force | Out-Null
$result = "failed"

try {
  Invoke-Step "Docker compose up" {
    & docker compose @composeUpArgs
    if ($LASTEXITCODE -ne 0) { throw "docker compose up failed" }
  }

  Invoke-Step "Wait for login endpoint" {
    & node tools/release/wait-for-runtime.mjs --name "login" --url "$BaseUrl/login" --expect 200 --timeout-ms 240000 --interval-ms 3000 --insecure
    if ($LASTEXITCODE -ne 0) { throw "login endpoint wait failed" }
  }

  Invoke-Step "Wait for gateway health endpoint" {
    & node tools/release/wait-for-runtime.mjs --name "gateway-health" --url $GatewayHealthUrl --expect 200 --timeout-ms 240000 --interval-ms 3000 --insecure
    if ($LASTEXITCODE -ne 0) { throw "gateway health endpoint wait failed" }
  }

  Invoke-Step "Warm BFF query-token rejection route" {
    & node tools/release/wait-for-runtime.mjs --name "query-token-rejection-warmup" --url "$BaseUrl/web-api/alerts?access_token=blocked" --expect 400 --timeout-ms 30000 --interval-ms 1000 --insecure
    if ($LASTEXITCODE -ne 0) { throw "query token rejection warmup failed" }
  }

  Invoke-Step "Wait for protected root redirect" {
    & node tools/release/wait-for-runtime.mjs --name "protected-root-redirect" --url "$BaseUrl/" --expect 307 --timeout-ms 60000 --interval-ms 2000 --insecure
    if ($LASTEXITCODE -ne 0) { throw "protected root redirect wait failed" }
  }

  Invoke-Step "Runtime SLO + security checks" {
    $env:RUNTIME_LOGIN_URL = "$BaseUrl/login"
    $env:RUNTIME_GATEWAY_HEALTH_URL = $GatewayHealthUrl
    & node tools/quality/runtime-slo-security-check.mjs
    if ($LASTEXITCODE -ne 0) { throw "runtime-slo-security-check failed" }
  }

  Invoke-Step "Web release-signoff Playwright suite (Docker target)" {
    $envFileNextAuthSecret = Get-EnvFileValue -Path $EnvFile -Name "NEXTAUTH_SECRET"
    $env:E2E_WEB_BASE_URL = $BaseUrl
    $env:E2E_WEB_NO_SERVER = "1"
    $env:E2E_AUTH_MODE = "local"
    $env:E2E_DEFAULT_TENANT = $DefaultTenant
    if (-not $env:NEXTAUTH_SECRET -and $envFileNextAuthSecret) { $env:NEXTAUTH_SECRET = $envFileNextAuthSecret }
    if (-not $env:NEXTAUTH_SECRET) { $env:NEXTAUTH_SECRET = "local-dev-secret" }
    if (-not $env:NEXTAUTH_URL) { $env:NEXTAUTH_URL = $BaseUrl }
    $env:E2E_IGNORE_HTTPS_ERRORS = "1"
    $env:NODE_TLS_REJECT_UNAUTHORIZED = "0"
    $pnpmRunner = Get-PnpmRunner
    $pnpmArgs = @($pnpmRunner.PrefixArgs) + @("--filter", "@veyviz/web", "test:e2e:release-signoff")
    & $pnpmRunner.Command @pnpmArgs
    if ($LASTEXITCODE -ne 0) { throw "web release-signoff failed" }
  }

  $result = "passed"
}
finally {
  Invoke-Step "Capture release evidence" {
    & node tools/release/capture-release-evidence.mjs --evidence-dir $evidenceDir --result $result --env-file $EnvFile --compose-files $ComposeFiles --base-url $BaseUrl --gateway-health-url $GatewayHealthUrl
  }
}

if ($result -ne "passed") {
  throw "deploy-verify failed. Evidence captured in $evidenceDir"
}

Write-Host "Release deploy+verify passed. Evidence: $evidenceDir"
