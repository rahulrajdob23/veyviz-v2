$ErrorActionPreference='Stop'
$taskTargets=@(@{name='workflow-forensics-pg-20261002';id='44891868';volume='865a87'},@{name='workflow-watchlist-redis-20261002';id='d83f2ca1';volume='af9655'})
$taskRows=@()
foreach($taskTarget in $taskTargets){
 $taskInspectText=& docker --context desktop-linux inspect $taskTarget.name
 if($LASTEXITCODE -ne 0){throw 'retained_container_inspection_failed'}
 $taskContainer=@($taskInspectText | ConvertFrom-Json)[0]
 if(!$taskContainer.Id.StartsWith($taskTarget.id)){throw 'retained_container_identity_mismatch'}
 if(!@($taskContainer.Mounts | Where-Object {$_.Type -eq 'volume' -and $_.Name.StartsWith($taskTarget.volume)}).Count){throw 'retained_volume_identity_mismatch'}
 $taskWasRunning=[bool]$taskContainer.State.Running
 if(!$taskWasRunning){$taskNativeOutput=& docker --context desktop-linux start $taskTarget.name;if($LASTEXITCODE -ne 0){throw 'retained_container_start_failed'}}
 $taskRows+=@{name=$taskTarget.name;id=$taskContainer.Id;image=$taskContainer.Image;volumes=@($taskContainer.Mounts | Where-Object {$_.Type -eq 'volume'} | ForEach-Object {$_.Name});wasRunning=$taskWasRunning;startIssued=(!$taskWasRunning);recreated=$false}
}
$taskReceipt=@{at=[DateTime]::UtcNow.ToString('o');containers=$taskRows;recreated=0;restores=0;configurationChanges=0}
$taskReceiptPath=Join-Path $PSScriptRoot 'retained-local-databases-start-20261007.actual.json'
if(Test-Path -LiteralPath $taskReceiptPath){throw 'retained_start_receipt_already_exists'}
[IO.File]::WriteAllText($taskReceiptPath,($taskReceipt | ConvertTo-Json -Depth 7),(New-Object Text.UTF8Encoding($false)))
$taskReceipt | ConvertTo-Json -Depth 7 -Compress
