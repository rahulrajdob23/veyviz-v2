param([switch]$SecondBatch, [switch]$ReadOnlyUi)
$ErrorActionPreference = 'Stop'
# Reuse the existing human bootstrap; credentials and cookies remain process-only.
$privateConfig = [System.IO.File]::ReadAllText('C:\secure\staging-creds.txt')
$tenantBlocks = [regex]::Split($privateConfig, '(?m)(?=^Tenant\s*:)')
$tenantBlock = $tenantBlocks | Where-Object { $_ -match '(?im)^Tenant:\s*Gated Community\s*$' } | Select-Object -First 1
if (-not $tenantBlock) { throw 'Requested tenant credentials were not found.' }
$operatorUser = [regex]::Match($tenantBlock, '(?im)^username:\s*(.+?)\s*$').Groups[1].Value
$operatorPassword = [regex]::Match($tenantBlock, '(?im)^password:\s*(.+?)\s*$').Groups[1].Value
if (-not $operatorUser -or -not $operatorPassword) { throw 'Requested tenant credentials were incomplete.' }
$previousEnvironment = @{}
$taskEnvironmentKeys = @('E2E_WEB_BASE_URL', 'E2E_IGNORE_HTTPS_ERRORS', 'E2E_DEFAULT_TENANT', 'E2E_PROD_USERNAME', 'E2E_PROD_PASSWORD', 'E2E_PROD_ADMIN_USERNAME', 'E2E_PROD_ADMIN_PASSWORD', 'STAGING_QA_COOKIES', 'STAGING_QA_WRITES')
foreach ($taskEnvironmentKey in $taskEnvironmentKeys) { $previousEnvironment[$taskEnvironmentKey] = [Environment]::GetEnvironmentVariable($taskEnvironmentKey, 'Process') }
try {
  $env:E2E_WEB_BASE_URL = 'https://staging.veyviz.com'
  $env:E2E_IGNORE_HTTPS_ERRORS = '1'
  $env:E2E_DEFAULT_TENANT = 'gated-community'
  $env:E2E_PROD_USERNAME = $operatorUser
  $env:E2E_PROD_PASSWORD = $operatorPassword
  $env:E2E_PROD_ADMIN_USERNAME = ''
  $env:E2E_PROD_ADMIN_PASSWORD = ''
  $authCookies = & node 'apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs' 2>$null
  if ($LASTEXITCODE -ne 0) { throw 'Human bootstrap failed; no connected fixture write was run.' }
  $env:STAGING_QA_COOKIES = $authCookies -join ''
  $env:E2E_PROD_USERNAME = ''
  $env:E2E_PROD_PASSWORD = ''
  Remove-Variable privateConfig, tenantBlocks, tenantBlock, operatorUser, operatorPassword, authCookies
  if ($ReadOnlyUi) {
    $env:STAGING_QA_WRITES = 'none'
    & node 'artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.cjs' --read-only-ui
  } elseif ($SecondBatch) {
    $env:STAGING_QA_WRITES = 'owned-muted-alerts'
    & node 'artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.cjs' --second-batch
  } else {
    $env:STAGING_QA_WRITES = 'owned-muted-alerts'
    & node 'artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.cjs'
  }
  $taskExitCode = $LASTEXITCODE
} finally {
  foreach ($taskEnvironmentKey in $taskEnvironmentKeys) { [Environment]::SetEnvironmentVariable($taskEnvironmentKey, $previousEnvironment[$taskEnvironmentKey], 'Process') }
}
exit $taskExitCode
