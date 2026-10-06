$ErrorActionPreference='Stop'; Set-StrictMode -Version Latest
$root='C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2'
$controller=Join-Path $root 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
$tokens=$null;$parseErrors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($controller,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count) { throw 'controller_parse_failed' }
foreach($name in @('Get-SigningContinuationHash','Write-SigningContinuationImmutable')) {
  $definition=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true))
  if ($definition.Count -ne 1) { throw 'production_helper_not_unique' }; . ([scriptblock]::Create($definition[0].Extent.Text))
}
$function=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Invoke-SigningContinuation'},$true))[0]
$cache=@($function.Body.EndBlock.Statements|Where-Object{$_.Extent.Text.StartsWith('if ($SigningRetainedProofIndexPath')})
$loop=@($function.Body.EndBlock.Statements|Where-Object{$_.Extent.Text.StartsWith('foreach ($job in $jobs)')})
if ($cache.Count -ne 1 -or $loop.Count -ne 1) { throw 'exact_production_cache_loop_required' }
$call='$descriptorText = & $c.validator.path -Mode Check -Continuation $c -RetainedProofIndex $SigningRetainedProofIndexPath -RetainedProofIndexSha256 $SigningRetainedProofIndexSha256 -OutputDirectory $checkDirectory'
if (-not $cache[0].Extent.Text.Contains($call)) { throw 'exact_wrapper_invocation_changed' }
# Replay the report written by the real wrapper invocation in this check's first
# execution; all14 core Proof calls already ran, so do not repeat them to test mapping.
$cacheBlock=[scriptblock]::Create($cache[0].Extent.Text.Replace($call,'$descriptorText = Get-ExecutedCheckDescriptor'));$loopBlock=[scriptblock]::Create($loop[0].Extent.Text)
function Get-ExecutedCheckDescriptor {
  $script:checkCalls++
  $path=Join-Path $script:attemptDirectory 'retained-proof-check/report.json'
  return ([pscustomobject]@{receipt=$path;sha256=(Get-SigningContinuationHash $path)}|ConvertTo-Json -Compress)
}
function Invoke-SigningContinuationReadback($Continuation,$Job,$Directory) { $script:ordinaryReadbacks++;return [pscustomobject]@{key=$Job.key;buildId=$Job.id;status='PENDING';proof=$null} }
$c=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'signing-wrapper-successful14-LOCAL-TEST-continuation03.json') -Raw|ConvertFrom-Json
$SigningRetainedProofIndexPath=Join-Path $PSScriptRoot 'signing-successful14-LOCAL-TEST-index03.json'
$SigningRetainedProofIndexSha256='a3e14621ef72ad89ed3f09c99bae77d0f4f4116b837578421023942585d6b9d4'
$attemptDirectory=Join-Path $PSScriptRoot 'signing-controller-retained-LOCAL-TEST-execution03'
if (-not (Test-Path -LiteralPath (Join-Path $attemptDirectory 'retained-proof-check/report.json'))) { throw 'executed_real_wrapper_report_required' }
$retainedReadbacks=@{};$ordinaryReadbacks=0;$checkCalls=0;. $cacheBlock
$jobs=@($c.jobs);$readbacks=@();$errors=@();. $loopBlock
if ($errors.Count -or $checkCalls -ne 1 -or $ordinaryReadbacks -ne 0 -or $readbacks.Count -ne 15 -or @($readbacks|Where-Object{$_.status -ceq 'SUCCESS'}).Count -ne 14) { throw 'cached_fifteen_accounting_zero_downloads_failed' }
foreach($job in @($c.jobs|Where-Object{$_.key -cne 'keycloak'})) {
  $row=$retainedReadbacks[$job.id]
  if ($row.imageRef -cne $job.record.imageRef -or $row.originBuildId -cne $job.record.originBuildId -or $row.classification -cne $job.record.classification -or $row.kmsKey -cne $c.kmsKey -or $row.sourceRevision -cne $job.substitutions._SOURCE_REVISION -or $row.releaseConfigDigest -cne $job.substitutions._RELEASE_CONFIG_DIGEST -or @($row.objects).Count -ne 3 -or $row.buildSHA256 -cne (Get-SigningContinuationHash $row.buildPath)) { throw 'existing_readback_shape_binding_failed' }
}
$cases=@('real_wrapper_check_once','cached_fifteen_zero_downloads','existing_readback_shape_bindings')
$ordinaryReadbacks=0;$jobs=@($c.jobs)+@([pscustomobject]@{key='later-native-id';id='11111111-1111-1111-1111-111111111111'});$readbacks=@();$errors=@();. $loopBlock
if ($ordinaryReadbacks -ne 1 -or $readbacks.Count -ne 16 -or $errors.Count) { throw 'unmatched_job_ordinary_readback_failed' };$cases+='unmatched_job_ordinary_readback'
$ordinaryReadbacks=0;$retainedReadbacks=@{};$SigningRetainedProofIndexPath='';$SigningRetainedProofIndexSha256='';$jobs=@($c.jobs);$readbacks=@();$errors=@();. $cacheBlock;. $loopBlock
if ($ordinaryReadbacks -ne 15 -or $errors.Count) { throw 'no_index_current_behavior_failed' };$cases+='no_index_current_behavior'
$ordinaryReadbacks=0;$retainedReadbacks=@{};$SigningRetainedProofIndexPath=Join-Path $PSScriptRoot 'signing-successful14-LOCAL-TEST-index03.json';$SigningRetainedProofIndexSha256=('0'*64);$message=$null
try {. $cacheBlock;. $loopBlock} catch {$message=$_.Exception.Message}
if ($message -cne 'Signing retained proof index pin mismatch.' -or $ordinaryReadbacks -ne 0 -or $retainedReadbacks.Count -ne 0) { throw 'invalid_cache_no_fallback_failed' };$cases+='invalid_cache_zero_fallback'
$reportPath=Join-Path $attemptDirectory 'retained-proof-check/report.json'
$receipt=[ordered]@{passed=$true;strictMode='Latest';cases=$cases;productionFunction='Invoke-SigningContinuation';actualController=@{path=$controller;sha256=(Get-SigningContinuationHash $controller)};wrapper=@{path=$c.validator.path;sha256=(Get-SigningContinuationHash $c.validator.path)};actualLocalCurrentCoreReport=@{path=$reportPath;sha256=(Get-SigningContinuationHash $reportPath)};remoteCalls=0;downloadCalls=0;cloudSubmissions=0;ordinaryReadbackStubCallsAreOffline=$true;sourceAdmissionPending=$true}
$out=Join-Path $PSScriptRoot 'signing-controller-retained-focused-check-actual03-20261006.json'
Write-SigningContinuationImmutable $out $receipt
[pscustomobject]@{passed=$true;cases=$cases;receipt=$out;sha256=(Get-SigningContinuationHash $out)}|ConvertTo-Json -Compress
