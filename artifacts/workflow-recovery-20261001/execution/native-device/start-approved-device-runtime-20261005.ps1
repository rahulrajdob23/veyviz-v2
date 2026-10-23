# Run manually: the automated command runner rejected this approved launch.
$ErrorActionPreference = 'Stop'
$taskAdb = 'C:\Users\rahul\AppData\Local\Android\Sdk\platform-tools\adb.exe'
$taskMobile = Join-Path $PSScriptRoot 'dependency-workspace\apps\mobile'
$env:CI = '1'
$env:EXPO_NO_TELEMETRY = '1'
$env:EXPO_PUBLIC_API_BASE_URL = 'https://staging.veyviz.com'
$env:EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS = 'https://staging.veyviz.com/keycloak/realms'
$env:EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_CLIENT_IDS = 'hub-mobile'
$env:EXPO_PUBLIC_MOBILE_AUTH_ALLOWED_REDIRECT_URIS = 'veyviz://auth/callback'
& $taskAdb -s RZ8RB02EZ6B reverse tcp:8081 tcp:8081
if ($LASTEXITCODE -ne 0) { throw 'USB forwarding failed' }
& $taskAdb -s RZ8RB02EZ6B shell am start -W -a android.intent.action.VIEW -d https://staging.veyviz.com/login com.android.chrome
if ($LASTEXITCODE -ne 0) { throw 'Approved Chrome launch failed' }
Push-Location $taskMobile
try { & '../../node_modules/.bin/expo.cmd' start --localhost --port 8081 }
finally { Pop-Location }
