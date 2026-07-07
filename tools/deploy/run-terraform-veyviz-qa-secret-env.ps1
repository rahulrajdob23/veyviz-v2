param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$TerraformArgs
)

$ErrorActionPreference = "Stop"

if (-not $TerraformArgs -or $TerraformArgs.Count -eq 0) {
  throw "Usage: powershell -File tools/deploy/run-terraform-veyviz-qa-secret-env.ps1 <terraform args...>"
}

$project = "veyviz-qa"
$secretMap = @{
  "TF_VAR_device_identity_database_password_wo" = "veyviz-qa-premium-cell-device-identity-db-password"
  "TF_VAR_policy_audit_database_password_wo" = "veyviz-qa-premium-cell-policy-audit-db-password"
}
$versionMap = @{
  "TF_VAR_device_identity_database_password_wo_version" = "veyviz-qa-premium-cell-device-identity-db-password"
  "TF_VAR_policy_audit_database_password_wo_version" = "veyviz-qa-premium-cell-policy-audit-db-password"
}

function Get-LatestEnabledVersion([string]$secretName) {
  $version = & gcloud secrets versions list $secretName `
    --project=$project `
    --filter="state=ENABLED" `
    --sort-by="~createTime" `
    --limit=1 `
    --format="value(name)"
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($version)) {
    throw "Could not resolve latest enabled version for Secret Manager secret '$secretName'."
  }
  return $version.Trim()
}

function Get-LatestSecretValue([string]$secretName) {
  $value = & gcloud secrets versions access latest `
    --project=$project `
    --secret=$secretName
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrEmpty($value)) {
    throw "Could not access latest enabled version for Secret Manager secret '$secretName'."
  }
  return $value
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$terraformDir = Join-Path $repoRoot "deploy\terraform\envs\prod"
$keysToClear = @("TF_VAR_create_sql_users_with_external_passwords") + $secretMap.Keys + $versionMap.Keys

try {
  $env:TF_VAR_create_sql_users_with_external_passwords = "true"

  foreach ($entry in $secretMap.GetEnumerator()) {
    [Environment]::SetEnvironmentVariable($entry.Key, (Get-LatestSecretValue $entry.Value), "Process")
  }

  foreach ($entry in $versionMap.GetEnumerator()) {
    [Environment]::SetEnvironmentVariable($entry.Key, (Get-LatestEnabledVersion $entry.Value), "Process")
  }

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

  foreach ($key in $keysToClear) {
    [Environment]::SetEnvironmentVariable($key, $null, "Process")
  }
}
