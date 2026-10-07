param([Parameter(Mandatory)][string]$CommandPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$CommandSHA256)
$ErrorActionPreference='Stop'
Set-StrictMode -Version 2.0
Import-Module Microsoft.PowerShell.Utility
$taskEngine='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe'
$taskRepo='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2'
function Get-TaskPin($Pin){if((Get-FileHash -LiteralPath $Pin.path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Pin.sha256){throw 'exact_runtime_dependency_pin_changed'};Get-Content -LiteralPath $Pin.path -Raw|ConvertFrom-Json}
if($PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN'){throw 'reviewed_native_engine_culture_required'}
$taskCommand=Get-TaskPin ([pscustomobject]@{path=$CommandPath;sha256=$CommandSHA256})
if($taskCommand.rootReviewed -ne $true -or $taskCommand.rootExactCommandAdoptionPending -ne $false -or $taskCommand.mandatoryRuntimeFresh38 -ne $true -or $taskCommand.disableAtomicRollback -ne $false -or $taskCommand.preserveAdminRuntime -ne $false -or $taskCommand.newJobs -ne 0 -or $taskCommand.newScans -ne 0 -or $taskCommand.submissionBudget -ne 0 -or $taskCommand.executorCommit -cne '3f0f04f6431854c04fd05ff0e4cc13d870e4cae1'){throw 'reviewed_current_release_gates_changed'}
$taskFreeMiB=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
if($taskFreeMiB -lt 1536){throw 'native_readonly_memory_admission_refused'}
$taskContinuation=Get-TaskPin $taskCommand.packet;$taskCustody=Get-TaskPin $taskCommand.runtimeCustody;$taskConfig=Get-TaskPin $taskCommand.executorConfigSnapshot
if($taskContinuation.executorCommit -cne $taskCommand.executorCommit -or $taskContinuation.executorConfigDigest -cne $taskConfig.digest -or $taskCommand.executorConfigDigest -cne $taskConfig.digest -or @($taskContinuation.authenticatedObjectByteReuse).Count -ne 63 -or $taskContinuation.authenticatedObjectByteReuseCustody.sha256 -cne '8d21cf0cb23fb2253ff4f471711e5db601bee9a35fdd220807939ccd7d6cc47f' -or $taskContinuation.submissionBudget -ne 0 -or @($taskContinuation.newEligibleKeys).Count -ne 0 -or @($taskContinuation.retryBuildIds).Count -ne 0){throw 'actual_qualified63_continuation_binding_refused'}
$taskArguments=@($taskCommand.canonicalWrapperArguments)
if($taskArguments -contains '-SigningRetainedProofIndexPath' -or $taskArguments -contains '-SigningRetainedProofIndexSha256' -or $taskArguments -contains '-DisableAtomicRollback' -or $taskArguments -contains '-PreserveAdminRuntime'){throw 'canonical_runtime_argument_scope_changed'}
foreach($taskExpected in @(@('-Phase','Runtime'),@('-RunId','acceptance-d16ff265d-20261006-builds03'),@('-ReviewedRuntimeCustodyPath',$taskCommand.runtimeCustody.path),@('-ReviewedRuntimeCustodySHA256',$taskCommand.runtimeCustody.sha256),@('-SigningContinuationPath',$taskCommand.packet.path),@('-SigningContinuationSHA256',$taskCommand.packet.sha256),@('-SigningAttemptId','final-runtime-iam-3f0f04f6-bytecache01'))){$taskIndex=[Array]::IndexOf($taskArguments,$taskExpected[0]);if($taskIndex -lt 0 -or $taskArguments[$taskIndex+1] -cne $taskExpected[1]){throw 'canonical_runtime_exact_argument_binding_refused'}}
if((Get-FileHash -LiteralPath $taskCommand.executor.path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $taskCommand.executor.sha256 -or (Get-FileHash -LiteralPath $taskCommand.stagingWrapper.path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $taskCommand.stagingWrapper.sha256){throw 'current_canonical_source_pin_changed'}
$taskObserverGuard=Join-Path $taskRepo 'tools/deploy/assert-native-iam-creation-observer.mjs'
if((Get-FileHash -LiteralPath $taskObserverGuard -Algorithm SHA256).Hash.ToLowerInvariant() -cne '29a877d35c94c22168813fbfc51ea7a804726cf03ff803067b3f645902c62d6a'){throw 'observer_guard_source_changed'}
& node.exe $taskObserverGuard --custody $taskCommand.runtimeCustody.path --sha256 $taskCommand.runtimeCustody.sha256 --minimum-wait-seconds 1800
if($LASTEXITCODE -ne 0){throw 'actual_live_unconsumed_observer_admission_refused'}
$taskEnvNames=@('KUBECONFIG','GOOGLE_APPLICATION_CREDENTIALS','CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE','CLOUDSDK_CORE_PROJECT','GIT_OPTIONAL_LOCKS');$taskSavedEnv=@{};foreach($taskName in $taskEnvNames){$taskSavedEnv[$taskName]=[Environment]::GetEnvironmentVariable($taskName,'Process')};$taskOldLocation=Get-Location
try{
 $env:KUBECONFIG='C:/secure/acceptance-runtime-1369dcfe-20261007-final04/staging-adc.kubeconfig.json'
 $env:GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json';$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS;$env:CLOUDSDK_CORE_PROJECT='veyviz-staging';$env:GIT_OPTIONAL_LOCKS='0'
 Set-Location -LiteralPath $taskRepo
 & $taskEngine -NoLogo -NoProfile -NonInteractive -File $taskCommand.stagingWrapper.path @taskArguments
 $taskExitCode=$LASTEXITCODE
}finally{foreach($taskName in $taskEnvNames){[Environment]::SetEnvironmentVariable($taskName,$taskSavedEnv[$taskName],'Process')};Set-Location -LiteralPath $taskOldLocation.Path}
exit $taskExitCode
