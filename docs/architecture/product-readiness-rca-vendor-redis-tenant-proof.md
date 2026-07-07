# Product Readiness RCA: Vendor, Redis, Tenant Proof

Status: RCA document only. This is not a deployment approval, merge approval, or production certification.

Runtime rule for this RCA: no deployment, no merge, no Terraform apply, no Helm upgrade, no Cloud Build run, no database edit, no GCS edit, no Secret Manager mutation, and no Kubernetes/runtime patch.

Repo state at authoring:

| Field                                                   | Value                                                                                                                                                                                                     |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Branch inspected                                        | `codex/product-readiness-integration`                                                                                                                                                                     |
| Base commit inspected before this RCA file was authored | `79cee27e docs(architecture): ground production readiness gaps`                                                                                                                                           |
| RCA file                                                | `docs/architecture/product-readiness-rca-vendor-redis-tenant-proof.md`                                                                                                                                    |
| Self-hash note                                          | This document does not embed its own commit hash because changing the file would change that hash. Use `git log -1 -- docs/architecture/product-readiness-rca-vendor-redis-tenant-proof.md` after commit. |

Evidence rule:

- A claim with a repo citation is grounded in checked-in source, docs, tests, or `context/CURRENT_TASK.md`.
- A claim marked `operator RCA, evidence to attach` came from the production-readiness investigation chat/live session and must be backed by the named artifact before it is used as release evidence.
- This RCA intentionally does not copy secret values, Redis passwords, service-client bootstrap tokens, SMTP passwords, private keys, or one-time credentials.

## Executive Summary

The readiness investigation did not reveal one single defect. It revealed a repeated pattern: the system had partial source wiring and several real fixes, but production-readiness was sometimes being inferred from the wrong proof layer. For example, a Redis `PING` or `XADD` proves external connectivity and ACL shape, but it does not prove that dashboard, analytics, LNPR, alerts, and tenant-isolated UI read models all received the data.

Repo evidence for this distinction exists in `context/CURRENT_TASK.md:2380-2387`, which records that the external Redis ACL proof passed but did not replace dashboard/API visibility proof, bridge/dead-letter proof, load proof, MQTT/machine-ingress proof, or the full browser visual matrix. The architecture rule is also captured in `context/CURRENT_TASK.md:3335-3340`: Redis Streams are part of the realtime path, but Mongo/Postgres/GCS remain the durable/queryable history and rebuild layer.

The correct status is therefore:

| Area                                        | RCA status                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MVP/UAT readiness for many public app paths | Partially proven by route/status and visual/API evidence in `context/CURRENT_TASK.md:852-911` and `context/CURRENT_TASK.md:1956-1961`.                                                                                                                                                                                                |
| Production-certified readiness              | Not proven. `docs/architecture/product-production-readiness-gap-grounding.md:443` and `docs/architecture/product-production-readiness-gap-grounding.md:467-483` still list multi-tenant UAT chains, backup/restore/rollback drills, provider canaries, signed URL expiry, live forensics processor activation, and further hardening. |
| Redis publisher external access             | Proven for the current KGF/Pukalakkatt matrix at the ACL/connectivity layer by `context/CURRENT_TASK.md:2359-2386`; still needs final evidence pack rules for release gating per `context/CURRENT_TASK.md:3885-3897`.                                                                                                                 |
| Analytics/dashboard consistency             | Several concrete mismatches were found and repaired, but recurrence prevention requires stream/read-model mapping tests and aggregate-vs-granular reconciliation. Evidence: `context/CURRENT_TASK.md:2393-2396`, `context/CURRENT_TASK.md:2714-2726`, and `context/CURRENT_TASK.md:2862-2873`.                                        |

## Helm And Terraform Clarifications

Helm clarification:

