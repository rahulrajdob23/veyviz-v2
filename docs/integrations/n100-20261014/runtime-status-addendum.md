# N100 integration handoff — observed status, 15 October 2026

**The source contracts are delivered; the three complete camera/AI/Product journeys are still open.** This addendum reports the saved observations below. It does not change the package's pinned source revision or issue a new credential/configuration bundle. Refresh dynamic identities, cursors and policy from authenticated reads before executing work. Product release/configuration remains with the designated Product operator; the external AI team owns its N100 worker and adapters.

## Count: Product fixture and ingress work; detector adapter needs repair

Verified fixture: tenant `gated-community`, site `aluva-ekm`, agent `n100-edge`, registry `n100-edge-replay-package`, camera `replay-package`, published calibration version `1`, enabled `count_zone` rule `rule_d72c31b4-a13c-4437-b164-f8e6019359dc`, geometry `d72c31b4-a13c-4437-b164-f8e6019359dc`. The saved authenticated snapshot contained active criteria revision `criteria_n100_contract_2047a3e5-a4ca-4a4e-bee2-c1a4380be5ea`, hash `sha256:4fc1c2617af847d93123e617199e3c9bd5fa78616b51b8914d1fe2568ab424ce`, cursor `131`; the subscriber reported association version `4` and cursor `131`. These are observed references, not values to hard-code indefinitely.

Synthetic requests made from the actual N100 service certificate persisted a nonzero count and a later zero; the identical replay reported no new persistence. This proves a bounded Product API path, **not actual count detection or the complete UI path**. The same receipt exposed a conflicting replay returning 500 and an incorrectly accepted mismatched body tenant. Product source repairs are being qualified for rollout; that receipt must not be presented as a negative-case pass.

Minimum AI changes:

1. Add `count_data` / `count_zone` to the installed measurement adapter and carry required `agentId`. The inspected adapter currently supports queue/dwell/restricted measurements, omits `agentId` from its correlation whitelist, and strips unlisted fields.
2. Produce actual positive and zero observations from the authorized camera/stream. Bind the full envelope to the current snapshot/criteria; preserve an identical event body for retry and use new event/source-message IDs for a new observation.
3. Parse the response body before acknowledging the durable outbox. The current sender acknowledges every 2xx. Require `data.accepted === true` and inspect the owner persistence/replay outcome; an explicit refusal must not become delivered. Keep bounded retry/quarantine behavior and truthful readiness.

Use [AiRuleCountMeasurementSchema](source/libs/shared/src/domain/ai-rule-measurements.ts), [camera readiness](source/libs/shared/src/domain/camera-calibration.ts), and [assignment/ACK schemas](source/libs/contracts/src/ai-wakeup-v1.ts). Existing controller routes: `POST /api/topology/ai-rule-measurements` (`topology.ai_rule_measurements.ingest`), `POST /api/topology/calibration-readiness`, `POST /api/topology/ai-sync/readiness` (`topology.calibration_readiness.write`), `POST /api/topology/ai-sync/applied` (`topology.sync.read`, Topology family only). Fetch using the client bundle's actual HTTPS endpoint; do not self-assert ingress identity headers.

Evidence: `artifacts/n100-client-release-20261014/{count-fixture.actual.json,count-live-snapshot.actual.json,count-ingress-check.actual.json,count-adapter-read.actual.json}`.

## Watchlist: enrollment and matcher proved; camera caller is missing

New enabled profile: `d1e00470-54fd-4f98-8d3b-b56497c89917`, person threshold `0.45`, enabled global Watchlist policy. The saved facebank contained one ready 512-dimensional enrollment, attachment `4696ee7f-0f12-4a79-9ade-4b9e3293bb72`; profile revision was reported **null**, so no revision number is invented here.

On actual N100, the installed face detector → face chip → ArcFace embedding → `AtomicWatchlist.match` path matched the approved positive clip at 2.5 seconds (`0.549825`) and 3.5 seconds (`0.616528`). Sampled negative-clip frames had no match, including frames with a detected face. These bounded observations establish matcher operation with this fixture; they establish no general accuracy/recall claim and no Product alert/history/evidence completion.

The inspected real camera worker does not call that matcher. Adding profiles or waiting longer will not connect that missing invocation.

Minimum AI change: invoke the existing installed detector/encoder/matcher from the real camera frame path, using the synchronized enabled facebank/current policy. Feed its result into the existing Watchlist alert renderer and durable sender, upload the private snapshot, then submit one `watchlist_match` with actual person identity, score and provenance. Retain same-ID retry behavior. Prove positive and negative clips through the actual camera worker, Product alert, person's history and authorized private image viewing; also exercise disable/remove/policy/threshold and tenant negatives.

Reuse `GET /api/watchlist/snapshot` and `/changes` (`watchlist.sync.read`), `POST /api/media/alerts/upload-url` and `/alerts` (`alerts.ingest.write`). [Media schema](adapter-contracts/media.ts) and [Watchlist queries](adapter-contracts/watchlist.ts) are already supplied. Do not recreate facebank synchronization or invent a Watchlist ACK route. Preserve supplied historical threshold provenance separately from the current Product threshold used to admit a new effect.

