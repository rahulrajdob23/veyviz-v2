$ErrorActionPreference = 'Stop'
if($env:ROOT_MOBILE_METRO_ADMISSION -cne 'approved' -or $env:C01_C02_RUNTIME_LEASE -cne 'exclusive'){throw 'root_native_Metro_exclusive_admission_required'}
function TaskSourceHash([string]$TaskPath){$taskStream=[IO.File]::OpenRead($TaskPath);$taskHasher=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($taskHasher.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}finally{$taskStream.Dispose();$taskHasher.Dispose()}}
$taskRepo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$taskProvenancePath=Join-Path $PSScriptRoot 'native-runtime-source-provenance-20261008-index-content.actual.json'
if((TaskSourceHash $taskProvenancePath) -cne '3bce62094cf5708057c5438caba60736254d4cf685a0234954544cc85fa0728e'){throw 'native_source_provenance_pin_changed'}
$taskSourceProof=Get-Content -LiteralPath $taskProvenancePath -Raw|ConvertFrom-Json
foreach($taskFile in $taskSourceProof.files){if((TaskSourceHash (Join-Path $taskRepo $taskFile.file)) -cne $taskFile.primarySHA256 -or (TaskSourceHash (Join-Path $taskSourceProof.workspace $taskFile.file)) -cne $taskFile.workspaceSHA256){throw 'native_entry_auth_player_source_changed'}}
$taskIndexPath=& git -C $taskRepo rev-parse --git-path index
if($LASTEXITCODE -ne 0){throw 'native_primary_index_path_unresolved'}
if(![IO.Path]::IsPathRooted($taskIndexPath)){$taskIndexPath=Join-Path $taskRepo $taskIndexPath}
if((TaskSourceHash $taskIndexPath) -cne '7edde046c5a4907714ecf47ada189d6c2ff9c3033ebbf92f3c3f47c1f3b71024'){throw 'native_reviewed_primary_index_changed'}
$taskAdb='C:/Users/rahul/AppData/Local/Android/Sdk/platform-tools/adb.exe'

$launchReceipt = Join-Path $PSScriptRoot 'native-runtime-approved-metro-20261008.launch.json'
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
& $taskAdb -s RZ8RB02EZ6B reverse tcp:8081 tcp:8081
if ($LASTEXITCODE -ne 0) { throw 'approved_USB_forwarding_failed' }
$privateLog = 'C:\secure\native-runtime-approved-metro-20261008.log'
[ordered]@{ schema='native.remaining.metro-launch.v1'; capturedAt=[DateTime]::UtcNow.ToString('o'); wrapperPid=$PID; freeMemoryMiB=$freeMiB; minimumFreeMemoryMiB=1800; rootAdmission='ROOT approved native-only Metro/reverse after canonical Runtime lease release'; originalApprovedScript='start-approved-device-runtime-20261005.ps1'; workspace=$taskMobile; expoCommand='../../node_modules/.bin/expo.cmd start --localhost --port 8081'; omittedApprovedChromeLaunch=$true; privateLog=$privateLog; nativePackage='ai.veyviz.mobile.v1'; signInPermitted=$false } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $launchReceipt -Encoding UTF8
Write-Output "Metro-only launch admitted: RAM${freeMiB}MiB, port8081, private log retained."
Push-Location $taskMobile
try { $ErrorActionPreference='Continue'; & rtk proxy '../../node_modules/.bin/expo.cmd' start --localhost --port 8081 *> $privateLog; $exit = $LASTEXITCODE }
finally { Pop-Location }
exit $exit
