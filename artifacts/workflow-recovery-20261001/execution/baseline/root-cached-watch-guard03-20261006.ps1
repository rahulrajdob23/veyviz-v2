param([Parameter(Mandatory=$true)][string]$CompletionFile,[Parameter(Mandatory=$true)][string]$Receipt)
$ErrorActionPreference='Stop'
function Test-TaskLeaseComplete {
 if(!(Test-Path -LiteralPath $CompletionFile)){return $false}
 try{return (Get-Content -LiteralPath $CompletionFile -Raw|ConvertFrom-Json).closed -eq $true}catch{return $false}
}
$taskGuardText=Get-Content (Join-Path $PSScriptRoot 'root-cached-archex-watch-lease-guard-20261006.ps1') -Raw
$taskOldStop='Stop-Process -Id $taskProcess.ProcessId -ErrorAction Stop'
$taskNewStop='try { Stop-Process -Id $taskProcess.ProcessId -ErrorAction Stop } catch { $taskStillPresent=Get-CimInstance Win32_Process -Filter ("ProcessId="+$taskProcess.ProcessId); if($taskStillPresent -and $taskStillPresent.CreationDate -eq $taskProcess.CreationDate){throw} }'
if(-not $taskGuardText.Contains($taskOldStop)){throw 'exact original stop clause required'}
$taskGuardText=$taskGuardText.Replace($taskOldStop,$taskNewStop).Replace('(Test-Path -LiteralPath $CompletionFile)','(Test-TaskLeaseComplete)')
& ([scriptblock]::Create($taskGuardText)) -CompletionFile $CompletionFile -Receipt $Receipt
