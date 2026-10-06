$ErrorActionPreference='Stop'
Set-StrictMode -Version 2.0
$root='C:\Users\rahul\.codex\worktrees\customer-native-signin\veyviz-mobile-app-v2'
$main=Join-Path $root 'tools\deploy\invoke-veyviz-product-greenfield-deploy.ps1'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($main,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'canonical_parser_failed'}
foreach($file in @('tools\deploy\signing-validator-authenticated-20261006.ps1')) {
  $t=$null;$e=$null;[void][Management.Automation.Language.Parser]::ParseFile((Join-Path $root $file),[ref]$t,[ref]$e)
  if($e.Count){throw 'wrapper_parser_failed'}
}
$ifs=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.IfStatementAst]},$true))
$route=@($ifs|Where-Object{$_.Extent.Text.StartsWith('if ($DerivedSupportImages -or')})
if($route.Count -ne 1){throw 'derived_route_not_unique'}
$negative=@()
foreach($case in @('valid','All','single-image','missing-baseline-hash','incremental','first-party-selection','signing-continuation')) {
  $Phase=@('Builds');$DerivedSupportImages='tailscale-operator,tailscale-proxy';$DerivedSupportBaselinePath='pinned';$DerivedSupportBaselineSha256='a'*64;$IncrementalBuilds=$false;$ExpectedBuildImages='';$SigningContinuationPath=''
  switch($case){'All'{$Phase=@('All')};'single-image'{$DerivedSupportImages='tailscale-proxy'};'missing-baseline-hash'{$DerivedSupportBaselineSha256=''};'incremental'{$IncrementalBuilds=$true};'first-party-selection'{$ExpectedBuildImages='web'};'signing-continuation'{$SigningContinuationPath='pinned'}}
  $refused=$false;try{Invoke-Expression $route[0].Extent.Text}catch{$refused=$true}
  if(($case -ceq 'valid' -and $refused) -or ($case -cne 'valid' -and -not $refused)){throw "route_case_failed_$case"}
  if($refused){$negative+=$case}
}
$branch=@($ifs|Where-Object{$_.Clauses.Count -eq 1 -and $_.Clauses[0].Item1.Extent.Text -ceq '$DerivedSupportImages' -and $_.Clauses[0].Item2.Extent.Text.Contains('Two derived support digests captured.')})
if($branch.Count -ne 1){throw 'derived_build_branch_not_unique'}
$fixture=Join-Path $PSScriptRoot ('tailscale-derived-route-offline-'+[Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($fixture)
[IO.File]::WriteAllText((Join-Path $fixture 'original-first-party.json'),'offline-control-fixture')
[IO.File]::WriteAllText((Join-Path $fixture 'original-external.json'),'offline-control-fixture')
$derivedBaseline=[pscustomobject]@{firstPartyBuild=[pscustomobject]@{path=(Join-Path $fixture 'original-first-party.json')};externalBuild=[pscustomobject]@{path=(Join-Path $fixture 'original-external.json')};externalEvidence=[pscustomobject]@{path='pinned-original-external-evidence'}}
$repoRoot=$root;$artifactDir=$fixture;$currentPhase='Builds';$project='veyviz-staging';$region='asia-south1';$registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz'
$sourceRevision='a'*40;$gcloudCommand='NOT_EXECUTED';$releaseServiceAccount='projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com'
$firstPartySource='projects/veyviz-staging/locations/asia-south1/connections/review/repositories/veyviz-mobile-app-v2';$firstPartySourceArguments=@("--revision=$sourceRevision")
$firstPartySubstitutions="_REGISTRY=$registry,_TAG=review,_RELEASE_SERVICE_ACCOUNT=$releaseServiceAccount,_SOURCE_REVISION=$sourceRevision,_RELEASE_CONFIG_DIGEST=sha256:$('b'*64)"
$script:releaseConfigSnapshot=[pscustomobject]@{digest=('sha256:'+'b'*64)}
$firstPartyBuildPath=Join-Path $fixture 'effective-first-party.json';$externalBuildPath=Join-Path $fixture 'effective-external.json';$externalEvidencePath=Join-Path $fixture 'effective-external-evidence.json';$signingManifestPath=Join-Path $fixture 'effective-signing-manifest.json'
$script:captures=@();$script:commands=@()
function Invoke-NativeCapture {param($Stage,$FilePath,$Arguments,$OutputPath)$script:captures+=,[pscustomobject]@{stage=$Stage;args=$Arguments;output=$OutputPath}}
function Invoke-NativeCommand {param($Stage,$FilePath,$Arguments)$script:commands+=,[pscustomobject]@{stage=$Stage;args=$Arguments}}
$extracted=[scriptblock]::Create($branch[0].Clauses[0].Item2.Extent.Text.Trim().TrimStart('{').TrimEnd('}'))
switch('derived'){ 'derived' { & $extracted } }
if($captures.Count -ne 1 -or $commands.Count -ne 2){throw 'derived_branch_fanout_changed'}
if($captures[0].args -contains '--no-source' -or $captures[0].args -notcontains $firstPartySource -or $captures[0].args -notcontains "--revision=$sourceRevision"){throw 'derived_build_lost_exact_source'}
if(-not @($captures[0].args|Where-Object{$_ -ceq "--config=$(Join-Path $root 'cloudbuild.tailscale-derived.yaml')"}).Count){throw 'wrong_derived_config'}
if(-not $commands[0].args.Contains((Join-Path $root 'tools\deploy\merge-derived-support-evidence.mjs')) -or -not $commands[1].args.Contains((Join-Path $root 'tools\deploy\generate-image-signing-manifest.mjs'))){throw 'unexpected_derived_postbuild_command'}
if([IO.File]::ReadAllText($firstPartyBuildPath) -cne [IO.File]::ReadAllText($derivedBaseline.firstPartyBuild.path) -or [IO.File]::ReadAllText($externalBuildPath) -cne [IO.File]::ReadAllText($derivedBaseline.externalBuild.path)){throw 'original_build_bytes_not_preserved'}
$source=[IO.File]::ReadAllText($main)
if(-not $source.Contains("if (`$selectedPhases -contains 'Builds' -and -not `$DerivedSupportImages) {")){throw 'derived_web_preflight_not_excluded'}
if($source.IndexOf('if ($DerivedSupportImages) {', $source.IndexOf("    'Builds' {")) -gt $source.IndexOf('$imageBuildSet = Get-ImageBuildSet -SourceRevision')){throw 'derived_route_reached_first_party_planner'}
$result=[ordered]@{passed=$true;canonicalParserErrors=0;wrapperParserErrors=0;executedActualDerivedBranchWithMockedNativeCalls=$true;mockedCapturesOnly=$true;negativeRouteCases=$negative;sourcefulSubmissionCount=1;declaredImageOutputCount=2;postbuildCommandCount=2;originalBuildBytesPreserved=$true;firstPartyPlannerNotReached=$true;localWebPreflightExcluded=$true;actualCloudSubmissions=0;storageMutations=0;deploys=0}
. (Join-Path $PSScriptRoot 'signing-continuation-functions-FINAL02-20261006.ps1')
Write-SigningContinuationImmutable (Join-Path $PSScriptRoot 'tailscale-derived-native-route-check-result-20261006.json') $result
$result|ConvertTo-Json -Depth 5 -Compress
