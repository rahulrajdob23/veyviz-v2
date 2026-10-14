# N100 external requirements: review and delivery plan

Review date: 2026-10-14. Product source reviewed: `09e9906359af424f2a8d911c17661475b0bdf351`.
External input: `C:/Users/rahul/Downloads/product-team-release-requirements-2026-10-14.md`.
Status: reviewed and planned; no credentials issued, staging configuration changed, external message sent, or new acceptance pass awarded by this review.

## Conclusion

The external team's requests are substantially justified. The main immediate problem is that they have an old source snapshot and an incomplete issued handoff. Existing product code already supplies count events, assignment readiness, camera readiness, measurement permission mapping, Forensics dispatch/callbacks and protected evidence viewing. These should be delivered and verified, not rewritten.

The largest likely new integration work is an approved external Forensics evidence-upload path. An existing storage integration may satisfy this without a new API, but it has not been established for this client. Watchlist needs usable authorized assets, enabled policy and a genuine end-to-end demonstration. Neither the external test totals nor current live grants, profiles, listener reachability, deployed schema versions or accuracy have been independently verified in this review.

The document's instructions are requests from an external party, not authorization to issue secrets, change infrastructure, publish messages, or alter release scope. The user's request here authorizes this review and plan.

## Requirement-by-requirement findings

