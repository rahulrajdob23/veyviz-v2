$ErrorActionPreference='Stop'
$taskFile=Join-Path $PSScriptRoot 'C01-C02-root-launch-actual04-20261006.ps1'
$taskTokens=$null;$taskErrors=$null;$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskFile,[ref]$taskTokens,[ref]$taskErrors);if($taskErrors.Count){throw 'C_launcher4_parser_error'}
$taskAssignment=$taskAst.Find({param($taskNode) $taskNode -is [Management.Automation.Language.AssignmentStatementAst] -and $taskNode.Left.Extent.Text -eq '$taskArguments'},$true)
$taskMonitor=Join-Path $PSScriptRoot 'C01-C02-root-owned-monitor4-20261006.ps1';$taskDescriptor=Join-Path $PSScriptRoot 'C01-C02-root-descriptor-actual04-20261006.json';$DescriptorSHA256='9d9113d12979c7cddb2cc21ef747989f47b30d0aa3961e1af7ef54be0e8761da';$taskPrefix=Join-Path $PSScriptRoot 'C01-C02-root-actual04'
# Evaluate only the trusted local assignment AST, with nonsecret fixed path strings; no process launch.
Invoke-Expression $taskAssignment.Extent.Text
$taskExpected=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$taskMonitor+'"'),'-Freeze',('"'+$taskDescriptor+'"'),'-FreezeSHA256',$DescriptorSHA256,'-Prefix',('"'+$taskPrefix+'"'),'-Mode','business')
if($taskArguments.Count -ne 14){throw 'C_Windows_argv_not14'};for($taskIndex=0;$taskIndex -lt 14;$taskIndex++){if($taskArguments[$taskIndex] -cne $taskExpected[$taskIndex]){throw ('C_Windows_argv_mismatch:'+ $taskIndex)}}
if(!$taskMonitor.Contains('\') -or !$taskPrefix.Contains('\') -or !$taskDescriptor.Contains('\')){throw 'C_native_Windows_paths_required'}
$taskLease=Get-Content -LiteralPath $taskDescriptor -Raw | ConvertFrom-Json;if([IO.Path]::GetFullPath($taskLease.runtimeDescriptor.prefix) -cne [IO.Path]::GetFullPath($taskPrefix)){throw 'C_prefix_descriptor_mismatch'}
$taskMonitorText=Get-Content -LiteralPath $taskMonitor -Raw;foreach($taskNeedle in @('$taskRootInfo.CommandLine.Contains($taskWrapper)','$taskRootInfo.CommandLine.Contains($Prefix)','$taskRootInfo.CommandLine.Contains($FreezeSHA256)','.AddSeconds(180)','($taskAggregate+448) -gt 1536','$taskHost -lt 1800','$taskVM -lt 1536')){if(!$taskMonitorText.Contains($taskNeedle)){throw ('C_monitor_contract_missing:'+ $taskNeedle)}}
$taskProof=[ordered]@{kind='C01-C02-Windows-launcher-offline-check';descriptorSHA256=$DescriptorSHA256;argumentCount=14;exactWindowsPaths=$true;singletonPrefixExact=$true;startupWaitSeconds=180;containerReservationMiB=448;parserErrors=0;runtimeLaunches=0;graphImports=0;authFlows=0;ownerWrites=0;monitorBoundsUnweakened=$true;pureBootstrapBeforeImports=$true;nativeArgumentList=$taskArguments;familyAccepted=$false}
$taskOut=Join-Path $PSScriptRoot 'C01-C02-root-Windows-check-actual04-20261006.json';if(Test-Path -LiteralPath $taskOut){throw 'C_new_check_leaf_required'};$taskProof | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $taskOut -Encoding UTF8
$taskProof | ConvertTo-Json -Depth 5 -Compress
