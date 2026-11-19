param(
  [Parameter(Mandatory=$true)][ValidateSet('Admission','Proof','Check')][string]$Mode,
  [Parameter(Mandatory=$true)]$Continuation,
  $Job,
  [string]$BuildPath,
  $Objects,
  [string]$OutputDirectory,
  [string]$RetainedProofIndex,
  [string]$RetainedProofIndexSha256
)
$ErrorActionPreference = 'Stop'
# All Cloud commands below are authenticated describe/read/download only.
# No submit, signing, upload, permissions, publication, or deploy command exists.
function Get-ValidatorHash([string]$Path) {
  $stream=[IO.File]::OpenRead($Path)
  try { return ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream))).Replace('-','').ToLowerInvariant() }
  finally { $stream.Dispose() }
}
function Write-ValidatorImmutable([string]$Path,$Document) {
  $stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try { $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Document|ConvertTo-Json -Depth 100)+"`n"); $stream.Write($bytes,0,$bytes.Length) }
  finally { $stream.Dispose() }
}
function Invoke-ValidatorCore($Request,[string]$Prefix) {
  if ((Get-ValidatorHash $script:corePath) -cne $script:expectedCoreSha256) { throw 'validator_core_changed_during_readback' }
  $requestPath=Join-Path $script:directory "$Prefix.request.json"
  if ($Request.mode -ne 'Inventory') { $Request.projectPath=$script:projectPath }
  Write-ValidatorImmutable $requestPath $Request
  $text=& $script:nodeCommand --max-old-space-size=100 $script:corePath $requestPath
  $exit=$LASTEXITCODE
  $result=($text -join "`n") | ConvertFrom-Json
  if ($exit -notin @(0,2) -or $null -eq $result.valid) { throw 'validator_core_native_execution_failed' }
  Write-ValidatorImmutable (Join-Path $script:directory "$Prefix.result.json") $result
  return $result
}
function Invoke-ValidatorRead([string[]]$Arguments,[string]$Path) {
  if (Test-Path -LiteralPath $Path) { throw 'validator_capture_path_already_exists' }
  $errorPath="$Path.stderr.txt"
  $previousPreference=$ErrorActionPreference
  try { $ErrorActionPreference='Continue'; $text=& $script:gcloudCommand @Arguments 2> $errorPath; $exit=$LASTEXITCODE }
  finally { $ErrorActionPreference=$previousPreference }
  if ($exit -ne 0) { throw "authenticated_native_read_failed_exit_$exit" }
  $document=($text -join "`n") | ConvertFrom-Json
  Write-ValidatorImmutable $Path $document
  return $document
}
function Get-ValidatorNativeProof($Candidate,$NativeBuild,[string]$NativeBuildPath) {
  $originPath=Join-Path $script:directory "origin.$($Candidate.record.originBuildId).json"
  if ($script:resumeIndex) {
    $retainedOrigin=@($script:resumeIndex.nativeOrigins|Where-Object{[IO.Path]::GetFileName($_.path) -ceq "origin.$($Candidate.record.originBuildId).json"})
    if ($retainedOrigin.Count -ne 1) { throw 'retained_authenticated_origin_missing' }
    $originPath=$retainedOrigin[0].path
  }
  if (-not (Test-Path -LiteralPath $originPath)) {
    $null=Invoke-ValidatorRead @('builds','describe',$Candidate.record.originBuildId,"--project=$($script:c.project)","--region=$($script:c.region)",'--format=json') $originPath
  }
  $captured=@()
  foreach ($name in @('image-sbom.cdx.json','image-provenance.json','image-vulnerabilities.json')) {
    $uri="gs://$($Candidate.substitutions._EVIDENCE_BUCKET)/$($Candidate.substitutions._EVIDENCE_PREFIX)/$name"
    $metadataPath=Join-Path $script:directory "$($Candidate.key).$($Candidate.id).$name.metadata.json"
    $m=Invoke-ValidatorRead @('storage','objects','describe',$uri,'--format=json') $metadataPath
    if ([string]$m.generation -notmatch '^\d+$' -or $m.bucket -cne $Candidate.substitutions._EVIDENCE_BUCKET -or $m.name -cne "$($Candidate.substitutions._EVIDENCE_PREFIX)/$name" -or -not $m.md5_hash) { throw 'authenticated_object_identity_generation_missing' }
    $contentPath=Join-Path $script:directory "$($Candidate.key).$($Candidate.id).$name"
    if (Test-Path -LiteralPath $contentPath) { throw 'validator_object_content_already_exists' }
    $previousPreference=$ErrorActionPreference
    try { $ErrorActionPreference='Continue'; $null=& $script:gcloudCommand storage cp "$uri#$($m.generation)" $contentPath --quiet 2> "$contentPath.stderr.txt"; $downloadExit=$LASTEXITCODE }
    finally { $ErrorActionPreference=$previousPreference }
    if ($downloadExit -ne 0) { throw 'authenticated_generation_locked_download_failed' }
    $bytes=[IO.File]::ReadAllBytes($contentPath)
    $md5=[Convert]::ToBase64String([Security.Cryptography.MD5]::Create().ComputeHash($bytes))
    if ($md5 -cne $m.md5_hash) { throw 'authenticated_object_download_md5_mismatch' }
    $captured += [pscustomobject]@{uri=$uri; generation=[string]$m.generation; md5=$md5; sha256=(Get-ValidatorHash $contentPath); metadataPath=$metadataPath; contentPath=$contentPath}
  }
  # A caller's older paths never substitute for native readbacks. Compare bindings
  # to the same fresh objects, then evaluate these authenticated bytes.
  if ($script:Mode -eq 'Proof') {
    if (-not $script:BuildPath -or -not $script:Objects -or @($script:Objects).Count -ne 3) { throw 'caller_native_build_and_three_objects_required' }
    $suppliedBuild=Get-Content -LiteralPath $script:BuildPath -Raw|ConvertFrom-Json
    if ($suppliedBuild.id -cne $NativeBuild.id -or $suppliedBuild.name -cne $NativeBuild.name -or $suppliedBuild.status -cne $NativeBuild.status -or ($suppliedBuild.substitutions|ConvertTo-Json -Depth 30 -Compress) -cne ($NativeBuild.substitutions|ConvertTo-Json -Depth 30 -Compress)) { throw 'caller_build_disagrees_with_authenticated_readback' }
    foreach ($o in $captured) {
      $match=@($script:Objects|Where-Object{$_.uri -ceq $o.uri})
      if ($match.Count -ne 1 -or $match[0].generation -cne $o.generation -or $match[0].md5 -cne $o.md5 -or $match[0].sha256 -cne $o.sha256 -or (Get-ValidatorHash $match[0].contentPath) -cne $o.sha256) { throw 'caller_object_disagrees_with_authenticated_readback' }
    }
  }
  $proofDirectory=Join-Path $script:directory "$($Candidate.key).verification"
  $null=New-Item -ItemType Directory -Path $proofDirectory
  return Invoke-ValidatorCore ([ordered]@{mode='Proof'; continuation=$script:c; job=$Candidate; buildPath=$NativeBuildPath; originPath=$originPath; objects=$captured; outputDirectory=$proofDirectory}) "$($Candidate.key).proof"
}
$corePath=Join-Path $PSScriptRoot 'signing-validator-native-20261006.cjs'
$expectedCoreSha256='6ef8ea799a4523093551ca01cf607f5a728d7e4a8dab6c1248ec2450964aa599'
if ((Get-ValidatorHash $corePath) -cne $expectedCoreSha256) { throw 'validator_core_pin_mismatch' }
$onWindows = [IO.Path]::DirectorySeparatorChar -eq '\'
$nodeName = if ($onWindows) { 'node.exe' } else { 'node' }
$gcloudName = if ($onWindows) { 'gcloud.ps1' } else { 'gcloud' }
$nodeCommand=(Get-Command $nodeName -ErrorAction Stop).Source
$gcloudCommand=(Get-Command $gcloudName -ErrorAction Stop).Source
$c=if ($Continuation -is [string]) {Get-Content -LiteralPath $Continuation -Raw|ConvertFrom-Json} else {$Continuation}
if (-not $OutputDirectory) { $OutputDirectory=Join-Path (Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'artifacts\deploy\signing-validation') ('signing-validator-readback-'+[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')+'-'+[Guid]::NewGuid().ToString('N')) }
if (Test-Path -LiteralPath $OutputDirectory) { throw 'validator_attempt_directory_already_exists' }
$directory=[IO.Path]::GetFullPath($OutputDirectory)
$null=New-Item -ItemType Directory -Path $directory
Write-ValidatorImmutable (Join-Path $directory 'consumed-continuation.json') $c
$inventory=Invoke-ValidatorCore ([ordered]@{mode='Inventory';continuation=$c}) 'inventory'
if (-not $inventory.valid) { throw $inventory.blocker }
$resumeIndex=$null; $retainedResults=@()
if ($RetainedProofIndex) {
  if ($Mode -cne 'Check' -or $RetainedProofIndexSha256 -notmatch '^[a-f0-9]{64}$' -or (Get-ValidatorHash $RetainedProofIndex) -cne $RetainedProofIndexSha256) { throw 'retained_authenticated_index_pin_required' }
  $resumeIndex=Get-Content -LiteralPath $RetainedProofIndex -Raw|ConvertFrom-Json
  if ($resumeIndex.schema -eq 2 -and $resumeIndex.kind -ceq 'authenticated-successful14') {
    if ($resumeIndex.originalRecords -ne 38 -or $resumeIndex.originalSubmittedIds -ne 15 -or @($resumeIndex.nativeBuilds).Count -ne 15 -or @($resumeIndex.retainedProofs).Count -ne 14) { throw 'retained_successful_exact_inventory_required' }
    foreach ($pin in @($resumeIndex.sourceContinuation,$resumeIndex.authenticatedProject)+@($resumeIndex.nativeBuilds)) { if ((Get-ValidatorHash $pin.path) -cne $pin.sha256) { throw 'retained_authenticated_capture_changed' } }
    $priorContinuation=Get-Content -LiteralPath $resumeIndex.sourceContinuation.path -Raw|ConvertFrom-Json
    if (-not $priorContinuation.rootReviewed -or -not $priorContinuation.submissionReady) { throw 'retained_successful_prior_admission_required' }
    # Only the reviewed executor revision/config and wrapper pin may advance;
    # the newly admitted signing digest is appended without dropping old ones.
    $priorContinuation.executorCommit=$resumeIndex.continuationDelta.executorCommit
    $priorContinuation.executorConfigDigest=$resumeIndex.continuationDelta.executorConfigDigest
    $priorContinuation.validator.sha256=$resumeIndex.continuationDelta.validatorSha256
    if ($priorContinuation.executorConfigDigest -notin $priorContinuation.acceptedSigningConfigDigests) { $priorContinuation.acceptedSigningConfigDigests=@($priorContinuation.acceptedSigningConfigDigests)+@($priorContinuation.executorConfigDigest) }
    if ((Get-ValidatorHash $c.validator.path) -cne $c.validator.sha256 -or ($priorContinuation|ConvertTo-Json -Depth 100 -Compress) -cne ($c|ConvertTo-Json -Depth 100 -Compress)) { throw 'retained_successful_unapproved_continuation_delta' }
    if (@($resumeIndex.nativeBuilds.id|Sort-Object -Unique).Count -ne 15 -or @($resumeIndex.retainedProofs.id|Sort-Object -Unique).Count -ne 14) { throw 'retained_successful_duplicate_native_id' }
    foreach ($native in @($resumeIndex.nativeBuilds)) {
      $job=@($c.jobs|Where-Object{$_.id -ceq $native.id -and $_.key -ceq $native.key})
      $build=Get-Content -LiteralPath $native.path -Raw|ConvertFrom-Json
      if ($job.Count -ne 1 -or $build.id -cne $native.id -or $build.projectId -cne $c.project -or $build.name -cne "projects/687844045024/locations/$($c.region)/builds/$($native.id)" -or $build.serviceAccount -cne $c.serviceAccount -or ($build.substitutions|ConvertTo-Json -Depth 30 -Compress) -cne ($job[0].substitutions|ConvertTo-Json -Depth 30 -Compress)) { throw 'retained_successful_native_id_binding_mismatch' }
      if ($native.key -ceq 'keycloak') { if ($build.status -cne 'FAILURE') { throw 'retained_original_failed_status_changed' } }
      elseif ($build.status -cne 'SUCCESS') { throw 'retained_successful_native_status_changed' }
    }
    $projectPath=$resumeIndex.authenticatedProject.path
    $admission=Invoke-ValidatorCore ([ordered]@{mode='Admission';continuation=$c}) 'retained.current-admission'
    if (-not $admission.valid) { throw $admission.blocker }
    foreach ($retained in @($resumeIndex.retainedProofs)) {
      foreach ($pin in @($retained.request,$retained.result,$retained.build,$retained.origin,$retained.project)+@($retained.objects|ForEach-Object{$_.metadata;$_.content})) { if ((Get-ValidatorHash $pin.path) -cne $pin.sha256) { throw 'retained_authenticated_capture_changed' } }
      $request=Get-Content -LiteralPath $retained.request.path -Raw|ConvertFrom-Json
      $oldProof=Get-Content -LiteralPath $retained.result.path -Raw|ConvertFrom-Json
      $job=@($c.jobs|Where-Object{$_.id -ceq $retained.id -and $_.key -ceq $retained.key})
      $prior=Get-Content -LiteralPath $resumeIndex.sourceContinuation.path -Raw|ConvertFrom-Json
      if ($job.Count -ne 1 -or $retained.key -ceq 'keycloak' -or $oldProof.valid -ne $true -or $oldProof.proof.buildId -cne $retained.id -or ($request.continuation|ConvertTo-Json -Depth 100 -Compress) -cne ($prior|ConvertTo-Json -Depth 100 -Compress) -or ($request.job|ConvertTo-Json -Depth 100 -Compress) -cne ($job[0]|ConvertTo-Json -Depth 100 -Compress)) { throw 'retained_successful_request_result_binding_mismatch' }
      if (($job[0].record|ConvertTo-Json -Depth 30 -Compress) -cne ($c.effectiveRecords|Where-Object{$_.key -ceq $retained.key}|ConvertTo-Json -Depth 30 -Compress) -or $request.buildPath -cne $retained.build.path -or $request.originPath -cne $retained.origin.path -or $request.projectPath -cne $retained.project.path -or $retained.project.sha256 -cne $resumeIndex.authenticatedProject.sha256 -or @($request.objects).Count -ne 3 -or @($retained.objects).Count -ne 3) { throw 'retained_successful_record_capture_binding_mismatch' }
      foreach ($object in @($request.objects)) {
        $pin=@($retained.objects|Where-Object{$_.uri -ceq $object.uri})
        $frozen=@($oldProof.proof.objects|Where-Object{$_.uri -ceq $object.uri})
        if ($pin.Count -ne 1 -or $frozen.Count -ne 1 -or $object.contentPath -cne $pin[0].content.path -or $object.metadataPath -cne $pin[0].metadata.path -or $object.sha256 -cne $pin[0].content.sha256 -or $object.generation -cne $frozen[0].generation -or $object.md5 -cne $frozen[0].md5 -or $object.sha256 -cne $frozen[0].sha256) { throw 'retained_successful_object_binding_mismatch' }
      }
      $proofDirectory=Join-Path $directory "$($retained.key).verification"
      $null=New-Item -ItemType Directory -Path $proofDirectory
      $proof=Invoke-ValidatorCore ([ordered]@{mode='Proof';continuation=$c;job=$job[0];buildPath=$request.buildPath;originPath=$request.originPath;objects=@($request.objects);outputDirectory=$proofDirectory}) "$($retained.key).proof" | Select-Object valid,blocker,proof,verifiedNativeConditions
      if ($proof.valid -ne $true) { throw $proof.blocker }
      $retainedResults += [pscustomobject]@{key=$retained.key;id=$retained.id;nativeStatus='SUCCESS';nativeProofEligible=$true;admitted=$true;blocker=$null;proof=$proof.proof;verifiedNativeConditions=$null;retainedProof=$retained.result}
    }
    $failed=@($resumeIndex.nativeBuilds|Where-Object{$_.key -ceq 'keycloak'})
    if ($failed.Count -ne 1) { throw 'retained_original_failed_id_missing' }
    $retainedResults += [pscustomobject]@{key='keycloak';id=$failed[0].id;nativeStatus='FAILURE';nativeProofEligible=$false;admitted=$false;blocker='native_signing_not_success';historicalOnly=$true;proof=$null;verifiedNativeConditions=$null;retainedBuild=$failed[0]}
  } else {
  if ($resumeIndex.schema -ne 1 -or $resumeIndex.originalRecords -ne 38 -or $resumeIndex.originalSubmittedIds -ne 15 -or @($resumeIndex.nativeBuilds).Count -ne 15 -or @($resumeIndex.retainedProofs).Count -ne 9 -or @($resumeIndex.missingKeys).Count -ne 5) { throw 'retained_authenticated_exact_inventory_required' }
  foreach ($pin in @($resumeIndex.sourceContinuation,$resumeIndex.authenticatedProject)+@($resumeIndex.nativeBuilds)+@($resumeIndex.nativeOrigins)+@($resumeIndex.retainedProofs|ForEach-Object{$_.request;$_.result})) { if ((Get-ValidatorHash $pin.path) -cne $pin.sha256) { throw 'retained_authenticated_capture_changed' } }
  $priorContinuation=Get-Content -LiteralPath $resumeIndex.sourceContinuation.path -Raw|ConvertFrom-Json
  if (($priorContinuation|ConvertTo-Json -Depth 100 -Compress) -cne ($c|ConvertTo-Json -Depth 100 -Compress)) { throw 'retained_proof_consumed_admission_changed' }
  foreach ($retained in @($resumeIndex.retainedProofs)) {
    $proof=Get-Content -LiteralPath $retained.result.path -Raw|ConvertFrom-Json
    $request=Get-Content -LiteralPath $retained.request.path -Raw|ConvertFrom-Json
    if ($proof.valid -or -not $proof.verifiedNativeConditions -or $proof.verifiedNativeConditions.buildId -cne $retained.id -or [DateTimeOffset]::Parse($retained.expiresAt) -le [DateTimeOffset]::UtcNow) { throw 'retained_native_eligibility_changed_or_expired' }
    foreach ($object in @($request.objects)) { if ((Get-ValidatorHash $object.contentPath) -cne $object.sha256) { throw 'retained_authenticated_object_bytes_changed' } }
    $retainedResults += [pscustomobject]@{key=$retained.key;id=$retained.id;nativeStatus='SUCCESS';nativeProofEligible=$true;admitted=$false;blocker=$proof.blocker;verifiedNativeConditions=$proof.verifiedNativeConditions;retainedProof=$retained.result}
  }
  $failed=@($resumeIndex.nativeBuilds|Where-Object{$_.key -ceq 'keycloak'})
  if ($failed.Count -ne 1) { throw 'retained_original_failed_id_missing' }
  $failedBuild=Get-Content -LiteralPath $failed[0].path -Raw|ConvertFrom-Json
  if ($failedBuild.status -cne 'FAILURE') { throw 'retained_original_failed_status_changed' }
  $retainedResults += [pscustomobject]@{key='keycloak';id=$failedBuild.id;nativeStatus=$failedBuild.status;nativeProofEligible=$false;admitted=$false;blocker='native_signing_not_success';retainedBuild=$failed[0]}
  $projectPath=$resumeIndex.authenticatedProject.path
  }
} else {
  $projectPath=Join-Path $directory 'authenticated-project.json'
  $null=Invoke-ValidatorRead @('projects','describe',$c.project,'--format=json') $projectPath
}
if ($Mode -eq 'Admission') {
  $result=Invoke-ValidatorCore ([ordered]@{mode='Admission';continuation=$c}) 'admission'
  if (-not $result.valid) { throw $result.blocker }
  # Replacement origin files are independently compared with authenticated builds.
  foreach ($replacement in @($c.replacements)) {
    $native=Invoke-ValidatorRead @('builds','describe',$replacement.effective.originBuildId,"--project=$($c.project)","--region=$($c.region)",'--format=json') (Join-Path $directory "replacement.$($replacement.key).origin.json")
    $declared=Get-Content -LiteralPath $replacement.originEvidence.path -Raw|ConvertFrom-Json
    if (($declared|ConvertTo-Json -Depth 100 -Compress) -cne ($native|ConvertTo-Json -Depth 100 -Compress)) { throw 'replacement_origin_differs_from_authenticated_native_build' }
  }
  return $true
}
$results=@($retainedResults); $builds=@()
$candidates=if ($Mode -eq 'Proof') {@($Job)} elseif ($resumeIndex -and $resumeIndex.schema -eq 2) {@()} elseif ($resumeIndex) {@($c.jobs|Where-Object{$_.key -in $resumeIndex.missingKeys})} else {@($c.jobs)}
# Resolve every known native ID before evaluating successes. A failure cannot hide
# a later submission, including the originally late kubectl SUCCESS.
foreach ($candidate in $candidates) {
  $capturePath=Join-Path $directory "$($candidate.key).$($candidate.id).build.json"
  try {
    if ($resumeIndex) {
      $retainedBuild=@($resumeIndex.nativeBuilds|Where-Object{$_.id -ceq $candidate.id -and $_.key -ceq $candidate.key})
      if ($retainedBuild.Count -ne 1) { throw 'retained_authenticated_native_id_missing' }
      $capturePath=$retainedBuild[0].path
      $native=Get-Content -LiteralPath $capturePath -Raw|ConvertFrom-Json
    } else { $native=Invoke-ValidatorRead @('builds','describe',$candidate.id,"--project=$($c.project)","--region=$($c.region)",'--format=json') $capturePath }
    $builds += [pscustomobject]@{job=$candidate;native=$native;path=$capturePath}
  } catch { $results += [pscustomobject]@{key=$candidate.key;id=$candidate.id;nativeStatus='UNKNOWN';nativeProofEligible=$false;admitted=$false;blocker=$_.Exception.Message;proof=$null;verifiedNativeConditions=$null} }
}
foreach ($b in $builds) {
  if ($b.native.status -cne 'SUCCESS') { $results += [pscustomobject]@{key=$b.job.key;id=$b.job.id;nativeStatus=$b.native.status;nativeProofEligible=$false;admitted=$false;blocker='native_signing_not_success';proof=$null;verifiedNativeConditions=$null}; continue }
  try {
    $proof=Get-ValidatorNativeProof $b.job $b.native $b.path | Select-Object valid,blocker,proof,verifiedNativeConditions
    $results += [pscustomobject]@{key=$b.job.key;id=$b.job.id;nativeStatus=$b.native.status;nativeProofEligible=($proof.valid -or $null -ne $proof.verifiedNativeConditions);admitted=$proof.valid;blocker=$proof.blocker;proof=$proof.proof;verifiedNativeConditions=$proof.verifiedNativeConditions}
  } catch { $results += [pscustomobject]@{key=$b.job.key;id=$b.job.id;nativeStatus=$b.native.status;nativeProofEligible=$false;admitted=$false;blocker=$_.Exception.Message;proof=$null;verifiedNativeConditions=$null} }
}
$report=[ordered]@{schema=1;mode=$Mode;authenticatedReadOnly=$true;originalRecords=38;submittedIds=$(if($resumeIndex){15}else{@($candidates).Count});retainedProofIndex=$RetainedProofIndex;retainedProofIndexSha256=$RetainedProofIndexSha256;newNativeIdReads=$(if($resumeIndex){0}else{@($candidates).Count});nativeSuccesses=@($results|Where-Object{$_.nativeStatus -ceq 'SUCCESS'}).Count;nativeProofEligibleReuses=@($results|Where-Object{$_.nativeProofEligible}).Count;admittedReuses=@($results|Where-Object{$_.admitted}).Count;rootExecutorAdmissionPending=(-not $c.rootReviewed -or -not $c.submissionReady -or -not $c.executorConfigDigest);allAdmitted=(@($results|Where-Object{-not $_.admitted}).Count -eq 0);results=$results;receiptDirectory=$directory;cloudSubmissions=0;remoteObjectWrites=0;permissionsChanges=0;deployments=0}
$reportPath=Join-Path $directory 'report.json'
Write-ValidatorImmutable $reportPath $report
if ($Mode -eq 'Proof') {
  if (-not $report.allAdmitted) { throw ($results|Where-Object{-not $_.admitted}|Select-Object -First 1).blocker }
  return $true
}
[pscustomobject]@{receipt=$reportPath;sha256=(Get-ValidatorHash $reportPath);nativeSuccesses=$report.nativeSuccesses;nativeProofEligibleReuses=$report.nativeProofEligibleReuses;admittedReuses=$report.admittedReuses;rootExecutorAdmissionPending=$report.rootExecutorAdmissionPending;blockers=@($results.blocker|Sort-Object -Unique)}|ConvertTo-Json -Depth 10 -Compress
