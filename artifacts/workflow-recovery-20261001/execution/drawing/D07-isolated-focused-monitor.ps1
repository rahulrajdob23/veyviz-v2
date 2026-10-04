param([ValidateSet("camera","utils","domain")][string]$Suite="camera")
$ErrorActionPreference = 'Stop'
$taskRoot = 'E:/vw/veyviz-mobile-app-v2'
$taskHelper = Join-Path $PSScriptRoot 'D07-isolated-focused-runner.ps1'
$taskSuites = @{ camera = 'src/services/camera-calibrations.service.spec.ts'; utils = 'src/services/topology-sync.utils.spec.ts'; domain = 'src/domains/topology/topology.service.spec.ts' }
$taskSuitePath = $taskSuites[$Suite]
$taskLog = Join-Path $PSScriptRoot ('D07-isolated-' + $Suite + '.log')
$taskReceipt = Join-Path $PSScriptRoot ('D07-isolated-' + $Suite + '-result.json')
$taskRawReceipt = Join-Path $PSScriptRoot ('D07-isolated-' + $Suite + '-raw-monitor.json')
$taskRunnerStdout = Join-Path $PSScriptRoot ('D07-isolated-' + $Suite + '-runner.stdout.log')
$taskRunnerStderr = Join-Path $PSScriptRoot ('D07-isolated-' + $Suite + '-runner.stderr.log')
$taskRunnerResultPath = Join-Path $PSScriptRoot ('D07-isolated-' + $Suite + '-runner-result.json')
$taskSource = Get-Content (Join-Path $PSScriptRoot 'D07-source-prepared-custody.json') -Raw | ConvertFrom-Json
foreach ($taskPin in $taskSource.rows) {
  if ((Get-FileHash (Join-Path $taskRoot $taskPin.path) -Algorithm SHA256).Hash.ToLower() -ne $taskPin.currentSHA) { throw ('Source changed: ' + $taskPin.path) }
}
$taskOwned = @{}
$taskSamples = [Collections.Generic.List[object]]::new()
$taskStart = Get-Date
$taskProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$taskHelper,'-Suite',$Suite) -WindowStyle Hidden -WorkingDirectory $taskRoot -RedirectStandardOutput $taskRunnerStdout -RedirectStandardError $taskRunnerStderr -PassThru
$taskRootInfo = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $taskProcess.Id)
if (!$taskRootInfo -or !$taskRootInfo.CommandLine.Contains($taskHelper)) { throw 'Owned build root identity unavailable' }
$taskOwned[[string]$taskProcess.Id] = $taskRootInfo
$taskLow = 0
$taskAbort = $null
$taskPeak = 0
$taskPeakPrivate = 0
$taskKilled = [Collections.Generic.List[object]]::new()
while ($true) {
  $taskAll = @(Get-CimInstance Win32_Process)
  $taskByPid = @{}
  foreach ($taskItem in $taskAll) { $taskByPid[[string]$taskItem.ProcessId] = $taskItem }
  do {
    $taskAdded = $false
    foreach ($taskItem in $taskAll) {
      $taskParent = $taskOwned[[string]$taskItem.ParentProcessId]
      if (!$taskOwned.ContainsKey([string]$taskItem.ProcessId) -and $taskParent -and $taskByPid[[string]$taskItem.ParentProcessId] -and $taskByPid[[string]$taskItem.ParentProcessId].CreationDate -eq $taskParent.CreationDate -and $taskItem.CreationDate -ge $taskParent.CreationDate) {
        $taskOwned[[string]$taskItem.ProcessId] = $taskItem
        $taskAdded = $true
      }
    }
  } while ($taskAdded)
  $taskLive = @($taskAll | Where-Object { $taskKnown = $taskOwned[[string]$_.ProcessId]; $taskKnown -and $_.CreationDate -eq $taskKnown.CreationDate })
  $taskCompilers = @($taskLive | Where-Object { $_.Name -eq 'node.exe' })
  $taskMetrics = @($taskCompilers | ForEach-Object {
    $taskStats = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
    if ($taskStats) {
      $taskRss = [math]::Round($taskStats.WorkingSet64 / 1MB, 2)
      $taskPrivate = [math]::Round($taskStats.PrivateMemorySize64 / 1MB, 2)
      $taskPeak = [math]::Max($taskPeak, $taskRss)
      $taskPeakPrivate = [math]::Max($taskPeakPrivate, $taskPrivate)
      @{ pid = $_.ProcessId; creationDate = $_.CreationDate.ToUniversalTime().ToString('o'); workingSetMiB = $taskRss; privateMiB = $taskPrivate }
    }
  })
  $taskFree = [math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024)
  $taskElapsed = ((Get-Date) - $taskStart).TotalSeconds
  $taskSamples.Add(@{ at = (Get-Date).ToUniversalTime().ToString('o'); elapsedSeconds = [math]::Round($taskElapsed, 2); hostFreeMiB = $taskFree; compilers = $taskMetrics; liveOwnedPids = @($taskLive.ProcessId) })
  if ($taskFree -lt 400) { $taskLow++ } else { $taskLow = 0 }
  if ($taskLow -ge 2) { $taskAbort = 'host_free_below_400_two_samples' }
  if (@($taskMetrics | Where-Object { $_.workingSetMiB -gt 850 }).Count) { $taskAbort = 'compiler_rss_above_850' }
  if ($taskElapsed -ge 120) { $taskAbort = 'elapsed_120_seconds' }
  [ordered]@{
    stage = 'guard_sample_before_summary_or_cleanup'; exitCode = $null; outcomeKnown = $false
    ownedRootPid = $taskProcess.Id; ownedRootCreationDate = $taskRootInfo.CreationDate.ToUniversalTime().ToString('o')
    samples = $taskSamples.ToArray(); abortReason = $taskAbort; peakCompilerRssMiB = $taskPeak; peakCompilerPrivateMiB = $taskPeakPrivate
    owned = @($taskOwned.Values | ForEach-Object { @{ pid = $_.ProcessId; parentPid = $_.ParentProcessId; creationDate = $_.CreationDate.ToUniversalTime().ToString('o'); name = $_.Name } })
    runnerStdout = $taskRunnerStdout; runnerStderr = $taskRunnerStderr; killedOwned = $taskKilled.ToArray()
  } | ConvertTo-Json -Depth 8 | Set-Content $taskRawReceipt
  $taskProcess.Refresh()
  if ($taskProcess.HasExited) { break }
  if ($taskAbort) {
    foreach ($taskItem in ($taskLive | Sort-Object CreationDate -Descending)) {
      $taskVerify = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $taskItem.ProcessId)
      if ($taskVerify -and $taskVerify.CreationDate -eq $taskOwned[[string]$taskItem.ProcessId].CreationDate) {
        Stop-Process -Id $taskItem.ProcessId -Force -ErrorAction SilentlyContinue
        $taskKilled.Add(@{ pid = $taskItem.ProcessId; creationDate = $taskItem.CreationDate.ToUniversalTime().ToString('o') })
      }
    }
    $taskProcess.WaitForExit()
    break
  }
  Start-Sleep -Seconds 1
}
$taskProcess.WaitForExit()
$taskOuterExit = $null
try { $taskOuterExit = $taskProcess.ExitCode } catch {}
$taskRunnerResult = $null
if (Test-Path $taskRunnerResultPath) { try { $taskRunnerResult = Get-Content $taskRunnerResultPath -Raw | ConvertFrom-Json } catch {} }
$taskNativeExit = if ($taskRunnerResult -and $taskRunnerResult.nativeExitCode -is [int]) { [int]$taskRunnerResult.nativeExitCode } else { $null }
$taskExit = $taskNativeExit
$taskExitStage = if ($null -eq $taskNativeExit) { 'wrapperfail' } else { 'owned_exit_before_summary' }
[ordered]@{
  stage = $taskExitStage; exitCode = $taskExit; outerExitCode = $taskOuterExit; outcomeKnown = $null -ne $taskExit
  ownedRootPid = $taskProcess.Id; ownedRootCreationDate = $taskRootInfo.CreationDate.ToUniversalTime().ToString('o')
  samples = $taskSamples.ToArray(); abortReason = $taskAbort; killedOwned = $taskKilled.ToArray(); peakCompilerRssMiB = $taskPeak; peakCompilerPrivateMiB = $taskPeakPrivate
  owned = @($taskOwned.Values | ForEach-Object { @{ pid = $_.ProcessId; parentPid = $_.ParentProcessId; creationDate = $_.CreationDate.ToUniversalTime().ToString('o'); name = $_.Name } })
  runnerStdout = $taskRunnerStdout; runnerStderr = $taskRunnerStderr; runnerResult = $taskRunnerResultPath
} | ConvertTo-Json -Depth 8 | Set-Content $taskRawReceipt
[string]$taskLogText = if (Test-Path $taskLog) { [string](Get-Content $taskLog -Raw) } else { '' }
$taskSummary = [regex]::Match($taskLogText, 'Test Suites:\s+1 passed,\s+1 total')
$taskTests = [regex]::Match($taskLogText, 'Tests:\s+(\d+) passed,\s+(\d+) total')
$taskComplete = $taskSummary.Success -and $taskTests.Success -and $taskTests.Groups[1].Value -eq $taskTests.Groups[2].Value
$taskSourceStable = $true
foreach ($taskPin in $taskSource.rows) { if ((Get-FileHash (Join-Path $taskRoot $taskPin.path) -Algorithm SHA256).Hash.ToLower() -ne $taskPin.currentSHA) { $taskSourceStable = $false } }
$taskStillLive = @($taskOwned.Values | ForEach-Object { $taskNow = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.ProcessId); if ($taskNow -and $taskNow.CreationDate -eq $_.CreationDate) { $_.ProcessId } })
$taskResult = [ordered]@{
  command = ('pnpm --filter @veyviz/topology exec jest --runInBand --runTestsByPath ' + $taskSuitePath); profile = 'reviewed_isolated_ts_jest_512_monitored_trial'; heapMiB = 512
  abortRules = @{ hostFreeMiB = 400; consecutiveSamples = 2; compilerRssMiB = 850; elapsedSeconds = 120 }
  ownedRootPid = $taskProcess.Id; ownedRootCreationDate = $taskRootInfo.CreationDate.ToUniversalTime().ToString('o')
  owned = @($taskOwned.Values | ForEach-Object { @{ pid = $_.ProcessId; parentPid = $_.ParentProcessId; creationDate = $_.CreationDate.ToUniversalTime().ToString('o'); name = $_.Name } })
  samples = $taskSamples.ToArray(); exitCode = $taskExit; abortReason = $taskAbort; killedOwned = $taskKilled.ToArray(); peakCompilerRssMiB = $taskPeak; peakCompilerPrivateMiB = $taskPeakPrivate
  suiteSummary = $taskSummary.Value; testsSummary = $taskTests.Value; sourceStable = $taskSourceStable; remainingOwnedPids = $taskStillLive; passed = !$taskAbort -and $taskExit -eq 0 -and $taskComplete -and $taskSourceStable -and $taskStillLive.Count -eq 0; closed = $taskStillLive.Count -eq 0
  runnerSHA = (Get-FileHash $taskHelper -Algorithm SHA256).Hash.ToLower(); monitorSHA = (Get-FileHash $PSCommandPath -Algorithm SHA256).Hash.ToLower(); logSHA = (Get-FileHash $taskLog -Algorithm SHA256).Hash.ToLower(); sourcePins = $taskSource.rows; rawMonitorReceipt = $taskRawReceipt; runnerStdout = $taskRunnerStdout; runnerStderr = $taskRunnerStderr; runnerResult = $taskRunnerResultPath; outerExitCode = $taskOuterExit; exitStage = $taskExitStage
}
$taskResult | ConvertTo-Json -Depth 8 | Set-Content $taskReceipt
@{ passed = $taskResult.passed; exitCode = $taskExit; abortReason = $taskAbort; peakCompilerRssMiB = $taskPeak; peakCompilerPrivateMiB = $taskPeakPrivate; tests = $taskTests.Value; sourceStable = $taskSourceStable; samples = $taskSamples.Count; closed = $taskResult.closed; receipt = [IO.Path]::GetFileName($taskReceipt) } | ConvertTo-Json -Compress
if (!$taskResult.passed) { exit 1 }
