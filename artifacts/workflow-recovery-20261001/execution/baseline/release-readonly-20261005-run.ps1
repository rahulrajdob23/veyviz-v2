$ErrorActionPreference = 'Stop'
$baseline = Join-Path $PSScriptRoot 'release-readonly-20261005'
$env:RUNTIME_BASE_URL = 'https://staging.veyviz.com'
$env:RUNTIME_GATEWAY_HEALTH_URL = 'https://staging.veyviz.com/api/healthz'
$env:RUNTIME_GATEWAY_DEEP_HEALTH_URL = 'https://staging.veyviz.com/api/healthz/deep'
$env:RUNTIME_LOGIN_URL = 'https://staging.veyviz.com/login'
$env:RUNTIME_BFF_BLOCK_URL = 'https://staging.veyviz.com/api/cameras/registry'
$env:RUNTIME_QUERY_TOKEN_REJECTION_URL = 'https://staging.veyviz.com/web-api/alerts?access_token=blocked'
$env:NODE_TLS_REJECT_UNAUTHORIZED = '1'
& rtk proxy node tools/quality/runtime-slo-security-check.mjs --json > "$baseline-runtime.json"
$smokeExit = $LASTEXITCODE
[ordered]@{
  observedAtUtc = [DateTime]::UtcNow.ToString('o')
  sourceHead = (& rtk proxy git rev-parse HEAD)
  target = 'https://staging.veyviz.com'
  command = 'rtk proxy node tools/quality/runtime-slo-security-check.mjs --json'
  exitCode = $smokeExit
  authentication = 'anonymous GET requests only'
  scope = 'B04 runtime baseline only; no source/deployed digest correspondence, feature acceptance, role matrix, or rollback claim'
} | ConvertTo-Json | Set-Content -LiteralPath "$baseline-runtime-receipt.json" -Encoding UTF8
if ($smokeExit -ne 0) { exit $smokeExit }
$env:E2E_WEB_NO_SERVER = '1'
$env:E2E_WEB_BASE_URL = 'https://staging.veyviz.com'
$env:E2E_IGNORE_HTTPS_ERRORS = '1'
$env:E2E_DEFAULT_TENANT = 'demo'
& rtk proxy pnpm --filter '@veyviz/web' exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium --grep 'protected routes redirect fresh browsers|login without tenant' --workers=1 --retries=0 --max-failures=1 --reporter=json --output "$baseline-auth-output" > "$baseline-auth.json" 2> "$baseline-auth-stderr.log"
$authExit = $LASTEXITCODE
[ordered]@{
  observedAtUtc = [DateTime]::UtcNow.ToString('o')
  sourceHead = (& rtk proxy git rev-parse HEAD)
  target = 'https://staging.veyviz.com'
  command = 'rtk proxy pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium --grep "protected routes redirect fresh browsers|login without tenant" --workers=1 --retries=0 --max-failures=1 --reporter=json --output <owned-baseline>/release-readonly-20261005-auth-output'
  exitCode = $authExit
  authentication = 'fresh anonymous requests/browser; no submitted sign-in'
  scope = 'Two actual auth-entry checks only; remaining auth-entry cases and protected real-role matrix not executed'
} | ConvertTo-Json | Set-Content -LiteralPath "$baseline-auth-receipt.json" -Encoding UTF8
exit $authExit
