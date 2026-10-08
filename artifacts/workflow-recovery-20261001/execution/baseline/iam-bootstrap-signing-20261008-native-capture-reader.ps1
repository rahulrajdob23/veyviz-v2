param([Parameter(Mandatory)][string]$RequestPath,[Parameter(Mandatory)][string]$RequestSha256,[string[]]$Keys,[string[]]$ExcludeKeys)
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
if((Get-FileHash -LiteralPath $RequestPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $RequestSha256){throw 'request_pin_changed'}
$request=Get-Content -LiteralPath $RequestPath -Raw|ConvertFrom-Json
if($request.PSObject.Properties.Name -contains 'noBuildListAllowed' -and $request.noBuildListAllowed -and @($request.jobs|Where-Object{-not $_.id}).Count){throw 'exact_native_ID_required_no_list_allowed'}
foreach($pin in @($request.map,$request.core,$request.wrapper,$request.componentLoader,$request.signingConfig,$request.priorAdmission)){if((Get-FileHash -LiteralPath $pin.path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $pin.sha256){throw 'readback_dependency_pin_changed'}}
if(-not $request.rootAuthorizedReadOnly -or $request.project -cne 'veyviz-staging'){throw 'readonly_staging_request_required'}
if(-not $env:GOOGLE_APPLICATION_CREDENTIALS){$env:GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json'}
if(-not $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE){$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS}
if($env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE -cne $env:GOOGLE_APPLICATION_CREDENTIALS){throw 'matching_inherited_credentials_required'}
$env:CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS='true'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($request.wrapper.path,[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'canonical_wrapper_parse_failed'}
$functions=@('Get-ValidatorHash','Write-ValidatorImmutable','Invoke-ValidatorRead')|ForEach-Object{ $name=$_;$f=@($ast.EndBlock.Statements|Where-Object{$_ -is [Management.Automation.Language.FunctionDefinitionAst] -and $_.Name -ceq $name});if($f.Count -ne 1){throw 'capture_function_not_unique'};$f[0].Extent.Text }
foreach($f in $functions){. ([scriptblock]::Create($f))}
$script:gcloudCommand=(Get-Command gcloud.ps1 -ErrorAction Stop).Source
$directory=Join-Path 'C:/secure' ('iam-bootstrap-signing-20261008-native-capture-'+[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')+'-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $directory
Write-ValidatorImmutable (Join-Path $directory 'consumed-request.json') $request
$null=Invoke-ValidatorRead @('projects','describe','veyviz-staging','--format=json') (Join-Path $directory 'authenticated-project.json')
$jobs=@($request.jobs|Where-Object{(-not $Keys -or $_.key -cin $Keys) -and (-not $ExcludeKeys -or $_.key -cnotin $ExcludeKeys)})
$results=$jobs|ForEach-Object -Parallel {
 $job=$_;$ErrorActionPreference='Stop';$functions=$using:functions;foreach($f in $functions){. ([scriptblock]::Create($f))};$script:gcloudCommand=$using:gcloudCommand;$dir=Join-Path $using:directory $job.key;$null=New-Item -ItemType Directory -Path $dir
 try{
  $id=$job.id
  if(-not $id){$listPath=Join-Path $dir 'exact-image-native-jobs.json';$list=@(Invoke-ValidatorRead @('builds','list','--project=veyviz-staging','--region=asia-south1',"--filter=substitutions._IMAGE_REF=$($job.imageRef)",'--limit=10','--format=json') $listPath);$exact=@($list|Where-Object{$_.substitutions._IMAGE_REF -ceq $job.imageRef -and $_.steps.Count -eq 14}|Sort-Object createTime -Descending);if($exact.Count -eq 0){throw 'no_existing_exact_image_signing_job'};$id=$exact[0].id}
  $buildPath=Join-Path $dir 'authenticated-signing-build.json';$build=Invoke-ValidatorRead @('builds','describe',$id,'--project=veyviz-staging','--region=asia-south1','--format=json') $buildPath
  if($build.substitutions._IMAGE_REF -cne $job.imageRef){throw 'native_exact_image_mismatch'}
  if($build.status -cne 'SUCCESS'){[pscustomobject]@{key=$job.key;id=$id;status=$build.status;buildPath=$buildPath;failedSteps=@($build.steps|Where-Object{$_.status -ceq 'FAILURE'}|Select-Object id,exitCode);componentProven=$false;blocker='native_signing_not_success';remoteWrites=0};return}
  $originPath=Join-Path $dir 'authenticated-origin-build.json';$null=Invoke-ValidatorRead @('builds','describe',$build.substitutions._ORIGIN_BUILD_ID,'--project=veyviz-staging','--region=asia-south1','--format=json') $originPath
  $objects=@()
  foreach($name in @('image-sbom.cdx.json','image-provenance.json','image-vulnerabilities.json')){
   $uri="gs://$($build.substitutions._EVIDENCE_BUCKET)/$($build.substitutions._EVIDENCE_PREFIX)/$name";$metadataPath=Join-Path $dir "$name.metadata.json";$contentPath=Join-Path $dir $name;$m=Invoke-ValidatorRead @('storage','objects','describe',$uri,'--format=json') $metadataPath
   if([string]$m.generation -notmatch '^\d+$' -or $m.bucket -cne $build.substitutions._EVIDENCE_BUCKET -or $m.name -cne "$($build.substitutions._EVIDENCE_PREFIX)/$name" -or -not $m.md5_hash){throw 'authenticated_object_generation_identity_mismatch'}
   $previous=$ErrorActionPreference;try{$ErrorActionPreference='Continue';$null=& $script:gcloudCommand storage cp "$uri#$($m.generation)" $contentPath --quiet 2> "$contentPath.stderr.txt";$code=$LASTEXITCODE}finally{$ErrorActionPreference=$previous}
   if($code -ne 0){throw 'generation_locked_download_failed'}
   $bytes=[IO.File]::ReadAllBytes($contentPath);$md5=[Convert]::ToBase64String([Security.Cryptography.MD5]::Create().ComputeHash($bytes));if($md5 -cne $m.md5_hash){throw 'generation_locked_download_MD5_mismatch'}
   $objects+=[pscustomobject]@{uri=$uri;generation=[string]$m.generation;md5=$md5;sha256=(Get-ValidatorHash $contentPath);metadataPath=$metadataPath;contentPath=$contentPath}
  }
  $capture=[ordered]@{key=$job.key;requestedImageRef=$job.imageRef;expectedOriginBuildId=$job.expectedOriginBuildId;buildPath=$buildPath;originPath=$originPath;projectPath=(Join-Path $using:directory 'authenticated-project.json');objects=$objects;requestPath=$using:RequestPath}
  Write-ValidatorImmutable (Join-Path $dir 'component.request.json') $capture
  [pscustomobject]@{key=$job.key;id=$id;status=$build.status;componentRequest=(Join-Path $dir 'component.request.json');buildPath=$buildPath;capturedObjects=3;componentProven=$false;blocker='canonical_component_validation_pending';remoteWrites=0}
 }catch{[pscustomobject]@{key=$job.key;id=$job.id;status='READBACK_BLOCKED';componentProven=$false;blocker=$_.Exception.Message;directory=$dir;remoteWrites=0}}
} -ThrottleLimit 2
Write-ValidatorImmutable (Join-Path $directory 'capture-results.json') @($results)
Write-Output (([ordered]@{directory=$directory;keys=@($results).Count;results=@($results);newCloudJobs=0;remoteWrites=0;componentOnly=$true;releaseAdmitted=$false})|ConvertTo-Json -Depth 8 -Compress)
