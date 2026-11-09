import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import test from 'node:test';

const controller=path.resolve('tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1');
const quote=value=>`'${value.replaceAll("'","''")}'`;
function powershell(functions,body){
  const program=`$ErrorActionPreference='Stop';Set-StrictMode -Version 2
$tokens=$null;$errors=$null;$ast=[System.Management.Automation.Language.Parser]::ParseFile(${quote(controller)},[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'controller parse failed'}
foreach($name in @(${functions.map(quote).join(',')})){
  $definition=$ast.Find({param($node)$node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true)
  if(-not $definition){throw ('missing actual function '+$name)}
  . ([scriptblock]::Create($definition.Extent.Text))
}
${body}`;
  const result=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command',program],{encoding:'utf8',maxBuffer:8*1024*1024});
  assert.equal(result.status,0,result.stdout+'\n'+result.stderr+'\n'+String(result.error??''));
}

test('initial signing parameter admission refuses mixed authority before dispatch',()=>powershell([],`
$guard=$ast.Find({param($node)$node -is [System.Management.Automation.Language.IfStatementAst] -and $node.Clauses[0].Item1.Extent.Text -ceq '$InitialSigningOriginsPath -or $InitialSigningOriginsSha256'},$true)
if(-not $guard){throw 'actual initial admission guard missing'}
function Check-Case($changes){
  foreach($parameter in $ast.ParamBlock.Parameters){Set-Variable -Name $parameter.Name.VariablePath.UserPath -Value '' -Scope Local}
  $selectedPhases=@('Signing');$EnvironmentName='veyviz-staging';$project='veyviz-staging';$region='asia-south1'
  $cluster='veyviz-staging-gke-asia-south1';$namespace='veyviz-staging';$release='veyviz-staging'
  $InitialSigningOriginsPath='packet.json';$InitialSigningOriginsSha256='a'*64
  foreach($key in $changes.Keys){Set-Variable -Name $key -Value $changes[$key] -Scope Local}
  . ([scriptblock]::Create($guard.Extent.Text))
}
Check-Case @{}
foreach($change in @(
  @{InitialSigningOriginsSha256=''},@{InitialSigningOriginsSha256='sha256:'+('a'*64)},@{InitialSigningOriginsPath=''},
  @{selectedPhases=@('Builds')},@{selectedPhases=@('Signing','Runtime')},@{project='wrong-target'},
  @{SkipImageSigning=$true},@{SigningContinuationPath='other.json'},@{SigningContinuationSha256='a'*64},
  @{RuntimeIterationSha256='a'*64},@{IncrementalBuilds=$true},@{RetainedDerivedSupportPath='other.json'},
  @{AllowOrchestratorOnlyResume=$true},@{AllowInfrastructureOnlyResume=$true},@{PreserveAdminRuntime=$true},
  @{RuntimeValuesPath='other.yaml'},@{UseGitArchiveSource=$true}
)){$refused=$false;try{Check-Case $change}catch{$refused=$true};if(-not $refused){throw 'mixed initial signing authority admitted'}}
`));

test('actual published-source guard limits the admin identity to initial Signing and existing deployment phases',()=>powershell(['Assert-CurrentCloudBuildPublishedSource'],`
$project='veyviz-staging';$region='asia-south1';$gcloudCommand='gcloud'
$env:PROJECT_ID='veyviz-staging';$env:BUILD_ID='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
$commit='b'*40
$admin='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com'
$builder='projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'
$script:metadata=@{id=$env:BUILD_ID;name=('projects/687844045024/locations/asia-south1/builds/'+$env:BUILD_ID);status='WORKING';serviceAccount=$admin;source=@{connectedRepository=@{repository='projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';revision=$commit}}}
function Get-NativeValue{param($Stage,$FilePath,$Arguments)if($FilePath -cne 'gcloud' -or $Arguments[2] -cne $env:BUILD_ID){throw 'native owner identity lost'};$script:metadata|ConvertTo-Json -Depth 8}
Assert-CurrentCloudBuildPublishedSource -Commit $commit -DeploymentPhases @('Signing') -InitialSigning
Assert-CurrentCloudBuildPublishedSource -Commit $commit -DeploymentPhases @('Runtime')
foreach($phases in @(@('Signing'),@('Builds'),@('Signing','Runtime'))){
  $refused=$false;try{Assert-CurrentCloudBuildPublishedSource -Commit $commit -DeploymentPhases $phases}catch{$refused=$true}
  if(-not $refused){throw 'admin identity escaped its admitted phase'}
}
$metadata.serviceAccount=$builder
Assert-CurrentCloudBuildPublishedSource -Commit $commit -DeploymentPhases @('Signing')
$refused=$false;try{Assert-CurrentCloudBuildPublishedSource -Commit $commit -DeploymentPhases @('Signing') -InitialSigning}catch{$refused=$true}
if(-not $refused){throw 'initial Signing accepted the wrong owner'}
$metadata.serviceAccount=$admin;$metadata.source.connectedRepository.revision='c'*40
$refused=$false;try{Assert-CurrentCloudBuildPublishedSource -Commit $commit -DeploymentPhases @('Signing') -InitialSigning}catch{$refused=$true}
if(-not $refused){throw 'changed native source admitted'}
`));

