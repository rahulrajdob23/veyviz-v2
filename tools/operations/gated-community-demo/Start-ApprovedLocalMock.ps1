param([string]$PrivateRoot='C:/secure/veyviz-gated-local-mock-20261029',[switch]$RecoverApprovedBaseline)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Connect-GatedCommunity.ps1')
$root=[IO.Path]::GetFullPath($PrivateRoot)
if(-not $root.StartsWith('C:\secure\',[StringComparison]::OrdinalIgnoreCase)){throw 'Protected directory required.'}
$configPath=Join-Path $root 'local-mock.json'
$config=Get-Content -LiteralPath $configPath -Raw|ConvertFrom-Json
if($config.tenantId -cne 'gated-community' -or $config.registryId -cne 'kgf-studio-cam-05' -or -not [IO.File]::Exists($config.projectionPath)){throw 'Prepared source scope missing.'}
if([IO.File]::Exists($config.statePath)){throw 'Durable publisher state exists; resume using Start-LocalMockPublisher.ps1 without replacing the approved baseline.'}
$null=Connect-GatedCommunity
$current=(Invoke-GatedCommunityApi -Path '/web-api/sites/aluva-ekm/operator-facts').data
if($current.status -cne 'configured' -or @($current.boundarySets).Count -ne 1 -or @($current.directAreas).Count -ne 0){throw 'Existing site approval changed.'}
$boundary=$current.boundarySets[0]
if($boundary.id -cne 'site:aluva-ekm' -or @($boundary.assignments).Count -ne 1 -or $boundary.assignments[0].cameraId -cne 'kgf-studio-cam-05' -or $boundary.assignments[0].boundaryId -cne 'gated-dashboard-demo-door'){throw 'Approved exterior scope changed.'}
if($RecoverApprovedBaseline){
  $approved=$current
  $approvedAt=([DateTime]$boundary.openingBaseline.asOf).ToUniversalTime()
  if($current.configurationRevision -ne 2 -or $boundary.openingBaseline.value -ne 10 -or ([DateTime]::UtcNow-$approvedAt).TotalSeconds -gt 300 -or $config.startAt){throw 'Exact recent approved baseline cannot be recovered.'}
  $start=$approvedAt.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
}else{
$start=[DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
$boundary.openingBaseline=@{value=10;asOf=$start}
$body=@{expectedConfigurationRevision=$current.configurationRevision;expectedTimePolicyVersion=$current.timePolicyVersion;directAreas=@();boundarySets=@($boundary)}
$approved=(Invoke-GatedCommunityApi -Method PUT -Path '/web-api/sites/aluva-ekm/operator-facts' -Body $body).data
if($approved.configurationRevision -le $current.configurationRevision -or ([DateTime]$approved.boundarySets[0].openingBaseline.asOf).ToUniversalTime() -ne ([DateTime]$start).ToUniversalTime()){throw 'New simulated opening observation not confirmed.'}
}
$config.startAt=$start;$config.openingBalance=10
[IO.File]::WriteAllText($configPath,($config|ConvertTo-Json -Depth 12),[Text.UTF8Encoding]::new($false))
@{simulated=$true;physicalCameraMeasurements=$false;asOf=$start;value=10;configurationRevision=$approved.configurationRevision}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $root 'simulated-baseline.json') -Encoding utf8
$env:VEYVIZ_MOCK_IOREDIS_MODULE='E:/vw/veyviz-mobile-app-v2/node_modules/.pnpm/ioredis@5.8.2/node_modules/ioredis'
& (Join-Path $PSScriptRoot 'Start-LocalMockPublisher.ps1') -ConfigPath $configPath
