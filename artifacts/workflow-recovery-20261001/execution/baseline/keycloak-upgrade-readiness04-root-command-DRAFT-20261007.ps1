# ROOT ONLY after packet review and exclusive local lease; exact PG16 digest required in inherited env.
$ErrorActionPreference='Stop'
$dir=$PSScriptRoot
$packetPath=Join-Path $dir 'keycloak-upgrade-readiness04-packet-20261007.json'
$packetHash='6ec697b42402049278a21bf2c46fab08ed5774283417cd7de385eb7a9efdccc7'
function FileSHA256([string]$Path){
 $stream=[System.IO.File]::OpenRead($Path)
 $digest=[System.Security.Cryptography.SHA256]::Create()
 try{return ([BitConverter]::ToString($digest.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}
 finally{$stream.Dispose();$digest.Dispose()}
}
if((FileSHA256 $packetPath) -cne $packetHash){throw 'reviewed_upgrade_packet_changed'}
$packet=Get-Content -LiteralPath $packetPath -Raw|ConvertFrom-Json
foreach($pin in $packet.pins){if((FileSHA256 $pin.path) -cne $pin.sha256){throw 'consumed_upgrade_source_changed'}}
if($env:VYVIZ_KEYCLOAK_UPGRADE_POSTGRES_IMAGE -cnotmatch '^docker\.io/library/postgres@sha256:[a-f0-9]{64}$'){throw 'inherited_exact_postgres16_digest_required_before_launch'}
if($env:VYVIZ_KEYCLOAK_UPGRADE_POSTGRES_IMAGE -cne $packet.postgresImage){throw 'inherited_postgres16_digest_differs_from_reviewed_packet'}
$oldGate=$env:VYVIZ_NATIVE_KEYCLOAK_UPGRADE_GATE
$oldPin=$env:VYVIZ_KEYCLOAK_UPGRADE_PACKET_SHA256
try {
 $env:VYVIZ_NATIVE_KEYCLOAK_UPGRADE_GATE='root-reviewed-exclusive'
 $env:VYVIZ_KEYCLOAK_UPGRADE_PACKET_SHA256=$packetHash
 & node --max-old-space-size=100 (Join-Path $dir 'keycloak-upgrade-readiness04-runtime-20261007.cjs') $packetPath
 if($LASTEXITCODE -ne 0){throw 'actual_upgrade_failed; inspect typed retained-owner receipt before retry'}
}finally{
 $env:VYVIZ_NATIVE_KEYCLOAK_UPGRADE_GATE=$oldGate
 $env:VYVIZ_KEYCLOAK_UPGRADE_PACKET_SHA256=$oldPin
}
