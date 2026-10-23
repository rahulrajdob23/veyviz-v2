$ErrorActionPreference='Stop'
$taskProcesses = Get-CimInstance Win32_Process -Filter "Name = 'ChatGPT.exe'"
$taskProcesses | ForEach-Object {
  $taskWorkingSet = (Get-Process -Id $_.ProcessId -ErrorAction Stop).WorkingSet64
  [pscustomobject]@{Id=$_.ProcessId;ParentId=$_.ParentProcessId;Path=$_.ExecutablePath;MiB=[math]::Round($taskWorkingSet/1MB)}
} | ConvertTo-Json -Depth 3
