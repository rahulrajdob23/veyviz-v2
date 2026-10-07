$ErrorActionPreference='Stop'
$env:C01_C02_RUNTIME_LEASE='exclusive'
& (Join-Path $PSScriptRoot 'C08-20261007-fresh-isolate-ROOT-command02.ps1') -ReadySHA256 '9453985a9cb9fbf3ee006cdffef58f2fd99242f1e8f917e879fd3dde9ef72a2d' -Execute
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
