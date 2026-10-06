param([Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9][a-z0-9-]{0,40}$')][string]$RunId)
$ErrorActionPreference='Stop'
Import-Module Microsoft.PowerShell.Utility
$taskRoot='E:\vw\veyviz-mobile-app-v2'
function SHA([string]$file){$stream=[IO.File]::OpenRead($file);$hash=[Security.Cryptography.SHA256]::Create();try{return ([BitConverter]::ToString($hash.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}finally{$stream.Dispose();$hash.Dispose()}}
if($env:C01_C02_RUNTIME_LEASE -cne 'exclusive'){throw 'Root exclusive compiler lease required; no owner runtime may be active'}
$free=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
if($free -lt 1536){throw ('Compiler-only root budget held before effects: freshMiB='+$free+' requiredMiB=1536; business guards unchanged')}
$packet=Join-Path $PSScriptRoot 'C06-C07-C05-successor-review-packet-20261007.json'
$control=Join-Path $PSScriptRoot 'C06-C07-C05-successor-source-control-20261007.cjs'
if((SHA $packet) -cne '95dba633b6bc5c1afe203253141f18a55d5eafc4f2c8c6f4eba68d3723fb28c3' -or (SHA $control) -cne 'e47118c166cf5cdc625bac6412a68f878fd9720dd28c2398a6cef6e6bd5ff398'){throw 'Reviewed successor packet/control byte drift'}
$review=[IO.File]::ReadAllText($packet)|ConvertFrom-Json
foreach($pin in $review.helperPins){if((SHA (Join-Path $taskRoot $pin.file)) -cne $pin.sha256){throw ('Owned helper pin drift: '+$pin.file)}}
$stage=[IO.Path]::GetFullPath(('C:\secure\veyviz-c06-c07-build-'+$RunId))
if([IO.Directory]::Exists($stage)){throw 'Unused immutable build attempt required'}
[void][IO.Directory]::CreateDirectory($stage)
$sourceRows=& node --max-old-space-size=128 -e 'const p=require(process.argv[1]);console.log(JSON.stringify(p.candidates()));' $control
if($LASTEXITCODE -ne 0){throw 'Exact source delta construction refused before source writes'}
$rows=($sourceRows -join "`n")|ConvertFrom-Json
if($rows.Count -ne 6){throw 'Exactly six reviewed source overlays required'}
$packages=@('services/api-gateway','libs/contracts','libs/internal-rpc','libs/shared')
$sourceBefore=@{};$distBefore=@{};$infoBefore=@{};$savedNodeOptions=$env:NODE_OPTIONS;$compiled=$false;$restored=$false;$changes=@();$buildExit=$null;$compiler=$null;$compilerStart=$null;$compilerAbort=$null
function Stop-OwnedCompiler {
  if(-not $compiler -or $compiler.HasExited){return}
  $current=Get-Process -Id $compiler.Id -ErrorAction SilentlyContinue
  if(-not $current){return}
  if($current.StartTime.ToUniversalTime() -ne $compilerStart){throw 'Compiler native PID creation identity mismatch; refuse unrelated kill'}
  $processes=@(Get-CimInstance Win32_Process);$ids=@($compiler.Id)
  do{$extra=@($processes|Where-Object {$ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId}|ForEach-Object {$_.ProcessId});$ids+= $extra}while($extra.Count)
  $owned=@($processes|Where-Object {$ids -contains $_.ProcessId})
  & taskkill.exe /PID $compiler.Id /T /F *> (Join-Path $stage 'compiler-tree-stop.log')
  if($LASTEXITCODE -ne 0 -and -not $compiler.HasExited){throw 'Exact compiler process-tree stop failed'}
  [void]$compiler.WaitForExit(10000)
  $live=@(Get-CimInstance Win32_Process)
  foreach($item in $owned){if(@($live|Where-Object {$_.ProcessId -eq $item.ProcessId -and $_.CreationDate -eq $item.CreationDate}).Count){throw 'Compiler descendant remains; refuse restoration while it can write'}}
}
# Canonical prebuild rebuilds three workspace libraries; Nest deleteOutDir replaces Gateway dist.
# Back up each complete output before any source/build mutation, retaining recovery bytes on failure.
foreach($row in $rows){$file=Join-Path $taskRoot $row.file;$approved=@($review.sourceEdits|Where-Object {$_.file -ceq $row.file});if($approved.Count -ne 1 -or (SHA $file) -cne $approved[0].beforeSHA256 -or $row.afterSHA256 -cne $approved[0].afterSHA256){throw ('Exact approved source preimage required: '+$row.file)};$sourceBefore[$row.file]=[IO.File]::ReadAllBytes($file);$backup=Join-Path $stage ('before/'+$row.file);[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backup));[IO.File]::WriteAllBytes($backup,$sourceBefore[$row.file])}
foreach($package in $packages){$dist=Join-Path $taskRoot ($package+'/dist');$backup=Join-Path $stage ('before/'+$package+'/dist');$distBefore[$package]=@{};$infoBefore[$package]=@{}
  if(Test-Path -LiteralPath $dist){$files=@(Get-ChildItem -LiteralPath $dist -Recurse -File -Force);if(@(Get-ChildItem -LiteralPath $dist -Recurse -Force|Where-Object {($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0}).Count){throw 'Compiled backup refuses reparse points'};foreach($file in $files){$relative=$file.FullName.Substring($dist.Length+1);$distBefore[$package][$relative]=SHA $file.FullName};[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backup));Copy-Item -LiteralPath $dist -Destination $backup -Recurse -Force}
  [void][IO.Directory]::CreateDirectory((Join-Path $stage ('before/'+$package)))
  foreach($info in @(Get-ChildItem -LiteralPath (Join-Path $taskRoot $package) -Filter '*.tsbuildinfo' -File -Force)){$infoBefore[$package][$info.Name]=[IO.File]::ReadAllBytes($info.FullName);[IO.File]::WriteAllBytes((Join-Path $stage ('before/'+$package+'/'+$info.Name)),$infoBefore[$package][$info.Name])}
}
try {
  foreach($row in $rows){[IO.File]::WriteAllText((Join-Path $taskRoot $row.file),$row.candidate,(New-Object Text.UTF8Encoding($false)));if((SHA (Join-Path $taskRoot $row.file)) -cne $row.afterSHA256){throw 'Exact source overlay write mismatch'}}
  $env:NODE_OPTIONS='--max-old-space-size=512'
  $buildScript=Join-Path $stage 'canonical-build.ps1'
  [IO.File]::WriteAllText($buildScript,"`$ErrorActionPreference='Stop'`nSet-Location -LiteralPath 'E:\vw\veyviz-mobile-app-v2'`n& pnpm --filter '@veyviz/api-gateway' run build`nexit `$LASTEXITCODE`n",(New-Object Text.UTF8Encoding($false)))
  $compiler=Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$buildScript+'"')) -RedirectStandardOutput (Join-Path $stage 'canonical-gateway-build.stdout.log') -RedirectStandardError (Join-Path $stage 'canonical-gateway-build.stderr.log') -PassThru
  $compilerStart=$compiler.StartTime.ToUniversalTime();$began=[DateTime]::UtcNow;$below512=0
  while(-not $compiler.WaitForExit(1000)){
    if(([DateTime]::UtcNow-$began).TotalSeconds -ge 180){$compilerAbort='compiler_180s_native_timeout';Stop-OwnedCompiler;throw $compilerAbort}
    $hostFree=[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)
    if($hostFree -lt 512){$below512++}else{$below512=0}
    if($below512 -ge 2){$compilerAbort='compiler_host_below512_twice';Stop-OwnedCompiler;throw $compilerAbort}
  }
  $compiler.WaitForExit();$buildExit=$compiler.ExitCode
  if($buildExit -ne 0){throw ('Canonical Gateway build failed: nativeExit='+$buildExit+'; original compiled/source bytes restored in finally')}
  $changes=@()
  foreach($row in $rows){$candidate=Join-Path $stage ('candidate/'+$row.file);[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($candidate));[IO.File]::WriteAllText($candidate,$row.candidate,(New-Object Text.UTF8Encoding($false)))}
  foreach($package in $packages){$dist=Join-Path $taskRoot ($package+'/dist');foreach($file in @(Get-ChildItem -LiteralPath $dist -Recurse -File -Force)){$relative=$file.FullName.Substring($dist.Length+1);$current=SHA $file.FullName;if($distBefore[$package][$relative] -cne $current){$output=Join-Path $stage ('candidate/'+$package+'/dist/'+$relative);[void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($output));Copy-Item -LiteralPath $file.FullName -Destination $output;$changes+=@{path=$package+'/dist/'+$relative.Replace('\','/');beforeSHA256=$distBefore[$package][$relative];afterSHA256=$current}}};foreach($relative in $distBefore[$package].Keys){if(-not (Test-Path -LiteralPath (Join-Path $dist $relative))){$changes+=@{path=$package+'/dist/'+$relative.Replace('\','/');beforeSHA256=$distBefore[$package][$relative];afterSHA256=$null;deleted=$true}}}}
  $compiled=$true
} finally {
  Stop-OwnedCompiler
  $env:NODE_OPTIONS=$savedNodeOptions
  foreach($row in $rows){[IO.File]::WriteAllBytes((Join-Path $taskRoot $row.file),$sourceBefore[$row.file]);if((SHA (Join-Path $taskRoot $row.file)) -cne $row.beforeSHA256){throw 'Original frozen source restoration failed'}}
  foreach($package in $packages){$dist=[IO.Path]::GetFullPath((Join-Path $taskRoot ($package+'/dist')));$expected=[IO.Path]::GetFullPath($taskRoot)+'\';if(-not $dist.StartsWith($expected,[StringComparison]::OrdinalIgnoreCase)){throw 'Compiled restore target escaped workspace'};if(Test-Path -LiteralPath $dist){Remove-Item -LiteralPath $dist -Recurse -Force};$backup=Join-Path $stage ('before/'+$package+'/dist');if(Test-Path -LiteralPath $backup){Copy-Item -LiteralPath $backup -Destination $dist -Recurse -Force};$actual=@(Get-ChildItem -LiteralPath $dist -Recurse -File -Force -ErrorAction SilentlyContinue);if($actual.Count -ne $distBefore[$package].Count){throw 'Compiled restore inventory mismatch'};foreach($file in $actual){$relative=$file.FullName.Substring($dist.Length+1);if((SHA $file.FullName) -cne $distBefore[$package][$relative]){throw ('Original compiled byte restoration failed: '+$package+'/'+$relative)}}
    foreach($info in @(Get-ChildItem -LiteralPath (Join-Path $taskRoot $package) -Filter '*.tsbuildinfo' -File -Force)){Remove-Item -LiteralPath $info.FullName -Force};foreach($name in $infoBefore[$package].Keys){[IO.File]::WriteAllBytes((Join-Path $taskRoot ($package+'/'+$name)),$infoBefore[$package][$name])}
  }
  $restored=$true
  $receipt=@{kind='C06-C07-six-overlay-canonical-build-restored';buildCompleted=$compiled;nativeExit=$buildExit;compilerAbort=$compilerAbort;compilerOnlyBudget=@{freshMiB=1536;nodeHeapMiB=512;nativeTimeoutSeconds=180;hostAbortMiB=512;consecutiveLowSamples=2};originalSixSourcesAndFourDistTreesRestored=$restored;packetSHA256=(SHA $packet);stdout=Join-Path $stage 'canonical-gateway-build.stdout.log';stderr=Join-Path $stage 'canonical-gateway-build.stderr.log';sourceDelta=$review.sourceEdits;compiledChanges=$changes;sourceAdmissionStillRequired=$true;runtimeLaunches=0;authFlows=0;ownerWrites=0;familyAccepted=$false}
  [IO.File]::WriteAllText((Join-Path $stage 'receipt.json'),($receipt|ConvertTo-Json -Depth 30),(New-Object Text.UTF8Encoding($false)))
}
Write-Output ('Build candidate retained, frozen source/dist restored: '+(Join-Path $stage 'receipt.json'))
