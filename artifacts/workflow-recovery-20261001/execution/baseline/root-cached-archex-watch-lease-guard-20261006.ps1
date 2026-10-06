param([Parameter(Mandatory=$true)][string]$CompletionFile,[Parameter(Mandatory=$true)][string]$Receipt)
$ErrorActionPreference='Stop'
$taskDeadline=[DateTime]::UtcNow.AddMinutes(15)
$taskStopped=@()
while([DateTime]::UtcNow -lt $taskDeadline -and !(Test-Path -LiteralPath $CompletionFile)){
 $taskProcesses=@(Get-CimInstance Win32_Process)
 $taskRoots=@($taskProcesses|Where-Object {$_.Name -eq 'archex.exe' -and $_.ParentProcessId -eq 34444 -and $_.CommandLine -match 'archex.*mcp.*--watch'})
 foreach($taskRoot in $taskRoots){
  $taskChildren=@($taskProcesses|Where-Object {$_.Name -eq 'python.exe' -and $_.ParentProcessId -eq $taskRoot.ProcessId -and $_.CommandLine -match 'archex.*mcp.*--watch'})
  foreach($taskChild in $taskChildren){
   $taskGrandchildren=@($taskProcesses|Where-Object {$_.Name -eq 'python.exe' -and $_.ParentProcessId -eq $taskChild.ProcessId -and $_.CommandLine -match 'archex.*mcp.*--watch'})
   foreach($taskProcess in @($taskGrandchildren)+@($taskChild)+@($taskRoot)){
    $taskCurrent=Get-CimInstance Win32_Process -Filter ("ProcessId="+$taskProcess.ProcessId)
    if($taskCurrent -and $taskCurrent.CreationDate -eq $taskProcess.CreationDate -and $taskCurrent.CommandLine -match 'archex.*mcp.*--watch'){
     Stop-Process -Id $taskProcess.ProcessId -ErrorAction Stop
     $taskStopped+=@{pid=$taskProcess.ProcessId;parent=$taskProcess.ParentProcessId;creationDate=$taskProcess.CreationDate;reason='cached watcher contradicts saved no-watch config during exclusive root lease'}
    }
   }
  }
 }
 Start-Sleep -Seconds 5
}
@{kind='root-exact-cached-watch-process-lease-guard';stopped=$taskStopped;indexWrites=0;protectedRuntimeProcessesStopped=0;finiteDeadline=$taskDeadline;completionObserved=(Test-Path -LiteralPath $CompletionFile)}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $Receipt -Encoding UTF8