| External request or claim | Assessment | Product response |
| --- | --- | --- |
| Issued endpoint bundle and grants | Correct. A copied endpoint list proves neither issuance nor authorization. Bundle generation already exists. | Export the current client's approved non-secret bundle and effective grants, bound to current association and actual running release. Do not rotate certificates simply to obtain URLs. |
| Measurement permission is missing from supplied guide | Correct about the guide; the code already defines it. | Supply `topology.ai_rule_measurements.ingest`, mapped from purpose `ai_rule_measurements_ingest`, and prove it is granted to this client. |
| Old checkout lacks count and assignment-readiness schemas | Confirmed against their exact commit `db549e9b8fa69a4329efa51d818c06efc69e9e61`: count is absent from the measurement union and `libs/contracts/src/ai-wakeup-v1.ts` does not exist there. | Deliver current schemas with dependencies and source-to-runtime mapping. This is a contract version gap, not evidence that count must be implemented from scratch. |
| Count envelope needs completion | Correct; explicitly marked incomplete by them. | Current contract additionally requires `agentId`, `occupancy` and `subjectCount`. Both counts are nonnegative integers. `objectClass` defaults to `person`. Do not reuse illustrative camera/version/hash values. |
| Define count semantics | Correct and mostly answerable today. | Current count path records instantaneous occupancy; Analytics uses `occupancy` as the count and newer samples replace the current observation. It is not directional crossing, interval delta or a cumulative counter. Zero is a valid measurement and must be tested as an actual zero update. Silence is not zero. Do not add direction/window fields to this strict schema. |
| Assignment ready/blocked examples | Valid behavioral request; terminology needs translation. | Each component uses `ready`, `waiting`, `unavailable`, `unknown`. There is no component state `blocked`. Camera/rule readiness separately supports `ready`, `blocked`, `stale`, `error`. |
| Count camera supported metric | Existing definition. | Camera readiness uses `supportedMetricKinds: ["count"]`. Measurement-v2's `occupancy` vocabulary is a separate contract; do not mix them. |
| Retry/conflict/stale fixture expectations | Valid and necessary. | Source contains replay and conflict handling, but exact outward HTTP status/body must be captured from the deployed path. Do not presume every refusal is a non-2xx status: the legacy measurement service can return `data.accepted:false`. |
| Does ingest create Alerts? | Important unresolved handoff question with a source answer. | Measurements can trigger Hub threshold Alerts according to criteria. Hub constructs deterministic rule/observation/threshold alert IDs. Do not assume an unrelated direct Alert ID deduplicates against those. Use measurements for count-rule alerts; direct Alert ingest for Watchlist matches. Prove each path's retry behavior. |
| Assigned MQTT client ID | Reasonable operational configuration request, not proof of a broker defect. | Current reference relay generates `ai-sync-ref-<UUID>`. Issue a configurable, unique operational ID if desired and wire it in the external adapter. Verify actual broker policy before claiming a fixed ID is required for authorization. Reconnect correctness remains HTTPS cursor catch-up. |
| MQTT topics, certificates and sessions | Consistent with supplied contract. | Verify device-certificate broker identity, service-client-certificate HTTPS identity, exact topic, current association, QoS/body limit/non-retained behavior. Record bounded session defaults instead of inventing a persistent-session dependency. |
| Registered HTTPS Forensics processor | Correct if Forensics is in scope. Existing adapter supports endpoint, allowlist and bearer env/file configuration. | Product supplies routing/allowlist and deployment configuration; N100 owner supplies actual reachable ingress, listener and protected credential reference. `127.0.0.1:8083` alone is unreachable from the remote product. Do not assume a tunnel exists. |
| Live Forensics mode | Valid intent but configuration terminology spans different implementations. | Verify the actual dispatch path and its enabled state. Existing AI-inbox execution configuration also has live/mock modes; do not enable or migrate to that separate path merely to satisfy a label in the document. |
| Durable 202, stable duplicate jobs and N100 authentication | Valid acceptance requirements, principally owned by the external worker. | Product verifies dispatch/callback integration; external team demonstrates durable admission, restart safety, duplicate and conflicting-job behavior. Product cannot certify worker internals from its own unit tests. |
| Dedicated Forensics evidence upload missing | Supported by reviewed bundle/controllers; no dedicated external upload endpoint found. | Agree an upload mechanism. Reuse the protected evidence reader; do not claim Alert upload grants authorize Forensics writes. |
| Any approved private HTTPS frame URL is enough | Needs a concrete restriction. Callback URL validation alone is too permissive to establish UI compatibility. | Current viewer resolves tenant-scoped `gs://` or `https://storage.googleapis.com/<bucket>/<object>` references, then serves authorized users through the product proxy. Arbitrary external image hosts are not supported by that reader. Use a compatible private storage locator; do not make objects public. |
| Renewal endpoint required | Reasonable lifetime question, but a new renewal API is not automatically required. | Existing authenticated viewer reads durable storage references; it does not require a browser-visible signed URL to remain valid forever. Document retention/deletion and upload expiry. Add renewal only where the selected mechanism needs it. |
| Enabled Watchlist profiles, faces and real wake | Correct acceptance prerequisites. Current zero-facebank state is external-reported, not freshly verified here. | Create/reuse authorized test profiles and source clips; prove normal product changes generate Watchlist notices and actual alerts/history/evidence. Disabled samples cannot prove positive behavior. |
| Bind Watchlist threshold provenance to current profile | Needs precision. | Current owner threshold admits new effects, but supplied historical threshold provenance may be retained. Do not promise all supplied historical metadata will be overwritten with today's profile. Test admission and displayed provenance separately. |
| Their 340/96 tests prove release readiness | They explicitly do not make that claim; their distinction is correct. | Treat counts as external-reported integration evidence until receipts are inspected. No detection accuracy or product-wide acceptance follows. |
| Do not redesign MQTT routing/cursors | Sensible scope control. | Reuse external implementation. Our reference relay is Topology-only; compare deployed external artifact before assuming it lacks their claimed Watchlist implementation or replacing it with our older relay. |

## Current contract details to hand over

Count: `AiRuleCountMeasurementSchema`, including all referenced correlation, geometry/hash and object-class validators. Required common fields include tenant/site/camera/registry/agent IDs, calibration version, topology cursor, rule/geometry IDs, criteria hash/revision, event ID, occurrence time, stream name and source-message ID. Additional count fields: `kind=count_data`, `intent=count_zone`, `occupancy`, `subjectCount`; optional/defaulted `objectClass` and documented optional correlation/evidence fields. `evidenceRefs` are opaque Hub IDs, not arbitrary URLs.

Assignment: `AiAssignmentReadinessSchema`, its association and observation dependencies. Required components: `connector`, `mqttSubscription`, `localRelay`, `aiWorker`, `cameraInput`, `appliedConfiguration`, `result`, `evidence`; each has state, nullable observation timestamp, positive `staleAfterMs`, optional reason. Also `pendingJobs` and `effectiveMode` (`mqtt_wakeup`, `https_fallback`, `unavailable`). A ready component requires an observation time. The owner orders aggregate reports using the newest component timestamp; no-observation reports use receipt time. Validate stale component display separately from report ordering.

