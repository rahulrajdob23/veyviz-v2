[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
. (Join-Path $PSScriptRoot 'signing-continuation-functions-20261006.ps1')
$testRoot = Join-Path $PSScriptRoot ('signing-continuation-offline-fixtures-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot | Out-Null
$script:RunId = 'offline-reviewed-run'
$script:project = 'veyviz-staging'
$script:region = 'asia-south1'
$script:gcloudCommand = 'OFFLINE-MOCK-NO-NATIVE-PROCESS'
$script:repoRoot = $testRoot
$script:signingCloudBuildConfigPath = Join-Path $testRoot 'config.yaml'
[IO.File]::WriteAllText($signingCloudBuildConfigPath, 'offline config only')
$policyPath = Join-Path $testRoot 'policy.json'
[IO.File]::WriteAllText($policyPath, '{"offline":true}')
$validatorPath = Join-Path $testRoot 'validator.ps1'
# Fixture validator only. It does NOT claim authenticated/security proof.
[IO.File]::WriteAllText($validatorPath, 'param($Mode,$Continuation,$Job,$BuildPath,$Objects); if ($Continuation.mockValidatorRefuses) { return $false }; return $true')
$script:mockBuilds = @{}
$script:nativeCalls = [Collections.Generic.List[object]]::new()
$script:nextStatus = 'SUCCESS'
function Resolve-RecordSourceRevision { param($RunSourceRevision,$Record); if ($Record.sourceRevision) { return $Record.sourceRevision }; return $RunSourceRevision }
function Get-SourceProvenance { param([switch]$RequirePushed); return [pscustomobject]@{commit='executor-commit'; clean=$true} }
function Assert-Case { param([bool]$Condition,[string]$Message); if (-not $Condition) { throw "Offline case failed: $Message" } }
function Invoke-NativeCapture {
  param($Stage,$FilePath,$Arguments,$OutputPath)
  $script:nativeCalls.Add([pscustomobject]@{operation=($Arguments[0..1] -join ' '); arguments=$Arguments})
  if ($Arguments[0] -eq 'builds' -and $Arguments[1] -eq 'submit') {
    $substitutionArgument = @($Arguments | Where-Object { $_.StartsWith('--substitutions=') })[0]
    $subs = [ordered]@{}
    foreach ($value in $substitutionArgument.Substring(16).Split(',')) { $pair = $value.Split('=',2); $subs[$pair[0]]=$pair[1] }
    $id = 'mock-submitted-' + [Guid]::NewGuid().ToString('N')
    $script:mockBuilds[$id] = [pscustomobject]@{id=$id; name="projects/$project/locations/$region/builds/$id"; projectId=$project; status=$script:nextStatus; serviceAccount=$subs._RELEASE_SERVICE_ACCOUNT; substitutions=[pscustomobject]$subs; steps=@([pscustomobject]@{id='mock-all-verified'; status='SUCCESS'})}
    Write-SigningContinuationImmutable $OutputPath ([pscustomobject]@{id=$id})
  } elseif ($Arguments[0] -eq 'builds' -and $Arguments[1] -eq 'describe') {
    Write-SigningContinuationImmutable $OutputPath $script:mockBuilds[$Arguments[2]]
  } elseif ($Arguments[0] -eq 'storage') {
    $uri = [string]$Arguments[3]; $parts = $uri.Substring(5).Split('/',2)
    $content = [Text.Encoding]::UTF8.GetBytes('{"offline":"mock-evidence"}')
    Write-SigningContinuationImmutable $OutputPath ([pscustomobject]@{bucket=$parts[0]; name=$parts[1]; generation='101'; md5_hash=[Convert]::ToBase64String([Security.Cryptography.MD5]::Create().ComputeHash($content))})
  } else { throw 'Unexpected offline native capture.' }
}
function Invoke-NativeCommand {
  param($Stage,$FilePath,$Arguments)
  if ($FilePath -eq 'node') {
    $script:nativeCalls.Add([pscustomobject]@{operation='node manifest mock'; arguments=$Arguments})
    $outIndex = [Array]::IndexOf($Arguments, '--out')
    Write-SigningContinuationImmutable $Arguments[$outIndex+1] ([pscustomobject]@{records=$script:mockRuntimeRecords})
    return
  }
  Assert-Case ($Arguments[0] -eq 'storage' -and $Arguments[1] -eq 'cp') 'No real command permitted'
  $script:nativeCalls.Add([pscustomobject]@{operation='storage cp'; arguments=$Arguments})
  [IO.File]::WriteAllText($Arguments[3], '{"offline":"mock-evidence"}')
}
function New-Case {
  param([string]$Name,[int]$Known=38,[int]$FailedIndex=-1)
  $directory = Join-Path $testRoot $Name
  New-Item -ItemType Directory -Path $directory | Out-Null
  $originalDirectory = Join-Path $directory 'original-exports'
  New-Item -ItemType Directory -Path $originalDirectory | Out-Null
  $script:signingEvidenceDir = Join-Path $directory 'continuation-exports'
  New-Item -ItemType Directory -Path $script:signingEvidenceDir | Out-Null
  $records = @(); $jobs = @()
  for ($i=0; $i -lt 38; $i++) {
    $record = [pscustomobject][ordered]@{key="image-$i"; imageRef=('registry/image-{0}@sha256:{1}' -f $i,('a' * 64)); classification='first-party'; originBuildId="origin-$i"; sourceRevision='image-source'; releaseConfigDigest=''; mirroredSource='NONE'}
    $records += $record
    if ($i -ge $Known) { continue }
    $id = "mock-$Name-$i"
    $subs = [pscustomobject][ordered]@{_IMAGE_REF=$record.imageRef; _KMS_KEY_REF='gcpkms://projects/veyviz-staging/locations/asia-south1/keyRings/release/cryptoKeys/signing'; _SOURCE_URI='https://github.com/example/repo.git'; _SOURCE_REVISION='image-source'; _ORIGIN_BUILD_ID=$record.originBuildId; _IMAGE_CLASSIFICATION=$record.classification; _MIRRORED_SOURCE='NONE'; _RELEASE_SERVICE_ACCOUNT='projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'; _RELEASE_CONFIG_DIGEST='sha256:original'; _EVIDENCE_BUCKET='offline-evidence'; _EVIDENCE_PREFIX="release-evidence/$RunId/$($record.key)"}
    $jobs += [pscustomobject]@{key=$record.key; id=$id; record=$record; substitutions=$subs; signingConfigDigest='sha256:original'}
    $script:mockBuilds[$id] = [pscustomobject]@{id=$id; name="projects/$project/locations/$region/builds/$id"; projectId=$project; status=$(if ($i -eq $FailedIndex) {'FAILURE'} else {'SUCCESS'}); serviceAccount=$subs._RELEASE_SERVICE_ACCOUNT; substitutions=$subs; steps=@([pscustomobject]@{id='mock-all-verified'; status='SUCCESS'})}
    Write-SigningContinuationImmutable (Join-Path $originalDirectory "$($record.key).submitted.json") ([pscustomobject]@{id=$id})
    $submittedPath=Join-Path $originalDirectory "$($record.key).submitted.json"
    $jobs[-1] | Add-Member NoteProperty originalSubmitted ([pscustomobject]@{path=$submittedPath; sha256=(Get-SigningContinuationHash $submittedPath)})
  }
  $manifestPath = Join-Path $directory 'original-manifest.json'
  Write-SigningContinuationImmutable $manifestPath ([pscustomobject]@{records=$records})
  $script:runManifestPath = Join-Path $directory 'original-run.json'
  Write-SigningContinuationImmutable $script:runManifestPath ([pscustomobject]@{runId=$RunId; source=[pscustomobject]@{commit='original-commit'; remoteUrl='https://github.com/example/repo.git'}; config=[pscustomobject]@{digest='sha256:original'}})
  $c = [pscustomobject]@{schema=1; runId=$RunId; project=$project; region=$region; sourceUri='https://github.com/example/repo.git'; originalSourceCommit='original-commit'; originalConfigDigest='sha256:original'; executorCommit='executor-commit'; executorConfigDigest='sha256:current'; original=[pscustomobject]@{run=[pscustomobject]@{path=$runManifestPath; sha256=(Get-SigningContinuationHash $runManifestPath)}; manifest=[pscustomobject]@{path=$manifestPath; sha256=(Get-SigningContinuationHash $manifestPath)}; submissionDirectory=$originalDirectory}; validator=[pscustomobject]@{path=$validatorPath; sha256=(Get-SigningContinuationHash $validatorPath)}; currentSigningConfig=[pscustomobject]@{path=$signingCloudBuildConfigPath; sha256=(Get-SigningContinuationHash $signingCloudBuildConfigPath)}; currentSecurityPolicy=[pscustomobject]@{path=$policyPath; sha256=(Get-SigningContinuationHash $policyPath)}; serviceAccount='projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'; kmsKey='gcpkms://projects/veyviz-staging/locations/asia-south1/keyRings/release/cryptoKeys/signing'; evidenceBucket='offline-evidence'; acceptedSigningConfigDigests=@('sha256:original','sha256:current'); jobs=$jobs; effectiveRecords=$records; replacements=@(); newEligibleKeys=@(); retryBuildIds=@(); mockValidatorRefuses=$false}
  $script:SigningContinuationPath = Join-Path $directory 'reviewed-admission.json'
  return $c
}
function Save-Admission {
  param($Continuation)
  # Test-only fixture mutation; executable helper writes immutable attempts exclusively.
  [IO.File]::WriteAllText($script:SigningContinuationPath, ($Continuation | ConvertTo-Json -Depth 40))
  $script:SigningContinuationSha256 = Get-SigningContinuationHash $script:SigningContinuationPath
}
function Submit-Count { return @($script:nativeCalls | Where-Object { $_.operation -eq 'builds submit' }).Count }
function Run-Attempt {
  param([string]$Attempt,[switch]$ReadOnly,[switch]$Incomplete)
  $script:SigningAttemptId=$Attempt
  try { $null=Invoke-SigningContinuation -ReadOnly:$ReadOnly; Assert-Case (-not $Incomplete) 'Expected incomplete refusal' }
  catch { if (-not $Incomplete -or $_.Exception.Message -notlike '*continuation is incomplete*') { throw } }
}
$results = [Collections.Generic.List[object]]::new()
$c=New-Case 'reuse14' 14; Save-Admission $c; $nativeCalls.Clear(); Run-Attempt 'reuse-readonly' -ReadOnly -Incomplete
Assert-Case ((Submit-Count) -eq 0) '14 verified successes submit zero'; Assert-Case (@($nativeCalls | Where-Object {$_.operation -eq 'builds describe'}).Count -eq 14) 'Every submitted ID read back'
$results.Add([pscustomobject]@{case='validreuse14-zero-jobs'; passed=$true; submitted=0; readbacks=14})
$c=New-Case 'existing15' 15 13; Save-Admission $c; $nativeCalls.Clear(); Run-Attempt 'existing-readonly' -ReadOnly -Incomplete
Assert-Case ((Submit-Count) -eq 0) 'Existing IDs are readback only'; Assert-Case (@($nativeCalls | Where-Object {$_.operation -eq 'builds describe'}).Count -eq 15) 'Late kubectl readback continues after failed keycloak'
$results.Add([pscustomobject]@{case='existing-id-readback-including-late-success'; passed=$true; submitted=0; readbacks=15})
$c=New-Case 'pending' 37; $c.newEligibleKeys=@('image-37'); Save-Admission $c; $nativeCalls.Clear(); $nextStatus='WORKING'; Run-Attempt 'pending-once' -Incomplete
Assert-Case ((Submit-Count) -eq 1) 'One pending record submitted once'; $firstNative=@($nativeCalls | Where-Object {$_.operation -eq 'builds submit'})[0]; Assert-Case (@($firstNative.arguments -match 'continuations/pending-once/image-37').Count -eq 1) 'Immutable cloud attempt prefix'
$results.Add([pscustomobject]@{case='pending-once'; passed=$true; submitted=1})
$newId=@($mockBuilds.Keys | Where-Object {$_ -like 'mock-submitted-*'})[-1]; $mockBuilds[$newId].status='SUCCESS'
# Simulate interruption after the durable native-ID capture, before wrapper persistence.
Remove-Item -LiteralPath (Join-Path $signingEvidenceDir 'continuations\pending-once\image-37.submitted.json')
$nativeCalls.Clear(); Run-Attempt 'pending-readback'; Assert-Case ((Submit-Count) -eq 0) 'Second continuation submits zero even when wrapper persistence was interrupted'
$results.Add([pscustomobject]@{case='second-resume-zero-jobs'; passed=$true; submitted=0})
$c=New-Case 'retry' 38 37; $c.newEligibleKeys=@('image-37'); $c.retryBuildIds=@('mock-retry-37'); Save-Admission $c; $originalManifestHash=$c.original.manifest.sha256; $originalExportHash=Get-SigningContinuationHash (Join-Path $c.original.submissionDirectory 'image-37.submitted.json'); $nativeCalls.Clear(); $nextStatus='SUCCESS'; Run-Attempt 'retry-new-prefix'; Assert-Case ((Submit-Count) -eq 1) 'Failed record explicitly retried once'; Assert-Case ((Get-SigningContinuationHash $c.original.manifest.path) -ceq $originalManifestHash) 'Original 38 manifest unchanged'; Assert-Case ((Get-SigningContinuationHash (Join-Path $c.original.submissionDirectory 'image-37.submitted.json')) -ceq $originalExportHash) 'Original partial export unchanged'
$nativeCalls.Clear(); Run-Attempt 'retry-second-resume'; Assert-Case ((Submit-Count) -eq 0) 'Retry second resume submits zero'
$results.Add([pscustomobject]@{case='retry-immutable-originals'; passed=$true; submitted=1; secondResumeSubmitted=0})
$c=New-Case 'mismatch' 38; $c.jobs[0].substitutions._IMAGE_REF='wrong'; Save-Admission $c; $nativeCalls.Clear(); $SigningAttemptId='mismatch-no-effects'; $refused=$false; try {$null=Invoke-SigningContinuation} catch {$refused=$true}; Assert-Case ($refused -and $nativeCalls.Count -eq 0) 'Binding mismatch refuses before native effects'
$results.Add([pscustomobject]@{case='binding-mismatch-before-effects'; passed=$true; nativeCalls=0})
$c=New-Case 'missing-validator' 38; $c.validator.path=Join-Path $testRoot 'absent-validator.ps1'; Save-Admission $c; $nativeCalls.Clear(); $SigningAttemptId='missing-validator'; $refused=$false; try {$null=Invoke-SigningContinuation} catch {$refused=$true}; Assert-Case ($refused -and $nativeCalls.Count -eq 0) 'Missing real validator fails closed'
$results.Add([pscustomobject]@{case='missing-validator-before-effects'; passed=$true; nativeCalls=0})
$c=New-Case 'source-admission' 38; Save-Admission $c; $nativeCalls.Clear(); $selectedPhases=@('Signing'); $SkipImageSigning=$false; $existing=Get-Content -LiteralPath $runManifestPath -Raw | ConvertFrom-Json; $current=[pscustomobject]@{commit='executor-commit'; clean=$true}; $config=[pscustomobject]@{digest='sha256:current'}
Assert-SigningContinuationResume $existing $current $config
$wrongSource=[pscustomobject]@{commit='unadmitted-executor'; clean=$true}; $refused=$false; try {Assert-SigningContinuationResume $existing $wrongSource $config} catch {$refused=$true}; Assert-Case ($refused -and $nativeCalls.Count -eq 0) 'SourceRunId is explicitly admitted, never globally waived'
$selectedPhases=@('Builds'); $refused=$false; try {Assert-SigningContinuationResume $existing $current $config} catch {$refused=$true}; Assert-Case $refused 'Signing continuation cannot bypass Builds source guard'
$results.Add([pscustomobject]@{case='explicit-sourceRunId-admission-only'; passed=$true; nativeCalls=0})
$c=New-Case 'runtime-images' 38; $c | Add-Member NoteProperty runtimeInputs ([pscustomobject]@{firstPartyBuild=$c.original.manifest; externalBuild=$c.original.manifest; externalEvidence=$c.original.manifest}); Save-Admission $c; $SigningAttemptId='runtime-check'; $proof=Invoke-SigningContinuation -ReadOnly; $mockRuntimeRecords=$c.effectiveRecords
Assert-SigningContinuationRuntimeImages $c $proof
Assert-Case ($firstPartyBuildPath -ceq $c.runtimeInputs.firstPartyBuild.path -and $externalEvidencePath -ceq $c.runtimeInputs.externalEvidence.path) 'Runtime consumes checked effective native build inputs'
$proof.attempt='runtime-mismatch'; New-Item -ItemType Directory -Path (Join-Path $signingEvidenceDir 'continuations\runtime-mismatch') | Out-Null
$mockRuntimeRecords=($c.effectiveRecords | ConvertTo-Json -Depth 20 | ConvertFrom-Json); $mockRuntimeRecords[0].originBuildId='unadmitted-origin'; $refused=$false; try {Assert-SigningContinuationRuntimeImages $c $proof} catch {$refused=$true}; Assert-Case $refused 'Runtime rendered origin mismatch refuses before any deploy'
$results.Add([pscustomobject]@{case='Runtime-same-effective38-and-origin-mismatch'; passed=$true; deploys=0})
$c=New-Case 'replacement-origin' 38; $oldRecord=$c.effectiveRecords[0]; $newRecord=($oldRecord | ConvertTo-Json | ConvertFrom-Json); $newRecord.originBuildId='new-admitted-origin'; $c.effectiveRecords[0]=$newRecord; $c.replacements=@([pscustomobject]@{key=$newRecord.key; original=$oldRecord; effective=$newRecord; originEvidence=$c.original.manifest}); Save-Admission $c; $nativeCalls.Clear(); Run-Attempt 'changed-origin-no-relabel' -ReadOnly -Incomplete
Assert-Case ((Submit-Count) -eq 0) 'Original proof cannot qualify a changed origin even when image digest is unchanged'
$results.Add([pscustomobject]@{case='replacement-origin-never-relabels-existing-proof'; passed=$true; submitted=0})
$report=[pscustomobject]@{kind='signing-continuation-executed-PowerShell-cases'; passed=$true; nativeAuthenticationProof=$false; mockedCapturesOnly=$true; cloudSubmissions=0; storageMutations=0; deploys=0; productEdits=0; functionsSha256=(Get-SigningContinuationHash (Join-Path $PSScriptRoot 'signing-continuation-functions-20261006.ps1')); fixtures=$testRoot; cases=$results}
Write-SigningContinuationImmutable (Join-Path $PSScriptRoot ('signing-continuation-cases-result-' + [Guid]::NewGuid().ToString('N') + '.json')) $report
$report | ConvertTo-Json -Depth 8
