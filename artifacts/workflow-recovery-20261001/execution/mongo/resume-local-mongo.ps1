$ErrorActionPreference = 'Stop'
$connectionPath = Join-Path $PSScriptRoot 'connection.json'
$info = Get-Content -LiteralPath $connectionPath -Raw | ConvertFrom-Json
$configPath = [IO.Path]::GetFullPath($info.configPath)
if (-not $configPath.StartsWith([IO.Path]::GetFullPath($PSScriptRoot) + [IO.Path]::DirectorySeparatorChar)) { throw 'Config escaped task-owned directory.' }
$existing = Get-Process -Id $info.pid -ErrorAction SilentlyContinue
if ($existing) { throw 'Saved helper PID is active; inspect before resuming.' }
$listener = Get-NetTCPConnection -LocalPort $info.port -State Listen -ErrorAction SilentlyContinue
if ($listener) { throw 'Saved helper port is already in use.' }
$process = Start-Process -FilePath $info.executable -ArgumentList @('--config', ('"' + $configPath + '"')) -WindowStyle Hidden -PassThru
$info.pid = $process.Id
$info.startedAt = $process.StartTime.ToUniversalTime().ToString('o')
[IO.File]::WriteAllText($connectionPath, ($info | ConvertTo-Json -Depth 4))
$env:LOCAL_MONGO_URI = $info.uri
$proof = & node (Join-Path $PSScriptRoot 'initialize-replica.cjs') 2>&1
if ($LASTEXITCODE -ne 0) { throw 'Resumed Mongo helper lacks primary proof; inspect its saved log.' }
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'resumed-primary-proof.json'), ($proof -join "`n") + "`n")
Write-Output ('Resumed task-owned Mongo PID ' + $process.Id + '; existing data preserved.')
