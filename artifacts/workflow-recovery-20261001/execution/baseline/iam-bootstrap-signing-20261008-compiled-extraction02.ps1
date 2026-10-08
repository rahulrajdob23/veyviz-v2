[CmdletBinding()]
param([Parameter(Mandatory)][string]$SecurityProofPath,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$SecurityProofSHA256,[Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{64}$')][string]$ReviewedCommandSHA256,[switch]$AllowImagePull)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$prefix=Join-Path $PSScriptRoot 'iam-bootstrap-signing-20261008-compiled-'
$image='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/iam-service@sha256:1fa2ad3d9a8793644aa431a7624ae962cd140487cec8b023310fcee9eaaac644'
function Hash([string]$p){(Get-FileHash -LiteralPath $p).Hash.ToLowerInvariant()}
function NewJson([string]$p,$v){$s=[IO.File]::Open($p,[IO.FileMode]::CreateNew);try{$b=[Text.UTF8Encoding]::new($false).GetBytes(($v|ConvertTo-Json -Depth 20)+"`n");$s.Write($b,0,$b.Length)}finally{$s.Dispose()}}
function TaskDocker([string[]]$Arguments){$previous=$ErrorActionPreference;try{$ErrorActionPreference='Continue';$out=@(& docker.exe --context desktop-linux @Arguments);$code=$LASTEXITCODE}finally{$ErrorActionPreference=$previous};if($code -ne 0){throw 'native_docker_operation_failed_no_prune_or_service_repair'};return ($out -join "`n").Trim()}
function FreshRam{$m=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024);if($m -lt 1536){throw 'fresh_RAM_below_1536MiB'};return $m}
function AssertSecurity($proof){
 if($proof.valid -ne $true -or $proof.componentOnly -ne $true -or $proof.jobId -cne '02230c21-c636-404f-815c-4e9f6f2f9d61' -or $proof.imageRef -cne $image -or $proof.originBuildId -cne 'f01d0efd-5d11-4854-80ec-ff26410d17dc' -or $proof.sourceCommit -cne 'e26c058cff96ffa6c74691eee7a5e996a2860471' -or $proof.signerReleaseConfigDigest -cne 'sha256:8326f25b40c51c4b6c1402e6689f57d9a8aa7886372fa8a7d5306635535bb5da' -or $proof.exact14NativeStepsAndCurrentSigningYamlPassed -ne $true -or $proof.nativeKmsAndAttestationVerificationsAtBuildTime -ne $true -or $proof.security.criticalActive -ne 0 -or $proof.security.maximumDatabaseAgeNanoseconds -ne 432000000000000 -or [DateTimeOffset]::Parse($proof.security.expiresAt) -le [DateTimeOffset]::UtcNow){throw 'genuine_fresh_terminal_security_proof_required'}
 if(@($proof.objects).Count -ne 3){throw 'three_generation_locked_security_objects_required'}
 foreach($o in $proof.objects){if($o.generation -notmatch '^\d+$' -or (Hash $o.content.path) -cne $o.content.sha256 -or (Hash $o.metadata.path) -cne $o.metadata.sha256){throw 'generation_locked_custody_changed'}}
}
if($env:ROOT_IAM_COMPILED_EXTRACTION -cne 'approved' -or (Hash $PSCommandPath) -cne $ReviewedCommandSHA256){throw 'ROOT_exact_command_and_local_heavy_lease_admission_required'}
if((Hash $SecurityProofPath) -cne $SecurityProofSHA256){throw 'security_proof_pin_changed'}
$proof=Get-Content -LiteralPath $SecurityProofPath -Raw|ConvertFrom-Json
AssertSecurity $proof
if(Test-Path -LiteralPath ($prefix+'extraction.actual.json')){throw 'immutable_extraction_attempt_consumed'}
$extract=$prefix+'extract'
if(Test-Path -LiteralPath $extract){throw 'immutable_extraction_directory_occupied_no_retry'}
$ram=FreshRam
$disk=Get-PSDrive -Name ([IO.Path]::GetPathRoot($PSScriptRoot).Substring(0,1))
if($disk.Free -lt 3GB){throw 'insufficient_disk_stop_no_Docker_prune'}
if((TaskDocker -Arguments @('context','inspect','desktop-linux','--format','{{.Name}}')) -cne 'desktop-linux'){throw 'explicit_native_Docker_context_required'}
$beforeRaw=TaskDocker -Arguments @('ps','-a','--no-trunc','--format','{{json .}}')
$before=@(if($beforeRaw){$beforeRaw.Split("`n")|ForEach-Object{$_|ConvertFrom-Json}})
$beforeSessions=@(Get-CimInstance Win32_Process|Where-Object{$_.ProcessId -eq 6772}|Select-Object ProcessId,CreationDate,Name)
New-Item -ItemType Directory -Path $extract -ErrorAction Stop|Out-Null
NewJson ($prefix+'protection-before.actual.json') @{containers=@($before|Select-Object ID,Names,State,Image);metro6772=$beforeSessions;hostFreeMiB=$ram;diskFreeBytes=$disk.Free;leaseAdmitted=$true;commandSHA256=$ReviewedCommandSHA256;securityProofSHA256=$SecurityProofSHA256}
$previous=$ErrorActionPreference;try{$ErrorActionPreference='Continue';$null=& docker.exe --context desktop-linux image inspect $image 2>$null;$cached=$LASTEXITCODE -eq 0}finally{$ErrorActionPreference=$previous}
if(-not $cached){if(-not $AllowImagePull){throw 'exact_digest_absent_explicit_pull_admission_required'};$null=FreshRam;AssertSecurity $proof;TaskDocker -Arguments @('pull',$image)|Out-Null}
$imageRow=@((TaskDocker -Arguments @('image','inspect',$image))|ConvertFrom-Json)[0]
if($imageRow.RepoDigests -cnotcontains $image){throw 'native_exact_signed_RepoDigest_required'}
if((Get-PSDrive -Name $disk.Name).Free -lt [math]::Max(3GB,2*[double]$imageRow.Size+256MB)){throw 'insufficient_disk_for_bounded_copy_stop_no_prune'}
$null=FreshRam
$name='iam-bootstrap-compiled-proof-'+[Guid]::NewGuid().ToString('N');$container=$null;$inverseQualified=$false
try{
 $container=TaskDocker -Arguments @('create','--name',$name,'--network','none','--read-only','--memory','128m','--entrypoint','/bin/false',$image)
 if($container -notmatch '^[a-f0-9]{64}$'){throw 'exact_new_container_ID_required'}
 $c=@((TaskDocker -Arguments @('inspect',$container))|ConvertFrom-Json)[0]
 if($c.Id -cne $container -or $c.Name -cne ('/'+$name) -or $c.Image -cne $imageRow.Id -or $c.State.Running -or $c.State.Pid -ne 0 -or @($c.Mounts).Count -ne 0 -or $c.HostConfig.NetworkMode -cne 'none' -or $c.HostConfig.ReadonlyRootfs -ne $true -or $c.HostConfig.Memory -ne 128MB){throw 'never_started_bounded_container_protection_required'}
 $files=@('dist/operator-realm-bootstrap.module.js','dist/tenant-client-reconcile.main.js','dist/domain/iam.service.js','dist/clients/topology-camera-references.client.js','package.json');$hashes=@{}
 foreach($f in $files){$destination=Join-Path $extract $f;$parent=Split-Path $destination -Parent;if(-not(Test-Path -LiteralPath $parent)){New-Item -ItemType Directory -Path $parent|Out-Null};TaskDocker -Arguments @('cp',($container+':/app/'+$f),$destination)|Out-Null;$hashes[$f]=Hash $destination}
 NewJson ($prefix+'copied-files.actual.json') @{imageRef=$image;imageId=$imageRow.Id;RepoDigests=$imageRow.RepoDigests;containerId=$container;containerName=$name;neverStarted=$true;nativePid=0;compiledSHA256=$hashes;compiledJSExecuted=$false;applicationContextStarted=$false;filesCopied=5}
}finally{
 if($container){$c=@((TaskDocker -Arguments @('inspect',$container))|ConvertFrom-Json)[0];if($c.Id -cne $container -or $c.Name -cne ('/'+$name) -or $c.State.Running -or $c.State.Pid -ne 0 -or @($c.Mounts).Count -ne 0){throw 'owned_extraction_inverse_identity_or_state_failed'};TaskDocker -Arguments @('rm',$container)|Out-Null;$afterRaw=TaskDocker -Arguments @('ps','-a','--no-trunc','--format','{{json .}}');$after=@(if($afterRaw){$afterRaw.Split("`n")|ForEach-Object{$_|ConvertFrom-Json}});if(@($after|Where-Object{$_.ID -ceq $container -or $_.Names -ceq $name}).Count){throw 'owned_extraction_container_absence_failed'};foreach($original in $before){$match=@($after|Where-Object{$_.ID -ceq $original.ID});if($match.Count -ne 1 -or $match[0].Names -cne $original.Names -or $match[0].State -cne $original.State -or $match[0].Image -cne $original.Image){throw 'original_container_protection_changed'}};$afterSessions=@(Get-CimInstance Win32_Process|Where-Object{$_.ProcessId -eq 6772}|Select-Object ProcessId,CreationDate,Name);if(($beforeSessions|ConvertTo-Json -Compress) -cne ($afterSessions|ConvertTo-Json -Compress)){throw 'existing_Metro_session_protection_changed'};$inverseQualified=$true}
}
NewJson ($prefix+'extraction.actual.json') @{imageRef=$image;imageId=$imageRow.Id;containerId=$container;containerName=$name;neverStarted=$true;containerRemoved=$inverseQualified;originalContainersPreserved=$inverseQualified;metroSessionPreserved=$true;volumesRemoved=0;imagesRemoved=0;imagePulled=(-not $cached);compiledFiles=5;copiedFileReceiptSHA256=(Hash ($prefix+'copied-files.actual.json'));securityProofSHA256=$SecurityProofSHA256;hostFreeMiB=$ram;databaseWrites=0;contextsStarted=0;runtimeWrites=0;compiledQualificationPending=$true;acceptance=$false}
@{extracted=$true;imageRef=$image;files=5;neverStarted=$true;inverseQualified=$inverseQualified;receipt=($prefix+'extraction.actual.json');sha256=(Hash ($prefix+'extraction.actual.json'));compiledQualificationPending=$true}|ConvertTo-Json -Compress