- Operator RCA, evidence to attach: placeholder validation passed during the investigated rollout path.
- Repo evidence for the guardrail exists in `tools/deploy/validate-helm-runtime-chart.mjs:75-77`, which rejects unresolved placeholders when strict rejection is enabled.
- Repo evidence for the production digest gate exists in `tools/deploy/validate-helm-runtime-chart.mjs:171-178`, which rejects non-digest images and scaffold images in production digest mode.
- Repo evidence for generated Helm image values requiring Cloud Build/external mirror digests exists in `tools/deploy/generate-helm-image-values.test.mjs:46-70`, which rejects missing, non-digest, and invalid image evidence.
- Therefore: placeholder validation passed is not the same as production image readiness. The production digest gate remains blocked until Cloud Build digests or approved external mirror digests exist for the release being deployed.

Terraform clarification:

- This RCA does not claim a Terraform result of `45 to add / 38 to destroy`.
- No plan artifact proving that exact count is attached in this RCA.
- Therefore Terraform plan counts must be re-run against the approved backend, state, project, workspace, and tfvars before using any count in a deployment decision.
- Repo evidence for the safer Terraform pattern exists in `context/CURRENT_TASK.md:592-616`, where a reports bucket IAM repair used a targeted Terraform helper and recorded `1 added, 0 changed, 0 destroyed`.

## RCA Findings

### 1. Redis Publisher Gateway Activation Lessons

Finding: Redis publisher activation is a multi-part release path, not one switch. Helm values, pinned images, PKI, runtime flags, gateway/bridge rollout, Tailnet endpoint, and final evidence gates must agree.

Root cause: early discussion treated missing gateway pieces as one blocker, but the live system needed several separate layers to line up. Repo evidence in `context/CURRENT_TASK.md:3749-3768` shows reconciled source commits, Cloud Build image digests, a Helm-native one-time internal HTTP PKI rotation guard, Helm revision `93` enabling the runtime, revision `94` cleaning the rotation override, and runtime config `active=true`, `reachable=true`, `acl=applied`, `port=16379`.

Example: if Helm enables the deployment but the internal PKI secret lacks the Redis gateway cert/key, the pod can exist but cannot safely present the expected TLS identity. If Tailscale exposes a hostname but the bridge is not active, an external vendor can reach the socket but data will not flow into the product.

Solution: keep Redis gateway activation as a declared Helm/Terraform path with pinned image digests and explicit PKI rotation controls. Do not activate it by live patching. Evidence: `context/CURRENT_TASK.md:3756-3763` and `context/CURRENT_TASK.md:3647-3651`.

### 2. Redis Handoff, Password, TLS, And Tailscale Lessons

Finding: the Redis handoff is four independent things: host, port, TLS CA, and per-tenant username/password. A correct password alone is not enough.

Repo evidence: `context/CURRENT_TASK.md:2279-2284` records tenant-scoped Redis writes through `veyviz-tenants-redis-publisher.tail4507f4.ts.net:16379` using TLS/CA validation. `context/CURRENT_TASK.md:2350-2355` records that the reusable proof refuses live mutation unless `--run-live` is present, requires at least two tenant publisher entries, requires external URLs and CA bundle, redacts URLs, and does not serialize passwords.

Operator RCA, evidence to attach: Tailscale ACL/tag approval was needed before the Tailnet hostname became usable for the Redis publisher gateway.

Example for a vendor: `rediss://redis_test_writer:<password>@veyviz-tenants-redis-publisher.tail4507f4.ts.net:16379/0` means "use TLS Redis, connect to the Tailnet hostname, authenticate as this tenant-scoped Redis user, and validate the server with the provided Redis CA certificate." It does not mean "use any Redis IP" and it does not mean "read Redis streams."

Solution: the handoff document must always include host, port, DB, TLS required, CA file, username, one-time password handling, allowed streams, denied raw streams, and write-only command policy. Evidence for allowed/denied proof: `context/CURRENT_TASK.md:2364-2379`.

### 3. Redis Stream Vs Analytics/Dashboard Read Model Lessons

Finding: `img:stream` and `analytics:*` are not the same read path. `img:stream` can move realtime dashboard occupancy while analytics panels still show zero if analytics-specific streams or projections did not receive accepted events.

Repo evidence: `context/CURRENT_TASK.md:3330-3333` records that `redis-publisher-bridge` forwarded accepted events to topology/internal Redis, topology read DB `/0`, analytics read its own Redis DB `/2`, and analytics streams were empty. `context/CURRENT_TASK.md:3335-3340` records the intended architecture: Redis Streams are realtime transport, while Mongo/Postgres/GCS remain durable/queryable history and recovery.

