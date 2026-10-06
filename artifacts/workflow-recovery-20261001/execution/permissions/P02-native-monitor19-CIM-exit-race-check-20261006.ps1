$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$taskDir=$PSScriptRoot
$originalPath=Join-Path $taskDir 'P02-native-owned-monitor04-20261006.ps1'
$fixedPath=Join-Path $taskDir 'P02-native-owned-monitor19-20261006.ps1'
$original=[IO.File]::ReadAllText($originalPath)
$fixed=[IO.File]::ReadAllText($fixedPath)
function Check($Condition,[string]$Message){if(!$Condition){throw $Message}}
. ([ScriptBlock]::Create([regex]::Match($original,'(?m)^function Get-W06SHA.*$').Value))
function Pin([string]$Path){@{path=$Path;sha256=(Get-W06SHA $Path)}}
$preservedPaths=@('P02-native-launch-ready11-20261006.json','P02-native-11-main.monitor.json','P02-native-11-main.monitor.stdout.log','P02-native-11-main.monitor.stderr.log','P02-native-11-main.state.json') | ForEach-Object{Join-Path $taskDir $_}
$before=@($preservedPaths | ForEach-Object{Pin $_})
$failed=Get-Content -LiteralPath (Join-Path $taskDir 'P02-native-11-main.monitor.json') -Raw | ConvertFrom-Json
Check ($failed.abortReason -ceq 'monitor_error') 'actual failure reason changed'
Check ($failed.error.Contains('.ps1:38 char:121') -and $failed.error.Contains('InvokeMethodOnNull')) 'actual native error line/category missing'
Check (@($failed.owned | Where-Object{!$_.creationDate}).Count -eq 0) 'actual owned CIM timestamp missing'
$tokens=$null;$parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($fixedPath,[ref]$tokens,[ref]$parseErrors)
Check ($parseErrors.Count -eq 0) 'successor monitor parse error'
foreach($name in @('Test-W06Identity','Get-W06Metric','Get-W06Pressure')){
 $function=@($ast.FindAll({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true))
 Check ($function.Count -eq 1) ('exact production function missing: '+$name)
 . ([ScriptBlock]::Create($function[0].Extent.Text))
}
# Real read-only CIM/Get-Process metrics, with the exact monitor timestamp comparison.
$self=Get-CimInstance Win32_Process -Filter ('ProcessId='+$PID)
$selfMetric=Get-W06Metric $self (Get-Process -Id $PID)
Check ($selfMetric.pid -eq $PID -and $selfMetric.workingSetMiB -gt 0) 'native self metric not measured'
$nativeNode=$null;$nodeMetric=$null
foreach($candidate in @(Get-CimInstance Win32_Process -Filter "Name='node.exe'")){
 $metric=Get-W06Metric $candidate (Get-Process -Id $candidate.ProcessId -ErrorAction SilentlyContinue)
 if($metric){$nativeNode=$candidate;$nodeMetric=$metric;break}
}
Check ($null -ne $nativeNode -and $nodeMetric.workingSetMiB -gt 0) 'no measurable existing native Node for readonly control'
# A captured process object can survive after its StartTime becomes null. Reproduce the
# original exact pipeline on that deterministic snapshot; this is a control, not a new owner.
$raceStats=[pscustomobject]@{StartTime=$null;WorkingSet64=1MB}
$legacyMatch=[regex]::Match($original,'\$taskMetrics=@\((.*?)\);\$taskNodes', [Text.RegularExpressions.RegexOptions]::Singleline)
Check $legacyMatch.Success 'actual original metric pipeline unavailable'
$legacyBody=$legacyMatch.Groups[1].Value.Replace('Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue','$raceStats')
$taskLive=@($nativeNode);$legacyError=$null
try{$null=& ([ScriptBlock]::Create($legacyBody))}catch{$legacyError=$_}
Check ($null -ne $legacyError -and $legacyError.FullyQualifiedErrorId.Contains('InvokeMethodOnNull')) 'original null-StartTime failure not reproduced'
Check ($null -eq (Get-W06Metric $nativeNode $raceStats)) 'successor accepted null StartTime'
Check ($null -eq (Get-W06Metric $nativeNode $null)) 'successor accepted missing process object'
$wrongStart=[pscustomobject]@{StartTime=$nativeNode.CreationDate.AddSeconds(1);WorkingSet64=1MB}
Check ($null -eq (Get-W06Metric $nativeNode $wrongStart)) 'successor accepted reused/mismatched start time'
# Execute the original unmeasured-node guard against an actual still-live native CIM ID.
$guardMatch=[regex]::Match($original,'(?m)^  foreach\(\$taskUnmeasured.*$')
Check $guardMatch.Success 'unchanged unmeasured-node guard unavailable'
Check ($fixed.Contains($guardMatch.Value)) 'unmeasured live Node refusal was changed'
$taskNodes=@();$taskAbort=$null
. ([ScriptBlock]::Create('Set-StrictMode -Off'+[Environment]::NewLine+$guardMatch.Value))
Set-StrictMode -Version Latest
Check ($taskAbort -ceq 'owned_node_metric_unavailable') 'unmeasured actual live Node did not refuse'
$taskNodes=@($nodeMetric);$taskAbort=$null
. ([ScriptBlock]::Create('Set-StrictMode -Off'+[Environment]::NewLine+$guardMatch.Value))
Set-StrictMode -Version Latest
Check ($null -eq $taskAbort) 'actual measured live Node incorrectly refused'
foreach($pin in $before){Check ((Pin $pin.path).sha256 -ceq $pin.sha256) ('failed artifact changed: '+$pin.path)}
$result=[ordered]@{kind='P02-native-monitor19-readonly-CIM-exit-race-control';passed=$true;actualFailureLine=38;actualFailureCategory='InvokeMethodOnNull';actualNullOperand='taskStats.StartTime';originalMonitor=(Pin $originalPath);successorMonitor=(Pin $fixedPath);control=(Pin $PSCommandPath);failedArtifactsPreserved=$before;nativeSelfMetricObserved=$true;existingNativeNodeMetricObserved=$true;legacyNullStartTimeReproduced=$true;successorNullStartTimeReturnsNoMetric=$true;mismatchedStartTimeRefused=$true;unchangedUnmeasuredLiveNodeRefusalObserved=$true;nativePowerShellParserErrors=0;processesStarted=0;processesStopped=0;authFlows=0;databaseWrites=0;runtimeLaunched=$false;familyAccepted=$false}
$out=Join-Path $taskDir 'P02-native-monitor19-CIM-exit-race-check-actual-20261006.json'
Check (!(Test-Path -LiteralPath $out)) 'immutable control receipt already exists'
[IO.File]::WriteAllText($out,($result|ConvertTo-Json -Depth 6)+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))
@{passed=$true;receipt=(Pin $out);successorMonitor=(Pin $fixedPath);actualFailureLine=38;nativeReadonlyCIM=$true;liveNodeUnmeasuredRefusalPreserved=$true;runtimeLaunched=$false}|ConvertTo-Json -Depth 4 -Compress
