param([Parameter(Mandatory=$true)][string]$ReadySHA256,[switch]$EntryOnly,[switch]$CommandOnly,[switch]$RootAdmissionConfirmed)
$ErrorActionPreference='Stop'
$taskRepo='E:\vw\veyviz-mobile-app-v2'
$taskReady='artifacts/workflow-recovery-20261001/execution/permissions/P02-fresh-admission-20261007-ready.json'
$taskParent='artifacts/workflow-recovery-20261001/execution/permissions/P02-native-private-launch22-20261006.cjs'
$taskPrefix='E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\permissions\P02-native-20-main'
Set-Location -LiteralPath $taskRepo
if(!$EntryOnly -and !$CommandOnly -and !$RootAdmissionConfirmed){throw 'P02_ROOT_admission_after_current_exclusive_lease_cleanup_required'}
if(Get-ChildItem -LiteralPath $PSScriptRoot -Filter 'P02-native-20-main.*'){throw 'P02_fresh_prefix_already_consumed'}
foreach($taskCipher in @('C:/secure/veyviz-P02-native-20-main-graph-inverse-20261006.dpapi','C:/secure/veyviz-P02-native-20-main-human-sessions-graph-inverse-20261006.dpapi')){if(Test-Path -LiteralPath $taskCipher){throw 'P02_fresh_private_custody_already_consumed'}}
& powershell.exe -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'P02-native-windows-prefix19-selfcheck-20261006.ps1') -Ready $taskReady -ReadySHA256 $ReadySHA256
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
if($CommandOnly){exit 0}
if($EntryOnly){& node --max-old-space-size=128 $taskParent --freeze $taskReady --freeze-sha $ReadySHA256 --prefix $taskPrefix --entry-only}
else{
 if((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024 -lt 2300){throw 'P02_ROOT_fresh2300MiB_before_entry_required'}
 $env:ROOT_P02_EXCLUSIVE_LEASE='ready'
 $env:W06_RUNTIME_GATE='ready'
 $env:P02_NATIVE_EXECUTE='approved'
 & node --max-old-space-size=128 $taskParent --freeze $taskReady --freeze-sha $ReadySHA256 --prefix $taskPrefix --execute
}
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
