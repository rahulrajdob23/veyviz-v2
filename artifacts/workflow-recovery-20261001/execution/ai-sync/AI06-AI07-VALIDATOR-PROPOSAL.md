# Native assignment validator: exact reproduced prerequisite

No product edits in this packet. Native proof: `AI06-AI07-assignment-refusal-2026-10-03T03-10-24.757Z-c5a14c4a-1ded-4c99-baae-87bc22f82c73.json`, five checks, EXIT0, all cleanup complete.

## Current request / reply

Current `AssignmentValidationRequest` is the normalized selection minus `action` and `expectedAssociationVersion`, plus tenantId:

```typescript
{ tenantId, connectorDeviceId, connectorAgentId, cameraRefs, scopeRefs,
  requestedCapabilityVersions: Record<string,string>,
  kinds: ('observation_analysis'|'read_investigation')[] }
```

It omits **serviceClientId** even though source configuration is client-bound. Existing native reply:

```typescript
{ validationRevision:string, capabilityVersions:Record<string,string>,
  capabilityLimits:Record<string,number>,
  scopeCameraRelations:{scopeRef:string,cameraRef:string}[], kinds }
```

`validateOwnerReply` requires exact capability keys/versions, limits integers1–32, requested kinds included, at most10000 relations, no unselected references and coverage for every selected camera/scope. The persisted grant uses the reply's limits and the selection's kinds. Limits are NOT requested by a client.

Actual failure fixture selected camera-wake/agent-wake/site-wake, connector-wake, worker-wake with native ai_jobs+topology_sync purposes and separate active owner-issued certificates. Its spelling `{face_search:'v1'}` was deliberately unverified. Native refusal demonstrates absent validator regardless of whether that spelling would be eligible; it is not a supported-profile success test.

## Existing supported owner profile

Forensics native owner implements `forensics.face_search.v1` (`forensics-ai-inbox.owner.ts:35`); schema literals `veyviz.forensics.face-search-input.v1` and `veyviz.forensics.face-search-result.v1`; result/request kind `read_investigation`. `ForensicsAiExecutionConfigService.getCurrent(tenantId,serviceClientId)` reads the actual latest committed execution configuration revision/state/mode/recipe/provider/model. `revise` commits before any assignment is required, allowing validation without a circular grant. No existing code publishes an assignment capability-version manifest or capacity policy.

Native Topology reference owner already validates selected tenant-owned camera/agent/site mappings and `validateAiCameraScope` checks exact camera-to-site/zone associations. Those functions are reusable authority; the request itself is not authority. A generic scopeRef can name a site or zone, so ambiguous owner IDs must refuse rather than guess a scope kind. Empty/unknown/cross-tenant/mismatched scopes refuse.

## Minimum bounded extension for review

1. Add the **server-known clientId** to `AssignmentValidationRequest` at the existing `prepareAssignment` call. No new caller identity selector.
2. Add a trusted internal source-owner endpoint for one implemented profile, returning its native compiled schema version and real current configuration revision; refuse unsupported keys/versions/kinds and missing/disabled/revoked execution config. Define an explicit server capacity ceiling before implementation. Current1–32 schema bounds alone are not a capacity authority. A conservative1 is a possible new approved policy, not an already-proved product fact.
3. Use the existing Topology owner mapping/scope checks to construct complete selected camera/scope relations. Do not echo caller relations or make all combinations true. The persisted grant remains current owner validated; request/source/result authorization keeps its existing checks.
4. Register one actual authenticated native validator client under `AI_ASSIGNMENT_VALIDATOR` in DeviceIdentityModule. Preserve expectedAssociationVersion CAS, transaction/audit, installationRef/sessionEpoch rotation and fail-closed missing-owner behavior.

Exact candidate leases: DeviceIdentity `domain/service-client-ai-assignment.ts`/existing spec, `device-identity.module.ts`, NEW native validator client/focused spec; Forensics `services/forensics-ai-execution-config.service.ts` and existing internal owner controller/focused spec for the validation door; Topology `services/topology-reference-validation.service.ts` and existing domain controller/service/spec only if an additive verified-relation reply is required. No public API/model/migration/provider framework is needed. Unknown Drawing/observation profiles remain unavailable until the corresponding source owner actually supports them.

Current anchors: assignment `6b3ca233e605d65cf5ac5d3df68ab0bca4ecb5784e9fb941c0ac91dcc30fcf6e`; DeviceIdentity authority `cde156087eb51691523ad4b805e41c4b02ced6f6555e84b64ff62d160e0070f4`; module `6f74994326b129bbd429139055201e320789376c6d90c51b2eedc9f4cd359348`; Topology reference validation `7e4a5324c7b8b3d113ac4087647c8984ef372fa44f1f70681c85d1bb038458f3`; Forensics execution config `4e5b9d0fa338d6ac8970ad7fd4ae8da28b40b0cfe5e9a82752c3c4e89aa88d71`.

Named evaluator `typesafe/jev-1.13-20260917` selected source-owner contract0.53 versus insufficient evidence0.47, confidence0.37. It assigned zero to copied grant and removed authority requirement. This is uncertain planning advice, not implementation validation or acceptance.

## Transport readiness

Pinned VerneMQ1.13.0 image now available, digest `sha256:0810947d3c7cafd85b9a662e9dbdbaa6077d14cc9dc3da8d40c2d71466392307`. Actual image declares volumes `/vernemq/data`, `/vernemq/etc`, `/vernemq/log`; runtime cleanup must remove ONLY verified fixture-owned anonymous mounts and preserve original8 refs. All3 existing container IDs/8 volumes preserved in `AI06-AI07-broker-preservation-27095996-12d8-410d-b994-04916f51ef1d.json`. No broker container started. Connector actual native TLS/courier source and local HMAC protocol are located and launcher parses, but native publication cannot emit an eligible wake until the assignment source door exists. Nothing is labeled Applied.
