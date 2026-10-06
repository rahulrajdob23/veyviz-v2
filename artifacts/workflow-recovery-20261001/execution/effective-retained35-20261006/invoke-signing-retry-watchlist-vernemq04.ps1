$ErrorActionPreference='Stop'
$taskRequiredEngine='C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe'
$taskActualEngine=[Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
if($PSVersionTable.PSEdition -cne 'Core' -or $PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN' -or -not [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($taskActualEngine),[IO.Path]::GetFullPath($taskRequiredEngine))){throw 'Signing collector/executor requires reviewed PowerShell 7.6.5 en-IN engine'}
Set-Location -LiteralPath 'C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2'
$taskArguments=@('-Phase','Signing','-RunId','acceptance-d16ff265d-20261006-builds03','-SigningContinuationPath','C:\Users\rahul\.codex\worktrees\customer-native-signin\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\effective-retained35-20261006\signing-continuation-retry-watchlist-vernemq04.json','-SigningContinuationSha256','8ad05abe621ab5bc126eac703d5941b29113674d58519993fd45683bc7890084','-SigningAttemptId','effective-retained35-20261006-retry-watchlist-vernemq04','-Execute')
if(-not $env:GOOGLE_APPLICATION_CREDENTIALS){throw 'Inherited Google credential environment is required'}
$taskArguments+=@('-GoogleCredentialsPath',$env:GOOGLE_APPLICATION_CREDENTIALS)
& './tools/deploy/invoke-veyviz-staging-deploy.ps1' -Forward $taskArguments
exit $LASTEXITCODE
