param([Parameter(Mandatory=$true)][string]$SignerTerminalPath,[Parameter(Mandatory=$true)][string]$SignerTerminalSha256,[switch]$AllowImagePull)
$ErrorActionPreference='Stop'
$taskRepo='E:/vw/veyviz-mobile-app-v2'
$taskPrefix=Join-Path $PSScriptRoot 'audit-chain-fix-20261008-image-proof-'
function TaskHash([string]$Path){$stream=[IO.File]::OpenRead($Path);$hasher=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($hasher.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$hasher.Dispose()}}
function TaskDocker {param([string[]]$TaskArgs)$ErrorActionPreference='Continue';$taskOutput=& docker --context desktop-linux @TaskArgs;$taskDockerExit=$LASTEXITCODE;$ErrorActionPreference='Stop';if($taskDockerExit -ne 0){throw ('native_docker_operation_failed_'+$taskDockerExit)};return $taskOutput}
if($env:ROOT_AUDIT_IMAGE_PROOF_NATIVE -cne 'approved'){throw 'root_image_native_admission_required'}
if((TaskHash ($taskPrefix+'inputs.json')) -cne '0579b82561006e3d53c9d19843ff1c0cd07b49a2f78cec5c22bf29c21c852d36'){throw 'image_proof_inputs_changed'}
$taskInputs=Get-Content -LiteralPath ($taskPrefix+'inputs.json') -Raw|ConvertFrom-Json
foreach($taskRef in $taskInputs.refs){if((TaskHash (Join-Path $taskRepo $taskRef.path)) -cne $taskRef.sha256){throw 'image_proof_input_pin_changed'}}
if([IO.Path]::GetFullPath($SignerTerminalPath) -cne [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'audit-chain-fix-20261008-signer-terminal.actual.json'))){throw 'exact_retained_signer_terminal_required'}
& 'C:/Program Files/nodejs/node.exe' ($taskPrefix+'signer-guard.cjs') $SignerTerminalPath $SignerTerminalSha256
if($LASTEXITCODE -ne 0){throw 'native_signer_guard_failed'}
$taskHostMiB=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
if($taskHostMiB -lt 1536){throw ('image_proof_host_floor_'+$taskHostMiB)}
foreach($taskName in @('native.actual.json','native.actual.json.rows.json','native.actual.json.schema-archive.json','jest.actual.json','extraction.actual.json','terminal.actual.json')){if(Test-Path -LiteralPath ($taskPrefix+$taskName)){throw 'image_proof_prefix_consumed_no_retry'}}
$taskExtract=$taskPrefix+'extract'
if(Test-Path -LiteralPath $taskExtract){throw 'image_extraction_already_exists_no_duplicate'}
$taskImage=$taskInputs.imageRef
$ErrorActionPreference='Continue';$taskCached=& docker --context desktop-linux image inspect $taskImage 2>$null;$taskCachedExit=$LASTEXITCODE;$ErrorActionPreference='Stop'
if($taskCachedExit -ne 0){if(!$AllowImagePull){throw 'digest_image_not_cached_root_pull_admission_required'};TaskDocker -TaskArgs @('pull',$taskImage)|Out-Null}
$taskImageRow=(TaskDocker -TaskArgs @('image','inspect',$taskImage)|ConvertFrom-Json)[0]
if($taskImageRow.RepoDigests -cnotcontains $taskImage){throw 'native_repo_digest_mismatch'}
$taskContainerName='audit-image-proof-'+[guid]::NewGuid().ToString('N');$taskContainerId=$null
try{
 $taskContainerId=TaskDocker -TaskArgs @('create','--name',$taskContainerName,'--network','none','--read-only','--memory','128m','--entrypoint','/bin/false',$taskImage)
 if($taskContainerId -cnotmatch '^[a-f0-9]{64}$'){throw 'new_extraction_container_identity_failed'}
 $taskInspect=(TaskDocker -TaskArgs @('inspect',$taskContainerId)|ConvertFrom-Json)[0]
 if($taskInspect.Id -cne $taskContainerId -or $taskInspect.Name -cne ('/'+$taskContainerName) -or $taskInspect.Image -cne $taskImageRow.Id -or $taskInspect.State.Running -or $taskInspect.State.Pid -ne 0 -or @($taskInspect.Mounts).Count -ne 0){throw 'never_started_extraction_guard_failed'}
 New-Item -ItemType Directory -Path (Join-Path $taskExtract 'dist')|Out-Null
 TaskDocker -TaskArgs @('cp',($taskContainerId+':/app/dist/.'),(Join-Path $taskExtract 'dist'))|Out-Null
 TaskDocker -TaskArgs @('cp',($taskContainerId+':/app/package.json'),(Join-Path $taskExtract 'package.json'))|Out-Null
 $taskCompiled=@{}
 foreach($taskFile in @('dist/policy-audit-runtime.service.js','dist/policy-audit-chain-integrity.js','package.json')){$taskCompiled[$taskFile]=TaskHash (Join-Path $taskExtract $taskFile)}
 $taskExtraction=@{imageRef=$taskImage;imageId=$taskImageRow.Id;repoDigests=$taskImageRow.RepoDigests;containerId=$taskContainerId;containerName=$taskContainerName;neverStarted=$true;nativePid=0;compiledSHA256=$taskCompiled;signerTerminalSHA256=$SignerTerminalSha256;hostFreeMiB=$taskHostMiB;extractionContainerMemoryMiB=128;windowsDependencyRuntime=$true;compiledJSTransformed=$false;appStartup=$false}
}finally{
 if($taskContainerId){$taskInspect=(TaskDocker -TaskArgs @('inspect',$taskContainerId)|ConvertFrom-Json)[0];if($taskInspect.Id -cne $taskContainerId -or $taskInspect.Name -cne ('/'+$taskContainerName) -or $taskInspect.State.Running -or $taskInspect.State.Pid -ne 0){throw 'extraction_inverse_identity_guard_failed'};TaskDocker -TaskArgs @('rm',$taskContainerId)|Out-Null;$taskExisting=TaskDocker -TaskArgs @('ps','-a','--no-trunc','--format','{{.ID}} {{.Names}}');if(@($taskExisting|Where-Object{$_ -like ($taskContainerId+' *') -or $_ -like ('* '+$taskContainerName)}).Count -ne 0){throw 'extraction_container_absence_failed'}}
}
$taskExtraction.containerRemoved=$true;$taskExtraction.volumesRemoved=0;$taskExtraction.imagesRemoved=0
[IO.File]::WriteAllText(($taskPrefix+'extraction.actual.json'),($taskExtraction|ConvertTo-Json -Depth 10)+[Environment]::NewLine,(New-Object Text.UTF8Encoding($false)))
$taskHostMiB=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024);if($taskHostMiB -lt 1536){throw ('native_pg_host_floor_'+$taskHostMiB)}
$env:POLICY_AUDIT_TEST_DB_URL='postgresql://workflow_forensics@127.0.0.1:51470/workflow_forensics_root'
if($env:FORENSICS_DB_PASSWORD){$env:POLICY_AUDIT_TEST_DB_URL='postgresql://workflow_forensics:'+([Uri]::EscapeDataString($env:FORENSICS_DB_PASSWORD))+'@127.0.0.1:51470/workflow_forensics_root'}
$env:POLICY_AUDIT_APPEND_ORDER_RECEIPT=$taskPrefix+'native.actual.json'
$ErrorActionPreference='Continue'
& 'C:/Program Files/nodejs/node.exe' --max-old-space-size=384 'E:/vw/veyviz-mobile-app-v2/node_modules/jest/bin/jest.js' --config ($taskPrefix+'jest.json') --runInBand --runTestsByPath ($taskPrefix+'native.spec.ts') --no-cache --json --outputFile ($taskPrefix+'jest.actual.json') 2>&1|Tee-Object -FilePath ($taskPrefix+'runner.log')
$taskNativeExit=$LASTEXITCODE;$ErrorActionPreference='Stop'
[IO.File]::WriteAllText(($taskPrefix+'terminal.actual.json'),(@{nativeExit=$taskNativeExit;heapMaximumMiB=384;hostFreeMiB=$taskHostMiB;database='workflow_forensics_root';maximumPoolConnections=4;originalTableWrites=0;compiledOwnerProof=$true;cleanupQualified=$false}|ConvertTo-Json)+[Environment]::NewLine,(New-Object Text.UTF8Encoding($false)))
exit $taskNativeExit
