param(
  [string]$Namespace = "veyviz-qa",
  [string]$ProjectId = "veyviz-qa",
  [string]$ResultsDir = "",
  [string]$Label = "sample",
  [switch]$IncludeCloudMonitoring
)

$ErrorActionPreference = "Stop"

function Convert-CpuToMillicores {
  param([string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return $null }
  if ($Value.EndsWith("m")) { return [double]($Value.TrimEnd("m")) }
  if ($Value.EndsWith("n")) { return [math]::Round(([double]($Value.TrimEnd("n")) / 1000000), 3) }
  return [double]$Value * 1000
}

function Convert-MemoryToMi {
  param([string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return $null }
  if ($Value.EndsWith("Ki")) { return [math]::Round(([double]($Value.TrimEnd("Ki")) / 1024), 3) }
  if ($Value.EndsWith("Mi")) { return [double]($Value.TrimEnd("Mi")) }
  if ($Value.EndsWith("Gi")) { return [double]($Value.TrimEnd("Gi")) * 1024 }
  if ($Value.EndsWith("M")) { return [math]::Round(([double]($Value.TrimEnd("M")) * 0.953674), 3) }
  if ($Value.EndsWith("G")) { return [math]::Round(([double]($Value.TrimEnd("G")) * 953.674), 3) }
  return [math]::Round(([double]$Value / 1048576), 3)
}

function Get-WorkloadName {
  param([string]$PodName)
  $name = $PodName -replace "-[a-f0-9]{8,10}-[a-z0-9]{5}$", ""
  $name = $name -replace "-[0-9]+$", ""
  return $name
}

if ([string]::IsNullOrWhiteSpace($ResultsDir)) {
  $stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
  $ResultsDir = Join-Path "artifacts/load-tests/post12z-runtime-samples" $stamp
}

New-Item -ItemType Directory -Force -Path $ResultsDir | Out-Null

$sample = [ordered]@{
  schemaVersion = 1
  collectedAt = (Get-Date).ToUniversalTime().ToString("o")
  namespace = $Namespace
  projectId = $ProjectId
  label = $Label
  secretValuesCollected = $false
  rawLogsCollected = $false
  rawTenantPayloadsCollected = $false
  kubectl = [ordered]@{}
  cloudMonitoring = [ordered]@{
    requested = [bool]$IncludeCloudMonitoring
    status = "not-requested"
    observations = @()
    timeSeries = @{}
  }
  autoscaling = [ordered]@{
    hpa = @()
    kedaScaledObjects = @()
    kedaTriggerAuthentications = @()
  }
  workloadSamples = @()
  recommendations = @()
}

try {
  $sample.kubectl.context = (kubectl config current-context 2>$null)
} catch {
  $sample.kubectl.contextError = $_.Exception.Message
}

$topRows = @()
try {
  $topText = kubectl top pods -n $Namespace --no-headers 2>$null
  foreach ($line in $topText) {
    $parts = ($line -split "\s+") | Where-Object { $_ -ne "" }
    if ($parts.Count -ge 3) {
      $topRows += [ordered]@{
        pod = $parts[0]
        workload = Get-WorkloadName $parts[0]
        cpuMillicores = Convert-CpuToMillicores $parts[1]
        memoryMi = Convert-MemoryToMi $parts[2]
      }
    }
  }
  $sample.kubectl.topPodsAvailable = $true
} catch {
  $sample.kubectl.topPodsAvailable = $false
  $sample.kubectl.topPodsError = $_.Exception.Message
}

try {
  $resources = kubectl get deploy,statefulset,hpa,pods -n $Namespace -o json | ConvertFrom-Json
  $sample.kubectl.resourcesAvailable = $true
  $sample.autoscaling.hpa = @($resources.items | Where-Object { $_.kind -eq "HorizontalPodAutoscaler" } | ForEach-Object {
      [ordered]@{
        name = $_.metadata.name
        minReplicas = $_.spec.minReplicas
        maxReplicas = $_.spec.maxReplicas
        currentReplicas = $_.status.currentReplicas
        desiredReplicas = $_.status.desiredReplicas
        currentMetrics = $_.status.currentMetrics
      }
    })
} catch {
  $resources = $null
  $sample.kubectl.resourcesAvailable = $false
  $sample.kubectl.resourcesError = $_.Exception.Message
}

try {
  $scaledObjects = kubectl get scaledobject -A -o json 2>$null | ConvertFrom-Json
  $sample.autoscaling.kedaScaledObjects = @($scaledObjects.items | ForEach-Object {
      [ordered]@{
        namespace = $_.metadata.namespace
        name = $_.metadata.name
        target = $_.spec.scaleTargetRef.name
        minReplicaCount = $_.spec.minReplicaCount
        maxReplicaCount = $_.spec.maxReplicaCount
        conditions = $_.status.conditions
      }
    })
} catch {
  $sample.autoscaling.kedaScaledObjectsError = $_.Exception.Message
}

try {
  $triggerAuthentications = kubectl get triggerauthentication -A -o json 2>$null | ConvertFrom-Json
  $sample.autoscaling.kedaTriggerAuthentications = @($triggerAuthentications.items | ForEach-Object {
      [ordered]@{
        namespace = $_.metadata.namespace
        name = $_.metadata.name
      }
    })
} catch {
  $sample.autoscaling.kedaTriggerAuthenticationsError = $_.Exception.Message
}

$podMeta = @{}
if ($resources) {
  foreach ($item in $resources.items) {
    if ($item.kind -eq "Pod") {
      $restarts = 0
      $oomKilled = $false
      foreach ($status in @($item.status.containerStatuses)) {
        $restarts += [int]($status.restartCount)
        if ($status.lastState.terminated.reason -eq "OOMKilled") {
          $oomKilled = $true
        }
      }
      $podMeta[$item.metadata.name] = [ordered]@{
        phase = $item.status.phase
        restarts = $restarts
        oomKilled = $oomKilled
      }
    }
  }
}

$workloads = @{}
foreach ($row in $topRows) {
  if (-not $workloads.ContainsKey($row.workload)) {
    $workloads[$row.workload] = [ordered]@{
      workload = $row.workload
      pods = @()
      cpuMillicores = @()
      memoryMi = @()
      restarts = 0
      oomKilledPods = 0
    }
  }
  $meta = $podMeta[$row.pod]
  $workloads[$row.workload].pods += $row.pod
  if ($null -ne $row.cpuMillicores) { $workloads[$row.workload].cpuMillicores += $row.cpuMillicores }
  if ($null -ne $row.memoryMi) { $workloads[$row.workload].memoryMi += $row.memoryMi }
  if ($meta) {
    $workloads[$row.workload].restarts += $meta.restarts
    if ($meta.oomKilled) { $workloads[$row.workload].oomKilledPods += 1 }
  }
}

foreach ($entry in $workloads.Values) {
  $cpuMax = if ($entry.cpuMillicores.Count) { ($entry.cpuMillicores | Measure-Object -Maximum).Maximum } else { $null }
  $memMax = if ($entry.memoryMi.Count) { ($entry.memoryMi | Measure-Object -Maximum).Maximum } else { $null }
  $cpuRequest = if ($null -ne $cpuMax) { [math]::Max(50, [math]::Ceiling($cpuMax * 1.5)) } else { $null }
  $cpuLimit = if ($null -ne $cpuRequest) { [math]::Max($cpuRequest * 2, [math]::Ceiling($cpuMax * 3)) } else { $null }
  $memRequest = if ($null -ne $memMax) { [math]::Max(128, [math]::Ceiling($memMax * 1.3)) } else { $null }
  $memLimit = if ($null -ne $memRequest) { [math]::Max([math]::Ceiling($memRequest * 1.5), [math]::Ceiling($memMax * 1.8)) } else { $null }
  $replicas = $entry.pods.Count

  $sample.workloadSamples += [ordered]@{
    workload = $entry.workload
    podCount = $replicas
    cpuMillicoresInstant = $entry.cpuMillicores
    memoryMiInstant = $entry.memoryMi
    cpuMillicoresMax = $cpuMax
    memoryMiMax = $memMax
    restarts = $entry.restarts
    oomKilledPods = $entry.oomKilledPods
  }

  $sample.recommendations += [ordered]@{
    workload = $entry.workload
    recommendedCpuRequestMillicores = $cpuRequest
    recommendedCpuLimitMillicores = $cpuLimit
    recommendedMemoryRequestMi = $memRequest
    recommendedMemoryLimitMi = $memLimit
    recommendedHpaMinReplicas = [math]::Max(1, $replicas)
    recommendedHpaMaxReplicas = [math]::Max(3, $replicas * 3)
    costNote = "Initial recommendation from runtime sample; confirm with 60m load and soak profiles before applying."
  }
}

function Invoke-MonitoringSeries {
  param(
    [string]$ProjectId,
    [string]$MetricType,
    [string]$ResourceFilter,
    [int]$Minutes = 20
  )

  $token = gcloud auth print-access-token 2>$null
  if (-not $token) {
    throw "gcloud auth print-access-token returned no token"
  }
  $end = (Get-Date).ToUniversalTime()
  $start = $end.AddMinutes(-1 * $Minutes)
  $filter = "metric.type=`"$MetricType`""
  if ($ResourceFilter) {
    $filter = "$filter AND $ResourceFilter"
  }
  $query = [System.Web.HttpUtility]::ParseQueryString("")
  $query["filter"] = $filter
  $query["interval.startTime"] = $start.ToString("o")
  $query["interval.endTime"] = $end.ToString("o")
  $query["view"] = "FULL"
  $uri = "https://monitoring.googleapis.com/v3/projects/$ProjectId/timeSeries?$($query.ToString())"
  $headers = @{ Authorization = "Bearer $token" }
  return Invoke-RestMethod -Method Get -Uri $uri -Headers $headers
}

if ($IncludeCloudMonitoring) {
  try {
    Add-Type -AssemblyName System.Web
    $sample.cloudMonitoring.status = "available"
    $metricQueries = [ordered]@{
      kubernetesContainerCpu = "kubernetes.io/container/cpu/core_usage_time"
      kubernetesContainerMemory = "kubernetes.io/container/memory/used_bytes"
      httpsRequestCount = "loadbalancing.googleapis.com/https/request_count"
      httpsBackendLatency = "loadbalancing.googleapis.com/https/backend_latencies"
      httpsResponseCount = "loadbalancing.googleapis.com/https/response_count"
      cloudSqlCpu = "cloudsql.googleapis.com/database/cpu/utilization"
      cloudSqlMemory = "cloudsql.googleapis.com/database/memory/utilization"
      cloudSqlConnections = "cloudsql.googleapis.com/database/network/connections"
      cloudSqlDiskReadOps = "cloudsql.googleapis.com/database/disk/read_ops_count"
      cloudSqlDiskWriteOps = "cloudsql.googleapis.com/database/disk/write_ops_count"
      redisMemory = "redis.googleapis.com/stats/memory/usage"
      redisClients = "redis.googleapis.com/clients/connected"
      redisOps = "redis.googleapis.com/commands/total_time"
    }
    foreach ($entry in $metricQueries.GetEnumerator()) {
      try {
        $resourceFilter = if ($entry.Key.StartsWith("kubernetes")) { "resource.labels.namespace_name=`"$Namespace`"" } else { "" }
        $series = Invoke-MonitoringSeries -ProjectId $ProjectId -MetricType $entry.Value -ResourceFilter $resourceFilter
        $sample.cloudMonitoring.timeSeries[$entry.Key] = [ordered]@{
          metricType = $entry.Value
          seriesCount = @($series.timeSeries).Count
          pointCount = @($series.timeSeries | ForEach-Object { @($_.points).Count } | Measure-Object -Sum).Sum
        }
      } catch {
        $sample.cloudMonitoring.timeSeries[$entry.Key] = [ordered]@{
          metricType = $entry.Value
          error = $_.Exception.Message
        }
      }
    }
    $sample.cloudMonitoring.observations = @($sample.cloudMonitoring.timeSeries.Keys)
  } catch {
    $sample.cloudMonitoring.status = "blocked"
    $sample.cloudMonitoring.error = $_.Exception.Message
  }
}

$outPath = Join-Path $ResultsDir "$Label-runtime-sample.json"
$sample | ConvertTo-Json -Depth 20 | Set-Content -Path $outPath -Encoding UTF8
Write-Host "Runtime sample written to $outPath"