Architecture evidence: `docs/adr/ADR-006-redis-stability-and-eventing-strategy.md:38-41` lists occupancy `img:stream`, analytics perimeter, analytics footfall, and LNPR streams as stream/replay paths, with MongoDB as the durable/read-model side. `docs/adr/ADR-004-storage-strategy-phase-1-vs-phase-2.md:32-37` assigns durable metadata to MongoDB/GCS/PostgreSQL by domain.

Example: if an AI publisher writes only `tenant:kgf-studio:img:stream`, the mall occupancy card can increase. If the same test never writes `tenant:kgf-studio:analytics:footfall` or `tenant:kgf-studio:analytics:perimeter`, the Analytics page can still show empty granular footfall/perimeter history.

Solution: every external data-plane proof must state the stream written and the UI/API read model expected to move. Realtime proof and durable/history proof must be separate rows in the evidence pack.

### 4. Camera Identity And Canonical Alias Lessons

Finding: camera identity must support canonical camera id, short camera id, and agent-scoped short id. A short id like `cam-03` is not globally unique across tenants or agents.

Repo evidence: `services/alerts/src/app.service.ts:235-318` normalizes alert `agentId`, validates camera/agent/zone identity, and returns `BadRequestException` for mismatches. `services/alerts/src/app.service.ts:1514-1597` resolves AI-rule source identity with `agentId`, `siteId`, and matched camera identity. `services/alerts/src/app.service.ts:1693-1707` builds lookup clauses for `agentId + cameraId` and canonical-style identity. Regression evidence exists in `services/alerts/src/alert-idempotency.spec.ts:248-577`, including `full-screen-cinemas-ground` and cross-tenant cases.

Operator RCA, evidence to attach: the live vendor error around `cam-03` was caused by camera identity resolution and/or payload contract mismatch, not by the camera being absent from the tenant UI.

Example: `cam-03` by itself means "camera 03 somewhere." `full-screen-cinemas-ground + cam-03` means "camera 03 on this specific agent/floor." `full-screen-cinemas-ground-cam-03` is a canonical id that already combines both.

Solution: vendor docs must tell AI services to prefer the topology snapshot's canonical `cameras[].id`. If they send short form, they must also send the topology `agentId`/floor id. The product must resolve both without cross-tenant leakage.

### 5. Dashboard Online Count And Alert Count Window Lessons

Finding: online count and alert count are not raw totals. They depend on a current time window and on the identity used to join stream state back to registered cameras.

Repo evidence for alert windows: `context/CURRENT_TASK.md:920-970` records the dashboard alert-window fix, test evidence, screenshots, and conclusion that historical alerts remained queryable while current active-window dashboard alerts were zero. It also states the mismatch was a UI query-window mismatch, not an alerts-service tenant-isolation failure.

Repo evidence for online count/granular camera identity: `context/CURRENT_TASK.md:2862-2873` records that live-tab streams worked but dashboard online cards showed `0/5`, aggregate occupancy moved while per-camera graphs stayed zero, and fixes made dashboard camera lookup try canonical id, short camera id, and agent-scoped short id. `context/CURRENT_TASK.md:1285-1299` later records KGF registry `5`, live online `5`, dashboard `5/5`, and explains alert stats default to a current-day/current-window view.

Example: a dashboard side rail may list 10 historical alerts from the alert list endpoint, while the "System Alerts" card correctly shows zero if the current active-window critical/high query has no current critical/high alerts.

Solution: evidence must compare like with like: current-window alert stats to current-window dashboard cards, historical alert list to historical alert pages, and canonical camera history to granular camera panels.

### 6. Alert Ingest Identity And Signed Media Upload Lessons

Finding: alert metadata and alert media are separate. The product should not require vendors to make GCS objects public. The vendor obtains a short-lived upload URL, uploads media, then posts alert metadata with `bucket` and `objectKey`; the dashboard/API creates authorized read URLs for UI users.

