$ErrorActionPreference='Stop'
$taskPrior=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'original-mongo-resume-again-20261007.json') -Raw | ConvertFrom-Json
$taskProcesses=@(Get-CimInstance Win32_Process -Filter "Name='mongod.exe'")
if($taskProcesses.Count -ne 1){throw 'exact_original_mongo_process_not_unique'}
$taskProcess=$taskProcesses[0]
if($taskProcess.ExecutablePath -cne $taskPrior.exe -or !$taskProcess.CommandLine.Contains($taskPrior.config)){throw 'held_original_mongo_identity_mismatch'}
$taskListener=@([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object {$_.Port -eq 51469 -and $_.Address.ToString() -eq '127.0.0.1'})
if($taskListener.Count -ne 1){throw 'held_original_mongo_listener_not_ready'}
$taskReceipt=@{kind='same-original-mongo-held-terminal-listener';at=[DateTime]::UtcNow.ToString('o');pid=$taskProcess.ProcessId;birth=$taskProcess.CreationDate.ToUniversalTime().ToString('o');parent=$taskProcess.ParentProcessId;exe=$taskPrior.exe;exeSHA256=$taskPrior.exeSHA256;config=$taskPrior.config;configSHA256=$taskPrior.configSHA256;port=51469;listenerReady=$true;terminalSession=49238;reseeded=$false;restoredBackup=$false;primaryAndBusinessBaselinesQualified=$false}
$taskPath=Join-Path $PSScriptRoot 'original-mongo-held-terminal-20261007.actual.json'
if(Test-Path -LiteralPath $taskPath){throw 'held_original_mongo_receipt_already_exists'}
[IO.File]::WriteAllText($taskPath,($taskReceipt | ConvertTo-Json -Depth 5),(New-Object Text.UTF8Encoding($false)))
$taskReceipt | ConvertTo-Json -Depth 5 -Compress
