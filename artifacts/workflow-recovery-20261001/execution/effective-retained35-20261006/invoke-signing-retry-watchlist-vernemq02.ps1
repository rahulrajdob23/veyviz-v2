$ErrorActionPreference='Stop'
Set-Location -LiteralPath 'C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2'
$taskArguments=@('-Phase','Signing','-RunId','acceptance-d16ff265d-20261006-builds03','-SigningContinuationPath','C:\Users\rahul\.codex\worktrees\customer-native-signin\veyviz-mobile-app-v2\artifacts\workflow-recovery-20261001\execution\effective-retained35-20261006\signing-continuation-retry-watchlist-vernemq02.json','-SigningContinuationSha256','b4bf5a6a0792c370d9648bbc7e1e2d9ce9a85fe0f348b4fdb082bca547287a62','-SigningAttemptId','effective-retained35-20261006-retry-watchlist-vernemq02','-Execute')
if($env:GOOGLE_APPLICATION_CREDENTIALS){$taskArguments+=@('-GoogleCredentialsPath',$env:GOOGLE_APPLICATION_CREDENTIALS)}
& './tools/deploy/invoke-veyviz-staging-deploy.ps1' -Forward $taskArguments
exit $LASTEXITCODE
