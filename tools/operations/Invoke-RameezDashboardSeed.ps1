#requires -Version 5.1
<#
.SYNOPSIS
Inspect Rameez's real counting owners or submit an explicitly selected demo seed to Cloud Build.
.EXAMPLE
.\tools\operations\Invoke-RameezDashboardSeed.ps1
.EXAMPLE
.\tools\operations\Invoke-RameezDashboardSeed.ps1 -Execute -PlanPath .\artifacts\rameez-dashboard\seed-plan.json
.NOTES
Requires existing gcloud authentication with staging Cloud Build/cluster access. No local Node,
Python, database or Docker needed. Does not activate runtime config or create human approvals.
#>
[CmdletBinding()]
param(
    [switch]$Execute,
    [string]$PlanPath,
    [string]$OutputDirectory,
    [switch]$PrepareOnly
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$project = 'veyviz-staging'
$region = 'asia-south1'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
if (-not $OutputDirectory) {
    $OutputDirectory = Join-Path $repoRoot ('artifacts\rameez-dashboard\' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ'))
}
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw 'Choose a new OutputDirectory; prior receipts must remain intact.' }
[IO.Directory]::CreateDirectory($output) | Out-Null
$utf8 = New-Object Text.UTF8Encoding($false)
function Write-JsonFile([string]$Path, $Value) {
    [IO.File]::WriteAllText($Path, ($Value | ConvertTo-Json -Depth 30), $utf8)
}
function Encode-File([string]$Path) {
    return [Convert]::ToBase64String([IO.File]::ReadAllBytes($Path))
}
$options = @{ execute = [bool]$Execute }
if ($Execute) {
    if (-not $PlanPath) { throw '-Execute requires the seed-plan.json from a successful ready inspection.' }
    $options.plan = Get-Content -LiteralPath $PlanPath -Raw | ConvertFrom-Json
    if ($options.plan.tenantId -cne 'rameez-supermarket' -or $options.plan.siteId -cne 'Supermarket-UK') {
        throw 'Plan must target rameez-supermarket / Supermarket-UK.'
    }
} elseif ($PlanPath) { throw 'Use PlanPath only with Execute.' }
$source = Encode-File (Join-Path $PSScriptRoot 'rameez-dashboard-seed.cjs')
$tests = Encode-File (Join-Path $PSScriptRoot 'rameez-dashboard-seed.test.cjs')
$options64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($options | ConvertTo-Json -Depth 20 -Compress)))
$selfCheck = @'
const fs=require('node:fs'),cp=require('node:child_process');
for(const [name,key] of [['rameez-dashboard-seed.cjs','SEED_SOURCE'],['rameez-dashboard-seed.test.cjs','SEED_TESTS']])
  fs.writeFileSync('/workspace/'+name,Buffer.from(process.env[key],'base64'));
