$ErrorActionPreference='Stop'
# Execute the real wrapper's resume route with the one read function replaced by
# a throwing recorder. These cases are control-flow checks, never Cloud proof.
$path=Join-Path $PSScriptRoot 'signing-validator-authenticated-20261006.ps1'
$source=[IO.File]::ReadAllText($path)
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if ($errors.Count) {throw 'wrapper_parser_errors'}
$read=@($ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-ValidatorRead'},$true))
if ($read.Count -ne 1) {throw 'native_read_seam_not_unique'}
$global:SigningValidatorCheckReads=[Collections.Generic.List[object]]::new()
$replacement=@'
function Invoke-ValidatorRead([string[]]$Arguments,[string]$Path) {
  $global:SigningValidatorCheckReads.Add([pscustomobject]@{arguments=$Arguments;path=$Path})
  throw 'offline_native_read_seam_only'
}
'@
$source=$source.Substring(0,$read[0].Extent.StartOffset)+$replacement+$source.Substring($read[0].Extent.EndOffset)
$output=Join-Path $PSScriptRoot ('signing-validator-offline-resume-'+[Guid]::NewGuid().ToString('N'))
$stubPath=Join-Path $PSScriptRoot ('signing-validator-offline-resume-wrapper-'+[Guid]::NewGuid().ToString('N')+'.ps1')
$stream=[IO.File]::Open($stubPath,[IO.FileMode]::CreateNew)
try {$bytes=[Text.UTF8Encoding]::new($false).GetBytes($source);$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
$reply=. $stubPath -Mode Check -Continuation (Join-Path $PSScriptRoot 'signing-continuation-admission-DRAFT-NOT-AUTHORIZED-20261006.json') -RetainedProofIndex (Join-Path $PSScriptRoot 'signing-validator-resume-index02-20261006.json') -RetainedProofIndexSha256 '435128136fb4922ec45ff95ed6e2e4ac8138cce4359bb98bca838ef81d5e3ab8' -OutputDirectory $output
$summary=($reply -join "`n")|ConvertFrom-Json
$report=Get-Content -LiteralPath $summary.receipt -Raw|ConvertFrom-Json
$expected=@('forensics-service','haproxy','iam-service','integration-dispatcher','kubectl')
if ($global:SigningValidatorCheckReads.Count -ne 5 -or $report.newNativeIdReads -ne 0 -or $report.nativeProofEligibleReuses -ne 9 -or $report.admittedReuses -ne 0) {throw 'resume_inventory_or_no_replay_assertion_failed'}
for($i=0;$i -lt 5;$i++) {
  $args=$global:SigningValidatorCheckReads[$i].arguments
  if (($args[0..2] -join ' ') -cne 'storage objects describe' -or $args[3] -cne "gs://veyviz-staging-release-evidence/release-evidence/customer-native-44d8dfb14df7-20261004-prep01/$($expected[$i])/image-sbom.cdx.json") {throw 'resume_reads_other_than_exact_missing_five'}
}
[pscustomobject]@{passed=$true;stubbedNativeReads=5;retainedEligibleProofs=9;newNativeIdReads=0;cloudCalls=0;actualAuthenticatedNewProofs=0;caseReceipt=$summary.receipt}|ConvertTo-Json -Compress
