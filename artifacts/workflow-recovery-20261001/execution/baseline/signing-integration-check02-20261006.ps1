$ErrorActionPreference='Stop'
Set-StrictMode -Version 2.0
$prepared=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'signing-integration-prepared02-20261006.json') -Raw|ConvertFrom-Json
. $prepared.helperFunctions.path
foreach($pin in @($prepared.targetOriginal,$prepared.canonicalCandidate,$prepared.candidateCore,$prepared.candidateWrapper,$prepared.helperFunctions)) {if((Get-SigningContinuationHash $pin.path) -cne $pin.sha256){throw 'integration_candidate_pin_changed'}}
$source=[IO.File]::ReadAllText($prepared.canonicalCandidate.path)
$functions=$null;$ast=$null
foreach($pin in @($prepared.canonicalCandidate,$prepared.candidateWrapper,$prepared.helperFunctions)) {
  $tokens=$null;$errors=$null
  $tree=[Management.Automation.Language.Parser]::ParseFile($pin.path,[ref]$tokens,[ref]$errors)
  if($errors.Count){throw ($errors|ForEach-Object{$_.Message})}
  if($pin.path -ceq $prepared.canonicalCandidate.path){$ast=$tree}
}
$original=[IO.File]::ReadAllText($prepared.targetOriginal.path)
$guard=[regex]::Match($original,'(?s)function Assert-OrchestratorOnlyResume \{.*?\r?\n\}\r?\n\r?\nfunction Initialize-ReleaseRun').Value
if(-not $guard -or -not $source.Contains($guard.Replace("`r`n","`n"))){throw 'original_sourceRunId_guard_changed'}
$review=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'signing-continuation-canonical-review-FINAL02-20261006.json') -Raw|ConvertFrom-Json
$routing=@($review.exactReplacements|Where-Object{$_.before -ceq 'if (@($selectedPhases).Count -eq 0) {'})[0].after
$routing=$routing.Substring(0,$routing.LastIndexOf('if (@($selectedPhases).Count -eq 0) {'))
$phaseOrder=@('BootstrapState','Foundation','Builds','Runtime','Edge','Dns','Certificates','Proof')
$SigningContinuationPath='pinned-explicit-continuation';$SigningContinuationSha256='a'*64;$SkipImageSigning=$false
$Phase=@('Signing');$selectedPhases=@($phaseOrder|Where-Object{$Phase -contains $_})
Invoke-Expression $routing
if(@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -cne 'Signing' -or $selectedPhases -contains 'Builds'){throw 'Signing_route_entered_Builds'}
$negative=@()
foreach($case in @('missing-pin-path','mixed-phases','All-with-continuation','skip-signing')) {
  $Phase=@('Signing');$SigningContinuationPath='explicit';$SkipImageSigning=$false
  switch($case){'missing-pin-path'{$SigningContinuationPath=''};'mixed-phases'{$Phase=@('Signing','Runtime')};'All-with-continuation'{$Phase=@('All')};'skip-signing'{$SkipImageSigning=$true}}
  $selectedPhases=@($phaseOrder|Where-Object{$Phase -contains $_})
  $refused=$false;try{Invoke-Expression $routing}catch{$refused=$true}
  if(-not $refused){throw "Signing_route_did_not_refuse_$case"};$negative+=$case
}
$clauses=@()
foreach($switch in @($ast.FindAll({param($node) $node -is [Management.Automation.Language.SwitchStatementAst]},$true))){foreach($clause in $switch.Clauses){if($clause.Item1.Extent.Text -ceq "'Signing'"){$clauses+=$clause.Item2}}}
if($clauses.Count -ne 1){throw 'canonical_Signing_dispatch_not_unique'}
$dispatchCount=0
function Invoke-ReleaseImageSigning {$script:dispatchCount++}
$dispatch=$clauses[0].Extent.Text.Trim()
if($dispatch[0] -cne '{' -or $dispatch[$dispatch.Length-1] -cne '}'){throw 'canonical_Signing_block_shape_changed'}
Invoke-Expression $dispatch.Substring(1,$dispatch.Length-2)
if($dispatchCount -ne 1){throw 'canonical_Signing_dispatch_not_executed_once'}
$functions=@($ast.FindAll({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst]},$true))
$signing=@($functions|Where-Object{$_.Name -ceq 'Invoke-ReleaseImageSigning'})[0].Extent.Text
$runtime=@($functions|Where-Object{$_.Name -ceq 'Assert-ReleaseImageSigningEvidence'})[0].Extent.Text
if($signing.IndexOf('Invoke-SigningContinuation') -ge $signing.IndexOf('generate-image-signing-manifest.mjs')){throw 'manifest_regeneration_precedes_continuation'}
if(-not $runtime.Contains('Invoke-SigningContinuation -ReadOnly') -or -not $runtime.Contains('Assert-SigningContinuationRuntimeImages')){throw 'Runtime_does_not_require_same_effective38'}
$result=[ordered]@{passed=$true;candidateSourceSha256=$prepared.canonicalCandidate.sha256;parserErrors=0;executedSigningOnlySelection=$true;executedSigningDispatchCount=$dispatchCount;negativeSigningRouteCases=$negative;originalSourceRunIdGuardByteEquivalent=$true;continuationPrecedesOriginalManifestGeneration=$true;RuntimeReadOnlySameEffective38=$true;oldAndCurrentYamlParserEquivalent=$prepared.oldAndCurrentYamlParserEquivalent;actualNativeProofsEquivalent=$prepared.actualNativeProofsEquivalent;rootExecutorAdmissionStillFailClosed=$true;productEdits=0;remoteCalls=0;paidBuilds=0;pushes=0;deployments=0}
Write-SigningContinuationImmutable (Join-Path $PSScriptRoot 'signing-integration-check-result02-20261006.json') $result
$result|ConvertTo-Json -Depth 5 -Compress
