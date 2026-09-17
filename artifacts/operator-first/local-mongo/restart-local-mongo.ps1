$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$run = Get-Content -Raw -LiteralPath (Join-Path $taskRoot 'active-run.json') | ConvertFrom-Json
foreach ($path in @($run.executable, $run.runRoot, $run.dbPath, $run.configPath)) {
  if (-not [IO.Path]::GetFullPath($path).StartsWith($taskRoot + [IO.Path]::DirectorySeparatorChar)) { throw 'Recorded path escaped task artifact root' }
}
$taskProcess = Get-Process -Id $run.pid -ErrorAction Stop
if ($taskProcess.Path -ne $run.executable -or $taskProcess.StartTime.ToUniversalTime().Ticks -ne ([DateTime]$run.startedAt).ToUniversalTime().Ticks) {
  throw 'PID does not match the recorded task-owned executable and start time'
}
$oldPid = $run.pid
$oldStartedAt = $run.startedAt
# Intentional abrupt termination of this fixture process only, after majority+journal acceptance.
Stop-Process -Id $oldPid -Force -ErrorAction Stop
if (-not $taskProcess.WaitForExit(10000)) { throw 'Task-owned process did not exit' }
$next = Start-Process -FilePath $run.executable -ArgumentList @('--config', ('"' + $run.configPath + '"')) -WindowStyle Hidden -PassThru
$run.pid = $next.Id
$run.startedAt = $next.StartTime.ToUniversalTime().ToString('o')
$run | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $taskRoot 'active-run.json')
@{
  oldPid=$oldPid; oldStartedAt=$oldStartedAt; oldProcessExited=$true
  newPid=$run.pid; newStartedAt=$run.startedAt; executable=$run.executable
  sameDbPath=$run.dbPath; sameConfigPath=$run.configPath; samePort=$run.port
  termination='Stop-Process -Id <verified task PID> -Force'
  limitation='Single-member process crash/restart; not replica failover'
} | ConvertTo-Json | Tee-Object -FilePath (Join-Path $taskRoot 'restart-process.json')