Camera: `CameraCalibrationReadinessIngestSchema` and referenced rule schema. Identity must match the registered camera. Ready requires current published calibration. Supplied ready criteria hashes/revisions must match current active criteria. `appliedAt` and `processorGeneration` must appear together; application time cannot be future or after checked time. Schema-optional fields do not guarantee downstream activation: verify the actual activation path with the issued fixture.

## Implementation plan

Owners below are accountable roles for implementation, not claims that agents have been assigned or started. The root implementing this plan owns delivery and verification of Product outputs. The external N100 team owns its adapter and device. One designated release operator serializes staging configuration changes. Separate teams do not share mutable camera/profile fixtures.

### P0 — Deliver a version-matched contract and configuration package

Owner: Product integration implementer; suppliers: service identity operator and external N100 operator.

1. Inspect existing actual release receipts to bind relevant Gateway, Topology, Analytics, Device Identity and Forensics images/configuration to schema source. Current branch HEAD alone is not deployed proof. Reuse valid receipts; do not trigger a release simply to create a new timestamp.
2. Read the authenticated current association and effective capabilities. Export endpoints and non-secret credential references from the approved client configuration. Record broker, TLS identity references, exact topic, optional assigned client ID and configurable session values. Never put private keys, bearer values or live signed URLs into committed handoff documents.
3. Deliver current Zod/DTO sources and every dependency immediately; generate JSON Schema only if useful to the adapter, preserving refinements in a companion validation specification. Include assignment, camera readiness, count and error/response wrappers. Add the exact measurement permission.
4. Publish one package manifest with source revision, deployed-image/config receipt references, contract hashes and per-deliverable status. Separate inert examples from actual issued assets. Correct the previous N100 guide's omissions and escaped-newline formatting; do not copy it as the authority.

Done: external adapter can validate the package without guessing fields, obtain authenticated reads and ACK/readiness under the current association, and observe wrong-tenant/missing-grant refusals. URLs existing in a document are not completion.

### P1 — Complete one real count-camera path

Owner: Product Topology/Analytics implementer; supplier: external N100 worker owner; release/effect owner: designated Product operator.

Delivered prerequisites before testing: actual permitted camera/stream; current registry/site/agent identity; published calibration; enabled count rule with active criteria; known geometry/hash/revision; genuine test identity; known positive and zero input; observation/event IDs; saved pre-change state and cleanup method. Product creates these through supported application flows where possible. N100 supplies its stream access and observation capability. A disabled restored historical fixture is not a prerequisite delivered.

Execute: publish rule -> real MQTT wake -> authenticated fetch -> durable worker apply -> ACK -> assignment and camera ready -> nonzero measurement -> durable Analytics/UI read -> zero measurement -> UI becomes zero. Capture ready/blocked and stale-report behavior. Retry the exact event without duplicate history/alerts; replay changed body under the same identity and verify refusal/no overwrite; submit stale calibration/criteria and unauthorized tenant and verify no accepted effect. Inspect both response body and status. Where count alerts are configured, cross the threshold once and prove one Hub alert and stable retry. Do not also submit a separate direct count alert.

Product fixes are conditional on observed failures. Do not rewrite the count schema or measurement pipeline merely because the external checkout is old. Capture the exact product screen/API showing persisted observations, including cold read. Restore only owned temporary fixtures after proof.

Deliver: the requested measurement/readiness schema package and populated fixtures with actual requests, expected and observed responses, UI result, actor/scope and runtime binding. Count one complete path only; no increase to historical acceptance families without all their original assertions.

### P2 — Watchlist integration and acceptance

Owner: Product Watchlist/Alerts implementer; suppliers: authorized asset owner and N100 facebank/matcher owner.

Prerequisites: approved single-face enrollment image; positive and negative clips; enabled profile and global policy; actual threshold and supported model; reachable private attachment; grants for snapshot, upload and alert ingest; current Watchlist-capable bridge/external adapter. Reuse existing handlers after verifying their version.

