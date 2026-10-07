param([string]$Controller='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1')
$ErrorActionPreference='Stop'
Set-StrictMode -Version 2.0
function Assert($Condition,[string]$Message) { if (-not $Condition) { throw $Message } }
Assert ((Get-FileHash -LiteralPath $Controller).Hash.ToLowerInvariant() -ceq 'd60cf1296aff9212bcb3cacaedb5305ae1ed68881b36fe077b12ba86ad7e4039') 'reviewed controller changed'
$tokens=$null; $parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($Controller,[ref]$tokens,[ref]$parseErrors)
Assert ($parseErrors.Count -eq 0) 'controller parse failure'
$rotation=Join-Path (Split-Path $Controller -Parent) 'operator-assertion-rotation.ps1'
$rotationAst=[Management.Automation.Language.Parser]::ParseFile($rotation,[ref]$tokens,[ref]$parseErrors)
Assert ($parseErrors.Count -eq 0) 'rotation parse failure'
$names=@('Format-CommandArgument','Write-PlannedCommand','Invoke-NativeProcess','Invoke-NativeCommand','Invoke-NativeCapture','Get-SigningContinuationHash','Get-SigningContinuationRetiredSubmission','Assert-SigningContinuationJob','Resolve-RecordSourceRevision')
foreach ($name in $names) {
  $sourceAst=if ($name -ceq 'Resolve-RecordSourceRevision') {$rotationAst} else {$ast}
  $fn=@($sourceAst.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst]},$true) | Where-Object Name -CEQ $name)
  Assert ($fn.Count -eq 1) "dependency missing: $name"
  Set-Item -LiteralPath "Function:$name" -Value $fn[0].Body.GetScriptBlock()
}
. (Join-Path $PSScriptRoot 'signing-readback-parallel-20261007-function.ps1')
$project='offline-project'; $region='offline-region'; $RunId='offline-run'
$gcloudCommand='DO-NOT-EXECUTE'; $preview=$false; $script:RedactedPrivateValues=@('offline-secret-sentinel')
$global:LASTEXITCODE=73
$rootErrorCount=$Error.Count
$rootCulture=[Globalization.CultureInfo]::CurrentCulture.Name
$rootUiCulture=[Globalization.CultureInfo]::CurrentUICulture.Name
$rootPreference=$ErrorActionPreference
$rootNativeArguments=$PSNativeCommandArgumentPassing.ToString(); $rootNativeError=$PSNativeCommandUseErrorActionPreference
$continuation=[pscustomobject]@{marker='unchanged'; expectedCulture=$rootCulture; expectedUiCulture=$rootUiCulture; engine=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName; version=$PSVersionTable.PSVersion.ToString();nativeArguments=$rootNativeArguments;nativeError=$rootNativeError}
function Invoke-SigningContinuationReadback {
  param($Continuation,$Job,[string]$AttemptDirectory)
  if ($Continuation.marker -cne 'unchanged' -or $Job.marker -cne 'unchanged' -or $global:LASTEXITCODE -ne -1 -or
      $project -cne 'offline-project' -or $region -cne 'offline-region' -or $RunId -cne 'offline-run' -or
      $gcloudCommand -cne 'DO-NOT-EXECUTE' -or $preview -or $script:RedactedPrivateValues[0] -cne 'offline-secret-sentinel' -or
      [Globalization.CultureInfo]::CurrentCulture.Name -cne $Continuation.expectedCulture -or [Globalization.CultureInfo]::CurrentUICulture.Name -cne $Continuation.expectedUiCulture -or
      [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName -cne $Continuation.engine -or $PSVersionTable.PSVersion.ToString() -cne $Continuation.version -or
      $PSNativeCommandArgumentPassing.ToString() -cne $Continuation.nativeArguments -or $PSNativeCommandUseErrorActionPreference -ne $Continuation.nativeError) { throw 'worker bindings/isolation changed' }
  $started=[DateTime]::UtcNow.Ticks
  $Continuation.marker='worker mutation'; $Job.marker='worker mutation'
  $global:LASTEXITCODE=$Job.index+100; $ErrorActionPreference='Continue'
  Start-Sleep -Milliseconds $Job.delay
  $trace=[pscustomobject]@{index=$Job.index;started=$started;finished=[DateTime]::UtcNow.Ticks;pid=$PID;readback=$true;generationLockedDownload=$true;validator=$true}
  [IO.File]::WriteAllText((Join-Path $AttemptDirectory "$($Job.key).$($Job.id).trace.json"),($trace|ConvertTo-Json -Compress))
  if ($Job.fail) { throw "isolated failure $($Job.index)" }
  [pscustomobject]@{key=$Job.key;buildId=$Job.id;status='SUCCESS';index=$Job.index}
}
$directory=Join-Path $PSScriptRoot ('signing-readback-parallel-offline-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $directory
$jobs=@(0..4 | ForEach-Object {[pscustomobject]@{key='same-key';id="offline-$_";index=$_;delay=$(if($_ -eq 0){240}else{30});fail=($_ -in @(1,3));marker='unchanged'}})
$batch=Invoke-SigningContinuationReadbackBatch $continuation $jobs $directory
Assert (($batch.results.index -join ',') -ceq '0,2,4') 'result order/count changed'
Assert (($batch.errors -join '|') -ceq 'offline-1: isolated failure 1|offline-3: isolated failure 3') 'failures were lost or contaminated'
$traces=@(Get-ChildItem -LiteralPath $directory -Filter '*.trace.json' -File | ForEach-Object {Get-Content -LiteralPath $_.FullName -Raw|ConvertFrom-Json} | Sort-Object index)
Assert ($traces.Count -eq 5) 'a later readback was skipped after failure'
Assert ($traces[1].finished -lt $traces[0].finished -and $traces[1].started -lt $traces[0].finished) 'workers did not run concurrently/out of order'
foreach ($trace in $traces) {
  $active=@($traces|Where-Object {$_.started -le $trace.started -and $_.finished -gt $trace.started}).Count
  Assert ($active -le 2) 'more than two complete readbacks active'
  Assert ($trace.pid -eq $PID -and $trace.readback -and $trace.generationLockedDownload -and $trace.validator) 'offline complete-readback simulation changed'
}
Assert ($global:LASTEXITCODE -eq 73 -and $Error.Count -eq $rootErrorCount -and $ErrorActionPreference -ceq $rootPreference) 'parent error/exit state was mutated'
Assert ($continuation.marker -ceq 'unchanged' -and @($jobs|Where-Object marker -CNE 'unchanged').Count -eq 0) 'input objects were shared'
Assert ([Globalization.CultureInfo]::CurrentCulture.Name -ceq $rootCulture -and [Globalization.CultureInfo]::CurrentUICulture.Name -ceq $rootUiCulture) 'parent culture was mutated'
$singleDir=Join-Path $directory 'single'; $null=New-Item -ItemType Directory -Path $singleDir
$single=Invoke-SigningContinuationReadbackBatch $continuation @($jobs[2]) $singleDir
Assert ($single.results.Count -eq 1 -and $single.errors.Count -eq 0 -and $single.results[0].buildId -ceq 'offline-2') 'single job binding changed'
$empty=Invoke-SigningContinuationReadbackBatch $continuation @() $singleDir
Assert ($empty.results.Count -eq 0 -and $empty.errors.Count -eq 0) 'empty batch result changed'
$collision=$null
try { $null=Invoke-SigningContinuationReadbackBatch $continuation @($jobs[2],$jobs[2]) $singleDir } catch {$collision=$_.Exception.Message}
Assert ($collision -ceq 'Signing parallel readback output paths are not unique.') 'duplicate output collision was not refused before workers'
Write-Output ('PASS: ordering; both failures; all five attempted/joined; max two active; engine/culture/native-options/input/error/exit isolation; single/empty jobs; duplicate output refusal. Traces: '+$directory)
