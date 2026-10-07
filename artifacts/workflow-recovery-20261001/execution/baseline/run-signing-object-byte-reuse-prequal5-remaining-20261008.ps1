param([Parameter(Mandatory=$true)][string]$PlanPath,[Parameter(Mandatory=$true)][string]$PlanSha256)
$ErrorActionPreference='Stop'
Set-StrictMode -Version 2.0
function Hash([string]$Path) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }
function Read-Pin($Pin) { if ((Hash $Pin.path) -cne $Pin.sha256) { throw 'immutable_input_pin_changed' }; return Get-Content -LiteralPath $Pin.path -Raw | ConvertFrom-Json }
function Write-Immutable([string]$Path,$Value) { $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Value|ConvertTo-Json -Depth 100)+"`n");$stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read);try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()} }
if($PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN'){throw 'native_engine_culture_mismatch'}
$p=Read-Pin ([pscustomobject]@{path=$PlanPath;sha256=$PlanSha256})
if($p.rootReviewed -ne $true -or $p.executeAuthorized -ne $true -or $p.project -cne 'veyviz-staging' -or $p.region -cne 'asia-south1' -or $p.submissionBudget -ne 0 -or @($p.jobs).Count -ne 5){throw 'exact_batch_admission_refused'}
if((Hash $PSCommandPath) -cne $p.runner.sha256){throw 'runner_source_changed'}
$priorPlan=Read-Pin $p.priorExecutedPlan;$priorResult=Read-Pin $p.priorPartialResult
if($priorResult.passed -ne $false -or @($priorResult.rows).Count -ne 20 -or $priorResult.failure.code -cne 'native_readonly_memory_admission_refused' -or $priorResult.credentialEnvironmentRestored -ne $true -or $priorResult.plan.sha256 -cne $p.priorExecutedPlan.sha256 -or $priorResult.sourceCommit -cne $p.executorCommit){throw 'prior_partial_terminal_binding_refused'}
if(@($priorPlan.jobs).Count -ne 25 -or $priorPlan.continuation.sha256 -cne $p.continuation.sha256 -or $priorPlan.currentPolicy.sha256 -cne $p.currentPolicy.sha256){throw 'prior_scope_policy_binding_refused'}
for($i=0;$i -lt 25;$i++){
 if($i -lt 20){if($priorResult.rows[$i].id -cne $priorPlan.jobs[$i].id -or $priorResult.rows[$i].key -cne $priorPlan.jobs[$i].key -or $priorResult.rows[$i].passed -ne $true){throw 'completed_prefix_binding_refused'}}
 else{$next=$p.jobs[$i-20];$original=$priorPlan.jobs[$i];foreach($field in @('key','id','callerRequest','callerBuild','callerObjects','fullOriginalJobSHA256')){if(($next.$field|ConvertTo-Json -Depth 100 -Compress) -cne ($original.$field|ConvertTo-Json -Depth 100 -Compress)){throw 'remaining_exact_job_binding_refused'}}}
}
if($priorResult.failure.id -cne $p.jobs[0].id -or $priorResult.failure.key -cne $p.jobs[0].key){throw 'remaining_start_binding_refused'}

foreach($pin in @($p.validator,$p.core,$p.controller,$p.currentPolicy)){if((Hash $pin.path) -cne $pin.sha256){throw 'program_policy_source_changed'}}
$head=(& git -C $p.isolatedRepoRoot rev-parse HEAD).Trim();$dirty=@(& git -C $p.isolatedRepoRoot status --porcelain)
if($LASTEXITCODE -ne 0 -or $head -cne $p.executorCommit -or $dirty.Count){throw 'isolated_execution_source_not_clean'}
$c=Read-Pin $p.continuation
if($c.project -cne $p.project -or $c.region -cne $p.region -or $c.currentSecurityPolicy.sha256 -cne $p.currentPolicy.sha256 -or $c.PSObject.Properties['authenticatedObjectByteReuse']){throw 'historical_input_or_uncached_policy_changed'}
if(Test-Path -LiteralPath $p.rawOutputRoot){throw 'native_output_root_exists'}
$null=New-Item -ItemType Directory -Path $p.rawOutputRoot
$rows=@();$failure=$null;$started=[DateTimeOffset]::UtcNow
$oldAdc=$env:GOOGLE_APPLICATION_CREDENTIALS;$oldOverride=$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE
$receipt=[ordered]@{kind='actual-exact5-native-readonly-byte-prequalification';plan=@{path=$PlanPath;sha256=$PlanSha256};sourceCommit=$head;program=@{runner=$p.runner;validator=$p.validator;core=$p.core;controller=$p.controller};currentPolicy=$p.currentPolicy;historicContinuation=$p.continuation;nativePowerShell=$PSVersionTable.PSVersion.ToString();culture=[Globalization.CultureInfo]::CurrentCulture.Name;pid=$PID;birth=(Get-Process -Id $PID).StartTime.ToUniversalTime().ToString('o');argv=@([Environment]::GetCommandLineArgs());startedUtc=$started.ToString('o');newJobs=0;newScans=0;remoteWrites=0;deployments=0;observerStarted=$false;runtimeAdmissionClaim=$false;rows=@();failure=$null;passed=$false;finishedUtc=$null;credentialEnvironmentRestored=$false}
Write-Immutable (Join-Path $p.rawOutputRoot 'invocation.json') $receipt
try {
 if(-not $env:GOOGLE_APPLICATION_CREDENTIALS){$env:GOOGLE_APPLICATION_CREDENTIALS='C:/secure/veyviz-staging-terraform-sa.json'}
 if(-not $env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE){$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$env:GOOGLE_APPLICATION_CREDENTIALS}
 if(-not(Test-Path -LiteralPath $env:GOOGLE_APPLICATION_CREDENTIALS)){throw 'private_credential_path_unavailable'}
 foreach($job in @($p.jobs)){
  if([math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024) -lt 1536){throw 'native_readonly_memory_admission_refused'}
  foreach($pin in @($p.validator,$p.core,$p.controller,$p.currentPolicy)){if((Hash $pin.path) -cne $pin.sha256){throw 'program_policy_source_changed'}}
  $q=Read-Pin $job.callerRequest
  if($q.job.id -cne $job.id -or $q.job.key -cne $job.key -or @($q.objects).Count -ne 3 -or (Hash $q.buildPath) -cne $job.callerBuild.sha256){throw 'caller_job_build_binding_changed'}
  foreach($o in @($job.callerObjects)){if((Hash $o.content.path) -cne $o.sha256 -or (Hash $o.metadata.path) -cne $o.metadata.sha256){throw 'caller_object_byte_pin_changed'}}
  $err=Join-Path $p.rawOutputRoot "$($job.key).$($job.id).stderr.txt";$stdout=Join-Path $p.rawOutputRoot "$($job.key).$($job.id).stdout.txt"
  $args=@{Mode='Proof';Continuation=$c;Job=$q.job;BuildPath=$q.buildPath;Objects=@($q.objects);OutputDirectory=$job.nativeOutputDirectory}
  Write-Immutable (Join-Path $p.rawOutputRoot "$($job.key).$($job.id).invocation.json") ([ordered]@{validator=$p.validator;mode='Proof';continuation=$p.continuation;callerRequest=$job.callerRequest;key=$job.key;id=$job.id;fullJobSHA256=$job.fullOriginalJobSHA256;BuildPath=$q.buildPath;Objects=$job.callerObjects;OutputDirectory=$job.nativeOutputDirectory;project=$p.project;region=$p.region;startedUtc=[DateTimeOffset]::UtcNow.ToString('o')})
  $accepted=& $p.validator.path @args 2>$err
  $accepted | Out-File -LiteralPath $stdout -Encoding utf8
  if($accepted -ne $true){throw 'canonical_proof_refused'}
  $reportPath=Join-Path $job.nativeOutputDirectory 'report.json';$requestPath=Join-Path $job.nativeOutputDirectory "$($job.key).proof.request.json"
  $report=Get-Content -LiteralPath $reportPath -Raw|ConvertFrom-Json
  if($report.mode -cne 'Proof' -or $report.authenticatedReadOnly -ne $true -or $report.allAdmitted -ne $true -or @($report.results).Count -ne 1 -or $report.results[0].id -cne $job.id -or $report.results[0].key -cne $job.key -or $report.results[0].nativeStatus -cne 'SUCCESS'){throw 'new_authentic_report_binding_refused'}
  foreach($pair in @(@($reportPath,$job.publicReportPath),@($requestPath,$job.publicRequestPath))){$stream=[IO.File]::Open($pair[1],[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read);try{$bytes=[IO.File]::ReadAllBytes($pair[0]);$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}}
  $rows+=[pscustomobject]@{key=$job.key;id=$job.id;passed=$true;wrapperReturnedTrue=$true;nativeCoreExitCode=$LASTEXITCODE;request=@{path=$job.publicRequestPath;sha256=Hash $job.publicRequestPath};report=@{path=$job.publicReportPath;sha256=Hash $job.publicReportPath};objects=@($report.results[0].proof.objects);actualInvocation=@{path=(Join-Path $p.rawOutputRoot "$($job.key).$($job.id).invocation.json");sha256=Hash (Join-Path $p.rawOutputRoot "$($job.key).$($job.id).invocation.json")}}
  Write-Output ("PASS {0}/5 {1} {2}" -f $rows.Count,$job.key,$job.id)
 }
}catch{
 $failure=[ordered]@{key=$(if(Get-Variable job -ErrorAction SilentlyContinue){$job.key}else{$null});id=$(if(Get-Variable job -ErrorAction SilentlyContinue){$job.id}else{$null});code=$(if($_.Exception.Message -cmatch '^[a-z0-9_]{1,120}$'){$_.Exception.Message}else{'canonical_native_gate_refused'});privateError=(Join-Path $p.rawOutputRoot 'terminal-error.txt')}
 $_|Out-String|Out-File -LiteralPath $failure.privateError -Encoding utf8
}finally{
 $env:GOOGLE_APPLICATION_CREDENTIALS=$oldAdc;$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$oldOverride
 $receipt.rows=$rows;$receipt.failure=$failure;$receipt.passed=($null -eq $failure -and $rows.Count -eq 5);$receipt.finishedUtc=[DateTimeOffset]::UtcNow.ToString('o');$receipt.credentialEnvironmentRestored=$true
 Write-Immutable $p.publicResultPath $receipt
}
Write-Output ([pscustomobject]@{passed=$receipt.passed;completed=$rows.Count;failure=$failure;result=$p.publicResultPath;sha256=Hash $p.publicResultPath}|ConvertTo-Json -Compress -Depth 5)
if(-not $receipt.passed){exit 1}
