$ErrorActionPreference = 'Stop'
$taskPrevious = @{}
$taskKeys = @('E2E_WEB_BASE_URL','E2E_IGNORE_HTTPS_ERRORS','E2E_DEFAULT_TENANT','E2E_PROD_USERNAME','E2E_PROD_PASSWORD','E2E_PROD_ADMIN_USERNAME','E2E_PROD_ADMIN_PASSWORD','STAGING_QA_COOKIES')
foreach ($taskKey in $taskKeys) { $taskPrevious[$taskKey] = [Environment]::GetEnvironmentVariable($taskKey, 'Process') }
try {
  $taskPrivate = [IO.File]::ReadAllText('C:\secure\staging-creds.txt')
  $taskBlock = [regex]::Split($taskPrivate, '(?m)(?=^Tenant\s*:)') | Where-Object { $_ -match '(?im)^Tenant:\s*Gated Community\s*$' } | Select-Object -First 1
  if (-not $taskBlock) { throw 'Requested tenant credentials missing' }
  $env:E2E_PROD_USERNAME = [regex]::Match($taskBlock, '(?im)^username:\s*(.+?)\s*$').Groups[1].Value
  $env:E2E_PROD_PASSWORD = [regex]::Match($taskBlock, '(?im)^password:\s*(.+?)\s*$').Groups[1].Value
  $env:E2E_PROD_ADMIN_USERNAME = ''; $env:E2E_PROD_ADMIN_PASSWORD = ''
  $env:E2E_WEB_BASE_URL = 'https://staging.veyviz.com'; $env:E2E_IGNORE_HTTPS_ERRORS = '1'; $env:E2E_DEFAULT_TENANT = 'gated-community'
  $taskCookies = & node 'apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs' 2>$null
  if ($LASTEXITCODE -ne 0) { throw 'Human authentication failed; no navigation check ran' }
  $env:STAGING_QA_COOKIES = $taskCookies -join ''
  $env:E2E_PROD_USERNAME = ''; $env:E2E_PROD_PASSWORD = ''
  Remove-Variable taskPrivate, taskBlock, taskCookies
  & node "$PSScriptRoot/navigation-matrix-readonly-staging.cjs"
  $taskExit = $LASTEXITCODE
} finally { foreach ($taskKey in $taskKeys) { [Environment]::SetEnvironmentVariable($taskKey, $taskPrevious[$taskKey], 'Process') } }
exit $taskExit
