param([Parameter(Mandatory=$true)][string]$ReadySHA256,[switch]$Adopt,[switch]$Execute,[switch]$PreparationCheck)
$ErrorActionPreference='Stop'
function TaskHash([string]$Path){$stream=[IO.File]::OpenRead($Path);$hasher=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($hasher.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$hasher.Dispose()}}
$taskReadyPath=Join-Path $PSScriptRoot 'C08-20261008-parent07-READY.json'
if((TaskHash $taskReadyPath) -cne $ReadySHA256){throw 'fresh_ready_pin_mismatch'}
$taskReady=Get-Content -LiteralPath $taskReadyPath -Raw | ConvertFrom-Json
$taskRepo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
foreach($taskRef in @($taskReady.command,$taskReady.draft,$taskReady.scope,$taskReady.plan,$taskReady.preparation,$taskReady.sourceControl,$taskReady.sourceControlScript,$taskReady.preloadControl,$taskReady.preloadControlScript,$taskReady.dependencyHelper,$taskReady.latestNoEffectClosure,$taskReady.prefixSourceControl,$taskReady.dependencyControl,$taskReady.rootRedisRemoval,$taskReady.latestDiagnosticProbeCleanup,$taskReady.realProducerConsumerPreflight,$taskReady.inheritedExecutorParser,$taskReady.leasePreimageHelper)){$taskPath=Join-Path $taskRepo $taskRef.path;if((TaskHash $taskPath) -cne $taskRef.sha256){throw 'fresh_packet_reference_mismatch'}}
$env:C08_FRESH_SCOPE_SHA=$taskReady.scope.sha256
$env:C08_FRESH_SCOPE_PATH=Join-Path $taskRepo $taskReady.scope.path
$taskDraftPath=Join-Path $taskRepo $taskReady.draft.path
$taskInvoker=Join-Path $PSScriptRoot 'C08-20261008-parent07-invoke.ps1'
. (Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-dependency03.ps1')
if($PreparationCheck){$taskDependency=Read-C08FreshDependency 3072;$taskDependency|ConvertTo-Json -Compress;if(!$taskDependency.passed){throw $taskDependency.reason};& $taskInvoker -DescriptorPath $taskDraftPath -DescriptorSHA256 $taskReady.draft.sha256 -PreparationCheck;return}
$taskAdmittedPath=Join-Path $PSScriptRoot 'C08-20261008-parent07-descriptor-ROOT-ADMITTED.json'
if($Adopt){
 if($env:ROOT_C08_FRESH_ADOPT -cne 'approved'){throw 'root_explicit_fresh_adoption_required'}
 if(Test-Path -LiteralPath $taskAdmittedPath){throw 'fresh_admission_already_exists_no_duplicate'}
 if($env:C01_C02_RUNTIME_LEASE -cne 'exclusive'){throw 'exclusive_root_runtime_lease_required'}
 $taskFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024);if($taskFree -lt 3072){throw ('fresh_host_floor_failed_'+$taskFree)}
 $taskDependency=Read-C08FreshDependency 3072;if(!$taskDependency.passed){throw $taskDependency.reason}
 $taskCaptureText=(& node --max-old-space-size=128 (Join-Path $taskRepo $taskReady.leasePreimageHelper.path) --capture (Join-Path $taskRepo $taskReady.scope.path) $taskReady.scope.sha256 | Out-String);if($LASTEXITCODE -ne 0){throw 'lease_preimage_capture_failed'}
 $taskCapture=$taskCaptureText|ConvertFrom-Json;$taskScopeRef=$taskCapture.scope;$env:C08_FRESH_SCOPE_SHA=$taskScopeRef.sha256;$env:C08_FRESH_SCOPE_PATH=Join-Path $taskRepo $taskScopeRef.path
 $taskPlan=Get-Content -LiteralPath (Join-Path $taskRepo $taskReady.plan.path) -Raw | ConvertFrom-Json
 $taskPlan.rootReviewed=$true
 $taskPlanPath=Join-Path $PSScriptRoot 'C08-20261008-parent07-SLO-ROOT-ADMITTED.json'
 if(Test-Path -LiteralPath $taskPlanPath){throw 'fresh_plan_admission_already_exists'}
 [IO.File]::WriteAllText($taskPlanPath,($taskPlan|ConvertTo-Json -Depth 100)+[Environment]::NewLine,(New-Object Text.UTF8Encoding($false)))
 $taskDescriptor=Get-Content -LiteralPath $taskDraftPath -Raw | ConvertFrom-Json
 $taskDescriptor.freshIsolationScope=$taskScopeRef;$taskDescriptor.sourcePins|Add-Member -MemberType NoteProperty -Name $taskScopeRef.path -Value $taskScopeRef.sha256
 $taskDescriptor.authorizedBy='root';$taskDescriptor.rootReviewed=$true;$taskDescriptor.runtimeLaunchReady=$true
 $taskDescriptor.c08ParentInvocation.rootReviewed=$true;$taskDescriptor.c08ParentInvocation.freshIsolationRootReviewed=$true
 $taskDescriptor.c08ParentInvocation.plan.path='artifacts/workflow-recovery-20261001/execution/cross-feature/C08-20261008-parent07-SLO-ROOT-ADMITTED.json'
 $taskDescriptor.c08ParentInvocation.plan.sha256=TaskHash $taskPlanPath
 [IO.File]::WriteAllText($taskAdmittedPath,($taskDescriptor|ConvertTo-Json -Depth 100)+[Environment]::NewLine,(New-Object Text.UTF8Encoding($false)))
 Write-Output ('{"rootAdmitted":true,"descriptorSHA256":"'+(TaskHash $taskAdmittedPath)+'","owners":0}')
}
if($Execute){
 if(!(Test-Path -LiteralPath $taskAdmittedPath)){throw 'root_admitted_descriptor_required'}
 $taskDescriptor=Get-Content -LiteralPath $taskAdmittedPath -Raw | ConvertFrom-Json
 $env:C08_FRESH_SCOPE_SHA=$taskDescriptor.freshIsolationScope.sha256;$env:C08_FRESH_SCOPE_PATH=Join-Path $taskRepo $taskDescriptor.freshIsolationScope.path
 if(!$taskDescriptor.rootReviewed -or !$taskDescriptor.c08ParentInvocation.freshIsolationRootReviewed){throw 'fresh_root_review_required'}
 foreach($taskSuffix in @('.request.json','.ack.json','.state.json','.monitor.json','.runner.stdout.log','.runner.stderr.log')){if(Test-Path -LiteralPath ($taskDescriptor.runtimeDescriptor.prefix+$taskSuffix)){throw 'fresh_prefix_consumed_no_retry'}}
 $taskFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
 if($taskFree -lt 3072){throw ('fresh_host_floor_failed_'+$taskFree)}
 $taskDependency=Read-C08FreshDependency 3072;$taskDependency|ConvertTo-Json -Compress;if(!$taskDependency.passed){throw $taskDependency.reason};$env:C08_FRESH_EXECUTION_ADMISSION='approved'
 & $taskInvoker -DescriptorPath $taskAdmittedPath -DescriptorSHA256 (TaskHash $taskAdmittedPath)
 if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
}
if(!$Adopt -and !$Execute -and !$PreparationCheck){throw 'explicit_prepare_adopt_or_execute_required'}
