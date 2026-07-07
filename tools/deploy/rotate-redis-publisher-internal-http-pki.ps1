param(
  [string]$Namespace = "vevyiz-tenants",
  [string]$Release = "vevyiz-tenants",
  [string]$Chart = "deploy/helm/veyviz-hub",
  [string[]]$Values = @(
    "deploy/helm/veyviz-hub/values.yaml",
    "deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml"
  ),
  [string]$SecretName = "internal-http-pki",
  [switch]$SkipRestart,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$chartPath = Join-Path $repoRoot $Chart
$timestamp = Get-Date -Format "yyyyMMddHHmmss"
$backupName = "$SecretName-backup-$timestamp"
$tempPath = Join-Path ([System.IO.Path]::GetTempPath()) "$SecretName-redis-publisher-rotation-$timestamp.yaml"

$pkiConsumers = @(
  "alerts-service",
  "analytics-service",
  "api-gateway-alerts",
  "api-gateway-core",
  "device-identity-service",
  "forensics-service",
  "operations-ledger-service",
  "recordings-service",
  "reports-service",
  "topology-service",
  "watchlist-service"
)

function Resolve-RepoPath {
  param([string]$Path)

  if ([System.IO.Path]::IsPathRooted($Path)) {
    return $Path
  }

  return Join-Path $repoRoot $Path
}

function Invoke-Logged {
  param(
    [string]$FilePath,
    [string[]]$Arguments
  )

  Write-Host "RUN $FilePath $($Arguments -join ' ')"
  & $FilePath @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$FilePath failed with exit code $LASTEXITCODE"
  }
}

try {
  $valueArgs = @()
  foreach ($valueFile in $Values) {
    $valueArgs += @("-f", (Resolve-RepoPath $valueFile))
  }

  Write-Host "Creating backup Secret $Namespace/$backupName from $Namespace/$SecretName"
  if (-not $DryRun) {
    $secretJson = kubectl -n $Namespace get secret $SecretName -o json
    if ($LASTEXITCODE -ne 0) {
      throw "kubectl failed while reading $Namespace/$SecretName"
    }

    $secret = $secretJson | ConvertFrom-Json
    $secret.metadata.name = $backupName
    foreach ($field in @(
      "uid",
      "resourceVersion",
      "creationTimestamp",
      "generation",
      "managedFields",
      "ownerReferences",
      "selfLink"
    )) {
      if ($secret.metadata.PSObject.Properties.Name -contains $field) {
        $secret.metadata.PSObject.Properties.Remove($field)
      }
    }
    if ($secret.PSObject.Properties.Name -contains "immutable") {
      $secret.PSObject.Properties.Remove("immutable")
    }

    $secret | ConvertTo-Json -Depth 100 | kubectl -n $Namespace apply -f -
    if ($LASTEXITCODE -ne 0) {
      throw "kubectl failed while applying backup Secret $Namespace/$backupName"
    }
  }

  Write-Host "Rendering rotated $SecretName material to temp path outside the repo"
  $templateArgs = @(
    "template",
    $Release,
    $chartPath,
    "-n",
    $Namespace
  ) + $valueArgs + @(
    "--show-only",
    "templates/internal-http-pki.yaml"
  )

  if ($DryRun) {
    Write-Host "DRY RUN would render Helm PKI Secret to $tempPath"
    Write-Host "DRY RUN would apply the rotated Secret, adopt it with Helm while Redis stays disabled, and restart PKI consumers"
    exit 0
  }

  & helm @templateArgs > $tempPath
  if ($LASTEXITCODE -ne 0) {
    throw "helm template failed while rendering rotated internal HTTP PKI"
  }

  Invoke-Logged "kubectl" @("-n", $Namespace, "apply", "-f", $tempPath)

  $helmUpgradeArgs = @(
    "upgrade",
    $Release,
    $chartPath,
    "-n",
    $Namespace
  ) + $valueArgs + @(
    "--set",
    "redisPublisherBridge.enabled=false",
    "--set",
    "redisPublisherGateway.enabled=false",
    "--set",
    "redisPublisherGateway.tailscale.enabled=false",
    "--wait",
    "--timeout",
    "10m"
  )

  Write-Host "Adopting rotated $SecretName into Helm release history with Redis runtime disabled"
  Invoke-Logged "helm" $helmUpgradeArgs

  if (-not $SkipRestart) {
    foreach ($deployment in $pkiConsumers) {
      Invoke-Logged "kubectl" @("-n", $Namespace, "rollout", "restart", "deploy/$deployment")
    }

    foreach ($deployment in $pkiConsumers) {
      Invoke-Logged "kubectl" @("-n", $Namespace, "rollout", "status", "deploy/$deployment", "--timeout=10m")
    }
  }

  Invoke-Logged "powershell" @(
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    (Join-Path $repoRoot "tools\deploy\check-redis-publisher-gateway-pki.ps1"),
    "-Namespace",
    $Namespace,
    "-SecretName",
    $SecretName,
    "-Json"
  )

  Write-Host "Rotated and adopted $Namespace/$SecretName. Backup Secret: $backupName"
}
finally {
  if (Test-Path -LiteralPath $tempPath) {
    Remove-Item -LiteralPath $tempPath -Force
  }
}
