param(
 [ValidateSet('Check','Apply','Recording','Analytics','Feed','Probe')][string]$Mode='Check',
 [ValidateRange(1,480)][int]$DurationMinutes=60,
 [ValidateRange(10,15)][int]$IntervalSeconds=10,
 [switch]$AnalyticsOnly,
 [switch]$BinaryProbe,
 [switch]$RpcProbe,
 [ValidatePattern('^api-gateway-core-[a-z0-9]+-[a-z0-9]+$')][string]$GatewayPod,
 [ValidatePattern('^[a-f0-9-]{36}$')][string]$ExpectedPodUid,
 [string]$OutputRoot=(Join-Path $PSScriptRoot '..\..\..\artifacts\gated-community-demo-20261029'),
 [switch]$Wait
)
$ErrorActionPreference='Stop'
$output=Join-Path $OutputRoot ((Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssfffZ')+'-'+$Mode)
$null=[IO.Directory]::CreateDirectory([IO.Path]::GetFullPath($output))
$source=[Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'cloud-demo-source.cjs')))
$tests=[Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $PSScriptRoot 'cloud-demo-source.test.cjs')))
$sourceChunks=@();$testEnv=@('DEMO_TESTS='+$tests)
for($offset=0;$offset -lt $source.Length;$offset+=9000){$piece=$source.Substring($offset,[Math]::Min(9000,$source.Length-$offset));$sourceChunks+=$piece;$testEnv+=('DEMO_SOURCE_'+($sourceChunks.Count-1)+'='+$piece)}
$check=@'
const fs=require('node:fs'),cp=require('node:child_process');
const code=Object.keys(process.env).filter(x=>/^DEMO_SOURCE_\d+$/.test(x)).sort((a,b)=>Number(a.split('_').at(-1))-Number(b.split('_').at(-1))).map(k=>process.env[k]).join('');
fs.writeFileSync('/workspace/cloud-demo-source.cjs',Buffer.from(code,'base64'));
fs.writeFileSync('/workspace/cloud-demo-source.test.cjs',Buffer.from(process.env.DEMO_TESTS,'base64'));
const result=cp.spawnSync(process.execPath,['--test','/workspace/cloud-demo-source.test.cjs'],{stdio:'inherit'});process.exit(result.status===null?1:result.status);
'@
$steps=@(@{id='focused-demo-contracts';name='node@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32';entrypoint='node';env=$testEnv;args=@('-e',$check)})
if($Mode -ne 'Check'){
 $options=@{mode=$Mode.ToLowerInvariant()}
 if($BinaryProbe){if($Mode -cne 'Probe'){throw 'BinaryProbe requires Probe mode.'};$options.binaryProbe=$true}
 if($RpcProbe){if($Mode -cne 'Probe'){throw 'RpcProbe requires Probe mode.'};$options.rpcProbe=$true}
 if($Mode -eq 'Feed'){$options.durationSeconds=$DurationMinutes*60;$options.intervalSeconds=$IntervalSeconds;$options.includeDashboard=-not [bool]$AnalyticsOnly}
 if($Mode -eq 'Recording'){$options.clipSha256='bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f';$options.recordingStart=[DateTimeOffset]::UtcNow.AddSeconds(-20).ToUnixTimeMilliseconds()}
 $options64=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($options | ConvertTo-Json -Compress)))
 $run=@'
set -euo pipefail
gcloud container clusters get-credentials veyviz-staging-gke-asia-south1 --location=asia-south1-b --project=veyviz-staging --quiet
NODE='global.demoInput=JSON.parse(Buffer.from(process.argv[1],"base64").toString());require("node:vm").runInThisContext(Buffer.from(process.argv.slice(2).join(""),"base64").toString())'
if [ "$DEMO_MODE" = 'feed' ]; then
 set +e
 (while true; do echo heartbeat; sleep 5; done) | kubectl -n veyviz-staging exec -i deploy/analytics-service -c analytics-service -- node -e "$NODE" "$@"
 result=${PIPESTATUS[1]}
 exit "$result"
