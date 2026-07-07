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

$status = "ready"
if ($missingKeys.Count -gt 0) {
  $status = "blocked"
}

$result = [ordered]@{
  status = $status
  namespace = $resolvedNamespace
  secretName = $resolvedSecretName
  requiredKeys = @($requiredKeys)
  presentKeys = @($presentKeys)
  missingKeys = @($missingKeys)
  keyNameOnly = $true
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
  "keyNameOnly=true"
}

if ($missingKeys.Count -gt 0) {
  exit 2
}

exit 0
