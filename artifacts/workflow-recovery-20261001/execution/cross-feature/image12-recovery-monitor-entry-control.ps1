$ErrorActionPreference='Stop'
function Get-W06SHA([string]$Path){$taskStream=[IO.File]::OpenRead($Path);$taskSHA=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($taskSHA.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}finally{$taskStream.Dispose();$taskSHA.Dispose()}}
$taskFreeze=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'image12-recovery-descriptor-DRAFT.json') -Raw | ConvertFrom-Json
$Prefix=[IO.Path]::GetFullPath($taskFreeze.runtimeDescriptor.prefix)
function Get-ExactEntryGuard([string]$File){$taskLines=@(Get-Content -LiteralPath $File | Where-Object{$_.TrimStart().StartsWith('if($taskFreeze.kind -cne')});if($taskLines.Count -ne 1){throw 'single_actual_monitor_guard_required'};return [ScriptBlock]::Create($taskLines[0])}
$taskOriginal=Get-ExactEntryGuard (Join-Path $PSScriptRoot 'image12-monitor.ps1')
$taskCorrected=Get-ExactEntryGuard (Join-Path $PSScriptRoot 'image12-recovery-monitor.ps1')
$taskRejected=$false;try{& $taskOriginal}catch{if($_.Exception.Message -cne 'C_exact_root_descriptor_required'){throw};$taskRejected=$true};if(!$taskRejected){throw 'original_monitor_entry_fault_not_reproduced'}
& $taskCorrected
$taskTrueMain=$taskFreeze.runtimeDescriptor.main;$taskFreeze.runtimeDescriptor.main='artifacts/workflow-recovery-20261001/execution/cross-feature/image12-main.cjs'
$taskMutationRejected=$false;try{& $taskCorrected}catch{if($_.Exception.Message -cne 'C_exact_root_descriptor_required'){throw};$taskMutationRejected=$true}finally{$taskFreeze.runtimeDescriptor.main=$taskTrueMain};if(!$taskMutationRejected){throw 'corrected_monitor_wrong_main_not_rejected'}
$taskProof=[ordered]@{kind='C05-image12-recovery-actual-PS5-monitor-entry-control';passed=$true;actualGuardLoadedFromSource=$true;originalEntryMismatchRejected=$true;correctedExactEntriesPassed=$true;wrongMainMutationRejected=$true;descriptorSHA256=(Get-W06SHA (Join-Path $PSScriptRoot 'image12-recovery-descriptor-DRAFT.json'));originalMonitorSHA256=(Get-W06SHA (Join-Path $PSScriptRoot 'image12-monitor.ps1'));correctedMonitorSHA256=(Get-W06SHA (Join-Path $PSScriptRoot 'image12-recovery-monitor.ps1'));nativeHost=$PSVersionTable.PSVersion.ToString();owners=0;authFlows=0;runtimeLaunched=$false;qualified=$false}
$taskOut=Join-Path $PSScriptRoot 'image12-recovery-monitor-entry-control.actual.json';if(Test-Path -LiteralPath $taskOut){throw 'unused_entry_control_evidence_required'};[IO.File]::WriteAllText($taskOut,($taskProof | ConvertTo-Json -Depth 5)+[Environment]::NewLine)
@{path=$taskOut;sha256=(Get-W06SHA $taskOut);passed=$true;nativeHost=$PSVersionTable.PSVersion.ToString();runtimeLaunches=0} | ConvertTo-Json -Compress
