$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
$out = Join-Path $root 'artifacts/workflow-recovery-20261001/execution/native-device'
$prefix = 'native-remaining-20261007-readiness01'
$serial = 'RZ8RB02EZ6B'
function Read-Adb([string[]]$Arguments) {
  $result = & rtk proxy adb -s $serial @Arguments 2>&1
  if ($LASTEXITCODE -ne 0) { throw "adb_read_failed ($($Arguments -join ',')): $($result | Select-Object -First 1)" }
  return ($result -join "`n")
}
function Hash-File([string]$Path) {
  $sha = [Security.Cryptography.SHA256]::Create()
  $stream = [IO.File]::OpenRead($Path)
  try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
  finally { $stream.Dispose(); $sha.Dispose() }
}
$uiText = Read-Adb -Arguments @('shell','cat','/sdcard/native-remaining-20261007-readiness-ui.xml')
[xml]$ui = $uiText
$nodes = @($ui.SelectNodes('//node'))
if (@($nodes | Where-Object { $_.package -eq 'ai.veyviz.mobile.v1' }).Count -eq 0) { throw 'native_package_missing_from_ui' }
$title = @($nodes | Where-Object { $_.'resource-id' -eq 'ai.veyviz.mobile.v1:id/catalyst_redbox_title' })
if ($title.Count -ne 1 -or !$title[0].text.StartsWith('Unable to load script.')) { throw 'unexpected_native_screen' }
if (@($nodes | Where-Object { $_.password -eq 'true' }).Count -gt 0) { throw 'password_ui_not_safe_for_capture' }
[IO.File]::WriteAllText((Join-Path $out "$prefix.ui.xml"), $uiText, [Text.UTF8Encoding]::new($false))
$package = Read-Adb -Arguments @('shell','dumpsys','package','ai.veyviz.mobile.v1')
$meta = @($package -split "`n" | Where-Object { $_ -match '^\s*(versionCode|versionName|firstInstallTime|lastUpdateTime|flags=|pkgFlags=)' } | ForEach-Object { $_.Trim() })
$workspace = Join-Path $out 'dependency-workspace'
$files = @('apps/mobile/App.tsx','apps/mobile/metro.config.js','apps/mobile/src/redesign-v2/auth/AuthNavigator.tsx','apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx','apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx','apps/mobile/src/redesign-v2/auth/useAuthController.ts','apps/mobile/src/services/mobileApiClient.ts','apps/mobile/src/services/mobileServerEndpoints.ts','apps/mobile/src/native/media/nativeLiveGridPlaybackPool.ts','libs/shared/src/media/recent-routes.ts')
$bindings = foreach ($relative in $files) {
  $source = Join-Path $root $relative
  $served = Join-Path $workspace $relative
  $exists = Test-Path -LiteralPath $served
  $sourceHash = Hash-File $source
  $servedHash = if ($exists) { Hash-File $served } else { $null }
  [ordered]@{ relative=$relative; originalSha256=$sourceHash; savedWorkspaceExists=$exists; savedWorkspaceSha256=$servedHash; exactBytesMatch=($sourceHash -eq $servedHash) }
}
$listener = @([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object { $_.Port -eq 8081 } | ForEach-Object { $_.ToString() })
$receipt = [ordered]@{
  schema='native.remaining.runtime-readiness.v1'; capturedAt=[DateTime]::UtcNow.ToString('o'); acceptanceFamilyAwarded=$false
  device=[ordered]@{ serial=$serial; model=(Read-Adb -Arguments @('shell','getprop','ro.product.model')).Trim(); android=(Read-Adb -Arguments @('shell','getprop','ro.build.version.release')).Trim(); package='ai.veyviz.mobile.v1'; metadata=$meta; pid=(Read-Adb -Arguments @('shell','pidof','ai.veyviz.mobile.v1')).Trim(); display=(Read-Adb -Arguments @('shell','wm','size')).Trim(); enabledAccessibilityServices=(Read-Adb -Arguments @('shell','settings','get','secure','enabled_accessibility_services')).Trim() }
  actualColdLaunch=[ordered]@{ command='rtk proxy adb -s RZ8RB02EZ6B shell am start -W -n ai.veyviz.mobile.v1/.MainActivity'; toolChunk='e91f7c'; status='ok'; launchState='COLD'; activity='ai.veyviz.mobile.v1/.MainActivity'; totalTimeMs=1642; waitTimeMs=1649; qualification='Transcribed from actual command output, before these read-only captures.' }
  actualRuntime=[ordered]@{ visibleNativeError=$title[0].text; metroListeners=$listener; adbReverse=(Read-Adb -Arguments @('reverse','--list')).Trim(); savedWorkspaceBindings=$bindings; qualification='Saved source hashes establish file custody only. No loaded current JavaScript bundle exists at this failed launch.' }
  artifacts=@{ ui="$prefix.ui.xml"; screenshot=$null; screenshotFailure=@{ command='rtk proxy adb -s RZ8RB02EZ6B shell screencap -p /sdcard/native-remaining-20261007-readiness01.png'; toolChunk='1c01f1'; exitCode=1; stdoutBytes=0; fileBytes=0; awakeReadbackChunk='56319d'; qualification='Actual capture failed without diagnostic output. Device was Awake with MainActivity focused on independent readback; no screenshot proof is claimed.' } }
  blockedRows=@('V02','V05','V08','P05','P06')
  nextAction='After root releases the exclusive local workflow and admits fresh RAM, restart the existing saved-workspace Metro with staging config, add serial-scoped reverse8081, use observed Reload, and verify loaded Hermes/runtime binding. Wait for confirmed permanent IAM rollout before native sign-in.'
  preservation=[ordered]@{ hostServiceLaunches=0; buildOrInstall=0; passwordSubmissions=0; authProviderRetries=0; sourceEdits=0; ledgerEdits=0; localFixtureWrites=0; externalMessages=0; chromeUsed=$false; keyguardBypassed=$false; nativeAcceptanceAwarded=$false }
}
$receipt | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $out "$prefix.actual.json") -Encoding UTF8
Write-Output ([ordered]@{ schema=$receipt.schema; capturedAt=$receipt.capturedAt; acceptanceFamilyAwarded=$receipt.acceptanceFamilyAwarded } | ConvertTo-Json -Compress)
Write-Output (Hash-File (Join-Path $out "$prefix.actual.json"))
Write-Output ($bindings | ForEach-Object { "$($_.relative) exact=$($_.exactBytesMatch) exists=$($_.savedWorkspaceExists)" })
