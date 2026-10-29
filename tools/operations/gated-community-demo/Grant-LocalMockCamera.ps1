param([switch]$Execute)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Connect-GatedCommunity.ps1')
$null=Connect-GatedCommunity
$clientId='gated-local-mock-20261029'
$roleId='gated-local-mock-floor-entrance-ingest'
$permissions=@('recordings.ingest.write','topology.ai_rule_measurements.ingest')
$roles=Invoke-GatedCommunityApi -Path '/web-api/iam/roles'
$rows=if($roles.data){@($roles.data)}elseif($roles.items){@($roles.items)}else{@($roles)}
$found=@($rows|Where-Object {$_.id -ceq $roleId})
$bindings=Invoke-GatedCommunityApi -Path '/web-api/iam/bindings'
$bindingRows=if($bindings.data){@($bindings.data)}elseif($bindings.items){@($bindings.items)}else{@($bindings)}
$existing=@($bindingRows|Where-Object {$_.principalType -ceq 'client' -and $_.principalId -ceq $clientId})
if(-not $Execute){@{clientId=$clientId;roleExists=($found.Count -eq 1);existingBindings=$existing;permissions=$permissions;cameraId='kgf-studio-cam-05';writes=0}|ConvertTo-Json -Depth 10;return}
if($found.Count -gt 1){throw 'Duplicate demo role refused.'}
if($found.Count){if(@(Compare-Object @($found[0].permissionIds|Sort-Object) @($permissions|Sort-Object)).Count){throw 'Existing demo role differs.'}}
else{$null=Invoke-GatedCommunityApi -Method POST -Path '/web-api/iam/roles' -Body @{id=$roleId;name=$roleId;description='Human-authorized simulated Floor Entrance machine only';permissionIds=$permissions;status='active'}}
if(@($existing|Where-Object {$_.roleId -cne $roleId -or $_.scope -cne 'camera' -or $_.scopeId -cne 'kgf-studio-cam-05'}).Count){throw 'Unexpected machine binding exists; inspect before adding access.'}
if(-not $existing.Count){$null=Invoke-GatedCommunityApi -Method POST -Path '/web-api/iam/bindings' -Body @{id='gated-local-mock-floor-entrance';principalType='client';principalId=$clientId;roleId=$roleId;scope='camera';scopeId='kgf-studio-cam-05'}}
@{kind='local-mock-camera-granted';clientId=$clientId;cameraId='kgf-studio-cam-05';permissions=$permissions}|ConvertTo-Json -Compress
