$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Connect-GatedCommunity.ps1')
$null=Connect-GatedCommunity -CredentialPath 'C:\secure\Credentials\staging-creds.txt'
$reply=Invoke-GatedCommunityApi -Path '/web-api/topology/cameras/kgf-studio-cam-05/ai-rule-criteria?calibrationVersion=1'
$rows=@($reply.data | Where-Object {$_.ruleId -ceq 'gated-dashboard-demo-count' -and $_.geometryId -ceq 'gated-dashboard-demo-area'})
$rows | ConvertTo-Json -Depth 22 | Set-Content -LiteralPath (Join-Path $PSScriptRoot '../../../artifacts/gated-community-demo-20261029/legacy-count-criteria.readback.json') -Encoding UTF8
$rows | Select-Object ruleId,geometryId,criteriaRevisionId,active,enabled | ConvertTo-Json
