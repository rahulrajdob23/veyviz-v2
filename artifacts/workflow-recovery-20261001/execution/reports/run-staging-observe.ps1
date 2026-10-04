$ErrorActionPreference = 'Stop'
$credentialText = [System.IO.File]::ReadAllText('C:\secure\staging-creds.txt')
$blocks = [regex]::Split($credentialText, '(?m)(?=^Tenant\s*:)')
$block = $blocks | Where-Object { $_ -match '(?im)^Tenant:\s*Gated Community\s*$' } | Select-Object -First 1
if (-not $block) { throw 'Requested tenant credentials were not found.' }
$env:E2E_PROD_USERNAME = [regex]::Match($block, '(?im)^username:\s*(.+?)\s*$').Groups[1].Value
$env:E2E_PROD_PASSWORD = [regex]::Match($block, '(?im)^password:\s*(.+?)\s*$').Groups[1].Value
if (-not $env:E2E_PROD_USERNAME -or -not $env:E2E_PROD_PASSWORD) { throw 'Requested tenant credentials were incomplete.' }
$env:E2E_WEB_BASE_URL = 'https://staging.veyviz.com'
$env:E2E_IGNORE_HTTPS_ERRORS = '1'
$env:E2E_DEFAULT_TENANT = 'gated-community'
$env:E2E_PROD_ADMIN_USERNAME = ''
$env:E2E_PROD_ADMIN_PASSWORD = ''
$cookies = & node 'apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs' 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Report auth bootstrap failed.' }
$env:STAGING_QA_COOKIES = $cookies -join ''
Remove-Variable credentialText, blocks, block, cookies
& node 'artifacts/workflow-recovery-20261001/execution/reports/staging-reports-observe.cjs'
exit $LASTEXITCODE
