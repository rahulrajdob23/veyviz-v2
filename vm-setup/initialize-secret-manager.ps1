param(
  [string]$ProjectId = "",
  [string]$SecretPrefix = "veyviz-prod",
  [switch]$Rotate
)

$ErrorActionPreference = "Stop"

if (-not $ProjectId) {
  $ProjectId = (gcloud config get-value project).Trim()
}

if (-not $ProjectId) {
  throw "ProjectId is required."
}

function New-HexSecret {
  param([int]$Bytes = 32)
  $buffer = New-Object byte[] $Bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
  return ([System.BitConverter]::ToString($buffer) -replace '-', '').ToLowerInvariant()
}

function New-BcryptHash {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Plaintext
  )

  $result = ""

  if (Get-Command caddy -ErrorAction SilentlyContinue) {
    try {
      $result = (& caddy hash-password --plaintext $Plaintext 2>$null | Out-String).Trim()
      if ($LASTEXITCODE -eq 0 -and $result -match '^\$2[aby]\$') {
        return $result
      }
    }
    catch {
    }
  }

  if (Get-Command docker -ErrorAction SilentlyContinue) {
    try {
      $result = (& docker run --rm caddy:2.10.2 caddy hash-password --plaintext $Plaintext 2>$null | Out-String).Trim()
      if ($LASTEXITCODE -eq 0 -and $result -match '^\$2[aby]\$') {
        return $result
      }
    }
    catch {
    }
  }

  if (Get-Command py -ErrorAction SilentlyContinue) {
    try {
      $result = (& py -c "import bcrypt, sys; print(bcrypt.hashpw(sys.argv[1].encode(), bcrypt.gensalt(rounds=14)).decode())" $Plaintext 2>$null | Out-String).Trim()
      if ($LASTEXITCODE -eq 0 -and $result -match '^\$2[aby]\$') {
        return $result
      }
    }
    catch {
    }
  }

  if (Get-Command python -ErrorAction SilentlyContinue) {
    try {
      $result = (& python -c "import bcrypt, sys; print(bcrypt.hashpw(sys.argv[1].encode(), bcrypt.gensalt(rounds=14)).decode())" $Plaintext 2>$null | Out-String).Trim()
      if ($LASTEXITCODE -eq 0 -and $result -match '^\$2[aby]\$') {
        return $result
      }
    }
    catch {
    }
  }

  throw "Could not generate KEYCLOAK_ADMIN_BASIC_AUTH_HASH automatically. Install caddy, run Docker, or install Python bcrypt, then rerun this script."
}

function Ensure-Secret {
  param(
    [string]$Name,
    [string]$Value
  )

  $exists = & cmd /c "gcloud.cmd secrets describe $Name --project=$ProjectId --format=value(name) 2>NUL"
  if (-not $exists) {
    gcloud secrets create $Name --project=$ProjectId --replication-policy="automatic" | Out-Null
  }

  $versionCountRaw = & cmd /c "gcloud.cmd secrets versions list $Name --project=$ProjectId --format=value(name) 2>NUL"
  $hasVersion = -not [string]::IsNullOrWhiteSpace($versionCountRaw)

  if ($Rotate -or -not $hasVersion) {
    $tempFile = [System.IO.Path]::GetTempFileName()
    try {
      [System.IO.File]::WriteAllText($tempFile, $Value)
      gcloud secrets versions add $Name --project=$ProjectId --data-file=$tempFile | Out-Null
    }
    finally {
      Remove-Item $tempFile -ErrorAction SilentlyContinue
    }
  }
}

function Test-SecretHasVersion {
  param(
    [string]$Name
  )

  $exists = & cmd /c "gcloud.cmd secrets describe $Name --project=$ProjectId --format=value(name) 2>NUL"
  if ([string]::IsNullOrWhiteSpace($exists)) {
    return $false
  }
  $versionCountRaw = & cmd /c "gcloud.cmd secrets versions list $Name --project=$ProjectId --format=value(name) 2>NUL"
  return (-not [string]::IsNullOrWhiteSpace($versionCountRaw))
}

