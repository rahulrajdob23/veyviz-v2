$ErrorActionPreference = 'Stop'
$taskRam = Get-CimInstance Win32_OperatingSystem
$taskPs = Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 8 Id,ProcessName,@{Name='MiB';Expression={[math]::Round($_.WorkingSet64/1MB)}}
$taskNodes = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Select-Object ProcessId,ParentProcessId,ExecutablePath
[pscustomobject]@{FreeMiB=[math]::Round($taskRam.FreePhysicalMemory/1024);Top=$taskPs;NodeCount=@($taskNodes).Count} | ConvertTo-Json -Depth 3
