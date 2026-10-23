$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$oldPath=Join-Path $PSScriptRoot 'C01-C02-root-owned-monitor5-20261006.ps1'
$newPath=Join-Path $PSScriptRoot 'C01-C02-root-owned-monitor6-20261006.ps1'
$p02Path=Join-Path (Split-Path $PSScriptRoot) 'permissions/P02-native-owned-monitor19-20261006.ps1'
$old=[IO.File]::ReadAllText($oldPath);$new=[IO.File]::ReadAllText($newPath)
function Check($Condition,[string]$Message){if(!$Condition){throw $Message}}
function Definition([string]$File,[string]$Name){$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($File,[ref]$tokens,[ref]$errors);Check ($errors.Count -eq 0) 'source parser';$nodes=@($ast.FindAll({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $Name},$true));Check ($nodes.Count -eq 1) 'one exact source function';return $nodes[0].Extent.Text.Replace([string][char]13,'')}
$metric=Definition $newPath 'Get-W06Metric'
Check ($metric -ceq (Definition $p02Path 'Get-W06Metric')) 'metric differs from checked P02 monitor19'
Check ((Definition $newPath 'Get-W06Pressure') -ceq (Definition $oldPath 'Get-W06Pressure')) 'C bounds function changed'
. ([ScriptBlock]::Create($metric))
. ([ScriptBlock]::Create((Definition $newPath 'Get-W06Pressure')))
. ([ScriptBlock]::Create((Definition $newPath 'Get-W06SHA')))
$known=[pscustomobject]@{ProcessId=7;Name='node.exe';CreationDate=[DateTime]::UtcNow}
$race=[pscustomobject]@{StartTime=$null;WorkingSet64=1MB}
$legacy=[regex]::Match($old,'\$taskMetrics=@\((.*?)\);\$taskNodes',[Text.RegularExpressions.RegexOptions]::Singleline)
Check $legacy.Success 'exact old metrics pipeline'
$body=$legacy.Groups[1].Value.Replace('Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue','$race')
$taskLive=@($known);$legacyError=$null;try{$null=& ([ScriptBlock]::Create($body))}catch{$legacyError=$_}
Check ($null -ne $legacyError -and $legacyError.FullyQualifiedErrorId.Contains('InvokeMethodOnNull')) 'old null StartTime failure not reproduced'
Check ($null -eq (Get-W06Metric $known $race)) 'null start accepted'
Check ($null -eq (Get-W06Metric $known $null)) 'missing stats accepted'
Check ($null -eq (Get-W06Metric $known ([pscustomobject]@{StartTime=$known.CreationDate.AddSeconds(1);WorkingSet64=1MB}))) 'reused PID start accepted'
$throwing=[pscustomobject]@{WorkingSet64=1MB};$throwing|Add-Member -MemberType ScriptProperty -Name StartTime -Value {throw 'exit race'}
Check ($null -eq (Get-W06Metric $known $throwing)) 'throwing exit getter accepted'
$valid=Get-W06Metric $known ([pscustomobject]@{StartTime=$known.CreationDate;WorkingSet64=1MB})
Check ($valid.pid -eq 7 -and $valid.workingSetMiB -eq 1) 'valid exact metric lost'
$guard=[regex]::Match($old,'(?m)^  foreach\(\$taskUnmeasured.*$').Value
Check ($guard -and $new.Contains($guard)) 'live-unmeasured-node guard changed'
$oldBounds=[regex]::Match($old,'(?m)^\$taskBounds=.*$').Value
Check ($new.Contains($oldBounds)) 'C configured bounds changed'
Check ((Get-W06Pressure 511 @() 1 0).reason -ceq 'host_below512_twice') 'host bound changed'
Check ((Get-W06Pressure 2000 @(@{workingSetMiB=851}) 0 0).reason -ceq 'each_node_rss_above850') 'per node bound changed'
Check ((Get-W06Pressure 2000 @(@{workingSetMiB=1089}) 0 0).reason -ceq 'aggregate_node_rss_above1536') '448 reserve or aggregate bound changed'
Check ((Get-W06Pressure 2000 @() 0 600).reason -ceq 'elapsed600_seconds') 'time bound changed'
$result=@{kind='C01-C02-monitor6-pure-exit-race-control';passed=$true;oldMonitorSHA256=(Get-W06SHA $oldPath);successorMonitorSHA256=(Get-W06SHA $newPath);checkedP02MonitorSHA256=(Get-W06SHA $p02Path);legacyNullStartTimeReproduced=$true;nullMissingMismatchAndThrowingStatsRejected=$true;validExactStatsAccepted=$true;checkedMetricFunctionByteExact=$true;CPressureAndConfiguredBoundsByteExact=$true;liveUnmeasuredNodeRefusalByteExact=$true;nativeParserErrors=0;processesStarted=0;processesStopped=0;owners=0;auth=0;databaseWrites=0;runtime=$false;familyAccepted=$false}
$out=Join-Path $PSScriptRoot 'C01-C02-monitor6-pure-exit-race-control-actual-20261006.json'
Check (!(Test-Path -LiteralPath $out)) 'new control receipt required'
[IO.File]::WriteAllText($out,($result|ConvertTo-Json -Depth 4)+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))
@{passed=$true;path=$out;sha256=(Get-W06SHA $out);owners=0;auth=0;runtime=$false}|ConvertTo-Json -Compress