Repo evidence: `services/alerts/src/dto/media.dto.ts:14-15` defines `bucket` and `objectKey` for media payloads. `services/alerts/src/services/storage.service.ts:98-102` has object signing support. `services/alerts/src/app.service.ts:1304-1417` resolves alert snapshot/media buckets and signs or builds object URLs. `context/CURRENT_TASK.md:3399-3402` records alert-media upload-url dashboard/API visibility proof artifacts. `context/CURRENT_TASK.md:3463-3508` records that dashboard/API users receive fresh signed read URLs from Veyviz and that Veyviz stores alert metadata and generates short-lived signed read URLs.

Operator RCA, evidence to attach: one live screenshot showed an alert row with a broken preview because the media object/read path was not yet proved end to end for that object.

Example: the AI service should not send a local file path like `C:\camera\snapshot.jpg`. It should upload to the short-lived URL, then send `snapshot.bucket="vevyiz-tenants-alerts"` and `snapshot.objectKey="tenants/kgf-studio/alerts/<id>.jpg"` or the approved equivalent from the upload-url response.

Solution: vendor handoff must include the upload-url flow and dashboard readback proof, not only `POST /ingest-api/api/media/alerts`.

### 7. Reports GCS/SMTP Split-Root-Cause Lessons

Finding: reports had two different blockers that looked like one report failure. GCS object access was one blocker; SMTP provider authentication was another.

Repo evidence: `context/CURRENT_TASK.md:592-616` records the Terraform-only reports bucket IAM repair, targeted plan result, bucket IAM member, and post-apply no-change plan. `context/CURRENT_TASK.md:618-639` records that the provider live canary then got past signed GCS upload/report generation, no longer failed with GCS `403`, and was blocked by SMTP `Invalid login: 535 5.7.8 Authentication failed`.

Architecture evidence: `docs/architecture/product-production-readiness-gap-grounding.md:85-99` records direct SMTP helper behavior and the missing durable report job/delivery outbox/status/retry model.

Example: if the report service cannot write the PDF to the reports bucket, it fails before email. After bucket IAM is repaired, it can generate/upload but still fail when the SMTP provider rejects the mounted username/password.

Solution: keep GCS IAM proof and SMTP auth proof as two evidence slots. Do not rotate provider secrets through broad Terraform plans that might replace unrelated provider secrets.

### 8. Webhook Receiver Proof Lessons

Finding: Veyviz-side webhook signing/mock proof is not the same as real vendor receiver acceptance.

Repo evidence: `context/CURRENT_TASK.md:819-842` records the real KGF vendor webhook live canary. The watchlist canary reached the receiver but returned `502`; topology reached the receiver but returned `401`; Veyviz-side webhook contract verification and mock delivery passed. `context/CURRENT_TASK.md:747-750` records that real vendor webhook delivery was still not green because the KGF receiver returned those statuses.

Example: a mock receiver test proves "Veyviz can create and sign an envelope." It does not prove "the vendor's production receiver accepts that envelope." A real receiver returning `401` may mean signing/auth contract mismatch. A real receiver returning `502` may mean the receiver path is down or proxying incorrectly.

Solution: production evidence must include receiver-side HTTP status and receiver artifact, or a formal no-push decision for topology if topology push is not required.

### 9. Forensics Disabled-Processor Truthfulness

Finding: forensics is currently truthful when it reports disabled external processor state. That is better than pretending AI processing is live.

Repo evidence: `docs/architecture/product-production-readiness-gap-grounding.md:235-265` records the disabled processor finding, source files, current behavior, business impact, and fully-solved requirements. `context/CURRENT_TASK.md:747-750` records that forensics processor-backed readiness remains disabled until a real processor URL, allowlist, token source, callback service-client id, and callback evidence are configured through Helm/Secret Manager.

Example: a UI that says "processor disabled" is acceptable for MVP/UAT demonstration. A UI that silently shows fake processing success would be unsafe for production.

Solution: keep forensics in disabled-safe mode until the real processor endpoint, token, callback identity, live canary, metrics, and runbook are attached.

### 10. Watchlist And WhatsApp Subscriber Durability Concern

