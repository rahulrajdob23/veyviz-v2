$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
. (Join-Path $PSScriptRoot 'signing-continuation-functions-20261006.ps1')
$reviewPath = Join-Path $PSScriptRoot 'signing-continuation-canonical-review-FINAL-20261006.json'
$review = Get-Content -LiteralPath $reviewPath -Raw | ConvertFrom-Json
if ((Get-SigningContinuationHash $review.target) -cne $review.originalSha256) { throw 'Canonical worktree source changed since exact review.' }
$source = [IO.File]::ReadAllText($review.target).Replace("`r`n", "`n")
foreach ($delta in @($review.exactReplacements)) { $source = $source.Replace($delta.before, $delta.after) }
$bytes = [Text.Encoding]::UTF8.GetBytes($source)
$modifiedHash = ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
if ($modifiedHash -cne $review.modifiedNormalizedSha256) { throw 'Canonical exact delta reconstruction mismatch.' }
$tokens=$null; $errors=$null
$ast = [Management.Automation.Language.Parser]::ParseInput($source, [ref]$tokens, [ref]$errors)
if (@($errors).Count) { throw ($errors | ForEach-Object {$_.Message}) }
$Phase=@('Signing'); $SigningContinuationPath='explicit-reviewed-admission'; $SkipImageSigning=$false
$phaseOrder=@('BootstrapState','Foundation','Builds','Runtime','Edge','Dns','Certificates','Proof')
$selectedPhases=@($phaseOrder | Where-Object {$Phase -contains $_})
# Execute the exact changed phase-selection block; all paid Builds/Web paths stay excluded.
$routing = @($review.exactReplacements | Where-Object {$_.before -eq 'if (@($selectedPhases).Count -eq 0) {'})[0].after
$routing = $routing.Substring(0,$routing.LastIndexOf('if (@($selectedPhases).Count -eq 0) {'))
Invoke-Expression $routing
if (@($selectedPhases).Count -ne 1 -or $selectedPhases[0] -ne 'Signing' -or $selectedPhases -contains 'Builds') { throw 'Signing routed through paid Builds or web preflight.' }
$original = [IO.File]::ReadAllText($review.target)
$oldGuard = [regex]::Match($original,'(?s)function Assert-OrchestratorOnlyResume \{.*?\r?\n\}\r?\n\r?\nfunction Initialize-ReleaseRun').Value
if (-not $oldGuard -or -not $source.Contains($oldGuard.Replace("`r`n","`n"))) { throw 'Existing sourceRunId guard was weakened.' }
$functions = @($ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst]}, $true))
$invoke = @($functions | Where-Object {$_.Name -eq 'Invoke-ReleaseImageSigning'})[0].Extent.Text
$runtime = @($functions | Where-Object {$_.Name -eq 'Assert-ReleaseImageSigningEvidence'})[0].Extent.Text
if ($invoke.IndexOf('Invoke-SigningContinuation') -ge $invoke.IndexOf('generate-image-signing-manifest.mjs')) { throw 'Original manifest generation precedes continuation admission.' }
if (-not $runtime.Contains('Invoke-SigningContinuation -ReadOnly') -or -not $runtime.Contains('Assert-SigningContinuationRuntimeImages')) { throw 'Runtime does not consume the same checked effective38.' }
$report=[pscustomobject]@{kind='signing-continuation-canonical-offline-check'; passed=$true; originalSourceSha256=$review.originalSha256; reconstructedSourceSha256=$modifiedHash; parserErrors=0; exactHooks=@($review.exactReplacements).Count; executedSigningPhaseRouting=$selectedPhases; BuildsExcluded=$true; localWebCompileExcluded=$true; originalSourceRunIdGuardByteEquivalent=$true; continuationBeforeOriginalManifestGeneration=$true; RuntimeReadOnlySameEffective38=$true; productEdits=0; cloudCalls=0; storageMutations=0; deploys=0}
Write-SigningContinuationImmutable (Join-Path $PSScriptRoot 'signing-continuation-canonical-check-FINAL-20261006.json') $report
$report | ConvertTo-Json -Depth 6
