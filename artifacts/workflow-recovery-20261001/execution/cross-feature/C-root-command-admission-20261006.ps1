param([string]$CommandFile,[string]$PreparedDescriptor,[string]$PreparedSHA256)
$ErrorActionPreference='Stop'
function Get-W06SHA([string]$Path){$taskStream=[IO.File]::OpenRead($Path);$taskSHA=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($taskSHA.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}finally{$taskStream.Dispose();$taskSHA.Dispose()}}
$taskRoot='E:\vw\veyviz-mobile-app-v2';$taskTokens=$null;$taskErrors=$null;$taskCommandSHA=$null
if($CommandFile){
 $taskCommandPath=(Resolve-Path -LiteralPath $CommandFile).Path;if([IO.Path]::GetDirectoryName($taskCommandPath) -cne $PSScriptRoot){throw 'C_scoped_saved_command_required'}
 $taskCommandAst=[Management.Automation.Language.Parser]::ParseFile($taskCommandPath,[ref]$taskTokens,[ref]$taskErrors);if($taskErrors.Count){throw 'C_saved_command_parser_error'}
 $taskCalls=@($taskCommandAst.FindAll({param($taskNode)$taskNode -is [Management.Automation.Language.CommandAst]},$true));if($taskCalls.Count -ne 1 -or $taskCalls[0].CommandElements.Count -ne 3){throw 'C_exact_finite_saved_command_required'}
 $taskLauncher=[IO.Path]::GetFullPath($taskCalls[0].CommandElements[0].Value);$DescriptorSHA256=$taskCalls[0].CommandElements[2].Value
 if($taskCalls[0].CommandElements[1].Extent.Text -cne '-DescriptorSHA256' -or $DescriptorSHA256 -cnotmatch '^[a-f0-9]{64}$'){throw 'C_explicit_SHA_argument_required'}
 $taskCommandSHA=Get-W06SHA $taskCommandPath;$taskLauncherText=Get-Content -LiteralPath $taskLauncher -Raw
 $taskDescriptorMatch=[regex]::Match($taskLauncherText,"\`$taskDescriptor=Join-Path \`$PSScriptRoot '([^']+)'");if(!$taskDescriptorMatch.Success){throw 'C_exact_descriptor_source_missing'}
 $taskDescriptor=Join-Path $PSScriptRoot $taskDescriptorMatch.Groups[1].Value
}else{
 $taskDescriptor=(Resolve-Path -LiteralPath $PreparedDescriptor).Path;$DescriptorSHA256=$PreparedSHA256
 if([IO.Path]::GetDirectoryName($taskDescriptor) -cne $PSScriptRoot -or $DescriptorSHA256 -cnotmatch '^[a-f0-9]{64}$'){throw 'C_scoped_prepared_descriptor_required'}
 $taskLease=Get-Content -LiteralPath $taskDescriptor -Raw | ConvertFrom-Json;$taskLauncher=Join-Path $taskRoot $taskLease.launcher;$taskLauncherText=Get-Content -LiteralPath $taskLauncher -Raw
}
if((Get-W06SHA $taskDescriptor) -cne $DescriptorSHA256){throw 'C_actual_descriptor_SHA_mismatch'}
$taskLease=Get-Content -LiteralPath $taskDescriptor -Raw | ConvertFrom-Json;if([IO.Path]::GetFullPath((Join-Path $taskRoot $taskLease.launcher)) -cne $taskLauncher){throw 'C_exact_launcher_binding_required'}
foreach($taskPin in $taskLease.sourcePins.PSObject.Properties){if((Get-W06SHA (Join-Path $taskRoot $taskPin.Name)) -cne $taskPin.Value){throw ('C_actual_source_pin_mismatch:'+ $taskPin.Name)}}
if(!$taskLauncherText.Contains('function Get-W06SHA') -or $taskLauncherText.Contains('Get-FileHash')){throw 'C_available_builtin_hash_required'}
$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskLauncher,[ref]$taskTokens,[ref]$taskErrors);if($taskErrors.Count){throw 'C_launcher_parser_error'}
$taskAssignment=$taskAst.Find({param($taskNode)$taskNode -is [Management.Automation.Language.AssignmentStatementAst] -and $taskNode.Left.Extent.Text -eq '$taskArguments'},$true)
$taskMonitor=Join-Path $taskRoot $taskLease.runtimeDescriptor.monitor;$taskPrefix=[IO.Path]::GetFullPath($taskLease.runtimeDescriptor.prefix)
Invoke-Expression $taskAssignment.Extent.Text
$taskExpected=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$taskMonitor+'"'),'-Freeze',('"'+$taskDescriptor+'"'),'-FreezeSHA256',$DescriptorSHA256,'-Prefix',('"'+$taskPrefix+'"'),'-Mode','business')
if($taskArguments.Count -ne 14){throw 'C_actual_Windows_argv_not14'};for($taskIndex=0;$taskIndex -lt 14;$taskIndex++){if($taskArguments[$taskIndex] -cne $taskExpected[$taskIndex]){throw ('C_actual_Windows_argv_mismatch:'+ $taskIndex)}}
foreach($taskSuffix in @('.request.json','.ack.json','.state.json','.runner.stdout.log','.runner.stderr.log','.monitor.json','.monitor.stdout.log','.monitor.stderr.log')){if(Test-Path -LiteralPath ($taskPrefix+$taskSuffix)){throw ('C_unused_actual_prefix_required:'+ $taskSuffix)}}
$taskProof=[ordered]@{kind='C-saved-command-actual-Windows-source-admission';powershellVersion=$PSVersionTable.PSVersion.ToString();commandSHA=$taskCommandSHA;descriptor=$taskDescriptor;descriptorSHA=$DescriptorSHA256;launcherSHA=(Get-W06SHA $taskLauncher);sourcePins=@($taskLease.sourcePins.PSObject.Properties).Count;nativeArgumentCount=14;unusedPrefix=$taskPrefix;chain=$taskLease.chain;preparedOnly=(!$CommandFile);nativeImports=0;owners=0;auth=0;monitorsStarted=0;runtimeLaunches=0;sourceAndArgvActuallyExecuted=$true}
$taskProof | ConvertTo-Json -Depth 5 -Compress
