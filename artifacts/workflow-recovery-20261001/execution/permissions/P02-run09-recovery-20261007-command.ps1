param([Parameter(Mandatory=$true)][string]$ReadySHA256,[switch]$EntryOnly,[switch]$CommandOnly,[switch]$RootAdmissionConfirmed)
$ErrorActionPreference='Stop'
$taskRepo='E:\vw\veyviz-mobile-app-v2'
$taskReady='artifacts/workflow-recovery-20261001/execution/permissions/P02-run09-recovery-20261007-ready.json'
$taskParent='artifacts/workflow-recovery-20261001/execution/permissions/P02-run09-recovery-20261007-parent.cjs'
$taskPrefix='E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\permissions\P02-native-audit-v2-20261007-run09-recovery-main'
Set-Location -LiteralPath $taskRepo
function Get-P02AuditSHA([string]$Path){$taskStream=[IO.File]::OpenRead($Path);$taskSHA=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($taskSHA.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}finally{$taskStream.Dispose();$taskSHA.Dispose()}}
$taskRun01Closure='artifacts/workflow-recovery-20261001/execution/permissions/P02-audit-v2-run01-root-noeffects-20261007.actual.json'
if((Get-P02AuditSHA $taskRun01Closure) -cne 'df11dfaca3a90d96a2259c152c5c1a507a9ee4f392b8f69b3390e66362cd3aa4'){throw 'P02_run01_independent_closure_exact_bytes_required'}
$taskLatestClosure='artifacts/workflow-recovery-20261001/execution/cross-feature/image09-rootclosure-20261007-independent.actual.json'
if((Get-P02AuditSHA $taskLatestClosure) -cne 'afdac92dab5dab7a6d77a022292be105b040820790d9c01969f19a2ca364170c'){throw 'P02_latest_image09_independent_closure_exact_bytes_required'}
$taskLatestProof=Get-Content -LiteralPath $taskLatestClosure -Raw | ConvertFrom-Json
if(!$taskLatestProof.physicalResourcesClosedQualified -or !$taskLatestProof.recordedFinalDataQualified -or !$taskLatestProof.ownerDataClosureQualified -or !$taskLatestProof.readbackCompleted -or !$taskLatestProof.actualFailurePreserved){throw 'P02_latest_image09_independent_closure_qualification_required'}
$taskRun02Closure='artifacts/workflow-recovery-20261001/execution/permissions/P02-audit-v2-20261007-run02-rootclosure.actual.json'
if((Get-P02AuditSHA $taskRun02Closure) -cne '4726e77617c4dd7cb41affc812d98ea141010025b38a391166a287fe54b288d7'){throw 'P02_latest_run02_closure_exact_bytes_required'}
$taskRun02Proof=Get-Content -LiteralPath $taskRun02Closure -Raw | ConvertFrom-Json
if(!$taskRun02Proof.physicalResourcesClosedQualified -or !$taskRun02Proof.ownerDataClosureQualified -or !$taskRun02Proof.readbackCompleted){throw 'P02_latest_run02_cleanup_qualification_required'}
$taskRun03Closure='artifacts/workflow-recovery-20261001/execution/permissions/P02-run03-postrepair-rootclosure-20261007.actual.json'
if((Get-P02AuditSHA $taskRun03Closure) -cne '23a2cc355ab2e04357cf18197e8ec8d7004b572a86f8cadcf1b6de1d1fc59209'){throw 'P02_run03_independent_postrepair_exact_required'}
$taskRun03Closed=Get-Content -LiteralPath $taskRun03Closure -Raw | ConvertFrom-Json
if(!$taskRun03Closed.physicalResourcesClosedQualified -or !$taskRun03Closed.ownerDataClosureQualified -or !$taskRun03Closed.readbackCompleted){throw 'P02_run03_independent_cleanup_required'}
$taskRun04Closure='artifacts/workflow-recovery-20261001/execution/permissions/P02-run04-independent-rootclosure-20261007.actual.json'
if((Get-P02AuditSHA $taskRun04Closure) -cne '011f654ed4f0c150ea598b8139284a6ebf492adcc0d017ba12efbbe719e6c150'){throw 'P02_run04_independent_cleanup_exact_required'}
$taskRun04Closed=Get-Content -LiteralPath $taskRun04Closure -Raw | ConvertFrom-Json
if(!$taskRun04Closed.physicalResourcesClosedQualified -or !$taskRun04Closed.ownerDataClosureQualified -or !$taskRun04Closed.readbackCompleted){throw 'P02_run04_independent_cleanup_required'}
$taskRun05Closure='artifacts/workflow-recovery-20261001/execution/permissions/P02-run05-independent-rootclosure-20261007.actual.json'
if((Get-P02AuditSHA $taskRun05Closure) -cne 'f85a34983723d3c5b156db251328e5f8b3461063c252cdf3ddbe0a3e9297b74b'){throw 'P02_run05_independent_cleanup_exact_required'}
$taskRun05Closed=Get-Content -LiteralPath $taskRun05Closure -Raw | ConvertFrom-Json
if(!$taskRun05Closed.physicalResourcesClosedQualified -or !$taskRun05Closed.ownerDataClosureQualified -or !$taskRun05Closed.readbackCompleted){throw 'P02_run05_independent_cleanup_required'}
$taskRun06Closure='artifacts/workflow-recovery-20261001/execution/permissions/P02-run06-independent-rootclosure-20261007.actual.json'
if((Get-P02AuditSHA $taskRun06Closure) -cne '06070ee4bb0d072cee5aea6d3b0a523e160d35ac996b3966d857c42440687c90'){throw 'P02_run06_independent_cleanup_exact_required'}
$taskRun06Closed=Get-Content -LiteralPath $taskRun06Closure -Raw | ConvertFrom-Json
if(!$taskRun06Closed.physicalResourcesClosedQualified -or !$taskRun06Closed.ownerDataClosureQualified -or !$taskRun06Closed.readbackCompleted){throw 'P02_run06_independent_cleanup_required'}
$taskRun07Closure='artifacts/workflow-recovery-20261001/execution/permissions/P02-run07-independent-rootclosure-20261007.actual.json'
if((Get-P02AuditSHA $taskRun07Closure) -cne '0b429e616b3e89468402596ee31134345bd020cd76504a6902f30564dfd0d56a'){throw 'P02_run07_independent_cleanup_exact_required'}
$taskRun07Closed=Get-Content -LiteralPath $taskRun07Closure -Raw | ConvertFrom-Json
if(!$taskRun07Closed.physicalResourcesClosedQualified -or !$taskRun07Closed.ownerDataClosureQualified -or !$taskRun07Closed.readbackCompleted){throw 'P02_run07_independent_cleanup_required'}
$taskImage11Closure='artifacts/workflow-recovery-20261001/execution/cross-feature/image11-rootclosure-independent.actual.json'
if((Get-P02AuditSHA $taskImage11Closure) -cne 'cb250578d33e274e73b6789b3059b07bcfb94c31c3e2dca0b951bdc83b4fe6cf'){throw 'P02_latest_image11_independent_cleanup_exact_required'}
$taskImage11Closed=Get-Content -LiteralPath $taskImage11Closure -Raw | ConvertFrom-Json
if(!$taskImage11Closed.physicalResourcesClosedQualified -or !$taskImage11Closed.ownerDataClosureQualified -or !$taskImage11Closed.recordedFinalDataQualified -or !$taskImage11Closed.readbackCompleted -or !$taskImage11Closed.independentReadClientsClosed -or !$taskImage11Closed.actualFailurePreserved -or @($taskImage11Closed.processes.remainingOwnedPids).Count -ne 0){throw 'P02_latest_image11_independent_cleanup_required'}
$taskRun08Closure='artifacts/workflow-recovery-20261001/execution/permissions/P02-run08-independent-rootclosure-20261007.actual.json'
if((Get-P02AuditSHA $taskRun08Closure) -cne '1ea6b36ef2796639372f14a7cab3f317c76911a27028cef21f09db8989404102'){throw 'P02_run08_independent_cleanup_exact_required'}
$taskRun08Closed=Get-Content -LiteralPath $taskRun08Closure -Raw | ConvertFrom-Json
if(!$taskRun08Closed.physicalResourcesClosedQualified -or !$taskRun08Closed.ownerDataClosureQualified -or !$taskRun08Closed.readbackCompleted -or !$taskRun08Closed.independentReadClientsClosed){throw 'P02_run08_independent_cleanup_required'}
if($EntryOnly){throw 'P02_Audit_v2_full_main_cold_only_no_prefix_consuming_warmup'}
if(!$EntryOnly -and !$CommandOnly -and !$RootAdmissionConfirmed){throw 'P02_ROOT_admission_after_current_exclusive_lease_cleanup_required'}
$taskCleanup='artifacts/workflow-recovery-20261001/execution/cross-feature/image08-rootclosed-20261007-postrepair.actual.json'
if((Get-P02AuditSHA $taskCleanup) -cne 'db9dfa4142cf24b8c93407fb9badd580b46e83725f498fd8dd70b60ba87d0ecc'){throw 'P02_ROOT_independent_cleanup_exact_bytes_required'}
$taskCleanupProof=Get-Content -LiteralPath $taskCleanup -Raw | ConvertFrom-Json
if(!$taskCleanupProof.physicalResourcesClosedQualified -or !$taskCleanupProof.recordedFinalDataQualified -or !$taskCleanupProof.ownerDataClosureQualified -or !$taskCleanupProof.readbackCompleted){throw 'P02_ROOT_independent_cleanup_qualification_required'}
$taskRecoveryClosure='artifacts/workflow-recovery-20261001/execution/cross-feature/image12-recovery-run03-rootclosure-independent.actual.json'
if((Get-P02AuditSHA $taskRecoveryClosure) -cne '839e06d91ee77a0f4bc0b4fe613ef0deed957d99a494dd6037fc532746f5346e'){throw 'P02_current_C05_cleanup_exact_required'}
$taskRecoveryClosed=Get-Content -LiteralPath $taskRecoveryClosure -Raw | ConvertFrom-Json
if(!$taskRecoveryClosed.physicalResourcesClosedQualified -or !$taskRecoveryClosed.ownerDataClosureQualified -or !$taskRecoveryClosed.recordedFinalDataQualified -or !$taskRecoveryClosed.readbackCompleted -or !$taskRecoveryClosed.independentReadClientsClosed -or !$taskRecoveryClosed.actualFailurePreserved -or @($taskRecoveryClosed.processes.remainingOwnedPids).Count -ne 0){throw 'P02_current_C05_cleanup_required'}
if(Get-ChildItem -LiteralPath $PSScriptRoot -Filter 'P02-native-audit-v2-20261007-run09-recovery-main.*'){throw 'P02_Audit_v2_fresh_prefix_already_consumed'}
foreach($taskCipher in @('C:/secure/veyviz-P02-native-audit-v2-20261007-run09-recovery-main-graph-inverse-20261006.dpapi','C:/secure/veyviz-P02-native-audit-v2-20261007-run09-recovery-main-human-sessions-graph-inverse-20261006.dpapi')){if(Test-Path -LiteralPath $taskCipher){throw 'P02_fresh_private_custody_already_consumed'}}
& powershell.exe -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'P02-audit-v2-20261007-run02-selfcheck.ps1') -Ready $taskReady -ReadySHA256 $ReadySHA256
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
if($CommandOnly){exit 0}
if($EntryOnly){& node --max-old-space-size=128 $taskParent --freeze $taskReady --freeze-sha $ReadySHA256 --prefix $taskPrefix --entry-only}
else{
 if((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024 -lt 2300){throw 'P02_ROOT_fresh2300MiB_before_entry_required'}
 $env:ROOT_P02_EXCLUSIVE_LEASE='ready'
 $env:W06_RUNTIME_GATE='ready'
 $env:P02_NATIVE_EXECUTE='approved'
 & node --max-old-space-size=128 $taskParent --freeze $taskReady --freeze-sha $ReadySHA256 --prefix $taskPrefix --execute
}
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
