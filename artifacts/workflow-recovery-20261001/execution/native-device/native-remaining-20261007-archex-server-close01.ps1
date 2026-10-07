$ErrorActionPreference = 'Stop'
$serverId = 26356
$expectedBirthMilliseconds = 1791375854575
$expectedParent = 27904
$expectedExecutable = 'C:\Users\rahul\AppData\Roaming\uv\python\cpython-3.13-windows-x86_64-none\python.exe'
$expectedCommand = '"C:\Users\rahul\AppData\Roaming\uv\tools\archex\Scripts\python.exe" "C:\Users\rahul\.local\bin\archex.exe" mcp'
$receiptPath = Join-Path (Get-Location).Path 'artifacts/workflow-recovery-20261001/execution/native-device/native-remaining-20261007-archex-server-close01.actual.json'
if (Test-Path -LiteralPath $receiptPath) { throw 'one_shot_closure_receipt_already_exists' }
$server = Get-CimInstance Win32_Process -Filter "ProcessId=$serverId"
if (!$server) { throw 'expected_server_absent_no_effect' }
$birth = [DateTimeOffset]::new($server.CreationDate.ToUniversalTime()).ToUnixTimeMilliseconds()
if ($birth -ne $expectedBirthMilliseconds -or $server.ParentProcessId -ne $expectedParent -or $server.ExecutablePath -ne $expectedExecutable -or $server.CommandLine -ne $expectedCommand) { throw 'server_identity_mismatch_no_effect' }
$beforeMemory = Get-CimInstance Win32_OperatingSystem | Select-Object TotalVisibleMemorySize,FreePhysicalMemory
$workingSet = (Get-Process -Id $serverId).WorkingSet64
$indexPath = Join-Path (Get-Location).Path '.archex/index.db'
$indexBefore = Get-Item -LiteralPath $indexPath | Select-Object Length,LastWriteTimeUtc,CreationTimeUtc
$identity = [ordered]@{ pid=$serverId; birthUnixMilliseconds=$birth; parent=$server.ParentProcessId; executable=$server.ExecutablePath; commandLine=$server.CommandLine; workingSetBytes=$workingSet }
Stop-Process -Id $serverId
Wait-Process -Id $serverId -Timeout 10 -ErrorAction SilentlyContinue
if (Get-Process -Id $serverId -ErrorAction SilentlyContinue) { throw 'server_remained_after_stop' }
$afterMemory = Get-CimInstance Win32_OperatingSystem | Select-Object TotalVisibleMemorySize,FreePhysicalMemory
$indexAfter = Get-Item -LiteralPath $indexPath | Select-Object Length,LastWriteTimeUtc,CreationTimeUtc
$metadataExact = ($indexBefore.Length -eq $indexAfter.Length -and $indexBefore.LastWriteTimeUtc -eq $indexAfter.LastWriteTimeUtc -and $indexBefore.CreationTimeUtc -eq $indexAfter.CreationTimeUtc)
$result = [ordered]@{
  schema='native.remaining.discovery-server-closure.v1'; capturedAt=[DateTime]::UtcNow.ToString('o'); acceptanceValue=$false
  authorization='ROOT explicitly authorized stopping only revalidated Archex Python26356, keeping parent wrapper unless necessary.'
  actualStoppedIdentity=$identity; actualServerAbsent=$true; parentKeptAlive=!!(Get-Process -Id $expectedParent -ErrorAction SilentlyContinue)
  beforeMemoryKiB=$beforeMemory; afterMemoryKiB=$afterMemory
  index=[ordered]@{ path=$indexPath; before=$indexBefore; after=$indexAfter; metadataExact=$metadataExact; qualification='File length and creation/last-write timestamps unchanged. No index write/delete/rebuild command executed; whole-file content hash was not re-read.' }
  preservation=[ordered]@{ otherProcessesStopped=0; nodeOrMetroStarted=0; deviceUiChanged=$false; originalIndexRetained=$true; secretValuesEmitted=$false }
}
$result | ConvertTo-Json -Depth 7 | Set-Content -LiteralPath $receiptPath -Encoding UTF8
if (!$metadataExact) { throw 'index_metadata_changed_after_close' }
Write-Output ([ordered]@{ stoppedPid=$serverId; beforeFreeMiB=[math]::Round($beforeMemory.FreePhysicalMemory/1024); afterFreeMiB=[math]::Round($afterMemory.FreePhysicalMemory/1024); indexMetadataExact=$metadataExact; parentKeptAlive=$result.parentKeptAlive } | ConvertTo-Json -Compress)
