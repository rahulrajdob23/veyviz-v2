$ErrorActionPreference='Stop'
Set-StrictMode -Version 2.0
$prepared=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'signing-integration-prepared02-20261006.json') -Raw|ConvertFrom-Json
. $prepared.helperFunctions.path
$wrapperTokens=$null;$wrapperErrors=$null
$wrapperAst=[Management.Automation.Language.Parser]::ParseFile($prepared.candidateWrapper.path,[ref]$wrapperTokens,[ref]$wrapperErrors)
if($wrapperErrors.Count){throw 'candidate_wrapper_parse_failed'}
$assignments=@($wrapperAst.FindAll({param($n) $n -is [Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -ceq '$OutputDirectory'},$true))
if($assignments.Count -ne 1){throw 'default_output_assignment_not_unique'}
$reviewRoot='C:\Users\rahul\.codex\worktrees\customer-native-signin\veyviz-mobile-app-v2'
$expectedParent=Join-Path $reviewRoot 'artifacts\deploy\signing-validation'
$reviewDeploymentScriptRoot=Join-Path $reviewRoot 'tools\deploy'
$OutputDirectory=''
# Invoke-Expression has no source file, so bind the extracted automatic variable
# to the actual destination wrapper directory without invoking that wrapper.
Invoke-Expression $assignments[0].Extent.Text.Replace('$PSScriptRoot','$reviewDeploymentScriptRoot')
  $actualParent=Split-Path $OutputDirectory -Parent
  if([IO.Path]::GetFullPath($actualParent) -cne [IO.Path]::GetFullPath($expectedParent)){throw 'default_output_not_under_ignored_artifacts'}
  if(-not (Split-Path $OutputDirectory -Leaf).StartsWith('signing-validator-readback-')){throw 'attempt_prefix_lost'}
$ignored=& git -C $reviewRoot check-ignore -- 'artifacts/deploy/signing-validation/probe.json'
if($LASTEXITCODE -ne 0 -or $ignored -cne 'artifacts/deploy/signing-validation/probe.json'){throw 'validator_default_output_not_git_ignored'}
$command=Join-Path $PSScriptRoot 'signing-integration-root-command02-20261006.ps1'
$tokens=$null;$errors=$null
[void][Management.Automation.Language.Parser]::ParseFile($command,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'root_review_command_parse_failed'}
$result=[ordered]@{passed=$true;wrapperSha256=(Get-SigningContinuationHash $prepared.candidateWrapper.path);defaultAssignmentExecutedOffline=$true;defaultArtifactParent=$actualParent;reviewWorktreeGitIgnoreConfirmed=$true;attemptPrefixPreserved=$true;wrapperParserErrors=0;rootCommandParserErrors=0;rootCommandExecuted=$false;productEdits=0;remoteCalls=0;newCloudJobs=0}
Write-SigningContinuationImmutable (Join-Path $PSScriptRoot 'signing-integration-artifact-check-result-20261006.json') $result
$result|ConvertTo-Json -Depth 4 -Compress
