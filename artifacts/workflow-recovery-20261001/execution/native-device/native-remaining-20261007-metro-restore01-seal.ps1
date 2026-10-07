$ErrorActionPreference='Stop'
$prefix='native-remaining-20261007-metro-restore01'
$out=Join-Path $PSScriptRoot "$prefix.actual.json"
if(Test-Path -LiteralPath $out){ throw 'native_runtime_receipt_already_sealed' }
$launch=Get-Content (Join-Path $PSScriptRoot "$prefix.launch.json") -Raw | ConvertFrom-Json
$binding=Get-Content 'C:/secure/native-remaining-20261007-metro-restore01-cold-binding.private.json' -Raw | ConvertFrom-Json
$keyboard=Get-Content (Join-Path $PSScriptRoot "$prefix-keyboard.redacted.json") -Raw | ConvertFrom-Json
$final=Get-Content (Join-Path $PSScriptRoot "$prefix-final.redacted.json") -Raw | ConvertFrom-Json
if(!$binding.hermes -or !$binding.registry -or !$binding.dev -or $binding.publicOrigins.Count -ne 1 -or $binding.publicOrigins[0] -ne 'https://staging.veyviz.com'){ throw 'actual_native_runtime_binding_failed' }
if($binding.workspaceBindings.Count -ne 7 -or @($binding.workspaceBindings|Where-Object{!$_.exactBytesMatch -or !$_.loadedSourceReferencesFile}).Count){ throw 'actual_native_source_binding_failed' }
$bundle=@($binding.modules|Where-Object{$_.nativeLoginRoute})
if($bundle.Count -ne 1){ throw 'one_loaded_native_auth_bundle_required' }
$field=@($keyboard.controls|Where-Object{$_.class -eq 'android.widget.EditText' -and $_.description -eq 'Email or username'})
$button=@($keyboard.controls|Where-Object{$_.class -eq 'android.widget.Button' -and $_.description -eq 'Continue'})
if($field.Count -ne 1 -or $field[0].focused -ne 'true' -or $button.Count -ne 1 -or $button[0].enabled -ne 'false'){ throw 'actual_empty_field_focus_or_disabled_action_failed' }
if($final.nativeNodes -lt 1){ throw 'final_native_screen_missing' }
$nativePid=(& rtk proxy adb -s RZ8RB02EZ6B shell pidof ai.veyviz.mobile.v1)-join ''
if(!$nativePid){ throw 'final_native_process_missing' }
$status=Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8081/status -TimeoutSec 8
$statusText=if($status.Content -is [byte[]]){[Text.Encoding]::UTF8.GetString($status.Content)}else{[string]$status.Content}
if($status.StatusCode -ne 200 -or $statusText -ne 'packager-status:running'){throw 'final_metro_status_failed'}
$owned=Get-Content 'C:/secure/native-remaining-20261007-metro-restore01-processes.private.json' -Raw | ConvertFrom-Json
$result=[ordered]@{
 schema='native.remaining.actual-metro-preauth.v1'; capturedAt=[DateTime]::UtcNow.ToString('o'); acceptanceFamilyAwarded=$false
 target=[ordered]@{device='RZ8RB02EZ6B'; model='SM-E225F'; android='13'; package='ai.veyviz.mobile.v1'; nativePid=$nativePid; activity='.MainActivity'; role='pre-authentication'; installedBinaryQualification='Installed debug0.1.0/versionCode1 metadata from readiness01; no current binary rebuild or current APK/source equivalence claim.'}
 metro=[ordered]@{sessionId=47120; launchReceipt="$prefix.launch.json"; wrapperPid=$launch.wrapperPid; initialFreeMemoryMiB=$launch.freeMemoryMiB; minimumFreeMemoryMiB=1800; status=$statusText; privateLog=$launch.privateLog; actualTransformWorkerCount=@($owned|Where-Object{$_.commandClass -eq 'Metro transform worker'}).Count; boundedObservedLowFreeMemoryMiB=1894; currentFreeMemoryMiB=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024); bundleCompletion='Android Bundled 45465ms apps/mobile/index.js (1562 modules)'; bundleCompletionChunk='fdbb88'; workerCapChanged=$false; serverLaunches=1; qualification='1894MiB is a sampled low, not a continuous minimum. RAM recovered and first bundle completed without restart. All Metro process identities remain privately retained.'}
 actualRecovery=[ordered]@{preLaunchNativeFocus='Google Docs foreground; Veyviz existing activity brought front with one HOT amstart'; nativeDevMenuKeyCode=82; observedReloadTaps=1; reloadReceipt="$prefix-reload.actual.json"; originalActivityProcessExited=$true; originalProcessExitCause='Not established; no runtime success inferred from its inspector connection.'; coldStartChunk='d4aa63'; coldStartStatus='ok'; coldStartLaunchState='COLD'; coldStartTotalTimeMs=1528; coldStartWaitTimeMs=1540; noColdStopNeededBecauseProcessAbsent=$true}
 actualLoadedRuntime=[ordered]@{target=$binding.target; hermes=$binding.hermes; dev=$binding.dev; moduleRegistry=$binding.registry; publicOrigins=$binding.publicOrigins; loadedJavaScriptSourceSha256=$bundle[0].sha256; nativeLoginRoutePresent=$bundle[0].nativeLoginRoute; loadedScriptCount=$binding.loadedScriptCount; selectedBindings=$binding.workspaceBindings; qualification='Fingerprint is actual Hermes Debugger.getScriptSource UTF8 text, not APK/network-compressed/bytecode bytes. Seven selected source files match the saved workspace and appear in the actual loaded bundle.'}
 preAuthObserved=[ordered]@{screen='Account discovery'; labels=@('Welcome back','Email or username','Continue'); emailFieldPlaceholder='you@company.com'; accountOrCredentialsEntered=$false; fieldFocused=$true; continueEnabled=$false; nativeInputMethodShownBeforeBack=$true; nativeInputViewShownBeforeBack=$true; inputMethodChunk='f4aa43'; backKeyEvents=1; inputMethodShownAfterBack=$false; inputViewShownAfterBack=$true; finalReadbackChunk='a10208'; qualification='Android reports mInputShown=false after Back while mIsInputViewShown remains true. No complete keyboard-hide or screen-reader announcement claim.'; screenReaderSpeechProven=$false; hierarchyArtifacts=@("$prefix-cold-entry.redacted.json","$prefix-keyboard.redacted.json","$prefix-final.redacted.json")}
 privateEvidence=@('C:/secure/native-remaining-20261007-metro-restore01.log','C:/secure/native-remaining-20261007-metro-restore01-binding.private.json','C:/secure/native-remaining-20261007-metro-restore01-cold-binding.private.json','C:/secure/native-remaining-20261007-metro-restore01-processes.private.json')
 remaining='Permanent IAM confirmed rollout before genuine native sign-in; V02/V05/V08/nativeP05/P06 full sequences remain open. No protected playback/session refresh/revocation/rotation/background/slow-network/accessibility acceptance.'
 preservation=[ordered]@{nativePasswordSubmissions=0; discoverySubmissions=0; credentialValuesRead=0; textEntryEvents=0; externalMessages=0; sourceEdits=0; ledgerEdits=0; databaseOrFixtureWrites=0; chromeLaunched=$false; indexToolCalls=0; heavyLocalOwnerStarted=$false}
 nextAction='Keep this owned Metro session/device ready; ROOT must coordinate before another exclusive local owner. Follow up after confirmed IAM rollout for genuine native sign-in.'
}
$result|ConvertTo-Json -Depth 10|Set-Content -LiteralPath $out -Encoding UTF8
$sha=[Security.Cryptography.SHA256]::Create(); $stream=[IO.File]::OpenRead($out)
try{$hash=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$sha.Dispose()}
Write-Output ([ordered]@{nativeRuntimeReady=$true; nativePid=$nativePid; loadedSourceSha256=$bundle[0].sha256; selectedSourceBindings=7; fieldFocusProven=$true; credentialOrAuthSubmissions=0; acceptanceFamilyAwarded=$false; receiptSha256=$hash}|ConvertTo-Json -Compress)
