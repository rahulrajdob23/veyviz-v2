$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
Import-Module Microsoft.PowerShell.Utility
$taskRoot=$PSScriptRoot
$executor=Join-Path $taskRoot 'gateway-only-root-build-executor-20261007.ps1'
$packetPath=Join-Path $taskRoot 'gateway-only-build-admission-PREPARED-20261007.json'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($executor,[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'native parser refused'}
foreach($name in @('Assert-GatewayPlan','Submit-Arguments')){
 $fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
 . ([scriptblock]::Create($fn.Extent.Text))
}
$p=Get-Content $packetPath -Raw|ConvertFrom-Json
$plan=Get-Content $p.plan.path -Raw|ConvertFrom-Json
Assert-GatewayPlan $plan 'api-gateway' $p.sourceCommit
$negative=0
foreach($change in @('full','unknown','extra','empty','reuse','expected','source','duplicate')){
 $bad=$plan|ConvertTo-Json -Depth 100|ConvertFrom-Json;$expected='api-gateway'
 switch($change){full{$bad.fullRebuild=$true}unknown{$bad.build=@('unknown')}extra{$bad.build=@('api-gateway','web')}empty{$bad.build=@()}reuse{$bad.reuse=@($bad.reuse|Select-Object -First 25)}expected{$expected='web'}source{$bad.target='0'*40}duplicate{$bad.reuse[1]=$bad.reuse[0]}}
 $caught=$false;try{Assert-GatewayPlan $bad $expected $p.sourceCommit}catch{$caught=$true;$negative++};if(-not $caught){throw "negative admitted:$change"}
}
$a=@(Submit-Arguments $p 'offline-control-only' $p.config.path)
if($a[0] -cne 'builds' -or $a[1] -cne 'submit' -or $a[2] -cne $p.repositoryResource -or $a -contains '--no-source' -or @($a|Where-Object{$_ -ceq '--async'}).Count -ne 1 -or @($a|Where-Object{$_ -ceq "--revision=$($p.sourceCommit)"}).Count -ne 1){throw 'one repository-source argv refused'}
$packetSHA=(Get-FileHash $packetPath).Hash.ToLowerInvariant()
$preview=& $executor -PacketPath $packetPath -ApprovedPacketSha256 $packetSHA
$captured=($preview -join "`n")|ConvertFrom-Json
if($captured.submissionCount -ne 1 -or $captured.reuse -ne 26 -or ($captured.build -join ',') -cne 'api-gateway'){throw 'actual preview scope mismatch'}
& node --max-old-space-size=100 $p.nativeReadbackHelper.path config $packetPath $p.config.path
if($LASTEXITCODE -ne 0){throw 'actual deletion-only config check failed'}
& node --max-old-space-size=100 $p.nativeReadbackHelper.path origin $packetPath $p.originalNativeBuild.path
if($LASTEXITCODE -ne 0){throw 'saved native origin shape failed'}
$r=[ordered]@{schemaVersion=1;executedAt=[DateTime]::UtcNow.ToString('o');sourceCommit=$p.sourceCommit;sourceSelectionExecuted=$true;actualPreviewPassed=$true;negativeSelectionGuardsRejected=$negative;parserErrors=0;capturedOneRepositorySourceSubmission=$true;capturedArguments=$a;savedOriginalNativeShapePassed=$true;deletionOnlyConfigPassed=$true;nativeCloudCalls=0;paidSubmissions=0;fresh26RegistryChecksPending=$true;rootExecutorAdmissionPending=$true;packet=@{path=$packetPath;sha256=$packetSHA};executor=@{path=$executor;sha256=(Get-FileHash $executor).Hash.ToLowerInvariant()}}
$out=Join-Path $taskRoot 'gateway-only-executor-offline-actual-20261007.json'
$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($r|ConvertTo-Json -Depth 10)+"`n");$stream=[IO.File]::Open($out,[IO.FileMode]::CreateNew);try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
@{status='PASS';receipt=@{path=$out;sha256=(Get-FileHash $out).Hash.ToLowerInvariant()};executor=$r.executor;packet=$r.packet}|ConvertTo-Json -Depth 5 -Compress
