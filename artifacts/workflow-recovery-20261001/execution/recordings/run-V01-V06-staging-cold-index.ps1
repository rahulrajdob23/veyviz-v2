$ErrorActionPreference = 'Stop'
$taskCredentialText = [System.IO.File]::ReadAllText('C:\secure\staging-creds.txt')
$taskCredentialBlocks = [regex]::Split($taskCredentialText, '(?m)(?=^Tenant\s*:)')
$taskCredentialBlock = $taskCredentialBlocks | Where-Object { $_ -match '(?im)^Tenant:\s*Gated Community\s*$' } | Select-Object -First 1
if (-not $taskCredentialBlock) { throw 'Requested tenant credentials were not found.' }
$taskUsername = [regex]::Match($taskCredentialBlock, '(?im)^username:\s*(.+?)\s*$').Groups[1].Value
$taskPassword = [regex]::Match($taskCredentialBlock, '(?im)^password:\s*(.+?)\s*$').Groups[1].Value
if (-not $taskUsername -or -not $taskPassword) { throw 'Requested tenant credentials were incomplete.' }
$env:E2E_WEB_BASE_URL='https://staging.veyviz.com';$env:E2E_IGNORE_HTTPS_ERRORS='1';$env:E2E_DEFAULT_TENANT='gated-community'
$env:E2E_PROD_USERNAME=$taskUsername;$env:E2E_PROD_PASSWORD=$taskPassword;$env:E2E_PROD_ADMIN_USERNAME='';$env:E2E_PROD_ADMIN_PASSWORD=''
$taskCookies = & node 'apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs' 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Read-only recording authentication failed.' }
$env:STAGING_QA_COOKIES=$taskCookies -join ''
Remove-Variable taskUsername,taskPassword,taskCredentialText,taskCredentialBlocks,taskCredentialBlock,taskCookies
try { & node 'artifacts/workflow-recovery-20261001/execution/recordings/V01-V06-staging-cold-index.cjs';$taskExit=$LASTEXITCODE }
finally { Remove-Item Env:STAGING_QA_COOKIES,Env:E2E_PROD_USERNAME,Env:E2E_PROD_PASSWORD -ErrorAction SilentlyContinue }
exit $taskExit