Finding: watchlist people, face metadata, matches, subscribers, sync config, and signing settings must not be durable only in Redis. WhatsApp/email delivery also lacks a durable per-recipient notification outbox/status model.

Repo evidence: `docs/adr/ADR-004-storage-strategy-phase-1-vs-phase-2.md:25` states that watchlist durable state in Redis is a phase-1 blocker to close. `docs/adr/ADR-004-storage-strategy-phase-1-vs-phase-2.md:34` states that watchlist current-truth must be MongoDB for people, face metadata, matches, subscribers, sync config, and signing settings, while Redis can only be cache/change notification. `docs/architecture/product-production-readiness-gap-grounding.md:50-52` states that the alert event outbox is not a durable per-recipient notification outbox and that alerts-service directly sends WhatsApp and SMTP email.

Example: if a WhatsApp subscriber is stored only in Redis and Redis is flushed, the subscriber disappears. Correct behavior is: MongoDB stores the subscriber, Redis may cache/project it, Redis flush happens, and subscriber still exists after reload.

Solution: treat watchlist/subscriber Redis paths as cache/projection only. Add durable Mongo-backed subscriber/readback canaries and a notification outbox/status model before production certification.

### 11. Service-Client RTSP Machine-Flow Distinction

Finding: an AI service should not log into the browser to get `hd_ai`. It should use a machine flow: service/client authorization, topology or camera permission, RTSP ticket request, then immediate RTSP open with a short-lived credential.

Repo evidence: `docs/ai-service-hub-integration-manual.md:159-161` lists `/web-api/live/client/rtsp-access` and MediaMTX RTSP as the read flow. `docs/agent-to-mediamtx-setup-manual.md:170-175` states that RTSP read flows are separate from publish flows and machine AI readers call `/web-api/live/client/rtsp-access`; Hub issues a short-lived RTSP read ticket. `docs/agent-to-mediamtx-setup-manual.md:32-36` lists tenant/agent/camera RTSP path shapes including `hd_ai`.

Example: the browser is for human operators. The AI service should call the authorized RTSP ticket endpoint, receive a short-lived URL/token, and open the stream with ffmpeg/OpenCV/GStreamer or its RTSP client.

Solution: vendor docs must keep RTSP read, Redis write, media alert upload, topology/watchlist sync, and webhook callback as separate machine contracts.

### 12. Vendor Handoff Docs As Source Of Truth

Finding: copy/paste chat snippets are not the source of truth. Vendor-facing docs must be the source of truth and must be updated after live-tested behavior changes.

Repo evidence: `docs/ai-service-hub-integration-manual.md:5-17` says the canonical vendor contract for external write-side integrations lives in the GKE AI service integration bible and related vendor docs. `context/CURRENT_TASK.md:3643` records that vendor recovery docs were updated to explain topology startup, topology changes, RTSP `hd_ai` ticket flow, alert payload identity, calibration/watchlist empty states, Redis publisher write-only handoff, and tenant-isolation checks.

Example: if the vendor sees only "send `cam-03`" in a chat, they may miss that `cam-03` must come from topology and may need `agentId` or canonical id. The doc must show both accepted forms and the preferred canonical form.

Solution: every vendor-facing change must update the handoff docs and include a small "what changed / what to do now / how to test" section.

### 13. Tenant Isolation Proof Rules

Finding: tenant isolation is not proven by a successful tenant write alone. It requires correct-tenant success, wrong-tenant denial, raw shared stream denial, dashboard/API visibility only in the right tenant, and absence from other tenants.

Repo evidence: `context/CURRENT_TASK.md:2350-2386` records reusable external Redis ACL proof rules and two-tenant proof results, including wrong-tenant and raw shared stream denials. `context/CURRENT_TASK.md:3856-3875` records that the Redis publisher evidence guidance was made generic for a tenant matrix and not hardcoded to KGF/Pukalakkatt. `context/CURRENT_TASK.md:3885-3897` records final evidence semantic validation requiring passed external connectivity, tenant-isolation canaries, dashboard/API proof, load proof, and safe artifact refs.

Example: KGF credential writing KGF stream is only one check. KGF credential must fail when writing Pukalakkatt stream, fail when writing raw `img:stream`, and the UI/API must show the generated proof token only in KGF.

