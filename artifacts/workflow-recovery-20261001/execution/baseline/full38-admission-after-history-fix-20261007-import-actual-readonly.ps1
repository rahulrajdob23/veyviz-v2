$ErrorActionPreference='Stop'
$base=$PSScriptRoot
$prefix='full38-admission-after-history-fix-20261007-'
function Get-PinHash([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
function Write-NewJson([string]$Path,$Value) { $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Value|ConvertTo-Json -Depth 100)+"`n");$stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None);try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()} }
$receiptPath=Join-Path $base ($prefix+'import-ready-command.json')
if((Get-PinHash $receiptPath) -cne 'd1a4a961c015b3f17b0124d98a5f8e5b0e4c4b1d10ea0245bb8ca459b5d3f908'){throw 'reviewed_command_packet_changed'}
$ready=Get-Content -LiteralPath $receiptPath -Raw|ConvertFrom-Json
if($ready.packet.sha256 -cne '7f438f5f0611bca5445d9c626fb7e6949de6f7a7bbbe69895b609e77d5175657' -or $ready.compatibility.sha256 -cne 'fde4d2f856bbcc7f099ce567e66a4c84ad32b1037559a5ecc0c6eafa06e1ea27'){throw 'reviewed_packet_references_changed'}
foreach($pin in @($ready.packet,$ready.compatibility,$ready.sourcePins.executor,$ready.sourcePins.wrapper,$ready.sourcePins.core)){if((Get-PinHash $pin.path) -cne $pin.sha256){throw "integrated_pin_changed:$($pin.path)"}}
$c=Get-Content -LiteralPath $ready.packet.path -Raw|ConvertFrom-Json
if($c.submissionBudget -ne 0 -or @($c.newEligibleKeys).Count -or @($c.retryBuildIds).Count -or -not $c.rootReviewed -or -not $c.submissionReady){throw 'reviewed_readonly_budget_changed'}
$credentialNames=@('GOOGLE_APPLICATION_CREDENTIALS','CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE')
$prior=@{};foreach($name in $credentialNames){$prior[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
$result=[ordered]@{kind='actual-authenticated-import-admission-and-proof';executorCommit=$ready.executorCommit;request=$ready.packet;compatibility=$ready.compatibility;sourcePins=$ready.sourcePins;readOnly=$true;submissionBudget=0;newCloudJobs=0;newScans=0;remoteWrites=0;startedUtc=[DateTime]::UtcNow.ToString('o');admissionPassed=$false;proofPassed=$false;failure=$null;credentialEnvironmentRestored=$false}
try {
  $credentialPath='C:/secure/veyviz-staging-terraform-sa.json'
  if(-not (Test-Path -LiteralPath $credentialPath)){throw 'approved_credential_file_unavailable'}
  foreach($name in $credentialNames){[Environment]::SetEnvironmentVariable($name,$credentialPath,'Process')}
  $admissionDir=Join-Path $base ($prefix+'authenticated-admission-63d43037')
  $result.admissionDirectory=$admissionDir
  $admitted=& $ready.sourcePins.wrapper.path -Mode Admission -Continuation $ready.packet.path -OutputDirectory $admissionDir
  if($admitted -ne $true){throw 'authenticated_source_admission_not_true'}
  $result.admissionPassed=$true
  Write-Output 'AUTHENTICATED_ADMISSION_PASS'
  $proofDir=Join-Path $base ($prefix+'authenticated-Audit-proof-63d43037')
  $result.proofDirectory=$proofDir
  $selection=$c.importedSelectedProofs[0]
  $proved=& $ready.sourcePins.wrapper.path -Mode Proof -Continuation $c -Job $selection.job -BuildPath $selection.nativeBuild.path -Objects $selection.objects -OutputDirectory $proofDir
  if($proved -ne $true){throw 'authenticated_imported_Audit_proof_not_true'}
  $result.proofPassed=$true
  Write-Output 'AUTHENTICATED_GENUINE_AUDIT_PROOF_PASS'
} catch {
  $result.failure=[ordered]@{message=$_.Exception.Message;position=$_.InvocationInfo.PositionMessage;scriptStackTrace=$_.ScriptStackTrace}
  Write-Output ('READONLY_FAILURE:'+ $_.Exception.Message)
} finally {
  foreach($name in $credentialNames){[Environment]::SetEnvironmentVariable($name,$prior[$name],'Process')}
  $result.credentialEnvironmentRestored=$true
  $result.finishedUtc=[DateTime]::UtcNow.ToString('o')
  $resultPath=Join-Path $base ($prefix+'import-actual-readonly-result.json')
  Write-NewJson $resultPath $result
  Write-Output ('IMMUTABLE_RESULT_SHA256:'+ (Get-PinHash $resultPath))
}
if(-not $result.admissionPassed -or -not $result.proofPassed){exit 1}
