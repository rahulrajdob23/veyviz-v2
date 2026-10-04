$ErrorActionPreference = 'Stop'
$repoRoot = (Get-Location).Path
$taskRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$sourceRoot = [IO.Path]::GetFullPath((Join-Path $taskRoot '..\..\..\operator-first\local-mongo'))
$manifest = Get-Content -Raw -LiteralPath (Join-Path $sourceRoot 'package-verification.json') | ConvertFrom-Json
$archive = Join-Path $sourceRoot 'mongodb-windows-x86_64-8.0.29.zip'
$sha = [Security.Cryptography.SHA256]::Create()
$stream = [IO.File]::OpenRead($archive)
try { $actualHash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
finally { $stream.Dispose(); $sha.Dispose() }
if (-not $manifest.verified -or $actualHash -ne $manifest.officialSha256) { throw 'Official MongoDB archive SHA256 verification failed.' }

$mongod = Join-Path $sourceRoot 'package/mongodb-win32-x86_64-windows-8.0.29/bin/mongod.exe'
if (-not (Test-Path -LiteralPath $mongod)) { throw 'Verified MongoDB 8.0.29 mongod.exe is missing.' }
$probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$probe.Start()
$port = $probe.LocalEndpoint.Port
$probe.Stop()
$runId = [Guid]::NewGuid().ToString('N')
$runRoot = [IO.Path]::GetFullPath((Join-Path $taskRoot "run-$runId"))
if (-not $runRoot.StartsWith($taskRoot + [IO.Path]::DirectorySeparatorChar)) { throw 'Mongo data path escaped its task-owned root.' }
$dbPath = Join-Path $runRoot 'data'
New-Item -ItemType Directory -Path $dbPath | Out-Null
$configPath = Join-Path $runRoot 'mongod.json'
$logPath = Join-Path $runRoot 'mongod.log'
$config = @{
  storage = @{ dbPath = $dbPath; wiredTiger = @{ engineConfig = @{ cacheSizeGB = 0.25 } } }
  systemLog = @{ destination = 'file'; path = $logPath; logAppend = $true }
  net = @{ bindIp = '127.0.0.1'; port = $port }
  replication = @{ replSetName = 'workflowRecoveryLocal'; oplogSizeMB = 128 }
  setParameter = @{ diagnosticDataCollectionEnabled = $false }
}
[IO.File]::WriteAllText($configPath, ($config | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
$process = Start-Process -FilePath $mongod -ArgumentList @('--config', ('"' + $configPath + '"')) -WindowStyle Hidden -PassThru
$info = [ordered]@{
  runId = $runId
  pid = $process.Id
  executable = $mongod
  archiveSha256 = $actualHash
  startedAt = $process.StartTime.ToUniversalTime().ToString('o')
  runRoot = $runRoot
  dbPath = $dbPath
  configPath = $configPath
  logPath = $logPath
  port = $port
  replicaSet = 'workflowRecoveryLocal'
  uri = "mongodb://127.0.0.1:$port/?replicaSet=workflowRecoveryLocal"
}
[IO.File]::WriteAllText((Join-Path $taskRoot 'connection.json'), ($info | ConvertTo-Json -Depth 4))
$env:LOCAL_MONGO_URI = "mongodb://127.0.0.1:$port/?replicaSet=workflowRecoveryLocal"
$init = & node (Join-Path $taskRoot 'initialize-replica.cjs') 2>&1
if ($LASTEXITCODE -ne 0) { throw 'MongoDB started but replica-set primary proof failed; see task log and connection.json.' }
[IO.File]::WriteAllText((Join-Path $taskRoot 'primary-proof.json'), ($init -join "`n") + "`n")
Write-Output (ConvertTo-Json ([ordered]@{ pid = $process.Id; port = $port; replicaSet = $info.replicaSet; archiveSha256 = $actualHash; connectionFile = 'artifacts/workflow-recovery-20261001/execution/mongo/connection.json'; proofFile = 'artifacts/workflow-recovery-20261001/execution/mongo/primary-proof.json' }) -Compress)
