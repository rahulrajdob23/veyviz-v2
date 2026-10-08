$ErrorActionPreference = 'Stop'
$reportsChromiumPath = 'C:\Users\rahul\AppData\Local\ms-playwright\chromium-1217\chrome-win64\chrome.exe'
$reportsProcesses = @(Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.ExecutablePath -eq $reportsChromiumPath } | Select-Object ProcessId, ParentProcessId, CreationDate, ExecutablePath)
ConvertTo-Json -InputObject $reportsProcesses -Compress
