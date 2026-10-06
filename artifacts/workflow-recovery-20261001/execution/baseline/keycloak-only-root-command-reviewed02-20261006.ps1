$ErrorActionPreference='Stop'
Import-Module 'C:\Windows\System32\WindowsPowerShell\v1.0\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1'
& (Join-Path $PSScriptRoot 'keycloak-only-root-command-DRAFT-20261006.ps1')
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
