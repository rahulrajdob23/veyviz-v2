param(
 [Parameter(Mandatory)][string]$ReviewedRenderPath,
 [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$ReviewedRenderSHA256,
 [Parameter(Mandatory)][string]$Final38ResultPath,
 [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$Final38ResultSHA256
)
$ErrorActionPreference='Stop'
function PinHash([string]$Path){(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}
function AssertPin($Pin){if((PinHash $Pin.path) -cne $Pin.sha256){throw 'exact_render_input_pin_changed'}}
if($PSVersionTable.PSEdition -cne 'Core' -or $PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN'){throw 'reviewed_pwsh_7_6_5_en_IN_required'}
if((PinHash $ReviewedRenderPath) -cne $ReviewedRenderSHA256 -or (PinHash $Final38ResultPath) -cne $Final38ResultSHA256){throw 'root_render_or_final38_pin_changed'}
$taskReady=Get-Content -LiteralPath $ReviewedRenderPath -Raw|ConvertFrom-Json
$taskFinal=Get-Content -LiteralPath $Final38ResultPath -Raw|ConvertFrom-Json
if(-not $taskReady.rootReviewed -or $taskReady.helmMutation -or $taskReady.terraformApply -or $taskReady.newJobs -ne 0 -or $taskReady.newScans -ne 0 -or -not $taskReady.readOnly){throw 'ROOT_readonly_render_adoption_required'}
if(-not $taskFinal.completed -or -not $taskFinal.admissionPassed -or $taskFinal.selectedProofsPassed -ne 38 -or $taskFinal.executorCommit -cne 'c7e7c7a235681b5e8f3da07a730035cf073a77ed' -or $taskFinal.executorConfigDigest -cne 'sha256:dfef36d77e7dd80d13dd544b0d620901db824dfeca92b9c60c18c077ad364e9e' -or $taskFinal.newCloudJobs -ne 0 -or $taskFinal.newScans -ne 0){throw 'actual_exact_final_candidate38_required'}
foreach($taskProof in $taskFinal.selectedProofs){AssertPin $taskProof.report}
foreach($taskPin in @($taskReady.renderArguments,$taskReady.baseline,$taskReady.privateKubeConfig,$taskReady.sourcePins.executor,$taskReady.sourcePins.wrapper,$taskReady.sourcePins.core)+@($taskReady.wholeValuesPins)){AssertPin $taskPin}
$taskRepo=Split-Path (Split-Path (Split-Path $taskReady.sourcePins.executor.path -Parent) -Parent) -Parent
if((& git -C $taskRepo rev-parse HEAD) -cne $taskReady.executorCommit -or (& git -C $taskRepo rev-parse refs/remotes/origin/codex/release-v2) -cne $taskReady.executorCommit -or @(& git -C $taskRepo status --porcelain).Count){throw 'exact_clean_pushed_render_source_changed'}
$taskArgs=Get-Content -LiteralPath $taskReady.renderArguments.path -Raw|ConvertFrom-Json
foreach($taskScope in @('hub','tailscale')){
 $taskArgList=@($taskArgs.$taskScope)
 if($taskArgList[0] -cne 'template' -or $taskArgList -cnotcontains '--dry-run=server' -or $taskArgList -cnotcontains '--is-upgrade' -or @($taskArgList|Where-Object{$_ -cin @('upgrade','install','uninstall','delete','rollback')}).Count){throw 'native_template_only_scope_required'}
 if(Test-Path -LiteralPath $taskReady.privateOutputs.$taskScope){throw 'native_render_output_already_exists'}
}
if(Test-Path -LiteralPath $taskReady.publicResult){throw 'native_render_result_already_exists'}
$taskEnvNames=@('GOOGLE_APPLICATION_CREDENTIALS','CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE','KUBECONFIG');$taskPrior=@{}
foreach($taskName in $taskEnvNames){$taskPrior[$taskName]=[Environment]::GetEnvironmentVariable($taskName,'Process')}
$taskResult=[ordered]@{kind='actual-exact-final-candidate-native-readonly-server-render';executorCommit=$taskReady.executorCommit;reviewedRender=@{path=$ReviewedRenderPath;sha256=$ReviewedRenderSHA256};actualFinal38=@{path=$Final38ResultPath;sha256=$Final38ResultSHA256};startedUtc=[DateTime]::UtcNow.ToString('o');completed=$false;outputs=@();failure=$null;remoteWrites=0;newJobs=0;newScans=0;helmMutation=$false;terraformApply=$false;sharedKubeConfigModified=$false;credentialEnvironmentRestored=$false}
try{
 if(-not(Test-Path -LiteralPath $taskReady.credentialPath)){throw 'approved_credential_file_unavailable'}
 [Environment]::SetEnvironmentVariable('GOOGLE_APPLICATION_CREDENTIALS',$taskReady.credentialPath,'Process')
 [Environment]::SetEnvironmentVariable('CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE',$taskReady.credentialPath,'Process')
 [Environment]::SetEnvironmentVariable('KUBECONFIG',$taskReady.privateKubeConfig.path,'Process')
 $taskHelm=(Get-Command helm -ErrorAction Stop).Source
 foreach($taskScope in @('hub','tailscale')){
  $taskArgList=@($taskArgs.$taskScope);$taskOutput=$taskReady.privateOutputs.$taskScope;$taskErr=$taskOutput+'.stderr.txt'
  & $taskHelm @taskArgList 2> $taskErr|Out-File -LiteralPath $taskOutput -Encoding utf8NoBOM
  if($LASTEXITCODE -ne 0){throw ('native_server_render_refused_'+$taskScope)}
  $taskResult.outputs+=@([ordered]@{scope=$taskScope;candidate=@{path=$taskOutput;sha256=(PinHash $taskOutput)};privateStderr=@{path=$taskErr;sha256=(PinHash $taskErr)};exitCode=0})
 }
 $taskResult.completed=$true
}catch{$taskResult.failure=[ordered]@{message=$_.Exception.Message;position=$_.InvocationInfo.PositionMessage};Write-Output ('READONLY_NATIVE_RENDER_FAILURE:'+ $_.Exception.Message)}finally{
 foreach($taskName in $taskEnvNames){[Environment]::SetEnvironmentVariable($taskName,$taskPrior[$taskName],'Process')}
 $taskResult.credentialEnvironmentRestored=$true;$taskResult.finishedUtc=[DateTime]::UtcNow.ToString('o')
 $taskBytes=[Text.UTF8Encoding]::new($false).GetBytes(($taskResult|ConvertTo-Json -Depth 100)+"`n");$taskStream=[IO.File]::Open($taskReady.publicResult,[IO.FileMode]::CreateNew);try{$taskStream.Write($taskBytes,0,$taskBytes.Length)}finally{$taskStream.Dispose()}
 Write-Output ('NATIVE_READONLY_RENDER_RESULT_SHA256:'+ (PinHash $taskReady.publicResult))
}
if(-not $taskResult.completed){exit 1}
