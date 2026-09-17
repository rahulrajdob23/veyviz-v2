$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$run = Get-Content -Raw -LiteralPath (Join-Path $taskRoot 'active-run.json') | ConvertFrom-Json
if (-not [IO.Path]::GetFullPath($run.executable).StartsWith($taskRoot + [IO.Path]::DirectorySeparatorChar)) { throw 'Executable is outside task artifact root' }
$taskProcess = Get-Process -Id $run.pid -ErrorAction Stop
if ($taskProcess.Path -ne $run.executable -or $taskProcess.StartTime.ToUniversalTime().Ticks -ne ([DateTime]$run.startedAt).ToUniversalTime().Ticks) {
  throw 'PID does not match the task-owned process'
}
node (Join-Path $taskRoot 'manage-local-mongo.cjs') shutdown
if (-not $taskProcess.WaitForExit(10000)) { throw 'Task-owned process did not exit after shutdown request' }
$portClosed = $false
$probe = [Net.Sockets.TcpClient]::new()
try { $probe.Connect('127.0.0.1', $run.port) } catch { $portClosed = $true } finally { $probe.Dispose() }
@{
  stoppedPid=$run.pid; executable=$run.executable; originalStartTime=$run.startedAt
  processExited=$taskProcess.HasExited; loopbackPortClosed=$portClosed
  shutdown='Mongo admin shutdown on recorded loopback replica set after PID/executable/start-time verification'
  recordedAt=[DateTime]::UtcNow.ToString('o')
} | ConvertTo-Json | Tee-Object -FilePath (Join-Path $taskRoot 'helper-cleanup.json')
