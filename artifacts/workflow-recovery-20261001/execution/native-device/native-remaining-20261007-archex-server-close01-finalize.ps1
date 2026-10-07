$ErrorActionPreference = 'Stop'
$prefix = 'artifacts/workflow-recovery-20261001/execution/native-device/native-remaining-20261007-archex-server-close01'
$receiptPath = "$prefix.actual.json"
if (Test-Path -LiteralPath $receiptPath) { throw 'closure_receipt_already_exists' }
if (Get-CimInstance Win32_Process -Filter 'ProcessId=26356') { throw 'authorized_server_still_present' }
$memory = Get-CimInstance Win32_OperatingSystem | Select-Object TotalVisibleMemorySize,FreePhysicalMemory
$index = Get-Item -LiteralPath '.archex/index.db'
$coarseMetadataExact = ($index.Length -eq 1707130880 -and $index.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss') -eq '2026-10-07 13:21:51')
if (!$coarseMetadataExact) { throw 'original_index_observation_changed' }
$receipt = [ordered]@{
  schema='native.remaining.discovery-server-closure.v1'; capturedAt=[DateTime]::UtcNow.ToString('o'); acceptanceValue=$false
  authorization='ROOT explicitly authorized stopping only Python26356 after revalidating birth/parent/executable/Archex argv; preserve parent and other applications.'
  validatedIdentity=[ordered]@{ pid=26356; birthUnixMilliseconds=1791375854575; parent=27904; executable='C:\Users\rahul\AppData\Roaming\uv\python\cpython-3.13-windows-x86_64-none\python.exe'; commandLine='"C:\Users\rahul\AppData\Roaming\uv\tools\archex\Scripts\python.exe" "C:\Users\rahul\.local\bin\archex.exe" mcp'; originalMetadataChunk='acfa71'; previouslyObservedWorkingSetBytes=1388261376 }
  actualStop=[ordered]@{ command='Stop-Process -Id 26356'; calls=1; wrapperStopped=$false; effectHelper="$prefix.ps1"; actualToolChunk='f5e773'; helperExit=1; immediateHelperError='server_remained_after_stop'; qualification='Immediate Get-Process enumerated a terminating descriptor after the one stop. Helper exited before sealing memory variables; no second stop or other process action occurred.' }
  independentReadback=[ordered]@{ firstCimAbsentChunk='5438b4'; firstFreePhysicalMemoryKiB=3308992; currentServerAbsent=$true; currentMemoryKiB=$memory; parentCurrentlyPresent=!!(Get-Process -Id 27904 -ErrorAction SilentlyContinue); beforeMemoryGap='Immediate before-stop free memory was read in the effect helper but not emitted or sealed before its error. Previously observed server working set is retained separately; no exact before/after RAM delta is claimed.' }
  index=[ordered]@{ path=$index.FullName; length=$index.Length; lastWriteTimeUtc=$index.LastWriteTimeUtc.ToString('o'); priorObservationChunk='6efef4'; priorLength=1707130880; priorLocalLastWriteTimeSeconds='2026-10-07 13:21:51'; coarseMetadataExact=$coarseMetadataExact; qualification='Original observed file length and timestamp to one second remain exact. No index write/delete/rebuild was issued. Whole-file SHA256 was not re-read.' }
  preservation=[ordered]@{ totalProcessStops=1; otherApplicationsClosed=0; metroOrNodeStarted=0; indexRebuilt=$false; sourceOrLedgerEdited=$false; passwordsOrTokensEmitted=$false }
}
$receipt | ConvertTo-Json -Depth 7 | Set-Content -LiteralPath $receiptPath -Encoding UTF8
$sha = [Security.Cryptography.SHA256]::Create()
$stream = [IO.File]::OpenRead((Join-Path (Get-Location).Path $receiptPath))
try { $hash=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
finally { $stream.Dispose(); $sha.Dispose() }
Write-Output ([ordered]@{ serverAbsent=$true; freeMemoryMiB=[math]::Round($memory.FreePhysicalMemory/1024); indexCoarseMetadataExact=$coarseMetadataExact; receiptSha256=$hash } | ConvertTo-Json -Compress)
