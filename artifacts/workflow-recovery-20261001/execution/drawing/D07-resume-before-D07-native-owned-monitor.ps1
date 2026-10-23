param([ValidateSet('main','cold')][string]$Phase='main',[string]$MainReceipt)
# Same owned-tree controls as D07-isolated-focused-monitor.ps1; new native adapter only.
$ErrorActionPreference='Stop'
function Get-D07SHA([string]$Path){$taskStream=[IO.File]::OpenRead($Path);$taskSHA=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($taskSHA.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}finally{$taskStream.Dispose();$taskSHA.Dispose()}}
$taskRoot='E:/vw/veyviz-mobile-app-v2'
$taskId='D07-native-monitor-'+$Phase+'-'+[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfff')
$taskPrefix=Join-Path $PSScriptRoot $taskId
$taskLease=$taskPrefix+'-lease.json'
$taskContext='desktop-linux'
$taskContainer='workflow-forensics-pg-20261002'
$taskMem=@(& docker --context $taskContext exec $taskContainer cat /proc/meminfo)
$taskDockerExit=$LASTEXITCODE
$taskAvailable=[regex]::Match(($taskMem -join "`n"),'(?m)^MemAvailable:\s+(\d+)\s+kB')
$taskHost=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
$taskVM=if($taskDockerExit -eq 0 -and $taskAvailable.Success){[math]::Floor([double]$taskAvailable.Groups[1].Value/1024)}else{$null}
$taskAdmitted=$taskDockerExit -eq 0 -and $null -ne $taskVM -and $taskHost -ge 512 -and $taskVM -ge 1536
[ordered]@{workflow='D07';authorized=$taskAdmitted;hostFreeMiB=$taskHost;vmFreeMiB=$taskVM;capturedAt=[DateTime]::UtcNow.ToString('o');phase=$Phase;dockerContext=$taskContext;existingContainer=$taskContainer;dockerNativeExit=$taskDockerExit;heapMiB=192;authority='root/Astra serialized D07 native resource grant'} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $taskLease -Encoding ASCII
if(!$taskAdmitted){[ordered]@{status='resource_refusal';phase=$Phase;hostFreeMiB=$taskHost;vmFreeMiB=$taskVM;dockerNativeExit=$taskDockerExit;lease=$taskLease;runtimeLaunched=$false} | ConvertTo-Json -Compress;exit 2}
$taskHelper=Join-Path $PSScriptRoot 'D07-run-native.ps1'
$taskInput=if($Phase -eq 'main'){$taskLease}else{if(!$MainReceipt){throw 'exact successful D07 main receipt required'};(Resolve-Path -LiteralPath $MainReceipt).Path}
$taskStdout=$taskPrefix+'.runner.stdout.log'
$taskStderr=$taskPrefix+'.runner.stderr.log'
$taskRaw=$taskPrefix+'.json'
$taskOwned=@{};$taskSamples=[Collections.Generic.List[object]]::new();$taskKilled=[Collections.Generic.List[object]]::new();$taskLow=0;$taskAbort=$null;$taskPeak=0;$taskStart=Get-Date
$taskProcess=Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"'+$taskHelper+'"'),'-Phase',$Phase,'-InputReceipt',('"'+$taskInput+'"')) -WindowStyle Hidden -WorkingDirectory $taskRoot -RedirectStandardOutput $taskStdout -RedirectStandardError $taskStderr -PassThru
$taskRootInfo=Get-CimInstance Win32_Process -Filter ('ProcessId='+$taskProcess.Id)
if(!$taskRootInfo -or !$taskRootInfo.CommandLine.Contains($taskHelper)){throw 'Owned native root identity unavailable'}
$taskOwned[[string]$taskProcess.Id]=$taskRootInfo
while($true){
 $taskAll=@(Get-CimInstance Win32_Process);$taskByPid=@{};foreach($taskItem in $taskAll){$taskByPid[[string]$taskItem.ProcessId]=$taskItem}
 do{$taskAdded=$false;foreach($taskItem in $taskAll){$taskParent=$taskOwned[[string]$taskItem.ParentProcessId];if(!$taskOwned.ContainsKey([string]$taskItem.ProcessId) -and $taskParent -and $taskByPid[[string]$taskItem.ParentProcessId] -and $taskByPid[[string]$taskItem.ParentProcessId].CreationDate -eq $taskParent.CreationDate -and $taskItem.CreationDate -ge $taskParent.CreationDate){$taskOwned[[string]$taskItem.ProcessId]=$taskItem;$taskAdded=$true}}}while($taskAdded)
 $taskLive=@($taskAll | Where-Object{$taskKnown=$taskOwned[[string]$_.ProcessId];$taskKnown -and $_.CreationDate -eq $taskKnown.CreationDate})
 $taskMetrics=@($taskLive | Where-Object{$_.Name -eq 'node.exe'} | ForEach-Object{$taskStats=Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue;if($taskStats){$taskRSS=[math]::Round($taskStats.WorkingSet64/1MB,2);$taskPeak=[math]::Max($taskPeak,$taskRSS);@{pid=$_.ProcessId;creationDate=$_.CreationDate.ToUniversalTime().ToString('o');workingSetMiB=$taskRSS;privateMiB=[math]::Round($taskStats.PrivateMemorySize64/1MB,2)}}})
 $taskFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024);$taskElapsed=((Get-Date)-$taskStart).TotalSeconds
 $taskSamples.Add(@{at=[DateTime]::UtcNow.ToString('o');elapsedSeconds=[math]::Round($taskElapsed,2);hostFreeMiB=$taskFree;ownedNodes=$taskMetrics;liveOwnedPids=@($taskLive.ProcessId)})
 if($taskFree -lt 400){$taskLow++}else{$taskLow=0};if($taskLow -ge 2){$taskAbort='host_free_below_400_two_samples'};if(@($taskMetrics | Where-Object{$_.workingSetMiB -gt 850}).Count){$taskAbort='owned_node_rss_above_850'};if($taskElapsed -ge 120){$taskAbort='elapsed_120_seconds'}
 [ordered]@{workflow='D07';phase=$Phase;stage='sample_before_summary_cleanup';nativeExit=$null;abortReason=$taskAbort;lease=$taskLease;ownedRootPid=$taskProcess.Id;ownedRootCreationDate=$taskRootInfo.CreationDate.ToUniversalTime().ToString('o');samples=$taskSamples.ToArray();owned=@($taskOwned.Values | ForEach-Object{@{pid=$_.ProcessId;parentPid=$_.ParentProcessId;creationDate=$_.CreationDate.ToUniversalTime().ToString('o');name=$_.Name}});runnerStdout=$taskStdout;runnerStderr=$taskStderr;killedOwned=$taskKilled.ToArray()} | ConvertTo-Json -Depth 9 | Set-Content -LiteralPath $taskRaw -Encoding UTF8
 $taskProcess.Refresh();if($taskProcess.HasExited){break}
 if($taskAbort){foreach($taskItem in ($taskLive | Sort-Object CreationDate -Descending)){$taskVerify=Get-CimInstance Win32_Process -Filter ('ProcessId='+$taskItem.ProcessId);if($taskVerify -and $taskVerify.CreationDate -eq $taskOwned[[string]$taskItem.ProcessId].CreationDate){Stop-Process -Id $taskItem.ProcessId -Force -ErrorAction SilentlyContinue;$taskKilled.Add(@{pid=$taskItem.ProcessId;creationDate=$taskItem.CreationDate.ToUniversalTime().ToString('o')})}};$taskProcess.WaitForExit();break}
 Start-Sleep -Seconds 1
}
$taskProcess.WaitForExit();$taskProcess.Refresh();$taskOuterExit=$taskProcess.ExitCode
$taskSummary=$null;try{$taskSummary=Get-Content -LiteralPath $taskStdout -Tail 1 | ConvertFrom-Json}catch{}
$taskNativeExit=if($taskSummary -and $taskSummary.nativeExit -is [int]){[int]$taskSummary.nativeExit}else{$null}
$taskRemaining=@($taskOwned.Values | ForEach-Object{$taskNow=Get-CimInstance Win32_Process -Filter ('ProcessId='+$_.ProcessId);if($taskNow -and $taskNow.CreationDate -eq $_.CreationDate){$_.ProcessId}})
$taskResult=[ordered]@{workflow='D07';phase=$Phase;stage='native_exit_before_summary';nativeExit=$taskNativeExit;outerExit=$taskOuterExit;abortReason=$taskAbort;lease=$taskLease;ownedRootPid=$taskProcess.Id;ownedRootCreationDate=$taskRootInfo.CreationDate.ToUniversalTime().ToString('o');samples=$taskSamples.ToArray();owned=@($taskOwned.Values | ForEach-Object{@{pid=$_.ProcessId;parentPid=$_.ParentProcessId;creationDate=$_.CreationDate.ToUniversalTime().ToString('o');name=$_.Name}});killedOwned=$taskKilled.ToArray();remainingOwnedPids=$taskRemaining;closed=$taskRemaining.Count -eq 0;peakOwnedNodeRssMiB=$taskPeak;runnerStdout=$taskStdout;runnerStderr=$taskStderr;summary=$taskSummary;monitorSHA=(Get-D07SHA $PSCommandPath);bounds=@{heapMiB=192;workerHeapMiB=128;hostMinimumMiB=512;vmMinimumMiB=1536;hostAbortMiB=400;hostConsecutiveSamples=2;ownedNodeRssMaximumMiB=850;maximumSeconds=120};passed=!$taskAbort -and $null -ne $taskNativeExit -and $taskNativeExit -eq 0 -and $taskSummary.status -eq 'pass' -and $taskSummary.cleanupSuccess -eq $true -and $taskRemaining.Count -eq 0}
$taskResult | ConvertTo-Json -Depth 9 | Set-Content -LiteralPath $taskRaw -Encoding UTF8
[ordered]@{monitor=[IO.Path]::GetFileName($taskRaw);passed=$taskResult.passed;phase=$Phase;nativeExit=$taskNativeExit;abortReason=$taskAbort;closed=$taskResult.closed;peakOwnedNodeRssMiB=$taskPeak;summary=$taskSummary} | ConvertTo-Json -Depth 5 -Compress
if(!$taskResult.passed){exit 1}
