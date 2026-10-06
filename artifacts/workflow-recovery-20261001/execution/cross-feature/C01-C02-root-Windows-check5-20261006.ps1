$ErrorActionPreference='Stop'
$taskFile=Join-Path $PSScriptRoot 'C01-C02-root-launch5-20261006.ps1'
$taskTokens=$null;$taskErrors=$null;$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskFile,[ref]$taskTokens,[ref]$taskErrors);if($taskErrors.Count){throw 'C_launcher5_parser_error'}
$taskAssignment=$taskAst.Find({param($taskNode) $taskNode -is [Management.Automation.Language.AssignmentStatementAst] -and $taskNode.Left.Extent.Text -eq '$taskArguments'},$true)
$taskMonitor=Join-Path $PSScriptRoot 'C01-C02-root-owned-monitor5-20261006.ps1';$taskDescriptor=Join-Path $PSScriptRoot 'C01-C02-root-descriptor-actual05-20261006.json';$DescriptorSHA256='0000000000000000000000000000000000000000000000000000000000000000';$taskPrefix=Join-Path $PSScriptRoot 'C01-C02-root-actual05'
# Trusted assignment only. The descriptor is bound after LP cleanup; no process is launched here.
Invoke-Expression $taskAssignment.Extent.Text
$taskExpected=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$taskMonitor+'"'),'-Freeze',('"'+$taskDescriptor+'"'),'-FreezeSHA256',$DescriptorSHA256,'-Prefix',('"'+$taskPrefix+'"'),'-Mode','business')
if($taskArguments.Count -ne 14){throw 'C_Windows_argv_not14'};for($taskIndex=0;$taskIndex -lt 14;$taskIndex++){if($taskArguments[$taskIndex] -cne $taskExpected[$taskIndex]){throw ('C_Windows_argv_mismatch:'+ $taskIndex)}}
$taskLease=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'C01-C02-root-descriptor5-prepared-20261006.json') -Raw | ConvertFrom-Json;if([IO.Path]::GetFullPath($taskLease.runtimeDescriptor.prefix) -cne [IO.Path]::GetFullPath($taskPrefix)){throw 'C_prefix_mismatch'}
$taskProof=@{kind='C01-C02-constructor5-Windows-static';arguments=14;nativeWindowsPaths=$taskMonitor.Contains('\') -and $taskPrefix.Contains('\');prefixExact=$true;parserErrors=0;runtimeLaunches=0;checkpointBindingPending=$true}
$taskProof | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'C01-C02-root-Windows-check5-20261006.json') -Encoding UTF8
$taskProof | ConvertTo-Json -Compress
