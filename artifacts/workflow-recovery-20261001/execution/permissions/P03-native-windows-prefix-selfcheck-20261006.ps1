param([string]$Ready,[string]$ReadySHA256)
$ErrorActionPreference='Stop'
function Get-W06SHA([string]$Path){$taskStream=[IO.File]::OpenRead($Path);$taskSHA=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($taskSHA.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}finally{$taskStream.Dispose();$taskSHA.Dispose()}}
$taskRepo='E:\vw\veyviz-mobile-app-v2'
$taskMonitor=Join-Path $PSScriptRoot 'P03-native-owned-monitor01-20261006.ps1'
$taskLease=Get-Content -LiteralPath $Ready -Raw | ConvertFrom-Json
if((Get-W06SHA $Ready) -cne $ReadySHA256){throw 'P03ready01_exact_hash_required'}
$Prefix=[IO.Path]::GetFullPath($taskLease.runtimeDescriptor.prefix)
if($Prefix -cne $taskLease.runtimeDescriptor.prefix -or $Prefix.Contains('/')){throw 'P03ready01_canonical_backslash_prefix_required'}
$taskWrapper=Join-Path $PSScriptRoot 'P03-native-main01-20261006.cjs'
$FreezeSHA256=$ReadySHA256
$taskExpectedMode='--execute'
$taskRequest=@{parentPid=222}
$taskTokens=$null;$taskErrors=$null
$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskMonitor,[ref]$taskTokens,[ref]$taskErrors)
if($taskErrors.Count){throw 'actual_monitor_parser_error'}
$taskIf=@($taskAst.FindAll({param($taskNode) $taskNode -is [Management.Automation.Language.IfStatementAst] -and $taskNode.Extent.Text.Contains("throw 'exact_PTY_node_identity_unavailable'")},$true))
if($taskIf.Count -ne 1){throw 'actual_monitor_predicate_exact_selection_required'}
$taskPredicate=[scriptblock]::Create($taskIf[0].Clauses[0].Item1.Extent.Text)
$taskBase='node.exe --max-old-space-size=512 '+$taskWrapper+' --freeze-sha '+$FreezeSHA256+' --prefix '
$taskRootInfo=[pscustomobject]@{Name='node.exe';ParentProcessId=222;CommandLine=$taskBase+$Prefix+' --execute'}
if(& $taskPredicate){throw 'canonical_backslash_argv_rejected'}
$taskRootInfo.CommandLine=$taskBase+$Prefix.Replace('\','/')+' --execute'
if(!(& $taskPredicate)){throw 'forward_slash_mismatch_not_rejected'}
$taskRootInfo.CommandLine=$taskBase+$Prefix+' --execute'
$taskRootInfo.ParentProcessId=223
if(!(& $taskPredicate)){throw 'wrong_parent_not_rejected'}
$taskRootInfo.ParentProcessId=222
$taskRootInfo.CommandLine=$taskBase+$Prefix+' --entry-only'
if(!(& $taskPredicate)){throw 'wrong_mode_not_rejected'}
@{kind='P03-actual-monitor-command-prefix-structure-check';completed=$true;checks=4;actualMonitorPredicateRead=$true;monitorSHA256=(Get-W06SHA $taskMonitor);readySHA256=$ReadySHA256;canonicalPrefix=$Prefix;forwardSlashRejected=$true;parentMismatchRejected=$true;modeMismatchRejected=$true;structureOnly=$true;actualProcessIdentityClaimed=$false;ownersStarted=0;authFlows=0;requests=0;grants=0;dataWrites=0;runtimeLaunched=$false} | ConvertTo-Json -Depth 5 -Compress
