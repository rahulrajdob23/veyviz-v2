param(
  [string]$Namespace = "vevyiz-tenants",
  [string]$SecretName = "internal-http-pki",
  [string]$InputJsonPath,
  [switch]$Json
)

$ErrorActionPreference = "Stop"

$requiredKeys = @(
  "internal-http-ca.crt",
  "node-extra-ca-bundle.crt",
  "redis-publisher-gateway.crt",
  "redis-publisher-gateway.key"
)

$caPrivateKeyName = "internal-http-ca.key"

if ([string]::IsNullOrWhiteSpace($InputJsonPath)) {
  $resolvedNamespace = kubectl -n $Namespace get secret $SecretName -o jsonpath="{.metadata.namespace}"
  if ($LASTEXITCODE -ne 0) {
    throw "kubectl failed while reading secret namespace for $Namespace/$SecretName"
  }

  $resolvedSecretName = kubectl -n $Namespace get secret $SecretName -o jsonpath="{.metadata.name}"
  if ($LASTEXITCODE -ne 0) {
    throw "kubectl failed while reading secret name for $Namespace/$SecretName"
  }

  $presentKeysTemplate = '{{range $k,$v := .data}}{{$k}} {{end}}'
  $presentKeysText = kubectl -n $Namespace get secret $SecretName -o "go-template=$presentKeysTemplate"
  if ($LASTEXITCODE -ne 0) {
    throw "kubectl failed while reading secret key names for $Namespace/$SecretName"
  }

  $presentKeys = @($presentKeysText -split "\s+" | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Sort-Object)
} else {
  $rawSecret = Get-Content -Raw -LiteralPath $InputJsonPath
  $secret = $rawSecret | ConvertFrom-Json

  $resolvedNamespace = $secret.metadata.namespace
  if ([string]::IsNullOrWhiteSpace($resolvedNamespace)) {
    $resolvedNamespace = $Namespace
  }

  $resolvedSecretName = $secret.metadata.name
  if ([string]::IsNullOrWhiteSpace($resolvedSecretName)) {
    $resolvedSecretName = $SecretName
  }

  $presentKeys = @()
  if ($null -ne $secret.data) {
    $presentKeys = @($secret.data.PSObject.Properties.Name | Sort-Object)
  }
}

$missingKeys = @(
  foreach ($key in $requiredKeys) {
    if ($presentKeys -notcontains $key) {
      $key
    }
  }
)

$caPrivateKeyPresent = $presentKeys -contains $caPrivateKeyName
$gatewayKeyMissing = ($missingKeys -contains "redis-publisher-gateway.crt") -or ($missingKeys -contains "redis-publisher-gateway.key")

$status = "ready"
$repairMode = "none"
$canAppendSignedGatewayCert = $false
$nextAction = "No PKI repair required; rerun Redis publisher activation preflight."

if ($missingKeys.Count -gt 0) {
  $status = "blocked"

  if ($gatewayKeyMissing -and $caPrivateKeyPresent) {
    $repairMode = "append-signed-gateway-cert"
    $canAppendSignedGatewayCert = $true
    $nextAction = "Use the existing internal-http-ca.key in the operator-owned secret-material flow to sign redis-publisher-gateway.crt and add redis-publisher-gateway.crt/key to internal-http-pki without printing PEM material."
  } elseif ($gatewayKeyMissing) {
    $repairMode = "full-rotation-required"
    $nextAction = "Rotate or recreate approved internal-http-pki material for all internal HTTP services, including redis-publisher-gateway; the existing CA private key is not present in this Kubernetes Secret, so an append-only signed Redis gateway cert cannot be produced from this Secret alone."
  } else {
    $repairMode = "repair-required"
    $nextAction = "Repair missing internal-http-pki required key names through the approved secret-material process before enabling Redis publisher gateway."
  }
}

$result = [ordered]@{
  status = $status
  namespace = $resolvedNamespace
  secretName = $resolvedSecretName
  requiredKeys = @($requiredKeys)
  presentKeys = @($presentKeys)
  missingKeys = @($missingKeys)
  caPrivateKeyName = $caPrivateKeyName
  caPrivateKeyPresent = [bool]$caPrivateKeyPresent
  canAppendSignedGatewayCert = [bool]$canAppendSignedGatewayCert
  repairMode = $repairMode
  keyNameOnly = $true
  nextAction = $nextAction
}

if ($Json) {
  $result | ConvertTo-Json -Compress
} else {
  "status=$status"
  "namespace=$resolvedNamespace"
  "secretName=$resolvedSecretName"
  "requiredKeys=$($requiredKeys -join ',')"
  "presentKeys=$($presentKeys -join ',')"
  "missingKeys=$($missingKeys -join ',')"
  "caPrivateKeyName=$caPrivateKeyName"
  "caPrivateKeyPresent=$caPrivateKeyPresent"
  "canAppendSignedGatewayCert=$canAppendSignedGatewayCert"
  "repairMode=$repairMode"
  "keyNameOnly=true"
  "nextAction=$nextAction"
}

if ($status -ne "ready") {
  exit 2
}

exit 0
