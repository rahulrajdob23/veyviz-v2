param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$TerraformArgs
)

$ErrorActionPreference = "Stop"

if (-not $TerraformArgs -or $TerraformArgs.Count -eq 0) {
  throw "Usage: powershell -File tools/deploy/run-terraform-vevyiz-tenants-provider-secrets.ps1 <terraform args...>"
}

$secretPrefix = "vevyiz-tenants-premium-cell"

function Get-ProcessEnvValue {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Name,
    [string[]]$Aliases = @()
  )

  foreach ($key in @($Name) + $Aliases) {
    $value = [Environment]::GetEnvironmentVariable($key, "Process")
    if (-not [string]::IsNullOrWhiteSpace($value)) {
      return $value
    }
  }

  return $null
}

$requiredEnv = @(
  @{ Name = "VEYVIZ_ALERTS_SMTP_PASSWORD"; Aliases = @() },
  @{ Name = "VEYVIZ_ALERTS_TWILIO_AUTH_TOKEN"; Aliases = @() },
  @{ Name = "VEYVIZ_REPORTS_SMTP_USER"; Aliases = @() },
  @{
    Name = "VEYVIZ_REPORTS_SMTP_PASS"
    Aliases = @("VEYVIZ_REPORTS_SMTP_PASSWORD")
  }
)

$missing = @(
  foreach ($entry in $requiredEnv) {
    if ($null -eq (Get-ProcessEnvValue -Name $entry.Name -Aliases $entry.Aliases)) {
      if ($entry.Aliases.Count -gt 0) {
        "$($entry.Name) (or $($entry.Aliases -join ', '))"
      } else {
        $entry.Name
      }
    }
  }
)

if ($missing.Count -gt 0) {
  throw "Missing required process environment variable(s): $($missing -join ', ')"
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$terraformDir = Join-Path $repoRoot "deploy\terraform\envs\prod"

$overrides = [ordered]@{
  "$secretPrefix-alerts-smtp-password" = Get-ProcessEnvValue -Name "VEYVIZ_ALERTS_SMTP_PASSWORD"
  "$secretPrefix-alerts-twilio-auth-token" = Get-ProcessEnvValue -Name "VEYVIZ_ALERTS_TWILIO_AUTH_TOKEN"
  "$secretPrefix-reports-smtp-user" = Get-ProcessEnvValue -Name "VEYVIZ_REPORTS_SMTP_USER"
  "$secretPrefix-reports-smtp-pass" = Get-ProcessEnvValue -Name "VEYVIZ_REPORTS_SMTP_PASS" -Aliases @("VEYVIZ_REPORTS_SMTP_PASSWORD")
}

$previousOverride = $env:TF_VAR_runtime_secret_value_overrides

try {
  $env:TF_VAR_runtime_secret_value_overrides = $overrides | ConvertTo-Json -Compress
  Push-Location $terraformDir
  & terraform @TerraformArgs
  $exitCode = $LASTEXITCODE
  Pop-Location
  exit $exitCode
}
finally {
  if ((Get-Location).Path -eq $terraformDir) {
    Pop-Location
  }

  if ($null -eq $previousOverride) {
    [Environment]::SetEnvironmentVariable("TF_VAR_runtime_secret_value_overrides", $null, "Process")
  } else {
    $env:TF_VAR_runtime_secret_value_overrides = $previousOverride
  }
}
