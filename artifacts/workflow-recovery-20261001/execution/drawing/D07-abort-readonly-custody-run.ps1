$ErrorActionPreference = 'Stop'
$taskBase = $PSScriptRoot
$taskHostFree = [math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1024)
$taskMem = & docker --context desktop-linux exec workflow-forensics-pg-20261002 cat /proc/meminfo
$taskDockerExit = $LASTEXITCODE
$taskVMFree = if ($taskDockerExit -eq 0 -and ($taskMem -join "`n") -match 'MemAvailable:\s+(\d+)') { [math]::Floor([double]$Matches[1]/1024) } else { 0 }
$taskGate = @{workflow='D07';phase='abort_readonly_custody_resource_gate';authorized=($taskHostFree -ge 512 -and $taskVMFree -ge 1536 -and $taskDockerExit -eq 0);hostFreeMiB=$taskHostFree;vmFreeMiB=$taskVMFree;dockerNativeExit=$taskDockerExit;capturedAt=(Get-Date).ToUniversalTime().ToString('o');heapMiB=192;runtimeMutation=$false}
$taskGate | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $taskBase 'D07-abort-readonly-custody-gate.json') -Encoding ASCII
if (-not $taskGate.authorized) {
 @{workflow='D07';phase='abort_readonly_custody_resource_gate';status='refused';gate=$taskGate;runtimeMutation=$false;nativeDiagnosticExit=$null;reason='unchanged_512_host_1536_actual_VM_gate'} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $taskBase 'D07-abort-readonly-custody.json') -Encoding ASCII
 $taskGate | ConvertTo-Json -Compress
 exit 2
}
$ErrorActionPreference = 'Continue'
& node --max-old-space-size=192 (Join-Path $taskBase 'D07-abort-readonly-custody.cjs') 1> (Join-Path $taskBase 'D07-abort-readonly-custody.stdout.log') 2> (Join-Path $taskBase 'D07-abort-readonly-custody.stderr.log')
$taskNativeExit = $LASTEXITCODE
Get-Content -LiteralPath (Join-Path $taskBase 'D07-abort-readonly-custody.stdout.log')
exit $taskNativeExit
