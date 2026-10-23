$ErrorActionPreference = 'Stop'
$names = @(
  'workflow-forensics-pg-20261002',
  'workflow-watchlist-redis-20261002',
  'veyviz-desktop-ai-rtsp'
)
$drive = Get-PSDrive -Name C
$osMemory = Get-CimInstance Win32_OperatingSystem
$dockerInfo = & docker.exe info --format 'id={{.ID}};driver={{.Driver}};memoryBytes={{.MemTotal}};cpus={{.NCPU}}'
if ($LASTEXITCODE -ne 0) { throw 'docker info failed' }
$containers = @(& docker.exe ps -a --no-trunc --format '{{.Names}}|{{.ID}}|{{.Status}}')
if ($LASTEXITCODE -ne 0) { throw 'docker ps failed' }
$stats = @(& docker.exe stats --no-stream --format '{{.Name}}|{{.ID}}|{{.MemUsage}}' @names)
if ($LASTEXITCODE -ne 0) { throw 'docker stats failed' }
$inspect = @()
foreach ($name in $names) {
  $rawInspect = @(& docker.exe inspect $name)
  if ($LASTEXITCODE -ne 0) { throw "docker inspect failed for $name" }
  $item = ($rawInspect -join "`n" | ConvertFrom-Json)[0]
  $health = 'no-healthcheck'
  if ($null -ne $item.State.PSObject.Properties['Health']) { $health = $item.State.Health.Status }
  $inspect += [ordered]@{ name = $item.Name.TrimStart('/'); id = $item.Id; state = $item.State.Status; health = $health }
}
$images = @(& docker.exe images --no-trunc --format '{{.Repository}}:{{.Tag}}|{{.ID}}|{{.Size}}')
if ($LASTEXITCODE -ne 0) { throw 'docker images failed' }
$dockerDf = @(& docker.exe system df --format '{{.Type}}|{{.TotalCount}}|{{.Size}}|{{.Reclaimable}}')
if ($LASTEXITCODE -ne 0) { throw 'docker system df failed' }
$buildxDu = @(& docker.exe buildx du --format json 2>$null)
$buildxExit = $LASTEXITCODE
$tcp = @{}
foreach ($port in @(51469, 51470, 51471)) {
  $tcp[[string]$port] = [bool](Test-NetConnection -ComputerName 127.0.0.1 -Port $port -InformationLevel Quiet -WarningAction SilentlyContinue)
}
$record = [ordered]@{
  capturedUtc = (Get-Date).ToUniversalTime().ToString('o')
  cFreeBytes = [int64]$drive.Free
  hostFreePhysicalMemoryKiB = [int64]$osMemory.FreePhysicalMemory
  hostTotalVisibleMemoryKiB = [int64]$osMemory.TotalVisibleMemorySize
  dockerInfo = $dockerInfo
  expectedContainerInspects = $inspect
  runningStats = $stats
  allContainerSummary = $containers
  imageRows = $images
  dockerDf = $dockerDf
  buildxDuExitCode = $buildxExit
  buildxDu = $buildxDu
  tcpPorts = $tcp
}
$output = Join-Path $PSScriptRoot 'local-compose-runtime-20261003-capacity-recheck.json'
$record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $output -Encoding utf8
Write-Output "CAPACITY_RECHECK $($record.capturedUtc) CFreeBytes=$($record.cFreeBytes) Tcp51469/51470/51471=$($tcp['51469'])/$($tcp['51470'])/$($tcp['51471']) file=$output"
Write-Output 'NAMED_CONTAINERS'
$inspect
Write-Output 'MEMORY'
$stats
Write-Output 'DOCKER_DF'
$dockerDf
Write-Output 'RELEVANT_IMAGES'
$images | Where-Object { $_ -match 'watchlist-service|forensics-service|api-gateway|web|postgres|redis|mongo|keycloak|caddy|grafana|prometheus|clamav|mediamtx' }
