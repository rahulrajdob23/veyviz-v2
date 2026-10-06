param([Parameter(Mandatory)][string]$RequestPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$RequestSha256,[switch]$Execute)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
function Extract-Hash($Path){(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}
function Extract-WriteNew($Path,$Value){$stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew);try{$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Value|ConvertTo-Json -Depth 100)+"`n");$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}}
function Assert-ExtractionRoot($OutputPath){
 $expected=[IO.Path]::GetFullPath('C:/secure/acceptance-gateway-e675-compiled-20261007-extract03')
 if(-not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($OutputPath),$expected) -or (Test-Path -LiteralPath $expected)){throw 'exact_new_secure_output_required'}
 for($ancestor=[IO.DirectoryInfo]::new($expected).Parent;$null -ne $ancestor;$ancestor=$ancestor.Parent){if($ancestor.Exists -and ($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'secure_output_ancestor_reparse_point_refused'}}
}
function Test-NeverStartedTimestamp($Timestamp){
 if($Timestamp -is [DateTime]){return $Timestamp.Ticks -eq 0}
 if($Timestamp -is [DateTimeOffset]){return $Timestamp.UtcTicks -eq 0}
 return $false
}
function Assert-OwnedStoppedContainer($Container,$Request,[string]$ContainerId,[string]$ImageId,[string]$RequestHash){
 if($ContainerId -notmatch '^[a-f0-9]{64}$' -or $Container.Id -cne $ContainerId -or $Container.Image -cne $ImageId -or $Container.Name -cne ('/'+$Request.containerName) -or $Container.Config.Labels.'veyviz.extraction-owner' -cne $Request.owner -or $Container.Config.Labels.'veyviz.extraction-request' -cne $RequestHash -or $Container.State.Status -cne 'created' -or $Container.State.Running -or -not (Test-NeverStartedTimestamp $Container.State.StartedAt) -or $Container.RestartCount -ne 0 -or $Container.HostConfig.NetworkMode -cne 'none' -or @($Container.Mounts).Count -ne 0 -or ($Container.HostConfig.PortBindings -and @($Container.HostConfig.PortBindings.PSObject.Properties).Count)){throw 'exact_owned_never_started_container_required_no_cleanup_on_mismatch'}
}
function Assert-ExtractionCopies($Copies){
 $expected=@('/app/dist|gateway','/app/node_modules/@veyviz/contracts/dist|contracts','/app/node_modules/@veyviz/shared/dist|shared','/app/node_modules/@veyviz/internal-rpc/dist|internal-rpc','/app/package.json|app-package.json','/app/node_modules/@veyviz/contracts/package.json|contracts-package.json','/app/node_modules/@veyviz/shared/package.json|shared-package.json','/app/node_modules/@veyviz/internal-rpc/package.json|internal-rpc-package.json')
 $actual=@($Copies|ForEach-Object{"$($_.source)|$($_.destination)"})
 if($actual.Count -ne $expected.Count -or (@($actual|Sort-Object) -join "`n") -cne (@($expected|Sort-Object) -join "`n")){throw 'exact_native_compiled_copy_paths_required'}
}
function Compiled-Inventory($Mappings){
 $files=@();foreach($mapping in $Mappings){$base=[IO.Path]::GetFullPath($mapping.path);if(-not (Test-Path -LiteralPath $base -PathType Container)){throw 'compiled_distribution_missing'};foreach($entry in Get-ChildItem -LiteralPath $base -Recurse -Force){if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'compiled_distribution_reparse_point_refused'};if(-not $entry.PSIsContainer){$relative=[IO.Path]::GetRelativePath($base,$entry.FullName).Replace([char]92,[char]47);if($relative.StartsWith('../')){throw 'compiled_distribution_escape_refused'};$files+=[pscustomobject]@{key=$mapping.key;path=$relative;sha256=(Extract-Hash $entry.FullName);bytes=$entry.Length}}}}
 return @($files|Sort-Object key,path)
}
function Extraction-Delta($Before,$After){$delta=@();foreach($key in @(@($Before|ForEach-Object{"$($_.key)/$($_.path)"})+@($After|ForEach-Object{"$($_.key)/$($_.path)"})|Sort-Object -Unique)){$old=@($Before|Where-Object{"$($_.key)/$($_.path)" -ceq $key});$new=@($After|Where-Object{"$($_.key)/$($_.path)" -ceq $key});if($old.Count -gt 1 -or $new.Count -gt 1){throw 'duplicate_compiled_inventory_identity'};if($old.Count -eq 0 -or $new.Count -eq 0 -or $old[0].sha256 -cne $new[0].sha256){$delta+=[pscustomobject]@{path=$key;kind=$(if($old.Count -eq 0){'added'}elseif($new.Count -eq 0){'removed'}else{'changed'});beforeSHA256=$(if($old.Count){$old[0].sha256}else{$null});imageSHA256=$(if($new.Count){$new[0].sha256}else{$null})}}};return $delta}
function Docker-Extraction([string[]]$Arguments){$output=@(& docker.exe --context desktop-linux @Arguments);if($LASTEXITCODE -ne 0){throw 'native_Docker_extraction_failed_no_start_or_retry'};return ($output -join "`n").Trim()}
if((Extract-Hash $RequestPath) -cne $RequestSha256){throw 'extraction_request_pin_changed'}
$request=Get-Content -LiteralPath $RequestPath -Raw|ConvertFrom-Json
Assert-ExtractionCopies $request.copies
if($request.containerName -cne 'gateway-e675-compiled-extract03' -or $request.owner -cne 'signed-gateway-compiled-extraction-20261007' -or (Extract-Hash $PSCommandPath) -cne $request.extractor.sha256){throw 'exact_extractor_owner_name_required'}
foreach($pin in @($request.securityProof,$request.nativeOrigin,$request.compiledDtoProof,$request.dockerfile,$request.beforeInventory,$request.extractor)){if((Extract-Hash $pin.path) -cne $pin.sha256){throw 'extraction_custody_pin_changed'}}
$proof=Get-Content -LiteralPath $request.securityProof.path -Raw|ConvertFrom-Json
if(-not $proof.valid -or $proof.jobId -cne '066725f6-532a-4241-a4b6-96249f99e857' -or $proof.imageRef -cne $request.imageRef -or $proof.imageRef -cne 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway@sha256:e6751a73b3a8576fcc36d992448d097cdd1c031bdda710061387d276886aca1f' -or $proof.originBuildId -cne '56524590-0edf-4b1c-882c-6e5bb19df1e1' -or $proof.sourceCommit -cne 'c0724751e5d71525a975236b94ef3068bd161ffc' -or $proof.releaseConfigDigest -cne 'sha256:75b740ec6e93b94f499a929eaf6cb649d2ba5cf12bfa5bd8e4b1e2167339ecf6' -or [DateTimeOffset]::Parse($proof.security.expiresAt) -le [DateTimeOffset]::UtcNow){throw 'exact_fresh_signed_Gateway_binding_required'}
$before=Get-Content -LiteralPath $request.beforeInventory.path -Raw|ConvertFrom-Json
$current=Compiled-Inventory $request.comparisonRoots
if(($current|ConvertTo-Json -Depth 100 -Compress) -cne ($before.files|ConvertTo-Json -Depth 100 -Compress)){throw 'restored_compiled_inventory_changed_before_extraction'}
Assert-ExtractionRoot $request.outputPath
if(-not $Execute){[pscustomobject]@{preparedOnly=$true;image=$request.imageRef;outputPath=$request.outputPath;restoredFiles=$current.Count;DockerCalls=0;containerStarts=0;localDistWrites=0;compiledImageDeltaPending=$true}|ConvertTo-Json -Compress;return}
$null=New-Item -ItemType Directory -Path $request.outputPath
$receipt=[ordered]@{kind='signed-Gateway-stopped-container-compiled-extraction';requestSha256=$RequestSha256;imageRef=$request.imageRef;nativeBuildId=$proof.originBuildId;signingBuildId=$proof.jobId;sourceCommit=$proof.sourceCommit;releaseConfigDigest=$proof.releaseConfigDigest;securityProof=$request.securityProof;startedAt=[DateTime]::UtcNow.ToString('o');completed=$false;containerStarts=0;imagePulls=0;localDistWrites=0;copied=@();cleanup=@();runtimeAuthorized=$false;overlayRebound=$false};$cid=$null;$imageId=$null
try{
 $image=@((Docker-Extraction @('image','inspect',$request.imageRef))|ConvertFrom-Json);if($image.Count -ne 1 -or $image[0].Id -notmatch '^sha256:[a-f0-9]{64}$' -or $request.imageRef -cnotin $image[0].RepoDigests){throw 'exact_already_local_digest_required_no_pull'};$imageId=$image[0].Id;$receipt.localImageId=$imageId
 $cid=Docker-Extraction @('create','--pull=never','--network=none','--name',$request.containerName,'--label',"veyviz.extraction-owner=$($request.owner)",'--label',"veyviz.extraction-request=$RequestSha256",'--entrypoint','/bin/false',$request.imageRef);if($cid -notmatch '^[a-f0-9]{64}$'){throw 'native_created_ID_unavailable_never_guess_cleanup'};$receipt.containerId=$cid;Extract-WriteNew (Join-Path $request.outputPath 'owned-container.json') @{id=$cid;imageId=$imageId;owner=$request.owner;requestSha256=$RequestSha256}
 foreach($copy in $request.copies){$container=@((Docker-Extraction @('inspect',$cid))|ConvertFrom-Json)[0];Assert-OwnedStoppedContainer $container $request $cid $imageId $RequestSha256;$destination=Join-Path $request.outputPath $copy.destination;if(Test-Path -LiteralPath $destination){throw 'fresh_extraction_copy_destination_required'};$null=Docker-Extraction @('cp','-L',"${cid}:$($copy.source)",$destination);$receipt.copied+=@{source=$copy.source;destination=$destination}}
 $after=Compiled-Inventory @($request.comparisonRoots|ForEach-Object{@{key=$_.key;path=(Join-Path $request.outputPath $_.key)}})
 $dto=@($after|Where-Object{$_.key -ceq 'gateway' -and $_.path -ceq 'dto/lpr.dto.js'});if($dto.Count -ne 1 -or $dto[0].sha256 -cne '0084bf9f4ddf56c7589735afabc7e0caad00806d39ea22bcb3a77a3d762a9995'){throw 'actual_signed_image_DTO_component_binding_changed'}
 $delta=Extraction-Delta $before.files $after
 Extract-WriteNew (Join-Path $request.outputPath 'compiled-image-inventory.json') @{imageRef=$request.imageRef;files=$after;nativeBuildId=$proof.originBuildId;signingBuildId=$proof.jobId}
 Extract-WriteNew (Join-Path $request.outputPath 'restored-versus-image-delta.json') @{beforeInventory=$request.beforeInventory;imageFiles=$after.Count;delta=$delta;changedCount=@($delta|Where-Object kind -CEQ 'changed').Count;addedCount=@($delta|Where-Object kind -CEQ 'added').Count;removedCount=@($delta|Where-Object kind -CEQ 'removed').Count;localDistWrites=0;overlayRebound=$false}
 $receipt.imageFiles=$after.Count;$receipt.deltaCount=$delta.Count;$receipt.completed=$true
}catch{$receipt.error=@{name=$_.Exception.GetType().Name;message=$_.Exception.Message};throw}
finally{
 if($cid -and $imageId){try{$container=@((Docker-Extraction @('inspect',$cid))|ConvertFrom-Json)[0];Assert-OwnedStoppedContainer $container $request $cid $imageId $RequestSha256;$null=Docker-Extraction @('rm',$cid);$receipt.cleanup+=@{sameExactOwnedId=$cid;removedWithoutForce=$true;neverStarted=$true}}catch{$receipt.completed=$false;$receipt.cleanup+=@{sameExactOwnedId=$cid;removed=$false;guardError=$_.Exception.Message}}}
 $receipt.endedAt=[DateTime]::UtcNow.ToString('o');Extract-WriteNew (Join-Path $request.outputPath 'extraction-receipt.json') $receipt
}
if(-not $receipt.completed){throw 'extraction_or_owned_cleanup_incomplete'}
[pscustomobject]@{receiptPath=(Join-Path $request.outputPath 'extraction-receipt.json');receiptSha256=(Extract-Hash (Join-Path $request.outputPath 'extraction-receipt.json'));imageFiles=$receipt.imageFiles;deltaCount=$receipt.deltaCount;containerStarts=0;imagePulls=0;localDistWrites=0;overlayRebound=$false}|ConvertTo-Json -Compress
