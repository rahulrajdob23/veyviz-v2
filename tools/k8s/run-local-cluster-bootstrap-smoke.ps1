param(
  [ValidateSet("render", "apply", "rollout-check")]
  [string]$Mode = "render",
  [string]$Context = "",
  [int]$TimeoutSeconds = 180,
  [switch]$Apply
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Get-KubeContextBlockReason([string]$Name) {
  if (-not $Name) {
    return "kubectl context is empty. Pass -Context with a local kind/k3d/minikube/docker-desktop/rancher-desktop/microk8s context."
  }

  $lower = $Name.ToLowerInvariant()
  $blockedContextMarkers = @(
    "gke_",
    "prod",
    "production",
    "veyviz-phase-3",
    "app.veyviz.com",
    "asia-south1",
    "veyviz-hub-vm",
    "google",
    "gcp"
  )

  foreach ($marker in $blockedContextMarkers) {
    if ($lower.Contains($marker)) {
      return "Refusing GKE/production context '$Name' because it contains blocked marker '$marker'. This smoke is local-only."
    }
  }

  $localMarkers = @(
    "kind-",
    "k3d-",
    "minikube",
    "docker-desktop",
    "rancher-desktop",
    "microk8s"
  )

  foreach ($marker in $localMarkers) {
    if ($lower.StartsWith($marker) -or $lower.Contains($marker)) {
      return ""
    }
  }

  return "Refusing non-local context '$Name'. Expected kind-, k3d-, minikube, docker-desktop, rancher-desktop, or microk8s."
}

function Invoke-Kubectl([string[]]$KubectlArgs) {
  & kubectl @KubectlArgs
  if ($LASTEXITCODE -ne 0) {
    throw "kubectl failed with exit code $LASTEXITCODE for args: $($KubectlArgs -join ' ')"
  }
}

function Write-SmokeChecked([string]$Message) {
  Write-Host "Checked: $Message"
}

function Write-SmokeSkipped([string]$Message) {
  Write-Host "Skipped: $Message"
}

function Write-SmokeBlocked([string]$Message) {
  Write-Host "Blocked: $Message"
}

function Write-SmokeNextManualCommand([string]$Command) {
  Write-Host "Next manual command: $Command"
}

function Invoke-SmokeRenderValidation {
  Write-Host "Running local cluster bootstrap smoke render validation..."
  & node $validator
  if ($LASTEXITCODE -ne 0) {
    throw "Render validation failed with exit code $LASTEXITCODE."
  }

  Write-SmokeChecked "rendered foundation, platform-core, and runtime-config-controller local smoke overlays with cloud bindings, GCP credentials, Secret Manager CSI wiring, and scaffold-only CRDs forbidden."
}

function Resolve-SmokeContext {
  if ($Context) {
    return $Context
  }

  $currentContext = (& kubectl config current-context).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $currentContext) {
    throw "Could not resolve current kubectl context. Pass -Context with a local cluster."
  }

  return $currentContext
}

function Assert-LocalSmokeContext([string]$Name) {
  $blockReason = Get-KubeContextBlockReason $Name
  if ($blockReason) {
    throw $blockReason
  }

  Write-SmokeChecked "kubectl context '$Name' passed strict local-only guard."
}

function Get-ContextArgs([string]$Name) {
  if ($Name) {
    return @("--context", $Name)
  }

  return @()
}

function Write-AlwaysSkipped {
  Write-SmokeSkipped "real app boot, auth, real DB/storage connectivity, GCP APIs, Workload Identity, Secret Manager, ingress/DNS, Istio sidecars, Velero backup/restore, GKE bootstrap, production readiness, and tenant data migration."
}

function Invoke-RenderMode {
  Invoke-SmokeRenderValidation
  Write-SmokeSkipped "cluster apply and rollout waits."
  Write-AlwaysSkipped
  Write-SmokeBlocked "none."
  Write-SmokeNextManualCommand "powershell -File tools/k8s/run-local-cluster-bootstrap-smoke.ps1 -Mode apply -Context <local-context>"
}

function Invoke-ApplyMode {
  $resolvedContext = Resolve-SmokeContext
  Assert-LocalSmokeContext $resolvedContext
  $contextArgs = Get-ContextArgs $resolvedContext

  Invoke-SmokeRenderValidation
  Write-Host "Applying local cluster bootstrap smoke to context '$resolvedContext'..."
  Invoke-Kubectl ($contextArgs + @("apply", "-k", $overlay))
  Write-SmokeChecked "applied local smoke overlay to context '$resolvedContext'."
  Write-SmokeSkipped "rollout waits."
  Write-AlwaysSkipped
  Write-SmokeBlocked "none."
  Write-SmokeNextManualCommand "powershell -File tools/k8s/run-local-cluster-bootstrap-smoke.ps1 -Mode rollout-check -Context $resolvedContext -TimeoutSeconds $TimeoutSeconds"
}

function Invoke-RolloutCheckMode {
  $resolvedContext = Resolve-SmokeContext
  Assert-LocalSmokeContext $resolvedContext
  $contextArgs = Get-ContextArgs $resolvedContext

  Invoke-SmokeRenderValidation

  $rollouts = @(
    @{ Namespace = "veyviz-local-platform-core"; Deployment = "web" },
    @{ Namespace = "veyviz-local-platform-core"; Deployment = "api-gateway-core" },
    @{ Namespace = "veyviz-local-platform-core"; Deployment = "topology-service" },
    @{ Namespace = "veyviz-local-platform-core"; Deployment = "keycloak" },
    @{ Namespace = "veyviz-local-runtime-config"; Deployment = "runtime-config-controller" }
  )

  foreach ($rollout in $rollouts) {
    $name = $rollout.Deployment
    $namespace = $rollout.Namespace
    Write-Host "Waiting for deployment/$name in namespace $namespace..."
    Invoke-Kubectl ($contextArgs + @(
        "-n",
        $namespace,
        "rollout",
        "status",
        "deployment/$name",
        "--timeout=$($TimeoutSeconds)s"
      ))
  }

  Write-SmokeChecked "rollout status passed for local smoke deployments in context '$resolvedContext'."
  Write-SmokeSkipped "kubectl apply."
  Write-AlwaysSkipped
  Write-SmokeBlocked "none."
  Write-SmokeNextManualCommand "kubectl --context $resolvedContext -n veyviz-local-platform-core get deploy,svc,pod"
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).ProviderPath
$validator = Join-Path $repoRoot "tools\k8s\validate-local-cluster-bootstrap-smoke.mjs"
$overlay = Join-Path $repoRoot "deploy\k8s\overlays\local-cluster-smoke"

try {
  if ($Apply.IsPresent) {
    if ($PSBoundParameters.ContainsKey("Mode") -and $Mode -ne "apply") {
      throw "Use either -Mode or -Apply. -Apply maps to -Mode apply and cannot be combined with -Mode $Mode."
    }

    $Mode = "apply"
  }

  Write-Host "Mode: $Mode"

  switch ($Mode) {
    "render" { Invoke-RenderMode }
    "apply" { Invoke-ApplyMode }
    "rollout-check" { Invoke-RolloutCheckMode }
  }
}
catch {
  Write-SmokeBlocked $_.Exception.Message
  Write-AlwaysSkipped
  Write-SmokeNextManualCommand "powershell -File tools/k8s/run-local-cluster-bootstrap-smoke.ps1 -Mode render"
  exit 1
}
