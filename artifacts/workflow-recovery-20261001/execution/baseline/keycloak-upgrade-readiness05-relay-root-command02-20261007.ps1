# ROOT ONLY after source review and exclusive local owner admission. Public OIDC over raw TEST relay only.
$ErrorActionPreference='Stop'
$runtimePath=Join-Path $PSScriptRoot 'keycloak-upgrade-readiness05-relay-public02-20261007.cjs'
if((Get-FileHash -LiteralPath $runtimePath -Algorithm SHA256).Hash.ToLowerInvariant() -cne 'd8f3e9f36e70451ea173c1d704ab8dda97779253cecfc2de861154d5b55c3927'){throw 'reviewed_relay_runtime_changed'}
$relayFreeBytes=[double](& node -e "process.stdout.write(String(require('node:os').freemem()))")
if($LASTEXITCODE -ne 0 -or $relayFreeBytes -lt (1856*1048576)){throw 'root_relay_capacity_below_1856MiB'}
$oldRelayGate=$env:VYVIZ_NATIVE_KEYCLOAK_RELAY_GATE
try{
 $env:VYVIZ_NATIVE_KEYCLOAK_RELAY_GATE='root-reviewed-exact-owners'
 & node --max-old-space-size=100 $runtimePath
 if($LASTEXITCODE -ne 0){throw 'public_relay_control_failed; inspect public receipt before any retry'}
}finally{$env:VYVIZ_NATIVE_KEYCLOAK_RELAY_GATE=$oldRelayGate}
