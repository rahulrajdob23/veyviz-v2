[CmdletBinding()]
param([Parameter(Mandatory)][string]$PacketPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$ApprovedPacketSha256,[string]$ApprovedExecutorSha256='',[switch]$Execute)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
function Hash([string]$Path){(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}
function Write-New([string]$Path,$Value){$stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew);try{$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Value|ConvertTo-Json -Depth 100)+"`n");$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}}
function Assert-OneIAM($Packet){
 if($Packet.kind -cne 'one-native-IAM-signing-root-review' -or $Packet.schemaVersion -ne 1 -or $Packet.importedSelectionSchema -ne 1){throw 'exact_schema1_initial_IAM_root_required'}
 if($Packet.project -cne 'veyviz-staging' -or $Packet.region -cne 'asia-south1' -or $Packet.projectNumber -cne '687844045024' -or $Packet.sourceCommit -cne 'e26c058cff96ffa6c74691eee7a5e996a2860471' -or $Packet.releaseConfigDigest -cne 'sha256:8326f25b40c51c4b6c1402e6689f57d9a8aa7886372fa8a7d5306635535bb5da'){throw 'exact_policy_iam_source_config_target_required'}
 if($Packet.record.key -cne 'iam-service' -or $Packet.record.imageRef -cne 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/iam-service@sha256:1fa2ad3d9a8793644aa431a7624ae962cd140487cec8b023310fcee9eaaac644' -or $Packet.record.originBuildId -cne 'f01d0efd-5d11-4854-80ec-ff26410d17dc' -or $Packet.record.sourceRevision -cne $Packet.sourceCommit -or $Packet.record.releaseConfigDigest -cne $Packet.releaseConfigDigest -or $Packet.record.classification -cne 'first-party' -or $Packet.record.mirroredSource -cne 'NONE'){throw 'exact_single_first_party_IAM_record_required'}
 if($Packet.serviceAccount -cne 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com' -or $Packet.kmsKey -cne 'gcpkms://projects/veyviz-staging/locations/asia-south1/keyRings/veyviz-staging-release-signing/cryptoKeys/cosign-release-signing' -or $Packet.sourceUri -cne 'https://github.com/accumenbridge/veyviz-mobile-app-v2.git' -or $Packet.evidenceBucket -cne 'veyviz-staging-release-evidence' -or $Packet.runId -cne 'acceptance-iam-bootstrap-e26c058cf-20261008-build01' -or $Packet.signingAttemptId -cne 'iam-bootstrap-initial-sign01' -or $Packet.submissionBudget -ne 1){throw 'canonical_signing_identity_KMS_evidence_required'}
}
function Signing-Arguments($Packet){
 # Same eleven first-party substitutions as canonical Invoke-ReleaseImageSigning.
 $r=$Packet.record
 $subs=@("_IMAGE_REF=$($r.imageRef)","_KMS_KEY_REF=$($Packet.kmsKey)","_SOURCE_URI=$($Packet.sourceUri)","_SOURCE_REVISION=$($r.sourceRevision)","_ORIGIN_BUILD_ID=$($r.originBuildId)","_IMAGE_CLASSIFICATION=$($r.classification)","_MIRRORED_SOURCE=$($r.mirroredSource)","_RELEASE_SERVICE_ACCOUNT=$($Packet.serviceAccount)","_RELEASE_CONFIG_DIGEST=$($Packet.releaseConfigDigest)","_EVIDENCE_BUCKET=$($Packet.evidenceBucket)","_EVIDENCE_PREFIX=release-evidence/$($Packet.runId)/continuations/$($Packet.signingAttemptId)/$($r.key)") -join ','
 return @('builds','submit','--no-source',"--project=$($Packet.project)","--region=$($Packet.region)","--service-account=$($Packet.serviceAccount)","--config=$($Packet.signingConfig.path)","--substitutions=$subs",'--async','--format=json','--quiet')
}
function Assert-FreshMemory {
 $freeMiB=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
 if($freeMiB -lt 1536){throw 'fresh available RAM below required 1536MiB'}
 return [pscustomobject]@{utc=[DateTime]::UtcNow.ToString('o');freeMiB=$freeMiB;minimumMiB=1536}
}
function Save-NativeId([string]$Submitted,[string]$Attempt){
 $job=$Submitted|ConvertFrom-Json
 if(-not $job.PSObject.Properties['id'] -or $job.id -notmatch '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'){throw 'native ID missing; inspect occupied attempt, never resubmit'}
 $bytes=[Text.UTF8Encoding]::new($false).GetBytes($job.id+"`n")
 $stream=[IO.File]::Open((Join-Path $Attempt 'native-job-id.txt'),[IO.FileMode]::CreateNew)
 try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
 return $job.id
}
function Native([string]$File,[string[]]$Arguments,[string]$Capture=''){
 $previous=$ErrorActionPreference
 try{$ErrorActionPreference='Continue';if($Capture){$text=@(& $File @Arguments 2> "$Capture.stderr.txt")}else{$text=@(& $File @Arguments)};$code=$LASTEXITCODE}finally{$ErrorActionPreference=$previous}
 if($Capture){$stream=[IO.File]::Open($Capture,[IO.FileMode]::CreateNew);try{$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($text -join "`n")+"`n");$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}}
 if($code -ne 0){throw 'native_command_failed_capture_preserved_never_resubmit_ambiguous_ID'}
 return ($text -join "`n").Trim()
}
function Assert-Origin($Packet,$Build,$Registry){
 if($Build.id -cne $Packet.record.originBuildId -or $Build.projectId -cne $Packet.project -or $Build.name -cne "projects/$($Packet.projectNumber)/locations/$($Packet.region)/builds/$($Packet.record.originBuildId)" -or $Build.status -cne 'SUCCESS' -or $Build.serviceAccount -cne $Packet.serviceAccount -or $Build.source.connectedRepository.revision -cne $Packet.sourceCommit -or $Build.substitutions._SOURCE_REVISION -cne $Packet.sourceCommit -or $Build.substitutions._RELEASE_CONFIG_DIGEST -cne $Packet.releaseConfigDigest -or @($Build.results.images).Count -ne 1 -or $Build.results.images[0].digest -cne $Packet.record.imageRef.Split('@')[1] -or $Registry.image_summary.fully_qualified_digest -cne $Packet.record.imageRef){throw 'native_IAM_origin_digest_source_identity_mismatch'}
}
function Get-ActualIAMConfiguration($Packet){
 $null=Native node @('--max-old-space-size=100',$Packet.nativeReadbackHelper.path,'historical',$Packet.buildAdmission.path,'unused','unused')
 $snapshot=Get-Content -LiteralPath $Packet.configSnapshot.path -Raw|ConvertFrom-Json
 return [pscustomobject]@{config=$snapshot;source=[pscustomobject]@{commit=$Packet.sourceCommit;clean=$true;historicalCleanAtBuildAdmission=$true}}
}
function Assert-SecurityContract($Packet){
 if($Packet.postTerminalCustody.requireActiveCriticalZero -ne $true -or $Packet.postTerminalCustody.requireNativeAll14StepsSuccess -ne $true -or $Packet.postTerminalCustody.requireNativeCosignVerifications -ne $true -or $Packet.postTerminalCustody.requireGenerationLockedGcsEvidence -ne $true -or $Packet.postTerminalCustody.maximumDatabaseAgeNanoseconds -ne 432000000000000 -or $Packet.postTerminalCustody.requireCompiledIamBootstrapQualification -ne $true){throw 'unchanged_security_expiry_compiled_custody_required'}
 $retained=Get-Content -LiteralPath $Packet.retainedAuditSecurity.path -Raw|ConvertFrom-Json
 if($retained.valid -ne $true -or $retained.security.criticalActive -ne 0 -or [DateTimeOffset]::Parse($retained.security.expiresAt) -le [DateTimeOffset]::UtcNow){throw 'retained_Audit_security_expired_or_invalid'}
}
$engine='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe'
if($PSVersionTable.PSEdition -cne 'Core' -or $PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN' -or -not [StringComparer]::OrdinalIgnoreCase.Equals([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName,[IO.Path]::GetFullPath($engine))){throw 'reviewed_root_pwsh7.6.5_en-IN_required'}
if((Hash $PacketPath) -cne $ApprovedPacketSha256){throw 'packet_pin_mismatch'}
$p=Get-Content -LiteralPath $PacketPath -Raw|ConvertFrom-Json
Assert-OneIAM $p
Assert-SecurityContract $p
foreach($pin in @($p.nativeSubmission,$p.buildAdmission,$p.originBuild,$p.registryReadback,$p.configSnapshot,$p.signingConfig,$p.configCollector,$p.nativeReadbackHelper,$p.executor,$p.priorSelection)+@($p.sourcePins)+@($p.evidencePins)){if((Hash $pin.path) -cne $pin.sha256){throw 'consumed_source_or_native_evidence_pin_mismatch'}}
if($p.signingConfig.sha256 -cne 'f9fa3fed45a8d31d19f64a119b5c644e73fd227c3d257276d4f72c677864599b'){throw 'unchanged_canonical_current_signing_policy_required'}
$submittedNative=Get-Content -LiteralPath $p.nativeSubmission.path -Raw|ConvertFrom-Json
if($submittedNative.id -cne $p.record.originBuildId -or $submittedNative.projectId -cne $p.project){throw 'exact_existing_IAM_submission_required'}
$buildAdmission=Get-Content -LiteralPath $p.buildAdmission.path -Raw|ConvertFrom-Json
if($buildAdmission.sourceCommit -cne $p.sourceCommit -or $buildAdmission.releaseConfig.digest -cne $p.releaseConfigDigest){throw 'root_admitted_actual_IAM_build_required'}
$nativeBuild=Get-Content -LiteralPath $p.originBuild.path -Raw|ConvertFrom-Json;$registry=Get-Content -LiteralPath $p.registryReadback.path -Raw|ConvertFrom-Json
Assert-Origin $p $nativeBuild $registry
$null=Native node @('--max-old-space-size=100',$p.nativeReadbackHelper.path,'provenance',$p.buildAdmission.path,$p.registryReadback.path,$p.record.imageRef)
$null=Native node @('--max-old-space-size=100',$p.nativeReadbackHelper.path,'build',$p.buildAdmission.path,$p.originBuild.path,$p.runId)
# Reuse the original FILE-BOUND native configuration collector before its first write.
$actual=Get-ActualIAMConfiguration $p;$taskConfig=$actual.config;$taskSource=$actual.source
if($taskConfig.digest -cne $p.releaseConfigDigest -or $taskSource.commit -cne $p.sourceCommit -or -not $taskSource.clean -or @($taskConfig.files).Count -ne 123 -or ($taskConfig|ConvertTo-Json -Depth 100 -Compress) -cne ($buildAdmission.releaseConfig|ConvertTo-Json -Depth 100 -Compress)){throw 'actual_native_source_config_snapshot_mismatch'}
$repo=[IO.Path]::GetFullPath($p.repoRoot);$attempt=Join-Path $repo "artifacts/deploy/veyviz-staging-greenfield/$($p.runId)/image-signing-builds/continuations/$($p.signingAttemptId)"
if(Test-Path -LiteralPath $attempt){throw 'immutable_attempt_already_exists_read_ID_never_resubmit'}
$arguments=Signing-Arguments $p
if(-not $Execute){[pscustomobject]@{preparedOnly=$true;record=$p.record;actualConfigDigest=$taskConfig.digest;files=123;submissionCount=1;arguments=$arguments;canonicalSigningPolicyUnchanged=$true;terminalNativeProofRequired=$true;full38ReleaseChainStillRequired=$true;paidSubmissions=0}|ConvertTo-Json -Depth 8;return}
if($p.rootExecutorAdmissionPending -ne $false -or $ApprovedExecutorSha256 -notmatch '^[a-f0-9]{64}$' -or (Hash $PSCommandPath) -cne $ApprovedExecutorSha256){throw 'root_reviewed_packet_and_executor_required'}
$credentialPath=$env:GOOGLE_APPLICATION_CREDENTIALS;if(-not $credentialPath){throw 'inherited_Google_credential_environment_required'}
$credential=Get-Content -LiteralPath $credentialPath -Raw|ConvertFrom-Json;if($credential.type -cne 'service_account' -or $credential.project_id -cne $p.project){throw 'explicit_staging_credential_required'}
$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE;$oldContainerADC=$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS
try{
 $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$credentialPath;$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS='true'
 # e26 origin is immutable and source-pinned independently of any later executor HEAD.
 $null=Native git @('-C',$repo,'cat-file','-e',"$($p.sourceCommit)^{commit}")
 if((Native git @('-C',$repo,'remote','get-url','origin')).TrimEnd('/') -cne $p.sourceUri){throw 'declared_repository_required'}
 $upstream=Native git @('-C',$repo,'rev-parse','--abbrev-ref','--symbolic-full-name','@{upstream}');if(-not $upstream.StartsWith('origin/')){throw 'declared_upstream_required'}
 $null=Native git @('-C',$repo,'merge-base','--is-ancestor',$p.sourceCommit,$upstream)
 $memory=Assert-FreshMemory
 $null=New-Item -ItemType Directory -Path $attempt -ErrorAction Stop
 $lease=[IO.File]::Open((Join-Path $attempt 'submission-once.lock'),[IO.FileMode]::CreateNew);$lease.Dispose()
 Write-New (Join-Path $attempt 'memory-guard.json') $memory
 Write-New (Join-Path $attempt 'admission.json') ([ordered]@{packetSha256=$ApprovedPacketSha256;executorSha256=$ApprovedExecutorSha256;record=$p.record;actualConfig=$taskConfig;sourceCommit=$taskSource.commit;pushedReachable=$true;submissionBudget=1;paidSubmissions=0})
 $project=Native gcloud.cmd @('projects','describe',$p.project,'--format=json','--quiet') (Join-Path $attempt 'authenticated-project.json')|ConvertFrom-Json
 if($project.projectId -cne $p.project -or [string]$project.projectNumber -cne $p.projectNumber -or $project.lifecycleState -cne 'ACTIVE'){throw 'authenticated_project_number_required'}
 $key=Native gcloud.cmd @('kms','keys','describe','cosign-release-signing','--keyring=veyviz-staging-release-signing','--location=asia-south1','--project=veyviz-staging','--format=json','--quiet') (Join-Path $attempt 'authenticated-kms-key.json')|ConvertFrom-Json
 if(('gcpkms://'+$key.name) -cne $p.kmsKey -or $key.purpose -cne 'ASYMMETRIC_SIGN'){throw 'exact_native_signing_KMS_key_required'}
 $origin=Native gcloud.cmd @('builds','describe',$p.record.originBuildId,'--project=veyviz-staging','--region=asia-south1','--format=json','--quiet') (Join-Path $attempt 'authenticated-origin.json')|ConvertFrom-Json
 $registry=Native gcloud.cmd @('artifacts','docker','images','describe',$p.record.imageRef,'--project=veyviz-staging','--format=json','--quiet') (Join-Path $attempt 'authenticated-registry.json')|ConvertFrom-Json
 Assert-Origin $p $origin $registry
 $null=Native node @('--max-old-space-size=100',$p.nativeReadbackHelper.path,'build',$p.buildAdmission.path,(Join-Path $attempt 'authenticated-origin.json'),$p.runId)
 foreach($pin in @($p.signingConfig,$p.executor)+@($p.sourcePins)){if((Hash $pin.path) -cne $pin.sha256){throw 'consumed_source_changed_before_submit'}}
 $null=Get-ActualIAMConfiguration $p
 Assert-SecurityContract $p
 Write-New (Join-Path $attempt 'memory-before-submit.json') (Assert-FreshMemory)
 Write-New (Join-Path $attempt 'iam-service.planned.json') ([ordered]@{key=$p.record.key;record=$p.record;signingConfigDigest=$p.releaseConfigDigest;arguments=$arguments;submissionBudget=1})
 $submittedRaw=Native gcloud.cmd $arguments (Join-Path $attempt 'iam-service.native-submit.json')
 $jobId=Save-NativeId $submittedRaw $attempt
 $submitted=$submittedRaw|ConvertFrom-Json
 Write-New (Join-Path $attempt 'iam-service.submitted.json') ([ordered]@{key=$p.record.key;id=$submitted.id;record=$p.record;signingConfigDigest=$p.releaseConfigDigest;arguments=$arguments;status='SUBMITTED';proofEligible=$false})
 Write-Output "ONE IAM signing native ID captured: $($submitted.id). Terminal authenticated security proof and complete release chain remain required."
}finally{$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK;$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS=$oldContainerADC}