Solution: every future tenant proof must use a tenant matrix, not hardcoded tenant names. KGF/Pukalakkatt are current release defaults, not product assumptions.

### 14. Readiness Evidence Tooling Fixes

Finding: evidence tooling needed to reject stale, wrong-suite, incomplete, or hand-edited proof artifacts.

Repo evidence: `context/CURRENT_TASK.md:3782-3794` records finalizer canary evidence refs now requiring matching passed live-canary checks. `context/CURRENT_TASK.md:3798-3814` records finalizer validation of proof `checks` arrays. `context/CURRENT_TASK.md:3818-3834` records direct-finalizer wrong-suite validation. `context/CURRENT_TASK.md:3881-3897` records semantic validation of final evidence and fail-closed behavior until live external connectivity, tenant canary, dashboard/API, load, and final artifacts exist.

Example: passing a dashboard proof JSON where external connectivity proof is expected must fail because the suite name is wrong. A file that says `ok: true` but contains failed checks must fail.

Solution: keep evidence finalizers strict. Evidence files are inputs to release gates, not screenshots for comfort.

### 15. Architecture Reality: MVP/UAT-Ready Vs Production-Certified

Finding: the branch contains meaningful readiness work, but that does not make the full product production-certified.

Repo evidence: `docs/architecture/product-production-readiness-gap-grounding.md:13-24` lists real improvements: analytics queue breach card, alert provenance, LPR visit decisions and ledger linkage, Operations Ledger idempotency/checkpoints/dead letters, reports queue-breach facts, and forensics disabled-state truthfulness. The same document at `docs/architecture/product-production-readiness-gap-grounding.md:443` and `docs/architecture/product-production-readiness-gap-grounding.md:467-483` still lists multi-tenant UAT chains, backup/restore/rollback drills, provider canaries, signed URL expiry, live forensics processor activation, notification/report outbox hardening, and other production work.

Example: MVP/UAT-ready means "a controlled demo or pilot path can be exercised with known gaps." Production-certified means "failure modes, tenant isolation, durability, observability, provider delivery, rollback, and live external contracts are all proved and repeatable."

Solution: use explicit readiness labels: `route smoke`, `feature UAT`, `tenant isolation proof`, `provider canary`, `durability proof`, `load proof`, and `production-certified`. Do not collapse them into one percentage.

## Action Table

