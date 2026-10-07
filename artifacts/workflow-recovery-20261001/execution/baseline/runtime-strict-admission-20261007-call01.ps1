$ErrorActionPreference='Stop';Set-StrictMode -Version 2.0
Import-Module Microsoft.PowerShell.Utility
$taskRepo='C:/Users/rahul/.codex/worktrees/policy-audit-integrity-v2/veyviz-mobile-app-v2'
$taskController=Join-Path $taskRepo 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'
$taskControllerSha='e528ad16132267293dd2caf2f80bf21146d6e5dbdb076f4e1ec022c2fc70b344'
$taskPacket='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/full38-admission-after-history-fix-20261007-iam-four-runtime-continuation-ROOT-READY01.json'
$taskPacketSha='5dfa1544acdeb28d5872889a3ac7e006920ff74891d0d8e98bbb92ec5e441545'
$taskResult='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/runtime-strict-admission-20261007-result01.json'
if(Test-Path -LiteralPath $taskResult){throw 'immutable result exists'}
if($PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN'){throw 'reviewed native engine required'}
if((Get-FileHash -LiteralPath $taskController -Algorithm SHA256).Hash.ToLowerInvariant() -cne $taskControllerSha -or (Get-FileHash -LiteralPath $taskPacket -Algorithm SHA256).Hash.ToLowerInvariant() -cne $taskPacketSha){throw 'exact reviewed source/packet required'}
$taskTokens=$null;$taskErrors=$null;$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskController,[ref]$taskTokens,[ref]$taskErrors)
if(@($taskErrors).Count){throw 'native parse refused'}
foreach($taskName in @('Get-SigningContinuationHash','ConvertTo-SigningContinuationCanonicalJson','Read-SigningContinuation','Assert-SigningContinuationBatch','Get-SigningContinuationRetiredSubmission','Assert-SigningContinuationJob','Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection')){
 $taskFunction=@($taskAst.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $taskName)
 if($taskFunction.Count -ne 1){throw 'exact native dependency missing'}
 Set-Item -LiteralPath ('Function:'+$taskName) -Value $taskFunction[0].Body.GetScriptBlock()
}
. (Join-Path $taskRepo 'tools/deploy/operator-assertion-rotation.ps1')
$taskInput=Get-Content -LiteralPath $taskPacket -Raw|ConvertFrom-Json
$RunId=$taskInput.runId;$project=$taskInput.project;$region=$taskInput.region;$signingCloudBuildConfigPath=$taskInput.currentSigningConfig.path
if($RunId -cne 'acceptance-d16ff265d-20261006-builds03' -or $project -cne 'veyviz-staging' -or $region -cne 'asia-south1' -or $signingCloudBuildConfigPath -cne 'C:\Users\rahul\.codex\worktrees\acceptance-integration\veyviz-mobile-app-v2\cloudbuild.sign-image.yaml'){throw 'exact canonical inputs required'}
$taskValidationRoot='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/artifacts/deploy/signing-validation'
$taskBefore=@(Get-ChildItem -LiteralPath $taskValidationRoot -Directory|ForEach-Object{$_.FullName})
$taskSaved=@{};foreach($taskName in @('GOOGLE_APPLICATION_CREDENTIALS','CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE')){$taskSaved[$taskName]=[Environment]::GetEnvironmentVariable($taskName,'Process')}
$taskStarted=[DateTime]::UtcNow.ToString('o');$taskFailure=$null;$taskPassed=$false;$taskSame=$false
try{
 foreach($taskName in $taskSaved.Keys){[Environment]::SetEnvironmentVariable($taskName,'C:/secure/veyviz-staging-terraform-sa.json','Process')}
 $taskReturned=Read-SigningContinuation -Path $taskPacket -Sha256 $taskPacketSha
 $taskSame=(ConvertTo-SigningContinuationCanonicalJson $taskReturned) -ceq (ConvertTo-SigningContinuationCanonicalJson $taskInput)
 if(-not $taskSame){throw 'canonical returned continuation changed'}
 $taskPassed=$true
}catch{$taskFailure=$_.Exception.Message}
finally{foreach($taskName in $taskSaved.Keys){[Environment]::SetEnvironmentVariable($taskName,$taskSaved[$taskName],'Process')}}
$taskNew=@(Get-ChildItem -LiteralPath $taskValidationRoot -Directory|Where-Object{$_.FullName -cnotin $taskBefore})
$taskNativePins=@(foreach($taskDir in $taskNew){foreach($taskFile in Get-ChildItem -LiteralPath $taskDir.FullName -File -Recurse){@{path=$taskFile.FullName;sha256=(Get-FileHash -LiteralPath $taskFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}}})
$taskProofDirs=@($taskNew|ForEach-Object{Get-ChildItem -LiteralPath $_.FullName -Filter '*.proof*' -File})
if($taskProofDirs.Count){throw 'unexpected Proof execution'}
$taskDocument=[ordered]@{schema=1;kind='actual-native-StrictMode-canonical-Read-SigningContinuation-admission-only';startedAtUtc=$taskStarted;finishedAtUtc=[DateTime]::UtcNow.ToString('o');passed=$taskPassed;failure=$taskFailure;returnedContinuationCompleteSemanticEqual=$taskSame;input=@{path=$taskPacket;sha256=$taskPacketSha};correctedFunctionSource=@{commit='bd63bc5150c349e374acee697f6907600fbb9cd1';path=$taskController;sha256=$taskControllerSha};strictMode='2.0';engineVersion=$PSVersionTable.PSVersion.ToString();culture=[Globalization.CultureInfo]::CurrentCulture.Name;actualAuthenticatedAdmission=$taskPassed;mockedValidation=$false;nativeAdmissionCaptureDirectories=@($taskNew|ForEach-Object{$_.FullName});nativeFilePins=$taskNativePins;proofExecuted=$false;terraformExecuted=$false;helmExecuted=$false;newCloudJobs=0;newScans=0;submissions=0;credentialEnvironmentRestored=$true;historicalExecutorCfaPacketNotRelabeled=$true}
$taskBytes=[Text.UTF8Encoding]::new($false).GetBytes(($taskDocument|ConvertTo-Json -Depth 15)+"`n");$taskStream=[IO.File]::Open($taskResult,[IO.FileMode]::CreateNew);try{$taskStream.Write($taskBytes,0,$taskBytes.Length)}finally{$taskStream.Dispose()}
@{passed=$taskPassed;failure=$taskFailure;returnedContinuationCompleteSemanticEqual=$taskSame;nativeCaptureDirectories=$taskNew.Count;nativeFiles=$taskNativePins.Count;result=$taskResult;sha256=(Get-FileHash -LiteralPath $taskResult -Algorithm SHA256).Hash.ToLowerInvariant();proofExecuted=$false;newCloudJobs=0}|ConvertTo-Json -Compress
if(-not $taskPassed){exit 1}