test('fresh initial signing cannot reuse an existing run or submission identity',()=>powershell(['Initialize-ReleaseRun'],`
$directory=Join-Path ([IO.Path]::GetTempPath()) ('initial-signing-existing-'+[guid]::NewGuid());New-Item -ItemType Directory $directory|Out-Null
try{
  $preview=$false;$runManifestPath=Join-Path $directory 'release-run.json';'{}'|Set-Content $runManifestPath
  function Get-SourceProvenance{@{commit=('a'*40)}}
  function Get-ReleaseConfigSnapshot{@{digest=('sha256:'+('b'*64))}}
  function Restore-RetainedDerivedSelection{throw 'restore must not run for a fresh-signing collision'}
  function Update-ReleaseRunManifest{throw 'existing run must not be overwritten'}
  $refused=$false;try{Initialize-ReleaseRun -InitialSigning}catch{if($_.Exception.Message -notlike 'Initial signing requires a fresh RunId*'){throw};$refused=$true}
  if(-not $refused -or (Get-Content $runManifestPath -Raw).Trim() -cne '{}'){throw 'existing run was reused'}
}finally{Remove-Item -LiteralPath $directory -Recurse -Force}
`));

test('initial import uses the plain packet hash and restores canonical merged evidence without invented substitutions',()=>powershell(
  ['Initialize-InitialSigningOrigins','Restore-InitialSigningOriginsSelection','Get-SigningContinuationHash','Get-Sha256Digest'],`
$directory=Join-Path ([IO.Path]::GetTempPath()) ('initial-signing-import-'+[guid]::NewGuid());New-Item -ItemType Directory $directory|Out-Null
try{
  $preview=$false;$artifactDir=$directory;$repoRoot=${quote(path.dirname(path.dirname(path.dirname(controller))))}
  $runManifestPath=Join-Path $directory 'release-run.json';$initialSigningSelectionRelativePath='initial-signing-inputs/initial-signing-selection.json'
  $RunId='unit-initial-signing';$project='veyviz-staging';$region='asia-south1';$registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz'
  $SkipImageSigning=$false;$RuntimeIterationPath='';$script:checks=0;$script:sourceProvenance=@{commit=('a'*40)};$script:releaseConfigSnapshot=@{digest=('sha256:'+('b'*64))}
  $InitialSigningOriginsPath=Join-Path $directory 'packet.json';'{}'|Set-Content $InitialSigningOriginsPath
  $InitialSigningOriginsSha256=Get-SigningContinuationHash $InitialSigningOriginsPath
  function Assert-Artifact{param($Path,$Description)if(-not(Test-Path -LiteralPath $Path)){throw $Description}}
  function Get-SourceProvenance{param([switch]$RequirePushed,[switch]$InitialSigning)
    if(-not $RequirePushed -or -not $InitialSigning){throw 'source guard lost'}
    @{commit=('a'*40);remoteUrl='https://github.com/accumenbridge/veyviz-mobile-app-v2.git';clean=$true;pushedReachable=$true}}
  function Get-NativeValue{param($Stage,$FilePath,$Arguments)
    if($Stage -cne 'Signing' -or $FilePath -cne 'node' -or $Arguments -notcontains '--initial-signing'){throw 'wrong import dispatch'}
    $child=Join-Path $artifactDir 'initial-signing-inputs';New-Item -ItemType Directory $child|Out-Null
    $selection=[ordered]@{kind='initial-signing-origins-v1';runId=$RunId;project=$project;region=$region;registry=$registry;sourceRevision=('a'*40);releaseConfigDigest=('sha256:'+('b'*64));fallbackSourceRevision=('c'*40)}
    foreach($item in @(@('firstPartyBuild','cloudbuild-first-party.json'),@('externalBuild','cloudbuild-external.json'),@('mirroredEvidence','external-image-evidence.json'),@('effectiveEvidence','external-image-evidence-derived.json'))){
      $file=Join-Path $child $item[1]
      @{schemaVersion=1;evidenceType='merged-native-images';imageOrigins=@{};results=@{images=@()}}|ConvertTo-Json -Depth 8|Set-Content $file
      $selection[$item[0]]=@{path=$file;sha256=(Get-FileHash $file -Algorithm SHA256).Hash.ToLowerInvariant()}
    }
    $file=Join-Path $child 'initial-signing-selection.json';$selection|ConvertTo-Json -Depth 12|Set-Content $file
    @{selection=$file}|ConvertTo-Json
  }
  function Update-ReleaseRunManifest{
    @{source=$script:sourceProvenance;config=$script:releaseConfigSnapshot;artifacts=@(@{path=$initialSigningSelectionRelativePath;sha256=$script:retainedDerivedSelectionPin.sha256})}|ConvertTo-Json -Depth 12|Set-Content $runManifestPath
  }
  function Invoke-NativeCommand{param($Stage,$FilePath,$Arguments)
    if($FilePath -cne 'node' -or $Arguments -notcontains '--check-selection'){throw 'unexpected submission during import'};$script:checks++}
  Initialize-InitialSigningOrigins
  if($script:checks -ne 1 -or $script:initialSigningFallbackSourceRevision -cne ('c'*40)){throw 'merged native fallback was lost'}
  if(-not $script:sourceProvenance.pushedReachable -or -not $script:executorProvenance.pushedReachable){throw 'fresh source guard was not recorded'}
  if($script:externalEvidencePath -cne (Join-Path $directory 'initial-signing-inputs/external-image-evidence-derived.json')){throw 'effective inputs not restored'}
  $InitialSigningOriginsSha256='d'*64;$refused=$false;try{Initialize-InitialSigningOrigins}catch{if($_.Exception.Message -cne 'Initial signing admission pin changed.'){throw};$refused=$true}
  if(-not $refused -or $script:checks -ne 1){throw 'tampered packet reached admission'}
}finally{Remove-Item -LiteralPath $directory -Recurse -Force}
`));

