param([Parameter(Mandatory=$true)][string]$ReadySHA256,[switch]$EntryOnly,[switch]$CommandOnly)
$ErrorActionPreference='Stop'
$taskRepo='E:\vw\veyviz-mobile-app-v2'
$taskReady='artifacts/workflow-recovery-20261001/execution/permissions/P02-native-launch-ready15-20261006.json'
$taskParent='artifacts/workflow-recovery-20261001/execution/permissions/P02-native-private-launch22-20261006.cjs'
$taskPrefix='E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\permissions\P02-native-15-main'
Set-Location -LiteralPath $taskRepo
& powershell.exe -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'P02-native-windows-prefix19-selfcheck-20261006.ps1') -Ready $taskReady -ReadySHA256 $ReadySHA256
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
if($CommandOnly){exit 0}
if($EntryOnly){& node --max-old-space-size=128 $taskParent --freeze $taskReady --freeze-sha $ReadySHA256 --prefix $taskPrefix --entry-only}
else{
 $env:ROOT_P02_EXCLUSIVE_LEASE='ready'
 $env:W06_RUNTIME_GATE='ready'
 $env:P02_NATIVE_EXECUTE='approved'
 & node --max-old-space-size=128 $taskParent --freeze $taskReady --freeze-sha $ReadySHA256 --prefix $taskPrefix --execute
}
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
