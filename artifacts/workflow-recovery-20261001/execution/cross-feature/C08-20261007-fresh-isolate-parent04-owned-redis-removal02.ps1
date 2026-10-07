param([Parameter(Mandatory=$true)][string]$ReadySHA256,[switch]$PreparationCheck,[switch]$Execute)
$ErrorActionPreference='Stop'
function TaskHash([string]$Path){$stream=[IO.File]::OpenRead($Path);$sha=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$sha.Dispose()}}
function TaskValueHash($Value){$bytes=[Text.Encoding]::UTF8.GetBytes(($Value|ConvertTo-Json -Depth 100 -Compress));$sha=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}}
$taskPacketPath=Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-parent04-owned-redis-removal-READY02.json'
if((TaskHash $taskPacketPath) -cne $ReadySHA256){throw 'exact_owned_redis_packet_pin_required'}
$taskPacket=Get-Content -LiteralPath $taskPacketPath -Raw|ConvertFrom-Json
$taskRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
foreach($taskRef in @($taskPacket.command,$taskPacket.qualification,$taskPacket.currentClosure,$taskPacket.previousClosure,$taskPacket.previousState,$taskPacket.nativeProof)) {if((TaskHash (Join-Path $taskRoot $taskRef.path)) -cne $taskRef.sha256){throw 'exact_owned_redis_reference_pin_required'}}
if($PreparationCheck){$taskErrors=$null;$taskTokens=$null;[void][Management.Automation.Language.Parser]::ParseFile($PSCommandPath,[ref]$taskTokens,[ref]$taskErrors);if($taskErrors.Count){throw 'owned_redis_parser_error'};@{sourceOnly=$true;parserErrors=0;containersRemoved=0;owners=0}|ConvertTo-Json -Compress;return}
if(!$Execute -or $env:ROOT_C08_REDIS_LIFECYCLE_ADMISSION -cne 'approved'){throw 'ROOT_exact_owned_redis_cleanup_admission_required'}
$taskReceiptPath=Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-parent04-owned-redis-removal-ROOT.actual.json'
$taskAttemptPath=Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-parent04-owned-redis-removal-ROOT.attempt.json'
if((Test-Path -LiteralPath $taskReceiptPath) -or (Test-Path -LiteralPath $taskAttemptPath)){throw 'owned_redis_removal_attempt_already_recorded_no_retry'}
$taskExpected=$taskPacket.expected
if($taskExpected.name -cne 'workflow-d21-067d9f0eb77043e98bc832753beb25a6' -or $taskExpected.id -cne '8378758eb6acc8ab797b62eeac0269254eb9d4570286086c911e36cdebfae436'){throw 'exact_test_owned_target_required'}
$taskInspectRaw=(& docker --context desktop-linux inspect $taskExpected.id|Out-String);if($LASTEXITCODE -ne 0){throw 'owned_redis_native_inspect_failed'}
$taskInspect=@($taskInspectRaw|ConvertFrom-Json)[0]
if($taskInspect.Id -cne $taskExpected.id -or $taskInspect.Name -cne ('/'+$taskExpected.name) -or $taskInspect.State.Running -or $taskInspect.State.Pid -ne 0 -or $taskInspect.Image -cne $taskExpected.image -or $taskInspect.Config.Image -cne 'redis:7-alpine' -or $taskInspect.HostConfig.Memory -ne 67108864){throw 'owned_redis_native_identity_or_stopped_guard_failed'}
if(($taskInspect.Config.Cmd|ConvertTo-Json -Compress) -cne ($taskExpected.command|ConvertTo-Json -Compress) -or ($taskInspect.HostConfig.PortBindings|ConvertTo-Json -Depth 10 -Compress) -cne ($taskExpected.portBindings|ConvertTo-Json -Depth 10 -Compress) -or ($taskInspect.Mounts|ConvertTo-Json -Depth 20 -Compress) -cne ($taskExpected.mounts|ConvertTo-Json -Depth 20 -Compress) -or ($taskInspect.Config.Env|ConvertTo-Json -Depth 20 -Compress) -cne ($taskExpected.environment|ConvertTo-Json -Depth 20 -Compress)){throw 'owned_redis_config_mount_or_env_guard_failed'}
$taskConsumers=@(Get-NetTCPConnection -ErrorAction Stop|Where-Object{$_.State -eq 'Established' -and ($_.LocalPort -eq 59680 -or $_.RemotePort -eq 59680)})
if($taskConsumers.Count){throw 'owned_redis_active_consumer_refusal'}
foreach($taskRef in @($taskPacket.redisBaseline,$taskPacket.redisArchive)){if((TaskHash $taskRef.path) -cne $taskRef.sha256){throw 'owned_redis_private_archive_pin_refusal'}}
$taskBaseIds=@($taskPacket.protectedContainers)
foreach($taskId in $taskBaseIds){$taskBefore=@((& docker --context desktop-linux inspect $taskId|Out-String)|ConvertFrom-Json)[0];if($LASTEXITCODE -ne 0 -or $taskBefore.Id -cne $taskId){throw 'protected_base_container_identity_refusal'}}
[IO.File]::WriteAllText($taskAttemptPath,(@{targetId=$taskExpected.id;packetSHA256=$ReadySHA256;budget=1;at=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json -Compress),(New-Object Text.UTF8Encoding($false)))
$taskRemovalOutput=(& docker --context desktop-linux rm $taskExpected.id|Out-String).Trim();$taskRemovalExit=$LASTEXITCODE
if($taskRemovalExit -ne 0 -or $taskRemovalOutput -cne $taskExpected.id){throw 'exact_stopped_owned_redis_removal_failed'}
$taskAbsentName=(& docker --context desktop-linux ps -a --no-trunc --filter ('name=^/'+$taskExpected.name+'$') --format '{{.ID}}'|Out-String).Trim();$taskNameExit=$LASTEXITCODE
$taskAbsentId=(& docker --context desktop-linux ps -a --no-trunc --filter ('id='+$taskExpected.id) --format '{{.ID}}'|Out-String).Trim();$taskIdExit=$LASTEXITCODE
if($taskNameExit -ne 0 -or $taskIdExit -ne 0 -or $taskAbsentName -or $taskAbsentId){throw 'owned_redis_native_absence_readback_failed'}
foreach($taskVolume in @($taskExpected.mounts|Where-Object{$_.Type -eq 'volume'})){$taskVolumeNative=@((& docker --context desktop-linux volume inspect $taskVolume.Name|Out-String)|ConvertFrom-Json)[0];if($LASTEXITCODE -ne 0 -or $taskVolumeNative.Name -cne $taskVolume.Name){throw 'owned_volume_preservation_failed'}}
foreach($taskId in $taskBaseIds){$taskAfter=@((& docker --context desktop-linux inspect $taskId|Out-String)|ConvertFrom-Json)[0];if($LASTEXITCODE -ne 0 -or $taskAfter.Id -cne $taskId){throw 'protected_base_container_preservation_failed'}}
$taskReceipt=@{kind='ROOT-exact-stopped-test-owned-redis-removal';rootReviewed=$true;qualified=$true;targetId=$taskExpected.id;targetName=$taskExpected.name;nativeRemovalExit=$taskRemovalExit;nativeNameAndIdAbsent=$true;volumesPreserved=$true;protectedContainerIds=$taskBaseIds;imagesRemoved=0;volumesRemoved=0;ownersStarted=0;packetSHA256=$ReadySHA256;at=[DateTime]::UtcNow.ToString('o')}
[IO.File]::WriteAllText($taskReceiptPath,($taskReceipt|ConvertTo-Json -Depth 20)+[Environment]::NewLine,(New-Object Text.UTF8Encoding($false)))
$taskReceipt|ConvertTo-Json -Depth 20 -Compress
