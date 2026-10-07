# Recordings exact candidate boundary — prepared only

Candidate `recordings-service@sha256:f14136dee0f57763153148cf1e63f9335a638d4a99a17151ce9b5aba61e4b952`, source `d16ff265daa5317733ec487808b2bea3f306296e`, original build `5b33a6d3-3abb-487d-8d57-d1784a259e9e`; signing `0c66a3a5-dc1e-44a1-8313-4fe7ac8bf18b` has all 14 steps SUCCESS and saved security Critical=0. Exact source, signing, security, SBOM and provenance pins are in `request01.json`.

The closed V07 main/cold/ObjectId evidence stays closed. Its owner and domain TS preimages are reproduced byte-exact from Git `c658e307c` and saved here; the patch explains the only two current compiled mismatches. The delta adds optional `includeAvailability`: authenticated strict `true` reaches the owner, after tenant/camera/bucket/key authorization; an SDK metadata result becomes available/missing/unknown, with error or natural 500ms timeout returning unknown. Default metadata never probes storage. No ingest/report/signing behavior changed in this diff.

The extractor reuses all seven AST functions from the existing qualified Gateway extract03 helper. It copies only Recordings/Contracts/Shared/DataAuthority dist and their package metadata, with no node_modules tree. An exact cached digest is required; the extractor cannot pull. The owned container is created with readonly rootfs, memory128MiB, CPU0.25, network none, no mounts/ports, and `/bin/false`; it is never started. The private destination is fresh `C:/secure/acceptance-recordings-f141-compiled-20261007-extract01`.

Pins:

- Request `recordings-native-boundary-20261007-request01.json`: `e4e301e0051946ed12ba73a98b94ab0b4c185026d4394fac631ed2969ad16181`.
- Extractor `recordings-native-boundary-20261007-extract01.ps1`: `4b7d0be5bca2a0118579f653a85e466a48fc097c5094612b9c7a22842a0d41c9`.
- Runner `recordings-native-boundary-20261007-runner01.cjs`: `f524a761b279394b79af71dd9b3dc4ebf0e2b95a88f96ddda7535e1574d759e9`.
- Runtime recipe `recordings-native-boundary-20261007-runtime-recipe01.json`: `febc4e69e79b7fad8526fcd199e37e49813f01db460ba4f5198e16bfcfd6b65b`.
- Exact source patch `recordings-native-boundary-20261007-exact-V07-source-delta01.patch`: `c9331f4bfd2f1b9ae2f741d043392898c35c3f0433dc8a12256b54efcc5745cc`.

Root-only commands, from `E:/vw/veyviz-mobile-app-v2`, under the appropriate exclusive lease and qualified PowerShell 7.6.5:

```powershell
# Pure pin/physical-inventory admission; no Docker calls.
& 'C:/Program Files/PowerShell/7/pwsh.exe' -NoProfile -File artifacts/workflow-recovery-20261001/execution/baseline/recordings-native-boundary-20261007-extract01.ps1 -RequestPath E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/recordings-native-boundary-20261007-request01.json -RequestSha256 e4e301e0051946ed12ba73a98b94ab0b4c185026d4394fac631ed2969ad16181

# Root grants RECORDINGS_BYTE_EXTRACTION_LEASE=exclusive before this effectful call.
& 'C:/Program Files/PowerShell/7/pwsh.exe' -NoProfile -File artifacts/workflow-recovery-20261001/execution/baseline/recordings-native-boundary-20261007-extract01.ps1 -RequestPath E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/recordings-native-boundary-20261007-request01.json -RequestSha256 e4e301e0051946ed12ba73a98b94ab0b4c185026d4394fac631ed2969ad16181 -Execute -RootByteExtractionLease

# Only after exact never-started container removal and independent root readback.
rtk proxy node --max-old-space-size=128 artifacts/workflow-recovery-20261001/execution/baseline/recordings-native-boundary-20261007-runner01.cjs --prepare-runtime E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/recordings-native-boundary-20261007-runtime-recipe01.json febc4e69e79b7fad8526fcd199e37e49813f01db460ba4f5198e16bfcfd6b65b
```

Preparation refuses any raw native JavaScript delta and compares package JSON semantically. It pins actual extracted inventories, all145 source inputs, unchanged V07 proof, existing tests, and nine direct dependency versions against the native SBOM. No class imports, database connections or runtime tests occur during preparation. If any native JS differs, review that exact delta before binding; do not bypass the guard.

Root reviews the emitted `runtime-request01.json`, writes a new ROOT copy with `rootReviewed:true`, captures its SHA256, grants `RECORDINGS_NATIVE_BOUNDARY_LEASE=exclusive`, and executes:

```powershell
rtk proxy node --max-old-space-size=256 artifacts/workflow-recovery-20261001/execution/baseline/recordings-native-boundary-20261007-runner01.cjs --run <absolute ROOT request path> <ROOT request SHA256>
```

The focused run uses native Domain/Recordings/Storage/MediaOwner/Schema classes, a fresh random owned Mongo database, and actual installed GCS SDK GETs to loopback. It reuses the existing strict-true/default/available/missing/unknown/500ms/authorization test oracles with physical responses and real owner rows. The original three databases are BSON-hashed unchanged. It also directly reuses existing `V05-actual-consumer-contract-tail-20261006.cjs` `signedOwnerExpiry`: actual SDK ephemeral RSA signature, natural expiry before opening and on a new Range, and issuer reissue of the same retained synthetic bytes. Human authentication proxies remain unchanged; no human signing route is invoked. Exact native executed hashes are captured without modifying JavaScript bytes.

Required closure: same exact stopped extraction container removed without force; independent absence readback; owned HTTP sockets and listener physically closed; delayed SDK leaf timers drained; random owned database dropped and absent; owned and original Mongo clients closed; native aliases removed; inherited environment restored; original compiled distributions raw-exact. No rerun until these pass.

Only preparation and `node --check` syntax checks ran in this agent. Docker/DB/network/runtime tests/build/cloud/sign actions=0. This component does not close V05, prove native app playback, qualify third-party whole bytes, or establish whole-image/staging runtime acceptance.
