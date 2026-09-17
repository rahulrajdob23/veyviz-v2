param(
  [Parameter(Mandatory = $true)]
  [int]$Revision,
  [string]$Release = 'vevyiz-tenants',
  [string]$Namespace = 'vevyiz-tenants',
  [switch]$Execute
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$manifestPath = Join-Path ([System.IO.Path]::GetTempPath()) "veyviz-rollback-$Revision-$PID.yaml"

try {
  & helm get manifest $Release --namespace $Namespace --revision $Revision |
    Set-Content -LiteralPath $manifestPath -Encoding utf8
  if ($LASTEXITCODE -ne 0) { throw "Unable to read Helm revision $Revision" }

  & node (Join-Path $repoRoot 'tools\deploy\validate-production-rollback-target.mjs') `
    --manifest $manifestPath
  if ($LASTEXITCODE -ne 0) { throw "Helm revision $Revision is not an approved authority-safe rollback target" }

  if (-not $Execute) {
    Write-Output "Validated only. Re-run with -Execute to roll back to revision $Revision."
    exit 0
  }

  & helm rollback $Release $Revision --namespace $Namespace --wait --timeout 20m
  if ($LASTEXITCODE -ne 0) { throw "Helm rollback to revision $Revision failed" }
} finally {
  if (Test-Path -LiteralPath $manifestPath) {
    Remove-Item -LiteralPath $manifestPath -Force
  }
}
