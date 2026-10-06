# Extracted continuation delta. No invocation occurs when this file is dot-sourced.
function Get-SigningContinuationHash {
  param([string]$Path)
  $stream = [IO.File]::OpenRead($Path)
  try { return ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
  finally { $stream.Dispose() }
}
function Write-SigningContinuationImmutable {
  param([string]$Path, $Document)
  $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try {
    $bytes = [Text.UTF8Encoding]::new($false).GetBytes(($Document | ConvertTo-Json -Depth 40) + "`n")
    $stream.Write($bytes, 0, $bytes.Length)
  } finally { $stream.Dispose() }
}
function Read-SigningContinuation {
  param([string]$Path, [string]$Sha256)
  if ($Sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $Path) -cne $Sha256) { throw 'Signing continuation admission hash mismatch.' }
  $c = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
  if ($c.schema -ne 1 -or $c.runId -cne $RunId -or $c.project -cne $project -or $c.region -cne $region) { throw 'Signing continuation target mismatch.' }
  foreach ($pin in @($c.original.run, $c.original.manifest, $c.validator, $c.currentSigningConfig, $c.currentSecurityPolicy) + @($c.replacements | ForEach-Object { $_.originEvidence })) {
    if (-not $pin.path -or $pin.sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Signing continuation immutable input/validator proof missing or mismatched.' }
  }
  $original = Get-Content -LiteralPath $c.original.manifest.path -Raw | ConvertFrom-Json
  if (@($original.records).Count -ne 38 -or @($c.effectiveRecords).Count -ne 38 -or @($c.effectiveRecords.key | Sort-Object -Unique).Count -ne 38) { throw 'Signing continuation requires exactly 38 unique original/effective records.' }
  if (@($c.replacements | ForEach-Object { $_.key } | Sort-Object -Unique).Count -ne @($c.replacements).Count) { throw 'Duplicate signing replacement.' }
  foreach ($old in @($original.records)) {
    $effective = @($c.effectiveRecords | Where-Object { $_.key -ceq $old.key })
    $replacement = @($c.replacements | Where-Object { $_.key -ceq $old.key })
    if ($effective.Count -ne 1 -or $replacement.Count -gt 1) { throw 'Signing continuation record set mismatch.' }
    $oldJson = $old | ConvertTo-Json -Compress -Depth 20
    if ($replacement.Count -eq 1) {
      if (($replacement[0].original | ConvertTo-Json -Compress -Depth 20) -cne $oldJson -or
          ($replacement[0].effective | ConvertTo-Json -Compress -Depth 20) -cne ($effective[0] | ConvertTo-Json -Compress -Depth 20)) { throw 'Signing replacement does not bind original/effective record.' }
    } elseif (($effective[0] | ConvertTo-Json -Compress -Depth 20) -cne $oldJson) { throw 'Unapproved signing record replacement.' }
    if ($effective[0].imageRef -notmatch '@sha256:[a-f0-9]{64}$' -or -not $effective[0].originBuildId) { throw 'Signing requires immutable image and actual origin.' }
  }
  if (@($c.jobs | ForEach-Object { $_.id } | Sort-Object -Unique).Count -ne @($c.jobs).Count) { throw 'Duplicate signing Cloud Build id.' }
  # Inventory includes submissions beyond the first historical failed readback.
  foreach ($file in @(Get-ChildItem -LiteralPath $c.original.submissionDirectory -Filter '*.submitted.json' -File)) {
    $submitted = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
    $match = @($c.jobs | Where-Object { $_.id -ceq $submitted.id })
    if (-not $submitted.id -or $match.Count -ne 1 -or $match[0].key -cne $file.Name.Replace('.submitted.json', '')) { throw 'Signing submitted-id inventory incomplete.' }
    if ([IO.Path]::GetFullPath($match[0].originalSubmitted.path) -cne $file.FullName -or
        (Get-SigningContinuationHash $file.FullName) -cne $match[0].originalSubmitted.sha256) { throw 'Signing original native submission bytes changed.' }
  }
  $oldRun = Get-Content -LiteralPath $c.original.run.path -Raw | ConvertFrom-Json
  if ($oldRun.runId -cne $RunId -or $oldRun.source.commit -cne $c.originalSourceCommit -or $oldRun.config.digest -cne $c.originalConfigDigest -or $oldRun.source.remoteUrl -cne $c.sourceUri -or $project -cne 'veyviz-staging') { throw 'Signing original sourceRunId binding mismatch.' }
  if ($c.currentSigningConfig.path -cne $signingCloudBuildConfigPath -or $c.serviceAccount -cne "projects/$project/serviceAccounts/$project-release-build@$project.iam.gserviceaccount.com" -or $c.kmsKey -notmatch "^gcpkms://projects/$([regex]::Escape($project))/locations/$([regex]::Escape($region))/keyRings/[^/]+/cryptoKeys/[^/]+$" -or $c.evidenceBucket -notmatch '^[a-z0-9][a-z0-9._-]+$') { throw 'Signing executor config/KMS/identity binding mismatch.' }
  foreach ($job in @($c.jobs)) { Assert-SigningContinuationJob $c $job }
  # This MUST be a real reviewed validator, not a synthetic receipt/status acceptance.
  # Admission checks origin evidence, exact signed config/steps, current vulnerability
  # policy compatibility/fresh security, KMS and authenticated generation/hash contract.
  $admitted = & $c.validator.path -Mode Admission -Continuation $c
  if ($admitted -ne $true) { throw 'Signing authenticated validator admission refused.' }
  return $c
}
function Assert-SigningContinuationJob {
  param($Continuation, $Job)
  if (-not $Job.id -or $Job.key -cne $Job.record.key -or $Job.signingConfigDigest -notin $Continuation.acceptedSigningConfigDigests) { throw 'Signing job binding missing.' }
  $old = Get-Content -LiteralPath $Continuation.original.manifest.path -Raw | ConvertFrom-Json
  $record = @(@($old.records) + @($Continuation.effectiveRecords) | Where-Object { ($_.key -ceq $Job.key) -and (($_ | ConvertTo-Json -Compress -Depth 20) -ceq ($Job.record | ConvertTo-Json -Compress -Depth 20)) })
  if (-not $record.Count) { throw 'Signing Cloud Build record is outside admitted original/effective records.' }
  $revision = Resolve-RecordSourceRevision -RunSourceRevision $Continuation.originalSourceCommit -Record $Job.record
  $expected = [ordered]@{_IMAGE_REF=$Job.record.imageRef; _KMS_KEY_REF=$Continuation.kmsKey; _SOURCE_URI=$Continuation.sourceUri; _SOURCE_REVISION=$revision; _ORIGIN_BUILD_ID=$Job.record.originBuildId; _IMAGE_CLASSIFICATION=$Job.record.classification; _MIRRORED_SOURCE=$Job.record.mirroredSource; _RELEASE_SERVICE_ACCOUNT=$Continuation.serviceAccount; _RELEASE_CONFIG_DIGEST=$Job.signingConfigDigest; _EVIDENCE_BUCKET=$Continuation.evidenceBucket}
  foreach ($entry in $expected.GetEnumerator()) {
    $actual = $Job.substitutions.PSObject.Properties[$entry.Key]
    if ($null -eq $actual -or [string]$actual.Value -cne [string]$entry.Value) { throw "Signing admitted job substitution mismatch: $($entry.Key)." }
  }
  if ($Job.substitutions._EVIDENCE_PREFIX -notmatch "^release-evidence/$([regex]::Escape($RunId))/(?:continuations/[A-Za-z0-9_-]+/)?$([regex]::Escape($Job.key))$") { throw 'Signing admitted job evidence prefix mismatch.' }
}
function Assert-SigningContinuationResume {
  param($Existing, $CurrentSource, $CurrentConfig)
  if (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -notin @('Signing', 'Runtime') -or $SkipImageSigning) { throw 'Signing continuation is permitted only for Signing or Runtime alone.' }
  $c = Read-SigningContinuation $SigningContinuationPath $SigningContinuationSha256
  if ((Get-SigningContinuationHash $runManifestPath) -cne $c.original.run.sha256 -or
      $Existing.source.commit -cne $c.originalSourceCommit -or $Existing.config.digest -cne $c.originalConfigDigest -or
      $CurrentSource.commit -cne $c.executorCommit -or $CurrentConfig.digest -cne $c.executorConfigDigest -or -not $CurrentSource.clean) { throw 'Signing continuation sourceRunId admission mismatch.' }
  $pushed = Get-SourceProvenance -RequirePushed
  if ($pushed.commit -cne $CurrentSource.commit) { throw 'Signing continuation executor is not the admitted pushed commit.' }
}
function Invoke-SigningContinuationReadback {
  param($Continuation, $Job, [string]$AttemptDirectory)
  Assert-SigningContinuationJob $Continuation $Job
  $buildPath = Join-Path $AttemptDirectory "$($Job.key).$($Job.id).describe.json"
  Invoke-NativeCapture -Stage 'Signing' -FilePath $gcloudCommand -Arguments @('builds', 'describe', $Job.id, "--project=$project", "--region=$region", '--format=json') -OutputPath $buildPath
  $build = Get-Content -LiteralPath $buildPath -Raw | ConvertFrom-Json
  if ($build.id -cne $Job.id -or $build.projectId -cne $project -or $build.name -cne "projects/687844045024/locations/$region/builds/$($Job.id)" -or $build.serviceAccount -cne $Continuation.serviceAccount) { throw 'Signing native Cloud Build identity mismatch.' }
  foreach ($property in $Job.substitutions.PSObject.Properties) {
    $actual = $build.substitutions.PSObject.Properties[$property.Name]
    if ($null -eq $actual -or [string]$actual.Value -cne [string]$property.Value) { throw "Signing native substitution mismatch: $($property.Name)." }
  }
  if ($build.status -ne 'SUCCESS') { return [pscustomobject]@{ key=$Job.key; buildId=$Job.id; status=$build.status; proof=$null } }
  if (-not @($build.steps).Count -or @($build.steps | Where-Object { $_.status -ne 'SUCCESS' }).Count) { throw 'Signing native successful build has incomplete steps.' }
  $objects = @()
  foreach ($name in @('image-sbom.cdx.json', 'image-provenance.json', 'image-vulnerabilities.json')) {
    $uri = "gs://$($Job.substitutions._EVIDENCE_BUCKET)/$($Job.substitutions._EVIDENCE_PREFIX)/$name"
    $metadataPath = Join-Path $AttemptDirectory "$($Job.key).$($Job.id).$name.object.json"
    Invoke-NativeCapture -Stage 'Signing' -FilePath $gcloudCommand -Arguments @('storage', 'objects', 'describe', $uri, '--format=json') -OutputPath $metadataPath
    $metadata = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
    if ([string]$metadata.generation -notmatch '^\d+$' -or -not $metadata.md5_hash -or $metadata.bucket -cne $Job.substitutions._EVIDENCE_BUCKET -or $metadata.name -cne "$($Job.substitutions._EVIDENCE_PREFIX)/$name") { throw 'Signing authenticated object identity/generation/hash missing.' }
    $contentPath = Join-Path $AttemptDirectory "$($Job.key).$($Job.id).$name"
    Invoke-NativeCommand -Stage 'Signing' -FilePath $gcloudCommand -Arguments @('storage', 'cp', "$uri#$($metadata.generation)", $contentPath, '--quiet')
    $content = [IO.File]::ReadAllBytes($contentPath)
    if ([Convert]::ToBase64String([Security.Cryptography.MD5]::Create().ComputeHash($content)) -cne $metadata.md5_hash) { throw 'Signing authenticated object content hash mismatch.' }
    $objects += [pscustomobject]@{uri=$uri; generation=[string]$metadata.generation; md5=$metadata.md5_hash; sha256=(Get-SigningContinuationHash $contentPath); metadataPath=$metadataPath; contentPath=$contentPath}
  }
  $verified = & $Continuation.validator.path -Mode Proof -Continuation $Continuation -Job $Job -BuildPath $buildPath -Objects $objects
  if ($verified -ne $true) { throw 'Signing authenticated security/policy proof refused.' }
  return [pscustomobject]@{key=$Job.key; imageRef=$Job.record.imageRef; originBuildId=$Job.record.originBuildId; classification=$Job.record.classification; kmsKey=$Job.substitutions._KMS_KEY_REF; buildId=$Job.id; status='SUCCESS'; sourceRevision=$Job.substitutions._SOURCE_REVISION; releaseConfigDigest=$Job.substitutions._RELEASE_CONFIG_DIGEST; currentSecurityPolicy=$Continuation.currentSecurityPolicy; validator=$Continuation.validator; objects=$objects; buildPath=$buildPath; buildSHA256=(Get-SigningContinuationHash $buildPath)}
}
function Invoke-SigningContinuation {
  param([switch]$ReadOnly)
  $c = Read-SigningContinuation $SigningContinuationPath $SigningContinuationSha256
  if ($SigningAttemptId -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$') { throw 'Signing requires a new immutable attempt id.' }
  $attemptDirectory = Join-Path $signingEvidenceDir "continuations\$SigningAttemptId"
  if (Test-Path -LiteralPath $attemptDirectory) { throw 'Signing attempt id already exists; choose a new attempt.' }
  New-Item -ItemType Directory -Path $attemptDirectory | Out-Null
  Write-SigningContinuationImmutable (Join-Path $attemptDirectory 'admission.json') $c
  $jobs = @($c.jobs)
  # Intent is persisted before submit. If native capture returned but the process died
  # before the wrapper was written, recover its ID from that capture; never submit twice.
  foreach ($file in @(Get-ChildItem -LiteralPath $signingEvidenceDir -Filter '*.planned.json' -Recurse -File | Where-Object { $_.FullName.StartsWith((Join-Path $signingEvidenceDir 'continuations')) })) {
    $job = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
    $nativePath = $file.FullName.Replace('.planned.json', '.native-submit.json')
    if (-not (Test-Path -LiteralPath $nativePath)) { throw 'Signing prior submit outcome is ambiguous; authenticate its native ID before retry.' }
    $submitted = Get-Content -LiteralPath $nativePath -Raw | ConvertFrom-Json
    if (-not $submitted.id) { throw 'Signing prior submit outcome is ambiguous; authenticate its native ID before retry.' }
    $job.id = [string]$submitted.id
    Assert-SigningContinuationJob $c $job
    if (@($jobs | Where-Object { $_.id -ceq $job.id }).Count -eq 0) { $jobs += $job }
  }
  $readbacks = @(); $errors = @()
  foreach ($job in $jobs) {
    try { $readbacks += Invoke-SigningContinuationReadback $c $job $attemptDirectory }
    catch { $errors += "$($job.id): $($_.Exception.Message)" }
  }
  Write-SigningContinuationImmutable (Join-Path $attemptDirectory 'prior-readbacks.json') ([pscustomobject]@{results=$readbacks; errors=$errors})
  if ($errors.Count) { throw 'Signing prior submitted proofs refused; all submitted IDs were attempted before any new job.' }
  $proofs = @(); $pending = @(); $toSubmit = @()
  foreach ($record in @($c.effectiveRecords)) {
    $same = @($jobs | Where-Object { ($_.record | ConvertTo-Json -Compress -Depth 20) -ceq ($record | ConvertTo-Json -Compress -Depth 20) })
    $sameIds = @($same | ForEach-Object { $_.id })
    $successful = @($readbacks | Where-Object { $_.status -eq 'SUCCESS' -and $_.buildId -in $sameIds })
    if ($successful.Count) { $proofs += $successful[-1]; continue }
    if (@($readbacks | Where-Object { $_.buildId -in $sameIds -and $_.status -in @('PENDING','QUEUED','WORKING') }).Count) { $pending += $record.key; continue }
    if ($ReadOnly) { $pending += $record.key; continue }
    if ($record.key -notin $c.newEligibleKeys -or @($same | Where-Object { $_.id -notin $c.retryBuildIds }).Count) { throw "Signing record $($record.key) is not admitted for a new attempt." }
    $toSubmit += $record
  }
  # Resolve eligibility for the entire remaining set before the first paid signing job.
  foreach ($record in $toSubmit) {
    $recordRevision = Resolve-RecordSourceRevision -RunSourceRevision $c.originalSourceCommit -Record $record
    $configDigest = $c.executorConfigDigest
    $subs = [ordered]@{_IMAGE_REF=$record.imageRef; _KMS_KEY_REF=$c.kmsKey; _SOURCE_URI=$c.sourceUri; _SOURCE_REVISION=$recordRevision; _ORIGIN_BUILD_ID=$record.originBuildId; _IMAGE_CLASSIFICATION=$record.classification; _MIRRORED_SOURCE=$record.mirroredSource; _RELEASE_SERVICE_ACCOUNT=$c.serviceAccount; _RELEASE_CONFIG_DIGEST=$configDigest; _EVIDENCE_BUCKET=$c.evidenceBucket; _EVIDENCE_PREFIX="release-evidence/$RunId/continuations/$SigningAttemptId/$($record.key)"}
    $submissionPath = Join-Path $attemptDirectory "$($record.key).native-submit.json"
    $job = [pscustomobject]@{key=$record.key; id=''; record=$record; substitutions=[pscustomobject]$subs; signingConfigDigest=$configDigest}
    Write-SigningContinuationImmutable (Join-Path $attemptDirectory "$($record.key).planned.json") $job
    Invoke-NativeCapture -Stage 'Signing' -FilePath $gcloudCommand -Arguments @('builds','submit','--no-source',"--project=$project", "--region=$region", "--service-account=$($c.serviceAccount)", "--config=$signingCloudBuildConfigPath", "--substitutions=$(($subs.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ',')", '--async','--format=json','--quiet') -OutputPath $submissionPath
    $submission = Get-Content -LiteralPath $submissionPath -Raw | ConvertFrom-Json
    if (-not $submission.id) { throw 'Signing submit identity is ambiguous; refuse automatic retry.' }
    $job.id = [string]$submission.id
    Write-SigningContinuationImmutable (Join-Path $attemptDirectory "$($record.key).submitted.json") $job
    $result = Invoke-SigningContinuationReadback $c $job $attemptDirectory
    if ($result.status -eq 'SUCCESS') { $proofs += $result } else { $pending += $record.key }
  }
  $output = [pscustomobject]@{schema=1; admissionSha256=$SigningContinuationSha256; original=$c.original; replacements=$c.replacements; attempt=$SigningAttemptId; effectiveRecords=$c.effectiveRecords; proofs=$proofs; pending=$pending; completed=($proofs.Count -eq 38 -and @($proofs.key | Sort-Object -Unique).Count -eq 38)}
  Write-SigningContinuationImmutable (Join-Path $attemptDirectory 'result.json') $output
  if (-not $output.completed) { throw 'Signing continuation is incomplete; Runtime remains refused.' }
  return $output
}
function Assert-SigningContinuationRuntimeImages {
  param($Continuation, $Proof)
  if (-not $Proof.completed -or $Proof.admissionSha256 -cne $SigningContinuationSha256 -or
      ($Proof.effectiveRecords | ConvertTo-Json -Compress -Depth 20) -cne ($Continuation.effectiveRecords | ConvertTo-Json -Compress -Depth 20)) { throw 'Runtime signing continuation record set mismatch.' }
  foreach ($pin in @($Continuation.runtimeInputs.firstPartyBuild, $Continuation.runtimeInputs.externalBuild, $Continuation.runtimeInputs.externalEvidence)) {
    if ($pin.sha256 -notmatch '^[a-f0-9]{64}$' -or (Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Runtime effective native origin/build input missing or mismatched.' }
  }
  $attemptDirectory = Join-Path $signingEvidenceDir "continuations\$($Proof.attempt)"
  $runtimeManifest = Join-Path $attemptDirectory 'runtime-effective-image-manifest.json'
  Invoke-NativeCommand -Stage 'Runtime' -FilePath 'node' -Arguments @(
    (Join-Path $repoRoot 'tools\deploy\generate-image-signing-manifest.mjs'),
    '--build', $Continuation.runtimeInputs.firstPartyBuild.path,
    '--external-build', $Continuation.runtimeInputs.externalBuild.path,
    '--external-evidence', $Continuation.runtimeInputs.externalEvidence.path, '--out', $runtimeManifest)
  $rendered = Get-Content -LiteralPath $runtimeManifest -Raw | ConvertFrom-Json
  if (@($rendered.records).Count -ne 38 -or @($rendered.records.key | Sort-Object -Unique).Count -ne 38) { throw 'Runtime requires exactly 38 effective image records.' }
  foreach ($expected in @($Continuation.effectiveRecords)) {
    $match = @($rendered.records | Where-Object { $_.key -ceq $expected.key })
    if ($match.Count -ne 1) { throw 'Runtime effective image record missing.' }
    foreach ($field in @('imageRef','classification','originBuildId','sourceRevision','releaseConfigDigest','mirroredSource')) {
      if ([string]$match[0].$field -cne [string]$expected.$field) { throw "Runtime effective image/origin mismatch for $($expected.key): $field." }
    }
  }
  # Both existing image renderers consume these same checked native inputs.
  $script:firstPartyBuildPath = $Continuation.runtimeInputs.firstPartyBuild.path
  $script:externalBuildPath = $Continuation.runtimeInputs.externalBuild.path
  $script:externalEvidencePath = $Continuation.runtimeInputs.externalEvidence.path
  $script:imageOverlayPath = Join-Path $attemptDirectory 'image-values.yaml'
  $script:tailscaleImageOverlayPath = Join-Path $attemptDirectory 'tailscale-image-values.yaml'
}
