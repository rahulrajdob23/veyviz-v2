$ErrorActionPreference='Stop'
$taskBuild='0bd2869b-d81c-42b0-9724-770b6763e8f0'
$taskFilter='resource.type="build" AND resource.labels.build_id="'+$taskBuild+'"'
$taskText=& gcloud logging read $taskFilter --project=veyviz-staging --limit=120 --order=asc --format=json
if($LASTEXITCODE -ne 0){throw 'Native build logs unavailable'}
$taskOut=Join-Path $PSScriptRoot 'tailscale-derived-actual-build-failure-20261006.json'
[IO.File]::WriteAllText($taskOut,($taskText -join "`n"),(New-Object Text.UTF8Encoding($false)))
$taskRows=($taskText -join "`n")|ConvertFrom-Json
$taskRows | Where-Object {$_.textPayload -match 'ERROR|failed|libcrypto|libssl|apk|packages|sha256sum|Step #1|Step #2'} | ForEach-Object {$_.textPayload} | Select-Object -Last 35
"Original log saved: $taskOut"
