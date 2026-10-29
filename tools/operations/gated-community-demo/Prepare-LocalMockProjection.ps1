param([string]$PrivateRoot='C:/secure/veyviz-gated-local-mock-20261029',[switch]$Execute)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Connect-GatedCommunity.ps1')
$null=Connect-GatedCommunity
$camera='/web-api/topology/cameras/kgf-studio-cam-05'
$projection=(Invoke-GatedCommunityApi -Path ($camera+'/measurement-config-projection?calibrationVersion=1')).data
if($projection.tenantId -cne 'gated-community' -or $projection.siteId -cne 'aluva-ekm' -or $projection.cameraId -cne 'cam-05' -or @($projection.bindings).Count -ne 1 -or @($projection.rules).Count){throw 'Existing count-only source configuration changed.'}
$binding=$projection.bindings[0]
if($binding.measurementBindingId -cne 'gated-dashboard-demo-occupancy' -or $binding.geometryId -cne 'gated-dashboard-demo-area' -or -not $binding.enabled){throw 'Expected existing demo binding missing.'}
$root=[IO.Path]::GetFullPath($PrivateRoot)
if(-not $root.StartsWith('C:\secure\',[StringComparison]::OrdinalIgnoreCase)){throw 'Protected directory required.'}
$marker=Join-Path $root 'projection-handover.json'
if(-not [IO.File]::Exists($marker)){
  if(-not $Execute){@{beforeProjectionSeq=$projection.projectionSeq;action='Revise existing binding for explicitly simulated publisher handover';writes=0}|ConvertTo-Json;return}
  $body=@{measurementBindingId=$binding.measurementBindingId;baseRevisionId=$binding.bindingRevisionId;calibrationVersion=1;geometryId=$binding.geometryId;measurementKind=$binding.measurementKind;intent=$binding.intent;objectClass=$binding.objectClass;requiredCapabilities=@($binding.requiredCapabilities);currentAnalyticsEnabled=$binding.currentAnalyticsEnabled;historyAnalyticsEnabled=$binding.historyAnalyticsEnabled;siteOccupancyContribution=$binding.siteOccupancyContribution;freshnessThresholdSeconds=$binding.freshnessThresholdSeconds;enabled=$binding.enabled}
  $changed=Invoke-GatedCommunityApi -Method POST -Path ($camera+'/measurement-bindings') -Body $body
  $next=(Invoke-GatedCommunityApi -Path ($camera+'/measurement-config-projection?calibrationVersion=1')).data
  if($next.projectionSeq -le $projection.projectionSeq -or $next.bindings[0].bindingRevisionId -cne $changed.data.bindingRevisionId){throw 'Source handover revision not confirmed.'}
  @{before=$projection.projectionSeq;after=$next.projectionSeq;bindingRevisionId=$changed.data.bindingRevisionId;simulated=$true}|ConvertTo-Json|Set-Content -LiteralPath $marker -Encoding utf8
  $projection=$next
}else{
  $prior=Get-Content -LiteralPath $marker -Raw|ConvertFrom-Json
  if($projection.projectionSeq -ne $prior.after -or $binding.bindingRevisionId -cne $prior.bindingRevisionId){throw 'Configuration changed after handover; inspect before continuing.'}
}
[IO.File]::WriteAllText((Join-Path $root 'projection.json'),($projection|ConvertTo-Json -Depth 35),[Text.UTF8Encoding]::new($false))
@{kind='local-mock-projection-ready';registryId=$projection.registryId;projectionSeq=$projection.projectionSeq;simulated=$true;feedStarted=$false}|ConvertTo-Json -Compress
