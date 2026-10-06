$ErrorActionPreference='Stop'
$taskProcess=Get-Process -Id 35924 -ErrorAction Stop
$taskNative=Get-CimInstance Win32_Process -Filter 'ProcessId=35924'
if($taskProcess.ProcessName -cne 'ChatGPT' -or $taskProcess.Path -notlike 'C:\Program Files\WindowsApps\OpenAI.Codex_*' -or $taskNative.CommandLine -notmatch '--type=renderer'){throw 'exact_Codex_UI_renderer_required'}
$before=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class TaskUiMemory { [DllImport("psapi.dll", SetLastError=true)] public static extern bool EmptyWorkingSet(IntPtr process); }'
if(-not [TaskUiMemory]::EmptyWorkingSet($taskProcess.Handle)){throw 'native_working_set_reclaim_failed'}
$after=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
[pscustomobject]@{kind='reclaim-pageable-UI-working-set';pid=35924;closedProcesses=0;processDataChanged=$false;databaseChanges=0;beforeHostMiB=$before;afterHostMiB=$after}|ConvertTo-Json -Compress
