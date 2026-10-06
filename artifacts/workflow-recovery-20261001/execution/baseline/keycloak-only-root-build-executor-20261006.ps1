[CmdletBinding()]
param(
 [ValidateSet('keycloak')][string]$ExpectedBuildImages='keycloak',
 [string]$RunId='customer-native-keycloak-5abc28be4-20261006-build01',
 [string]$ApprovedExecutorSha256='',
 [string]$ApprovedPacketSha256='',
 [switch]$Execute
)
$ErrorActionPreference='Stop'
function Hash([string]$Path){(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}
function Assert-KeycloakPlan($Plan,[string]$Expected){if($Expected -cne 'keycloak' -or $Plan.fullRebuild -or ($Plan.build -join ',') -cne $Expected -or @($Plan.reuse).Count -ne 26){throw 'exact_keycloak_set_required; no submission'}}
function Submit-Arguments($Packet,[string]$Tag,[string]$Config){@('builds','submit',[string]$Packet.repositoryResource,'--project=veyviz-staging','--region=asia-south1',"--revision=$($Packet.sourceCommit)","--service-account=$($Packet.serviceAccount)","--config=$Config",("--substitutions=_REGISTRY=$($Packet.registry),_TAG=$Tag,_RELEASE_SERVICE_ACCOUNT=$($Packet.serviceAccount),_SOURCE_REVISION=$($Packet.sourceCommit),_RELEASE_CONFIG_DIGEST=$($Packet.releaseConfig.digest),_KEYCLOAK_BASE_IMAGE=$($Packet.keycloakBase)"),'--async','--format=json','--quiet')}
function Native([string]$File,[string[]]$Arguments,[string]$Capture=''){
 $output=@(& $File @Arguments)
 if($Capture){[IO.File]::WriteAllText($Capture,($output -join "`n")+"`n",[Text.UTF8Encoding]::new($false))}
 if($LASTEXITCODE -ne 0){throw "native_command_failed: $File; capture preserved"}
 return ($output -join "`n").Trim()
}
$packetPath=Join-Path $PSScriptRoot 'keycloak-only-build-admission-DRAFT02-20261006.json'
$packetHash='cf662d71ea96425abe5f4ffe2b8beb8ecd0fdc8bf893661869b99115dd606147'
if((Hash $packetPath) -cne $packetHash){throw 'packet_pin_mismatch'}
$p=Get-Content $packetPath -Raw | ConvertFrom-Json
foreach($pin in @($p.baseline,$p.plan,$p.config,$p.selectionReceipt,$p.canonicalPlanner,$p.canonicalInputManifest,$p.committedCloudBuild,$p.canonicalOrchestrator,$p.architectureRuling,$p.previousCanonicalRun,$p.nativeReadbackHelper)){if((Hash $pin.path) -cne $pin.sha256){throw 'consumed_source_evidence_pin_mismatch'}}
if($p.project -cne 'veyviz-staging' -or $p.region -cne 'asia-south1' -or $p.projectNumber -cne '687844045024'){throw 'exact_target_required'}
Assert-KeycloakPlan (Get-Content $p.plan.path -Raw|ConvertFrom-Json) $ExpectedBuildImages
$repo=[IO.Path]::GetFullPath($p.repoRoot)
if((Native git @('-C',$repo,'rev-parse','HEAD')) -cne $p.sourceCommit -or (Native git @('-C',$repo,'status','--porcelain=v1','--untracked-files=all'))){throw 'exact_clean_source_required'}
foreach($entry in $p.releaseConfig.files){
 if($entry.path -eq 'runtime-values-selection'){continue}
 if($entry.path -match '(^external/|\.\.)' -or ('sha256:'+(Hash (Join-Path $repo $entry.path))) -cne $entry.sha256){throw 'canonical_config_inventory_changed'}
}
$baseText=Native git @('-C',$repo,'show',"$($p.sourceCommit):docker/keycloak/Dockerfile")
$matches=[regex]::Matches($baseText,'(?m)^ARG KEYCLOAK_BASE_IMAGE=(quay\.io/keycloak/keycloak@sha256:[a-f0-9]{64})\r?$')
if($matches.Count -ne 1 -or $matches[0].Groups[1].Value -cne $p.keycloakBase){throw 'immutable_keycloak_base_changed'}
if($RunId -notmatch '^[A-Za-z0-9][A-Za-z0-9-]{1,120}$'){throw 'immutable_attempt_name_required'}
$argsForSubmission=Submit-Arguments $p $RunId $p.config.path
if(-not $Execute){[pscustomobject]@{preparedOnly=$true;source=$p.sourceCommit;build=@('keycloak');reuse=26;submissionCount=1;arguments=$argsForSubmission;securitySigningStillRequired=$true}|ConvertTo-Json -Depth 5;return}
if($ApprovedExecutorSha256 -notmatch '^[a-f0-9]{64}$' -or (Hash $PSCommandPath) -cne $ApprovedExecutorSha256 -or $ApprovedPacketSha256 -cne $packetHash){throw 'root_reviewed_executor_and_packet_required'}
$attempt=Join-Path $repo "artifacts\deploy\veyviz-staging-greenfield\$RunId"
if(Test-Path -LiteralPath $attempt){throw 'immutable_attempt_already_exists; use native retained job ID for readback, never resubmit'}
$credentialPath='C:\secure\veyviz-staging-terraform-sa.json'
$credential=Get-Content -LiteralPath $credentialPath -Raw|ConvertFrom-Json
if($credential.project_id -cne $p.project -or $credential.type -cne 'service_account'){throw 'explicit_staging_credential_required'}
$oldADC=$env:GOOGLE_APPLICATION_CREDENTIALS;$oldSDK=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
try {
 $env:GOOGLE_APPLICATION_CREDENTIALS=$credentialPath;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$credentialPath
 [void](Native git @('-C',$repo,'fetch','--quiet','--prune','origin'))
 if((Native git @('-C',$repo,'remote','get-url','origin')).TrimEnd('/') -cne 'https://github.com/accumenbridge/veyviz-mobile-app-v2.git'){throw 'declared_repository_required'}
 $upstream=Native git @('-C',$repo,'rev-parse','--abbrev-ref','--symbolic-full-name','@{upstream}')
 if(-not $upstream.StartsWith('origin/')){throw 'declared_upstream_required'}
 [void](Native git @('-C',$repo,'merge-base','--is-ancestor',$p.sourceCommit,$upstream))
 if((Native gcloud.cmd @('projects','describe','veyviz-staging','--format=value(projectNumber)','--quiet')) -cne '687844045024'){throw 'authenticated_project_mapping_required'}
 New-Item -ItemType Directory -Path $attempt | Out-Null
 [IO.File]::WriteAllText((Join-Path $attempt 'admission.json'),([ordered]@{sourceCommit=$p.sourceCommit;executorSha256=$ApprovedExecutorSha256;packetSha256=$packetHash;sourceRemote='https://github.com/accumenbridge/veyviz-mobile-app-v2.git';pushedReachable=$true;releaseConfig=$p.releaseConfig;paidSubmissions=0;signingPending=$true}|ConvertTo-Json -Depth 8)+"`n",[Text.UTF8Encoding]::new($false))
 foreach($check in @(
 @('tools\deploy\render-greenfield-target-profile.mjs','--environments','--check','--env','veyviz-staging'),
 @('tools\deploy\validate-cloudbuild-images.mjs'),
 @('tools\k8s\validate-production-day-one-parity.mjs'),
 @('tools\k8s\validate-all-kustomize.mjs'),
 @('tools\deploy\audit-helm-runtime-bundle-parity.mjs','--enforce')
 )){[void](Native node (@('--max-old-space-size=100',(Join-Path $repo $check[0]))+@($check|Select-Object -Skip 1)))}
 $tf=Join-Path $repo 'deploy\terraform\envs\prod'
 [void](Native terraform @("-chdir=$tf",'init',"-backend-config=$(Join-Path $tf 'backend-veyviz-staging.hcl')",'-reconfigure','-input=false','-no-color'))
 $sa=Native terraform @("-chdir=$tf",'output','-raw','cloud_build_release_service_account_resource')
 $sourceBucket=Native terraform @("-chdir=$tf",'output','-raw','cloud_build_release_source_staging_dir')
 $evidence=Native terraform @("-chdir=$tf",'output','-raw','cloud_build_release_evidence_bucket')
 if($sa -cne $p.serviceAccount -or $sourceBucket -cne 'gs://veyviz-staging-cloudbuild-release-source/source' -or $evidence -cne 'veyviz-staging-release-evidence'){throw 'canonical_terraform_identity_outputs_required'}
 $fresh=Join-Path $attempt 'image-build-set.json'
 [void](Native node @('--max-old-space-size=100',$p.canonicalPlanner.path,'--baseline',$p.baseline.path,'--target',$p.sourceCommit,'--out',$fresh,'--verify-digests'))
 Assert-KeycloakPlan (Get-Content $fresh -Raw|ConvertFrom-Json) $ExpectedBuildImages
 $config=Join-Path $attempt 'cloudbuild-keycloak.yaml'
 [void](Native node @('--max-old-space-size=100',$p.canonicalPlanner.path,'--narrow-config',$fresh,'--out',$config))
 if((Hash $config) -cne $p.config.sha256){throw 'exact_canonical_deleted_only_bytes_required'}
 [void](Native node @('--max-old-space-size=100',(Join-Path $PSScriptRoot 'keycloak-only-native-readback-20261006.cjs'),'config',$packetPath,$config))
 $nativeArgs=Submit-Arguments $p $RunId $config
 [IO.File]::WriteAllText((Join-Path $attempt 'submitted-arguments.json'),($nativeArgs|ConvertTo-Json)+"`n",[Text.UTF8Encoding]::new($false))
 $submitted=Native gcloud.cmd $nativeArgs (Join-Path $attempt 'submit-native.json')
 $job=$submitted|ConvertFrom-Json
 if($job.id -notmatch '^[a-f0-9-]{36}$'){throw 'native_ID_unavailable; never retry submission, preserve submit-native.json'}
 [IO.File]::WriteAllText((Join-Path $attempt 'native-job-id.txt'),$job.id+"`n",[Text.UTF8Encoding]::new($false))
 $readback=Join-Path $attempt 'cloudbuild-keycloak-native.json'
 for($i=0;$i -lt 1440;$i++){
  $current=Native gcloud.cmd @('builds','describe',$job.id,'--project=veyviz-staging','--region=asia-south1','--format=json','--quiet') $readback
  $build=$current|ConvertFrom-Json
  if($build.status -in @('SUCCESS','FAILURE','INTERNAL_ERROR','TIMEOUT','CANCELLED','EXPIRED')){break}
  Start-Sleep -Seconds 5
 }
 [void](Native node @('--max-old-space-size=100',(Join-Path $PSScriptRoot 'keycloak-only-native-readback-20261006.cjs'),'build',$packetPath,$readback,$RunId))
 $image=($build.results.images|Select-Object -First 1)
 [void](Native gcloud.cmd @('artifacts','docker','images','describe',"$($p.registry)/keycloak@$($image.digest)",'--project=veyviz-staging','--format=json','--quiet') (Join-Path $attempt 'keycloak-registry-native.json'))
 Write-Output "ONE Keycloak job captured: $($job.id). Fresh signing/security and continuation admission remain pending."
}finally{$env:GOOGLE_APPLICATION_CREDENTIALS=$oldADC;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldSDK}
