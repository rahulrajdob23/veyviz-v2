# ROOT ONLY after source review and exclusive local owner admission. Public transport reads only.
$ErrorActionPreference='Stop'
$runtimePath=Join-Path $PSScriptRoot 'keycloak-upgrade-readiness05-transport-20261007.cjs'
if((Get-FileHash -LiteralPath $runtimePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne '028a1e850fd6133625651aea312ba7ba7f30edbf869af114ed63586bee06a875'){throw 'reviewed_transport_source_changed'}
$transportFreeBytes=[double](& node -e "process.stdout.write(String(require('node:os').freemem()))")
if($LASTEXITCODE -ne 0 -or $transportFreeBytes -lt (1856*1048576)){throw 'root_transport_capacity_below_1856MiB'}
$oldTransportGate=$env:VYVIZ_NATIVE_KEYCLOAK_TRANSPORT_GATE
try{
 $env:VYVIZ_NATIVE_KEYCLOAK_TRANSPORT_GATE='root-reviewed-exact-owners'
 & node --max-old-space-size=100 $runtimePath
 if($LASTEXITCODE -ne 0){throw 'public_transport_control_failed; inspect public receipt before any retry'}
}finally{$env:VYVIZ_NATIVE_KEYCLOAK_TRANSPORT_GATE=$oldTransportGate}
