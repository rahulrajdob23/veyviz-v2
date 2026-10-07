param([switch]$PrepareOnly, [switch]$ApproveByRoot, [switch]$DiagnosticCleanupVerifiedByRoot, [switch]$CanonicalSigningClosedByRoot)
$ErrorActionPreference='Stop'
Set-StrictMode -Version 2.0
$engine='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe'
if ($PSVersionTable.PSEdition -cne 'Core' -or $PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or
    [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN' -or
    -not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName),[IO.Path]::GetFullPath($engine)) -or
    $PSNativeCommandArgumentPassing.ToString() -cne 'Windows' -or $PSNativeCommandUseErrorActionPreference) { throw 'Reviewed canonical engine/culture/native options required.' }
$repo='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2'
$controller=Join-Path $repo 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
$rotation=Join-Path $repo 'tools/deploy/operator-assertion-rotation.ps1'
$continuationPath=Join-Path $PSScriptRoot 'retained-signing-nextpair-20261007-ROOT-ADMITTED05.json'
$custodyPath=Join-Path $PSScriptRoot 'retained-signing-nextpair-20261007-custody05.json'
$terminalPath=Join-Path $PSScriptRoot 'retained-signing-pair04-terminal-native-20261007.json'
$helperPath=Join-Path $PSScriptRoot 'signing-readback-parallel-20261007-function.ps1'
$sourcePins=@(
  @{path=$controller;sha256='d60cf1296aff9212bcb3cacaedb5305ae1ed68881b36fe077b12ba86ad7e4039'},
  @{path=$rotation;sha256='4e8d5f2f0033b7736536fb22bb0386ba7a7c73957962e7e784cadb95436751de'},
  @{path=$continuationPath;sha256='c356c5c69ba5fd0da8c828ea201c7ca5ae3cfecfc9aed011cbcbb8326b640f7d'},
  @{path=$custodyPath;sha256='0c3093f7c771048ed7920cb9393a552434a3120935fc9c4156f130a7948ed029'},
  @{path=$terminalPath;sha256='0913a453af4620c762d53c9f3cab7035c822d644d9787299b8460cdec6cf9193'},
  @{path=$helperPath;sha256='90195d24051d9aeb9a3b3e756029c6262f843c65eb54be720f250544bf4fae7b'}
)
foreach ($pin in $sourcePins) { if ((Get-FileHash -LiteralPath $pin.path).Hash.ToLowerInvariant() -cne $pin.sha256) { throw 'Comparison immutable source/input pin changed.' } }
# Only function bodies are imported; neither controller nor module top level executes.
$tokens=$null; $parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($controller,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count) { throw 'Comparison controller parse refused.' }
$rotationAst=[Management.Automation.Language.Parser]::ParseFile($rotation,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count) { throw 'Comparison source selector parse refused.' }
foreach ($name in @('Format-CommandArgument','Write-PlannedCommand','Invoke-NativeProcess','Invoke-NativeCommand','Invoke-NativeCapture','Get-SigningContinuationHash','Write-SigningContinuationImmutable','Get-SigningContinuationRetiredSubmission','Assert-SigningContinuationJob','Invoke-SigningContinuationReadback','Resolve-RecordSourceRevision')) {
  $tree=if ($name -ceq 'Resolve-RecordSourceRevision') {$rotationAst} else {$ast}
  $fn=@($tree.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -CEQ $name)
  if ($fn.Count -ne 1) { throw 'Comparison function dependency missing or duplicated.' }
  Set-Item -LiteralPath "Function:$name" -Value $fn[0].Body.GetScriptBlock()
}
. $helperPath
$c=Get-Content -LiteralPath $continuationPath -Raw|ConvertFrom-Json
$custody=Get-Content -LiteralPath $custodyPath -Raw|ConvertFrom-Json
$terminal=Get-Content -LiteralPath $terminalPath -Raw|ConvertFrom-Json
$project='veyviz-staging'; $region='asia-south1'; $RunId=$c.runId; $gcloudCommand='gcloud.cmd'; $preview=$false; $script:RedactedPrivateValues=@()
if ($c.project -cne $project -or $c.region -cne $region -or $c.rootReviewed -ne $true -or $c.submissionReady -ne $true -or
    $terminal.project -cne $project -or $terminal.region -cne $region) { throw 'Comparison exact staging admission missing.' }