Write-Host "Enabling Secret Manager API for $ProjectId..."
gcloud services enable secretmanager.googleapis.com --project=$ProjectId

$adminGatePasswordSecretName = "$SecretPrefix-idp-admin-basic-auth-password"
$adminGateHashSecretName = "$SecretPrefix-idp-admin-basic-auth-hash"
$needsAdminGateBootstrap = $Rotate -or -not (Test-SecretHasVersion -Name $adminGatePasswordSecretName) -or -not (Test-SecretHasVersion -Name $adminGateHashSecretName)

$lokiPasswordSecretName = "$SecretPrefix-loki-basic-auth-password"
$lokiHashSecretName = "$SecretPrefix-loki-basic-auth-hash"
$needsLokiBootstrap = $Rotate -or -not (Test-SecretHasVersion -Name $lokiPasswordSecretName) -or -not (Test-SecretHasVersion -Name $lokiHashSecretName)

$adminGatePassword = ""
$adminGateHash = ""
if ($needsAdminGateBootstrap) {
  $adminGatePassword = New-HexSecret 24
  $adminGateHash = New-BcryptHash -Plaintext $adminGatePassword
}

$lokiPassword = ""
$lokiHash = ""
if ($needsLokiBootstrap) {
  $lokiPassword = New-HexSecret 24
  $lokiHash = New-BcryptHash -Plaintext $lokiPassword
}

$secretDefinitions = @(
  @{ Name = "$SecretPrefix-internal-service-token"; Value = (New-HexSecret 32) },
  @{ Name = "$SecretPrefix-metrics-internal-token"; Value = (New-HexSecret 32) },
  @{ Name = "$SecretPrefix-keycloak-admin-password"; Value = (New-HexSecret 24) },
  @{ Name = "$SecretPrefix-forensics-db-password"; Value = (New-HexSecret 24) },
  @{ Name = "$SecretPrefix-keycloak-bridge-client-secret"; Value = (New-HexSecret 24) },
  @{ Name = $adminGatePasswordSecretName; Value = $adminGatePassword },
  @{ Name = $adminGateHashSecretName; Value = $adminGateHash },
  @{ Name = $lokiPasswordSecretName; Value = $lokiPassword },
  @{ Name = $lokiHashSecretName; Value = $lokiHash },
  @{ Name = "$SecretPrefix-redis-password"; Value = (New-HexSecret 24) },
  @{ Name = "$SecretPrefix-auth-redis-password"; Value = (New-HexSecret 24) },
  @{ Name = "$SecretPrefix-redis-occupancy-writer-password"; Value = (New-HexSecret 24) },
  @{ Name = "$SecretPrefix-turn-pass"; Value = (New-HexSecret 24) },
  @{ Name = "$SecretPrefix-turn-cli-password"; Value = (New-HexSecret 24) },
  @{ Name = "$SecretPrefix-mediamtx-publish-pass"; Value = (New-HexSecret 24) },
  @{ Name = "$SecretPrefix-mediamtx-read-pass"; Value = (New-HexSecret 24) }
)

foreach ($secret in $secretDefinitions) {
  Ensure-Secret -Name $secret.Name -Value $secret.Value
}

Write-Host "Secret Manager bootstrap complete."
Write-Host "Managed secrets:"
foreach ($secret in $secretDefinitions) {
  Write-Host " - $($secret.Name)"
}
Write-Host ""
Write-Host "Operator note:"
Write-Host " - Retrieve the browser basic-auth password from secret: $SecretPrefix-idp-admin-basic-auth-password"
Write-Host " - The runtime consumes only the hash secret: $SecretPrefix-idp-admin-basic-auth-hash"
Write-Host " - Retrieve the Loki basic-auth password from secret: $SecretPrefix-loki-basic-auth-password"
Write-Host " - The runtime consumes only the hash secret: $SecretPrefix-loki-basic-auth-hash"
