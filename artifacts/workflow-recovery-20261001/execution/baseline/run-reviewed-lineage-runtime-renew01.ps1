$ErrorActionPreference = 'Stop'
Import-Module Microsoft.PowerShell.Utility
$taskEngine = 'C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe'
if ($PSVersionTable.PSVersion.ToString() -cne '7.6.5' -or [Globalization.CultureInfo]::CurrentCulture.Name -cne 'en-IN') { throw 'reviewed native engine/culture required' }
$taskCommandPath = Join-Path $PSScriptRoot 'full38-admission-after-history-fix-20261007-iam-four-runtime-retired-lineage-command-ROOT-READY01.json'
if ((Get-FileHash -LiteralPath $taskCommandPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne 'effa8bcdf1a41f2ace19a1aba6658b5d65abe235119efbee617a17fb02f8fbb2') { throw 'reviewed command changed' }
$taskCommand = Get-Content -LiteralPath $taskCommandPath -Raw | ConvertFrom-Json
if (-not $taskCommand.rootReviewed -or $taskCommand.rootExactCommandAdoptionPending -or -not $taskCommand.mandatoryRuntimeFresh38 -or $taskCommand.disableAtomicRollback -or $taskCommand.newJobs -ne 0) { throw 'reviewed release gates changed' }
$taskPlan = Get-Content -LiteralPath $taskCommand.collectorReady.path -Raw | ConvertFrom-Json
$taskRows = @(Get-Content -LiteralPath $taskPlan.output | ForEach-Object { $_ | ConvertFrom-Json -DateKind String })
if ($taskRows.Count -ne 1 -or $taskRows[0].event -cne 'collector_ready' -or $taskRows[0].planSHA256 -cne $taskCommand.collectorReady.sha256 -or $taskRows[0].remoteWrites -ne 0) { throw 'one fresh ready collector required' }
$taskElapsedSeconds = ([DateTimeOffset]::UtcNow - [DateTimeOffset]::Parse($taskRows[0].startedAt)).TotalSeconds
if ($taskElapsedSeconds -lt 0 -or ($taskPlan.waitForHookSeconds - $taskElapsedSeconds) -lt 2100) { throw '35-minute collector window required for fresh38 and hook scheduling' }
$null = Get-Process -Id $taskRows[0].pid -ErrorAction Stop
$env:KUBECONFIG = 'C:/secure/acceptance-runtime-1369dcfe-20261007-final04/staging-adc.kubeconfig.json'
$env:GOOGLE_APPLICATION_CREDENTIALS = 'C:/secure/veyviz-staging-terraform-sa.json'
$env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE = $env:GOOGLE_APPLICATION_CREDENTIALS
$env:CLOUDSDK_CORE_PROJECT = 'veyviz-staging'
$env:GIT_OPTIONAL_LOCKS = '0'
Set-Location 'C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2'
$taskArguments = @($taskCommand.canonicalWrapperArguments)
& $taskEngine -NoLogo -NoProfile -NonInteractive -File $taskCommand.stagingWrapper.path @taskArguments
exit $LASTEXITCODE
