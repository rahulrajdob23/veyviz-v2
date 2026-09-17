$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$verification = Get-Content -Raw -LiteralPath (Join-Path $taskRoot 'package-verification.json') | ConvertFrom-Json
$archive = Join-Path $taskRoot 'mongodb-windows-x86_64-8.0.29.zip'
if (-not $verification.verified -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $verification.officialSha256) {
    throw 'Verified official package hash required before execution'
}
$taskMongo = @(Get-ChildItem -LiteralPath (Join-Path $taskRoot 'package') -Recurse -Filter mongod.exe)
if ($taskMongo.Count -ne 1) { throw 'Expected exactly one task-owned mongod.exe' }
$probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$probe.Start()
$taskPort = $probe.LocalEndpoint.Port
$probe.Stop()
$runId = [Guid]::NewGuid().ToString('N')
$runRoot = [IO.Path]::GetFullPath((Join-Path $taskRoot "run-$runId"))
if (-not $runRoot.StartsWith($taskRoot + [IO.Path]::DirectorySeparatorChar)) { throw 'Run path escaped artifact root' }
$dbPath = Join-Path $runRoot 'data'
New-Item -ItemType Directory -Path $dbPath | Out-Null
$configPath = Join-Path $runRoot 'mongod.json'
$config = @{
  storage = @{ dbPath=$dbPath; wiredTiger=@{ engineConfig=@{ cacheSizeGB=0.25 } } }
  systemLog = @{ destination='file'; path=(Join-Path $runRoot 'mongod.log'); logAppend=$true }
  net = @{ bindIp='127.0.0.1'; port=$taskPort }
  replication = @{ replSetName='operatorFirstLocalProof'; oplogSizeMB=128 }
  setParameter = @{ diagnosticDataCollectionEnabled=$false }
}
$config | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $configPath
# These local fixture resource settings are not service sizing or retention promises.
$taskProcess = Start-Process -FilePath $taskMongo[0].FullName -ArgumentList @('--config', ('"' + $configPath + '"')) -WindowStyle Hidden -PassThru
$processInfo = @{
  pid=$taskProcess.Id
  executable=$taskMongo[0].FullName
  startedAt=$taskProcess.StartTime.ToUniversalTime().ToString('o')
  runRoot=$runRoot
  dbPath=$dbPath
  configPath=$configPath
  port=$taskPort
  replicaSet='operatorFirstLocalProof'
  uri="mongodb://127.0.0.1:$taskPort/?replicaSet=operatorFirstLocalProof"
}
$processInfo | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $taskRoot 'active-run.json')
$processInfo | ConvertTo-Json