const result=cp.spawnSync(process.execPath,['--test','/workspace/rameez-dashboard-seed.test.cjs'],{stdio:'inherit'});
process.exit(result.status===null?1:result.status);
'@
$cloud = @'
set -euo pipefail
gcloud container clusters get-credentials veyviz-staging-gke-asia-south1 --location=asia-south1-b --project=veyviz-staging --quiet
kubectl -n veyviz-staging rollout status deployment/analytics-service --timeout=60s
kubectl -n veyviz-staging get deployment analytics-service -o 'custom-columns=UID:.metadata.uid,IMAGE:.spec.template.spec.containers[0].image'
kubectl -n veyviz-staging exec deploy/analytics-service -c analytics-service -- node -e 'require("node:vm").runInThisContext(Buffer.from(process.argv.slice(3).join(""),"base64").toString())' -- --cloud "$@"
'@
$cloudArguments = @('-ceu', $cloud.Replace('$', '$$'), 'seed-inputs', $options64)
for ($offset = 0; $offset -lt $source.Length; $offset += 9000) {
    $cloudArguments += $source.Substring($offset, [Math]::Min(9000, $source.Length - $offset))
}
$request = @{
    serviceAccount = 'projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'
    timeout = '600s'
    options = @{ logging = 'CLOUD_LOGGING_ONLY' }
    tags = @('rameez-dashboard-demo', $(if ($Execute) { 'explicit-seed' } else { 'readonly-inspection' }))
    steps = @(
        @{ id = 'seed-contract-self-check'; name = 'node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32'
           entrypoint = 'node'; env = @("SEED_SOURCE=$source", "SEED_TESTS=$tests"); args = @('-e', $selfCheck) },
        @{ id = 'rameez-live-owner'; name = 'gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae'
           entrypoint = 'bash'; args = $cloudArguments }
    )
}
$configPath = Join-Path $output 'cloudbuild.json'
Write-JsonFile $configPath $request
Write-Host "Target: rameez-supermarket / Supermarket-UK on veyviz-staging."
Write-Host $(if ($Execute) { 'Mode: EXECUTE SYNTHETIC DATA. Analytics and Reports may include these samples.' } else { 'Mode: read-only inspection. No seed writes.' })
Write-Host "Prepared request: $configPath"
if ($PrepareOnly) { return }
$gcloud = (Get-Command gcloud -ErrorAction Stop).Source
$submitted = & $gcloud builds submit --no-source --project=$project --region=$region --config=$configPath --async '--format=value(id)'
if ($LASTEXITCODE -ne 0) { throw 'Cloud submission failed. No automatic retry; inspect outcome before resubmitting.' }
$buildId = ($submitted -join '').Trim()
if ($buildId -notmatch '^[a-f0-9-]{36}$') { throw "Cloud returned no valid build ID. Check Cloud Build before another submission. Receipts: $output" }
Write-JsonFile (Join-Path $output 'submission.json') @{ buildId = $buildId; project = $project; region = $region; execute = [bool]$Execute }
$url = "https://console.cloud.google.com/cloud-build/builds;region=$region/${buildId}?project=$project"
Write-Host "Cloud job: $url"
$deadline = [DateTime]::UtcNow.AddMinutes(15)
do {
    $status = ((& $gcloud builds describe $buildId --project=$project --region=$region '--format=value(status)') -join '').Trim()
    if ($LASTEXITCODE -ne 0) { throw "Status check failed. Job may still run: $url" }
    if ($status -notin @('QUEUED', 'WORKING', 'PENDING')) { break }
    if ([DateTime]::UtcNow -gt $deadline) { throw "Local wait ended; job may still run. Check $url before retrying." }
    Start-Sleep -Seconds 10
} while ($true)
$terminal = & $gcloud builds describe $buildId --project=$project --region=$region --format=json
if ($LASTEXITCODE -ne 0) { throw "Could not retain terminal metadata. Check $url" }
[IO.File]::WriteAllText((Join-Path $output 'build.json'), ($terminal -join [Environment]::NewLine), $utf8)
$logs = & $gcloud builds log $buildId --project=$project --region=$region
if ($LASTEXITCODE -ne 0) { throw "Could not read logs. Check $url" }
[IO.File]::WriteAllText((Join-Path $output 'cloud.log'), ($logs -join [Environment]::NewLine), $utf8)
$results = @($logs | ForEach-Object {
    if ($_ -match '(\{"kind":"rameez-dashboard-seed[^\r\n]+)$') { $Matches[1] | ConvertFrom-Json }
})
if ($results.Count) {
    $result = $results[-1]
    Write-JsonFile (Join-Path $output 'result.json') $result
    $result | ConvertTo-Json -Depth 20 | Write-Host
    if ($result.kind -eq 'rameez-dashboard-seed-v1' -and -not $Execute -and $result.ready -and $null -ne $result.suggestedPlan) {
        Write-JsonFile (Join-Path $output 'seed-plan.json') $result.suggestedPlan
        Write-Host "Seed plan: $(Join-Path $output 'seed-plan.json'). Keep this file unchanged for retries."
    }
}
if ($status -ne 'SUCCESS') { throw "Cloud job ended $status. Preserve receipts in $output; do not retry with a new plan after partial writes." }
if (-not $results.Count) { throw "Cloud job returned no seed receipt. Inspect $url" }
if ($Execute -and -not $result.chartHistoryVerified) { throw 'Cloud success did not prove dashboard history.' }
Write-Host "Receipts saved: $output"
