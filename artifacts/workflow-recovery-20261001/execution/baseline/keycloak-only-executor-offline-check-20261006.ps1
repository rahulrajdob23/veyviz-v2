$ErrorActionPreference='Stop'
$root='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline'
$executor=Join-Path $root 'keycloak-only-root-build-executor-20261006.ps1'
$tokens=$null;$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($executor,[ref]$tokens,[ref]$errors)
if($errors.Count){throw ($errors.Message -join ';')}
foreach($name in @('Assert-KeycloakPlan','Submit-Arguments')){
 $function=$ast.Find({param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq $name},$true)
 . ([scriptblock]::Create($function.Extent.Text))
}
$p=Get-Content (Join-Path $root 'keycloak-only-build-admission-DRAFT02-20261006.json') -Raw|ConvertFrom-Json
$plan=Get-Content $p.plan.path -Raw|ConvertFrom-Json
Assert-KeycloakPlan $plan 'keycloak'
$negative=0
foreach($change in @('full','unknown','extra','empty','reuse','expected')){
 $bad=$plan|ConvertTo-Json -Depth 10|ConvertFrom-Json
 $expected='keycloak'
 switch($change){full{$bad.fullRebuild=$true}unknown{$bad.build=@('docker-unknown')}extra{$bad.build=@('keycloak','web')}empty{$bad.build=@()}reuse{$bad.reuse=@($bad.reuse|Select-Object -First 25)}expected{$expected='web'}}
 $caught=$false;try{Assert-KeycloakPlan $bad $expected}catch{$caught=$true;$negative++}
 if(-not $caught){throw ('negative_guard_accepted:'+ $change)}
}
$a=@(Submit-Arguments $p 'captured-offline-only' $p.config.path)
if($a[0] -cne 'builds' -or $a[1] -cne 'submit' -or $a[2] -cne $p.repositoryResource -or $a -contains '--no-source' -or @($a|Where-Object {$_ -eq '--async'}).Count -ne 1 -or @($a|Where-Object {$_ -like '--revision=*'}).Count -ne 1){throw 'one_sourceful_job_argv_contract_failed'}
$sub=@($a|Where-Object{$_ -like '--substitutions=*'})
if($sub.Count -ne 1 -or $sub[0] -notlike ('*_KEYCLOAK_BASE_IMAGE='+$p.keycloakBase) -or $sub[0] -notlike ('*_SOURCE_REVISION='+$p.sourceCommit+',*')){throw 'actual_source_base_substitutions_not_bound'}
$preview=& $executor -ExpectedBuildImages keycloak
if($LASTEXITCODE -ne 0){throw 'actual_readonly_preview_failed'}
$captured=($preview -join "`n")|ConvertFrom-Json
if($captured.submissionCount -ne 1 -or $captured.reuse -ne 26 -or ($captured.build -join ',') -cne 'keycloak'){throw 'preview_scope_mismatch'}
$receipt=[ordered]@{schemaVersion=1;executedAt=[DateTime]::UtcNow.ToString('o');parserErrors=0;realSourcePreviewPassed=$true;validPlan=$true;negativeSelectionGuardsRejected=$negative;capturedOneSourcefulSubmission=$true;capturedArguments=$a;nativeCloudCalls=0;paidSubmissions=0;sourceCommit=$p.sourceCommit;rootExecutorAdmissionPending=$true}
$out=Join-Path $root 'keycloak-only-executor-offline-actual-20261006.json'
[IO.File]::WriteAllText($out,($receipt|ConvertTo-Json -Depth 6)+"`n",[Text.UTF8Encoding]::new($false))
[pscustomobject]@{status='PASS';receipt=$out;sha256=(Get-FileHash $out -Algorithm SHA256).Hash.ToLowerInvariant();executorHash=(Get-FileHash $executor -Algorithm SHA256).Hash.ToLowerInvariant()}|ConvertTo-Json
