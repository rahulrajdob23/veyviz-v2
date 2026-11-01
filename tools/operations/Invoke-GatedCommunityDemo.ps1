# Local controller; product execution stays in Cloud Build against veyviz-staging.
[CmdletBinding(DefaultParameterSetName='Inspect')]
param(
 [Parameter(ParameterSetName='Start',Mandatory)][switch]$Start,
 [Parameter(ParameterSetName='Stop',Mandatory)][switch]$Stop,
 [Parameter(ParameterSetName='Status',Mandatory)][switch]$Status,
 [Parameter(ParameterSetName='Stop',Mandatory)][Parameter(ParameterSetName='Status',Mandatory)][ValidatePattern('^[a-f0-9-]{36}$')][string]$BuildId,
 [Parameter(ParameterSetName='Start')][ValidateRange(1,480)][int]$DurationMinutes=60,
 [Parameter(ParameterSetName='Start')][ValidateRange(10,15)][int]$IntervalSeconds=10,
 [Parameter(ParameterSetName='Start')][switch]$Wait,
 [Parameter(ParameterSetName='Start')][switch]$AnalyticsOnly,
 [Parameter(ParameterSetName='Inspect')][string]$CredentialPath='C:\secure\Credentials\staging-creds.txt'
)
$ErrorActionPreference='Stop'
$scripts=Join-Path $PSScriptRoot 'gated-community-demo'
switch($PSCmdlet.ParameterSetName){
 'Inspect' { & (Join-Path $scripts 'Read-GatedCommunity.ps1') -CredentialPath $CredentialPath }
 'Start' { & (Join-Path $scripts 'Invoke-GatedCloud.ps1') -Mode Feed -DurationMinutes $DurationMinutes -IntervalSeconds $IntervalSeconds -Wait:$Wait -AnalyticsOnly:$AnalyticsOnly }
 'Stop' { & gcloud builds cancel $BuildId --project=veyviz-staging --region=asia-south1 --quiet --format='value(status)';if($LASTEXITCODE){throw 'Cloud stop request failed.'};Write-Output 'Stop requested. Feed ends when Cloud controller closes or its heartbeat expires (20 seconds).' }
 'Status' { & gcloud builds describe $BuildId --project=veyviz-staging --region=asia-south1 --format='value(status)';if($LASTEXITCODE){throw 'Cloud status unavailable.'} }
}
