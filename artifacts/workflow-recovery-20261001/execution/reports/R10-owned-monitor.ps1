param([ValidateSet('main','cold')][string]$Mode='main')
$ErrorActionPreference='Stop'
$taskDir=$PSScriptRoot
$taskRoot='E:/vw/veyviz-mobile-app-v2'
$taskGuardSource=$taskRoot+'/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/C04-owned-monitor.ps1'
# Reuse the reviewed identity, pressure and exact-owned cleanup functions, without launching C04.
$taskParserErrors=$null
$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskGuardSource,[ref]$null,[ref]$taskParserErrors)
if($taskParserErrors.Count){throw 'existing_guard_parse_error'}
foreach($taskName in @('Get-W06SHA','Test-W06Identity','Get-W06Compact','Get-W06Pressure','Stop-W06Exact')){
  $taskFunction=$taskAst.FindAll({param($taskNode)$taskNode -is [Management.Automation.Language.FunctionDefinitionAst]},$true) | Where-Object {$_.Name -ceq $taskName} | Select-Object -First 1
  if(!$taskFunction){throw 'existing_guard_function_missing'}
  Invoke-Expression $taskFunction.Extent.Text
}
if((Get-W06Pressure 511 @() 1 0).reason -ne 'host_below512_twice' -or (Get-W06Pressure 3000 @(@{workingSetMiB=851}) 0 0).reason -ne 'each_node_rss_above850'){throw 'guard_negative_control_failed'}
$taskCandidate=Get-Content -LiteralPath ($taskDir+'/R10-primary-ready-candidate-20261005.json') -Raw|ConvertFrom-Json
if($taskCandidate.sourceRoot -cne $taskRoot){throw 'primary_candidate_required'}
$taskFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
if($taskFree -lt 2500){Write-Output ('R10 admission waits: '+$taskFree+'MiB, requires2500');exit 75}
$taskLogPrefix=$taskDir+'/R10-native-missing-tail-'+$Mode+'-20261005-01'
$taskReceipt=$taskLogPrefix+'.monitor.json'
if(Test-Path -LiteralPath $taskReceipt){throw 'monitor_attempt_exists_no_replay'}
$taskMaximum=$(if($Mode -eq 'main'){180}else{90})
$taskOwned=@{};$taskSamples=[Collections.Generic.List[object]]::new();$taskKilled=[Collections.Generic.List[object]]::new();$taskAbort=$null;$taskProcess=$null;$taskNativeExit=$null
$taskStarted=Get-Date;$taskLow=0;$taskPeak=0;$taskAggregatePeak=0
try{
  $taskPrep=Get-Content -LiteralPath ($taskDir+'/R10-native-missing-tail-preparation-20261005.json') -Raw|ConvertFrom-Json
  foreach($taskPin in $taskPrep.helperPins.PSObject.Properties){if((Get-W06SHA ($taskDir+'/'+$taskPin.Name)) -cne $taskPin.Value){throw 'helper_pin_mismatch'}}
  foreach($taskPin in $taskPrep.sourcePins.PSObject.Properties){if((Get-W06SHA ($taskRoot+'/'+$taskPin.Name)) -cne $taskPin.Value){throw 'primary_source_pin_mismatch'}}
  $taskInfo=[Diagnostics.ProcessStartInfo]::new();$taskInfo.FileName=(Get-Command node).Source
  $taskInfo.UseShellExecute=$false;$taskInfo.CreateNoWindow=$true;$taskInfo.RedirectStandardOutput=$true;$taskInfo.RedirectStandardError=$true;$taskInfo.WorkingDirectory=$taskRoot
  $taskHelper=$taskDir+'/R10-native-missing-tail'+$(if($Mode -eq 'cold'){'-cold'}else{''})+'.cjs'
  $taskInfo.ArgumentList.Add('--max-old-space-size=768');$taskInfo.ArgumentList.Add($taskHelper)
  if($Mode -eq 'cold'){$taskInfo.ArgumentList.Add($taskDir+'/R10-native-missing-tail-main-20261005-01.json')}
  # The existing operator-private loader contributes one existing service token to the child only.
  $taskPrivateLines=[IO.File]::ReadAllLines('E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/.env.local.vm')
  $taskTokenLine=$taskPrivateLines|Where-Object {$_ -match '^INTERNAL_SERVICE_TOKEN='}|Select-Object -First 1
  if(!$taskTokenLine){throw 'existing_private_service_token_unavailable'}
  $taskInfo.Environment['INTERNAL_SERVICE_TOKEN']=$taskTokenLine.Substring($taskTokenLine.IndexOf('=')+1).Trim().Trim('"').Trim("'")
  $taskInfo.Environment['NODE_OPTIONS']='--max-old-space-size=768'
  $taskInfo.Environment['R10_NATIVE_ADMISSION']='granted';$taskInfo.Environment['R10_SOURCE_ROOT']=$taskRoot
  $taskInfo.Environment['R10_BUILD_RECEIPT']=$taskDir+'/R10-canonical-build-20261005.json'
  $taskPrivateLines=$null;$taskTokenLine=$null
  $taskProcess=[Diagnostics.Process]::Start($taskInfo);$taskOut=$taskProcess.StandardOutput.ReadToEndAsync();$taskErr=$taskProcess.StandardError.ReadToEndAsync()
  $taskKnown=Get-CimInstance Win32_Process -Filter ('ProcessId='+$taskProcess.Id)
  if(!$taskKnown){throw 'owned_node_identity_unavailable'}
  $taskOwned[[string]$taskKnown.ProcessId]=$taskKnown
  while($true){
    $taskAll=@(Get-CimInstance Win32_Process);$taskByPid=@{};foreach($taskItem in $taskAll){$taskByPid[[string]$taskItem.ProcessId]=$taskItem}
    do{$taskAdded=$false;foreach($taskItem in $taskAll){$taskParent=$taskOwned[[string]$taskItem.ParentProcessId];if(!$taskOwned.ContainsKey([string]$taskItem.ProcessId) -and $taskParent -and (Test-W06Identity $taskParent $taskByPid[[string]$taskItem.ParentProcessId]) -and $taskItem.CreationDate -ge $taskParent.CreationDate){$taskOwned[[string]$taskItem.ProcessId]=$taskItem;$taskAdded=$true}}}while($taskAdded)
    $taskLive=@($taskAll|Where-Object {Test-W06Identity $taskOwned[[string]$_.ProcessId] $_})
    $taskNodes=@($taskLive|Where-Object {$_.Name -eq 'node.exe'}|ForEach-Object {$taskStats=Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue;if($taskStats){@{pid=$_.ProcessId;workingSetMiB=[math]::Round($taskStats.WorkingSet64/1MB,2)}}})
    $taskFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024);$taskElapsed=((Get-Date)-$taskStarted).TotalSeconds
    $taskPressure=Get-W06Pressure $taskFree $taskNodes $taskLow $taskElapsed;$taskLow=$taskPressure.low
    if($taskPressure.reason){$taskAbort=$taskPressure.reason};if($taskElapsed -ge $taskMaximum){$taskAbort='R10_elapsed_bound'}
    foreach($taskNode in $taskNodes){$taskPeak=[math]::Max($taskPeak,$taskNode.workingSetMiB)};$taskAggregatePeak=[math]::Max($taskAggregatePeak,$taskPressure.aggregate)
    $taskSamples.Add(@{at=[DateTime]::UtcNow.ToString('o');elapsedSeconds=[math]::Round($taskElapsed,2);hostFreeMiB=$taskFree;nodes=$taskNodes;aggregateNodeMiB=$taskPressure.aggregate})
    $taskProcess.Refresh();if($taskProcess.HasExited -or $taskAbort){break};Start-Sleep -Seconds 2
  }
}catch{$taskAbort='monitor_error';$taskError=$_.Exception.Message}
finally{
  if($taskAbort){foreach($taskKnown in @($taskOwned.Values|Sort-Object CreationDate -Descending)){$taskStopped=Stop-W06Exact $taskKnown;if($taskStopped){$taskKilled.Add($taskStopped)}}}
  if($taskProcess){if($taskProcess.WaitForExit(10000)){$taskProcess.Refresh();$taskNativeExit=$taskProcess.ExitCode;[IO.File]::WriteAllText($taskLogPrefix+'.stdout.log',$taskOut.GetAwaiter().GetResult());[IO.File]::WriteAllText($taskLogPrefix+'.stderr.log',$taskErr.GetAwaiter().GetResult())}else{$taskAbort='owned_node_not_closed'}}
  $taskRemaining=@($taskOwned.Values|ForEach-Object {$taskCurrent=Get-CimInstance Win32_Process -Filter ('ProcessId='+$_.ProcessId);if(Test-W06Identity $_ $taskCurrent){$_.ProcessId}})
  $taskClosed=(!$taskProcess -or $taskProcess.HasExited) -and $taskRemaining.Count -eq 0
  $taskResult=[ordered]@{mode=$Mode;nativeExit=$taskNativeExit;closed=$taskClosed;abortReason=$taskAbort;error=$taskError;owned=@($taskOwned.Values|ForEach-Object {Get-W06Compact $_});samples=$taskSamples.ToArray();killedOwned=$taskKilled.ToArray();remainingOwnedPids=$taskRemaining;peakNodeRssMiB=$taskPeak;peakAggregateNodeRssMiB=$taskAggregatePeak;guardSource=$taskGuardSource;guardSourceSha=(Get-W06SHA $taskGuardSource);monitorSha=(Get-W06SHA $PSCommandPath);freshRequiredMiB=2500;heapMiB=768;maximumSeconds=$taskMaximum;passed=(!$taskAbort -and $taskClosed -and $taskNativeExit -eq 0)}
  $taskResult|ConvertTo-Json -Depth 8|Set-Content -LiteralPath $taskReceipt -Encoding utf8
  [Console]::WriteLine(([pscustomobject]$taskResult|Select-Object mode,nativeExit,closed,abortReason,peakNodeRssMiB,passed|ConvertTo-Json -Compress))
}
if(!$taskResult.passed){exit 1}
