param([string]$CredentialPath='C:\secure\Credentials\staging-creds.txt')
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Connect-GatedCommunity.ps1')
$session = Connect-GatedCommunity -CredentialPath $CredentialPath
$registry = Invoke-GatedCommunityApi -Path '/web-api/cameras/registry'
$counting = Invoke-GatedCommunityApi -Path '/web-api/sites/aluva-ekm/operator-facts'
$calibration=Invoke-GatedCommunityApi -Path '/web-api/topology/cameras/kgf-studio-cam-05/calibration'
[pscustomobject]@{tenantId='gated-community';siteId='aluva-ekm';camera='Floor Entrance';registryId='kgf-studio-cam-05';capabilities=$calibration.data.canonicalRuntimeCapabilities;publication=$calibration.data.published.calibrationVersion;counting=$counting;writes=0} | ConvertTo-Json -Depth 12
