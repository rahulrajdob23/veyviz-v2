param([string]$CredentialPath='C:\secure\Credentials\staging-creds.txt',[switch]$Execute)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Connect-GatedCommunity.ps1')
$null=Connect-GatedCommunity -CredentialPath $CredentialPath
$path='/web-api/topology/cameras/kgf-studio-cam-05'
$calibration=Invoke-GatedCommunityApi -Path ($path+'/calibration')
if($calibration.data.published.calibrationVersion -ne 1 -or $calibration.data.published.perimeterPolygons[0].id -cne 'gated-dashboard-demo-area'){throw 'Demo publication changed.'}
$bindings=Invoke-GatedCommunityApi -Path ($path+'/measurement-bindings?calibrationVersion=1')
$existing=@($bindings.data | Where-Object {$_.measurementBindingId -ceq 'gated-dashboard-demo-occupancy'})
if($existing.Count){Write-Output 'Existing demo binding retained; inspect its projection.'}
else{
 $body=@{measurementBindingId='gated-dashboard-demo-occupancy';calibrationVersion=1;geometryId='gated-dashboard-demo-area';measurementKind='occupancy';intent='count_zone';objectClass='person';requiredCapabilities=@();currentAnalyticsEnabled=$true;historyAnalyticsEnabled=$true;siteOccupancyContribution=$false;freshnessThresholdSeconds=30;enabled=$true}
 if(-not $Execute){$body | ConvertTo-Json -Depth 10;return}
 $null=Invoke-GatedCommunityApi -Method POST -Path ($path+'/drawing-geometry') -Body @{calibrationVersion=1;geometryId='gated-dashboard-demo-area'}
 $result=Invoke-GatedCommunityApi -Method POST -Path ($path+'/measurement-bindings') -Body $body
 if($result.data.measurementBindingId -cne 'gated-dashboard-demo-occupancy'){throw 'Binding identity not confirmed.'}
}
$projection=Invoke-GatedCommunityApi -Path ($path+'/measurement-config-projection?calibrationVersion=1')
$destination=Join-Path $PSScriptRoot '..\..\..\artifacts\gated-community-demo-20261029\floor-entrance-measurement-projection.json'
[IO.File]::WriteAllText([IO.Path]::GetFullPath($destination),($projection | ConvertTo-Json -Depth 35),[Text.UTF8Encoding]::new($false))
[pscustomobject]@{registryId=$projection.data.registryId;calibrationVersion=$projection.data.calibrationVersion;projectionSeq=$projection.data.projectionSeq;bindingCount=@($projection.data.bindings).Count;ruleCount=@($projection.data.rules).Count;source='SYNTHETIC DASHBOARD DEMO'} | ConvertTo-Json
