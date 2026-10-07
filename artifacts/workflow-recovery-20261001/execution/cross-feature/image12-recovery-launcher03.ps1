param([string]$DescriptorSHA256,[switch]$PreparationCheck,[string]$DescriptorPath)
$ErrorActionPreference='Stop'
function Resolve-W06PinPath([string]$Name,$Descriptor){if([IO.Path]::IsPathRooted($Name)){$taskAllowed=$Descriptor.approvedAbsoluteSourcePins.PSObject.Properties[$Name];if(!$taskAllowed -or $taskAllowed.Value -cne $Descriptor.sourcePins.PSObject.Properties[$Name].Value){throw 'absolute_source_pin_not_exactly_approved'};return $Name};return (Join-Path 'E:/vw/veyviz-mobile-app-v2' $Name)}
function Get-W06SHA([string]$Path){$taskStream=[IO.File]::OpenRead($Path);$taskSHA=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($taskSHA.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}finally{$taskStream.Dispose();$taskSHA.Dispose()}}
$taskRoot='E:\vw\veyviz-mobile-app-v2'
$taskDescriptor=Join-Path $PSScriptRoot 'image12-recovery-descriptor-DRAFT03.json'
if($DescriptorPath){$taskDescriptor=[IO.Path]::GetFullPath($DescriptorPath);if([IO.Path]::GetDirectoryName($taskDescriptor) -cne $PSScriptRoot){throw 'C_descriptor_must_remain_in_cross_feature_workspace'}}
$taskMonitor=Join-Path $PSScriptRoot 'image12-recovery-monitor03.ps1'
$taskWrapper=Join-Path $PSScriptRoot 'image12-recovery-wrapper03.cjs'
if($PreparationCheck){$taskErrors=$null;$taskTokens=$null;[void][Management.Automation.Language.Parser]::ParseFile($PSCommandPath,[ref]$taskTokens,[ref]$taskErrors);if($taskErrors.Count){throw 'C_launcher_parser_error'};@{preparationOnly=$true;parserErrors=0;runtimeLaunches=0} | ConvertTo-Json -Compress;exit 0}
if($DescriptorSHA256 -cnotmatch '^[a-f0-9]{64}$' -or (Get-W06SHA $taskDescriptor) -cne $DescriptorSHA256){throw 'C_explicit_root_descriptor_SHA_required'}
$taskLease=Get-Content -LiteralPath $taskDescriptor -Raw | ConvertFrom-Json
$taskMode=$taskLease.runtimeMode;if($taskMode -cnotin @('business','rehearsal')){throw 'C_explicit_native_wrapper_mode_required'}
if($taskLease.attempt -cne '12' -or $taskLease.chain -cne 'C05' -or $taskLease.image10Admission.sha256 -cne $env:C06_C07_C05_C08_IMAGE10_PACKET_SHA){throw 'exact_image04_packet_environment_required'}
if(!$taskLease.runtimeLaunchReady -or !$taskLease.rootReviewed){throw 'C_image09_actual_root_review_and_launch_admission_required'}
$taskPrefix=[IO.Path]::GetFullPath($taskLease.runtimeDescriptor.prefix)
if([IO.Path]::GetDirectoryName($taskPrefix) -cne $PSScriptRoot -or $taskLease.kind -cne 'C03-C05-root-owned-runtime-descriptor' -or $env:C01_C02_RUNTIME_LEASE -cne 'exclusive'){throw 'C_root_serialized_lease_required'}
foreach($taskSuffix in @('.request.json','.ack.json','.state.json','.runner.stdout.log','.runner.stderr.log','.monitor.json','.monitor.stdout.log','.monitor.stderr.log')){if(Test-Path -LiteralPath ($taskPrefix+$taskSuffix)){throw ('C_unused_singleton_prefix_required:'+ $taskSuffix)}}
$taskFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024);if($taskFree -lt 1800){throw ('C_fresh_host_before_pin_refusal actualMiB='+$taskFree+' requiredMiB=1800 owners=0')}
foreach($taskPin in $taskLease.sourcePins.PSObject.Properties){if((Get-W06SHA (Resolve-W06PinPath $taskPin.Name $taskLease)) -cne $taskPin.Value){throw ('C_pin_mismatch_before_launch:'+ $taskPin.Name)}}
# Preserve strict1800; additionally admit448MiB startup headroom for monitor/bootstrap race.
$taskPostPinFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
if($taskPostPinFree -lt 2248){throw ('C_postpin_startup_headroom_refusal actualMiB='+$taskPostPinFree+' strictMiB=1800 reserveMiB=448 admitMiB=2248 owners=0')}
Start-Sleep -Milliseconds 500
$taskBeforeMonitorFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
if($taskBeforeMonitorFree -lt 2248){throw ('C_before_monitor_startup_headroom_refusal actualMiB='+$taskBeforeMonitorFree+' strictMiB=1800 reserveMiB=448 admitMiB=2248 owners=0')}
Push-Location -LiteralPath $taskRoot
try{
 $taskArguments=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$taskMonitor+'"'),'-Freeze',('"'+$taskDescriptor+'"'),'-FreezeSHA256',$DescriptorSHA256,'-Prefix',('"'+$taskPrefix+'"'),'-Mode',$taskMode)
 $taskSupervisor=Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList $taskArguments -PassThru
 $taskNodeMode=if($taskMode -ceq 'rehearsal'){'--supervision-rehearsal'}else{'--execute'}
 & node --max-old-space-size=512 $taskWrapper $taskNodeMode --freeze $taskDescriptor --freeze-sha $DescriptorSHA256 --prefix $taskPrefix
 $taskNativeExit=$LASTEXITCODE
 if(!$taskSupervisor.WaitForExit(15000)){throw 'C_monitor_not_closed_after_native'}
 if($taskNativeExit -ne 0 -or $taskSupervisor.ExitCode -ne 0){throw ('C_native_or_monitor_failure:'+ $taskNativeExit+':'+$taskSupervisor.ExitCode)}
}finally{Pop-Location}
