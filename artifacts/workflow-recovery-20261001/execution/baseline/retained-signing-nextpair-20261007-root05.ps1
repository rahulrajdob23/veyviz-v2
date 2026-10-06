param([switch]$ApproveByRoot)
$ErrorActionPreference='Stop'
$engine='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe'
if($PSVersionTable.PSEdition -cne 'Core' -or $PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN' -or -not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName),[IO.Path]::GetFullPath($engine))){throw 'Reviewed native engine/culture required'}
$dir=$PSScriptRoot
$draft=Join-Path $dir 'retained-signing-nextpair-20261007-DRAFT05.json'
if((Get-FileHash -LiteralPath $draft -Algorithm SHA256).Hash.ToLowerInvariant() -cne 'b8cc54dbb8c63f5f7a7ab9e0d9b1ae9ae8273782138e6ffd080e58296f2bdf00'){throw 'Nextpair draft pin mismatch'}
$custody=Join-Path $dir 'retained-signing-nextpair-20261007-custody05.json'
if((Get-FileHash -LiteralPath $custody -Algorithm SHA256).Hash.ToLowerInvariant() -cne '0c3093f7c771048ed7920cb9393a552434a3120935fc9c4156f130a7948ed029'){throw 'Nextpair cumulative custody pin mismatch'}
$c=Get-Content -LiteralPath $draft -Raw|ConvertFrom-Json
$h=Get-Content -LiteralPath $custody -Raw|ConvertFrom-Json
foreach($ref in @($h.inputs)+@($h.historyFiles)){
 if((Get-FileHash -LiteralPath $ref.path -Algorithm SHA256).Hash.ToLowerInvariant() -cne $ref.sha256){throw "Nextpair immutable input changed: $($ref.path)"}
}
$repo='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2'
$attempt='effective-retained35-20261007-retry-kubectl-legal05'
if(Test-Path -LiteralPath (Join-Path $c.original.submissionDirectory "continuations/$attempt")){throw 'Attempt already exists; inspect immutable native ledger, never replay'}
if(-not $ApproveByRoot){throw 'Root review required; invoke with -ApproveByRoot after reviewing draft and custody'}
if(-not $env:GOOGLE_APPLICATION_CREDENTIALS){throw 'Inherited Google credential environment required'}
# Root approval changes only these two flags; canonical admission/proof reads remain mandatory.
$c.rootReviewed=$true;$c.submissionReady=$true
$admitted=Join-Path $dir 'retained-signing-nextpair-20261007-ROOT-ADMITTED05.json'
$bytes=[Text.UTF8Encoding]::new($false).GetBytes(($c|ConvertTo-Json -Depth 100)+"`n")
$stream=[IO.File]::Open($admitted,[IO.FileMode]::CreateNew)
try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
$sha=(Get-FileHash -LiteralPath $admitted -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Location -LiteralPath $repo
$arguments=@('-Phase','Signing','-RunId',$c.runId,'-SigningContinuationPath',$admitted,'-SigningContinuationSha256',$sha,'-SigningAttemptId',$attempt,'-Execute','-GoogleCredentialsPath',$env:GOOGLE_APPLICATION_CREDENTIALS)
& './tools/deploy/invoke-veyviz-staging-deploy.ps1' -Forward $arguments
exit $LASTEXITCODE
