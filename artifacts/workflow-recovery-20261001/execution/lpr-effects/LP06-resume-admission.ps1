$ErrorActionPreference = 'Stop'
$taskRoot = 'E:\vw\veyviz-mobile-app-v2'
$taskFolder = Join-Path $taskRoot 'artifacts\workflow-recovery-20261001\execution\lpr-effects'
$taskStamp = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH-mm-ss.fffZ') + '-' + [Guid]::NewGuid().ToString()
$taskReceiptPath = Join-Path $taskFolder ('LP06-resume-admission-' + $taskStamp + '.json')
$taskReceipt = [ordered]@{ capturedAt = [DateTime]::UtcNow.ToString('o'); admitted = $false; stage = 'host_vm_memory_gate'; hostAvailableMiB = $null; vmAvailableMiB = $null; parentHeapMiB = 128; workerHeapMiB = 128; simultaneousChildren = 1; marginMiB = 64; rule = 'host >=1536 OR host >=512 AND actual Docker VM >=1536; aggregate measured RSS +64 <= host'; completed = $false }
try {
  $taskOs = Get-CimInstance Win32_OperatingSystem
  $taskReceipt.hostAvailableMiB = [math]::Floor($taskOs.FreePhysicalMemory / 1024)
  $taskVmLines = rtk proxy docker exec workflow-forensics-pg-20261002 sh -c 'cat /proc/meminfo'
  if ($LASTEXITCODE -ne 0) { throw 'retained Docker VM query failed' }
  $taskMemMatch = $taskVmLines | Select-String '^MemAvailable:\s+(\d+)'
  if (-not $taskMemMatch) { throw 'actual Docker VM MemAvailable absent' }
  $taskReceipt.vmAvailableMiB = [math]::Floor([double]$taskMemMatch.Matches[0].Groups[1].Value / 1024)
  if ($taskReceipt.hostAvailableMiB -lt 1536 -and ($taskReceipt.hostAvailableMiB -lt 512 -or $taskReceipt.vmAvailableMiB -lt 1536)) { throw 'resource admission held: approved host/VM predicate failed' }
  $taskReceipt.stage = 'readonly_native_load_measurement'
  $taskReceipt.parentProbe = Join-Path $taskFolder ('LP06-parent-load-' + $taskStamp + '.json')
  $taskReceipt.workerProbe = Join-Path $taskFolder ('LP06-worker-load-' + $taskStamp + '.json')
  node --max-old-space-size=128 (Join-Path $taskFolder 'LP06-resume-load-probe.cjs') parent $taskReceipt.parentProbe
  if ($LASTEXITCODE -ne 0) { throw 'read-only parent native load probe failed' }
  node --max-old-space-size=128 (Join-Path $taskFolder 'LP06-resume-load-probe.cjs') worker $taskReceipt.workerProbe
  if ($LASTEXITCODE -ne 0) { throw 'read-only worker native load probe failed' }
  $taskParent = Get-Content -LiteralPath $taskReceipt.parentProbe -Raw | ConvertFrom-Json
  $taskWorker = Get-Content -LiteralPath $taskReceipt.workerProbe -Raw | ConvertFrom-Json
  $taskReceipt.measuredAggregateRssMiB = [math]::Ceiling(($taskParent.memory.rss + $taskWorker.memory.rss) / 1048576)
  if ($taskReceipt.measuredAggregateRssMiB + 64 -gt $taskReceipt.hostAvailableMiB) { throw 'resource admission held: measured aggregate RSS plus margin exceeds host availability' }
  $taskReceipt.stage = 'admitted'; $taskReceipt.admitted = $true; $taskReceipt.completed = $true
} catch {
  $taskReceipt.error = @{ name = $_.Exception.GetType().Name; message = $_.Exception.Message.Substring(0,[math]::Min(240,$_.Exception.Message.Length)) }
} finally {
  [System.IO.File]::WriteAllText($taskReceiptPath,($taskReceipt | ConvertTo-Json -Depth 8),[System.Text.UTF8Encoding]::new($false))
  @{artifact=$taskReceiptPath;admitted=$taskReceipt.admitted;stage=$taskReceipt.stage;hostAvailableMiB=$taskReceipt.hostAvailableMiB;vmAvailableMiB=$taskReceipt.vmAvailableMiB;error=$taskReceipt.error} | ConvertTo-Json -Compress
}
if (-not $taskReceipt.admitted) { exit 2 }
