param(
  [string]$Namespace = "vevyiz-tenants",
  [string]$ServiceName = "redis-publisher-gateway-tailnet",
  [string]$ExpectedServiceTag = "tag:veyviz-redis-publisher-prod",
  [string]$InputJsonPath,
  [switch]$Json
)

$ErrorActionPreference = "Stop"

function Get-PropertyValue {
  param(
    [object]$Object,
    [string]$Name
  )

  if ($null -eq $Object) {
    return $null
  }

  $property = $Object.PSObject.Properties[$Name]
  if ($null -eq $property) {
    return $null
  }

  return $property.Value
}

function Split-Tags {
  param([string]$Tags)

  if ([string]::IsNullOrWhiteSpace($Tags)) {
    return @()
  }

  return @(
    $Tags -split "[,\s]+" |
      Where-Object { -not [string]::IsNullOrWhiteSpace($_) } |
      ForEach-Object { $_.Trim() }
  )
}

function Get-RejectedTags {
  param([string]$Message)

  if ([string]::IsNullOrWhiteSpace($Message)) {
    return @()
  }

  $match = [regex]::Match($Message, "requested tags\s+\[([^\]]+)\]\s+are invalid or not permitted", [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
  if (-not $match.Success) {
    return @()
  }

  return @(Split-Tags -Tags $match.Groups[1].Value)
}

$service = $null
$serviceExists = $false
$kubectlError = $null

if ([string]::IsNullOrWhiteSpace($InputJsonPath)) {
  $rawService = kubectl -n $Namespace get svc $ServiceName -o json 2>&1
  if ($LASTEXITCODE -eq 0) {
    $service = ($rawService | Out-String) | ConvertFrom-Json
    $serviceExists = $true
  } else {
    $kubectlError = (($rawService | Out-String).Trim())
  }
} else {
  $rawService = Get-Content -Raw -LiteralPath $InputJsonPath
  $service = $rawService | ConvertFrom-Json
  $serviceExists = $true
}

$resolvedNamespace = $Namespace
$resolvedServiceName = $ServiceName
$configuredTags = @()
$conditionStatus = ""
$reason = ""
$message = ""
$ingressCount = 0

if ($serviceExists) {
  if (-not [string]::IsNullOrWhiteSpace($service.metadata.namespace)) {
    $resolvedNamespace = $service.metadata.namespace
  }

  if (-not [string]::IsNullOrWhiteSpace($service.metadata.name)) {
    $resolvedServiceName = $service.metadata.name
  }

  $annotations = $service.metadata.annotations
  $configuredTags = Split-Tags -Tags ([string](Get-PropertyValue -Object $annotations -Name "tailscale.com/tags"))

  $conditions = @($service.status.conditions)
  $readyCondition = $conditions | Where-Object { $_.type -eq "TailscaleProxyReady" } | Select-Object -First 1
  if ($null -ne $readyCondition) {
    $conditionStatus = [string]$readyCondition.status
    $reason = [string]$readyCondition.reason
    $message = [string]$readyCondition.message
  }

  $ingress = @($service.status.loadBalancer.ingress)
  $ingressCount = @($ingress | Where-Object { $null -ne $_ }).Count
}

$rejectedRequestedTags = @(Get-RejectedTags -Message $message)
$tagPermissionRejected = $rejectedRequestedTags.Count -gt 0
$configuredTagMatchesExpected = $configuredTags -contains $ExpectedServiceTag
$ready = $serviceExists -and $configuredTagMatchesExpected -and $conditionStatus -eq "True" -and $ingressCount -gt 0

$status = "ready"
$nextAction = "Tailnet Service is ready."
if (-not $serviceExists) {
  $status = "blocked"
  $nextAction = "Create or reconcile Kubernetes Service $Namespace/$ServiceName before checking the Tailscale tag."
} elseif (-not $configuredTagMatchesExpected) {
  $status = "blocked"
  $nextAction = "Update Helm values so $ServiceName uses expected Tailscale tag $ExpectedServiceTag."
} elseif ($tagPermissionRejected) {
  $status = "blocked"
  $nextAction = "Permit the Kubernetes Tailscale operator OAuth client to create devices with $($rejectedRequestedTags -join ', ')."
} elseif (-not $ready) {
  $status = "blocked"
  $nextAction = "Wait for TailscaleProxyReady=True with a Tailnet ingress hostname or IP, then rerun this check."
}

$result = [ordered]@{
  status = $status
  namespace = $resolvedNamespace
  serviceName = $resolvedServiceName
  serviceExists = $serviceExists
  expectedServiceTag = $ExpectedServiceTag
  configuredTags = @($configuredTags)
  configuredTagMatchesExpected = $configuredTagMatchesExpected
  conditionStatus = $conditionStatus
  reason = $reason
  ingressCount = $ingressCount
  tagPermissionRejected = $tagPermissionRejected
  rejectedRequestedTags = @($rejectedRequestedTags)
  nextAction = $nextAction
  serviceMetadataOnly = $true
}

if (-not [string]::IsNullOrWhiteSpace($message)) {
  $result.message = $message
}

if (-not [string]::IsNullOrWhiteSpace($kubectlError)) {
  $result.kubectlError = $kubectlError
}

if ($Json) {
  $result | ConvertTo-Json -Compress
} else {
  "status=$status"
  "namespace=$resolvedNamespace"
  "serviceName=$resolvedServiceName"
  "serviceExists=$serviceExists"
  "expectedServiceTag=$ExpectedServiceTag"
  "configuredTags=$($configuredTags -join ',')"
  "configuredTagMatchesExpected=$configuredTagMatchesExpected"
  "conditionStatus=$conditionStatus"
  "reason=$reason"
  "ingressCount=$ingressCount"
  "tagPermissionRejected=$tagPermissionRejected"
  "rejectedRequestedTags=$($rejectedRequestedTags -join ',')"
  "nextAction=$nextAction"
  "serviceMetadataOnly=true"
}

if ($status -ne "ready") {
  exit 2
}

exit 0
