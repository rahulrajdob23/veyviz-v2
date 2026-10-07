$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0
$controller = 'C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
$packet = 'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/full38-admission-after-history-fix-20261007-iam-four-runtime-retired-lineage-continuation-DRAFT01.json'
$output = 'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/full38-admission-after-history-fix-20261007-iam-four-runtime-retired-discovery-preflight-result01.json'
if (Test-Path -LiteralPath $output) { throw 'Immutable result exists.' }
$started = [DateTimeOffset]::UtcNow
$errors = $null; $tokens = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($controller,[ref]$tokens,[ref]$errors)
if ($errors.Count) { throw 'Controller parse failed.' }
$names = @('Get-SigningContinuationHash','ConvertTo-SigningContinuationCanonicalJson','Get-SigningContinuationRetiredSubmission','Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection','Assert-SigningContinuationJob','Assert-SigningContinuationBatch')
foreach ($name in $names) {
  $matches = @($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true))
  if ($matches.Count -ne 1) { throw "Function binding refused: $name" }
  . ([scriptblock]::Create($matches[0].Extent.Text))
}
if ((Get-SigningContinuationHash $controller) -cne 'e528ad16132267293dd2caf2f80bf21146d6e5dbdb076f4e1ec022c2fc70b344') { throw 'Current controller pin mismatch.' }
if ((Get-SigningContinuationHash $packet) -cne 'eb9b57d5a0db80175a5eee4a1f58aa1ddf1b9a45ea6c5dee41f9d66df3057d78') { throw 'Draft packet pin mismatch.' }
. 'C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/operator-assertion-rotation.ps1'
$invoke = @($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Invoke-SigningContinuation'},$true))[0]
$statements = @($invoke.Body.EndBlock.Statements)
$start = -1; $end = -1
for ($i=0; $i -lt $statements.Count; $i++) {
  if ($statements[$i].Extent.Text -ceq '$jobs = @($c.jobs)') { $start=$i }
  if ($statements[$i].Extent.Text -ceq '$null = Assert-SigningContinuationBatch $c $jobs') { $end=$i }
}
if ($start -lt 0 -or $end -le $start) { throw 'Exact native discovery boundary missing.' }
$body = ($statements[$start..$end].Extent.Text -join "`n")
$bodyHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($body))).ToLowerInvariant()
$c = Get-Content -LiteralPath $packet -Raw | ConvertFrom-Json
$RunId = $c.runId
$signingEvidenceDir = 'C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/artifacts/deploy/veyviz-staging-greenfield/acceptance-d16ff265d-20261006-builds03/image-signing-builds'
$planned = @(Get-ChildItem -LiteralPath $signingEvidenceDir -Filter '*.planned.json' -Recurse -File | Where-Object { $_.FullName.StartsWith((Join-Path $signingEvidenceDir 'continuations')) })
$result = [ordered]@{kind='actual-native-historical-discovery-and-batch-structural-preflight'; startedAt=$started.ToString('o'); sourceCommit='6d719c83e979f575fd2cee88fc4d15ce2a5c3244'; controllerSHA256=(Get-SigningContinuationHash $controller); packet=@{path=$packet;sha256=(Get-SigningContinuationHash $packet)}; nativePowerShell=$PSVersionTable.PSVersion.ToString(); culture=[Globalization.CultureInfo]::CurrentCulture.Name; strictMode='2.0'; exactDiscoveryBodySHA256=$bodyHash; plannedFiles=$planned.Count; originalJobs=@($c.jobs).Count; importedJobs=@($c.importedSelectedProofs).Count; retiredRows=@($c.retiredSubmissions).Count; passed=$false; failure=$null; cloudCalls=0; newJobs=0; newScans=0; proofs=0; remoteWrites=0; integrationWrites=0}
try {
  . ([scriptblock]::Create($body))
  $result.uniqueJobs=@($jobs.id | Sort-Object -Unique).Count
  $result.jobCount=@($jobs).Count
  $result.originalAndEffective38Unchanged=$true
  $retired = @($c.retiredSubmissions | Where-Object id -CEQ 'c6db8572-0131-4b5c-9624-60b51bcb6d9b')[0]
  $clone = ($c | ConvertTo-Json -Depth 100 | ConvertFrom-Json)
  @($clone.retiredSubmissions | Where-Object id -CEQ $retired.id)[0].replacement.effective.sourceRevision='tampered-source'
  $refused=$false
  try { $null = Get-SigningContinuationRetiredSubmission $clone $retired.job } catch { $refused=$_.Exception.Message -ceq 'Retired signing submission is outside the exact reviewed replacement.' }
  if (-not $refused) { throw 'Changed endpoint refusal control failed.' }
  $result.changedEndpointRefused=$refused
  $result.passed=$true
} catch { $result.failure=$_.Exception.Message }
$result.completedAt=[DateTimeOffset]::UtcNow.ToString('o')
$result.elapsedSeconds=([DateTimeOffset]::UtcNow-$started).TotalSeconds
$json=$result | ConvertTo-Json -Depth 30
$stream=[IO.File]::Open($output,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
try { $bytes=[Text.Encoding]::UTF8.GetBytes($json+"`n"); $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
[ordered]@{passed=$result.passed;failure=$result.failure;planned=$result.plannedFiles;jobs=if($result.Contains('jobCount')){$result.jobCount}else{0};elapsedSeconds=$result.elapsedSeconds;receipt=$output;sha256=(Get-SigningContinuationHash $output)} | ConvertTo-Json -Compress
if (-not $result.passed) { exit 1 }
