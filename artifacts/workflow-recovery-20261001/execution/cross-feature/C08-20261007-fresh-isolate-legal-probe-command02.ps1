param([Parameter(Mandatory=$true)][string]$ReadySHA256,[switch]$PreparationCheck,[switch]$Execute)
$ErrorActionPreference='Stop'
function TaskHash([string]$Path){$stream=[IO.File]::OpenRead($Path);$hash=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($hash.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$hash.Dispose()}}
$taskReadyPath=Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-legal-probe-READY02.json'
if((TaskHash $taskReadyPath) -cne $ReadySHA256){throw 'probe_ready_pin_mismatch'}
$taskReady=Get-Content -LiteralPath $taskReadyPath -Raw|ConvertFrom-Json
$taskRepo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
foreach($taskPin in $taskReady.sourcePins.PSObject.Properties){if((TaskHash (Join-Path $taskRepo $taskPin.Name)) -cne $taskPin.Value){throw 'probe_source_pin_mismatch'}}
if((TaskHash $taskReady.node.executable) -cne $taskReady.node.sha256){throw 'probe_native_node_pin_mismatch'}
$taskNode=$taskReady.node.executable
$taskDriver=Join-Path $taskRepo $taskReady.executor.path
$env:ROOT_PUBLIC_LEGAL_PROBE='approved';$env:C01_C02_RUNTIME_LEASE='exclusive'
& $taskNode $taskDriver --preparation-check $ReadySHA256
if($LASTEXITCODE -ne 0){throw 'probe_actual_driver_source_preparation_failed'}
$taskGuard=Get-Content -LiteralPath (Join-Path $taskRepo $taskReady.redisGuard.path) -Raw|ConvertFrom-Json
& $taskNode -e 'require(''./artifacts/workflow-recovery-20261001/execution/cross-feature/C08-20261007-fresh-isolate-legal-probe-custody01.cjs'').redisNative(false);require(''./artifacts/workflow-recovery-20261001/execution/cross-feature/C08-20261007-fresh-isolate-legal-probe-custody01.cjs'').verifyPriorRedis();console.log(JSON.stringify({exactOwnedRedisStopped:true,owners:0}));'
if($LASTEXITCODE -ne 0){throw 'probe_exact_owned_redis_precondition_failed'}
$taskConsumers=@(Get-NetTCPConnection -ErrorAction Stop|Where-Object {$_.State -eq 'Established' -and ($_.LocalPort -eq 59680 -or $_.RemotePort -eq 59680)})
if($taskConsumers.Count -ne 0){throw 'probe_owned_redis_consumers_present'}
if($PreparationCheck){Write-Output '{"preparationPassed":true,"ownerStarts":0,"authFlows":0,"databaseWrites":0}';return}
if(!$Execute -or $env:ROOT_C08_PROBE_REDIS_LEASE -cne 'approved'){throw 'ROOT_exact_owned_redis_lease_required'}
$taskFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
if($taskFree -lt 2248){throw ('probe_fresh_host_floor_'+$taskFree)}
$taskMem=& docker --context desktop-linux exec workflow-forensics-pg-20261002 cat /proc/meminfo
if($LASTEXITCODE -ne 0){throw 'probe_native_Docker_VM_unavailable'}
$taskVM=[regex]::Match(($taskMem -join "`n"),'(?m)^MemAvailable:\s+(\d+) kB\s*$')
if(!$taskVM.Success -or ([double]$taskVM.Groups[1].Value/1024) -lt 1536){throw 'probe_native_VM_floor'}
$taskState=Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-transport-probe01.state.json'
$taskAttempt=Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-transport-probe01-root-start.actual.json'
if((Test-Path -LiteralPath $taskState) -or (Test-Path -LiteralPath $taskAttempt)){throw 'probe_attempt_consumed_no_retry'}
[IO.File]::WriteAllText($taskAttempt,(@{kind='ROOT-one-owned-Redis-start-budget';rootReviewed=$true;id=$taskGuard.id;readySHA256=$ReadySHA256;atUTC=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json -Compress),(New-Object Text.UTF8Encoding($false)))
& docker --context desktop-linux start $taskGuard.id
if($LASTEXITCODE -ne 0){throw 'probe_exact_owned_redis_start_failed'}
& $taskNode $taskDriver --execute $ReadySHA256
$taskNativeExit=$LASTEXITCODE
$taskReadback=@(docker --context desktop-linux inspect $taskGuard.id --format '{{.State.Running}} {{.State.Pid}}')
if($LASTEXITCODE -ne 0 -or ($taskReadback -join '') -cne 'false 0'){throw 'owned_redis_cleanup_incomplete_ROOT_holds_lease'}
exit $taskNativeExit
