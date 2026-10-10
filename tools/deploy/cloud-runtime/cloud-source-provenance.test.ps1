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
$project='veyviz-staging';$region='asia-south1';$gcloudCommand='gcloud';$preview=$false;$repoRoot='/workspace'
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
Write-Output 'Actual canonical Cloud published-source guard passed exact source and wrong repository/revision/account/project/region/build/status/tampered-tree refusals.'
