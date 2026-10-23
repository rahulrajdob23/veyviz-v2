$ErrorActionPreference = 'Stop'
$taskRoot = 'E:/vw/veyviz-mobile-app-v2'
$taskHelper = Join-Path $PSScriptRoot 'D07-shared-owned-build.ps1'
$taskReceipt = Join-Path $PSScriptRoot 'D07-shared-monitored-build-result.json'
$taskSource = Get-Content (Join-Path $PSScriptRoot 'D07-source-prepared-custody.json') -Raw | ConvertFrom-Json
foreach ($taskPin in $taskSource.rows) {
  if ((Get-FileHash (Join-Path $taskRoot $taskPin.path) -Algorithm SHA256).Hash.ToLower() -ne $taskPin.currentSHA) { throw ('Source changed: ' + $taskPin.path) }
}
$taskOwned = @{}
$taskSamples = [Collections.Generic.List[object]]::new()
$taskStart = Get-Date
$taskProcess = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$taskHelper) -WindowStyle Hidden -WorkingDirectory $taskRoot -PassThru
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
  $taskCompilers = @($taskLive | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match '[\\/]typescript[\\/].*tsc|[\\/]tsc(?:\.js)?(?:"|\s)' })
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
$taskExit = $taskProcess.ExitCode
$taskExport = $false
if (!$taskAbort -and $taskExit -eq 0) {
  Push-Location $taskRoot
  $taskExportOutput = & node --max-old-space-size=64 -e 'const c=require("./libs/shared/dist/domain/camera-calibration.js");if(typeof c.CameraCalibrationCompiledSchema?.safeParse!=="function")process.exit(1);console.log("compiled_schema_export_present")'
  $taskExport = $LASTEXITCODE -eq 0 -and $taskExportOutput -eq 'compiled_schema_export_present'
  Pop-Location
}
$taskManifest = @(Get-ChildItem (Join-Path $taskRoot 'libs/shared/dist') -File -Recurse | ForEach-Object { @{ path = $_.FullName.Substring($taskRoot.Length + 1).Replace('\','/'); sha256 = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower() } })
$taskResult = [ordered]@{
  command = 'pnpm --filter @veyviz/shared run build'; profile = 'reviewed_shared_tsc_512_monitored_exception_not_original_1536_admission'; heapMiB = 512
  abortRules = @{ hostFreeMiB = 400; consecutiveSamples = 2; compilerRssMiB = 850; elapsedSeconds = 120 }
  ownedRootPid = $taskProcess.Id; ownedRootCreationDate = $taskRootInfo.CreationDate.ToUniversalTime().ToString('o')
  owned = @($taskOwned.Values | ForEach-Object { @{ pid = $_.ProcessId; parentPid = $_.ParentProcessId; creationDate = $_.CreationDate.ToUniversalTime().ToString('o'); name = $_.Name } })
  samples = $taskSamples.ToArray(); exitCode = $taskExit; abortReason = $taskAbort; killedOwned = $taskKilled.ToArray(); peakCompilerRssMiB = $taskPeak; peakCompilerPrivateMiB = $taskPeakPrivate
  compiledSchemaExport = $taskExport; passed = !$taskAbort -and $taskExit -eq 0 -and $taskExport; closed = $true
  runnerSHA = (Get-FileHash $taskHelper -Algorithm SHA256).Hash.ToLower(); monitorSHA = (Get-FileHash $PSCommandPath -Algorithm SHA256).Hash.ToLower(); manifest = $taskManifest
}
$taskResult | ConvertTo-Json -Depth 8 | Set-Content $taskReceipt
@{ passed = $taskResult.passed; exitCode = $taskExit; abortReason = $taskAbort; peakCompilerRssMiB = $taskPeak; peakCompilerPrivateMiB = $taskPeakPrivate; compiledSchemaExport = $taskExport; samples = $taskSamples.Count; closed = $true; receipt = [IO.Path]::GetFileName($taskReceipt) } | ConvertTo-Json -Compress
if (!$taskResult.passed) { exit 1 }