test('actual Signing phase dispatch uses validated native fallback and ordinary security inputs',()=>powershell([],`
$switch=$ast.Find({param($node)$node -is [System.Management.Automation.Language.SwitchStatementAst] -and $node.Condition.Extent.Text -ceq '$currentPhase'},$true)
$clause=@($switch.Clauses|Where-Object{$_.Item1.Extent.Text -ceq "'Signing'"});if($clause.Count -ne 1){throw 'actual Signing dispatch missing'}
$preview=$false;$InitialSigningOriginsPath='packet.json';$project='veyviz-staging';$releaseServiceAccountId='veyviz-staging-release-build';$releaseEvidenceBucket='veyviz-staging-release-evidence';$terraformDir='fixture-backend'
$script:sourceProvenance=@{commit=('a'*40);remoteUrl='https://github.com/accumenbridge/veyviz-mobile-app-v2.git'};$script:releaseConfigSnapshot=@{digest=('sha256:'+('b'*64))};$script:imports=0;$script:signings=0
function Initialize-InitialSigningOrigins{$script:imports++;$script:initialSigningFallbackSourceRevision='c'*40}
function Get-NativeValue{param($Stage,$FilePath,$Arguments)
  if($FilePath -cne 'terraform'){throw 'unexpected build submission'}
  if($Arguments[-1] -ceq 'cloud_build_release_service_account_resource'){return 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'}
  if($Arguments[-1] -ceq 'cloud_build_release_evidence_bucket'){return 'veyviz-staging-release-evidence'};throw 'unexpected Terraform read'}
function Invoke-ReleaseImageSigning{param($SourceRevision,$SourceUri,$ReleaseServiceAccount,$ReleaseConfigDigest,$EvidenceBucket,[switch]$InitialOriginSigning)
  if($SourceRevision -cne ('c'*40) -or $ReleaseConfigDigest -cne ('sha256:'+('b'*64)) -or -not $InitialOriginSigning){throw 'ordinary signing origin/context binding lost'};$script:signings++}
. ([scriptblock]::Create((@($clause[0].Item2.Statements | ForEach-Object { $_.Extent.Text }) -join [Environment]::NewLine)))
if($script:imports -ne 1 -or $script:signings -ne 1){throw 'initial signing did not use the existing signing function'}
`));

