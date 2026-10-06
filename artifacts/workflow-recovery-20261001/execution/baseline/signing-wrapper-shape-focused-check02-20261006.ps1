$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2'
$wrapper=Join-Path $root 'tools/deploy/signing-validator-authenticated-20261006.ps1'
$tokens=$null; $errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($wrapper,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw 'wrapper_parse_failed' }
$rows=@($ast.EndBlock.Statements|Where-Object{$_.Extent.Text.StartsWith('foreach ($b in $builds)')})
$reads=@($ast.EndBlock.Statements|Where-Object{$_.Extent.Text.StartsWith('foreach ($candidate in $candidates)')})
$summary=@($ast.EndBlock.Statements|Where-Object{$_.Extent.Text.StartsWith('$report=')})
if ($rows.Count -ne 1 -or $reads.Count -ne 1 -or $summary.Count -ne 1) { throw 'exact_production_statements_required' }
$rowBlock=[scriptblock]::Create($rows[0].Extent.Text)
$readBlock=[scriptblock]::Create($reads[0].Extent.Text)
$summaryBlock=[scriptblock]::Create($summary[0].Extent.Text)
$savedPath=Join-Path $root 'artifacts/deploy/signing-validation/signing-validator-readback-20261006T073908475Z-2e20e2b111d441acbafde4c7c1d97cab/kubectl.proof.result.json'
$saved=Get-Content -LiteralPath $savedPath -Raw|ConvertFrom-Json
if ($saved.valid -ne $true -or $null -ne $saved.PSObject.Properties['blocker']) { throw 'actual_success_shape_changed' }
function Get-ValidatorNativeProof($Job,$Native,$Path) { if ($script:proofError) { throw $script:proofError }; return $script:fixtureProof }
function Invoke-ValidatorRead([string[]]$Arguments,[string]$Path) { throw 'captured_native_read_error' }
function Assert-Case([bool]$Condition,[string]$Name) { if (-not $Condition) { throw "case_failed:$Name" } }
$resumeIndex=$null; $RetainedProofIndex=$null; $RetainedProofIndexSha256=$null; $Mode='Proof'; $directory=$PSScriptRoot
$c=[pscustomobject]@{rootReviewed=$true;submissionReady=$true;executorConfigDigest='pinned';project='veyviz-staging';region='asia-south1'}
$job=[pscustomobject]@{key='kubectl';id=$saved.proof.buildId}
$candidates=@($job)
$cases=@(
  @{name='actual_saved_success_no_optional_fields';proof=$saved;status='SUCCESS';error=$null;eligible=1;admitted=1;blocker=$null},
  @{name='eligibility_not_admitted';proof=[pscustomobject]@{valid=$false;verifiedNativeConditions=$saved.proof;blocker='root_reviewed_integrated_executor_admission_required'};status='SUCCESS';error=$null;eligible=1;admitted=0;blocker='root_reviewed_integrated_executor_admission_required'},
  @{name='native_failure';proof=$null;status='FAILURE';error=$null;eligible=0;admitted=0;blocker='native_signing_not_success'},
  @{name='proof_error_row';proof=$null;status='SUCCESS';error='captured_proof_error';eligible=0;admitted=0;blocker='captured_proof_error'},
  @{name='invalid_proof_no_verified_conditions';proof=[pscustomobject]@{valid=$false;blocker='captured_policy_refusal'};status='SUCCESS';error=$null;eligible=0;admitted=0;blocker='captured_policy_refusal'}
)
$passed=@()
foreach($case in $cases) {
  $fixtureProof=$case.proof; $proofError=$case.error; $results=@(); $builds=@([pscustomobject]@{job=$job;native=[pscustomobject]@{status=$case.status};path='unused'})
  . $rowBlock; . $summaryBlock
  Assert-Case ($results.Count -eq 1 -and $report.nativeProofEligibleReuses -eq $case.eligible -and $report.admittedReuses -eq $case.admitted -and $results[0].blocker -ceq $case.blocker -and $report.allAdmitted -eq ($case.admitted -eq 1)) $case.name
  $passed += $case.name
}
$results=@(); $builds=@(); . $readBlock; . $summaryBlock
Assert-Case ($results.Count -eq 1 -and $results[0].nativeStatus -ceq 'UNKNOWN' -and $results[0].blocker -ceq 'captured_native_read_error' -and $report.nativeProofEligibleReuses -eq 0 -and $report.admittedReuses -eq 0 -and -not $report.allAdmitted) 'native_read_error_row'
$passed += 'native_read_error_row'
$core=Join-Path $root 'tools/deploy/signing-validator-native-20261006.cjs'
$config=Join-Path $root 'cloudbuild.sign-image.yaml'
$coreSHA=(Get-FileHash -LiteralPath $core -Algorithm SHA256).Hash.ToLowerInvariant()
$configSHA=(Get-FileHash -LiteralPath $config -Algorithm SHA256).Hash.ToLowerInvariant()
Assert-Case ($coreSHA -ceq '698363a891ac0f49161df9863ef1f6b071671bd52aef33274a0df60166aae925' -and $configSHA -ceq 'f9fa3fed45a8d31d19f64a119b5c644e73fd227c3d257276d4f72c677864599b') 'core_and_policy_unchanged'
$receipt=[ordered]@{passed=$true;strictMode='Latest';productionStatementsExtracted=3;cases=$passed;wrapper=@{path=$wrapper;sha256=(Get-FileHash -LiteralPath $wrapper -Algorithm SHA256).Hash.ToLowerInvariant()};actualSavedSuccess=@{path=$savedPath;sha256=(Get-FileHash -LiteralPath $savedPath -Algorithm SHA256).Hash.ToLowerInvariant()};coreSha256=$coreSHA;signingConfigSha256=$configSHA;authenticatedProofReevaluations=0;remoteCalls=0;cloudSubmissions=0}
$output=Join-Path $PSScriptRoot 'signing-wrapper-shape-focused-check-actual02-20261006.json'
$stream=[IO.File]::Open($output,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try { $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($receipt|ConvertTo-Json -Depth 10)+"`n");$stream.Write($bytes,0,$bytes.Length) } finally {$stream.Dispose()}
[pscustomobject]@{passed=$true;cases=$passed;receipt=$output;sha256=(Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant()}|ConvertTo-Json -Compress
