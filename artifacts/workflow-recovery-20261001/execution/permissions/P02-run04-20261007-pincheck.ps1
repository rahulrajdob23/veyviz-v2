param([Parameter(Mandatory=$true)][string]$Ready,[Parameter(Mandatory=$true)][string]$ReadySHA256)
$ErrorActionPreference='Stop'
$taskMonitor=Join-Path $PSScriptRoot 'P02-audit-v2-20261007-run02-monitor.ps1'
$taskTokens=$null;$taskErrors=$null;$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskMonitor,[ref]$taskTokens,[ref]$taskErrors)
if($taskErrors.Count){throw 'actual_successor_monitor_parser_error'}
foreach($taskName in @('Get-W06SHA','Resolve-W06PinPath')){
 $taskFunction=@($taskAst.FindAll({param($taskNode)$taskNode -is [Management.Automation.Language.FunctionDefinitionAst] -and $taskNode.Name -eq $taskName},$true))
 if($taskFunction.Count -ne 1){throw 'exact_actual_monitor_function_required'}
 . ([scriptblock]::Create($taskFunction[0].Extent.Text))
}
if((Get-W06SHA $Ready) -cne $ReadySHA256){throw 'exact_freeze_required'}
$taskFreeze=Get-Content -LiteralPath $Ready -Raw | ConvertFrom-Json
$taskLoops=@($taskAst.FindAll({param($taskNode)$taskNode -is [Management.Automation.Language.ForEachStatementAst] -and $taskNode.Extent.Text.Contains('$taskFreeze.sourcePins.PSObject.Properties')},$true))
if($taskLoops.Count -ne 1){throw 'exact_actual_monitor_pin_loop_required'}
$taskActualLoop=[scriptblock]::Create($taskLoops[0].Extent.Text)
& $taskActualLoop
$taskAbsolute=@($taskFreeze.sourcePins.PSObject.Properties | Where-Object {[IO.Path]::IsPathRooted($_.Name)})
$taskRelative=@($taskFreeze.sourcePins.PSObject.Properties | Where-Object {![IO.Path]::IsPathRooted($_.Name)})
if($taskAbsolute.Count -ne 193 -or $taskRelative.Count -lt 398){throw 'expected_candidate_absolute_and_historical_relative_pins_required'}
foreach($taskPin in $taskAbsolute){if((Resolve-W06PinPath $taskPin.Name) -cne [IO.Path]::GetFullPath($taskPin.Name)){throw 'absolute_native_bytes_path_changed'}}
$taskHeld=$taskAbsolute[0].Value;$taskAbsolute[0].Value=('0'*64);$taskRejected=$false
try{& $taskActualLoop}catch{if($_.Exception.Message.StartsWith('current_pin_mismatch:')){$taskRejected=$true}else{throw}}finally{$taskAbsolute[0].Value=$taskHeld}
if(!$taskRejected){throw 'changed_native_hash_not_rejected'}
$taskRejected=$false;try{Get-W06SHA (Resolve-W06PinPath 'C:/secure/P02-audit-v2-nonexistent-native.js')|Out-Null}catch{$taskRejected=$true}
if(!$taskRejected){throw 'missing_native_bytes_not_rejected'}
foreach($taskInvalid in @('../outside-repo.js','C:secure/drive-relative.js')){$taskRejected=$false;try{Resolve-W06PinPath $taskInvalid|Out-Null}catch{$taskRejected=$true};if(!$taskRejected){throw 'invalid_pin_scope_not_rejected'}}
$taskJoined=Join-Path 'E:/vw/veyviz-mobile-app-v2' $taskAbsolute[0].Name;$taskRejected=$false;try{Get-W06SHA $taskJoined|Out-Null}catch{$taskRejected=$true}
if(!$taskRejected){throw 'old_joined_absolute_defect_not_reproduced'}
@{kind='P02-actual-PowerShell-monitor-all-pin-resolver-regression';completed=$true;sourceOnly=$true;readySHA256=$ReadySHA256;monitorSHA256=(Get-W06SHA $taskMonitor);actualPinLoopExecuted=$true;allPinsReadAndSHAExact=($taskAbsolute.Count+$taskRelative.Count);absoluteNativePins=$taskAbsolute.Count;relativePins=$taskRelative.Count;changedNativeHashRejected=$true;missingNativeBytesRejected=$true;relativeEscapeRejected=$true;driveRelativeRejected=$true;oldJoinedAbsoluteDefectReproduced=$true;runtimeLaunched=$false;PGConnections=0;authFlows=0;dataWrites=0} | ConvertTo-Json -Depth 5 -Compress
