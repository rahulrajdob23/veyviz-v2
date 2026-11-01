$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Connect-GatedCommunity.ps1')
$null=Connect-GatedCommunity -CredentialPath 'C:\secure\Credentials\staging-creds.txt'
$body=@{calibrationVersion=1;geometryId='gated-dashboard-demo-area';ruleId='gated-dashboard-demo-count';ruleName='SYNTHETIC DASHBOARD DEMO people';criteriaRevisionId=('criteria_'+[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()+'_'+[guid]::NewGuid().ToString());criteriaHash=('sha256:'+('0'*64));active=$true;enabled=$false;severity='low';schedule=@{mode='always_active';timezone='Asia/Kolkata'};contributesToOccupancy=$false;contributesToAnalytics=$true;objectClass='person';intent='count_zone';countBehavior='count_latest'}
$requestPath=Join-Path $PSScriptRoot '../../../artifacts/gated-community-demo-20261029/legacy-count-criteria.request.json'
if(Test-Path -LiteralPath $requestPath){$body=Get-Content -LiteralPath $requestPath -Raw | ConvertFrom-Json}
else{$body | ConvertTo-Json -Depth 15 | Set-Content -LiteralPath $requestPath -Encoding UTF8}
$reply=Invoke-GatedCommunityApi -Method POST -Path '/web-api/topology/cameras/kgf-studio-cam-05/ai-rule-criteria' -Body $body
$reply | ConvertTo-Json -Depth 25 | Set-Content -LiteralPath (Join-Path $PSScriptRoot '../../../artifacts/gated-community-demo-20261029/legacy-count-criteria.actual.json') -Encoding UTF8
Write-Output 'Labelled demo count criteria created; alert evaluation disabled.'
