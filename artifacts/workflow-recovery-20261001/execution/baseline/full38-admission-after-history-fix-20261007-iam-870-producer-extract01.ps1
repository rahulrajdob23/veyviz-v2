$ErrorActionPreference='Stop'
Import-Module Microsoft.PowerShell.Utility
$taskEngine='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe'
if($PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN' -or -not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName),[IO.Path]::GetFullPath($taskEngine))){throw 'reviewed native engine required'}
$taskStem=Join-Path $PSScriptRoot 'full38-admission-after-history-fix-20261007-'
$taskOut=$taskStem+'iam-870-producer-extract01.json'
$taskPrivate='C:/secure/acceptance-iam-cb84767e-20261007-producer-extract01'
if((Test-Path -LiteralPath $taskOut) -or (Test-Path -LiteralPath $taskPrivate)){throw 'fresh extraction paths required; never replay'}
$taskProofPath=$taskStem+'iam-870-native-security-component01.json'
if((Get-FileHash -LiteralPath $taskProofPath).Hash.ToLowerInvariant() -cne '2eb562674df080d6b5bc50da19b8237b8cd9057f3e2c3e6176849be3a280e6c5'){throw 'actual final IAM proof pin changed'}
$taskProof=Get-Content -Raw -LiteralPath $taskProofPath|ConvertFrom-Json
$taskImage='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/iam-service@sha256:cb84767e400f4b40093d7ad4809becf0c91899e3c7ef71a606f809f44833ed30'
if(-not $taskProof.valid -or -not $taskProof.exact14NativeStepsAndCurrentSigningYamlPassed -or $taskProof.imageRef -cne $taskImage -or $taskProof.security.criticalActive -ne 0 -or [DateTimeOffset]::Parse($taskProof.security.expiresAt) -le [DateTimeOffset]::UtcNow){throw 'qualified current IAM image required'}
$taskReuse=Join-Path $PSScriptRoot 'gateway-signed-compiled-extract03-20261007.ps1'
if((Get-FileHash -LiteralPath $taskReuse).Hash.ToLowerInvariant() -cne 'f9acb54690c5517789156fdb948feaee34be0f7459fcd5e0e37e5b16b897f926'){throw 'existing extraction custody helper changed'}
$taskTokens=$null;$taskErrors=$null;$taskAst=[Management.Automation.Language.Parser]::ParseFile($taskReuse,[ref]$taskTokens,[ref]$taskErrors)
if(@($taskErrors).Count){throw 'native helper parse refused'}
foreach($name in @('Test-NeverStartedTimestamp','Assert-OwnedStoppedContainer')){$definition=$taskAst.Find({param($node)$node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true);if(-not $definition){throw 'existing native custody function missing'};. ([scriptblock]::Create($definition.Extent.Text))}
$taskRequest=[pscustomobject]@{containerName='iam-cb84767e-producer-extract01';owner='iam-signed-producer-qualification-20261007'}
$taskHash=(Get-FileHash -LiteralPath $PSCommandPath).Hash.ToLowerInvariant()
$taskDisk=@(Get-PSDrive -Name C,E|ForEach-Object{@{drive=$_.Name;freeBytes=$_.Free}})
if(@($taskDisk|Where-Object{$_.freeBytes -lt 4GB}).Count){throw 'physical storage preflight refused before Docker'}
$null=New-Item -ItemType Directory -Path $taskPrivate
$taskReceipt=[ordered]@{kind='actual-signed-IAM-three-producer-modules-stopped-extraction';startedUtc=[DateTime]::UtcNow.ToString('o');completed=$false;scriptSHA256=$taskHash;imageRef=$taskImage;sourceCommit='870cd5bf5a05a77c23a130f42edde2c62bcd5f67';originBuildId=$taskProof.originBuildId;signingBuildId=$taskProof.jobId;authenticatedProof=@{path=$taskProofPath;sha256='2eb562674df080d6b5bc50da19b8237b8cd9057f3e2c3e6176849be3a280e6c5'};diskBefore=$taskDisk;containerStarts=0;imagePulls=0;cloudJobs=0;scans=0;ownerOrAuthExecutions=0;clusterWrites=0;copied=@();cleanup=@()}
$taskNativeNumber=0
function Invoke-DockerPrivate([string[]]$Arguments){
 $script:taskNativeNumber++
 $start=[Diagnostics.ProcessStartInfo]::new();$start.FileName=(Get-Command docker.exe).Source;$start.UseShellExecute=$false;$start.CreateNoWindow=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
 foreach($arg in @('--context','desktop-linux')+$Arguments){$start.ArgumentList.Add($arg)}
 $process=[Diagnostics.Process]::new();$process.StartInfo=$start;$null=$process.Start();$readOut=$process.StandardOutput.ReadToEndAsync();$readErr=$process.StandardError.ReadToEndAsync();$process.WaitForExit()
 $stdout=$readOut.GetAwaiter().GetResult();$stderr=$readErr.GetAwaiter().GetResult()
 [IO.File]::WriteAllText((Join-Path $taskPrivate ('native-'+$taskNativeNumber+'-stdout.txt')),$stdout,[Text.UTF8Encoding]::new($false));[IO.File]::WriteAllText((Join-Path $taskPrivate ('native-'+$taskNativeNumber+'-stderr.txt')),$stderr,[Text.UTF8Encoding]::new($false))
 return [pscustomobject]@{code=$process.ExitCode;text=$stdout.Trim()}
}
function Assert-ExactPrivateStopped($Container){
 Assert-OwnedStoppedContainer $Container $taskRequest $taskCid $taskImageId $taskHash
 if(-not $Container.HostConfig.ReadonlyRootfs -or $Container.HostConfig.Memory -ne 134217728 -or $Container.HostConfig.NanoCpus -ne 250000000){throw 'native read-only bounded container required'}
}
$taskCid=$null;$taskImageId=$null
$taskEnvNames=@('GOOGLE_APPLICATION_CREDENTIALS','CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE');$taskPriorEnv=@{}
foreach($name in $taskEnvNames){$taskPriorEnv[$name]=[Environment]::GetEnvironmentVariable($name,'Process');[Environment]::SetEnvironmentVariable($name,'C:/secure/veyviz-staging-terraform-sa.json','Process')}
try{
 $inspect=Invoke-DockerPrivate @('image','inspect',$taskImage)
 if($inspect.code -ne 0){
  # One native pull only if the exact image is absent. Never retry native/storage failures.
  $nativeError=Get-Content -Raw -LiteralPath (Join-Path $taskPrivate ('native-'+$taskNativeNumber+'-stderr.txt'))
  if($nativeError -notmatch 'No such image'){throw 'native inspect failed; preserve failure without pull'}
  $taskReceipt.imagePulls=1;$pull=Invoke-DockerPrivate @('pull',$taskImage);if($pull.code -ne 0){throw 'one native pull failed; no retry'}
  $inspect=Invoke-DockerPrivate @('image','inspect',$taskImage);if($inspect.code -ne 0){throw 'post-pull exact image unavailable'}
 }
 $image=@($inspect.text|ConvertFrom-Json);if($image.Count -ne 1 -or $taskImage -cnotin $image[0].RepoDigests -or $image[0].Id -notmatch '^sha256:[a-f0-9]{64}$'){throw 'actual immutable native image mismatch'}
 $taskImageId=$image[0].Id;$taskReceipt.nativeImageId=$taskImageId
 $create=Invoke-DockerPrivate @('create','--pull=never','--read-only','--memory=128m','--cpus=0.25','--network=none','--name',$taskRequest.containerName,'--label',"veyviz.extraction-owner=$($taskRequest.owner)",'--label',"veyviz.extraction-request=$taskHash",'--entrypoint','/bin/false',$taskImage)
 if($create.code -ne 0 -or $create.text -notmatch '^[a-f0-9]{64}$'){throw 'created exact owned ID unavailable; never guess removal'}
 $taskCid=$create.text;$taskReceipt.containerId=$taskCid
 $inspect=Invoke-DockerPrivate @('inspect',$taskCid);if($inspect.code -ne 0){throw 'owned inspect failed'};$container=@($inspect.text|ConvertFrom-Json)[0];Assert-ExactPrivateStopped $container
 foreach($relative in @('clients/keycloak-admin.service.js','domain/keycloak-provisioner.service.js','tenant-client-reconcile.main.js')){
  $target=Join-Path $taskPrivate $relative
  $null=New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target)
  $copy=Invoke-DockerPrivate @('cp',"${taskCid}:/app/dist/$relative",$target);if($copy.code -ne 0){throw 'exact canonical producer-module copy failed'}
  if(-not (Test-Path -LiteralPath $target -PathType Leaf) -or ((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'exact regular producer-module file required'}
  $taskReceipt.copied+=@{nativePath="/app/dist/$relative";path=$target;sha256=(Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant();bytes=(Get-Item -LiteralPath $target).Length}
 }
 $taskReceipt.completed=$true
}catch{$taskReceipt.failure=@{type=$_.Exception.GetType().Name;safeReason=$_.Exception.Message};$taskReceipt.completed=$false}
finally{
 if($taskCid){try{$inspect=Invoke-DockerPrivate @('inspect',$taskCid);if($inspect.code -ne 0){throw 'cleanup inspect failed'};$container=@($inspect.text|ConvertFrom-Json)[0];Assert-ExactPrivateStopped $container;$remove=Invoke-DockerPrivate @('rm',$taskCid);if($remove.code -ne 0){throw 'exact-ID cleanup refused'};$taskReceipt.cleanup+=@{sameExactOwnedId=$taskCid;removedWithoutForce=$true;neverStarted=$true}}catch{$taskReceipt.completed=$false;$taskReceipt.cleanup+=@{sameExactOwnedId=$taskCid;removed=$false;heldForRoot=true}}}
 foreach($name in $taskEnvNames){[Environment]::SetEnvironmentVariable($name,$taskPriorEnv[$name],'Process')};$taskReceipt.credentialEnvironmentRestored=$true;$taskReceipt.finishedUtc=[DateTime]::UtcNow.ToString('o')
 $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($taskReceipt|ConvertTo-Json -Depth 15)+"`n");$stream=[IO.File]::Open($taskOut,[IO.FileMode]::CreateNew);try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
 [pscustomobject]@{path=$taskOut;sha256=(Get-FileHash -LiteralPath $taskOut).Hash.ToLowerInvariant();completed=$taskReceipt.completed;imagePulls=$taskReceipt.imagePulls;containerStarts=0;copied=$taskReceipt.copied;cleanup=$taskReceipt.cleanup}|ConvertTo-Json -Depth 4 -Compress
}
if(-not $taskReceipt.completed){throw 'native extraction incomplete; immutable failure retained; no retry'}
