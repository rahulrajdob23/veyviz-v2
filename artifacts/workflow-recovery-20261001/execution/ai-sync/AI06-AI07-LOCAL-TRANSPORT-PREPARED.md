# AI06 / AI07 local transport — native prerequisite baseline

The runner `AI06-AI07-native-assignment-refusal.cjs` executes the actual supported service-client assignment update over authenticated local TCP, with native PostgreSQL identity rows/certificates and native Mongo Topology reference validation. The initial connector/site/agent/camera mappings are declared synthetic native store inputs. It supplies no capability validator and invents no grant.

Command from repository root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/ai-sync/AI06-AI07-native-assignment-refusal.cjs
```

Every run retains a UUID PostgreSQL/Mongo namespace and unique receipt, actual loaded source/dist hashes, sanitized boundary exceptions and bounded cleanup. These receipts are prerequisite diagnostics, not AI06/AI07 acceptance. Existing setup failures are retained.

## Source facts

- `services/device-identity/src/domain/device-identity-authority.service.ts:457–488` is the supported assignment save path. It uses the optional `AI_ASSIGNMENT_VALIDATOR` injected at constructor lines57–59.
- `services/device-identity/src/domain/service-client-ai-assignment.ts:122–225` checks tenant/device/camera/agent Topology mapping, `ai_jobs` purpose, active native certificate and requested owner capability/scope validation before granting. Missing validator produces503 at209–212. `validateOwnerReply`227–273 requires exact requested capability versions, bounded limits1–32, exact supported kinds and full scope/camera relation coverage.
- `services/device-identity/src/device-identity.module.ts` provides no `AI_ASSIGNMENT_VALIDATOR`. The only production references are its definition, optional injection and call; the existing focused spec explicitly tests fail-closed503 for absence.
- `services/device-identity/src/domain/ai-worker-authority.service.ts:155–202` emits wake associations only for an active native AI grant plus active connector MQTT certificate. A mere `topology_sync` purpose is insufficient for MQTT assignment authority.
- `services/topology/src/services/topology-sync-outbox.service.ts:259–274` reads actual runtime associations after native publication commit; failed wake leaves HTTPS polling authoritative.
- `services/topology/src/services/topology-sync-notice.ts` sends a strict, credential-free notice through the internal bridge HTTP door; `services/mqtt-bridge/src/ai-wake-publish.ts` verifies route/expiry/body and actual publisher completion.
- Actual connector source is `E:/vw/v41-connector/src/connector_enterprise/ai_wakeup.py`. `validate_notice` checks exact topic/association version/time; `AiWakeRelay.message` rejects retained and non-QoS1 notices and coalesces valid wakes. `LoopbackSender` uses fixed loopback port and dedicated HMAC key/response verification. `app.py:631–678` wires these real callbacks to MQTT; `mqtt_runtime.py:95–169` configures actual TLS client certificates with verification. This source will be read-only with `PYTHONDONTWRITEBYTECODE=1`.

## Broker readiness and preservation

Repo broker is **vernemq/vernemq:1.13.0**, not Mosquitto (`deploy/onprem/docker-compose.onprem.yml:931`). It uses client-certificate identity and ACLs,384MiB memory limit. No broker image or existing MQTT runtime was present. Parent authorized only this isolated pinned local test broker, unique container/loopback port and fixture-owned config/certificates, preserving all existing containers/volumes. Pull/start is held until the real assignment prerequisite is reproduced.

Read-only preflight at03:00 UTC: C free14,636,179,456bytes; E free24,683,761,664bytes; host free physical RAM1,404,772KiB. Existing container IDs: Redis `cb14618c0d64fa162319655a19570ed9fb67283eae66ae604c57d7eabc050bc6`; PostgreSQL `605fcfb735644907c209f1419787259b7a8eae60108783b7d746ac87775cc7f8`; RTSP `ca4023366819c6fa368d2fa9b84dfbcb3923b5035f5ecd0e7d26909f35fa2e33`. No modifications, pulls or broker startup yet.

## Required proof after prerequisite repair

Actual publication commit → actual authenticated bridge → real TLS broker → native connector courier → authenticated local loopback relay → worker's independently issued mTLS HTTPS owner pull. Assert returned cursor/change batch against independent cold owner rows. Duplicate/reordered/expired/old-association notices and absent broker/missed notice must preserve scoping and HTTPS reconciliation. Receipt/notice acceptance is never labeled worker Applied. Local worker is a declared protocol consumer, not an inference engine; its relay acknowledgment must follow genuine authoritative pull, never a canned204.

## Executed prerequisite

`AI06-AI07-assignment-refusal-2026-10-03T03-10-24.757Z-c5a14c4a-1ded-4c99-baae-87bc22f82c73.json`: EXIT0, five checks, `reproduced_gap`, all resources closed. Two real owner-issued certificates, actual Topology mapping acceptance, enable503, unchanged complete service-client row, no wake associations and independent cold certificate/client reads. Native PolicyAudit was compiled separately with installed TypeScript and exact `services/policy-audit/tsconfig.build.json` (EXIT0); no shared build or product edits. Earlier missing fixture Camera RTSP/IAM dependency/PolicyAudit compiled module/strict runtime envelope failures are retained.

Native fixture input was `{expectedAssociationVersion:0,action:'enable',connectorDeviceId:'connector-wake',connectorAgentId:'agent-wake',cameraRefs:['camera-wake'],scopeRefs:['site-wake'],requestedCapabilityVersions:{face_search:'v1'},kinds:['read_investigation']}`. It requests NO limit; limits belong to the validator reply. This deliberately unverified capability spelling proves the missing validator door only, not eligibility for a supported profile.

The separate owner-native supported face-search profile is `FORENSICS_FACE_SEARCH_CAPABILITY='forensics.face_search.v1'` (`forensics-ai-inbox.owner.ts:35`), input `veyviz.forensics.face-search-input.v1`, result `veyviz.forensics.face-search-result.v1`, kind `read_investigation`. Existing execution config stores owner-assigned numeric revision, state/mode, recipe/provider/model references. Those references are opaque; they are not a static assignment capability manifest. `getCurrent(tenantId,serviceClientId)` supplies real latest revision/state, and `revise` commits a native revision without requiring an already-active assignment, so a native source-owner validation door can avoid a circular dependency.

## Minimum source proposal, awaiting review

No existing production validator can simply be registered. The minimum honest implementation needs a trusted source-owner validation response. Proposed bounded **Forensics-only** supported profile: reject unknown capability IDs/versions/kinds; require the actual committed active execution configuration for the selected tenant/client; validate every selected camera/scope through existing native Topology mapping/site-or-zone validation; return native supported schema version, explicitly approved server capacity and actual owner configuration revision. No request echo as authority. Topology/Drawing observation profiles remain explicitly unavailable until a corresponding source-owner profile exists.

The current `AssignmentValidationRequest` omits `serviceClientId`, although actual Forensics configuration is keyed by that identity. A minimal extension must add the server-known clientId at the existing `prepareAssignment` call, not accept a second caller-supplied identity.

Potential narrow lease (not implemented): `services/device-identity/src/domain/service-client-ai-assignment.ts`/existing spec (trusted clientId forwarding); new native validator client+focused spec and `device-identity.module.ts` (provider registration); a Forensics internal validation handler/service beside existing execution config owner+focused spec; Topology reference-validation service/controller contract only if its existing relation reply cannot expose complete camera/site-or-zone relations. Reuse existing authenticated RPC clients, strict bounds and current authority functions. Capacity/version policy and exact command envelope need parent review before source edits. No broad public API, schema migration, grant fabrication or wake authority relaxation.

Repo-pinned broker pull completed EXIT0: `vernemq/vernemq:1.13.0`, digest `sha256:0810947d3c7cafd85b9a662e9dbdbaa6077d14cc9dc3da8d40c2d71466392307`. No container has been created or started. `AI06-AI07-connector-courier.py` parses successfully and uses unchanged real connector `mqtt_connect`/`AiWakeRelay`/`LoopbackSender`, TLS verification enabled, secrets stdin-only and `PYTHONDONTWRITEBYTECODE=1`. Runtime/authenticated relay and actual owner pull remain to be executed; no receipt acceptance is called Applied.
