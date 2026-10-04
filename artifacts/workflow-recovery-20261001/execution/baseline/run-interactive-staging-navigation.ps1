$ErrorActionPreference = 'Stop'
$credentialText = [System.IO.File]::ReadAllText('C:\secure\staging-creds.txt')
$blocks = [regex]::Split($credentialText, '(?m)(?=^Tenant\s*:)')
$block = $blocks | Where-Object { $_ -match '(?im)^Tenant:\s*Gated Community\s*$' } | Select-Object -First 1
if (-not $block) { throw 'Requested tenant credentials were not found.' }
$username = [regex]::Match($block, '(?im)^username:\s*(.+?)\s*$').Groups[1].Value
$password = [regex]::Match($block, '(?im)^password:\s*(.+?)\s*$').Groups[1].Value
if (-not $username -or -not $password) { throw 'Requested tenant credentials were incomplete.' }

$env:E2E_WEB_BASE_URL = 'https://staging.veyviz.com'
$env:E2E_IGNORE_HTTPS_ERRORS = '1'
$env:E2E_DEFAULT_TENANT = 'gated-community'
$env:E2E_PROD_USERNAME = $username
$env:E2E_PROD_PASSWORD = $password
$env:E2E_PROD_ADMIN_USERNAME = ''
$env:E2E_PROD_ADMIN_PASSWORD = ''
$cookies = & node 'apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs' 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Read-only auth bootstrap failed; no route sweep was run.' }
$env:STAGING_QA_COOKIES = $cookies -join ''
Remove-Variable username, password, credentialText, blocks, block, cookies

$result = & node 'artifacts/workflow-recovery-20261001/execution/baseline/interactive-staging-navigation.cjs'
$exitCode = $LASTEXITCODE
$outputPath = 'artifacts/workflow-recovery-20261001/execution/baseline/staging-interactive-navigation-console.json'
[System.IO.File]::WriteAllText((Join-Path (Get-Location).Path $outputPath), ($result -join "`n") + "`n")
Write-Output "Result: $outputPath"
Write-Output "Exit code: $exitCode"
exit $exitCode
