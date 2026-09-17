<#
.SYNOPSIS
  Deploy veyviz-staging. This is the only deployment target.

.DESCRIPTION
  There is no production. This wrapper exists because the underlying orchestrator is still
  named invoke-veyviz-product-greenfield-deploy.ps1 for historical reasons, and that name
  repeatedly led operators and agents to frame staging work as production work.

  The name is not the target. The orchestrator deploys whatever -EnvironmentName says.
  This wrapper pins it to veyviz-staging and forwards everything else unchanged, so there
  is no second implementation to drift.

.EXAMPLE
  ./tools/deploy/invoke-veyviz-staging-deploy.ps1 -Phase Foundation -TerraformAction Plan `
    -ConfirmBackupMode snapshot `
    -PrivateConfigPath C:/secure/veyviz-staging-greenfield.private.json `
    -GoogleCredentialsPath C:/secure/veyviz-staging-terraform-sa.json -Execute
#>
[CmdletBinding()]
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$Forward = @()
)

$ErrorActionPreference = 'Stop'

foreach ($argument in $Forward) {
  if ($argument -eq '-EnvironmentName') {
    throw 'Do not pass -EnvironmentName. This wrapper is veyviz-staging and there is no other target.'
  }
}

$orchestrator = Join-Path $PSScriptRoot 'invoke-veyviz-product-greenfield-deploy.ps1'
if (-not (Test-Path -LiteralPath $orchestrator)) {
  throw "Orchestrator not found at $orchestrator"
}

# Splatting a [string[]] binds POSITIONALLY, not by name: '-Execute' lands as the value of the
# next positional parameter and the real switch is silently dropped, so an operator asking for a
# real run gets a dry run and no error. Measured, not assumed. Only a hashtable splat binds names.
$forwarded = @{ EnvironmentName = 'veyviz-staging' }
for ($index = 0; $index -lt $Forward.Count; $index++) {
  $token = $Forward[$index]
  if ($token -notmatch '^-[A-Za-z]') {
    throw "Unexpected positional argument '$token'. Pass orchestrator options by name, for example -Phase Foundation."
  }
  $name = $token.Substring(1)
  $next = if ($index + 1 -lt $Forward.Count) { $Forward[$index + 1] } else { $null }
  if ($null -eq $next -or $next -match '^-[A-Za-z]') {
    $forwarded[$name] = [switch]$true
  }
  else {
    $forwarded[$name] = $next
    $index++
  }
}

# Staging's source comes from the connected GitHub repository, not from this machine.
# Defaulted here rather than left as a flag to remember, because the failure it prevents is
# silent and expensive: on 2026-08-12 the local 15 MB source upload to GCS stopped working
# entirely and cost a session. An operator can still override it, and passing an empty
# string restores the old local-upload path deliberately rather than by forgetting.
if (-not $forwarded.ContainsKey('SourceRepositoryResource')) {
  $forwarded['SourceRepositoryResource'] =
    'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v1'
}

Write-Host 'Target: veyviz-staging (the only deployment target).'
Write-Host "Build source: $($forwarded['SourceRepositoryResource'])"

& $orchestrator @forwarded
exit $LASTEXITCODE
