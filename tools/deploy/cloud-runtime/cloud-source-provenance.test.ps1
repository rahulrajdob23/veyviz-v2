param([Parameter(Mandatory)][string]$SourcePath)
$ErrorActionPreference='Stop'
if([IO.Path]::DirectorySeparatorChar-ne'/'){throw 'Cloud source qualification requires Linux.'}
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($SourcePath,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Canonical source parse failed.'}
foreach($name in @('Assert-CurrentCloudBuildPublishedSource','Get-SourceProvenance')){
 $definition=@($ast.FindAll({param($node)$node-is[Management.Automation.Language.FunctionDefinitionAst]-and$node.Name-ceq$name},$true))
 if($definition.Count-ne1){throw 'Actual canonical source boundary helper absent.'}
 Invoke-Expression $definition[0].Extent.Text
}
$env:BUILD_ID='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';$env:PROJECT_ID='veyviz-staging'
$Phase=@('Builds');$project='veyviz-staging';$region='asia-south1';$gcloudCommand='gcloud';$preview=$false;$repoRoot='/workspace'
$DeclaredSourceRemote='origin';$DeclaredSourceRepository='https://github.com/accumenbridge/veyviz-mobile-app-v2.git'
$commit='1'*40;$script:dirty='';$script:metadataReads=0;$script:fetches=0
function Fixture {
 @{id=$env:BUILD_ID;name=('projects/687844045024/locations/asia-south1/builds/'+$env:BUILD_ID);status='WORKING';serviceAccount='projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com';source=@{connectedRepository=@{repository='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';revision=$commit}}}
}
function Get-NativeValue {param($Stage,$FilePath,$Arguments)
 if($FilePath-ceq'gcloud'){$script:metadataReads++;return ($script:fixture|ConvertTo-Json -Depth 8)}
 if($Arguments-contains'status'){return $script:dirty}
 if($Arguments-contains'symbolic-ref'){return 'codex/cloud-runtime'}
 if($Arguments-contains'get-url'){return $DeclaredSourceRepository}
 return $commit
}
function Invoke-NativeCommand {param($Stage,$FilePath,$Arguments);if($Arguments-contains'fetch'){$script:fetches++}}
function git {$global:LASTEXITCODE=0;if($args-contains'rev-parse'){return 'origin/codex/cloud-runtime'}}
function Refuses([ScriptBlock]$Action){$refused=$false;try{&$Action}catch{$refused=$true};if(!$refused){throw 'Invalid current Cloud source was admitted.'}}
$script:fixture=Fixture
$result=Get-SourceProvenance -RequirePushed
if(!$result.pushedReachable-or!$result.clean-or$script:metadataReads-ne1-or$script:fetches){throw 'Valid exact Cloud source did not retain canonical source checks.'}
foreach($case in @('repository','revision','service-account','project','region','build-id','status')){
 $script:fixture=Fixture;$savedProject=$project;$savedRegion=$region
 switch($case){
  repository {$script:fixture.source.connectedRepository.repository+='-wrong'}
  revision {$script:fixture.source.connectedRepository.revision='2'*40}
  service-account {$script:fixture.serviceAccount='projects/veyviz-staging/serviceAccounts/wrong@veyviz-staging.iam.gserviceaccount.com'}
  project {$project='wrong'}
  region {$region='wrong'}
  build-id {$script:fixture.id='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'}
  status {$script:fixture.status='SUCCESS'}
 }
 Refuses {Get-SourceProvenance -RequirePushed|Out-Null}
 $project=$savedProject;$region=$savedRegion
}
$script:fixture=Fixture;$script:dirty=' M tools/deploy/cloud-runtime.ps1';$beforeReads=$script:metadataReads
Refuses {Get-SourceProvenance -RequirePushed|Out-Null}
if($script:metadataReads-ne$beforeReads){throw 'Tampered tree reached the Cloud publication proof.'}
$script:dirty='';$admin='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'
foreach($phases in @(@('Foundation'),@('Runtime'),@('Foundation','Runtime'))){
 $Phase=$phases;$script:fixture=Fixture;$script:fixture.serviceAccount=$admin
 $actual=Get-SourceProvenance -RequirePushed
 if(!$actual.pushedReachable-or!$actual.clean){throw 'Existing exact deployment identity rejected'}
}
foreach($phases in @(@('Builds'),@('Signing'),@('All'),@('Foundation','Builds'),@('Runtime','Signing'))){
 $Phase=$phases;$script:fixture=Fixture;$script:fixture.serviceAccount=$admin
 Refuses {Get-SourceProvenance -RequirePushed|Out-Null}
 $script:fixture=Fixture;$null=Get-SourceProvenance -RequirePushed
}
$Phase=@('Runtime');$script:fixture=Fixture
Refuses {Get-SourceProvenance -RequirePushed|Out-Null}
foreach($case in @('repository','revision','id','name','status')){
 $script:fixture=Fixture;$script:fixture.serviceAccount=$admin
 switch($case){repository{$script:fixture.source.connectedRepository.repository+='-wrong'} revision{$script:fixture.source.connectedRepository.revision='2'*40} id{$script:fixture.id='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'} name{$script:fixture.name+='-wrong'} status{$script:fixture.status='SUCCESS'}}
 Refuses {Get-SourceProvenance -RequirePushed|Out-Null}
}
$budget=@($ast.FindAll({param($node)$node-is[Management.Automation.Language.FunctionDefinitionAst]-and$node.Name-ceq'Assert-HeldReportsRuntimeOperationBudget'},$true))
if($budget.Count-ne1){throw 'Actual canonical Runtime timeout helper absent'}
Invoke-Expression $budget[0].Extent.Text
$ReviewedRuntimeCustodyPath=''
if((Assert-HeldReportsRuntimeOperationBudget)-cne'30m'){throw 'Default ordinary Runtime timeout changed'}
if((Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout 10m)-cne'10m'){throw 'Explicit ordinary Runtime10m timeout rejected'}
Refuses {Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout 20m|Out-Null}
Write-Output 'Actual source guard admits existing admin only Foundation/Runtime, preserves image/signing identity and exact native source refusals; ordinary timeout default30m/explicit10m validated.'
$DisableAtomicRollback=$false
$finite=[DateTimeOffset]::UtcNow.AddSeconds(2400).ToString('yyyy-MM-ddTHH:mm:ssZ')
if((Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout 10m -OrdinaryRuntimeDeadlineUtc $finite)-cne'10m'){throw 'Finite ordinary window rejected'}
foreach($seconds in @(-1,1888,3602)){$invalid=[DateTimeOffset]::UtcNow.AddSeconds($seconds).ToString('yyyy-MM-ddTHH:mm:ssZ');Refuses {Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout 10m -OrdinaryRuntimeDeadlineUtc $invalid|Out-Null}}
Refuses {Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout 30m -OrdinaryRuntimeDeadlineUtc $finite|Out-Null}
$DisableAtomicRollback=$true;Refuses {Assert-HeldReportsRuntimeOperationBudget -OrdinaryRuntimeHelmTimeout 10m -OrdinaryRuntimeDeadlineUtc $finite|Out-Null};$DisableAtomicRollback=$false
Write-Output 'Actual ordinary deadline helper validates finite10m call and rejects expired, insufficient reserve, overlong and rollback-disabled windows.'
