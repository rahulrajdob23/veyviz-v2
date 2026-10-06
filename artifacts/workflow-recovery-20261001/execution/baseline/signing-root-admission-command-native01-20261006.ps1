# ROOT REVIEW THEN EXECUTE. Local admission first; signing remains a separate explicit step.
$ErrorActionPreference='Stop'
$leaves='E:\vw\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\baseline'
$helper=Join-Path $leaves 'signing-admission-local-native02-20261006.cjs'
$helperSha='6f4e6e70accf91985b2c8731f01d613abb9c0aad81b706d58152e0efd7727aff'
$check=Join-Path $leaves 'signing-admission-cache-check-actual-native01.json'
$checkSha='9d3242cf86ced25f1e74fed2f16d960bd49ce9732ff24c69197a211b5764bdbc'
if((Get-FileHash $helper -Algorithm SHA256).Hash.ToLowerInvariant() -cne $helperSha){throw 'root_reviewed_helper_changed'}
& node --max-old-space-size=100 $helper --approve-by-root $check $checkSha $helperSha
if($LASTEXITCODE -ne 0){throw 'root_local_admission_refused; no signing command executed'}
$admission=Join-Path $leaves 'signing-three-replacements-ROOT-ADMITTED-native01.json'
$admissionSha=(Get-FileHash $admission -Algorithm SHA256).Hash.ToLowerInvariant()
if($admissionSha -cne 'aae049af9a0e0c8fffe115869573cdc49f67a1f0ae95cd007872d3cbeb160ec2'){throw 'only_two_flag_admission_delta_required'}
Write-Output "LOCAL ROOT ADMISSION ready: $admissionSha. No Cloud jobs submitted."
# After root approves paid signing execution, invoke exactly this existing Signing-only command:
# & (Join-Path $leaves 'signing-three-replacements-root-command-DRAFT-20261006.ps1') -ApprovedContinuationPath $admission -ApprovedContinuationSha256 $admissionSha -SigningAttemptId 'native-three-20261006-attempt01'
