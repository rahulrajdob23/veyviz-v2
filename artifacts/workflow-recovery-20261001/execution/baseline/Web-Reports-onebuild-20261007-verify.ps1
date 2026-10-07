$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
Import-Module Microsoft.PowerShell.Utility
$taskBase=Join-Path $PSScriptRoot 'Web-Reports-onebuild-20261007'
$taskGuard=$taskBase+'-command03.ps1'
$taskReady=$taskBase+'-READY03.json'
$taskReadySHA='ff0d87915f58a9c7843f4214e4593d4e229834f13627b6cbe40cb311aabecaba'
$taskNode='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'
$taskEngine=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
$taskResults=[Collections.Generic.List[object]]::new()
function Add-Case($Name,$Passed){if(-not $Passed){throw "focused preparation guard failed: $Name"};$taskResults.Add([pscustomobject]@{case=$Name;passed=$true})}
$taskTokens=$null;$taskErrors=$null
$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskGuard,[ref]$taskTokens,[ref]$taskErrors)
Add-Case 'native pwsh parser accepts exact final guard' (@($taskErrors).Count -eq 0)
$taskActual=@(& $taskEngine -NoProfile -File $taskGuard -PacketPath $taskReady -RootReviewedPacketSHA256 $taskReadySHA)
Add-Case 'real exact source/config/proof custody default preparation branch' ($LASTEXITCODE -eq 0)
$taskPrepared=($taskActual -join "`n")|ConvertFrom-Json
Add-Case 'default branch has exact two-image four-step scope' ($taskPrepared.preparedOnly -and @($taskPrepared.build).Count -eq 2 -and $taskPrepared.canonicalSteps -eq 4)
& $taskNode ($taskBase+'-web-format-custody02.cjs')|Out-Null
Add-Case 'all committed TS nodes and complete JSX/literal text plus parsed CSS values exact' ($LASTEXITCODE -eq 0)
$taskCases=$taskBase+'-verification-fixtures02'
if(Test-Path -LiteralPath $taskCases){throw 'immutable verification fixture directory exists'}
New-Item -ItemType Directory -Path $taskCases|Out-Null
foreach($taskMutation in @('sourceCommit','budget','custody')){
 $taskPacket=Get-Content -LiteralPath $taskReady -Raw|ConvertFrom-Json
 switch($taskMutation){
  'sourceCommit' {$taskPacket.sourceCommit='0000000000000000000000000000000000000000'}
  'budget' {$taskPacket.futureAuthorizedBudgetPending.nativeBuildJobs=2}
  'custody' {$taskPacket.config.sha256='0000000000000000000000000000000000000000000000000000000000000000'}
 }
 $taskPath=Join-Path $taskCases ($taskMutation+'.json')
 [IO.File]::WriteAllText($taskPath,($taskPacket|ConvertTo-Json -Depth 100)+"`n",[Text.UTF8Encoding]::new($false))
 $taskSHA=(Get-FileHash -LiteralPath $taskPath).Hash.ToLowerInvariant()
 $taskDenied=@(& $taskEngine -NoProfile -File $taskGuard -PacketPath $taskPath -RootReviewedPacketSHA256 $taskSHA 2>&1)
 Add-Case ("default preparation rejects mutated $taskMutation without cloud calls") ($LASTEXITCODE -ne 0)
}
$taskDenied=@(& $taskEngine -NoProfile -File $taskGuard -PacketPath $taskReady -RootReviewedPacketSHA256 ('0'*64) 2>&1)
Add-Case 'default preparation rejects unreviewed packet SHA' ($LASTEXITCODE -ne 0)
# Execute only the actual post-response guard statements against explicit synthetic
# fixtures. This is guard verification, never a native Cloud Build acceptance proof.
$taskTry=@($taskAst.EndBlock.Statements|Where-Object{$_ -is [Management.Automation.Language.TryStatementAst]})
if($taskTry.Count -ne 1){throw 'single immutable submit try boundary required'}
$taskStatements=@($taskTry[0].Body.Statements)
$taskStart=-1;$taskEnd=-1
for($taskIndex=0;$taskIndex -lt $taskStatements.Count;$taskIndex++){
 if($taskStatements[$taskIndex].Extent.Text.StartsWith("if(`$job.id -notmatch")){$taskStart=$taskIndex}
 if($taskStatements[$taskIndex].Extent.Text.StartsWith('Write-Output "One joint')){$taskEnd=$taskIndex}
}
if($taskStart -lt 0 -or $taskEnd -le $taskStart){throw 'exact post-response boundary absent'}
$taskCheckText=($taskStatements[$taskStart..($taskEnd-1)]|ForEach-Object{$_.Extent.Text}) -join "`n"
$taskCheckAst=[Management.Automation.Language.Parser]::ParseInput($taskCheckText,[ref]$taskTokens,[ref]$taskErrors)
$taskExternal=@($taskCheckAst.FindAll({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -cin @('Native','gcloud','gcloud.cmd','terraform','git')},$true))
if($taskExternal.Count){throw 'post-response fixture gate includes external operations'}
$taskCheck=[scriptblock]::Create($taskCheckText)
$p=Get-Content -LiteralPath $taskReady -Raw|ConvertFrom-Json
foreach($taskMutation in @('valid','project','revision','substitution','third-image','step-order','web-args','reports-Dockerfile','timeout','options','missing-id')){
 $job=Get-Content -LiteralPath $p.nativeExpectedRequest.path -Raw|ConvertFrom-Json
 $job|Add-Member id '00000000-0000-4000-8000-000000000000'
 switch($taskMutation){
  'project' {$job.projectId='wrong-project'}
  'revision' {$job.source.connectedRepository.revision='0000000000000000000000000000000000000000'}
  'substitution' {$job.substitutions._SOURCE_REVISION='wrong'}
  'third-image' {$job.images+= 'wrong/image:third'}
  'step-order' {$taskSwap=$job.steps[2];$job.steps[2]=$job.steps[3];$job.steps[3]=$taskSwap}
  'web-args' {$job.steps[3].args+= '--wrong-extra-arg'}
  'reports-Dockerfile' {$taskAt=[Array]::IndexOf($job.steps[2].args,'-f');$job.steps[2].args[$taskAt+1]='wrong/Dockerfile'}
  'timeout' {$job.timeout='1s'}
  'options' {$job.options.logging='LEGACY'}
  'missing-id' {$job.id=''}
 }
 $attempt=Join-Path $taskCases ('native-fixture-'+$taskMutation)
 New-Item -ItemType Directory -Path $attempt|Out-Null
 $taskThrew=$false
 try{. $taskCheck}catch{$taskThrew=$true}
 Add-Case ("synthetic post-response exact guard: $taskMutation") ($taskThrew -eq ($taskMutation -ne 'valid'))
 $taskIDPresent=Test-Path -LiteralPath (Join-Path $attempt 'native-job-id.txt')
 Add-Case ("synthetic ID persisted before scope checking: $taskMutation") ($taskIDPresent -eq ($taskMutation -ne 'missing-id'))
}
$taskOut=[ordered]@{schemaVersion=1;kind='joint-Web-Reports-preparation-and-post-response-guard-focused-verification';passed=$true;cases=@($taskResults);packet=@{path=$taskReady;sha256=$taskReadySHA};submissionGuard=@{path=$taskGuard;sha256=(Get-FileHash -LiteralPath $taskGuard).Hash.ToLowerInvariant()};engine=@{path=$taskEngine;version=$PSVersionTable.PSVersion.ToString();culture=[Globalization.CultureInfo]::CurrentCulture.Name};defaultPreparation=$taskPrepared;nativePostResponseCasesAreSyntheticFixturesOnly=$true;actualNativeCloudBuildAcceptanceClaim=$false;nativeJobIDStillUnknown=$true;paidSubmissions=0;cloudCalls=0;localBuilds=0;integrationEdited=$false;historicalRejectedPreparation=@{packet='Web-Reports-onebuild-20261007-READY.json';reason='PowerShell parse rejection caused by JavaScript replacement expansion; never executed';replacement='command03.ps1 callback-based insertion parses and passes'} }
$taskOutPath=$taskBase+'-focused-checks.actual.json'
$taskBytes=[Text.UTF8Encoding]::new($false).GetBytes(($taskOut|ConvertTo-Json -Depth 100)+"`n")
$taskStream=[IO.File]::Open($taskOutPath,[IO.FileMode]::CreateNew)
try{$taskStream.Write($taskBytes,0,$taskBytes.Length)}finally{$taskStream.Dispose()}
@{passed=$true;cases=$taskResults.Count;actualNativeJob=$false;cloudCalls=0;localBuilds=0;path=$taskOutPath;sha256=(Get-FileHash -LiteralPath $taskOutPath).Hash.ToLowerInvariant()}|ConvertTo-Json -Compress
