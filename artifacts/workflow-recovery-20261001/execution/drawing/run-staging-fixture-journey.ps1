param([ValidateSet('staging-fixture-journey.cjs', 'staging-postpublish-save.cjs')][string]$Journey = 'staging-fixture-journey.cjs')
$ErrorActionPreference = 'Stop'
$credentialText = [System.IO.File]::ReadAllText('C:\secure\staging-creds.txt')
$blocks = [regex]::Split($credentialText, '(?m)(?=^Tenant\s*:)')
$block = $blocks | Where-Object { $_ -match '(?im)^Tenant:\s*Gated Community\s*$' } | Select-Object -First 1
if (-not $block) { throw 'Requested tenant credential block missing' }
$env:E2E_PROD_USERNAME = [regex]::Match($block, '(?im)^username:\s*(.+?)\s*$').Groups[1].Value
$env:E2E_PROD_PASSWORD = [regex]::Match($block, '(?im)^password:\s*(.+?)\s*$').Groups[1].Value
$env:E2E_PROD_ADMIN_USERNAME = ''
$env:E2E_PROD_ADMIN_PASSWORD = ''
$env:E2E_WEB_BASE_URL = 'https://staging.veyviz.com'
$env:E2E_IGNORE_HTTPS_ERRORS = '1'
$env:E2E_DEFAULT_TENANT = 'gated-community'
$cookies = & node apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Staging auth bootstrap failed' }
$env:STAGING_QA_COOKIES = $cookies -join ''
Remove-Variable credentialText, blocks, block, cookies
& node (Join-Path 'artifacts/workflow-recovery-20261001/execution/drawing' $Journey)
exit $LASTEXITCODE
