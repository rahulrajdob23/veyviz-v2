$ErrorActionPreference='Stop'; Set-StrictMode -Version Latest
$root='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2'
$wrapper=Join-Path $root 'tools/deploy/signing-validator-authenticated-20261006.ps1'
$indexPath=Join-Path $PSScriptRoot 'signing-successful14-LOCAL-TEST-index03.json'
$continuationPath=Join-Path $PSScriptRoot 'signing-wrapper-successful14-LOCAL-TEST-continuation03.json'
$index=Get-Content -LiteralPath $indexPath -Raw|ConvertFrom-Json
$continuation=Get-Content -LiteralPath $continuationPath -Raw|ConvertFrom-Json
$reportPath=Join-Path $PSScriptRoot 'signing-controller-retained-LOCAL-TEST-execution03/retained-proof-check/report.json'
$report=Get-Content -LiteralPath $reportPath -Raw|ConvertFrom-Json
if ($report.admittedReuses -ne 14 -or $report.nativeSuccesses -ne 14 -or $report.newNativeIdReads -ne 0 -or @($report.results|Where-Object{$_.nativeStatus -ceq 'FAILURE' -and $_.historicalOnly}).Count -ne 1) { throw 'real_typed_success14_case_failed' }
foreach($row in @($report.results|Where-Object{$_.admitted})) {
  $requestPath=Join-Path (Split-Path $reportPath) "$($row.key).proof.request.json"
  $request=Get-Content -LiteralPath $requestPath -Raw|ConvertFrom-Json
  if (($request.continuation|ConvertTo-Json -Depth 100 -Compress) -cne ($continuation|ConvertTo-Json -Depth 100 -Compress)) { throw 'new_request_did_not_consume_next_continuation' }
}
$cases=@('actual_successful14_current_core_local_revalidation','original_failed_keycloak_history_not_reused','new_requests_consume_next_continuation')
# Verify the existing legacy nine-plus-five body is byte-equivalent after whitespace.
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($wrapper,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw 'wrapper_parse_failed' }
$typed=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.IfStatementAst] -and $n.Extent.Text.StartsWith('if ($resumeIndex.schema -eq 2')},$true))
if ($typed.Count -ne 1) { throw 'typed_case_not_unique' }
$legacy=$typed[0].ElseClause.Extent.Text.Trim();$legacy=$legacy.Substring(1,$legacy.Length-2)
$old=(& git -C $root show HEAD:tools/deploy/signing-validator-authenticated-20261006.ps1)-join "`n"
$start=$old.IndexOf('  if ($resumeIndex.schema -ne 1');$end=$old.IndexOf('  $projectPath=$resumeIndex.authenticatedProject.path',$start)
$old=$old.Substring($start,$end-$start+'  $projectPath=$resumeIndex.authenticatedProject.path'.Length)
$normalize={param($s) (($s -split "`n"|ForEach-Object{$_.Trim()})-join "`n").Trim()}
if ((& $normalize $old) -cne (& $normalize $legacy)) { throw 'legacy_nine_plus_five_body_changed' }
$cases+='legacy_nine_plus_five_body_unchanged'
$negativeDirectory=Join-Path $PSScriptRoot 'signing-successful14-negative-cases03'
$null=New-Item -ItemType Directory -Path $negativeDirectory
foreach($case in @('unapproved_delta','duplicate_native_id','changed_object_bytes')) {
  $bad=Get-Content -LiteralPath $indexPath -Raw|ConvertFrom-Json
  $expected=switch($case) {
    'unapproved_delta' {$bad.continuationDelta.executorCommit='0000000000000000000000000000000000000000';'retained_successful_unapproved_continuation_delta'}
    'duplicate_native_id' {$bad.nativeBuilds[1].id=$bad.nativeBuilds[0].id;'retained_successful_duplicate_native_id'}
    'changed_object_bytes' {$bad.retainedProofs[0].objects[0].content.sha256=('0'*64);'retained_authenticated_capture_changed'}
  }
  $badPath=Join-Path $negativeDirectory "$case.json"
  [IO.File]::WriteAllText($badPath,($bad|ConvertTo-Json -Depth 100),[Text.UTF8Encoding]::new($false))
  $badSHA=(Get-FileHash -LiteralPath $badPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $message=$null
  try {$null=& $wrapper -Mode Check -Continuation $continuationPath -RetainedProofIndex $badPath -RetainedProofIndexSha256 $badSHA -OutputDirectory (Join-Path $negativeDirectory "$case.execution")} catch {$message=$_.Exception.Message}
  if ($message -cne $expected) { throw "negative_case_failed:${case}:$message" }
  $cases+=$case
}
$receipt=[ordered]@{passed=$true;strictMode='Latest';cases=$cases;wrapper=@{path=$wrapper;sha256=(Get-FileHash -LiteralPath $wrapper -Algorithm SHA256).Hash.ToLowerInvariant()};actualLocal14Report=@{path=$reportPath;sha256=(Get-FileHash -LiteralPath $reportPath -Algorithm SHA256).Hash.ToLowerInvariant()};sourceAttempt02=$index.sourceContinuation;localNextContinuation=@{path=$continuationPath;sha256=(Get-FileHash -LiteralPath $continuationPath -Algorithm SHA256).Hash.ToLowerInvariant()};rootSourceAdmission=$false;remoteCalls=0;cloudSubmissions=0}
$out=Join-Path $PSScriptRoot 'signing-successful14-focused-check-actual03-20261006.json'
$stream=[IO.File]::Open($out,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try {$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($receipt|ConvertTo-Json -Depth 20)+"`n");$stream.Write($bytes,0,$bytes.Length)} finally {$stream.Dispose()}
[pscustomobject]@{passed=$true;cases=$cases;receipt=$out;sha256=(Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash.ToLowerInvariant()}|ConvertTo-Json -Compress
