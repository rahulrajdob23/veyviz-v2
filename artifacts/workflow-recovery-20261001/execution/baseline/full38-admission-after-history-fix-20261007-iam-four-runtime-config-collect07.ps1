param([Parameter(Mandatory)][string]$RootCustodyPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$RootCustodySHA256)
$ErrorActionPreference='Stop'
Import-Module Microsoft.PowerShell.Utility
$taskRequiredEngine='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe'
$taskActualEngine=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
if($PSVersionTable.PSEdition -cne 'Core' -or $PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN' -or -not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($taskActualEngine),[IO.Path]::GetFullPath($taskRequiredEngine))){throw 'collector requires reviewed pwsh7.6.5/en-IN'}
$taskRoot=$PSScriptRoot
$taskRepo='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2'
$taskController=Join-Path $taskRepo 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
$taskWrapper=Join-Path $taskRepo 'tools/deploy/invoke-veyviz-staging-deploy.ps1'
function Get-FileBoundPrefix($Ast,$Offset){
 $statements=[Collections.Generic.List[Management.Automation.Language.StatementAst]]::new()
 foreach($statement in $Ast.EndBlock.Statements){if($statement.Extent.StartOffset -ge $Offset){break};$statements.Add($statement.Copy())}
 $block=[Management.Automation.Language.StatementBlockAst]::new($Ast.EndBlock.Extent,$statements,$null)
 $named=[Management.Automation.Language.NamedBlockAst]::new($Ast.EndBlock.Extent,[Management.Automation.Language.TokenKind]::End,$block,$false)
 return [Management.Automation.Language.ScriptBlockAst]::new($Ast.Extent,$Ast.ParamBlock.Copy(),$null,$null,$named,$null)
}
function Write-New($Path,$Value){$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Value|ConvertTo-Json -Depth 100)+"`n");if(Test-Path -LiteralPath $Path){if([Convert]::ToBase64String([IO.File]::ReadAllBytes($Path)) -cne [Convert]::ToBase64String($bytes)){throw 'frozen collection changed'};return};$stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew);try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}}
$tokens=$null;$errors=$null
$taskWrapperAst=[Management.Automation.Language.Parser]::ParseFile($taskWrapper,[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'wrapper parse refused'}
$taskBoundary=@($taskWrapperAst.EndBlock.Statements|Where-Object{$_.Extent.Text -ceq '& $orchestrator @forwarded'})
if($taskBoundary.Count -ne 1){throw 'wrapper boundary missing'}
$taskPrefix=Get-FileBoundPrefix $taskWrapperAst $taskBoundary[0].Extent.StartOffset
if((Get-FileHash -LiteralPath $RootCustodyPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $RootCustodySHA256){throw 'ROOT_runtime_custody_pin_changed'}
$taskCustody=Get-Content -LiteralPath $RootCustodyPath -Raw|ConvertFrom-Json
if(-not $taskCustody.rootReviewed -or -not $taskCustody.admitted -or -not $taskCustody.helmEffectsAuthorized -or $taskCustody.currentExecutorCommit -cne '6d719c83e979f575fd2cee88fc4d15ce2a5c3244' -or $taskCustody.current38ActualSecurityClosure.sha256 -cne '419e50af92b278c6591bc3b905c33297573a66e6b4b2af66e7c6d0d485290962'){throw 'exact_ROOT_runtime_custody_required'}
$taskRuntimeValues='C:/secure/acceptance-runtime-70d5675f-20261007-iam06/runtime-current-values-candidate-IAM-DRAFT01.yaml'
if((Get-FileHash -LiteralPath $taskRuntimeValues -Algorithm SHA256).Hash.ToLowerInvariant() -cne '1958afba22e878baebe4844457f2aa74ee782dd3697d36ee29c66210dadfffd9'){throw 'current_runtime_values_changed'}
$taskForward=@('-Phase','Runtime','-RunId','acceptance-d16ff265d-20261006-builds03','-ConfirmBackupMode','snapshot','-PrivateConfigPath','C:/secure/veyviz-staging-greenfield.private.json','-GoogleCredentialsPath','C:/secure/veyviz-staging-terraform-sa.json','-RuntimeValuesPath',$taskRuntimeValues,'-ReviewedRuntimeCustodyPath',$RootCustodyPath,'-ReviewedRuntimeCustodySHA256',$RootCustodySHA256,'-SigningContinuationPath','E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/full38-admission-after-history-fix-20261007-iam-four-runtime-retired-lineage-continuation-DRAFT01.json','-SigningContinuationSHA256','eb9b57d5a0db80175a5eee4a1f58aa1ddf1b9a45ea6c5dee41f9d66df3057d78','-SigningAttemptId','final-runtime-iam-6d719-renew01','-Execute')
. $taskPrefix.GetScriptBlock() -Forward $taskForward
$taskActualForwarded=$forwarded.Clone()
$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskController,[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'controller parse refused'}
$taskBoundary=@($taskAst.EndBlock.Statements|Where-Object{$_.Extent.Text -ceq "Assert-Tool 'terraform'"})
if($taskBoundary.Count -ne 1){throw 'side-effect boundary missing'}
$taskPrefix=Get-FileBoundPrefix $taskAst $taskBoundary[0].Extent.StartOffset
. $taskPrefix.GetScriptBlock() @taskActualForwarded
$taskConfig=Get-ReleaseConfigSnapshot
$taskSource=Get-SourceProvenance
if($taskSource.commit -cne '6d719c83e979f575fd2cee88fc4d15ce2a5c3244' -or -not $taskSource.clean -or $EnvironmentName -cne 'veyviz-staging' -or $namespace -cne 'veyviz-staging' -or -not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($RuntimeValuesPath),[IO.Path]::GetFullPath($taskRuntimeValues)) -or $ReviewedRuntimeCustodyPath -cne $RootCustodyPath -or $PreserveAdminRuntime -or $DisableAtomicRollback){throw 'actual candidate defaults/source/config refused'}
$taskConfigPath=Join-Path $taskRoot 'full38-admission-after-history-fix-20261007-iam-four-runtime-config-ROOT04.json'
Write-New $taskConfigPath $taskConfig
Write-New (Join-Path $taskRoot "full38-admission-after-history-fix-20261007-iam-four-runtime-source-ROOT04.json") $taskSource
@{source=$taskSource.commit;configDigest=$taskConfig.digest;cloudCalls=0}|ConvertTo-Json -Compress
