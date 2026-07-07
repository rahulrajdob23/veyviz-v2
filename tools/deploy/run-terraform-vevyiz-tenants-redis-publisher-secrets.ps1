param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$TerraformArgs
)

$ErrorActionPreference = "Stop"

if (-not $TerraformArgs -or $TerraformArgs.Count -eq 0) {
  throw "Usage: powershell -File tools/deploy/run-terraform-vevyiz-tenants-redis-publisher-secrets.ps1 <terraform args...>"
}

$secretPrefix = "vevyiz-tenants-premium-cell"
$adminPasswordEnv = "VEYVIZ_REDIS_PUBLISHER_GATEWAY_ADMIN_PASSWORD"
$gatewayAdminPassword = [Environment]::GetEnvironmentVariable($adminPasswordEnv, "Process")

if ([string]::IsNullOrWhiteSpace($gatewayAdminPassword)) {
  throw "Missing required process environment variable: $adminPasswordEnv"
}

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$terraformDir = Join-Path $repoRoot "deploy\terraform\envs\prod"
$encodedPassword = [System.Uri]::EscapeDataString($gatewayAdminPassword)
$gatewayUrl = "rediss://default:$encodedPassword@redis-publisher-gateway.vevyiz-tenants.svc.cluster.local:6379/0"

$overrides = [ordered]@{
  "$secretPrefix-redis-publisher-gateway-admin-password" = $gatewayAdminPassword
  "$secretPrefix-redis-publisher-gateway-url" = $gatewayUrl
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
