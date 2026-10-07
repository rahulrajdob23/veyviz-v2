$ErrorActionPreference = 'Stop'
$launchReceipt = Join-Path $PSScriptRoot 'native-remaining-20261007-metro-restore01.launch.json'
if (Test-Path -LiteralPath $launchReceipt) { throw 'metro_restore_already_launched' }
$memory = Get-CimInstance Win32_OperatingSystem
$freeMiB = [math]::Floor($memory.FreePhysicalMemory / 1024)
if ($freeMiB -lt 1800) { throw 'native_1800MiB_gate_failed' }
if (@([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object { $_.Port -eq 8081 }).Count -ne 0) { throw 'metro_port_already_owned' }
$taskMobile = Join-Path $PSScriptRoot 'dependency-workspace\apps\mobile'
$env:CI = '1'
$env:EXPO_NO_TELEMETRY = '1'
$env:EXPO_PUBLIC_API_BASE_URL = 'https://staging.veyviz.com'
$env:EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS = 'https://staging.veyviz.com/keycloak/realms'
$env:EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_CLIENT_IDS = 'hub-mobile'
$env:EXPO_PUBLIC_MOBILE_AUTH_ALLOWED_REDIRECT_URIS = 'veyviz://auth/callback'
& rtk proxy adb -s RZ8RB02EZ6B reverse tcp:8081 tcp:8081
if ($LASTEXITCODE -ne 0) { throw 'approved_USB_forwarding_failed' }
$privateLog = 'C:\secure\native-remaining-20261007-metro-restore01.log'
[ordered]@{ schema='native.remaining.metro-launch.v1'; capturedAt=[DateTime]::UtcNow.ToString('o'); wrapperPid=$PID; freeMemoryMiB=$freeMiB; minimumFreeMemoryMiB=1800; rootAdmission='LOCAL cycle released after independently qualified cleanup8b1c9f; Metro-only ownership admitted'; originalApprovedScript='start-approved-device-runtime-20261005.ps1'; workspace=$taskMobile; expoCommand='../../node_modules/.bin/expo.cmd start --localhost --port 8081'; omittedApprovedChromeLaunch=$true; privateLog=$privateLog; nativePackage='ai.veyviz.mobile.v1'; signInPermitted=$false } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $launchReceipt -Encoding UTF8
Write-Output "Metro-only launch admitted: RAM${freeMiB}MiB, port8081, private log retained."
Push-Location $taskMobile
try { $ErrorActionPreference='Continue'; & rtk proxy '../../node_modules/.bin/expo.cmd' start --localhost --port 8081 *> $privateLog; $exit = $LASTEXITCODE }
finally { Pop-Location }
exit $exit
