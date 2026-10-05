# Dot-source only in the parent of the separately approved isolated Analytics run.
# Reuse the existing local-compose recovery's process-only cryptographic key pattern.
$ErrorActionPreference = 'Stop'
foreach ($analyticsKeyName in @('FORENSICS_SERVICE_JWT_SECRET', 'FORENSICS_DEPENDENCY_JWT_SECRET')) {
  if (-not [Environment]::GetEnvironmentVariable($analyticsKeyName, 'Process') -and
      -not [Environment]::GetEnvironmentVariable($analyticsKeyName + '_FILE', 'Process')) {
    $analyticsKeyBytes = [Security.Cryptography.RandomNumberGenerator]::GetBytes(48)
    try { [Environment]::SetEnvironmentVariable($analyticsKeyName, [Convert]::ToHexString($analyticsKeyBytes).ToLowerInvariant(), 'Process') }
    finally { [Array]::Clear($analyticsKeyBytes, 0, $analyticsKeyBytes.Length) }
  }
}
