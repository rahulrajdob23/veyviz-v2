param([string]$CredentialPath='C:\secure\Credentials\staging-creds.txt',[switch]$Execute)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Connect-GatedCommunity.ps1')
$null=Connect-GatedCommunity -CredentialPath $CredentialPath
$path='/web-api/topology/cameras/kgf-studio-cam-05/calibration'
$current=Invoke-GatedCommunityApi -Path $path
$published=$current.data.published
if(-not $published -or @($published.entranceLines).Count -ne 1 -or $published.entranceLines[0].id -cne 'gated-dashboard-demo-door' -or @($published.perimeterPolygons).Count -ne 1 -or $published.perimeterPolygons[0].id -cne 'gated-dashboard-demo-area'){throw 'Floor Entrance contains another configuration; refusing replacement.'}
if($published.PSObject.Properties['drawingRuleSet']){
 if(@($published.drawingRuleSet.bindings).Count -eq 1 -and $published.drawingRuleSet.bindings[0].measurementBindingId -ceq 'gated-dashboard-demo-occupancy' -and @($published.drawingRuleSet.rules).Count -eq 0){Write-Output 'Demo analytics binding already published.';return}
 throw 'Another canonical rule set exists; refusing replacement.'
}
if(-not $current.data.canonicalRuntimeCapabilities.available){throw 'Canonical analytics unavailable.'}
$draft=@{schemaVersion='1';frame=$published.frame;entranceLines=$published.entranceLines;perimeterPolygons=$published.perimeterPolygons;ignoreRegions=@();validationErrors=@();expectedDraftUpdatedAt=$current.data.draft.audit.updatedAt;
 drawingRuleSet=@{schemaVersion='2';bindings=@(@{measurementBindingId='gated-dashboard-demo-occupancy';geometryId='gated-dashboard-demo-area';measurementKind='occupancy';intent='count_zone';objectClass='person';requiredCapabilities=@();currentAnalyticsEnabled=$true;historyAnalyticsEnabled=$true;siteOccupancyContribution=$false;freshnessThresholdSeconds=30;enabled=$true});rules=@()}}
if(-not $Execute){$draft | ConvertTo-Json -Depth 25;return}
$saved=Invoke-GatedCommunityApi -Method PUT -Path $path -Body $draft
$request=@{expectedDraftUpdatedAt=$saved.data.audit.updatedAt;publishRequestId=[guid]::NewGuid().ToString();changeReason='Enable current and historical synthetic demo occupancy; no incident rules'}
$statePath=Join-Path $PSScriptRoot '..\..\..\artifacts\gated-community-demo-20261029\floor-entrance-analytics-publication.json'
[IO.File]::WriteAllText([IO.Path]::GetFullPath($statePath),($request | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
$result=Invoke-GatedCommunityApi -Method POST -Path ($path+'/publish') -Body $request
[IO.File]::WriteAllText([IO.Path]::GetFullPath($statePath+'.result.json'),($result | ConvertTo-Json -Depth 40),[Text.UTF8Encoding]::new($false))
Write-Output ('Floor Entrance demo analytics binding published, calibration '+$result.data.calibrationVersion)
