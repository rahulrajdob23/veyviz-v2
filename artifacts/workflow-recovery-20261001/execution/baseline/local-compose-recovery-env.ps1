# Dot-source in the parent-controlled process. No credential file is copied or printed.
$env:COMPOSE_ENV_FILE = 'E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1\.env.local.vm'
if (-not (Test-Path -LiteralPath $env:COMPOSE_ENV_FILE)) { throw 'Historical local env is absent' }
foreach ($recoveryTokenName in @('INTERNAL_SERVICE_TOKEN', 'IAM_INTERNAL_SERVICE_TOKEN', 'DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN', 'DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET', 'FORENSICS_SERVICE_JWT_SECRET', 'FORENSICS_DEPENDENCY_JWT_SECRET', 'POLICY_AUDIT_DB_PASSWORD', 'DEVICE_IDENTITY_DB_PASSWORD')) {
  if (-not [Environment]::GetEnvironmentVariable($recoveryTokenName, 'Process')) {
    $recoveryTokenBytes = [byte[]]::new(48)
    $recoveryGenerator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $recoveryGenerator.GetBytes($recoveryTokenBytes) } finally { $recoveryGenerator.Dispose() }
    [Environment]::SetEnvironmentVariable($recoveryTokenName, [BitConverter]::ToString($recoveryTokenBytes).Replace('-', '').ToLowerInvariant(), 'Process')
    [Array]::Clear($recoveryTokenBytes, 0, $recoveryTokenBytes.Length)
  }
}
$recoveryComposeFiles = @('docker-compose.vm.yml', 'docker-compose.vm.local-override.yml', 'artifacts/workflow-recovery-20261001/execution/baseline/compose.safe.override.yml', 'artifacts/workflow-recovery-20261001/execution/baseline/compose.current.override.yml')
$recoveryComposeArgs = @('--project-name', 'workflow-recovery-local', '--env-file', $env:COMPOSE_ENV_FILE)
foreach ($recoveryComposeFile in $recoveryComposeFiles) { $recoveryComposeArgs += @('-f', $recoveryComposeFile) }
$env:COMPOSE_PROJECT_NAME = 'workflow-recovery-local'
$env:COMPOSE_PARALLEL_LIMIT = '1'
