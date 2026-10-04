$ErrorActionPreference = 'Stop'
$env:NODE_OPTIONS = '--max-old-space-size=512'
Set-Location 'E:/vw/veyviz-mobile-app-v2'
pnpm --filter @veyviz/shared run build *> (Join-Path $PSScriptRoot 'D07-shared-monitored-build.log')
exit $LASTEXITCODE