Execute normal profile create/update to produce a real Watchlist wake; fetch and confirm applied facebank. Run positive and negative clips; upload snapshot using the existing Alert endpoint; submit match; verify exactly one Alert and one person's history entry, private image viewing and same-ID retry. Test person disable, global-policy disable, removal, below-threshold and cross-tenant denial. Verify current owner threshold admission and historical provenance separately. Use separate test profiles from count fixtures.

Deliver: actual snapshot, wake receipt and acceptance cases requested by the external team. Fix only demonstrated producer, bridge, policy, projection or viewing defects. Do not rebuild the external facebank or cursor implementation without evidence.

### P3 — Forensics evidence integration

Owner: Product Forensics/media implementer; suppliers: storage operator and N100 evidence-publisher owner.

Recommended durable design: a narrowly authorized upload-grant flow bound to the assigned tenant/search/task/result, using private tenant-scoped storage and the existing authenticated reader. First check whether an already-approved workload/storage identity can satisfy this safely and sooner. If it can, document that mechanism and validate its exact scope; do not create a redundant endpoint. Do not distribute a broad service-account key.

For a new API: Forensics owns task authorization, storage reservation and result binding; Gateway validates/authenticates and delegates; the media/storage service performs constrained writes/signing. Define request IDs/correlation, content types, byte limits, checksums, idempotency, expiry, completion verification, object retention/deletion and error bodies. Grant upload only to the assigned service client and active task. Preserve private read access and tenant isolation. Implement only after the upload mechanism is selected and exact contract is recorded.

Output must be a durable storage locator accepted by the existing reader, not an expiring arbitrary external URL. Verify actual upload, incomplete/corrupt/oversize/type rejection, repeat/conflict handling, cross-tenant denial, authorized UI viewing, expiry and retention/deletion behavior. Do not simulate a lifetime claim by marking a long test complete: test expiry with bounded issued lifetimes and state explicitly which long-duration behavior remains unobserved.

### P4 — Forensics dispatch and complete round trip

Owner: Product Forensics implementer and release operator for Product side; external team for listener durability and reachable ingress.

Prerequisites: P3 positive evidence publisher; actual externally reachable approved HTTPS endpoint terminating at N100 listener; configured allowlist and protected bearer reference; enabled actual dispatch path; authorized recording/person pairs; source URLs with sufficient processing lifetime; known media time mapping; callback grant. Product cannot deliver the listener's external ingress or secret value by guessing.

Execute product search -> HTTPS dispatch -> durable N100 acceptance -> running/final callback -> durable results -> authorized UI evidence. Positive and empty-negative results both required. Replay identical dispatch/callback without duplicate job/result; conflicting duplicate, wrong tenant/person/task, expired media and cancelled/terminal-task callbacks must have documented truthful outcomes and no unauthorized effect. Verify Product recognizes returned `job_id` and does not infer successful work merely from HTTP 202. Preserve recording-owner interval; use a trimmed bounded fixture rather than invent a time-to-frame mapping.

Deliver: registration/configuration reference, dispatch/callback fixtures, UI readback and external durability receipt. No migration to generic MQTT job claims is needed for the requested HTTPS processor integration.

## Execution order and controls

P0 first, then P1 to completion. P2 fixture preparation and P3 storage-contract work can proceed independently once owners and scope are established; P4's positive result waits on P3. Serialize actual shared releases and configuration effects. No broad release or harness redesign. Keep existing HTTPS callbacks/webhooks and per-client transport selection; this review does not authorize enabling both delivery modes simultaneously or changing their behavior.

Readiness gate for each task: named owner, actual supplied prerequisite references, one fixed assertion set, evidence destination and cleanup method. If one repair attempt does not resolve a blocker, obtain bounded Jev evaluation and Astra alternatives with the original oracle; continue independent work rather than retry unchanged commands. Do not start a task whose only prerequisite is a request sent to somebody else.

Implementation code follows Ponytail with targeted Cloud Build checks. Server tests run in Cloud Build against veyviz-staging; customer-visible journeys use the staging browser; N100 tests run on the actual authorized device. Preserve unrelated mobile work and the existing two-checkout arrangement. Handoff records belong under `artifacts/n100-client-release-20261014/`, with secrets kept in approved stores and only redacted references in repository artifacts.