elif [ "$DEMO_MODE" = 'recording' ] || [ "$DEMO_BINARY_PROBE" = 'true' ]; then
 pod="$DEMO_GATEWAY_POD"
 if [ -z "$pod" ]; then pod=$(kubectl -n veyviz-staging get pod -l app.kubernetes.io/name=api-gateway-core --field-selector=status.phase=Running -o 'jsonpath={.items[0].metadata.name}'); fi
 kubectl -n veyviz-staging wait --for=condition=Ready "pod/$pod" --timeout=60s
 if [ -n "$DEMO_EXPECTED_POD_UID" ]; then test "$(kubectl -n veyviz-staging get "pod/$pod" -o 'jsonpath={.metadata.uid}')" = "$DEMO_EXPECTED_POD_UID"; fi
 kubectl -n veyviz-staging get "pod/$pod" -o 'jsonpath={.metadata.name}{" "}{.metadata.uid}{" "}{.status.containerStatuses[*].imageID}{"\n"}'
 gcloud storage cat gs://veyviz-staging-release-evidence/demo/gated-community/20261029/synthetic-people-vehicles.mp4 --project=veyviz-staging | kubectl -n veyviz-staging exec -i "$pod" -- node -e "$NODE" "$@"
else
 if [ -n "$DEMO_GATEWAY_POD" ]; then
  kubectl -n veyviz-staging wait --for=condition=Ready "pod/$DEMO_GATEWAY_POD" --timeout=60s
  if [ -n "$DEMO_EXPECTED_POD_UID" ]; then test "$(kubectl -n veyviz-staging get "pod/$DEMO_GATEWAY_POD" -o 'jsonpath={.metadata.uid}')" = "$DEMO_EXPECTED_POD_UID"; fi
  kubectl -n veyviz-staging exec "$DEMO_GATEWAY_POD" -- node -e "$NODE" "$@"
 else
  kubectl -n veyviz-staging exec deploy/api-gateway-core -- node -e "$NODE" "$@"
 fi
fi
'@
 $steps+=@{id='deployed-demo-owner';name='gcr.io/cloud-builders/kubectl@sha256:60e9acb1c08811b1a341ccc045a51c491a252d1e05a7be081e3b007a42463bae';entrypoint='bash';env=@(('DEMO_MODE='+$Mode.ToLowerInvariant()),('DEMO_BINARY_PROBE='+([bool]$BinaryProbe).ToString().ToLowerInvariant()),('DEMO_GATEWAY_POD='+$GatewayPod),('DEMO_EXPECTED_POD_UID='+$ExpectedPodUid));args=(@('-ceu',$run.Replace('$','$$'),'demo-input',$options64)+$sourceChunks)}
}
$timeout=if($Mode -eq 'Feed'){[string]($DurationMinutes*60+900)+'s'}else{'900s'}
$request=@{serviceAccount='projects/veyviz-staging/serviceAccounts/staging-admin-55@veyviz-staging.iam.gserviceaccount.com';timeout=$timeout;options=@{logging='CLOUD_LOGGING_ONLY'};tags=@('gated-community-demo',$Mode.ToLowerInvariant());steps=$steps}
$config=Join-Path $output 'cloudbuild.json'
[IO.File]::WriteAllText([IO.Path]::GetFullPath($config),($request | ConvertTo-Json -Depth 20),[Text.UTF8Encoding]::new($false))
$buildId=(& gcloud builds submit --no-source --project=veyviz-staging --region=asia-south1 --config=$config --async --format='value(id)' | Out-String).Trim()
if($LASTEXITCODE -or $buildId -notmatch '^[a-f0-9-]{36}$'){throw 'Cloud submission outcome unknown; inspect before retry.'}
@{buildId=$buildId;project='veyviz-staging';region='asia-south1';mode=$Mode} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'submission.json') -Encoding UTF8
Write-Output ('Cloud '+$Mode+': '+$buildId)
if(-not $Wait){return}
do{Start-Sleep -Seconds 10;$status=(& gcloud builds describe $buildId --project=veyviz-staging --region=asia-south1 --format='value(status)' | Out-String).Trim();if($LASTEXITCODE){throw 'Cloud status unavailable; job may still be running.'}}while($status -in @('QUEUED','WORKING','PENDING'))
& gcloud builds log $buildId --project=veyviz-staging --region=asia-south1 2>&1 | Set-Content -LiteralPath (Join-Path $output 'cloud.log')
Write-Output ('Cloud status: '+$status)
if($status -cne 'SUCCESS'){throw 'Cloud demo operation did not succeed. Inspect retained log; no automatic retry.'}
