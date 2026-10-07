$ErrorActionPreference='Stop'
Set-StrictMode -Version 2.0
$controller='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($controller,[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'controller_parse_failed'}
foreach($name in @('Get-SigningContinuationHash','ConvertTo-SigningContinuationCanonicalJson','Write-SigningContinuationImmutable','Get-SigningContinuationRetiredSubmission','Assert-SigningContinuationJob')){
  $fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -CEQ $name)
  if($fn.Count -ne 1){throw 'source_function_not_unique'}
  Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()
}
if((Get-SigningContinuationHash $controller) -cne '59e2a678f8d482f86f67011708af23e3f24ac3cbe49bc614839a14705ade2891'){throw 'controller_changed'}
. 'C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/operator-assertion-rotation.ps1'
$c=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'full38-admission-after-history-fix-20261007-final-continuation-DRAFT.json') -Raw|ConvertFrom-Json
$history=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'full38-admission-after-history-fix-20261007-history-custody.json') -Raw|ConvertFrom-Json
$RunId=$c.runId;$rows=@()
foreach($h in $history.history){
  $blocker=$null;$retired=$null
  try{Assert-SigningContinuationJob $c $h.job;$retired=Get-SigningContinuationRetiredSubmission $c $h.job}catch{$blocker=$_.Exception.Message}
  $rows+=[ordered]@{key=$h.key;id=$h.id;passed=($null -eq $blocker);blocker=$blocker;ordinaryExactRecord=($null -eq $retired -and $null -eq $blocker);retiredDistinctCustody=($null -ne $retired);selectedNativeStatus=$h.selectedNativeStatus;selectedTerminal=$h.selectedTerminal}
}
$result=[ordered]@{kind='actual-controller-source-historical-custody-check';controllerSHA256=(Get-SigningContinuationHash $controller);historicalRows=@($rows).Count;passed=@($rows|Where-Object passed).Count;ordinaryExactRecord=@($rows|Where-Object ordinaryExactRecord).Count;retiredDistinctCustody=@($rows|Where-Object retiredDistinctCustody).Count;rows=$rows;rootReviewed=$c.rootReviewed;submissionReady=$c.submissionReady;submissionBudget=$c.submissionBudget;authenticatedAdmissionRun=$false;remoteCalls=0;cloudSubmissions=0;proofsAwarded=0}
Write-SigningContinuationImmutable (Join-Path $PSScriptRoot 'full38-admission-after-history-fix-20261007-history-source-check.json') $result
@{rows=$result.historicalRows;passed=$result.passed;ordinaryExactRecord=$result.ordinaryExactRecord;retiredDistinctCustody=$result.retiredDistinctCustody;blockers=@($rows|Where-Object {-not $_.passed}|ForEach-Object {@{id=$_.id;blocker=$_.blocker}});admission=$false;remoteCalls=0}|ConvertTo-Json -Depth 6 -Compress
if($result.passed -ne $result.historicalRows){exit 2}
