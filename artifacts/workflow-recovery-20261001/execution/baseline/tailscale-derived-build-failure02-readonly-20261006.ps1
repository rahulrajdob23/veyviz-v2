$ErrorActionPreference='Stop'
$taskReader=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'tailscale-derived-build-failure-readonly-20261006.ps1') -Raw
$taskReader=$taskReader.Replace('0bd2869b-d81c-42b0-9724-770b6763e8f0','f2c53f59-1969-4aa3-96dc-6ac3e91d60ac').Replace('tailscale-derived-actual-build-failure-20261006.json','tailscale-derived-actual-build-failure02-20261006.json')
$taskReader=$taskReader.Replace(('Join-Path '+[char]36+'PSScriptRoot '),('Join-Path '+"'"+$PSScriptRoot+"' "))
& ([ScriptBlock]::Create($taskReader))
