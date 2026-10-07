$ErrorActionPreference='Stop'
$taskMemory=Get-CimInstance Win32_OperatingSystem
$taskRows=Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('node.exe','pwsh.exe','powershell.exe','chrome.exe','ChatGPT.exe','Codex.exe','mongod.exe') } | Sort-Object {[long]$_.WorkingSetSize} -Descending | Select-Object -First 16
$taskRows | ForEach-Object { $taskTags=@([regex]::Matches($_.CommandLine,'(?i)[a-z0-9_.-]+\.(?:cjs|mjs|ps1)|metro|expo|jest-worker|playwright|qmd|rtk|node_repl') | ForEach-Object {$_.Value}); [pscustomobject]@{pid=$_.ProcessId;parent=$_.ParentProcessId;name=$_.Name;MiB=[math]::Round([long]$_.WorkingSetSize/1MB);tags=$taskTags} } | ConvertTo-Json -Depth 3 -Compress
[pscustomobject]@{freeMiB=[math]::Floor($taskMemory.FreePhysicalMemory/1024);totalMiB=[math]::Floor($taskMemory.TotalVisibleMemorySize/1024)} | ConvertTo-Json -Compress
