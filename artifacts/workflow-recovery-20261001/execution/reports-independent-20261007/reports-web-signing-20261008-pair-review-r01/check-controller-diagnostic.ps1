$ErrorActionPreference='Stop'
Import-Module Microsoft.PowerShell.Utility
$index=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'test-fixture-index-v2.json') -Raw | ConvertFrom-Json
$prepared=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'patch-prepared.json') -Raw | ConvertFrom-Json
$names=@('Get-SigningContinuationHash','ConvertTo-SigningContinuationCanonicalJson','Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection')
function Invoke-ReviewSelector($Source,$Packet,[string]$ExpectedStop,[bool]$ImportPair=$false) {
  $tokens=$null;$parseErrors=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile($Source.path,[ref]$tokens,[ref]$parseErrors)
  if ($parseErrors.Count) { throw ($parseErrors | ConvertTo-Json -Depth 10) }
  if ((Get-FileHash -LiteralPath $Source.path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Source.sha256) { throw 'Review source pin changed.' }
  $definitions=@(foreach ($name in $names) {
    $found=@($ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true))
    if ($found.Count -ne 1) { throw ('Exact function required: '+$name) }
    $found[0].Extent.Text
  })
  . ([scriptblock]::Create(($definitions -join "`n")))
  if ((Get-SigningContinuationHash $Packet.path) -cne $Packet.sha256) { throw 'Review fixture pin changed.' }
  $c=Get-Content -LiteralPath $Packet.path -Raw | ConvertFrom-Json
  $stopped=$null;$imports=@()
  try {
    $result=Get-SigningContinuationFinalCandidate $c
    if ($null -eq $result) { throw 'Expected candidate predecessor result.' }
    if ($ImportPair) { foreach ($job in $index.newImports.job) {
      $admission=Get-SigningContinuationImportedSelection $c $job
      if ($admission.kind -cne 'one-native-ReportsWeb-image-signing-root-review' -or $admission.record.imageRef -cne $job.record.imageRef) { throw 'Exact genuine pair admission required.' }
      $imports+=@{key=$job.key;id=$job.id;kind=$admission.kind}
    } }
  } catch {
    $stopped=$_.Exception.Message
    if ($stopped -ceq 'Reports/Web inherited authority changed.') {
      $m=Get-Content -LiteralPath $c.finalCandidate.path -Raw|ConvertFrom-Json
      $p=Get-Content -LiteralPath $m.predecessor.path -Raw|ConvertFrom-Json
      $pm=Get-Content -LiteralPath $p.finalCandidate.path -Raw|ConvertFrom-Json
      $r=Get-Content -LiteralPath $m.reportsWebReadback.path -Raw|ConvertFrom-Json
      @{actualIam=(ConvertTo-SigningContinuationCanonicalJson $m.iamSuccessor);expectedIam=(ConvertTo-SigningContinuationCanonicalJson $pm.iamSuccessor);count=@($r.images).Count;actualKeys=(ConvertTo-SigningContinuationCanonicalJson @($r.images.key|Sort-Object));expectedKeys=(ConvertTo-SigningContinuationCanonicalJson @('reports-service','web'))}|ConvertTo-Json -Compress|Write-Host
    }
  }
  if ($ExpectedStop) { if ($stopped -cne $ExpectedStop) { throw ('Wrong refusal: expected='+$ExpectedStop+';actual='+$stopped) } }
  elseif ($stopped) { throw $stopped }
  return @{passed=$true;source=$Source;packet=$Packet;actualStop=$stopped;pairImports=$imports;full38RegistrationPASS=$false}
}
$checks=@()
$checks+=Invoke-ReviewSelector $prepared.originalController $index.actualReview.packet 'Final candidate requires exactly reviewed LPR/Web/Reports.'
$checks+=Invoke-ReviewSelector $prepared.controller $index.actualReview.packet 'IAM candidate requires exactly four reviewed services.'
$checks+=Invoke-ReviewSelector $prepared.controller $index.currentFixture.packet 'IAM candidate requires exact completed predecessor coverage.'
$checks+=Invoke-ReviewSelector $prepared.controller $index.qualifiedFixture.packet '' $true
$result=@{passed=$true;checks=$checks;actualFunctionsExtractedByAST=$true;wholeControllerNotInvoked=$true;fixtureFlagsNotRootAdmission=$true;managedSourceChanged=$false;remoteCalls=0;newScans=0;full38RegistrationPASS=$false}
$output=Join-Path $PSScriptRoot 'controller-pair-check-diagnostic.actual.json'
$stream=[IO.File]::Open($output,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try { $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($result|ConvertTo-Json -Depth 100)+"`n");$stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
@{passed=$true;checks=$checks.Count;receipt=$output;sha256=(Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant();full38RegistrationPASS=$false}|ConvertTo-Json -Compress
