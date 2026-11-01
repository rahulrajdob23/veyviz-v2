param(
 [string]$CredentialPath='C:\secure\Credentials\staging-creds.txt',
 [string]$StatePath=(Join-Path $PSScriptRoot '..\..\..\artifacts\gated-community-demo-20261029\floor-entrance-setup-state.json'),
 [switch]$Execute,
 [switch]$ApproveBaseline,
 [switch]$WithdrawReplaySetup
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Connect-GatedCommunity.ps1')
$null=Connect-GatedCommunity -CredentialPath $CredentialPath
$registryId=if($WithdrawReplaySetup){'lenovo-local-cctv-replay-cam-01-R0049'}else{'kgf-studio-cam-05'}
$floorId=if($WithdrawReplaySetup){'lenovo-local-cctv-replay'}else{'kgf-studio'}
$zoneId=if($WithdrawReplaySetup){'kgf-studio-recorded-cctv-test-area'}else{'kgf-studio-entrance'}
$boundaryId='gated-dashboard-demo-door'
$areaId='gated-dashboard-demo-area'
$cameraPath='/web-api/topology/cameras/'+[uri]::EscapeDataString($registryId)
$registry=Invoke-GatedCommunityApi -Path '/web-api/cameras/registry'
$camera=@($registry.items | Where-Object {$_.id -ceq $registryId})
if($registry.tenantId -cne 'gated-community' -or $camera.Count -ne 1 -or $camera[0].agentId -cne $floorId -or $camera[0].site -cne 'aluva-ekm'){throw 'Selected camera scope changed.'}
$existing=Invoke-GatedCommunityApi -Path ($cameraPath+'/calibration')
if($WithdrawReplaySetup){
 if(-not $existing.data.published){Write-Output 'Replay camera has no active published demo.';return}
 if(@($existing.data.published.entranceLines).Count -ne 1 -or $existing.data.published.entranceLines[0].id -cne $boundaryId -or @($existing.data.published.perimeterPolygons).Count -ne 1 -or $existing.data.published.perimeterPolygons[0].id -cne $areaId){throw 'Replay drawing differs from this task; refusing withdrawal.'}
 if(-not $Execute){Write-Output 'Would withdraw only this task synthetic replay drawing.';return}
 $null=Invoke-GatedCommunityApi -Method DELETE -Path ($cameraPath+'/calibration')
 Write-Output 'Prior synthetic replay drawing withdrawn; camera and stream retained.'
 return
}
if($ApproveBaseline){
 $current=Invoke-GatedCommunityApi -Path '/web-api/sites/aluva-ekm/operator-facts'
 if($current.data.status -ceq 'configured'){throw 'An approved baseline already exists; inspect it instead of replacing it.'}
 $approval=@{expectedConfigurationRevision=$current.data.configurationRevision;expectedTimePolicyVersion=$current.data.timePolicyVersion;directAreas=@();boundarySets=@(@{
   id='site:aluva-ekm';label='Site occupancy';assignments=@(@{cameraId=$registryId;boundaryId=$boundaryId});
   completeExteriorCoverage=$true;nonOverlapping=$true;openingBaseline=@{value=10;asOf=[DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')}
 })}
 if(-not $Execute){$approval | ConvertTo-Json -Depth 15;return}
 $result=Invoke-GatedCommunityApi -Method PUT -Path '/web-api/sites/aluva-ekm/operator-facts' -Body $approval
 if($result.data.status -cne 'configured' -or $result.data.tenantId -cne 'gated-community'){throw 'Opening baseline was not confirmed.'}
 $result | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath ($StatePath+'.approval.json') -Encoding UTF8
 Write-Output 'Labelled demo opening count 10 approved through genuine admin session.'
 return
}
if(-not $Execute){[pscustomobject]@{tenantId='gated-community';siteId='aluva-ekm';registryId=$registryId;boundaryId=$boundaryId;areaId=$areaId;mode='prepare';writes=0;purpose='SYNTHETIC DASHBOARD DEMO; simulated entrance coverage only'} | ConvertTo-Json;return}
function Save-State($State){[IO.File]::WriteAllText([IO.Path]::GetFullPath($StatePath),($State | ConvertTo-Json -Depth 30),[Text.UTF8Encoding]::new($false))}
if(Test-Path -LiteralPath $StatePath){$state=Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json}
else{$state=[pscustomobject]@{tenantId='gated-community';siteId='aluva-ekm';registryId=$registryId;publishRequestId=[guid]::NewGuid().ToString();frame=$null;draft=$null;publication=$null};Save-State $state}
if($state.tenantId -cne 'gated-community' -or $state.registryId -cne $registryId){throw 'Saved state scope refused.'}
if($state.publication){Write-Output 'Saved demo publication exists; no duplicate publication attempted.';return}
if($existing.data.published -and @($existing.data.published.entranceLines | Where-Object {$_.id -ceq $boundaryId}).Count -ne 1){throw 'Floor Entrance has another published configuration; refusing overwrite.'}
if(-not $state.draft -and $existing.data.draft){throw 'Floor Entrance has a pre-existing draft; refusing overwrite.'}
if(-not $state.frame){
 Add-Type -AssemblyName System.Drawing
 $bitmap=New-Object Drawing.Bitmap(640,360)
 $graphics=[Drawing.Graphics]::FromImage($bitmap)
 $memory=New-Object IO.MemoryStream
 try{
  $graphics.Clear([Drawing.Color]::FromArgb(20,35,60))
  $graphics.DrawString('SYNTHETIC DASHBOARD DEMO',[Drawing.SystemFonts]::DefaultFont,[Drawing.Brushes]::White,20,20)
  $bitmap.Save($memory,[Drawing.Imaging.ImageFormat]::Png)
  $frameInput=@{streamVariant='sd';width=640;height=360;rotationDegrees=0;mirrored=$false;capturedAt=[DateTime]::UtcNow.ToString('o');mimeType='image/png';imageBase64=[Convert]::ToBase64String($memory.ToArray())}
  $reply=Invoke-GatedCommunityApi -Method POST -Path ($cameraPath+'/calibration-frame') -Body $frameInput
  $state.frame=$reply.data;Save-State $state
 }finally{$graphics.Dispose();$bitmap.Dispose();$memory.Dispose()}
}
if(-not $state.draft){
 $frame=$state.frame
 $draft=@{schemaVersion='1';expectedDraftUpdatedAt=$null;frame=@{sourceFrameId=$frame.frameId;frameHash=$frame.frameHash;streamVariant='sd';width=640;height=360;rotationDegrees=0;mirrored=$false;capturedAt=$frame.capturedAt};
 entranceLines=@(@{id=$boundaryId;name='SYNTHETIC DASHBOARD DEMO entrance';enabled=$true;lineType='entrance';enterFrom='top';isMallEntry=$true;isFloorEntry=$false;isStallEntry=$false;isPassage=$false;measurementTarget=@{floorId=$floorId;zoneId=$zoneId};points=@(@{x=0.1;y=0.5},@{x=0.9;y=0.5});rule=@{ruleId='gated-dashboard-demo-crossing';intent='entry_line';objectClass='person';countBehavior='count_net'}});
 perimeterPolygons=@(@{id=$areaId;name='SYNTHETIC DASHBOARD DEMO people';enabled=$true;areaType='generic_zone';isStall=$false;isCommonArea=$true;measurementTarget=@{floorId=$floorId;zoneId=$zoneId};points=@(@{x=0.1;y=0.1},@{x=0.9;y=0.1},@{x=0.9;y=0.9},@{x=0.1;y=0.9});rule=@{ruleId='gated-dashboard-demo-count';intent='count_zone';objectClass='person';countBehavior='count_latest'}});
 ignoreRegions=@();validationErrors=@()}
 $reply=Invoke-GatedCommunityApi -Method PUT -Path ($cameraPath+'/calibration') -Body $draft
 $state.draft=$reply.data;Save-State $state
}
$published=Invoke-GatedCommunityApi -Method POST -Path ($cameraPath+'/calibration/publish') -Body @{expectedDraftUpdatedAt=$state.draft.audit.updatedAt;publishRequestId=$state.publishRequestId;changeReason='Human-authorized synthetic dashboard demo; no physical-camera measurement claim'}
$state.publication=$published.data;Save-State $state
Write-Output ('Demo configuration published: '+$registryId+' version '+$published.data.calibrationVersion)
