param([switch]$EntryOnly)
# Root-only actual PTY parent; the optional browser sidecar stays disabled.
$ErrorActionPreference='Stop'
$taskRepo='E:/vw/veyviz-mobile-app-v2'
$taskReady='artifacts/workflow-recovery-20261001/execution/permissions/P02-native-launch-ready05-20261006.json'
$taskReadySHA='fdcf5a5b44ddcdb091f56f9a0b266025a765df5b9d5eebe4dcfa2d28a97d4382'
$taskParent='artifacts/workflow-recovery-20261001/execution/permissions/P02-native-private-launch04-20261006.cjs'
$taskPrefix='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/permissions/P02-native-05-main'
Set-Location -LiteralPath $taskRepo
if($EntryOnly){& node --max-old-space-size=128 $taskParent --freeze $taskReady --freeze-sha $taskReadySHA --prefix $taskPrefix --entry-only}
else{
 $env:ROOT_P02_EXCLUSIVE_LEASE='ready'
 $env:W06_RUNTIME_GATE='ready'
 $env:P02_NATIVE_EXECUTE='approved'
 & node --max-old-space-size=128 $taskParent --freeze $taskReady --freeze-sha $taskReadySHA --prefix $taskPrefix --execute
}
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