| Priority             | Action                                                                                                                                   | Owner/Area                         | Evidence/Exit Criteria                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| P0 before deployment | Re-run Terraform plan against approved backend/state/project/tfvars. Do not reuse stale plan counts.                                     | Platform/Terraform                 | Fresh plan artifact attached; no unapproved destroy/replacement; exact plan count recorded.                                      |
| P0 before deployment | Produce Cloud Build image digests for every deployable image in the release and regenerate Helm image pins from digest evidence.         | Platform/Release                   | Production digest gate passes; no tag-only/scaffold image remains.                                                               |
| P0 before deployment | Run tenant-matrix external Redis proof with at least two tenants and attach final evidence.                                              | Redis publisher/Topology/Analytics | Connectivity, allowed write, wrong-tenant denial, raw shared stream denial, dashboard/API proof, load proof, finalizer all pass. |
| P0 before deployment | Prove stream/read-model mapping for `img:stream`, `analytics:footfall`, `analytics:perimeter`, `analytics:lnpr`, and `analytics:stream`. | Topology/Analytics/LNPR            | Each stream has expected UI/API movement and durable/read-model readback where required.                                         |
| P0 before deployment | Prove canonical camera identity for alert ingest and granular analytics.                                                                 | Alerts/API Gateway/Web/Analytics   | Canonical id, short id + agent, wrong-agent, and cross-tenant cases pass.                                                        |
| P0 before deployment | Prove signed media upload and dashboard readback for image and video alerts.                                                             | Alerts/API Gateway/GCS/Web         | Upload-url, upload, alert post, fresh read URL, UI preview, and cross-tenant absence pass.                                       |
| P0 before deployment | Attach Reports SMTP auth preflight and final report email evidence.                                                                      | Reports/Provider/Secrets           | SMTP preflight passes without sending; provider live canary sends; report PDF remains in GCS.                                    |
| P0 before deployment | Attach real webhook receiver proof or formal no-push decision for topology.                                                              | Integrations/Vendor                | Receiver returns accepted status with artifact, or no-push decision approved and documented.                                     |
| P0 before deployment | Keep forensics disabled truthfully unless real processor evidence is attached.                                                           | Forensics/API Gateway/Web          | Disabled processor API/UI proof passes, or live processor URL/token/callback canary/metrics pass.                                |
| P1 hardening         | Move watchlist/subscriber durable authority to MongoDB and prove Redis flush recovery.                                                   | Watchlist                          | Add person/subscriber, flush Redis in controlled environment, reload from Mongo/GCS.                                             |
| P1 hardening         | Add durable per-recipient notification/report delivery outbox/status/retry/provider-id model.                                            | Alerts/Reports/Notifications       | Provider failure can be retried and audited without losing delivery state.                                                       |
| P1 hardening         | Add aggregate-vs-granular reconciliation tests for dashboard and analytics.                                                              | Web/Topology/Analytics             | Aggregate occupancy, floor cards, camera graphs, Analytics KPIs, and granular panels agree by identity/time window.              |
| P1 hardening         | Add provider canary cadence for Brevo/Twilio/report SMTP/webhook receiver.                                                               | Platform/Provider                  | Scheduled canary artifacts retained and visible to readiness suite.                                                              |
| P1 hardening         | Add backup/restore/readback drills for MongoDB, GCS objects, Keycloak Postgres, and forensics Postgres.                                  | Platform/SRE                       | Restore-to-staging proof and sample tenant-scoped readbacks exist.                                                               |
| Deferred             | Native LPR service authoritative traffic switch.                                                                                         | LPR/API Gateway/Analytics          | ADR/switch plan complete; compatibility stream retired or explicitly bounded.                                                    |
| Deferred             | Independent Operations Ledger event transport/consumer.                                                                                  | Ledger/Analytics                   | Durable event outbox/stream with replay, DLQ, idempotent writes.                                                                 |
| Deferred             | Live forensics AI processor activation.                                                                                                  | Forensics/Vendor                   | Approved processor endpoint, callback service client, canary, metrics, and rollback plan.                                        |
| Deferred             | Per-tenant bucket isolation beyond current prefix/bucket strategy.                                                                       | Platform/Security                  | Separate ADR and migration/restore proof.                                                                                        |

## Recurrence-Prevention Checklist For Future Codex Work

- [ ] Tenant matrix: every proof names the tenants under test and includes wrong-tenant denial plus cross-tenant absence.
- [ ] Canonical camera identity: every ingest/read-model path accepts or resolves canonical camera id and short camera id plus agent/floor id.
- [ ] Stream/read-model mapping: every Redis/MQTT/API ingest test names the downstream service, Redis stream, durable store, and UI/API surface expected to move.
- [ ] Provider canary: SMTP, WhatsApp/Twilio, Brevo/email, webhook receiver, report email, and forensics callback each have live provider evidence or a documented disabled/no-push decision.
- [ ] UI aggregate vs granular reconciliation: dashboard totals, floor cards, camera graphs, Analytics KPIs, Analytics granular panels, LNPR rows, and alert stats are checked against the same identity and time window.
- [ ] Evidence finalizer rejects stale/wrong proof: suite names, `ok` flags, checks arrays, evidence ids, tenant matrix, safe refs, and artifact freshness are validated before readiness is marked green.
- [ ] No runtime mutation outside Terraform/Helm/CloudBuild: no live patch, direct DB edit, direct GCS edit, direct Secret Manager mutation, port-forward proof as external evidence, or manual container change.

## Final RCA Conclusion

The product has meaningful, repo-backed progress toward MVP/UAT readiness, and several investigation-discovered bugs were fixed through reproducible paths. It is not production-certified until the P0 evidence table is complete. The main recurrence risk is not a single service bug; it is accepting partial proof from one layer as if it proves the whole external vendor-to-product-to-UI chain.
