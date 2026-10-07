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
$taskForward=@('-Phase','Builds','-RunId','acceptance-lpr-scope-d148e5c8f-20261007-build01','-IncrementalBuilds','-ExpectedBuildImages','lpr-service','-SourceRepositoryResource','projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2','-GoogleCredentialsPath','C:/secure/veyviz-staging-terraform-sa.json','-Execute')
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
if($taskSource.commit -cne '1369dcfeab3d063053f39ce3081308d7a949a656' -or -not $taskSource.clean -or $EnvironmentName -cne 'veyviz-staging' -or $namespace -cne 'veyviz-staging' -or $RuntimeValuesPath -cne '' -or $ReviewedRuntimeCustodyPath -cne ''){throw 'actual candidate defaults/source/config refused'}
$taskConfigPath=Join-Path $taskRoot 'full38-admission-after-history-fix-20261007-lpr-successor-config.json'
Write-New $taskConfigPath $taskConfig
$taskDraftPath=Join-Path $taskRoot 'full38-admission-after-history-fix-20261007-lpr-successor-DRAFT01.json'
$taskPacket=Get-Content -LiteralPath $taskDraftPath -Raw|ConvertFrom-Json
$taskPacket|Add-Member releaseConfig $taskConfig; $taskPacket|Add-Member releaseConfigDigest $taskConfig.digest
$taskPacket.blockingInput='ROOT review of single-LPR submission; authenticated staging/source/config guards required; no retained signing repetition'
$taskPacket|Add-Member configSnapshot ([pscustomobject]@{path=$taskConfigPath;sha256=(Get-FileHash $taskConfigPath).Hash.ToLowerInvariant()})
$taskPacket|Add-Member collectionEngine ([pscustomobject]@{path=$taskActualEngine;sha256=(Get-FileHash $taskActualEngine).Hash.ToLowerInvariant();version=$PSVersionTable.PSVersion.ToString();culture=[Globalization.CultureInfo]::CurrentCulture.Name;wrapperDefaultForwardingExecuted=$true;canonicalInitializationExecuted=$true;cloudCalls=0})
$taskPrepared=Join-Path $taskRoot 'full38-admission-after-history-fix-20261007-lpr-successor-PREPARED.json'
Write-New $taskPrepared $taskPacket
@{packet=@{path=$taskPrepared;sha256=(Get-FileHash $taskPrepared).Hash.ToLowerInvariant()};config=@{path=$taskConfigPath;sha256=(Get-FileHash $taskConfigPath).Hash.ToLowerInvariant();digest=$taskConfig.digest};source=$taskSource.commit;files=@($taskConfig.files).Count;nativeCloudCalls=0}|ConvertTo-Json -Depth 5 -Compress
