param([Parameter(Mandatory)][string]$RootCustodyPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$RootCustodySHA256,[Parameter(Mandatory)][string]$SigningContinuationPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$SigningContinuationSHA256)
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
if(-not $taskCustody.rootReviewed -or -not $taskCustody.admitted -or -not $taskCustody.helmEffectsAuthorized -or $taskCustody.currentExecutorCommit -cne '540d98b63a8749969184e3119529cb4bf6bcc2ad' -or $taskCustody.current38ActualSecurityClosure.sha256 -cne '2591e6628389ffd7f5b46c6ef9ed6f94b0f06e4d62da51419980203d9b6806d3'){throw 'exact_ROOT_runtime_custody_required'}
$taskRuntimeValues='C:/secure/acceptance-runtime-70d5675f-20261007-iam06/runtime-current-values-candidate-IAM-DRAFT01.yaml'
if((Get-FileHash -LiteralPath $taskRuntimeValues -Algorithm SHA256).Hash.ToLowerInvariant() -cne '1958afba22e878baebe4844457f2aa74ee782dd3697d36ee29c66210dadfffd9'){throw 'current_runtime_values_changed'}
$taskForward=@('-Phase','Runtime','-RunId','acceptance-d16ff265d-20261006-builds03','-ConfirmBackupMode','snapshot','-PrivateConfigPath','C:/secure/veyviz-staging-greenfield.private.json','-GoogleCredentialsPath','C:/secure/veyviz-staging-terraform-sa.json','-RuntimeValuesPath',$taskRuntimeValues,'-ReviewedRuntimeCustodyPath',$RootCustodyPath,'-ReviewedRuntimeCustodySHA256',$RootCustodySHA256,'-SigningContinuationPath',$SigningContinuationPath,'-SigningContinuationSHA256',$SigningContinuationSHA256,'-SigningAttemptId','audit-runtime-540-current85-01','-Execute')
. $taskPrefix.GetScriptBlock() -Forward $taskForward
$taskActualForwarded=$forwarded.Clone()
$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskController,[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'controller parse refused'}
$taskBoundary=@($taskAst.EndBlock.Statements|Where-Object{$_.Extent.Text -ceq "Assert-Tool 'terraform'"})
if($taskBoundary.Count -ne 1){throw 'side-effect boundary missing'}
$taskPrefix=Get-FileBoundPrefix $taskAst $taskBoundary[0].Extent.StartOffset
. $taskPrefix.GetScriptBlock() @taskActualForwarded

$taskContinuation=Get-Content -LiteralPath $SigningContinuationPath -Raw|ConvertFrom-Json
if((Get-FileHash -LiteralPath $SigningContinuationPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $SigningContinuationSHA256){throw 'continuation hash mismatch'}
$taskOriginalPath=$taskContinuation.currentSigningConfig.path
$taskExpectedPath=$signingCloudBuildConfigPath
$taskGuard=@($taskAst.FindAll({param($n) $n -is [Management.Automation.Language.IfStatementAst] -and $n.Extent.Text.Contains("Signing executor config/KMS/identity binding mismatch.")},$true))
if($taskGuard.Count -ne 1){throw 'exact binding guard unavailable'}
$taskOriginalRejected=$false
$c=$taskContinuation
try { . ([scriptblock]::Create($taskGuard[0].Extent.Text)) } catch { if($_.Exception.Message -cne 'Signing executor config/KMS/identity binding mismatch.'){throw};$taskOriginalRejected=$true }
if(-not $taskOriginalRejected -or $taskOriginalPath -ceq $taskExpectedPath){throw 'not demonstrated path mismatch'}
if([IO.Path]::GetFullPath($taskOriginalPath) -cne [IO.Path]::GetFullPath($taskExpectedPath)){throw 'path identity mismatch'}
$taskOriginalData=$taskContinuation|ConvertTo-Json -Depth 100
$taskContinuation.currentSigningConfig.path=$taskExpectedPath
$c=$taskContinuation
. ([scriptblock]::Create($taskGuard[0].Extent.Text))
$taskCorrectedFile=Join-Path $taskRoot 'audit-runtime-20261008-binding-fix-continuation-DRAFT01.json'
Write-New $taskCorrectedFile $taskContinuation
$taskContinuation.currentSigningConfig.path=$taskOriginalPath
if(($taskContinuation|ConvertTo-Json -Depth 100) -cne $taskOriginalData){throw 'other continuation data changed'}
$taskResult=@{kind='actual-native-canonical-AST-binding-preflight';engine=$PSVersionTable.PSVersion.ToString();culture=[Globalization.CultureInfo]::CurrentCulture.Name;originalContinuation=@{path=$SigningContinuationPath;sha256=$SigningContinuationSHA256};firstMismatch='currentSigningConfig.path';actualCallerPath=$taskOriginalPath;actualCanonicalPath=$taskExpectedPath;pathIdentityEqual=$true;signingConfigSHA256=(Get-FileHash -LiteralPath $taskExpectedPath -Algorithm SHA256).Hash.ToLowerInvariant();originalGuardRefused=$taskOriginalRejected;correctedActualGuardPassed=$true;onlyChangedField='currentSigningConfig.path';correctedContinuation=@{path=$taskCorrectedFile;sha256=(Get-FileHash -LiteralPath $taskCorrectedFile -Algorithm SHA256).Hash.ToLowerInvariant()};sourceFilesUnchanged=$true;cloudCalls=0;newJobs=0;helmEffects=0}
$taskResultPath=Join-Path $taskRoot 'audit-runtime-20261008-binding-fix-preflight01.actual.json'
Write-New $taskResultPath $taskResult
@{receipt=@{path=$taskResultPath;sha256=(Get-FileHash -LiteralPath $taskResultPath -Algorithm SHA256).Hash.ToLowerInvariant()};result=$taskResult}|ConvertTo-Json -Depth 100 -Compress
