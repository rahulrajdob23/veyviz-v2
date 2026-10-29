param([Parameter(Mandatory)][string]$InputManifestPath,[Parameter(Mandatory)][string]$InputManifestSha256)
$ErrorActionPreference='Stop'
Set-StrictMode -Version 2
if ([IO.Path]::DirectorySeparatorChar -ne '/') { throw 'Cloud Runtime requires Linux.' }
if (-not $env:BUILD_ID -or -not $env:PROJECT_ID -or $env:PROJECT_ID -cne 'veyviz-staging') { throw 'Exact Cloud Build staging identity is required.' }
function Hash([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
function Read-Pin($Pin) {
 if ($Pin.sha256 -cnotmatch '^[a-f0-9]{64}$' -or (Hash $Pin.path) -cne $Pin.sha256) { throw 'Cloud Runtime input pin changed.' }
 Get-Content -LiteralPath $Pin.path -Raw | ConvertFrom-Json -DateKind String
}
function Write-New([string]$Path,$Document) {
 $stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try {$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Document|ConvertTo-Json -Depth 40)+"`n");$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
 [IO.File]::SetUnixFileMode($Path,[IO.UnixFileMode]384)
}
function Copy-CloudOriginalRun($Pin,[string]$RunId,[string]$RunDirectory) {
 if($RunId-cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'){throw 'Issued run identity refused.'}
 $original=Read-Pin $Pin
 if($original.runId-cne$RunId){throw 'Original run identity differs from issuance.'}
 $bytes=[IO.File]::ReadAllBytes($Pin.path)
 if([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()-cne$Pin.sha256){throw 'Original run bytes changed before seeding.'}
 [IO.Directory]::CreateDirectory($RunDirectory)|Out-Null
 [IO.File]::SetUnixFileMode($RunDirectory,[IO.UnixFileMode]448)
 $destination=Join-Path $RunDirectory 'release-run.json'
 $stream=[IO.File]::Open($destination,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
 [IO.File]::SetUnixFileMode($destination,[IO.UnixFileMode]384)
 if((Hash $destination)-cne$Pin.sha256){throw 'Seeded original run bytes changed.'}
}
if ($InputManifestSha256 -cnotmatch '^[a-f0-9]{64}$' -or (Hash $InputManifestPath) -cne $InputManifestSha256) { throw 'Cloud Runtime manifest changed.' }
$manifest=Get-Content -LiteralPath $InputManifestPath -Raw | ConvertFrom-Json -DateKind String
if ($manifest.kind -cne 'canonical-cloud-runtime-input-v1' -or $manifest.project -cne 'veyviz-staging' -or $manifest.hardDeadlineUtc -cne $env:HARD_DEADLINE_UTC) { throw 'Cloud Runtime manifest target or original deadline changed.' }
$repo=(Resolve-Path '/workspace').Path
$source=(& git -C $repo rev-parse HEAD).Trim()
if ($LASTEXITCODE -or $source -cne $manifest.executorCommit -or (& git -C $repo rev-parse '@{upstream}').Trim() -cne $source -or (& git -C $repo status --porcelain --untracked-files=all)) { throw 'Published clean Cloud source changed.' }
foreach($name in @('GOOGLE_APPLICATION_CREDENTIALS','CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE')) {if([Environment]::GetEnvironmentVariable($name)){throw 'Cloud Runtime uses inherited service-account ADC only.'}}
$account=(Invoke-RestMethod -Uri 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email' -Headers @{'Metadata-Flavor'='Google'} -TimeoutSec 15).Trim()
if($account-cne'veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'){throw 'Actual Cloud runtime ADC identity changed.'}
$boundaryRoot='/run/veyviz-private';[IO.Directory]::CreateDirectory($boundaryRoot)|Out-Null;[IO.File]::SetUnixFileMode($boundaryRoot,[IO.UnixFileMode]448)
$assetRoot='/run/veyviz-private/inputs';[IO.Directory]::CreateDirectory($assetRoot)|Out-Null;[IO.File]::SetUnixFileMode($assetRoot,[IO.UnixFileMode]448)
foreach($asset in $manifest.inputAssets) {
 if ($asset.path -cnotmatch '^/run/veyviz-private/inputs/[A-Za-z0-9._/-]+$' -or $asset.path.Contains('..') -or $asset.sha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'Cloud Runtime asset transport scope refused.' }
 if ($asset.uri -cnotmatch '^gs://veyviz-staging-release-evidence/[A-Za-z0-9._/-]+$') {
  $componentTemplate=$manifest.issuanceInputs.componentSelection
  if ($componentTemplate.path -cnotmatch '^/run/veyviz-private/inputs/[A-Za-z0-9._/-]+$' -or $componentTemplate.path.Contains('..') -or $componentTemplate.sha256 -cnotmatch '^[a-f0-9]{64}$' -or -not(Test-Path -LiteralPath $componentTemplate.path)) { throw 'Retained transport requires its SHA-pinned component template to be staged first.' }
  & node ($repo+'/tools/deploy/retained-baseline-origins.mjs') --authorize-transport $componentTemplate.path $componentTemplate.sha256 $asset.uri $asset.sha256 $asset.path | Out-Null
  if($LASTEXITCODE){throw 'Closed retained archive transport refused.'}
 }
 $parent=[IO.Path]::GetDirectoryName($asset.path);[IO.Directory]::CreateDirectory($parent)|Out-Null;[IO.File]::SetUnixFileMode($parent,[IO.UnixFileMode]448)
 if(Test-Path -LiteralPath $asset.path){throw 'Immutable Cloud asset already exists.'}
 & gcloud storage cp $asset.uri $asset.path --quiet
 if($LASTEXITCODE-or(Hash $asset.path)-cne$asset.sha256){throw 'Cloud Runtime asset bytes changed.'}
 [IO.File]::SetUnixFileMode($asset.path,[IO.UnixFileMode]384)
}
$env:VEYVIZ_CLOUD_EXECUTOR_COMMIT=$source
$env:VEYVIZ_CLOUD_HISTORICAL_MAP_PATH=$manifest.historicalTransport.path
$env:VEYVIZ_CLOUD_HISTORICAL_MAP_SHA256=$manifest.historicalTransport.sha256
if($env:VEYVIZ_CLOUD_HISTORICAL_MAP_PATH-cnotmatch '^/run/veyviz-private/inputs/[A-Za-z0-9._-]+$'-or(Hash $env:VEYVIZ_CLOUD_HISTORICAL_MAP_PATH)-cne$env:VEYVIZ_CLOUD_HISTORICAL_MAP_SHA256){throw 'Exact private historical transport map required.'}
$qualified=Read-Pin $manifest.sourceQualification
if ($qualified.status -cne 'SUCCESS' -or $qualified.id -ceq $env:BUILD_ID -or $qualified.source.connectedRepository.revision -cne $source -or $qualified.source.connectedRepository.repository -cne 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2' -or $qualified.serviceAccount -cne 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com' -or $qualified.name -cne ('projects/687844045024/locations/asia-south1/builds/'+$qualified.id)) { throw 'Actual independent exact-source Cloud qualification missing.' }
$budget=$manifest.lease
if ($budget.executorCommit -cne $source -or $budget.hardDeadlineUtc -cne $manifest.hardDeadlineUtc -or $manifest.repositoryRoot -cne $repo -or $manifest.rootReviewed -ne $true) { throw 'Cloud immutable lease bindings or root review changed.' }
$deadline=[DateTimeOffset]::Parse($manifest.hardDeadlineUtc)
$minimumReserveOutput=& node ($repo+'/tools/deploy/narrow-runtime-operation-budget.mjs') --minimum-reserve $InputManifestPath
if($LASTEXITCODE){throw 'Original Cloud Runtime typed operation lease refused.'}
$minimumReserveSeconds=[int]$minimumReserveOutput
if (($deadline-[DateTimeOffset]::UtcNow).TotalSeconds -lt $minimumReserveSeconds) { throw 'Original Cloud Runtime lease lacks its complete effect, rollback and readback reserve.' }
$privateRoot='/run/veyviz-private';$private=Join-Path $privateRoot ('controller-'+$budget.attempt)
if (Test-Path -LiteralPath $private) { throw 'Cloud Runtime controller attempt already consumed.' }
[IO.Directory]::CreateDirectory($privateRoot)|Out-Null;[IO.File]::SetUnixFileMode($privateRoot,[IO.UnixFileMode]448)
[IO.Directory]::CreateDirectory($private)|Out-Null;[IO.File]::SetUnixFileMode($private,[IO.UnixFileMode]448)
$env:KUBECONFIG=Join-Path $private 'staging-controller.kubeconfig.json'
$env:CLOUDSDK_CORE_PROJECT='veyviz-staging';$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS='true'
$captureDirectory=$null;$issuerDirectory=$null;$issued=$null;$script:originalRetentionComplete=$false;$script:originalRetentionStarted=$false
trap {
 if($private-and(Test-Path -LiteralPath $private)){
  foreach($secretFile in @(Get-ChildItem -LiteralPath $private -File|Where-Object{$_.Extension-eq'.value'-or$_.Name-eq'runtime.private.json'})){Remove-Item -LiteralPath $secretFile.FullName -Force}
 }
 Remove-Item Env:KEYCLOAK_ADMIN,Env:KEYCLOAK_ADMIN_PASSWORD -ErrorAction SilentlyContinue
 if($manifest-and$private-and$budget){Save-CloudOriginals}
 throw $_
}
function Save-CloudOriginals {
 if($script:originalRetentionComplete-or$script:originalRetentionStarted){return}
 $script:originalRetentionStarted=$true
 $retention=$manifest.retention
 if($retention.uri-cnotmatch '^gs://veyviz-staging-release-evidence/release-evidence/stg133-20261010-r01/cloud-runtime/[a-f0-9-]{36}/originals\.sealed\.json$'){throw 'Explicit encrypted original evidence destination required.'}
 $roots=@($private)
 if($captureDirectory){$roots+=@($captureDirectory)}
 if($issuerDirectory){$roots+=@($issuerDirectory)}
 if($issued){$roots+=@($repo+'/artifacts/deploy/veyviz-staging-greenfield/'+$issued.runId+'/unsigned-iterations/'+$issued.attempt)}
 $request=Join-Path $private 'seal-request.json';$sealed=Join-Path $private 'originals.sealed.json'
 Write-New $request @{roots=$roots;publicKey=$retention.publicKey;buildId=$env:BUILD_ID;attempt=$budget.attempt}
 & node ($repo+'/tools/deploy/cloud-runtime/seal-runtime-originals.mjs') $request $sealed
 if($LASTEXITCODE){throw 'Cloud original evidence sealing failed; no plaintext upload attempted.'}
 & gcloud storage cp $sealed $retention.uri --if-generation-match=0 --quiet
 if($LASTEXITCODE){throw 'Cloud encrypted original retention failed.'}
 $script:originalRetentionComplete=$true
}
$required=@('veyviz-staging-premium-cell-alerts-aisensy-api-campaign-key','veyviz-staging-premium-cell-alerts-meta-phone-number-id','veyviz-staging-premium-cell-alerts-meta-whatsapp-token','veyviz-staging-premium-cell-alerts-smtp-password','veyviz-staging-premium-cell-keycloak-smtp-password','veyviz-staging-premium-cell-reports-smtp-pass','veyviz-staging-premium-cell-reports-smtp-user','veyviz-staging-premium-cell-tailscale-oauth-client-id','veyviz-staging-premium-cell-tailscale-oauth-client-secret')
$secrets=@{}
foreach($name in $required) {
 $property=$manifest.secretVersions.PSObject.Properties[$name]
 if (!$property -or [string]$property.Value -cnotmatch '^[1-9][0-9]*$') { throw 'Pinned numeric Secret Manager version required.' }
 $path=Join-Path $private ($name+'.value')
 & gcloud secrets versions access ([string]$property.Value) --secret=$name --project=veyviz-staging --out-file=$path --quiet
 if ($LASTEXITCODE) { throw 'Existing Secret Manager version access failed.' }
 [IO.File]::SetUnixFileMode($path,[IO.UnixFileMode]384)
 $value=[IO.File]::ReadAllText($path)
 if (-not $value.Trim()) { throw 'Existing Secret Manager payload is empty.' }
 $secrets[$name]=$value
}
$overrides=[ordered]@{};$versions=[ordered]@{}
foreach($name in $required[0..6]) {$overrides[$name]=$secrets[$name]}
foreach($name in $required) {$versions[$name]=[string]$manifest.secretVersions.PSObject.Properties[$name].Value}
$privateConfig=Join-Path $private 'runtime.private.json'
Write-New $privateConfig @{tailscale=@{clientId=$secrets['veyviz-staging-premium-cell-tailscale-oauth-client-id'];clientSecret=$secrets['veyviz-staging-premium-cell-tailscale-oauth-client-secret']};runtimeSecretValueOverrides=$overrides;runtimeSecretValueOverrideVersions=$versions}
foreach($binding in @(@('usernameResource','KEYCLOAK_ADMIN'),@('passwordResource','KEYCLOAK_ADMIN_PASSWORD'))) {
 $resource=[string]$manifest.captureInputs.credentialSource.PSObject.Properties[$binding[0]].Value
 if($resource-cnotmatch '^projects/veyviz-staging/secrets/[A-Za-z0-9_-]+/versions/latest$'){throw 'Current native owner Secret Manager binding required.'}
 $parts=$resource.Split('/');$valuePath=Join-Path $private ($binding[1]+'.value')
 $version=$manifest.secretVersions.PSObject.Properties[$parts[3]]
 if(!$version-or[string]$version.Value-cnotmatch'^[1-9][0-9]*$'){throw 'Pinned numeric current owner secret version required.'}
 & gcloud secrets versions access ([string]$version.Value) --secret=$parts[3] --project=veyviz-staging --out-file=$valuePath --quiet
 if($LASTEXITCODE){throw 'Existing initialized-auth credential access failed.'}
 [IO.File]::SetUnixFileMode($valuePath,[IO.UnixFileMode]384)
 [Environment]::SetEnvironmentVariable($binding[1],[IO.File]::ReadAllText($valuePath),'Process')
}
& gcloud container clusters get-credentials veyviz-staging-gke-asia-south1 --location=asia-south1-b --project=veyviz-staging --quiet
if($LASTEXITCODE){throw 'Cloud native staging kubeconfig initialization failed.'}
$captureDirectory=Join-Path $privateRoot ('capture-'+[Guid]::NewGuid().ToString('N'))
$issuerDirectory=Join-Path $privateRoot ('issued-'+[Guid]::NewGuid().ToString('N'))
& node ($repo+'/tools/deploy/cloud-runtime/capture-cloud-native.mjs') --input $InputManifestPath --output $captureDirectory
if($LASTEXITCODE){throw 'Cloud native capture failed; original receipts retained.'}
Remove-Item Env:KEYCLOAK_ADMIN,Env:KEYCLOAK_ADMIN_PASSWORD -ErrorAction SilentlyContinue
& node ($repo+'/tools/deploy/cloud-runtime/issue-cloud-runtime.mjs') --input $InputManifestPath --capture ($captureDirectory+'/capture-bundle.actual.json') --output $issuerDirectory
if($LASTEXITCODE){throw 'Cloud native issuance failed; no Runtime launched.'}
$issued=Read-Pin @{path=($issuerDirectory+'/issued.actual.json');sha256=(Hash ($issuerDirectory+'/issued.actual.json'))}
if ($issued.kind -cne 'focused-runtime-custody-issuance-only' -or $issued.executorCommit -cne $source -or $issued.attempt -cne $budget.attempt) { throw 'Exact Cloud issuance identity required.' }
$componentProperty=$manifest.issuanceInputs.PSObject.Properties['componentSelection']
if($componentProperty){
 & node ($repo+'/tools/deploy/cloud-runtime/component-selection.mjs') --verify-issued $InputManifestPath ($issuerDirectory+'/issued.actual.json')
 if($LASTEXITCODE){throw 'Root-pinned typed Cloud component issuance refused.'}
} elseif((@($issued.selectedImageKeys)-join'|') -cne 'alerts-service|watchlist-service|api-gateway'){throw 'Exact initial three-image Cloud issuance required.'}
$custody=Read-Pin $issued.custody;$iteration=Read-Pin $issued.iteration;$null=Read-Pin $issued.runtimeValues
if (!$componentProperty -and ($custody.selectedImages.reportsContainmentHold.operationBudget.hardDeadlineUtc -cne $manifest.hardDeadlineUtc -or $iteration.reportsContainmentHold.operationBudget.hardDeadlineUtc -cne $manifest.hardDeadlineUtc)) { throw 'Cloud issued deadline changed.' }
Copy-CloudOriginalRun $manifest.issuanceInputs.originalRun $issued.runId ($repo+'/artifacts/deploy/veyviz-staging-greenfield/'+$issued.runId)
$arguments=@('-NoProfile','-File',($repo+'/tools/deploy/invoke-veyviz-staging-deploy.ps1'),'-Phase','Runtime','-RunId',$issued.runId,'-PrivateConfigPath',$privateConfig,'-ConfirmBackupMode','snapshot','-RuntimeValuesPath',$issued.runtimeValues.path,'-ReviewedRuntimeCustodyPath',$issued.custody.path,'-ReviewedRuntimeCustodySha256',$issued.custody.sha256,'-RuntimeIterationPath',$issued.iteration.path,'-RuntimeIterationSha256',$issued.iteration.sha256,'-PreserveAdminRuntime','-SkipImageSigning','-Execute')
$info=[Diagnostics.ProcessStartInfo]::new();$info.FileName=(Get-Command pwsh).Source;$info.WorkingDirectory=$repo;$info.UseShellExecute=$false;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
foreach($argument in $arguments){$info.ArgumentList.Add($argument)}
$process=[Diagnostics.Process]::new();$process.StartInfo=$info
$env:ROOT_RUNTIME_RESOURCE_STOP_PATH=Join-Path $private 'runtime-withdrawal.actual.json'
$receiptPath=Join-Path $private 'runtime-controller.terminal.actual.json';$processStarted=$false
try {
 if (($deadline-[DateTimeOffset]::UtcNow).TotalSeconds -lt $minimumReserveSeconds) { throw 'Cloud Runtime reserve expired during preparation.' }
 if (!$process.Start()) { throw 'Cloud canonical Runtime process start failed.' };$processStarted=$true
 $birth=$process.StartTime.ToUniversalTime().ToString('o');$stdout=$process.StandardOutput.ReadToEndAsync();$stderr=$process.StandardError.ReadToEndAsync()
 while (!$process.HasExited) {if([DateTimeOffset]::UtcNow-ge$deadline){throw 'Cloud immutable Runtime deadline exceeded.'};Start-Sleep -Milliseconds 250}
 $process.WaitForExit()
 [IO.File]::WriteAllText((Join-Path $private 'runtime-controller.stdout.log'),$stdout.Result)
 [IO.File]::WriteAllText((Join-Path $private 'runtime-controller.stderr.log'),$stderr.Result)
 Write-New $receiptPath @{kind='canonical-cloud-runtime-controller-terminal-v1';atUtc=[DateTimeOffset]::UtcNow.ToString('o');cloudBuildId=$env:BUILD_ID;project='veyviz-staging';executorCommit=$source;attempt=$issued.attempt;runId=$issued.runId;hardDeadlineUtc=$manifest.hardDeadlineUtc;pid=$process.Id;birthUtc=$birth;exitCode=$process.ExitCode;runtimeMemoryBoundary='Cloud Build allocation';familyClosures=0;accepted=$false}
 if ($process.ExitCode) {throw 'Cloud canonical Runtime failed; private original logs retained.'}
 Write-Output ('Canonical Cloud Runtime completed; attempt='+$issued.attempt)
} finally {
 if ($processStarted -and !$process.HasExited) {
  # The canonical budget refuses effects that cannot finish before this original deadline.
  if (!(Test-Path $env:ROOT_RUNTIME_RESOURCE_STOP_PATH)){Write-New $env:ROOT_RUNTIME_RESOURCE_STOP_PATH @{atUtc=[DateTimeOffset]::UtcNow.ToString('o');reason='Cloud supervisor withdrawn'}}
  while(!$process.HasExited-and[DateTimeOffset]::UtcNow-lt$deadline){Start-Sleep -Milliseconds 250}
  if(!$process.HasExited){$process.Kill($true)};$process.WaitForExit()
 }
 if($processStarted-and!(Test-Path $receiptPath)){
  [IO.File]::WriteAllText((Join-Path $private 'runtime-controller.stdout.log'),$stdout.Result)
  [IO.File]::WriteAllText((Join-Path $private 'runtime-controller.stderr.log'),$stderr.Result)
  Write-New $receiptPath @{kind='canonical-cloud-runtime-supervisor-failure-terminal-v1';atUtc=[DateTimeOffset]::UtcNow.ToString('o');cloudBuildId=$env:BUILD_ID;attempt=$issued.attempt;exitCode=$process.ExitCode;hardDeadlineUtc=$manifest.hardDeadlineUtc;accepted=$false}
 }
 $process.Dispose();$secrets.Clear()
 Remove-Item Env:KEYCLOAK_ADMIN,Env:KEYCLOAK_ADMIN_PASSWORD -ErrorAction SilentlyContinue
 foreach($name in $required){$path=Join-Path $private ($name+'.value');if(Test-Path $path){Remove-Item -LiteralPath $path -Force}}
 foreach($name in @('KEYCLOAK_ADMIN','KEYCLOAK_ADMIN_PASSWORD')){$path=Join-Path $private ($name+'.value');if(Test-Path $path){Remove-Item -LiteralPath $path -Force}}
 if(Test-Path $privateConfig){Remove-Item -LiteralPath $privateConfig -Force}
 Save-CloudOriginals
}
