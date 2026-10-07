param([Parameter(Mandatory)][string]$RequestPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$RequestSha256,[switch]$ReadOnly)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
$taskEngine='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe'
if($PSVersionTable.PSEdition -cne 'Core' -or $PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN' -or -not [StringComparer]::OrdinalIgnoreCase.Equals([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName,[IO.Path]::GetFullPath($taskEngine))){throw 'reviewed_root_engine_required'}
function Proof-Hash($Path){(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}
if((Proof-Hash $RequestPath) -cne $RequestSha256){throw 'immutable_component_request_changed'}
$request=Get-Content -LiteralPath $RequestPath -Raw|ConvertFrom-Json
foreach($pin in @($request.signingAdmission,$request.submitted,$request.planned,$request.nativeSubmit,$request.signingConfig,$request.core,$request.wrapper,$request.reader,$request.checker)){if((Proof-Hash $pin.path) -cne $pin.sha256){throw 'component_source_or_ledger_pin_changed'}}
if($request.job.id -cne 'b9401b23-0aa1-44dd-8237-0f805af537bb'){throw 'exact_submitted_Audit_native_ID_required'}
if(-not $ReadOnly){[pscustomobject]@{preparedOnly=$true;jobId=$request.job.id;nativeCalls=0;componentOnly=$true;full38ReleaseChainStillRequired=$true}|ConvertTo-Json -Compress;return}
if(-not $env:GOOGLE_APPLICATION_CREDENTIALS -or $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE -cne $env:GOOGLE_APPLICATION_CREDENTIALS){throw 'inherited_matching_Google_credentials_required'}
# Reuse exact canonical authenticated capture functions; no replacement validator or submit path.
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($request.wrapper.path,[ref]$tokens,[ref]$errors);if(@($errors).Count){throw 'canonical_wrapper_parse_refused'}
foreach($name in @('Get-ValidatorHash','Write-ValidatorImmutable','Invoke-ValidatorRead')){$function=@($ast.EndBlock.Statements|Where-Object{$_ -is [Management.Automation.Language.FunctionDefinitionAst] -and $_.Name -ceq $name});if($function.Count -ne 1){throw 'canonical_native_capture_function_missing'};. ([scriptblock]::Create($function[0].Extent.Text))}
$script:gcloudCommand=(Get-Command gcloud.ps1 -ErrorAction Stop).Source
$directory=Join-Path $PSScriptRoot ('policy-audit-v2-signing-20261007-terminal-readback-'+[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')+'-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $directory
Write-ValidatorImmutable (Join-Path $directory 'consumed-request.json') $request
$request|Add-Member projectPath (Join-Path $directory 'authenticated-project.json');$request|Add-Member buildPath (Join-Path $directory 'authenticated-signing-build.json');$request|Add-Member originPath (Join-Path $directory 'authenticated-origin-build.json')
$null=Invoke-ValidatorRead @('projects','describe','veyviz-staging','--format=json') $request.projectPath
$build=Invoke-ValidatorRead @('builds','describe',$request.job.id,'--project=veyviz-staging','--region=asia-south1','--format=json') $request.buildPath
if($build.status -cne 'SUCCESS'){throw "native_signing_not_success_$($build.status); authenticated capture retained; no retry/submission"}
$null=Invoke-ValidatorRead @('builds','describe',$request.job.record.originBuildId,'--project=veyviz-staging','--region=asia-south1','--format=json') $request.originPath
$admission=Get-Content -LiteralPath $request.signingAdmission.path -Raw|ConvertFrom-Json
$buildAdmission=Get-Content -LiteralPath $admission.buildAdmission.path -Raw|ConvertFrom-Json
if((Proof-Hash $admission.buildAdmission.path) -cne $admission.buildAdmission.sha256 -or (Proof-Hash $admission.nativeReadbackHelper.path) -cne $admission.nativeReadbackHelper.sha256){throw 'native_origin_verifier_pin_changed'}
$null=& node --max-old-space-size=100 $admission.nativeReadbackHelper.path build $admission.buildAdmission.path $request.originPath $admission.runId
if($LASTEXITCODE -ne 0){throw 'fresh_authenticated_native_origin_refused'}
$objects=@()
foreach($name in @('image-sbom.cdx.json','image-provenance.json','image-vulnerabilities.json')){
 $uri="gs://$($request.job.substitutions._EVIDENCE_BUCKET)/$($request.job.substitutions._EVIDENCE_PREFIX)/$name";$metadataPath=Join-Path $directory "$name.metadata.json";$contentPath=Join-Path $directory $name
 $metadata=Invoke-ValidatorRead @('storage','objects','describe',$uri,'--format=json') $metadataPath
 if([string]$metadata.generation -notmatch '^\d+$' -or $metadata.bucket -cne $request.job.substitutions._EVIDENCE_BUCKET -or $metadata.name -cne "$($request.job.substitutions._EVIDENCE_PREFIX)/$name" -or -not $metadata.md5_hash){throw 'authenticated_object_identity_generation_required'}
 $previous=$ErrorActionPreference;try{$ErrorActionPreference='Continue';$null=& $script:gcloudCommand storage cp "$uri#$($metadata.generation)" $contentPath --quiet 2> "$contentPath.stderr.txt";$code=$LASTEXITCODE}finally{$ErrorActionPreference=$previous}
 if($code -ne 0){throw 'generation_locked_download_failed'}
 $bytes=[IO.File]::ReadAllBytes($contentPath);$md5=[Convert]::ToBase64String([Security.Cryptography.MD5]::Create().ComputeHash($bytes));if($md5 -cne $metadata.md5_hash){throw 'authenticated_generation_content_MD5_mismatch'}
 $objects+=[pscustomobject]@{uri=$uri;generation=[string]$metadata.generation;md5=$md5;sha256=(Proof-Hash $contentPath);metadataPath=$metadataPath;contentPath=$contentPath}
}
$request|Add-Member objects $objects
$capturedRequest=Join-Path $directory 'proof.request.json';Write-ValidatorImmutable $capturedRequest $request
$resultPath=Join-Path $directory 'proof.result.json'
foreach($pin in @($request.core,$request.wrapper,$request.reader,$request.checker,$request.signingConfig)){if((Proof-Hash $pin.path) -cne $pin.sha256){throw 'proof_code_policy_changed_during_readback'}}
$null=& node --max-old-space-size=100 $request.checker.path --proof $capturedRequest $resultPath
if($LASTEXITCODE -ne 0){throw 'canonical_component_security_proof_refused'}
Write-Output (([ordered]@{componentOnly=$true;releaseAdmitted=$false;runtimeAuthorized=$false;jobId=$request.job.id;proofPath=$resultPath;proofSHA256=(Proof-Hash $resultPath);full38ReleaseChainStillRequired=$true})|ConvertTo-Json -Compress)
