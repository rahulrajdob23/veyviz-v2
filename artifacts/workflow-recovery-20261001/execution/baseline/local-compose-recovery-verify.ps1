param([switch]$Build)
# Parent execution gate: this file is prepared, never auto-run by artifact generation/validation.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/local-compose-recovery-env.ps1"
rtk proxy node "$PSScriptRoot/local-compose-recovery-validate.cjs"
if ($LASTEXITCODE -ne 0) { throw 'Recovery Compose configuration refused' }
if ($Build) {
  $recoveryProof = Get-Content "$PSScriptRoot/local-compose-recovery-proof.json" -Raw | ConvertFrom-Json
  foreach ($recoveryBuildService in $recoveryProof.serialBuildServices) {
    rtk proxy docker compose @recoveryComposeArgs build $recoveryBuildService
    if ($LASTEXITCODE -ne 0) { throw "Serial image build failed: $recoveryBuildService" }
  }
}
pnpm run release:docker:verify -- -EnvFile $env:COMPOSE_ENV_FILE -ComposeFiles ($recoveryComposeFiles -join ',') -BaseUrl https://hub.localtest.me -DefaultTenant demo -NoBuild
if ($LASTEXITCODE -ne 0) { throw 'Canonical local verifier failed; retain its exact evidence' }
