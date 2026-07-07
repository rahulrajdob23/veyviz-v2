param(
  [string]$Context = "",
  [string]$Namespace = "veyviz-runtime-config-smoke",
  [int]$TimeoutSeconds = 180,
  [switch]$Apply,
  [switch]$DryRunOnly,
  [switch]$Cleanup,
  [switch]$AllowProductionContext
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Test-BlockedKubeContext([string]$Name) {
  if (-not $Name) {
    return $true
  }

  $lower = $Name.ToLowerInvariant()
  $blockedPatterns = @(
    '(^|[-_/])prod(uction)?($|[-_/])',
    '(^|[-_/])live($|[-_/])',
    'app\.veyviz\.com',
    'veyviz-hub-vm',
    'veyviz_hub_with_dashboard'
  )

  foreach ($pattern in $blockedPatterns) {
    if ($lower -match $pattern) {
      return $true
    }
  }

  return $false
}

function Test-SafeValidationNamespace([string]$Name) {
  if (-not ($Name -match '^veyviz-runtime-config-[a-z0-9-]+$')) {
    return $false
  }

  $lower = $Name.ToLowerInvariant()
  $blockedNames = @(
    "default",
    "kube-system",
    "kube-public",
    "kube-node-lease",
    "veyviz-system",
    "veyviz-shared",
    "veyviz-prod",
    "veyviz-production"
  )

  if ($blockedNames -contains $lower) {
    return $false
  }

  if ($lower -match '(^|-)prod(uction)?($|-)') {
    return $false
  }

  return $true
}

function Invoke-Kubectl([string[]]$KubectlArgs) {
  & kubectl @KubectlArgs
  if ($LASTEXITCODE -ne 0) {
    throw "kubectl failed with exit code $LASTEXITCODE for args: $($KubectlArgs -join ' ')"
  }
}

function Invoke-KubectlCapture([string[]]$KubectlArgs) {
  $previousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $output = & kubectl @KubectlArgs 2>&1
    $exitCode = $LASTEXITCODE
    return @{
      Output = ($output | Out-String).Trim()
      ExitCode = $exitCode
    }
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
}

function Invoke-CanI([hashtable]$Check, [string[]]$ContextArgs, [string]$Namespace, [string]$ServiceAccount) {
  $verb = [string]$Check["Verb"]
  $resource = [string]$Check["Resource"]
  $expected = [string]$Check["Expected"]
  $scope = if ($Check.ContainsKey("Scope")) { [string]$Check["Scope"] } else { "" }

  $args = $ContextArgs + @("auth", "can-i", "--as=$ServiceAccount")
  if ($scope -ne "cluster") {
    $args += @("-n", $Namespace)
  }
  $args += @($verb, $resource)

  $result = Invoke-KubectlCapture $args
  $answer = ($result.Output -split "\s+" | Where-Object { $_ -eq "yes" -or $_ -eq "no" } | Select-Object -Last 1)
  if ($answer -ne $expected) {
    throw "Expected can-i $verb $resource => $expected, got '$($result.Output)'"
  }

  Write-Host "can-i $verb ${resource}: $answer"
}

function New-MergePatch([hashtable]$Patch) {
  return ($Patch | ConvertTo-Json -Compress -Depth 20)
}

function Patch-ConfigMap([hashtable]$PatchSpec, [string[]]$ContextArgs, [string]$Namespace, [string]$ServiceAccount) {
  $args = $ContextArgs
  if ($PatchSpec.AsController) {
    $args += @("--as=$ServiceAccount")
  }

  $patchFile = [System.IO.Path]::GetTempFileName()
  Set-Content -LiteralPath $patchFile -Value (New-MergePatch $PatchSpec.Payload) -NoNewline -Encoding UTF8

  $args += @(
    "-n",
    $Namespace,
    "patch",
    "configmap/$($PatchSpec.Name)",
    "--type=merge",
    "--patch-file",
    $patchFile
  )

  try {
    Write-Host "Patch smoke: $($PatchSpec.Patch)"
    Invoke-Kubectl $args
  } finally {
    Remove-Item -LiteralPath $patchFile -Force -ErrorAction SilentlyContinue
  }
}

function Require-ConfigMapDataContains(
  [string[]]$ContextArgs,
  [string]$Namespace,
  [string]$Name,
  [string]$JsonPath,
  [string[]]$Needles
) {
  $result = Invoke-KubectlCapture ($ContextArgs + @(
      "-n",
      $Namespace,
      "get",
      "configmap/$Name",
      "-o",
      "jsonpath=$JsonPath"
    ))

  if ($result.ExitCode -ne 0) {
    throw "kubectl get configmap/$Name failed: $($result.Output)"
  }

  foreach ($needle in $Needles) {
    if (-not $result.Output.Contains($needle)) {
      throw "Expected configmap/$Name data to contain '$needle', got: $($result.Output)"
    }
  }
}

function New-SyntheticRuntimeConfigConsumerManifest() {
  return @"
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: vernemq
  labels:
    runtime.veyviz.com/runtime-config-target: acl
spec:
  replicas: 0
  serviceName: vernemq
  selector:
    matchLabels:
      app.kubernetes.io/name: vernemq
  template:
    metadata:
      labels:
        app.kubernetes.io/name: vernemq
      annotations:
        runtime.veyviz.com/expected-acl-hash: sha256:pending
    spec:
      containers:
        - name: placeholder
          image: registry.k8s.io/pause:3.9
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: cloud-processor
  labels:
    runtime.veyviz.com/runtime-config-target: processor
spec:
  replicas: 0
  selector:
    matchLabels:
      app.kubernetes.io/name: cloud-processor
  template:
    metadata:
      labels:
        app.kubernetes.io/name: cloud-processor
      annotations:
        runtime.veyviz.com/processor-manifest-hash: sha256:pending
    spec:
      containers:
        - name: placeholder
          image: registry.k8s.io/pause:3.9
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: live-transcoder
  labels:
    runtime.veyviz.com/runtime-config-target: transcoder
  annotations:
    runtime.veyviz.com/expected-transcoder-manifest-hash: sha256:pending
spec:
  replicas: 0
  selector:
    matchLabels:
      app.kubernetes.io/name: live-transcoder
  template:
    metadata:
      labels:
        app.kubernetes.io/name: live-transcoder
    spec:
      containers:
        - name: placeholder
          image: registry.k8s.io/pause:3.9
"@
}

function Apply-SyntheticRuntimeConfigConsumers([string[]]$ContextArgs, [string]$Namespace) {
  Write-Host "Applying zero-replica synthetic runtime-config consumer workloads..."
  $manifest = New-SyntheticRuntimeConfigConsumerManifest
  $manifest | & kubectl @ContextArgs apply -n $Namespace -f -
  if ($LASTEXITCODE -ne 0) {
    throw "kubectl apply synthetic runtime-config consumers failed for '$Namespace'."
  }
}

function Patch-WorkloadHash(
  [string[]]$ContextArgs,
  [string]$Namespace,
  [string]$ServiceAccount,
  [string]$Kind,
  [string]$Name,
  [hashtable]$Annotations,
  [switch]$PodTemplate
) {
  $annotationPatch = @{}
  foreach ($key in $Annotations.Keys) {
    $annotationPatch[$key] = [string]$Annotations[$key]
  }

  if ($PodTemplate.IsPresent) {
    $payload = @{
      spec = @{
        template = @{
          metadata = @{
            annotations = $annotationPatch
          }
        }
      }
    }
  } else {
    $payload = @{
      metadata = @{
        annotations = $annotationPatch
      }
    }
  }

  Write-Host "Patch synthetic workload: $Kind/$Name"
  $patchFile = [System.IO.Path]::GetTempFileName()
  Set-Content -LiteralPath $patchFile -Value (New-MergePatch $payload) -NoNewline -Encoding UTF8
  try {
    Invoke-Kubectl ($ContextArgs + @(
      "--as=$ServiceAccount",
      "-n",
      $Namespace,
      "patch",
      "$Kind/$Name",
      "--type=merge",
      "--patch-file",
      $patchFile
    ))
  } finally {
    Remove-Item -LiteralPath $patchFile -Force -ErrorAction SilentlyContinue
  }
}

function Require-WorkloadAnnotation(
  [string[]]$ContextArgs,
  [string]$Namespace,
  [string]$Kind,
  [string]$Name,
  [string]$JsonPath,
  [string]$Expected
) {
  $result = Invoke-KubectlCapture ($ContextArgs + @(
      "-n",
      $Namespace,
      "get",
      "$Kind/$Name",
      "-o",
      "jsonpath=$JsonPath"
    ))

  if ($result.ExitCode -ne 0) {
    throw "kubectl get $Kind/$Name failed: $($result.Output)"
  }

  if ($result.Output -ne $Expected) {
    throw "Expected $Kind/$Name annotation to be '$Expected', got '$($result.Output)'"
  }
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).ProviderPath
$rbacValidator = Join-Path $repoRoot "tools\k8s\validate-runtime-config-controller-rbac.mjs"
$runtimeConfigBase = "deploy/k8s/base/runtime-config"
$controllerBase = "deploy/k8s/base/runtime-config-controller"

Push-Location $repoRoot
try {
  Write-Host "Validating runtime-config-controller static RBAC..."
  & node $rbacValidator
  if ($LASTEXITCODE -ne 0) {
    throw "RBAC static validation failed with exit code $LASTEXITCODE."
  }

  if (-not $Apply.IsPresent -and -not $DryRunOnly.IsPresent) {
    Write-Host "Skipped: server-side dry-run, namespace apply, RBAC can-i checks, request ConfigMap patch smoke, generated ConfigMap update smoke, status ConfigMap update smoke, degraded status smoke, controller reconcile observation, and workload rollout observation."
    Write-Host "Static validation passed. Re-run with -Apply for the disposable namespace live-cluster lane, or -DryRunOnly against an existing disposable namespace."
    exit 0
  }

  $contextArgs = @()
  if ($Context) {
    $contextArgs = @("--context", $Context)
  } else {
    $Context = (& kubectl config current-context).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $Context) {
      throw "Could not resolve current kubectl context. Pass -Context for a disposable cluster."
    }
  }

  if (-not $AllowProductionContext.IsPresent -and (Test-BlockedKubeContext $Context)) {
    throw "Refusing to apply runtime-config-controller validation to blocked context '$Context'. Pass a disposable local or test-cluster context."
  }

  if (-not (Test-SafeValidationNamespace $Namespace)) {
    throw "Refusing to apply runtime-config-controller validation to namespace '$Namespace'. Use a disposable namespace named veyviz-runtime-config-<purpose>."
  }

  $serviceAccount = "system:serviceaccount:${Namespace}:runtime-config-controller"

  if ($DryRunOnly.IsPresent -and -not $Apply.IsPresent) {
    Write-Host "Running server-side dry-run only in existing namespace '$Namespace' on context '$Context'..."
    Invoke-Kubectl ($contextArgs + @("apply", "--dry-run=server", "-n", $Namespace, "-k", $runtimeConfigBase))
    Invoke-Kubectl ($contextArgs + @("apply", "--dry-run=server", "-n", $Namespace, "-k", $controllerBase))
    Write-Host "Server-side dry-run passed. Skipped real apply and patch smokes."
    exit 0
  }

  Write-Host "Ensuring disposable namespace '$Namespace' on context '$Context'..."
  $namespaceYaml = & kubectl @contextArgs create namespace $Namespace --dry-run=client -o yaml
  if ($LASTEXITCODE -ne 0) {
    throw "kubectl create namespace dry-run failed for '$Namespace'."
  }
  $namespaceYaml | & kubectl @contextArgs apply -f -
  if ($LASTEXITCODE -ne 0) {
    throw "kubectl apply namespace failed for '$Namespace'."
  }

  Write-Host "Running server-side dry-run expectations..."
  Invoke-Kubectl ($contextArgs + @("apply", "--dry-run=server", "-n", $Namespace, "-k", $runtimeConfigBase))
  Invoke-Kubectl ($contextArgs + @("apply", "--dry-run=server", "-n", $Namespace, "-k", $controllerBase))

  Write-Host "Applying runtime-config and runtime-config-controller bases..."
  Invoke-Kubectl ($contextArgs + @("apply", "-n", $Namespace, "-k", $runtimeConfigBase))
  Invoke-Kubectl ($contextArgs + @("apply", "-n", $Namespace, "-k", $controllerBase))
  Apply-SyntheticRuntimeConfigConsumers $contextArgs $Namespace
  Invoke-Kubectl ($contextArgs + @(
      "-n",
      $Namespace,
      "get",
      "serviceaccount/runtime-config-controller",
      "role/runtime-config-controller",
      "rolebinding/runtime-config-controller",
      "configmap/runtime-config-request",
      "configmap/runtime-config-status",
      "configmap/runtime-config-mqtt-acl",
      "configmap/runtime-config-processor-cameras",
      "configmap/runtime-config-live-transcoder-cameras",
      "statefulset/vernemq",
      "deployment/cloud-processor",
      "deployment/live-transcoder"
    ))

  $canIChecks = @(
    @{ Verb = "get"; Resource = "configmap/runtime-config-request"; Expected = "yes" },
    @{ Verb = "get"; Resource = "configmap/runtime-config-status"; Expected = "yes" },
    @{ Verb = "update"; Resource = "configmap/runtime-config-status"; Expected = "yes" },
    @{ Verb = "patch"; Resource = "configmap/runtime-config-status"; Expected = "yes" },
    @{ Verb = "update"; Resource = "configmap/runtime-config-mqtt-acl"; Expected = "yes" },
    @{ Verb = "patch"; Resource = "configmap/runtime-config-mqtt-acl"; Expected = "yes" },
    @{ Verb = "update"; Resource = "configmap/runtime-config-processor-cameras"; Expected = "yes" },
    @{ Verb = "patch"; Resource = "configmap/runtime-config-processor-cameras"; Expected = "yes" },
    @{ Verb = "update"; Resource = "configmap/runtime-config-live-transcoder-cameras"; Expected = "yes" },
    @{ Verb = "patch"; Resource = "configmap/runtime-config-live-transcoder-cameras"; Expected = "yes" },
    @{ Verb = "get"; Resource = "deployment/cloud-processor"; Expected = "yes" },
    @{ Verb = "patch"; Resource = "deployment/cloud-processor"; Expected = "yes" },
    @{ Verb = "get"; Resource = "deployment/live-transcoder"; Expected = "yes" },
    @{ Verb = "patch"; Resource = "deployment/live-transcoder"; Expected = "yes" },
    @{ Verb = "get"; Resource = "statefulset/vernemq"; Expected = "yes" },
    @{ Verb = "patch"; Resource = "statefulset/vernemq"; Expected = "yes" },
    @{ Verb = "create"; Resource = "events"; Expected = "yes" },
    @{ Verb = "list"; Resource = "configmaps"; Expected = "no" },
    @{ Verb = "watch"; Resource = "configmaps"; Expected = "no" },
    @{ Verb = "delete"; Resource = "configmap/runtime-config-status"; Expected = "no" },
    @{ Verb = "update"; Resource = "configmap/runtime-config-request"; Expected = "no" },
    @{ Verb = "patch"; Resource = "configmap/runtime-config-request"; Expected = "no" },
    @{ Verb = "get"; Resource = "secrets"; Expected = "no" },
    @{ Verb = "patch"; Resource = "deployment/other-workload"; Expected = "no" },
    @{ Verb = "patch"; Resource = "statefulset/other-workload"; Expected = "no" },
    @{ Verb = "create"; Resource = "clusterrole/runtime-config-controller"; Expected = "no"; Scope = "cluster" }
  )

  Write-Host "Running RBAC can-i matrix as $serviceAccount..."
  foreach ($check in $canIChecks) {
    Invoke-CanI $check $contextArgs $Namespace $serviceAccount
  }

  $now = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
  $requestJson = @{
    generation = 9001
    targets = @("acl", "processor", "transcoder")
    requestedAt = $now
    requestedByActions = @("LiveSmokeRequest")
    mode = "shadow"
  } | ConvertTo-Json -Compress

  $statusJson = @{
    observedGeneration = 9001
    appliedGeneration = 9001
    mode = "shadow"
    lastReconcileAt = $now
    targets = @{}
    conditions = @(
      @{
        type = "Ready"
        status = "True"
        reason = "LiveSmokeStatus"
        message = "status ConfigMap update smoke"
      }
    )
  } | ConvertTo-Json -Compress -Depth 20

  $degradedStatusJson = @{
    observedGeneration = 9002
    appliedGeneration = 9001
    mode = "shadow"
    lastReconcileAt = $now
    targets = @{
      acl = @{
        state = "Degraded"
        reason = "InjectedSmoke"
        message = "LiveSmokeDegraded"
      }
    }
    conditions = @(
      @{
        type = "Ready"
        status = "False"
        reason = "LiveSmokeDegraded"
        message = "degraded status smoke"
      }
    )
  } | ConvertTo-Json -Compress -Depth 20

  $patches = @(
    @{
      Patch = "request"
      Name = "runtime-config-request"
      AsController = $false
      Payload = @{
        metadata = @{ annotations = @{ "runtime.veyviz.com/live-smoke" = "request" } }
        data = @{ "request.json" = "$requestJson`n" }
      }
    },
    @{
      Patch = "generated-acl"
      Name = "runtime-config-mqtt-acl"
      AsController = $true
      Payload = @{
        metadata = @{ annotations = @{ "runtime.veyviz.com/live-smoke" = "generated-acl" } }
        data = @{ "vmq.acl" = "# runtime-config-controller generated ConfigMap update smoke`n" }
      }
    },
    @{
      Patch = "generated-processor"
      Name = "runtime-config-processor-cameras"
      AsController = $true
      Payload = @{
        metadata = @{ annotations = @{ "runtime.veyviz.com/live-smoke" = "generated-processor" } }
        data = @{ "processor-cameras.json" = "[]`n" }
      }
    },
    @{
      Patch = "generated-transcoder"
      Name = "runtime-config-live-transcoder-cameras"
      AsController = $true
      Payload = @{
        metadata = @{ annotations = @{ "runtime.veyviz.com/live-smoke" = "generated-transcoder" } }
        data = @{ "live-transcoder-cameras.json" = "[]`n" }
      }
    },
    @{
      Patch = "status-ready"
      Name = "runtime-config-status"
      AsController = $true
      Payload = @{
        data = @{ "status.json" = "$statusJson`n" }
      }
    },
    @{
      Patch = "status-degraded"
      Name = "runtime-config-status"
      AsController = $true
      Payload = @{
        data = @{ "status.json" = "$degradedStatusJson`n" }
      }
    }
  )

  Write-Host "Running request ConfigMap patch smoke, generated ConfigMap update smoke, status ConfigMap update smoke, and degraded status smoke..."
  foreach ($patchSpec in $patches) {
    Patch-ConfigMap $patchSpec $contextArgs $Namespace $serviceAccount
  }

  Write-Host "Running synthetic active-consumer workload annotation patch smoke..."
  Patch-WorkloadHash $contextArgs $Namespace $serviceAccount "statefulset" "vernemq" @{
    "runtime.veyviz.com/expected-acl-hash" = "sha256:phase-12j-r2-acl"
  } -PodTemplate
  Patch-WorkloadHash $contextArgs $Namespace $serviceAccount "deployment" "cloud-processor" @{
    "runtime.veyviz.com/processor-manifest-hash" = "sha256:phase-12j-r2-processor"
  } -PodTemplate
  Patch-WorkloadHash $contextArgs $Namespace $serviceAccount "deployment" "live-transcoder" @{
    "runtime.veyviz.com/expected-transcoder-manifest-hash" = "sha256:phase-12j-r2-transcoder"
  }

  Require-ConfigMapDataContains $contextArgs $Namespace "runtime-config-request" "{.data.request\.json}" @("LiveSmokeRequest", '"mode":"shadow"')
  Require-ConfigMapDataContains $contextArgs $Namespace "runtime-config-status" "{.data.status\.json}" @("LiveSmokeDegraded", "Degraded")
  Require-ConfigMapDataContains $contextArgs $Namespace "runtime-config-mqtt-acl" "{.data.vmq\.acl}" @("generated ConfigMap update smoke")
  Require-WorkloadAnnotation $contextArgs $Namespace "statefulset" "vernemq" "{.spec.template.metadata.annotations.runtime\.veyviz\.com/expected-acl-hash}" "sha256:phase-12j-r2-acl"
  Require-WorkloadAnnotation $contextArgs $Namespace "deployment" "cloud-processor" "{.spec.template.metadata.annotations.runtime\.veyviz\.com/processor-manifest-hash}" "sha256:phase-12j-r2-processor"
  Require-WorkloadAnnotation $contextArgs $Namespace "deployment" "live-transcoder" "{.metadata.annotations.runtime\.veyviz\.com/expected-transcoder-manifest-hash}" "sha256:phase-12j-r2-transcoder"

  if ($Cleanup.IsPresent) {
    Write-Host "Deleting disposable namespace '$Namespace'..."
    Invoke-Kubectl ($contextArgs + @("delete", "namespace", $Namespace, "--timeout=$($TimeoutSeconds)s"))
  }

  Write-Host "Runtime-config-controller live validation lane passed for namespace '$Namespace' on context '$Context'."
  Write-Host "Synthetic active-consumer proof passed for vernemq, cloud-processor, and live-transcoder in the disposable namespace."
  Write-Host "Skipped: real production-candidate consumer workload rollout/reload proof, Mongo/topology snapshot proof, GKE/WIF/Secret Manager proof, and production readiness."
} finally {
  Pop-Location
}
