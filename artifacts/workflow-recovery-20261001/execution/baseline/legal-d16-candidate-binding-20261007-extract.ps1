param([Parameter(Mandatory)][string]$RequestPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$RequestSha256,[switch]$Execute,[string]$ClosedGraphReceiptPath,[ValidatePattern('^[a-f0-9]{64}$')][string]$ClosedGraphReceiptSha256)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
if($PSVersionTable.PSVersion.ToString() -cne '7.6.5'){throw 'qualified_root_engine_required'}
if((Get-FileHash -LiteralPath $RequestPath).Hash.ToLowerInvariant() -cne $RequestSha256){throw 'request_pin_changed'}
$request=Get-Content -LiteralPath $RequestPath -Raw|ConvertFrom-Json
foreach($pin in @($request.extractor,$request.reusedHelper,$request.custody,$request.signing,$request.nativeOrigin,$request.beforeInventory)+@($request.sourcePins)){
 if((Get-FileHash -LiteralPath $pin.path).Hash.ToLowerInvariant() -cne $pin.sha256){throw 'source_or_native_custody_pin_changed'}
}
if($PSCommandPath -cne $request.extractor.path){throw 'exact_extractor_path_required'}
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($request.reusedHelper.path,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'reused_helper_parse_failed'}
foreach($name in @('Extract-Hash','Extract-WriteNew','Test-NeverStartedTimestamp','Assert-OwnedStoppedContainer','Compiled-Inventory','Extraction-Delta','Docker-Extraction')){
 $definition=$ast.Find({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true)
 if(-not $definition){throw 'reused_helper_function_missing'};. ([scriptblock]::Create($definition.Extent.Text))
}
function Assert-LegalStopped($Container,$Request,$ContainerId,$ImageId,$RequestHash){
 Assert-OwnedStoppedContainer $Container $Request $ContainerId $ImageId $RequestHash
 if(-not $Container.HostConfig.ReadonlyRootfs){throw 'readonly_rootfs_required_no_copy_or_cleanup_on_mismatch'}
}
$imageRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/legal-service@sha256:35feb9edf5822edf2f98b3aa076b990ec3e6a679bd90c4c4139acc40b48689ea'
if($request.imageRef -cne $imageRef -or $request.containerName -cne 'legal-d16-35feb-compiled-extract01' -or $request.owner -cne 'legal-d16-candidate-binding-20261007'){throw 'exact_candidate_owner_required'}
$sign=Get-Content -LiteralPath $request.signing.path -Raw|ConvertFrom-Json
if($sign.id -cne 'e8bf10b5-0905-41a3-9865-09536e857693' -or $sign.status -cne 'SUCCESS' -or $sign.substitutions._IMAGE_REF -cne $imageRef -or $sign.steps.Count -ne 14 -or @($sign.steps|Where-Object status -CNE 'SUCCESS').Count){throw 'native_signed_candidate_required'}
$custody=Get-Content -LiteralPath $request.custody.path -Raw|ConvertFrom-Json
foreach($pin in $custody.evidence){if((Extract-Hash $pin.path) -cne $pin.sha256){throw 'bounded_native_security_evidence_changed'}}
if($custody.candidate.imageRef -cne $imageRef -or $custody.candidate.proxyAddr -cne '2.0.8' -or $custody.candidate.criticalFindings -ne 0){throw 'exact_security_candidate_required'}
$expected=@('/app/dist|legal','/app/node_modules/@veyviz/contracts/dist|contracts','/app/node_modules/@veyviz/shared/dist|shared','/app/package.json|legal-package.json','/app/node_modules/@veyviz/contracts/package.json|contracts-package.json','/app/node_modules/@veyviz/shared/package.json|shared-package.json')
$actual=@($request.copies|ForEach-Object{"$($_.source)|$($_.destination)"})
if($actual.Count -ne $expected.Count -or ((@($actual|Sort-Object) -join "`n") -cne (@($expected|Sort-Object) -join "`n"))){throw 'exact_copy_paths_required'}
$output=[IO.Path]::GetFullPath('C:/secure/acceptance-legal-d16-35feb-compiled-20261007-extract01')
if(-not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($request.outputPath),$output) -or (Test-Path -LiteralPath $output)){throw 'exact_new_private_output_required'}
for($ancestor=[IO.DirectoryInfo]::new($output).Parent;$null -ne $ancestor;$ancestor=$ancestor.Parent){if($ancestor.Exists -and ($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'private_output_reparse_point_refused'}}
$before=Get-Content -LiteralPath $request.beforeInventory.path -Raw|ConvertFrom-Json
$current=Compiled-Inventory $request.comparisonRoots
if(($current|ConvertTo-Json -Depth 100 -Compress) -cne ($before.files|ConvertTo-Json -Depth 100 -Compress)){throw 'physical_primary_compiled_inventory_changed'}
if(-not $Execute){[pscustomobject]@{preparedOnly=$true;physicalFiles=$current.Count;candidateFilesPending=$true;DockerCalls=0;runtimeExecuted=$false}|ConvertTo-Json -Compress;return}
if(-not $ClosedGraphReceiptPath -or -not $ClosedGraphReceiptSha256 -or (Extract-Hash $ClosedGraphReceiptPath) -cne $ClosedGraphReceiptSha256){throw 'root_qualified_image06_closure_required'}
$closure=Get-Content -LiteralPath $ClosedGraphReceiptPath -Raw|ConvertFrom-Json
if($closure.kind -cnotlike 'actual-image06*root-qualified*closure' -or $closure.sessionId -ne 21636 -or -not $closure.allOwnedPidsClosed){throw 'exact_actual_image06_21636_owners_closed_required'}
$image=@((Docker-Extraction @('image','inspect',$imageRef))|ConvertFrom-Json)
if($image.Count -ne 1 -or $imageRef -cnotin $image[0].RepoDigests -or $image[0].Id -notmatch '^sha256:[a-f0-9]{64}$'){throw 'exact_local_candidate_required_no_pull'}
$imageId=$image[0].Id;$cid=$null;$null=New-Item -ItemType Directory -Path $output
$receipt=[ordered]@{kind='legal-d16-exact-stopped-container-extraction';imageRef=$imageRef;imageId=$imageId;requestSha256=$RequestSha256;closure=@{path=$ClosedGraphReceiptPath;sha256=$ClosedGraphReceiptSha256};completed=$false;containerStarts=0;imagePulls=0;runtimeExecuted=$false;actualExecutedHashes=@();aliasBound=$false;copied=@();cleanup=@()}
try{
 $cid=Docker-Extraction @('create','--pull=never','--read-only','--network=none','--name',$request.containerName,'--label',"veyviz.extraction-owner=$($request.owner)",'--label',"veyviz.extraction-request=$RequestSha256",'--entrypoint','/bin/false',$imageRef)
 if($cid -notmatch '^[a-f0-9]{64}$'){throw 'owned_ID_unknown_never_guess_cleanup'};$receipt.containerId=$cid
 Extract-WriteNew (Join-Path $output 'owned-container.json') @{id=$cid;imageId=$imageId;owner=$request.owner;requestSha256=$RequestSha256}
 foreach($copy in $request.copies){
  $container=@((Docker-Extraction @('inspect',$cid))|ConvertFrom-Json)[0];Assert-LegalStopped $container $request $cid $imageId $RequestSha256
  $receipt.isolation=@{state=$container.State;networkMode=$container.HostConfig.NetworkMode;readonlyRootfs=$container.HostConfig.ReadonlyRootfs;mounts=$container.Mounts;labels=$container.Config.Labels;portBindings=$container.HostConfig.PortBindings}
  $destination=Join-Path $output $copy.destination;if(Test-Path -LiteralPath $destination){throw 'fresh_copy_destination_required'}
  $null=Docker-Extraction @('cp','-L',"${cid}:$($copy.source)",$destination);$receipt.copied+=@{source=$copy.source;destination=$destination}
 }
 $after=Compiled-Inventory @($request.comparisonRoots|ForEach-Object{@{key=$_.key;path=(Join-Path $output $_.key)}})
 $delta=@(Extraction-Delta $before.files $after);$javascriptDelta=@($delta|Where-Object path -Match '\.(?:js|cjs|mjs)$')
 Extract-WriteNew (Join-Path $output 'compiled-image-inventory.json') @{imageRef=$imageRef;imageId=$imageId;physicalCandidateFiles=$after;actualExecutedHashes=@()}
 $packages=@();foreach($key in @('legal','contracts','shared')){$local=@($request.packagePins|Where-Object key -CEQ $key)[0];$candidate=Join-Path $output ($key+'-package.json');$packages+=@{key=$key;primarySHA256=$local.sha256;candidateSHA256=(Extract-Hash $candidate);rawEqual=($local.sha256 -ceq (Extract-Hash $candidate))}}
 Extract-WriteNew (Join-Path $output 'physical-primary-versus-candidate-delta.json') @{beforeInventory=$request.beforeInventory;delta=$delta;runtimeJavaScriptDelta=$javascriptDelta;packageDelta=$packages;allNativeJavaScriptRawEqual=($javascriptDelta.Count -eq 0);aliasBound=$false;bindingRequires='Explain every raw JavaScript/package delta and qualify dependencies before exact extracted hashes are bound; actual TCP/Mongo execution remains separate.'}
 if((Compiled-Inventory $request.comparisonRoots|ConvertTo-Json -Depth 100 -Compress) -cne ($before.files|ConvertTo-Json -Depth 100 -Compress)){throw 'primary_compiled_bytes_changed_during_extraction'}
 $receipt.physicalCandidateFiles=$after.Count;$receipt.rawJavaScriptDeltaCount=$javascriptDelta.Count;$receipt.completed=$true
}catch{$receipt.error=@{name=$_.Exception.GetType().Name;message=$_.Exception.Message};throw}
finally{
 if($cid){try{$container=@((Docker-Extraction @('inspect',$cid))|ConvertFrom-Json)[0];Assert-LegalStopped $container $request $cid $imageId $RequestSha256;$null=Docker-Extraction @('rm',$cid);$receipt.cleanup+=@{ownedId=$cid;removedWithoutForce=$true;neverStarted=$true}}catch{$receipt.completed=$false;$receipt.cleanup+=@{ownedId=$cid;removed=$false;error=$_.Exception.Message}}}
 Extract-WriteNew (Join-Path $output 'extraction-receipt.json') $receipt
}
if(-not $receipt.completed){throw 'extraction_or_owned_cleanup_incomplete'}
[pscustomobject]@{receiptPath=(Join-Path $output 'extraction-receipt.json');sha256=(Extract-Hash (Join-Path $output 'extraction-receipt.json'));runtimeExecuted=$false;aliasBound=$false}|ConvertTo-Json -Compress
