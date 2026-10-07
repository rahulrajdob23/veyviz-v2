$ErrorActionPreference='Stop'
$integration='C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2';$commit='d0ac6a7a52dd9614f70769fe447c07bbd40f51a6';$context='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1'
if((& git -C $integration rev-parse HEAD) -cne $commit -or @(& git -C $integration status --porcelain).Count){throw 'runtime_prepare_integrated_source_changed'}
. (Join-Path $integration 'tools/deploy/operator-assertion-rotation.ps1')
$privateRoot='C:/secure/acceptance-runtime-d0ac6a7a-20261007-final02';if(Test-Path -LiteralPath $privateRoot){throw 'fresh_runtime_private_capture_already_exists'}
$publicPath=Join-Path $PSScriptRoot 'full38-admission-after-history-fix-20261007-runtime-fresh-private-baseline02.json';if(Test-Path -LiteralPath $publicPath){throw 'fresh_runtime_public_receipt_already_exists'}
function Get-Hash([string]$Path){(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}
function Write-NewText([string]$Path,[string]$Text){$stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None);try{$bytes=[Text.UTF8Encoding]::new($false).GetBytes($Text);$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}}
function Read-PrivateHelm([string[]]$Arguments,[string]$Path){$previous=$ErrorActionPreference;try{$ErrorActionPreference='Continue';$output=& helm @Arguments 2> "$Path.stderr.txt";$exit=$LASTEXITCODE}finally{$ErrorActionPreference=$previous};if($exit -ne 0){throw "fresh_helm_read_failed_exit_$exit"};$text=$output -join "`n";Write-NewText $Path $text;return $text}
$credentialNames=@('GOOGLE_APPLICATION_CREDENTIALS','CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE');$prior=@{};foreach($name in $credentialNames){$prior[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
$result=[ordered]@{kind='fresh-private-staging-runtime-custody-baseline';project='veyviz-staging';region='asia-south1';cluster='veyviz-staging-gke-asia-south1';kubeContext=$context;executorCommit=$commit;remoteWrites=0;newJobs=0;newScans=0;deployedRevisionWasNotAssumed=$true;captures=@();completed=$false;failure=$null;credentialEnvironmentRestored=$false}
try{
  $credentialPath=$prior['GOOGLE_APPLICATION_CREDENTIALS'];if(-not $credentialPath){$credentialPath='C:/secure/veyviz-staging-terraform-sa.json'};if(-not(Test-Path -LiteralPath $credentialPath)){throw 'approved_credential_file_unavailable'};foreach($name in $credentialNames){[Environment]::SetEnvironmentVariable($name,$credentialPath,'Process')};$null=New-Item -ItemType Directory -Path $privateRoot
  foreach($target in @(@{release='veyviz-staging';namespace='veyviz-staging'},@{release='tailscale-operator';namespace='tailscale'})){
    $stem=Join-Path $privateRoot $target.release;$command=Get-DeployedKidHelmCommandPlan -Release $target.release -Namespace $target.namespace -Revision 'selected-from-fresh-history'
    $historyPath="$stem.history.json";$history=Read-PrivateHelm (@('--kube-context',$context)+$command.History) $historyPath;$revision=Select-LastDeployedRevision -HistoryJson $history;if($revision -le 0){throw 'current_deployed_revision_required'}
    $valuesPlan=Get-DeployedKidHelmCommandPlan -Release $target.release -Namespace $target.namespace -Revision ([string]$revision)
    $paths=@{history=$historyPath;values="$stem.values.json";manifest="$stem.manifest.yaml";hooks="$stem.hooks.yaml"}
    $null=Read-PrivateHelm (@('--kube-context',$context)+$valuesPlan.Values) $paths.values
    foreach($kind in @('manifest','hooks')){$null=Read-PrivateHelm @('--kube-context',$context,'get',$kind,$target.release,'--namespace',$target.namespace,'--revision',[string]$revision) $paths[$kind]}
    $pins=@{};foreach($kind in $paths.Keys){$pins[$kind]=@{path=$paths[$kind];sha256=(Get-Hash $paths[$kind])}};$result.captures+=@(@{release=$target.release;namespace=$target.namespace;revision=$revision;pins=$pins})
  };$result.completed=$true
}catch{$result.failure=@{message=$_.Exception.Message};Write-Output ('RUNTIME_READONLY_CAPTURE_REFUSED:'+ $_.Exception.Message)}finally{foreach($name in $credentialNames){[Environment]::SetEnvironmentVariable($name,$prior[$name],'Process')};$result.credentialEnvironmentRestored=$true;$result.finishedUtc=[DateTime]::UtcNow.ToString('o');Write-NewText $publicPath (($result|ConvertTo-Json -Depth 12)+"`n");Write-Output ('PUBLIC_RUNTIME_CUSTODY_SHA256:'+ (Get-Hash $publicPath))}
if(-not $result.completed){exit 1}