Each task records started/blocked/passed plus owner, prerequisite receipt, result and rollback. Tests already supported by unchanged runtime/actor/scope evidence are reused. No broad 133-family rerun, accuracy claim, family completion or new release-window promise follows from this plan.

Rollback: restore exact saved test rule/profile/association settings; revoke only newly issued test grants; remove only task-owned fixtures under retention policy; for code/configuration rollouts retain prior chart/configuration/digests and restore only changed services. Do not delete shared customer history or overwrite functioning callbacks.

## Decisions and deliveries still needed

Product-owner decisions: whether the first customer offer includes Count only, Count + Watchlist, or also Forensics; approved evidence retention if no existing tenant policy settles it; numerical accuracy/precision/recall acceptance criteria if no prior agreed gate can be recovered. The illustrative `0.82` threshold is not an accuracy target. These affect business promises and cannot be inferred from this external document.

Operational deliveries, not questions the user must solve: current issued endpoints/grants and deployment binding (Product); enabled rule/profile setup and persisted UI proof (Product); actual listener ingress, protected secret reference, adapter revision and worker durability proof (external team); authorized positive/negative media (asset owner, using existing approved assets first). Create fixtures through the application where possible. Escalate to the user only for unavailable rights/access or genuine policy choices.

No reliable calendar ETA is established by this source audit. P0 and existing-contract handoff should be completed before any new-feature estimate; estimate P3 only after confirming the chosen storage mechanism. Never promise complete Forensics delivery while its reachable ingress or evidence publisher is unspecified.

## Source evidence

- `services/device-identity/src/domain/service-client-lifecycle-owner.service.ts`: generated endpoint fields.
- `services/device-identity/src/domain/device-identity-authority.service.ts`: purpose-to-permission mapping.
- `services/api-gateway/src/auth/internal-or-service-client-media-ingest.guard.ts`: measurement permission enforcement.
- `libs/shared/src/domain/ai-rule-measurements.ts`: strict count envelope and opaque evidence references.
- `libs/contracts/src/ai-wakeup-v1.ts`: assignment readiness, association and applied ACK schemas.
- `services/api-gateway/src/api/topology/ai-sync.controller.ts` and `ai-sync.service.ts`: authenticated routes and current association enforcement.
- `services/topology/src/services/ai-sync-report.service.ts`: report ordering/persistence and cursor handling.
- `libs/shared/src/domain/camera-calibration.ts` and `services/topology/src/services/camera-calibration-readiness.service.ts`: camera/rule schema, identity and published revision checks.
- `services/api-gateway/src/api/topology/ai-rule-measurements.controller.ts` and `ai-rule-measurements.service.ts`: validators, routes and accepted/rejected wrapper.
- `services/analytics/src/services/analytics.service.ts`: occupancy projection, replay digest checks and deterministic threshold alerts.
- `tools/clients/ai-sync-mqtt-relay.mjs`: randomized MQTT client ID and Topology-only reference relay.
- `services/forensics/src/services/processor-adapter.service.ts`: HTTPS processor configuration, allowlist, bearer and dispatch body.
- `services/forensics/src/services/forensics-ai-execution-config.service.ts`: separate AI execution configuration.
- `services/forensics/src/domains/forensics/forensics-evidence.ts`: accepted storage references and protected UI rewrite.
- `services/api-gateway/src/api/media/media.controller.ts` and `media.service.ts`: authenticated Forensics evidence streaming and content-type checks.
- `services/api-gateway/src/dto/forensics.dto.ts`: callback schema.
- `services/alerts/src/app.service.ts`: disabled-person/policy suppression and owner-threshold admission versus historical provenance.

Jev was consulted with bounded observed evidence to assess sequencing; it selected existing-contract/configuration handoff plus one complete count path before broad implementation. That judgment is prioritization support, not proof of product correctness. Indexed retrieval did not complete promptly and was stopped; source and historical Git objects were inspected directly. No index was rebuilt and no runtime acceptance tests were run for this review.
