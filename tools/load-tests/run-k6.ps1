param(
  [string]$Scenario = "steady-state",
  [string]$EnvFile = "",
  [string]$BaseUrl = "",
  [string]$ResultsDir = "",
  [string]$BearerToken = "",
  [string]$CatalogFile = "",
  [string]$ScriptFile = "",
  [string]$DockerImage = "",
  [string]$K6JsonOutput = "",
  [ValidateSet("Auto", "Local", "Docker")]
  [string]$ExecutionMode = "Auto",
  [switch]$ValidateOnly,
  [switch]$AllowThresholdFailure,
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

function Set-IfPresent([System.Collections.IDictionary]$Target, [string]$Key, [string]$Value) {
  if ($Value) {
    $Target[$Key] = $Value
  }
}

function Resolve-RepoPath(
  [string]$Candidate,
  [string]$DefaultPath,
  [string]$RepoRoot,
  [string]$ScriptsRoot
) {
  $effective = if ($Candidate) { $Candidate } else { $DefaultPath }
  $attempts = @()

  if ([System.IO.Path]::IsPathRooted($effective)) {
    $attempts += $effective
  } else {
    $attempts += (Join-Path $RepoRoot $effective)
    $attempts += (Join-Path $ScriptsRoot $effective)
  }

  foreach ($attempt in $attempts | Select-Object -Unique) {
    if (Test-Path -LiteralPath $attempt) {
      return (Resolve-Path -LiteralPath $attempt).ProviderPath
    }
  }

  throw "Could not resolve path '$effective'. Checked: $($attempts -join ', ')"
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).ProviderPath
$scriptsRoot = (Resolve-Path (Join-Path $repoRoot "tools\load-tests")).ProviderPath
$catalogPath = Resolve-RepoPath $CatalogFile (Join-Path $scriptsRoot "scenario-catalog.json") $repoRoot $scriptsRoot
$scenarioLocalPath = Resolve-RepoPath $ScriptFile (Join-Path $scriptsRoot "scenarios\article-top-10.js") $repoRoot $scriptsRoot
$normalizedScriptsRoot = $scriptsRoot.TrimEnd('\')
$normalizedScenarioPath = $scenarioLocalPath
if (-not $normalizedScenarioPath.StartsWith("$normalizedScriptsRoot\")) {
  throw "Scenario script '$scenarioLocalPath' must live under '$scriptsRoot' for Docker execution."
}
$scenarioRelativePath = $normalizedScenarioPath.Substring($normalizedScriptsRoot.Length + 1).Replace('\', '/')
$catalogRelativePath = $catalogPath.Substring($normalizedScriptsRoot.Length + 1).Replace('\', '/')

$catalog = Get-Content -LiteralPath $catalogPath | ConvertFrom-Json
$scenarioNames = @($catalog.PSObject.Properties.Name)

if ($scenarioNames -notcontains $Scenario) {
  $available = ($scenarioNames | Sort-Object) -join ', '
  throw "Unknown scenario '$Scenario'. Available scenarios: $available"
}

if (-not $ResultsDir) {
  $timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $ResultsDir = Join-Path $repoRoot "artifacts\load-tests\$timestamp"
}

$resultsRoot = (New-Item -ItemType Directory -Force -Path $ResultsDir).FullName
$containerScriptsRoot = "/scripts"
$containerResultsRoot = "/results"
$scenarioScript = "$containerScriptsRoot/$scenarioRelativePath"
$resultStem = "$Scenario-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
$jsonOutputFile = if ($K6JsonOutput) { $K6JsonOutput } else { "$resultStem-timeseries.json" }
$k6DockerImage = if ($DockerImage) { $DockerImage } elseif ($env:K6_DOCKER_IMAGE) { $env:K6_DOCKER_IMAGE } else { "grafana/k6:0.55.0" }

$envVars = [ordered]@{}
$envFromFile = Read-EnvFile $EnvFile
foreach ($entry in $envFromFile.GetEnumerator()) {
  $envVars[$entry.Key] = $entry.Value
}

$passThroughEnvNames = @(
  "LOADTEST_TENANT",
  "LOADTEST_USERNAME",
  "LOADTEST_PASSWORD",
  "SESSION_EXPECTED_TENANT",
  "SESSION_EXPECTED_ROLE",
  "LOADTEST_CALLBACK_URL",
  "LOADTEST_LOCALE",
  "REQUEST_TIMEOUT",
  "MAX_REDIRECTS",
  "PAGE_P95_MS",
  "API_P95_MS",
  "API_STEP_P95_MS",
  "PAGE_ERROR_RATE",
  "API_ERROR_RATE",
  "DURATION_SCALE",
  "RATE_SCALE",
  "VU_SCALE",
  "ALERTS_WS_URL",
  "LOADTEST_ENABLE_WRITES",
  "LOG_FAILURES"
)

foreach ($name in $passThroughEnvNames) {
  $value = [Environment]::GetEnvironmentVariable($name)
  if ($value -and -not $envVars.Contains($name)) {
    $envVars[$name] = $value
  }
}

$envVars["SCENARIO"] = $Scenario
$envVars["SCENARIO_CATALOG_FILE"] = "../$catalogRelativePath"
Set-IfPresent $envVars "BASE_URL" $BaseUrl
Set-IfPresent $envVars "LOADTEST_BEARER_TOKEN" $BearerToken

if ($InsecureSkipTlsVerify.IsPresent) {
  $envVars["INSECURE_SKIP_TLS_VERIFY"] = "true"
}

$localK6 = Get-Command k6 -ErrorAction SilentlyContinue
$localK6Path = if ($localK6) { $localK6.Source } else { $null }
if (-not $localK6Path) {
  $defaultK6Path = Join-Path ${env:ProgramFiles} "k6\k6.exe"
  if (Test-Path -LiteralPath $defaultK6Path) {
    $localK6Path = $defaultK6Path
  }
}
$resolvedExecutionMode = $ExecutionMode
if ($resolvedExecutionMode -eq "Auto") {
  if ($localK6Path) {
    $resolvedExecutionMode = "Local"
  } else {
    $resolvedExecutionMode = "Docker"
  }
}

if ($resolvedExecutionMode -eq "Local" -and -not $localK6Path) {
  throw "ExecutionMode=Local requested, but k6 was not found in PATH."
}

if ($resolvedExecutionMode -eq "Docker") {
  $dockerCheck = cmd /c "docker info 2>&1"
  if ($LASTEXITCODE -ne 0) {
    throw "Docker engine is not reachable from this shell. Start Docker Desktop or use a local k6 binary. docker info output: $dockerCheck"
  }

  $dockerArgs = @(
    "run",
    "--rm",
    "-i",
    "-v",
    "${scriptsRoot}:${containerScriptsRoot}",
    "-v",
    "${resultsRoot}:${containerResultsRoot}"
  )

  foreach ($entry in $envVars.GetEnumerator()) {
    if ($null -eq $entry.Value -or $entry.Value -eq "") {
      continue
    }
    $dockerArgs += @("-e", "$($entry.Key)=$($entry.Value)")
  }

  $dockerArgs += $k6DockerImage

  if ($ValidateOnly.IsPresent) {
    $archivePath = "$containerResultsRoot/$resultStem.tar"
    $dockerArgs += @("archive", $scenarioScript, "-O", $archivePath)
    Write-Host "Validating k6 script for scenario '$Scenario'..."
  } else {
    $summaryPath = "$containerResultsRoot/$resultStem-summary.json"
    $timeseriesPath = "$containerResultsRoot/$jsonOutputFile"
    $dockerArgs += @("run", "--summary-export", $summaryPath, "--out", "json=$timeseriesPath", $scenarioScript)
    Write-Host "Running scenario '$Scenario'..."
  }

  Write-Host "Mode:" $resolvedExecutionMode
  Write-Host "Scripts:" $scriptsRoot
  Write-Host "Results:" $resultsRoot

  & docker @dockerArgs
  $exitCode = $LASTEXITCODE
} else {
  $k6Args = @()
  foreach ($entry in $envVars.GetEnumerator()) {
    if ($null -eq $entry.Value -or $entry.Value -eq "") {
      continue
    }
    $k6Args += @("--env", "$($entry.Key)=$($entry.Value)")
  }

  if ($ValidateOnly.IsPresent) {
    $archivePath = Join-Path $resultsRoot "$resultStem.tar"
    $k6Args += @("archive", $scenarioLocalPath, "-O", $archivePath)
    Write-Host "Validating k6 script for scenario '$Scenario'..."
  } else {
    $summaryPath = Join-Path $resultsRoot "$resultStem-summary.json"
    $timeseriesPath = Join-Path $resultsRoot $jsonOutputFile
    $k6Args += @("run", "--summary-export", $summaryPath, "--out", "json=$timeseriesPath", $scenarioLocalPath)
    Write-Host "Running scenario '$Scenario'..."
  }

  Write-Host "Mode:" $resolvedExecutionMode
  Write-Host "Scripts:" $scriptsRoot
  Write-Host "Results:" $resultsRoot

  & $localK6Path @k6Args
  $exitCode = $LASTEXITCODE
}

if ($exitCode -ne 0 -and -not ($AllowThresholdFailure.IsPresent -and $exitCode -eq 99)) {
  throw "k6 exited with code $exitCode"
}

Write-Host "Completed scenario '$Scenario'."
