function Test-C08FreshDependency([int]$HostMiB,[int]$DockerExit,$VmMiB,[string]$NativeText,[int]$HostFloor=2248){
 $taskReason=$null
 if($DockerExit -ne 0){$taskReason=if($NativeText -match 'dockerDesktopLinuxEngine|pipe.*not.*find|cannot find.*pipe'){'docker_engine_unavailable'}elseif($NativeText -match 'not running|No such container'){'retained_pg_container_unavailable'}else{'docker_native_meminfo_failed'}}
 elseif($null -eq $VmMiB){$taskReason='docker_native_meminfo_unreadable'}
 elseif($HostMiB -lt $HostFloor){$taskReason='host_memory_below_required'}
 elseif($VmMiB -lt 1536){$taskReason='actual_vm_memory_below1536'}
 return @{passed=($null -eq $taskReason);reason=$taskReason;hostFreeMiB=$HostMiB;hostRequiredMiB=$HostFloor;actualVmFreeMiB=$VmMiB;actualVmRequiredMiB=1536;dockerNativeExit=$DockerExit;owners=0;effects=0}
}
function Read-C08FreshDependency([int]$HostFloor=2248){
 $taskHostMiB=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
 $taskOldPreference=$ErrorActionPreference
 try{$ErrorActionPreference='Continue';$taskNative=@(& docker --context desktop-linux exec workflow-forensics-pg-20261002 cat /proc/meminfo 2>&1);$taskExit=$LASTEXITCODE}finally{$ErrorActionPreference=$taskOldPreference}
 $taskText=($taskNative|ForEach-Object{[string]$_})-join "`n"
 $taskMatch=[regex]::Match($taskText,'(?m)^MemAvailable:\s+(\d+)\s+kB')
 $taskVm=if($taskExit -eq 0 -and $taskMatch.Success){[math]::Floor([double]$taskMatch.Groups[1].Value/1024)}else{$null}
 return Test-C08FreshDependency $taskHostMiB $taskExit $taskVm $taskText $HostFloor
}
