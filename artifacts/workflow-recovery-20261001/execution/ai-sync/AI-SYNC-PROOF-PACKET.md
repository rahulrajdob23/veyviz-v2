# AI synchronization owner proof — prepared, not run

Exclusive artifact lease. Product sources are unchanged. Parent alone launches these commands after the current serial builds. Both runners retain UUID-named receipts alongside the latest receipt; fixture databases remain retained. Node syntax checks pass. An expected independent owner-oracle mismatch produces exit 1 and a failed receipt; it must not be promoted to a family pass.

From `E:/vw/veyviz-mobile-app-v2`:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/ai-sync/ai04-last-good-real-mongo.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/ai-sync/ai05-withdrawal-real-mongo.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/ai-sync/ai-sync-real-owners.cjs
```

Run separately and serially. AI04 is the minimal report reproduction. AI05 independently invokes actual `saveDraft`/`publishDraft` for two versions, `deletePublished` for the latest, then a cold actual `TopologySyncService.getSnapshot`. The full runner covers connected owner portions of AI01–AI05. No pre-build is requested while product source is frozen.

Standalone AI04 requires compiled Topology/shared/contracts and Mongo only. Standalone AI05 requires compiled Topology/Analytics/shared/contracts and Mongo; its actual Analytics capability controller runs on a dynamic loopback TCP port. Full runner additionally requires compiled Gateway/DeviceIdentity and isolated PostgreSQL. Root dependencies must be installed; compiled files were found and frozen in `prepared-source-hashes.json` (60 hashes, no missing files). Mongo is the retained replica set at loopback51469. PostgreSQL is loopback51470/user `workflow_forensics`/root DB `workflow_forensics_root`.

The full runner creates UUID fixture DBs, applies the existing DeviceIdentity migration, and retains them. No environment secret input is required. Generated token/CSR/private key remain in process; the actual DeviceIdentity owner stores its local CA through its existing PostgreSQL authority model. No keys, JWTs, bootstrap tokens or PEMs are written to artifacts.

## Exact source authority

| Evidence | Source and one-based ranges | Meaning and limit |
| --- | --- | --- |
| Snapshot read timestamp and watermark | `services/topology/src/services/topology-sync.service.ts:44–129` | Single session/snapshot transaction; sequential entity reads and latest sequence within the same snapshot. Criteria limited to selected latest published calibration version. |
| Cursor bounds and whole publication paging | same file `131–218` | Expired/future cursor returns410; nominal page finishes its tail correlation group; event payload and publicationId replayed. Filtered entityTypes remain filtered; harness requests the full group without a filter. |
| Owner envelope authorization | `services/topology/src/domains/topology/topology.service.ts:495–515`; controller `topology.controller.ts:133–141` | Internal token and tenant required. No per-camera assignment authority is supplied to these two routes. |
| Gateway forwarding/admission | `services/api-gateway/src/api/topology/topology-sync.service.ts:22–47`; `topology-sync.controller.ts:18–45` | Tenant/internal-token forwarding; service-client principal and topology capability at controller. Fixture HTTPS edge invokes actual forwarding but is not the complete deployed ingress/OIDC pipeline. |
| Report schema | `libs/contracts/src/ai-wakeup-v1.ts:300–313` | Strict routing, associationVersion, family, opaque revision/cursor, applied/rejected status and required rejection reason. No rule-hash proof, worker readback or external application validation. |
| Received report vs applied revision | `services/topology/src/services/ai-sync-report.service.ts:40–66,91–195`; `models/ai-sync-report.model.ts:1–48` | Cursor checked against retained history; unique latest report key; ordered upsert rejects older/conflicting reports. **Current source passes every report.revision as appliedRevision even when rejected.** The independent oracle expects the last-good applied revision to remain while latest rejection/cursor advance. |
| Current association validation | `services/api-gateway/src/api/topology/ai-sync.service.ts:63–217`; controller `ai-sync.controller.ts:17–54` | Actual owner registry and current enabled association version; machine mTLS principal, topology capability; tenant/client/version mismatches denied. Topology association lacks connector/camera fields; these must not be claimed independently validated. |
| Capabilities and topology association | `services/device-identity/src/domain/device-identity-authority.service.ts:33–46,392–422,778–842` | `topology_sync` maps to `topology.sync.read`. Association is tenant/client/version/enabled, not camera-specific. Registry persisted through actual owner PostgreSQL. |
| Bootstrap and certificate authority | same authority file `494–519,582–672`; `domain/certificate-authority.service.ts:42–119` | Actual one-time bootstrap token consumption, CSR verification/strong key, owner-issued certificate and URI SAN, actual certificate row. Worker key generated in process; no human credentials substituted. |
| Certificate status | `services/api-gateway/src/auth/mtls-certificate-status.service.ts:317–374`; `service-client-mtls-identity.ts:20–105` | Identity resolved from real verified peer DER; fresh owner certificate/registration check and actual runtime permissions. Fresh mode is deliberate for revocation proof; default TTL cache behavior is not claimed. |
| Publication/withdrawal | `services/topology/src/services/camera-calibrations.service.ts:173–393`; `drawing-revisions.service.ts`; `topology-sync-outbox.service.ts:46–80,141–195,259–275` | Actual reviewed two-rule canonical publication and transactional events. Runtime capabilities from actual Analytics handler. MQTT explicitly disabled in fixture; durable replay is proved separately from wake. |
| Potential withdrawal snapshot defect | `camera-calibrations.service.ts:243–285,324–393` and snapshot `78–85,108–129` | Earlier version rows retain published status; latest delete marks only its row deleted. Snapshot may choose an older remaining published row. Harness records this independent oracle; no actual failure is claimed before execution. |

## Independent acceptance oracles

1. **AI01 owner portions:** real PostgreSQL service-client capability registration → one-time token → RSA CSR → owner-issued active certificate → verified HTTPS snapshot and actual certificate status read. Valid certificate without topology capability, missing/untrusted certificate, revoked certificate and tenant override refuse without report/event writes. Initial site/camera rows are labeled Mongo store fixtures. Actual assigned external worker setup remains unproved: the exercised topology capability is tenant-wide, and no worker implementation is available.
2. **AI02:** barrier after the snapshot's first actual session read → actual revision2 publication → remaining snapshot reads. Snapshot must retain revision1 and its watermark; actual changes after that watermark must equal revision2's complete persisted event batch/payloads. No worker application claim.
3. **AI03:** nominal limit1 returns every member of the actual correlation group and exact replay. Event IDs, cursor and payloads are independently compared with the persisted owner event batch. No synthetic product success responses.
4. **AI04:** good applied report at cursorN → rejected later report at cursorM → fresh Mongo connection. Latest status/reason/received cursor must advance and **appliedRevision must remain good**. Current source suggests this will fail. Stale/conflicting report denials must preserve the cold row, later valid correction must persist, exact replay must deduplicate. Correction overwrites latest report; historical rejection audit and independent worker activation are explicitly unproved.
5. **AI05 owner portions:** received-only cursor checkpoint → no worker requests/wake while actual revisions publish and latest version is withdrawn → reload checkpoint and resume all exact persisted events/tombstones. Snapshot after withdrawal must not revive an old calibration. A labeled retention deletion inside the UUID store then forces410 and requires snapshot-watermark recovery. This proves owner replay/reconciliation, not a deployed worker's durable applied checkpoint or physical network restart.

## Proof limits and next gate

No repository implementation of the external worker's snapshot consumption, atomic application, last-good active configuration or durable applied checkpoint was found in the source trace. A report receipt is a worker assertion, not independent application proof. The controlled HTTPS client is an input/fault seam and stores only a received cursor. Complete AI01–AI05 acceptance still needs the actual external worker implementation/access and independent active revision readback, plus the actual ingress setup where required. No family pass is inferred from owner correctness or synthetic input alone.

Receipts contain source and compiled-module SHA256s, harness hashes, UUID database names, stage markers and sanitized failures. Real persisted owner reads determine every check. Unexpected startup failures leave a sanitized stage/receipt rather than a fabricated product result. No server/test/build is launched during preparation.
