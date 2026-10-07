# ROOT ONLY after source review; caller grants the exclusive persisted-upgrade lease.
$ErrorActionPreference='Stop';Set-StrictMode -Version Latest
if($PSVersionTable.PSVersion.ToString() -cne '7.6.5'){throw 'qualified_engine_required'}
if($env:VYVIZ_NATIVE_KEYCLOAK_PERSISTED_RELAY10_LEASE -cne 'exclusive-root-owner-start'){throw 'explicit_root_exclusive_lease_required'}
$packetPath=Join-Path $PSScriptRoot 'keycloak-persisted-qualified-relay10-20261007-packet.json'
$packetHash='e86442c87794822d3bb8abdb169714bf1bd201184424a0b9f4fe35216cf8791f'
if((Get-FileHash -LiteralPath $packetPath).Hash.ToLowerInvariant() -cne $packetHash){throw 'reviewed_packet_changed'}
$packet=Get-Content -LiteralPath $packetPath -Raw|ConvertFrom-Json
foreach($pin in $packet.pins){if((Get-FileHash -LiteralPath $pin.path).Hash.ToLowerInvariant() -cne $pin.sha256){throw 'frozen_consumed_source_changed'}}
if(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'keycloak-persisted-qualified-relay10-20261007-actual.json')){throw 'immutable_attempt_already_recorded_do_not_replay'}
$sample=& node --max-old-space-size=40 -e 'process.stdout.write(String(require("node:os").freemem()))'
if($LASTEXITCODE -ne 0 -or $sample -cnotmatch '^[0-9]+$'){throw 'fresh_memory_sample_required'}
if([double]$sample -lt 1952*1024*1024){throw 'root_startup_reserve_below_1952_no_owner_effects'}
$oldGate=$env:VYVIZ_NATIVE_KEYCLOAK_UPGRADE_GATE;$oldPin=$env:VYVIZ_KEYCLOAK_UPGRADE_PACKET_SHA256
try{
 $env:VYVIZ_NATIVE_KEYCLOAK_UPGRADE_GATE='root-reviewed-exclusive'
 $env:VYVIZ_KEYCLOAK_UPGRADE_PACKET_SHA256=$packetHash
 & node --max-old-space-size=96 (Join-Path $PSScriptRoot 'keycloak-persisted-qualified-relay10-20261007-runtime.cjs') $packetPath
 if($LASTEXITCODE -ne 0){throw 'actual_persisted_upgrade_failed_inspect_exact_retained_owner_receipt_no_blind_retry'}
}finally{$env:VYVIZ_NATIVE_KEYCLOAK_UPGRADE_GATE=$oldGate;$env:VYVIZ_KEYCLOAK_UPGRADE_PACKET_SHA256=$oldPin}