foreach ($pin in @($custody.inputs)+@($custody.historyFiles)+@($c.original.run,$c.original.manifest,$c.validator,$c.currentSigningConfig,$c.currentSecurityPolicy)) {
  if ((Get-SigningContinuationHash $pin.path) -cne $pin.sha256) { throw 'Comparison immutable input/history custody changed.' }
}
$ids=@('161ca9d6-0149-4ba1-8158-e5ba248df211','67780c36-5233-46f3-a808-81093ac3fc5a')
$jobs=@(); $jobPins=@()
foreach ($id in $ids) {
  $terminalMatch=@($terminal.jobs|Where-Object { $_.id -ceq $id -and $_.status -ceq 'SUCCESS' })
  $matches=@(foreach ($pin in @($custody.historyFiles|Where-Object { $_.path.EndsWith('.submitted.json',[StringComparison]::Ordinal) })) {
    $job=Get-Content -LiteralPath $pin.path -Raw|ConvertFrom-Json
    if ($job.id -ceq $id) { [pscustomobject]@{job=$job;pin=$pin} }
  })
  if ($terminalMatch.Count -ne 1 -or $matches.Count -ne 1) { throw 'Exact two retained successful history inputs unavailable; no fallback authorized.' }
  $job=$matches[0].job; Assert-SigningContinuationJob $c $job
  $plannedPath=$matches[0].pin.path.Replace('.submitted.json','.planned.json')
  $nativePath=$matches[0].pin.path.Replace('.submitted.json','.native-submit.json')
  foreach ($path in @($plannedPath,$nativePath)) { if (@($custody.historyFiles|Where-Object path -CEQ $path).Count -ne 1) { throw 'Comparison planned/native custody absent.' } }
  $planned=Get-Content -LiteralPath $plannedPath -Raw|ConvertFrom-Json
  $native=Get-Content -LiteralPath $nativePath -Raw|ConvertFrom-Json
  $planned.id=[string]$native.id
  if ($native.id -cne $id -or ($planned|ConvertTo-Json -Depth 100 -Compress) -cne ($job|ConvertTo-Json -Depth 100 -Compress)) { throw 'Comparison exact native/planned job binding mismatch.' }
  $jobs+=$job; $jobPins+=$matches[0].pin
}
if ($PrepareOnly) { [pscustomobject]@{prepared=$true;ids=$ids;sourceFunctions=11;nativeCalls=0;effects=0;minimumFreeMiB=1856;launchRequires='root approval, canonical37777 terminal/physically closed, KC diagnostic cleanup, no local graph/compiler'}|ConvertTo-Json -Compress; return }
if (-not $ApproveByRoot -or -not $DiagnosticCleanupVerifiedByRoot -or -not $CanonicalSigningClosedByRoot) { throw 'Root review, canonical37777 terminal/physical closure and diagnostic cleanup required before native calls.' }
if (-not $env:GOOGLE_APPLICATION_CREDENTIALS) { throw 'Inherited operator credential environment required.' }
function Assert-ComparisonMemory { $free=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024); if ($free -lt 1856) { throw "Comparison fresh RAM admission held: $free MiB < 1856 MiB." }; return $free }
$freeMiB=Assert-ComparisonMemory
Set-Location -LiteralPath $repo
$directory=Join-Path $PSScriptRoot ('signing-readback-parallel-compare-'+[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')+'-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $directory
$serialDirectory=Join-Path $directory 'serial'; $parallelDirectory=Join-Path $directory 'parallel'
$null=New-Item -ItemType Directory -Path $serialDirectory,$parallelDirectory
$validatorDirectory=Join-Path $repo 'artifacts/deploy/signing-validation'
function Get-ComparisonValidatorDirectories { @(Get-ChildItem -LiteralPath $validatorDirectory -Directory -Filter 'signing-validator-readback-*'|ForEach-Object FullName) }
function Get-ComparisonValidatorProofs {
  param($Before,$Results)
  $new=@(Get-ComparisonValidatorDirectories|Where-Object { $_ -cnotin $Before }); $proofs=@()
  foreach ($result in $Results) {
    $proofMatches=@(foreach ($path in $new) {
      $requestPath=Join-Path $path "$($result.key).proof.request.json"
      if (Test-Path -LiteralPath $requestPath) {
        $request=Get-Content -LiteralPath $requestPath -Raw|ConvertFrom-Json
        if ($request.job.id -ceq $result.buildId -and $request.job.key -ceq $result.key -and ($request.continuation|ConvertTo-Json -Depth 100 -Compress) -ceq ($c|ConvertTo-Json -Depth 100 -Compress)) { [pscustomobject]@{directory=$path;request=$request;requestPath=$requestPath} }
      }
    })
    if ($proofMatches.Count -ne 1 -or (Split-Path $proofMatches[0].directory -Leaf) -cnotmatch '^signing-validator-readback-\d{8}T\d{9}Z-[a-f0-9]{32}$') { throw 'Comparison fresh validator GUID ownership ambiguous or missing.' }
    $entry=$proofMatches[0]
    $entry|Add-Member -NotePropertyName result -NotePropertyValue (Get-Content -LiteralPath (Join-Path $entry.directory "$($result.key).proof.result.json") -Raw|ConvertFrom-Json)
    $entry|Add-Member -NotePropertyName report -NotePropertyValue (Get-Content -LiteralPath (Join-Path $entry.directory 'report.json') -Raw|ConvertFrom-Json)
    if ($entry.result.valid -ne $true -or $entry.result.proof.buildId -cne $result.buildId -or @($entry.request.objects).Count -ne 3 -or @($entry.result.proof.objects).Count -ne 3 -or
        $entry.report.allAdmitted -ne $true -or @($entry.report.results).Count -ne 1 -or $entry.report.submittedIds -ne 1 -or $entry.report.nativeSuccesses -ne 1 -or
        $entry.report.cloudSubmissions -ne 0 -or $entry.report.remoteObjectWrites -ne 0 -or $entry.report.permissionsChanges -ne 0 -or $entry.report.deployments -ne 0) { throw 'Comparison canonical fresh proof/report not admitted read-only.' }
    foreach ($object in @($result.objects)) {
      $match=@($entry.request.objects|Where-Object uri -CEQ $object.uri)
      if ($match.Count -ne 1 -or $match[0].generation -cne $object.generation -or $match[0].md5 -cne $object.md5 -or $match[0].sha256 -cne $object.sha256 -or
          (Get-SigningContinuationHash $match[0].contentPath) -cne $object.sha256) { throw 'Comparison caller/validator fresh object generation/hash mismatch.' }
    }
    $proofs+=$entry
  }
  return $proofs
}
function ConvertTo-ComparisonTypedJson {
  param($Document,[ValidateSet('Readback','Request','Report','Proof')][string]$Kind)
  $copy=$Document|ConvertTo-Json -Depth 100 -Compress|ConvertFrom-Json
  if ($Kind -eq 'Readback') { $copy.PSObject.Properties.Remove('buildPath') }
  if ($Kind -eq 'Request') { foreach ($name in @('buildPath','originPath','projectPath','outputDirectory')) { $copy.PSObject.Properties.Remove($name) } }
  if ($Kind -in @('Readback','Request')) { foreach ($object in @($copy.objects)) { foreach ($name in @('metadataPath','contentPath')) { $object.PSObject.Properties.Remove($name) } } }
  if ($Kind -eq 'Report') { $copy.PSObject.Properties.Remove('receiptDirectory') }
  # Keep identity, case, source/config hashes, provenance, generation and security expiry intact.
  return ($copy|ConvertTo-Json -Depth 100 -Compress)
}
$serial=@(); $parallel=$null; $serialProofs=@(); $parallelProofs=@(); $errors=@(); $timings=[ordered]@{}; $equal=$false
$validatorBefore=Get-ComparisonValidatorDirectories
try {
  $before=Get-ComparisonValidatorDirectories; $clock=[Diagnostics.Stopwatch]::StartNew()
  foreach ($job in $jobs) { try { $serial+=Invoke-SigningContinuationReadback $c $job $serialDirectory } catch { $errors+="serial $($job.id): $($_.Exception.Message)" } }
  $clock.Stop(); $timings.serialMilliseconds=$clock.ElapsedMilliseconds
  Write-SigningContinuationImmutable (Join-Path $serialDirectory 'readbacks.json') ([pscustomobject]@{results=$serial;errors=@($errors)})
  if (@($serial|Where-Object status -CNE 'SUCCESS').Count -or $serial.Count -ne 2 -or $errors.Count) { throw 'Comparison serial two fresh proofs refused.' }
  $serialProofs=@(Get-ComparisonValidatorProofs $before $serial)
  $null=Assert-ComparisonMemory
  $before=Get-ComparisonValidatorDirectories; $clock=[Diagnostics.Stopwatch]::StartNew()
  $parallel=Invoke-SigningContinuationReadbackBatch $c $jobs $parallelDirectory
  $clock.Stop(); $timings.parallelMilliseconds=$clock.ElapsedMilliseconds
  Write-SigningContinuationImmutable (Join-Path $parallelDirectory 'readbacks.json') $parallel
  $errors+=@($parallel.errors|ForEach-Object {"parallel $_"})
  if ($parallel.results.Count -ne 2 -or @($parallel.results|Where-Object status -CNE 'SUCCESS').Count -or $errors.Count) { throw 'Comparison parallel two fresh proofs refused.' }
  $parallelProofs=@(Get-ComparisonValidatorProofs $before $parallel.results)
  if (@(@($serialProofs)+@($parallelProofs)|ForEach-Object directory|Sort-Object -Unique).Count -ne 4) { throw 'Comparison validator output directories were reused.' }
  for ($index=0; $index -lt 2; $index++) {
    foreach ($pair in @(@($serial[$index],$parallel.results[$index],'Readback'),@($serialProofs[$index].request,$parallelProofs[$index].request,'Request'),@($serialProofs[$index].result,$parallelProofs[$index].result,'Proof'),@($serialProofs[$index].report,$parallelProofs[$index].report,'Report'))) {
      if ((ConvertTo-ComparisonTypedJson $pair[0] $pair[2]) -cne (ConvertTo-ComparisonTypedJson $pair[1] $pair[2])) { throw "Comparison typed $($pair[2]) mismatch for $($ids[$index]); no equivalence admitted." }
    }
  }
  $equal=$true
} catch { $errors+=$_.Exception.Message }
finally {
  # Also retain partial validator captures when a proof fails before proof.request exists.
  $validatorCaptures=@(foreach ($path in @(Get-ComparisonValidatorDirectories|Where-Object { $_ -cnotin $validatorBefore })) {
    $consumed=Join-Path $path 'consumed-continuation.json'
    if (Test-Path -LiteralPath $consumed) {
      $document=Get-Content -LiteralPath $consumed -Raw|ConvertFrom-Json
      if (($document|ConvertTo-Json -Depth 100 -Compress) -ceq ($c|ConvertTo-Json -Depth 100 -Compress)) { $path }
    }
  })
  $capturePins=@(foreach ($path in @($serialDirectory,$parallelDirectory)+@($validatorCaptures)) { foreach ($file in @(Get-ChildItem -LiteralPath $path -File -Recurse)) { [pscustomobject]@{path=$file.FullName;sha256=(Get-SigningContinuationHash $file.FullName)} } })
  Write-SigningContinuationImmutable (Join-Path $directory 'comparison.json') ([pscustomobject]@{schema=1;kind='authenticated-two-job-serial-parallel-comparison';project=$project;region=$region;inputPins=$sourcePins;jobPins=$jobPins;ids=$ids;startupFreeMiB=$freeMiB;minimumFreeMiB=1856;timings=$timings;typedEqual=$equal;normalizationExcludedOnly=@('per-attempt buildPath','per-attempt metadataPath/contentPath','validator request originPath/projectPath/outputDirectory','validator report receiptDirectory');securityExpiryPreserved=$true;validatorCaptureDirectories=$validatorCaptures;capturePins=$capturePins;errors=$errors;submissions=0;remoteWrites=0;patchEnabled=$false;nextAttemptAdmitted=$false;releaseAdmitted=$false;runtimeAuthorized=$false})
}
if (-not $equal -or $errors.Count) { throw "Comparison refused; preserved receipt: $(Join-Path $directory 'comparison.json')" }
Write-Output (Join-Path $directory 'comparison.json')
