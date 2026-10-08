[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$PacketPath,
 [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$RootReviewedPacketSHA256,
 [switch]$Execute
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
Import-Module Microsoft.PowerShell.Utility
function Hash([string]$Path){(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}
function Assert-FreshMemory {
 $freeMiB=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
 if($freeMiB -lt 1536){throw 'fresh available RAM below required 1536MiB'}
 return [pscustomobject]@{utc=[DateTime]::UtcNow.ToString('o');freeMiB=$freeMiB;minimumMiB=1536}
}
function Save-NativeId([string]$Submitted,[string]$Attempt){
 $job=$Submitted|ConvertFrom-Json
 if($job.id -notmatch '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}[string]$File,[string[]]$Arguments,[string]$Capture=''){$result=@(& $File @Arguments);$code=$LASTEXITCODE;$text=($result -join "`n").Trim();if($Capture){[IO.File]::WriteAllText($Capture,$text+"`n",[Text.UTF8Encoding]::new($false))};if($code -ne 0){throw "native command failed: $File; capture retained"};$text}
if((Hash $PacketPath) -cne $RootReviewedPacketSHA256){throw 'reviewed packet changed'}
$p=Get-Content -LiteralPath $PacketPath -Raw|ConvertFrom-Json
if($Execute -and ($p.rootExecutorAdmissionPending -ne $false -or $p.rootReviewPending -ne $false)){throw 'ROOT-admitted one-image derivative required'}
if($p.sourceCommit -cne 'e26c058cff96ffa6c74691eee7a5e996a2860471' -or $p.ExpectedBuildImages -cne 'iam-service' -or $p.project -cne 'veyviz-staging' -or $p.region -cne 'asia-south1' -or $p.registry -cne 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz' -or $p.repositoryResource -cne 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2' -or $p.serviceAccount -cne 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'){throw 'exact reviewed single-service target required'}
if($null -eq $p.releaseConfig -or $p.releaseConfig.digest -cne $p.expectedReleaseConfigDigest){throw 'canonical release config required'}
foreach($ref in @($p.config,$p.configSnapshot,$p.collector,$p.canonicalPlanner,$p.committedCloudBuild,$p.canonicalInputManifest,$p.canonicalOrchestrator,$p.canonicalWrapper,$p.oldCandidate.nativeOrigin,$p.command,$p.sourceArchiveCustody.gcloudIgnore,$p.sourceArchiveCustody.dockerIgnore)+@($p.sourcePins)+@($p.buildGateCustody)){if((Hash $ref.path) -cne $ref.sha256){throw 'custody file changed'}}
foreach($entry in $p.releaseConfig.files){
 if($entry.path -ceq 'runtime-values-selection'){continue}
 if($entry.path -match '(^external/|\.\.)' -or ('sha256:'+(Hash (Join-Path $p.repoRoot $entry.path))) -cne $entry.sha256){throw 'release config inventory changed'}
}
if((Native git @('-C',$p.repoRoot,'rev-parse','HEAD')) -cne $p.sourceCommit -or (Native git @('-C',$p.repoRoot,'status','--porcelain=v1','--untracked-files=all'))){throw 'exact clean integration source required'}
if((Native git @('-C',$p.repoRoot,'rev-parse',"$($p.sourceCommit)^{tree}")) -cne $p.sourceTree){throw 'exact source tree required'}
[void](Native git @('-C',$p.repoRoot,'merge-base','--is-ancestor',$p.sourceCommit,'origin/codex/release-v2'))
$arguments=@('builds','submit',$p.repositoryResource,'--project=veyviz-staging','--region=asia-south1',"--revision=$($p.sourceCommit)","--service-account=$($p.serviceAccount)","--config=$($p.config.path)","--substitutions=_REGISTRY=$($p.registry),_TAG=$($p.runId),_RELEASE_SERVICE_ACCOUNT=$($p.serviceAccount),_SOURCE_REVISION=$($p.sourceCommit),_RELEASE_CONFIG_DIGEST=$($p.releaseConfig.digest)",'--async','--format=json','--quiet')
if(-not $Execute){@{preparedOnly=$true;source=$p.sourceCommit;build=@('iam-service');canonicalSteps=3;retainedSigningJobs=0;arguments=$arguments}|ConvertTo-Json -Depth 5;return}
if($p.submissionBudget -ne 1 -or $p.signatureBudget -ne 0 -or $p.rolloutBudget -ne 0 -or $p.canonicalSteps -ne 3){throw 'one build and zero signing/rollout budget required'}
$attempt=Join-Path $p.repoRoot "artifacts/deploy/veyviz-staging-greenfield/$($p.runId)"
if(Test-Path -LiteralPath $attempt){throw 'attempt exists: read saved native ID; never resubmit'}
$credentialPath='C:/secure/veyviz-staging-terraform-sa.json'
$credential=Get-Content -LiteralPath $credentialPath -Raw|ConvertFrom-Json
if($credential.project_id -cne 'veyviz-staging' -or $credential.type -cne 'service_account'){throw 'existing staging operator credential required'}
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS;$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE;$oldContainerADC=$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS
try {
 $env:GOOGLE_APPLICATION_CREDENTIALS=$credentialPath;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$credentialPath;$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS='true'
 if((Native gcloud.cmd @('projects','describe','veyviz-staging','--format=value(projectNumber)','--quiet')) -cne '687844045024'){throw 'authenticated staging mapping required'}
 $remote=Native git @('-C',$p.repoRoot,'ls-remote','origin','refs/heads/codex/release-v2')
 if(($remote -split '\s+')[0] -cne $p.sourceCommit){throw 'exact published release commit changed'}
 $tf=Join-Path $p.repoRoot 'deploy/terraform/envs/prod'
 if((Native terraform @("-chdir=$tf",'output','-raw','cloud_build_release_service_account_resource')) -cne $p.serviceAccount){throw 'existing canonical release identity output required'}
 if((Native terraform @("-chdir=$tf",'output','-raw','cloud_build_release_source_staging_dir')) -cne 'gs://veyviz-staging-cloudbuild-release-source/source'){throw 'existing canonical source staging output required'}
 $memory=Assert-FreshMemory
 # CreateDirectory is not an occupancy lease. The exclusive sentinel prevents two callers.
 New-Item -ItemType Directory -Path $attempt -ErrorAction Stop|Out-Null
 $lease=[IO.File]::Open((Join-Path $attempt 'submission-once.lock'),[IO.FileMode]::CreateNew);$lease.Dispose()
 [IO.File]::WriteAllText((Join-Path $attempt 'memory-guard.json'),($memory|ConvertTo-Json)+"`n",[Text.UTF8Encoding]::new($false))
 Copy-Item -LiteralPath $PacketPath -Destination (Join-Path $attempt 'admission.json')
 [IO.File]::WriteAllText((Join-Path $attempt 'submitted-arguments.json'),($arguments|ConvertTo-Json)+"`n",[Text.UTF8Encoding]::new($false))
 # An unknown submission outcome leaves this attempt occupied: no automatic retry.
 $submitted=Native gcloud.cmd $arguments (Join-Path $attempt 'submit-native.json')
 $jobId=Save-NativeId $submitted $attempt
 Write-Output "One IAM build submitted: $jobId. Capture digest/security/provenance before any replacement."
} finally {$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK;$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS=$oldContainerADC}
){throw 'native ID missing; inspect occupied attempt, never resubmit'}
 $bytes=[Text.UTF8Encoding]::new($false).GetBytes($job.id+"`n")
 $stream=[IO.File]::Open((Join-Path $Attempt 'native-job-id.txt'),[IO.FileMode]::CreateNew)
 try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
 return $job.id
}
function Native([string]$File,[string[]]$Arguments,[string]$Capture=''){$result=@(& $File @Arguments);$code=$LASTEXITCODE;$text=($result -join "`n").Trim();if($Capture){[IO.File]::WriteAllText($Capture,$text+"`n",[Text.UTF8Encoding]::new($false))};if($code -ne 0){throw "native command failed: $File; capture retained"};$text}
if((Hash $PacketPath) -cne $RootReviewedPacketSHA256){throw 'reviewed packet changed'}
$p=Get-Content -LiteralPath $PacketPath -Raw|ConvertFrom-Json
if($Execute -and ($p.rootExecutorAdmissionPending -ne $false -or $p.rootReviewPending -ne $false)){throw 'ROOT-admitted one-image derivative required'}
if($p.sourceCommit -cne 'e26c058cff96ffa6c74691eee7a5e996a2860471' -or $p.ExpectedBuildImages -cne 'iam-service' -or $p.project -cne 'veyviz-staging' -or $p.region -cne 'asia-south1' -or $p.registry -cne 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz' -or $p.repositoryResource -cne 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2' -or $p.serviceAccount -cne 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'){throw 'exact reviewed single-service target required'}
if($null -eq $p.releaseConfig -or $p.releaseConfig.digest -cne $p.expectedReleaseConfigDigest){throw 'canonical release config required'}
foreach($ref in @($p.config,$p.configSnapshot,$p.collector,$p.canonicalPlanner,$p.committedCloudBuild,$p.canonicalInputManifest,$p.canonicalOrchestrator,$p.canonicalWrapper,$p.oldCandidate.nativeOrigin,$p.command,$p.sourceArchiveCustody.gcloudIgnore,$p.sourceArchiveCustody.dockerIgnore)+@($p.sourcePins)+@($p.buildGateCustody)){if((Hash $ref.path) -cne $ref.sha256){throw 'custody file changed'}}
foreach($entry in $p.releaseConfig.files){
 if($entry.path -ceq 'runtime-values-selection'){continue}
 if($entry.path -match '(^external/|\.\.)' -or ('sha256:'+(Hash (Join-Path $p.repoRoot $entry.path))) -cne $entry.sha256){throw 'release config inventory changed'}
}
if((Native git @('-C',$p.repoRoot,'rev-parse','HEAD')) -cne $p.sourceCommit -or (Native git @('-C',$p.repoRoot,'status','--porcelain=v1','--untracked-files=all'))){throw 'exact clean integration source required'}
if((Native git @('-C',$p.repoRoot,'rev-parse',"$($p.sourceCommit)^{tree}")) -cne $p.sourceTree){throw 'exact source tree required'}
[void](Native git @('-C',$p.repoRoot,'merge-base','--is-ancestor',$p.sourceCommit,'origin/codex/release-v2'))
$arguments=@('builds','submit',$p.repositoryResource,'--project=veyviz-staging','--region=asia-south1',"--revision=$($p.sourceCommit)","--service-account=$($p.serviceAccount)","--config=$($p.config.path)","--substitutions=_REGISTRY=$($p.registry),_TAG=$($p.runId),_RELEASE_SERVICE_ACCOUNT=$($p.serviceAccount),_SOURCE_REVISION=$($p.sourceCommit),_RELEASE_CONFIG_DIGEST=$($p.releaseConfig.digest)",'--async','--format=json','--quiet')
if(-not $Execute){@{preparedOnly=$true;source=$p.sourceCommit;build=@('iam-service');canonicalSteps=3;retainedSigningJobs=0;arguments=$arguments}|ConvertTo-Json -Depth 5;return}
$attempt=Join-Path $p.repoRoot "artifacts/deploy/veyviz-staging-greenfield/$($p.runId)"
if(Test-Path -LiteralPath $attempt){throw 'attempt exists: read saved native ID; never resubmit'}
$credentialPath='C:/secure/veyviz-staging-terraform-sa.json'
$credential=Get-Content -LiteralPath $credentialPath -Raw|ConvertFrom-Json
if($credential.project_id -cne 'veyviz-staging' -or $credential.type -cne 'service_account'){throw 'existing staging operator credential required'}
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS;$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
try {
 $env:GOOGLE_APPLICATION_CREDENTIALS=$credentialPath;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$credentialPath
 if((Native gcloud.cmd @('projects','describe','veyviz-staging','--format=value(projectNumber)','--quiet')) -cne '687844045024'){throw 'authenticated staging mapping required'}
 $remote=Native git @('-C',$p.repoRoot,'ls-remote','origin','refs/heads/codex/release-v2')
 if(($remote -split '\s+')[0] -cne $p.sourceCommit){throw 'exact published release commit changed'}
 $tf=Join-Path $p.repoRoot 'deploy/terraform/envs/prod'
 if((Native terraform @("-chdir=$tf",'output','-raw','cloud_build_release_service_account_resource')) -cne $p.serviceAccount){throw 'existing canonical release identity output required'}
 if((Native terraform @("-chdir=$tf",'output','-raw','cloud_build_release_source_staging_dir')) -cne 'gs://veyviz-staging-cloudbuild-release-source/source'){throw 'existing canonical source staging output required'}
 New-Item -ItemType Directory -Path $attempt|Out-Null
 Copy-Item -LiteralPath $PacketPath -Destination (Join-Path $attempt 'admission.json')
 [IO.File]::WriteAllText((Join-Path $attempt 'submitted-arguments.json'),($arguments|ConvertTo-Json)+"`n",[Text.UTF8Encoding]::new($false))
 # An unknown submission outcome leaves this attempt occupied: no automatic retry.
 $submitted=Native gcloud.cmd $arguments (Join-Path $attempt 'submit-native.json')
 $job=$submitted|ConvertFrom-Json
 if($job.id -notmatch '^[a-f0-9-]{36}$'){throw 'native ID missing; inspect attempt, never resubmit'}
 [IO.File]::WriteAllText((Join-Path $attempt 'native-job-id.txt'),$job.id+"`n",[Text.UTF8Encoding]::new($false))
 Write-Output "One IAM build submitted: $($job.id). Capture digest/security/provenance before any replacement."
} finally {$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK}
