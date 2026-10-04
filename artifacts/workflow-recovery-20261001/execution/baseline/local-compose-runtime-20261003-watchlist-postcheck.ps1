$ErrorActionPreference = 'Stop'
$drive = Get-PSDrive -Name C
$memory = Get-CimInstance Win32_OperatingSystem
$images = @(& docker.exe images --no-trunc --format '{{.Repository}}:{{.Tag}}|{{.ID}}|{{.Size}}')
if ($LASTEXITCODE -ne 0) { throw 'docker images failed' }
$containers = @()
foreach ($name in @('workflow-forensics-pg-20261002', 'workflow-watchlist-redis-20261002', 'veyviz-desktop-ai-rtsp')) {
  $raw = @(& docker.exe inspect $name)
  if ($LASTEXITCODE -ne 0) { throw "docker inspect failed for $name" }
  $item = ($raw -join "`n" | ConvertFrom-Json)[0]
  $health = 'no-healthcheck'
  if ($null -ne $item.State.PSObject.Properties['Health']) { $health = $item.State.Health.Status }
  $containers += [ordered]@{ name = $item.Name.TrimStart('/'); id = $item.Id; state = $item.State.Status; health = $health }
}
$stats = @(& docker.exe stats --no-stream --format '{{.Name}}|{{.ID}}|{{.MemUsage}}' workflow-forensics-pg-20261002 workflow-watchlist-redis-20261002 veyviz-desktop-ai-rtsp)
if ($LASTEXITCODE -ne 0) { throw 'docker stats failed' }
$watchlist = & docker.exe image inspect --format '{{.Id}}|{{json .RepoDigests}}|{{.Created}}|{{.Size}}' workflow-recovery-local-watchlist-service:latest
if ($LASTEXITCODE -ne 0) { throw 'Watchlist image inspect failed' }
$dockerDf = @(& docker.exe system df --format '{{.Type}}|{{.TotalCount}}|{{.Size}}|{{.Reclaimable}}')
if ($LASTEXITCODE -ne 0) { throw 'docker system df failed' }
$record = [ordered]@{
  capturedUtc = (Get-Date).ToUniversalTime().ToString('o')
  cFreeBytes = [int64]$drive.Free
  hostFreePhysicalMemoryKiB = [int64]$memory.FreePhysicalMemory
  hostTotalVisibleMemoryKiB = [int64]$memory.TotalVisibleMemorySize
  watchlistImage = $watchlist
  imageRows = $images
  retainedContainers = $containers
  containerMemory = $stats
  dockerDf = $dockerDf
}
$output = Join-Path $PSScriptRoot 'local-compose-runtime-20261003-watchlist-postcheck.json'
$record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $output -Encoding utf8
Write-Output "WATCHLIST_POSTCHECK $($record.capturedUtc) CFreeBytes=$($record.cFreeBytes) HostFreeKiB=$($record.hostFreePhysicalMemoryKiB) file=$output"
Write-Output 'WATCHLIST_IMAGE'
$watchlist
Write-Output 'CONTAINERS'
$containers
Write-Output 'MEMORY'
$stats
Write-Output 'DOCKER_DF'
$dockerDf
