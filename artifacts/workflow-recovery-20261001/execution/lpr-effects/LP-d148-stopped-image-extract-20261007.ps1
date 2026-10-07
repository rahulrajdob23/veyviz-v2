$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$helper='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/gateway-signed-compiled-extract03-20261007.ps1'
if((Get-FileHash $helper).Hash.ToLowerInvariant() -cne 'f9acb54690c5517789156fdb948feaee34be0f7459fcd5e0e37e5b16b897f926'){throw 'existing_extractor_changed'}
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($helper,[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'existing_extractor_parse_failed'}
foreach($name in @('Extract-Hash','Extract-WriteNew','Test-NeverStartedTimestamp','Assert-OwnedStoppedContainer','Docker-Extraction')){$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true);if(-not $fn){throw 'existing_extractor_function_missing'};. ([scriptblock]::Create($fn.Extent.Text))}
$originPath='E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/full38-admission-after-history-fix-20261007-lpr-d148-build-describe01.json'
if((Extract-Hash $originPath) -cne '9dc64fbf056cf0a8d39b3bc5ff4b846b824432df0701d402f6905fc171453cb3'){throw 'native_origin_changed'}
$origin=Get-Content $originPath -Raw|ConvertFrom-Json
$imageRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/lpr-service@sha256:7320aeb8d89324a6db8611a876ac87df3c6ed8b8455f978e8095b0caefe99000'
if($origin.id -cne '1edca25d-16c4-4b8e-af1f-898adde0cc1b' -or $origin.status -cne 'SUCCESS' -or $origin.source.connectedRepository.revision -cne 'd148e5c8fd449c0a8f38e26d0b68541c28281135' -or @($origin.results.images).Count -ne 1 -or $origin.results.images[0].digest -cne $imageRef.Split('@')[1]){throw 'exact_native_LPR_origin_required'}
$output='C:/secure/acceptance-lpr-7320aeb8-compiled-20261007-extract01'
if(Test-Path -LiteralPath $output){throw 'fresh_private_output_required'}
for($p=[IO.DirectoryInfo]::new($output).Parent;$null -ne $p;$p=$p.Parent){if($p.Exists -and ($p.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'private_reparse_point_refused'}}
$image=@((Docker-Extraction @('image','inspect',$imageRef))|ConvertFrom-Json)
if($image.Count -ne 1 -or $imageRef -cnotin $image[0].RepoDigests){throw 'exact_cached_digest_required'}
$request=@{containerName='lpr-7320aeb8-compiled-extract01';owner='LP-d148-stopped-image-extract-20261007'}
$requestHash=Extract-Hash $PSCommandPath;$cid=$null;$copies=@('/app/dist|lpr','/app/node_modules/@veyviz/contracts/dist|contracts','/app/node_modules/@veyviz/shared/dist|shared','/app/package.json|lpr-package.json','/app/node_modules/@veyviz/contracts/package.json|contracts-package.json','/app/node_modules/@veyviz/shared/package.json|shared-package.json')
$null=New-Item -ItemType Directory -Path $output
$receipt=[ordered]@{kind='exact-LPR-d148-stopped-image-bytes';imageRef=$imageRef;imageId=$image[0].Id;originSHA256=(Extract-Hash $originPath);extractorSHA256=$requestHash;completed=$false;containerStarts=0;runtimeExecuted=$false;copied=@();containerRemoved=$false}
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
