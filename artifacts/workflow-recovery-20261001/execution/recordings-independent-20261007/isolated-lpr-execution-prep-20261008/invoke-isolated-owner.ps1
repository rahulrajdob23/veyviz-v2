param([switch]$OfflineCheck, [switch]$CheckpointOnly)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$entropy = [Text.Encoding]::UTF8.GetBytes('veyviz-staging:gated-community:recordings-independent-lpr')
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$testBytes = [Text.Encoding]::UTF8.GetBytes('offline-placeholder')
$testProtected = [Security.Cryptography.ProtectedData]::Protect($testBytes, $entropy, $scope)
$testRecovered = [Security.Cryptography.ProtectedData]::Unprotect($testProtected, $entropy, $scope)
if ([Text.Encoding]::UTF8.GetString($testRecovered) -ne 'offline-placeholder') { throw 'DPAPI self-check failed' }
& node (Join-Path $PSScriptRoot 'run.cjs') --check
if ($LASTEXITCODE -ne 0) { throw 'Cookie adapter offline check failed; no sign-in started' }
if ($OfflineCheck) { [pscustomobject]@{DPAPICurrentUserRoundtrip=$true;networkRequests=0;checkpointWritten=$false} | ConvertTo-Json -Compress; exit 0 }

$carrierPath = 'C:/secure/recordings-independent-20261008-lpr/native-owner-session.cookies.dpapi'
$reused = Test-Path -LiteralPath $carrierPath
$signIns = 0
try {
  if ($reused) {
    $payload = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($carrierPath), $entropy, $scope)
    $checkpoint = [Text.Encoding]::UTF8.GetString($payload) | ConvertFrom-Json
    if ($checkpoint.schemaVersion -ne 1 -or $checkpoint.target -ne 'veyviz-staging' -or $checkpoint.tenantId -ne 'gated-community') { throw 'Private checkpoint scope mismatch' }
    $env:STAGING_QA_COOKIES = $checkpoint.cookies | ConvertTo-Json -Depth 10 -Compress
  } else {
    $freeMiB = [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024)
    if ($freeMiB -lt 2048) { throw 'Light auth admission held below 2048 MiB; no sign-in started' }
    $credentialText = [IO.File]::ReadAllText('C:/secure/staging-creds.txt')
    $blocks = [regex]::Split($credentialText, '(?m)(?=^Tenant\s*:)')
    $block = $blocks | Where-Object { $_ -match '(?im)^Tenant:\s*Gated Community\s*$' } | Select-Object -First 1
    if (-not $block) { throw 'Approved tenant credential block missing' }
    $env:E2E_PROD_USERNAME = [regex]::Match($block, '(?im)^username:\s*(.+?)\s*$').Groups[1].Value
    $env:E2E_PROD_PASSWORD = [regex]::Match($block, '(?im)^password:\s*(.+?)\s*$').Groups[1].Value
    if (-not $env:E2E_PROD_USERNAME -or -not $env:E2E_PROD_PASSWORD) { throw 'Approved credentials missing' }
    $env:E2E_PROD_ADMIN_USERNAME = ''; $env:E2E_PROD_ADMIN_PASSWORD = ''
    $env:E2E_WEB_BASE_URL = 'https://staging.veyviz.com'; $env:E2E_IGNORE_HTTPS_ERRORS = '0'
    $env:E2E_DEFAULT_TENANT = 'gated-community'; $env:E2E_EXPECTED_WORKSPACE_NAME = ''
    $cookies = & node apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'One approved sign-in failed; no retry or admin requests' }
    $signIns = 1; $env:STAGING_QA_COOKIES = $cookies -join ''
    $checkpoint = @{schemaVersion=1;target='veyviz-staging';tenantId='gated-community';savedUtc=[DateTime]::UtcNow.ToString('o');cookies=($env:STAGING_QA_COOKIES | ConvertFrom-Json)}
    $payload = [Text.Encoding]::UTF8.GetBytes(($checkpoint | ConvertTo-Json -Depth 10 -Compress))
    $protected = [Security.Cryptography.ProtectedData]::Protect($payload, $entropy, $scope)
    $file = [IO.File]::Open($carrierPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $file.Write($protected, 0, $protected.Length) } finally { $file.Dispose() }
    $roundtrip = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($carrierPath), $entropy, $scope)
    if ([Text.Encoding]::UTF8.GetString($roundtrip) -ne [Text.Encoding]::UTF8.GetString($payload)) { throw 'Private checkpoint readback mismatch' }
    Remove-Variable credentialText, blocks, block, cookies
  }
  $env:E2E_PROD_USERNAME = $null; $env:E2E_PROD_PASSWORD = $null
  & node (Join-Path $PSScriptRoot 'run.cjs') --check-carrier
  if ($LASTEXITCODE -ne 0) { throw 'Actual cookie adapter check failed; private DPAPI checkpoint retained; no admin requests' }
  $receipt = @{at=[DateTime]::UtcNow.ToString('o');target='veyviz-staging';reusedQualifiedPrivateCheckpoint=$reused;signInsThisInvocation=$signIns;DPAPICurrentUser=$true;privateCheckpointReadbackPassed=$true;actualCookieShapeCheckPassed=$true;adminRequests=0;setupWrites=0;events=0;auditWriteHold=$true;acceptanceClosed=$false}
  [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'native-signin-checkpoint.actual.json'), ($receipt | ConvertTo-Json -Depth 5))
  $receipt | ConvertTo-Json -Compress
  if ($CheckpointOnly) { $resultCode = 0 } else {
    # ROOT's audit append-order hold is enforced before all setup/admin requests.
    & node (Join-Path $PSScriptRoot 'run.cjs') --execute
    $resultCode = $LASTEXITCODE
  }
} finally {
  $env:E2E_PROD_USERNAME = $null; $env:E2E_PROD_PASSWORD = $null; $env:STAGING_QA_COOKIES = $null
}
exit $resultCode
