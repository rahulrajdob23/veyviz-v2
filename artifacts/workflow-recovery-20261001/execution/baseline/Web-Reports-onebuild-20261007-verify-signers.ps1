$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$taskBase=Join-Path $PSScriptRoot 'Web-Reports-onebuild-20261007'
$taskOld=Join-Path $PSScriptRoot 'full38-admission-after-history-fix-20261007-lpr-d148-signing-executor01.ps1'
$taskEngine=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
$taskOut=[Collections.Generic.List[object]]::new()
function Task-Hash([string]$Path){$taskStream=[IO.File]::OpenRead($Path);$taskAlgorithm=[Security.Cryptography.SHA256]::Create();try{([BitConverter]::ToString($taskAlgorithm.ComputeHash($taskStream))).Replace('-','').ToLowerInvariant()}finally{$taskAlgorithm.Dispose();$taskStream.Dispose()}}
function Add-Case($Name,$Passed){if(-not $Passed){throw "focused signer guard failed: $Name"};$taskOut.Add([pscustomobject]@{case=$Name;passed=$true})}
function Parse-Task($Path){$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($Path,[ref]$tokens,[ref]$errors);if(@($errors).Count){throw 'guard parse failure'};return $ast}
$taskOldAst=Parse-Task $taskOld
$taskReceipts=[Collections.Generic.List[object]]::new()
foreach($taskKey in @('reports-service','web')){
 $taskPacketPath=$taskBase+'-'+$taskKey+'-signing-READY01.json'
 $taskPacket=Get-Content -LiteralPath $taskPacketPath -Raw|ConvertFrom-Json
 $taskSHA=Task-Hash $taskPacketPath
 $taskGuard=$taskPacket.executor.path
 $taskAst=Parse-Task $taskGuard
 foreach($taskFunction in @('Signing-Arguments','Native','Write-New')){
  $taskA=@($taskAst.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $taskFunction},$true))
  $taskB=@($taskOldAst.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $taskFunction},$true))
  Add-Case ("$taskKey unchanged executed LPR function: $taskFunction") ($taskA.Count -eq 1 -and $taskB.Count -eq 1 -and $taskA[0].Extent.Text -ceq $taskB[0].Extent.Text)
 }
 $taskActual=@(& $taskEngine -NoProfile -File $taskGuard -PacketPath $taskPacketPath -ApprovedPacketSha256 $taskSHA)
 Add-Case ("$taskKey actual reviewed native engine preparation") ($LASTEXITCODE -eq 0)
 $taskText=$taskActual -join "`n"
 $taskAt=$taskText.IndexOf('{')
 if($taskAt -lt 0){throw 'actual preparation JSON absent'}
 $taskPrepared=$taskText.Substring($taskAt)|ConvertFrom-Json
 Add-Case ("$taskKey exact123files f9 one signer zero-paid preparation") ($taskPrepared.preparedOnly -and $taskPrepared.files -eq 123 -and $taskPrepared.submissionCount -eq 1 -and $taskPrepared.canonicalSigningPolicyUnchanged -and $taskPrepared.paidSubmissions -eq 0)
 $taskSubArg=@($taskPrepared.arguments|Where-Object {$_.StartsWith('--substitutions=')})
 Add-Case ("$taskKey exact11 canonical first-party substitutions") ($taskSubArg.Count -eq 1 -and ($taskSubArg[0].Substring('--substitutions='.Length).Split(',')).Count -eq 11)
 $taskAssert=@($taskAst.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Assert-OneSelectedCandidate'},$true))
 $taskOrigin=@($taskAst.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Assert-Origin'},$true))
 . ([scriptblock]::Create($taskAssert[0].Extent.Text))
 . ([scriptblock]::Create($taskOrigin[0].Extent.Text))
 foreach($taskMutation in @('valid','key','digest','origin','source','config','kind','budget','schema')){
  $taskFixture=Get-Content -LiteralPath $taskPacketPath -Raw|ConvertFrom-Json
  switch($taskMutation){
   'key' {$taskFixture.record.key='other-image'}
   'digest' {$taskFixture.record.imageRef='wrong/image@sha256:'+('0'*64)}
   'origin' {$taskFixture.record.originBuildId='00000000-0000-4000-8000-000000000000'}
   'source' {$taskFixture.sourceCommit='0'*40}
   'config' {$taskFixture.releaseConfigDigest='sha256:'+('0'*64)}
   'kind' {$taskFixture.kind='other-root-kind'}
   'budget' {$taskFixture.submissionBudget=2}
   'schema' {$taskFixture.importedSelectionSchema=3}
  }
  $taskThrew=$false;try{Assert-OneSelectedCandidate $taskFixture}catch{$taskThrew=$true}
  Add-Case ("$taskKey synthetic isolated exact root guard: $taskMutation") ($taskThrew -eq ($taskMutation -ne 'valid'))
 }
 foreach($taskMutation in @('valid','status','source','extra-image')){
  $taskNative=Get-Content -LiteralPath $taskPacket.originBuild.path -Raw|ConvertFrom-Json
  $taskRegistry=Get-Content -LiteralPath $taskPacket.registryReadback.path -Raw|ConvertFrom-Json
  switch($taskMutation){
   'status' {$taskNative.status='WORKING'}
   'source' {$taskNative.substitutions._SOURCE_REVISION='wrong'}
   'extra-image' {$taskNative.results.images+= $taskNative.results.images[0]}
  }
  $taskThrew=$false;try{Assert-Origin $taskPacket $taskNative $taskRegistry}catch{$taskThrew=$true}
  Add-Case ("$taskKey synthetic isolated exact native-origin guard: $taskMutation") ($taskThrew -eq ($taskMutation -ne 'valid'))
 }
 Add-Case ("$taskKey root admission pending") ($taskPacket.rootExecutorAdmissionPending -eq $true)
 $taskReceipts.Add([ordered]@{key=$taskKey;packet=@{path=$taskPacketPath;sha256=$taskSHA};executor=@{path=$taskGuard;sha256=(Task-Hash $taskGuard)};actualPreparation=$taskPrepared})
}
$taskReceipt=[ordered]@{schemaVersion=1;kind='two-genuine-initial-signers-actual-native-preparation-and-isolated-guard-verification';passed=$true;engine=@{path=$taskEngine;version=$PSVersionTable.PSVersion.ToString();culture=[Globalization.CultureInfo]::CurrentCulture.Name};cases=@($taskOut);signers=@($taskReceipts);negativeGuardCasesAreSyntheticAndIsolated=$true;actualBuildOriginIsGenuine=$true;submissionBudgetCurrent=0;futureExactlyTwoPerRootAdoption=$true;paidSubmissions=0;cloudCalls=0;ExecuteInvoked=$false;integrationEdited=$false}
$taskReceiptPath=$taskBase+'-signers-focused-checks.actual.json'
$taskBytes=[Text.UTF8Encoding]::new($false).GetBytes(($taskReceipt|ConvertTo-Json -Depth 100)+"`n")
$taskStream=[IO.File]::Open($taskReceiptPath,[IO.FileMode]::CreateNew)
try{$taskStream.Write($taskBytes,0,$taskBytes.Length)}finally{$taskStream.Dispose()}
@{passed=$true;cases=$taskOut.Count;path=$taskReceiptPath;sha256=(Task-Hash $taskReceiptPath);paidSubmissions=0}|ConvertTo-Json -Compress
