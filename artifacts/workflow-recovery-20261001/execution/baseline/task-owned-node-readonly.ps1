$ErrorActionPreference = 'Stop'
$taskOwned = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'workflow-recovery-20261001[\\/]execution' -or ($_.CommandLine -match 'veyviz-mobile-app-v2' -and $_.CommandLine -match 'next[\\/].*(start|server)|next start') })
[pscustomobject]@{OwnedCandidateCount=$taskOwned.Count;Candidates=@($taskOwned | Select-Object ProcessId,ParentProcessId)} | ConvertTo-Json -Depth 3