for(const initial of [true,false])test(`ordinary signing retains all 38 records with ${initial?'one-child':'legacy five-child'} scheduling`,()=>powershell(['Invoke-ReleaseImageSigning'],`
$directory=Join-Path ([IO.Path]::GetTempPath()) ('initial-signing-fanout-'+[guid]::NewGuid());New-Item -ItemType Directory $directory|Out-Null
try{
  $SigningContinuationPath='';$preview=$false;$repoRoot='fixture-repo';$terraformDir='fixture-backend';$project='veyviz-staging';$region='asia-south1';$RunId='unit-signing';$gcloudCommand='gcloud'
  $firstPartyBuildPath='first-party.json';$externalBuildPath='external.json';$externalEvidencePath='effective.json';$signingManifestPath=Join-Path $directory 'manifest.json';$signingEvidenceDir=Join-Path $directory 'evidence';$signingSummaryPath=Join-Path $directory 'summary.json'
  $script:submitted=0;$script:active=0;$script:maximum=0
  function Invoke-NativeCommand{param($Stage,$FilePath,$Arguments)
    if($FilePath -cne 'node'){throw 'unexpected build action'}
    $records=@(0..37|ForEach-Object{@{key=('image'+$_);imageRef=('asia-south1-docker.pkg.dev/veyviz-staging/veyviz/image'+$_+'@sha256:'+('a'*64));sourceRevision=('b'*40);originBuildId='11111111-1111-4111-8111-111111111111';classification='first-party';mirroredSource='NONE'}})
    @{records=$records}|ConvertTo-Json -Depth 8|Set-Content $signingManifestPath}
  function Resolve-RecordSourceRevision{param($RunSourceRevision,$Record)return $Record.sourceRevision}
  function Get-NativeValue{param($Stage,$FilePath,$Arguments)
    if($FilePath -ceq 'terraform'){return 'gcpkms://projects/veyviz-staging/locations/asia-south1/keyRings/unit/cryptoKeys/unit'}
    if($Arguments[0] -cne 'builds' -or $Arguments[1] -cne 'describe'){throw 'unexpected owner read'};$script:active--;return 'SUCCESS'}
  function Invoke-NativeCapture{param($Stage,$FilePath,$Arguments,$OutputPath,$DisplayArguments)
    if($Arguments[0] -ceq 'builds' -and $Arguments[1] -ceq 'submit'){
      if(-not(@($Arguments|Where-Object{$_ -like '--config=*cloudbuild.sign-image.yaml'}).Count -eq 1)){throw 'image build was submitted'}
      $script:submitted++;$script:active++;$script:maximum=[Math]::Max($script:maximum,$script:active);@{id=[guid]::NewGuid().ToString()}|ConvertTo-Json|Set-Content $OutputPath
    }else{@{status='SUCCESS';generation='1'}|ConvertTo-Json|Set-Content $OutputPath}}
  function Start-Sleep{param($Seconds)}
  Invoke-ReleaseImageSigning -SourceRevision ('c'*40) -SourceUri 'https://github.com/accumenbridge/veyviz-mobile-app-v2.git' -ReleaseServiceAccount 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com' -ReleaseConfigDigest ('sha256:'+('d'*64)) -EvidenceBucket 'veyviz-staging-release-evidence' -InitialOriginSigning:$${initial}
  $summary=Get-Content $signingSummaryPath -Raw|ConvertFrom-Json
  if($script:submitted -ne 38 -or @($summary).Count -ne 38 -or $script:active -ne 0 -or $script:maximum -ne ${initial?1:5}){throw 'ordinary signing inventory/scheduler changed'}
}finally{Remove-Item -LiteralPath $directory -Recurse -Force}
`));
