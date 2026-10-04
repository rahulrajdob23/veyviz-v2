param([Parameter(Mandatory=$true)][ValidateSet('contracts','topology','api-gateway','iam','legal','recordings','watchlist','reports')][string]$Service,[switch]$FocusedTest)
$ErrorActionPreference='Stop'
$taskRoot='E:/vw/veyviz-mobile-app-v2'
$taskPrefix=Join-Path $PSScriptRoot ('W06-current-build-monitor-'+$Service+'-'+[DateTime]::UtcNow.ToString('yyyy-MM-ddTHH-mm-ss.fffZ'))
$taskHelper=Join-Path $PSScriptRoot 'W06-canonical-build-custody.cjs'
$taskOwned=@{}; $taskSamples=[Collections.Generic.List[object]]::new(); $taskLow=0; $taskAbort=$null; $taskStarted=Get-Date
$taskArguments=@('--max-old-space-size=1024',$taskHelper,$Service);if($FocusedTest){$taskArguments+='test'}
$taskProcess=Start-Process -FilePath 'node.exe' -ArgumentList $taskArguments -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput ($taskPrefix+'.stdout.log') -RedirectStandardError ($taskPrefix+'.stderr.log')
$null=$taskProcess.Handle
$taskRootInfo=Get-CimInstance Win32_Process -Filter ('ProcessId='+$taskProcess.Id)
if(!$taskRootInfo -or !$taskRootInfo.CommandLine.Contains($taskHelper)){throw 'Owned helper identity unavailable'}
$taskOwned[[string]$taskProcess.Id]=$taskRootInfo
while($true){
 $taskAll=@(Get-CimInstance Win32_Process); $taskByPid=@{}; foreach($taskItem in $taskAll){$taskByPid[[string]$taskItem.ProcessId]=$taskItem}
 do {$taskAdded=$false; foreach($taskItem in $taskAll){$taskParent=$taskOwned[[string]$taskItem.ParentProcessId]; if(!$taskOwned.ContainsKey([string]$taskItem.ProcessId) -and $taskParent -and $taskByPid[[string]$taskItem.ParentProcessId] -and $taskByPid[[string]$taskItem.ParentProcessId].CreationDate -eq $taskParent.CreationDate -and $taskItem.CreationDate -ge $taskParent.CreationDate){$taskOwned[[string]$taskItem.ProcessId]=$taskItem;$taskAdded=$true}}} while($taskAdded)
 $taskLive=@($taskAll | Where-Object {$taskKnown=$taskOwned[[string]$_.ProcessId];$taskKnown -and $_.CreationDate -eq $taskKnown.CreationDate})
 $taskFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024);$taskElapsed=((Get-Date)-$taskStarted).TotalSeconds
 $taskSamples.Add(@{at=[DateTime]::UtcNow.ToString('o');elapsedSeconds=[math]::Round($taskElapsed,2);hostFreeMiB=$taskFree;liveOwnedPids=@($taskLive.ProcessId)})
 if($taskFree -lt 400){$taskLow++}else{$taskLow=0};if($taskLow -ge 2){$taskAbort='host_free_below_400_two_samples'};if($taskElapsed -ge 120){$taskAbort='elapsed_120_seconds'}
 $taskProcess.Refresh();if($taskProcess.HasExited){break}
 if($taskAbort){
  @{service=$Service;phase='guard_abort_before_cleanup';abortReason=$taskAbort;ownedRootPid=$taskProcess.Id;samples=$taskSamples.ToArray()} | ConvertTo-Json -Depth 6 | Set-Content ($taskPrefix+'.json')
  foreach($taskItem in ($taskLive | Sort-Object CreationDate -Descending)){$taskVerify=Get-CimInstance Win32_Process -Filter ('ProcessId='+$taskItem.ProcessId);if($taskVerify -and $taskVerify.CreationDate -eq $taskOwned[[string]$taskItem.ProcessId].CreationDate){Stop-Process -Id $taskItem.ProcessId -Force -ErrorAction SilentlyContinue}}
  break
 }
 Start-Sleep -Seconds 1
}
$taskProcess.WaitForExit();$taskNativeExit=$taskProcess.ExitCode
$taskResult=@{service=$Service;phase='owned_helper_exited';ownedHelperExit=$taskNativeExit;abortReason=$taskAbort;ownedRootPid=$taskProcess.Id;ownedRootCreationDate=$taskRootInfo.CreationDate.ToUniversalTime().ToString('o');samples=$taskSamples.ToArray();owned=@($taskOwned.Values | ForEach-Object {@{pid=$_.ProcessId;parentPid=$_.ParentProcessId;creationDate=$_.CreationDate.ToUniversalTime().ToString('o');name=$_.Name}})}
$taskResult | ConvertTo-Json -Depth 6 | Set-Content ($taskPrefix+'.json')
$taskAllAfter=@(Get-CimInstance Win32_Process);$taskLiveAfter=@($taskAllAfter | Where-Object {$taskKnown=$taskOwned[[string]$_.ProcessId];$taskKnown -and $_.CreationDate -eq $taskKnown.CreationDate})
$taskResult.liveOwnedAfter=@($taskLiveAfter.ProcessId);$taskResult.closed=$taskLiveAfter.Count -eq 0;$taskResult | ConvertTo-Json -Depth 6 | Set-Content ($taskPrefix+'.json')
Get-Content ($taskPrefix+'.stdout.log')
@{service=$Service;ownedHelperExit=$taskNativeExit;abortReason=$taskAbort;closed=$taskResult.closed;samples=$taskSamples.Count;monitorReceipt=[IO.Path]::GetFileName($taskPrefix+'.json')} | ConvertTo-Json -Compress
if($null -eq $taskNativeExit -or $taskNativeExit -ne 0 -or $taskAbort -or !$taskResult.closed){exit 1}
