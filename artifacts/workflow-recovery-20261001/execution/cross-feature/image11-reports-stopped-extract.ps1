$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$helper='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/gateway-signed-compiled-extract03-20261007.ps1'
function Image11-Hash([string]$Path){$stream=[IO.File]::OpenRead($Path);$hash=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($hash.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$hash.Dispose()}}
if((Image11-Hash $helper) -cne 'f9acb54690c5517789156fdb948feaee34be0f7459fcd5e0e37e5b16b897f926'){throw 'existing_extractor_changed'}
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($helper,[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'existing_extractor_parse_failed'}
foreach($name in @('Extract-WriteNew','Test-NeverStartedTimestamp','Assert-OwnedStoppedContainer','Docker-Extraction')){$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true);if(-not $fn){throw 'existing_extractor_function_missing'};. ([scriptblock]::Create($fn.Extent.Text))}
function Extract-Hash([string]$Path){return (Image11-Hash $Path)}
$originPath='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/Web-Reports-onebuild-20261007-native-capture-20261007T085716315Z-7f4be4fd04d84a21afd90ee1258bd468/reports-service/authenticated-origin-build.json'
if((Extract-Hash $originPath) -cne 'fe6bb0b9490b85e9c2385b31bdd1bc2ce0d2fbebed6c36fd83e5ff533d5de658'){throw 'native_origin_changed'}
$origin=Get-Content $originPath -Raw|ConvertFrom-Json
$imageRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:15b7d69368c1f40aec89164d05f9a057744d18a3551ec67160001ccca35d51b4'
if($origin.id -cne '0998dd3c-ed22-47c8-9ae0-f5aeee9d7bdb' -or $origin.status -cne 'SUCCESS' -or $origin.source.connectedRepository.revision -cne '42bde70332d7cf44d6a8b80dcdbe2a944c1de106' -or @($origin.results.images).Count -ne 2 -or @($origin.results.images | Where-Object {$_.name -clike '*reports-service:*' -and $_.digest -ceq $imageRef.Split('@')[1]}).Count -ne 1){throw 'exact_native_Reports_origin_required'}
$output='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/cross-feature/image11-reports-native-extract'
if(Test-Path -LiteralPath $output){throw 'fresh_private_output_required'}
for($p=[IO.DirectoryInfo]::new($output).Parent;$null -ne $p;$p=$p.Parent){if($p.Exists -and ($p.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'private_reparse_point_refused'}}
$image=@((Docker-Extraction @('image','inspect',$imageRef))|ConvertFrom-Json)
if($image.Count -ne 1 -or $imageRef -cnotin $image[0].RepoDigests){throw 'exact_cached_digest_required'}
$request=@{containerName='image11-reports-15b7d693-extract01';owner='image11-reports-stopped-extract-20261007'}
$requestHash=Extract-Hash $PSCommandPath;$cid=$null;$copies=@('/app/dist|reports','/app/package.json|reports-package.json')
$null=New-Item -ItemType Directory -Path $output
$receipt=[ordered]@{kind='exact-Reports-42bd-stopped-image-bytes';imageRef=$imageRef;imageId=$image[0].Id;originSHA256=(Extract-Hash $originPath);extractorSHA256=$requestHash;completed=$false;containerStarts=0;runtimeExecuted=$false;copied=@();containerRemoved=$false}
try{
 $cid=Docker-Extraction @('create','--pull=never','--read-only','--network=none','--name',$request.containerName,'--label',"veyviz.extraction-owner=$($request.owner)",'--label',"veyviz.extraction-request=$requestHash",'--entrypoint','/bin/false',$imageRef)
 Extract-WriteNew (Join-Path $output 'owned-container.json') @{id=$cid;imageId=$image[0].Id;request=$request;requestHash=$requestHash}
 foreach($copy in $copies){$c=@((Docker-Extraction @('inspect',$cid))|ConvertFrom-Json)[0];Assert-OwnedStoppedContainer $c $request $cid $image[0].Id $requestHash;if(-not $c.HostConfig.ReadonlyRootfs){throw 'readonly_rootfs_required'};$parts=$copy.Split('|');$null=Docker-Extraction @('cp',"${cid}:$($parts[0])",(Join-Path $output $parts[1]));$receipt.copied+=@{source=$parts[0];destination=$parts[1]}}
 $receipt.files=@(Get-ChildItem -LiteralPath $output -Recurse -File|Where-Object Name -ne 'owned-container.json'|ForEach-Object{if($_.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'copied_reparse_point_refused'};@{path=[IO.Path]::GetRelativePath($output,$_.FullName).Replace([char]92,[char]47);sha256=(Extract-Hash $_.FullName);bytes=$_.Length}})
 $receipt.completed=$true
}finally{
 if($cid){$c=@((Docker-Extraction @('inspect',$cid))|ConvertFrom-Json)[0];Assert-OwnedStoppedContainer $c $request $cid $image[0].Id $requestHash;$null=Docker-Extraction @('rm',$cid);$remaining=Docker-Extraction @('ps','-a','--filter',"id=$cid",'--format','{{.ID}}');if($remaining){throw 'owned_container_still_present'};$receipt.containerRemoved=$true}
 Extract-WriteNew (Join-Path $output 'extraction-receipt.json') $receipt
}
if(-not $receipt.completed -or -not $receipt.containerRemoved){throw 'extraction_incomplete'}
[pscustomobject]@{receiptPath=(Join-Path $output 'extraction-receipt.json');sha256=(Extract-Hash (Join-Path $output 'extraction-receipt.json'));files=$receipt.files.Count;runtimeExecuted=$false;containerStarts=0;containerRemoved=$true}|ConvertTo-Json -Compress
