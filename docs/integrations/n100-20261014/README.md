# N100 current source contract handoff — 2026-10-14

Source revision: `09e9906359af424f2a8d911c17661475b0bdf351`. Scope: Count, Alert/Watchlist, and the existing HTTPS Forensics processor/callback flow. This package is a pinned source handoff. It does not certify the deployed revision, provision credentials, or establish acceptance.

Start with [CONTRACTS.md](CONTRACTS.md), [fixtures.json](fixtures.json), and [manifest.json](manifest.json). Fixtures are **NON_ISSUED** examples. Replace every identity, cursor, revision, hash, timestamp, bucket and source URL with an authenticated current value before any request. Keep credentials and signed URLs outside repository artifacts.

## Contents and adapter use

- `source/` preserves original paths and all local relative dependencies of the selected schema/type modules. Use `AiRuleCountMeasurementSchema`, `CameraCalibrationReadinessIngestSchema`, `AiAssignmentReadinessSchema`, and `AiConfigurationAppliedRequestSchema` directly. Do not import a workspace barrel.
- `adapter-contracts/index.ts` provides named schema entry points using only included modules and Zod. `media.ts` preserves Gateway schema/type statements and removes only the Nest DTO import/classes; `watchlist.ts` redirects two shared-module imports to included source. Neither changes validation. `forensics-gateway-callback.ts` contains the exact Gateway callback schema suffix, with only the `zod` and local `IdSchema` imports added. The owner callback schema in `source/services/forensics/src/services/forensics.types.ts` must also accept the callback. Its bounds are stricter than the Gateway's.
- Preserve defaults, string trimming, integer bounds, strict/strip/passthrough behavior, and refinements. Zod is `^3.23.8` in the pinned library manifests; resolve the adapter's actual dependency lock independently. Compile these TypeScript modules in the external adapter's compatible CommonJS toolchain (camera calibration uses the original lazy `require`); this package creates no local compiler/dependency bridge.
- `reference/` contains pinned execution references for permission enforcement, associations, report ordering, camera application receipts, upload grants, processor dispatch and protected reads. These files are evidence, not a standalone service or an SDK. Their application imports intentionally are not bundled.
- `manifest.json` records original Git blob IDs and SHA-256 of the normalized packaged files. Source is UTF-8, LF, without BOM. It records the source/deployment distinction and unissued asset slots.

`measurement-v2.ts` is included because camera calibration has a lazy dependency on it. This handoff's Count route uses `AiRuleCountMeasurementSchema`; inclusion does not request a migration to measurement frames v2 or generic AI inbox jobs. Similarly, `ai-wakeup-v1.ts` contains additional target contracts and a `TARGET_NOT_DEPLOYED` marker. The existence of those exports proves neither their deployment nor eligibility for this integration.

## Operational handoff gates

| Delivery | Package status | Required operational receipt |
| --- | --- | --- |
| Count/readiness/ACK schemas and transitive local dependencies | Supplied from pinned source | Cloud Build contract validation and current deployed image/config binding |
| Alert upload/ingest and Watchlist snapshot/changes contracts | Supplied from pinned source | Actual sync transport, enabled profile/policy, upload grant and client camera scope |
| Forensics dispatch and Gateway/owner callbacks | Supplied from pinned source | Reachable approved processor ingress, enabled actual dispatch path, cloud callback mode |
| Credential/configuration bundle | NOT_ISSUED | Current service certificate references, effective scoped capabilities, association, endpoints |
| Broker/session configuration | NOT_ISSUED | Broker/TLS references, exact topic, optional assigned client ID, explicit session settings |
| Camera/rule/media fixtures | NON_ISSUED | Registered permitted camera, published calibration, enabled criteria, positive/zero stream input |
| Watchlist facebank/clips | NON_ISSUED | Authorized single-face enrollment, positive/negative clips, threshold/model revision |
| Forensics evidence publisher | NOT_SELECTED | Task/result scoped private storage write mechanism compatible with protected reader |
| Actual acceptance | NOT_RUN | Saved requests, statuses and bodies, cold read/UI proof, actor/scope and runtime receipts |

Product owns scoped identities/configuration, current associations and enabled Product fixtures. The external N100 owner supplies adapter revision, actual device stream access, listener ingress, protected credential reference and durable admission/restart/replay receipts. The asset owner supplies approved enrollment and clips. One release/effect owner serializes shared changes. Runtime handoff records go under `artifacts/n100-client-release-20261014/` with only redacted references.

No local server build, service stack or server acceptance was run. Any required server checks run in Cloud Build and against `veyviz-staging`; N100 execution requires the actual authorized device. No deployment, runtime mutation, credential issuance or external transmission occurred as part of creating this package.

## Acceptance oracle to preserve

1. Count: publish an enabled rule, receive actual wake, authenticated fetch/apply/ACK, assignment and camera readiness, nonzero then zero persisted measurement/UI cold read. Replay identical event without duplication; changed same-ID body, stale calibration/criteria, unauthorized camera/tenant must not create accepted effects. If the count owner creates threshold alerts, verify one alert and do not submit a second direct alert.
2. Watchlist: normal create/update wake and applied facebank; approved positive/negative clips; snapshot upload; one alert plus person's history/private viewing; identical retry; disable person/policy, remove person, below-threshold, wrong tenant refusals. Current owner threshold admission and supplied historical threshold provenance are distinct assertions.
3. Forensics: authorized Product search, actual HTTPS dispatch, durable external acceptance, running/final callback, durable result and authorized evidence viewing. Include empty negative, identical/conflicting duplicate, wrong tenant/person/task, expired source and cancelled/terminal callback cases. HTTP success or a schema-valid example does not complete the round trip.

Rollback only newly owned test rules/profiles/associations, grants and fixtures under approved retention. Preserve shared customer history. This source handoff has no runtime rollback action.
