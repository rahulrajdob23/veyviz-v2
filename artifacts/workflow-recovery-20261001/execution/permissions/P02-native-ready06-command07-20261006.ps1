param([switch]$EntryOnly,[switch]$CommandOnly)
$ErrorActionPreference='Stop'
$taskRepo='E:\vw\veyviz-mobile-app-v2'
$taskReady='artifacts/workflow-recovery-20261001/execution/permissions/P02-native-launch-ready06-20261006.json'
$taskReadySHA='fdd417995db5bd20d633596094839ec25870913809965612e4b25d08cc574170'
$taskParent='artifacts/workflow-recovery-20261001/execution/permissions/P02-native-private-launch04-20261006.cjs'
# Actual child argv must contain the same canonical backslash prefix as the strict unchanged monitor.
$taskPrefix='E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\permissions\P02-native-06-main'
Set-Location -LiteralPath $taskRepo
& powershell.exe -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'P02-native-windows-prefix07-selfcheck-20261006.ps1') -Ready $taskReady -ReadySHA256 $taskReadySHA
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
if($CommandOnly){exit 0}
if($EntryOnly){& node --max-old-space-size=128 $taskParent --freeze $taskReady --freeze-sha $taskReadySHA --prefix $taskPrefix --entry-only}
else{
 $env:ROOT_P02_EXCLUSIVE_LEASE='ready'
 $env:W06_RUNTIME_GATE='ready'
 $env:P02_NATIVE_EXECUTE='approved'
 & node --max-old-space-size=128 $taskParent --freeze $taskReady --freeze-sha $taskReadySHA --prefix $taskPrefix --execute
}
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
