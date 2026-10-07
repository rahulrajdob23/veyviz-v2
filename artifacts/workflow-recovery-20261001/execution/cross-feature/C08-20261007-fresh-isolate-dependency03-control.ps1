$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-dependency03.ps1')
$taskRows=@(
 @{host=4169;exit=1;vm=$null;text='open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified';expected='docker_engine_unavailable'},
 @{host=4169;exit=0;vm=$null;text='';expected='docker_native_meminfo_unreadable'},
 @{host=1799;exit=0;vm=4096;text='';expected='host_memory_below_required'},
 @{host=4169;exit=0;vm=1535;text='';expected='actual_vm_memory_below1536'},
 @{host=4169;exit=0;vm=1536;text='';expected=$null}
)
foreach($taskRow in $taskRows){$taskObserved=Test-C08FreshDependency $taskRow.host $taskRow.exit $taskRow.vm $taskRow.text 1800;if($taskObserved.reason -cne $taskRow.expected){throw 'dependency_reason_control_mismatch'}}
if((Test-C08FreshDependency 2247 0 4096 '' 2248).reason -cne 'host_memory_below_required'){throw 'prelaunch2248_gate_lowered'}
@{kind='native-PS5-dependency-reason-controls';passed=$true;checks=6;owners=0;authFlows=0;network=0;vmGate=1536;preLaunchHostGate=2248;innerHostGate=1800}|ConvertTo-Json -Compress
