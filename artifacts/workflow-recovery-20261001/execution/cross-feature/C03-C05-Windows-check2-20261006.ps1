$ErrorActionPreference='Stop'
function Get-W06SHA([string]$Path){$taskStream=[IO.File]::OpenRead($Path);$taskSHA=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($taskSHA.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}finally{$taskStream.Dispose();$taskSHA.Dispose()}}
$taskProof=@()
foreach($taskChain in @('C03','C05')){
 $taskFile=Join-Path $PSScriptRoot ($taskChain+'-root-launch2-20261006.ps1');$taskTokens=$null;$taskErrors=$null;$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskFile,[ref]$taskTokens,[ref]$taskErrors);if($taskErrors.Count){throw 'C35_launcher_parser_error'}
 $taskAssignment=$taskAst.Find({param($taskNode) $taskNode -is [Management.Automation.Language.AssignmentStatementAst] -and $taskNode.Left.Extent.Text -eq '$taskArguments'},$true)
 $taskMonitor=Join-Path $PSScriptRoot 'C03-C05-root-owned-monitor-20261006.ps1';$taskDescriptor=Join-Path $PSScriptRoot ($taskChain+'-root-descriptor-actual02-20261006.json');$DescriptorSHA256=(Get-W06SHA $taskDescriptor);$taskPrefix=Join-Path $PSScriptRoot ($taskChain+'-root-actual01')
 Invoke-Expression $taskAssignment.Extent.Text
 $taskExpected=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$taskMonitor+'"'),'-Freeze',('"'+$taskDescriptor+'"'),'-FreezeSHA256',$DescriptorSHA256,'-Prefix',('"'+$taskPrefix+'"'),'-Mode','business')
 if($taskArguments.Count -ne 14){throw 'C35_Windows_argv_not14'};for($taskIndex=0;$taskIndex -lt 14;$taskIndex++){if($taskArguments[$taskIndex] -cne $taskExpected[$taskIndex]){throw ('C35_Windows_argv_mismatch:'+ $taskIndex)}}
 $taskLease=Get-Content -LiteralPath $taskDescriptor -Raw | ConvertFrom-Json;if($taskLease.chain -cne $taskChain -or [IO.Path]::GetFullPath($taskLease.runtimeDescriptor.prefix) -cne [IO.Path]::GetFullPath($taskPrefix)){throw 'C35_exact_chain_prefix_required'}
 $taskMonitorText=Get-Content -LiteralPath $taskMonitor -Raw;foreach($taskNeedle in @('$taskRootInfo.CommandLine.Contains($taskWrapper)','$taskRootInfo.CommandLine.Contains($Prefix)','$taskRootInfo.CommandLine.Contains($FreezeSHA256)','.AddSeconds(180)','($taskAggregate+448) -gt 1536','$taskHost -lt 1800','$taskVM -lt 1536')){if(!$taskMonitorText.Contains($taskNeedle)){throw ('C35_monitor_contract_missing:'+ $taskNeedle)}}
 $taskProof+=@{chain=$taskChain;descriptorSHA=$DescriptorSHA256;arguments=14;nativeWindowsPaths=$taskMonitor.Contains('\') -and $taskPrefix.Contains('\');prefixExact=$true;parserErrors=0;runtimeLaunches=0;startup180=$true;strict1800=$true;postpinAdmit2248=$true;aggregate1536IncludesContainers448=$true}
}
$taskProof | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'C03-C05-Windows-check2-20261006.json') -Encoding UTF8
$taskProof | ConvertTo-Json -Depth 4 -Compress
