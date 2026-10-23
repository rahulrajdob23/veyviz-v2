#requires -Version 7.5
[CmdletBinding()]
param([Parameter(Mandatory)][string]$AdmissionPath,[Parameter(Mandatory)][string]$AdmissionSHA256,[Parameter(Mandatory)][string]$HostSnapshotPath,[Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference='Stop'
function Get-ProofSHA([string]$LiteralFile){(Get-FileHash -LiteralPath $LiteralFile -Algorithm SHA256).Hash.ToLowerInvariant()}
function Require-Proof([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Invoke-BoundedDocker([string]$Executable,[string[]]$CommandArguments,[int]$TimeoutMilliseconds){
  $info=[Diagnostics.ProcessStartInfo]::new();$info.FileName=$Executable;$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
  foreach($argument in $CommandArguments){$info.ArgumentList.Add($argument)}
  $bounded=[Diagnostics.Process]::new();$bounded.StartInfo=$info;$started=$false;$result=@{completed=$false}
  try {
    $started=$bounded.Start();if(-not $started){$result.error='start_failed';return $result}
    $outTask=$bounded.StandardOutput.ReadToEndAsync();$errTask=$bounded.StandardError.ReadToEndAsync()
    if(-not $bounded.WaitForExit($TimeoutMilliseconds)){$result.timedOut=$true;$bounded.Kill($true);$bounded.WaitForExit(1000)|Out-Null;return $result}
    if(-not $outTask.IsCompletedSuccessfully -or -not $errTask.IsCompletedSuccessfully){$result.error='pipe_incomplete';return $result}
    $result.completed=$true;$result.exitCode=$bounded.ExitCode;$result.stdout=$outTask.GetAwaiter().GetResult();$result.stderr=$errTask.GetAwaiter().GetResult();return $result
  } catch {$result.completed=$false;$result.error='docker_probe_failed';return $result} finally {
    try {if($started -and -not $bounded.HasExited){$bounded.Kill($true)}} catch {$result.completed=$false;$result.clientStopError=$_.Exception.GetType().Name}
    try {$bounded.Dispose()} catch {$result.completed=$false;$result.disposeError=$_.Exception.GetType().Name}
  }
}
$mutex=[Threading.Mutex]::new($false,'Local\VeyvizAcceptanceHostWork');$mutexOwned=$false;$proofProcess=$null;$processStarted=$false;$launchAttempted=$false;$dockerPath=$null;$containerName=$null;$forcedRemoval=$false;$clientStopErrors=@()
try {
  try {$mutexOwned=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$mutexOwned=$true;throw 'Abandoned host mutex needs ROOT cleanup qualification'}
  Require-Proof $mutexOwned 'Host-heavy mutex occupied; no automatic retry'
  Require-Proof ((Get-ProofSHA $AdmissionPath) -eq $AdmissionSHA256) 'ROOT admission hash mismatch'
  $admission=Get-Content -LiteralPath $AdmissionPath -Raw | ConvertFrom-Json -DateKind String
  Require-Proof ($admission.rootAdmitted -eq $true -and $admission.purpose -eq 'reports-corrected-image-controlled-native-observation') 'Fresh ROOT admission required'

  Require-Proof ($admission.rootReviewPending -eq $false -and $admission.releaseCommit -ceq '00997ec8ec4ae5d639bd1a8bab2ee27e5dbb6df9' -and $admission.image -ceq 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:8021d3b1523349eddb78e1637ce5f4a7465564984a857351cc45c6b88f7d2c67') 'Exact corrected source/digest admission required'
  Require-Proof ((Get-ProofSHA $PSCommandPath) -ceq $admission.hostWrapper.sha256) 'Reviewed wrapper hash changed'
  Require-Proof ($admission.wrapperSHA256 -ceq $admission.hostWrapper.sha256) 'Container admission wrapper hash mismatch'
  Require-Proof ($OutputDirectory -ceq $admission.outputDirectory) 'Exact exclusive output directory binding required'
  foreach($custody in @($admission.sourceReady,$admission.buildHandoff,$admission.registryProvenance)){Require-Proof ((Get-ProofSHA $custody.path) -ceq $custody.sha256) 'Source/build/provenance custody changed'}
  Require-Proof ($admission.sourceReady.sha256 -ceq 'f360814e4d1cbd516d45336696590607f98f4dd5f66fcb7e35f86dc575d0a947' -and $admission.buildHandoff.sha256 -ceq 'd59f01324e12d3e002bdcf5fe61241cfd709b582ba9d27814e7828ff0085db74' -and $admission.registryProvenance.sha256 -ceq '18be517955bb0be527fc1b4167158dacb6c4ac451243e3a30a7c92665740b88f') 'Exact qualified immutable origin bindings required'
  Require-Proof ($admission.exclusiveHostHeavy -eq $true -and $admission.automaticRetry -eq $false) 'ROOT exclusive host-heavy lease required'
  Require-Proof ($admission.requiredHostFreeMiB -eq 3072 -and $admission.maxRunMilliseconds -eq 60000) 'Unchanged native proof budget required'
  Require-Proof ($admission.cleanupBudgetMilliseconds -eq 20000) 'Bounded cleanup allowance required'
  Require-Proof ($admission.image -cmatch '^asia-south1-docker\.pkg\.dev/veyviz-staging/veyviz/reports-service@sha256:[a-f0-9]{64}$') 'Exact Reports digest required'
  Require-Proof ($admission.imageAlreadyQualifiedByRoot -eq $true -and $admission.noRealCredentialsMounted -eq $true) 'ROOT image qualification and synthetic-only profile required'
  Require-Proof ($admission.loopbackOnly -eq $true -and $admission.realSecretBytesRead -eq 0 -and $admission.uid -eq 10001 -and $admission.gid -eq 10001 -and $admission.pdfAuthoringMarked -eq $true) 'Controlled synthetic principal/effect boundary required'
  Require-Proof ((Get-ProofSHA $admission.canaryManifestPath) -ceq $admission.canaryManifestSHA256) 'Synthetic canary manifest changed'
  $canaryManifest=Get-Content -LiteralPath $admission.canaryManifestPath -Raw | ConvertFrom-Json -DateKind String
  Require-Proof ($canaryManifest.syntheticOnly -eq $true -and $canaryManifest.realCredentialFiles -eq 0 -and $canaryManifest.marker -cmatch '^synthetic-report-canary-[a-f0-9]{32}$') 'Only explicit synthetic canaries may be mounted'
  Require-Proof ($canaryManifest.paths.Count -eq 2 -and $canaryManifest.paths[0] -ceq '/run/secrets/veyviz/_REPORT_NATIVE_CANARY.txt' -and $canaryManifest.paths[1] -ceq '/run/internal-http-pki/_REPORT_NATIVE_CANARY.txt') 'Exact synthetic canary paths required'
  foreach($syntheticMount in @($admission.syntheticSecretDirectory,$admission.syntheticPkiDirectory)){
    $mountPath=[IO.Path]::GetFullPath($syntheticMount)
    Require-Proof ($mountPath -cmatch '[\\/]artifacts[\\/]reports-source-preparation-20261008[\\/]canary-mounts-[a-z0-9-]+[\\/](secrets|pki)$') 'Synthetic mount must be a separately prepared Reports artifact directory'
    Require-Proof (-not((Get-Item -LiteralPath $mountPath).Attributes -band [IO.FileAttributes]::ReparsePoint)) 'Synthetic mount directory cannot be a link'
    $entries=@(Get-ChildItem -LiteralPath $mountPath -Force)
    Require-Proof ($entries.Count -eq 1 -and -not $entries[0].PSIsContainer -and $entries[0].Name -ceq '_REPORT_NATIVE_CANARY.txt' -and -not($entries[0].Attributes -band [IO.FileAttributes]::ReparsePoint)) 'Synthetic directory must contain exactly the canary, with no real credentials or links'
    Require-Proof ([IO.File]::ReadAllText($entries[0].FullName).TrimEnd("`n","`r") -ceq $canaryManifest.marker) 'Synthetic marker bytes differ from the admitted manifest'
  }

  Require-Proof ((Get-ProofSHA $admission.imageFilesQualification.path) -ceq $admission.imageFilesQualification.sha256) 'Actual image files qualification required'
  $imageFiles=Get-Content -LiteralPath $admission.imageFilesQualification.path -Raw | ConvertFrom-Json -DateKind String
  Require-Proof ($imageFiles.status -ceq 'exact_image_files_inspected_no_browser' -and $imageFiles.image -ceq $admission.image -and $imageFiles.releaseCommit -ceq $admission.releaseCommit -and $imageFiles.sourceReadySHA256 -ceq $admission.sourceReadySHA256 -and $imageFiles.compiledRendererSHA256 -ceq $admission.compiledRendererSHA256 -and $imageFiles.fontsPresent -eq $true -and $imageFiles.browserStarts -eq 0 -and $imageFiles.customerPDFs -eq 0) 'Exact actual compiled files/font binding missing'
  Require-Proof (([DateTimeOffset]::Parse($admission.expiresAt)) -gt [DateTimeOffset]::UtcNow) 'ROOT lease expired'
  Require-Proof ((Get-ProofSHA $admission.rootReleaseEvidencePath) -eq $admission.rootReleaseEvidenceSHA256) 'ROOT manual release evidence mismatch'
  $release=Get-Content -LiteralPath $admission.rootReleaseEvidencePath -Raw | ConvertFrom-Json
  Require-Proof ($release.hostHeavyReleased -eq $true -and $release.cleanupQualified -eq $true) 'ROOT manual hold/data qualification not released'
  Require-Proof ($release.releasedLeaseId -eq $admission.precedingHostLeaseId -and -not [string]::IsNullOrWhiteSpace($admission.precedingHostLeaseId)) 'Preceding ROOT lease release binding missing'
  $sourceReady=$admission.sourceReady.path;$runner=$admission.runner.path
  Require-Proof ((Get-ProofSHA $sourceReady) -eq $admission.sourceReadySHA256 -and (Get-ProofSHA $runner) -eq $admission.runnerSHA256) 'Reviewed source/runner pins changed'
  Require-Proof ((Get-ProofSHA $HostSnapshotPath) -eq $admission.hostAdmissionSHA256) 'ROOT host admission snapshot mismatch'
  $hostProof=Get-Content -LiteralPath $HostSnapshotPath -Raw | ConvertFrom-Json -DateKind String
  Require-Proof ($hostProof.leaseId -eq $admission.leaseId -and $hostProof.rootAdmitted -eq $true -and $hostProof.exclusiveHostHeavy -eq $true -and $hostProof.containerImage -eq $admission.image) 'Host lease/image binding mismatch'
  Require-Proof ($hostProof.outerWatchdogMilliseconds -eq 60000 -and $hostProof.pdfAuthoringMarked -eq $true) 'Bound watchdog and required PDF authoring marker missing'
  $snapshotAge=([DateTimeOffset]::UtcNow-[DateTimeOffset]::Parse($hostProof.observedAt)).TotalSeconds
  Require-Proof ($snapshotAge -ge 0 -and $snapshotAge -le 30 -and $hostProof.freeMiB -ge 3072) 'Fresh ROOT host RAM admission required'
  Require-Proof ((Test-Path -LiteralPath $OutputDirectory -PathType Container)) 'ROOT must prepare an exclusive output directory'
  foreach($file in @('render-observer.attempt.json','render-observer.actual.json','host-wrapper.attempt.json','host-wrapper.actual.json','host-wrapper.cleanup.actual.json','native.stdout.log','native.stderr.log')){Require-Proof (-not(Test-Path -LiteralPath (Join-Path $OutputDirectory $file))) 'CreateNew proof attempt already consumed'}
  $dockerPath=(Get-Command docker -ErrorAction Stop).Source
  $inspection=Invoke-BoundedDocker $dockerPath @('image','inspect',$admission.image,'--format','{{json .RepoDigests}}') 5000
  Require-Proof ($inspection.completed -eq $true -and $inspection.exitCode -eq 0 -and (($inspection.stdout | ConvertFrom-Json) -ccontains $admission.image)) 'Exact image is not already local; no pull permitted'
  $freshFreeMiB=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
  Require-Proof ($freshFreeMiB -ge 3072) 'Immediate prelaunch host RAM floor not met'
  Require-Proof (([DateTimeOffset]::Parse($admission.expiresAt)) -gt [DateTimeOffset]::UtcNow) 'ROOT lease expired before launch'
  $containerName='veyviz-reports-native-'+[guid]::NewGuid().ToString('N')
  $attempt=@{container=$containerName;leaseId=$admission.leaseId;image=$admission.image;admissionSHA256=$AdmissionSHA256;freshFreeMiB=$freshFreeMiB;automaticRetry=$false;mutex='Local\VeyvizAcceptanceHostWork'} | ConvertTo-Json
  $stream=[IO.File]::Open((Join-Path $OutputDirectory 'host-wrapper.attempt.json'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try {$writer=[IO.StreamWriter]::new($stream);$writer.WriteLine($attempt);$writer.Dispose()} finally {$stream.Dispose()}
  $dockerArguments=@('run','--rm','--name',$containerName,'--pull=never','--network=none','--read-only','--user','10001:10001','--cap-drop=ALL','--security-opt','no-new-privileges:true','--memory','768m','--cpus','0.75','--pids-limit','128','--tmpfs','/tmp:rw,noexec,nosuid,size=128m','--env','REPORT_RENDERER=playwright',
    '--mount',"type=bind,src=$AdmissionPath,dst=/proof-input/admission.json,readonly",'--mount',"type=bind,src=$HostSnapshotPath,dst=/proof-input/host-admission.actual.json,readonly",'--mount',"type=bind,src=$sourceReady,dst=/proof-input/SOURCE-READY.json,readonly",'--mount',"type=bind,src=$runner,dst=/proof-input/reports-native-render-observer.mjs,readonly",'--mount',"type=bind,src=$($admission.canaryManifestPath),dst=/proof-input/canary-manifest.json,readonly",'--mount',"type=bind,src=$($admission.syntheticSecretDirectory),dst=/run/secrets/veyviz,readonly",'--mount',"type=bind,src=$($admission.syntheticPkiDirectory),dst=/run/internal-http-pki,readonly",'--mount',"type=bind,src=$OutputDirectory,dst=/proof-output",'--entrypoint','node',$admission.image,'/proof-input/reports-native-render-observer.mjs','/proof-input/admission.json',$AdmissionSHA256)
  $start=[Diagnostics.ProcessStartInfo]::new();$start.FileName=$dockerPath;$start.UseShellExecute=$false;$start.CreateNoWindow=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
  foreach($argument in $dockerArguments){$start.ArgumentList.Add($argument)}
  $proofProcess=[Diagnostics.Process]::new();$proofProcess.StartInfo=$start;$launchAttempted=$true;$processStarted=$proofProcess.Start();Require-Proof $processStarted 'Native container launch failed'
  $stdout=$proofProcess.StandardOutput.ReadToEndAsync();$stderr=$proofProcess.StandardError.ReadToEndAsync()
  if(-not $proofProcess.WaitForExit(60000)){$forcedRemoval=$true;try {$proofProcess.Kill($true);$proofProcess.WaitForExit(1000)|Out-Null} catch {$clientStopErrors+=$_.Exception.GetType().Name}}
  if($proofProcess.HasExited -and $stdout.IsCompleted -and $stderr.IsCompleted){[IO.File]::WriteAllText((Join-Path $OutputDirectory 'native.stdout.log'),$stdout.GetAwaiter().GetResult());[IO.File]::WriteAllText((Join-Path $OutputDirectory 'native.stderr.log'),$stderr.GetAwaiter().GetResult())}
  @{status='native_probe_complete_acceptance_held';container=$containerName;admissionSHA256=$AdmissionSHA256;exitCode=$(if($proofProcess.HasExited){$proofProcess.ExitCode}else{$null});watchdogForcedRemoval=$forcedRemoval;nativeFinallyCleanupQualified=$false;requiresActualReceiptAndROOTQualification=$true;runtimeAcceptance=$false} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $OutputDirectory 'host-wrapper.actual.json')
} finally {
  try {
    try {if($processStarted -and -not $proofProcess.HasExited){$proofProcess.Kill($true);$proofProcess.WaitForExit(1000)|Out-Null}} catch {$clientStopErrors+=$_.Exception.GetType().Name}
    if($launchAttempted){
      Require-Proof ($containerName -cmatch '^veyviz-reports-native-[a-f0-9]{32}$') 'Unexpected owned container identity'
      $before=Invoke-BoundedDocker $dockerPath @('container','ls','-a','--filter',"name=$containerName",'--format','{{.Names}}') 3000
      $absent=$before.completed -eq $true -and $before.exitCode -eq 0 -and [string]::IsNullOrWhiteSpace($before.stdout);$removal=$null;$after=$null
      if(-not $absent){
        $removal=Invoke-BoundedDocker $dockerPath @('rm','-f','--',$containerName) 5000
        $after=Invoke-BoundedDocker $dockerPath @('container','ls','-a','--filter',"name=$containerName",'--format','{{.Names}}') 3000
        $absent=$before.completed -eq $true -and $before.exitCode -eq 0 -and $removal.completed -eq $true -and $removal.exitCode -eq 0 -and $after.completed -eq $true -and $after.exitCode -eq 0 -and [string]::IsNullOrWhiteSpace($after.stdout)
      }
      @{container=$containerName;executionTimeoutMilliseconds=60000;cleanupAllowanceMilliseconds=20000;clientWatchdogTriggered=$forcedRemoval;clientStopErrors=$clientStopErrors;before=$before;removal=$removal;after=$after;ownedContainerAbsenceQualified=($absent -and $clientStopErrors.Count -eq 0);nativeFinallyCleanupQualified=$false;requiresROOTQualification=$true;runtimeAcceptance=$false} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $OutputDirectory 'host-wrapper.cleanup.actual.json')
    }
  } finally {try {if($proofProcess){$proofProcess.Dispose()}} finally {try {if($mutexOwned){$mutex.ReleaseMutex()}} finally {$mutex.Dispose()}}}
}
exit 1