Evidence: `artifacts/n100-client-release-20261014/{watchlist-detector-infer.actual.json,watchlist-detector-adapter-gap.actual.json,watchlist-detector-worker-source.actual.json}`.

## Forensics: supply a worker transport; callback capability alone is insufficient

The saved N100 consumer inspection returned `matches: []`. The inspected Forensics service was inactive, no approved reachable HTTPS Forensics receiver was found, and Tailscale Serve reported no configured service. These are the observed blockers; a local port, a unit file or passing isolated device tests is not a reachable receiver or a job consumer.

Product already has the authenticated AI-job boundary. If using that existing transport, implement an N100 inbox consumer against these exact schemas in [ai-wakeup-v1.ts](source/libs/contracts/src/ai-wakeup-v1.ts):

- `POST /api/ai-jobs/claim`: `AiJobClaimRequestSchema` (`waitSeconds`, `maxJobs`, bounded `availableSlots`, actual `installationRef`, `sessionEpoch`).
- `POST /api/ai-jobs/:id/accept` and `/renew`: `AiJobLeaseRequestSchema` with the issued lease token/epoch and installation/session identity.
- `POST /api/ai-jobs/:id/reject`: `AiJobRejectRequestSchema` with a supported truthful reason.
- `POST /api/ai-jobs/:id/result`: `AiInboxResultSchema`, including `AiJobResultBoundarySchema`, exact issued binding/lease, observed interval, completeness and capability-owner `facts`. For face search, use the owner-authorized `AiForensicsFaceSearchInputSchema`; never invent source intervals or media URLs.

These routes require `ai.jobs.execute`, a current enabled owner-issued worker assignment and eligible Product execution configuration. This addendum supplies **no new AI-job grant, lease, installation identity or endpoint bundle**. MQTT association version `4` for Topology is not an AI-job assignment. Journal accepted jobs durably, retain stable retry/result identity, renew before lease expiry, and report partial/unavailable coverage honestly. Do not report completed work from HTTP admission alone.

If the selected integration remains HTTPS processor dispatch, the external team instead supplies the actual reachable approved receiver and protected listener credential reference; use the existing dispatch and [callback contract](adapter-contracts/forensics-gateway-callback.ts). Implement only the selected transport, preserving working callbacks and transport selection. Product must verify the matching dispatch path/configuration before a round-trip claim.

The Product operator enabled `forensics.callbacks.write` through the actual service-client UI. The saved client configuration includes that requested capability for `n100-local-ai-gated-community`; a fresh read also lists it in `effectiveRuntimePermissions`. This still does not replace an actual machine-authorized callback test. The existing Topology MQTT association remains version `4`; no association rewrite is part of this delivery. Existing callback routes are `POST /api/forensics/callbacks/search-results` and `/webhook`, with a client principal and the applicable deployment mode. Callback permission does not enable a listener, consumer or `ai.jobs.execute` assignment by itself.

Evidence: `artifacts/n100-client-release-20261014/{inbox-consumer-read.actual.json,forensics-network.actual.json,forensics-prerequisites.actual.json,service-client-capability.actual.json}`. Product route/schema authority: `services/api-gateway/src/api/ai-jobs/{ai-jobs.controller.ts,ai-jobs.service.ts}`. Source existence does not certify this client's effective runtime access.

## Evidence upload and retention: prepared source, not activated routes

New source routes `POST /api/forensics/evidence/upload-url` and `/evidence/upload-complete` are **not deployed at this handoff**. Their source contract is `libs/contracts/src/forensics-evidence-upload.ts`, documented in `docs/forensics-evidence-upload-contract.md`; neither is silently added to the immutable original package manifest. Obtain the version-matched upload contract and actual deployment receipt before using them. Existing Alert upload grants do not authorize Forensics evidence writes.

Once activated, the worker must reserve evidence against the assigned tenant/search/task/result, PUT using every issued checksum/type/length/generation header, acknowledge completion, and return the accepted private durable locator. The current protected viewer supports tenant-scoped GCS references; an arbitrary external frame URL is insufficient. No live upload URL or credential is included here.

The approved lifecycle is **30 days from actual GCS upload creation time**, preserving temporary/event-based holds. Deletion is asynchronous; a held object can remain available beyond nominal age. Existing **7-day GCS soft-delete recovery** is a separate recovery window after deletion: it does not extend normal authorized live viewing, promise precise deletion timing, or authorize the worker to restore objects. Keep that policy; restoration remains with the authorized storage operator. Upload acceptance, hold behavior, deletion/unavailable viewing and recovery must be described by their actual receipts; no 30-day observation is claimed.

Deliverable now: source contracts plus concrete observed prerequisites and the minimum adapter work above. Remaining acceptance is actual camera worker → durable Product effect → authorized cold read/UI evidence, with original replay/security/negative assertions for each flow.
