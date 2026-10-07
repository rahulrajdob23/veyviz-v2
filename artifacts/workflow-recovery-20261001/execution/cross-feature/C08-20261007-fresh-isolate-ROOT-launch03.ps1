$ErrorActionPreference='Stop'
$env:ROOT_C08_FRESH_ADOPT='approved'
$env:C01_C02_RUNTIME_LEASE='exclusive'
& (Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-ROOT-command03.ps1') -ReadySHA256 'f08eac0aebcabb837e5e10ab732fce1f2e3fa5e9d3416d99c38c9d09a8a952f2' -Adopt -Execute
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
