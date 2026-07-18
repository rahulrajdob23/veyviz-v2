# Product Readiness RCA: Vendor, Redis, Tenant Proof

Status: RCA document only. This is not a deployment approval, merge approval, or production certification.

Runtime rule for this RCA: no deployment, no merge, no Terraform apply, no Helm upgrade, no Cloud Build run, no database edit, no GCS edit, no Secret Manager mutation, and no Kubernetes/runtime patch.

Current-status rule: rollout observations and older artifacts are historical
inputs unless they are attached to the final digest set. The rollout currently
in progress is not claimed as successful by this RCA.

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

## 2026-07-10 Edge Publisher Backpressure Addendum

- Live five-camera `sd + hd_ai` sampling proved ten TCP source workers were
  present on the RPI.
- Multiple outbound sink workers nevertheless stopped with
  `sink_queue_full` or `write queue is full`.
- Source workers stayed alive while affected sink packet counters stopped or
  reset after replacement. The RCA is therefore output backpressure and missing
  stable sink recovery, not a claim that the cameras disappeared.
- The Pi also reported `0xf0008` at 73.6-74.7 C, so thermal/power headroom is
  a separate compounding risk.
- Recurrence prevention:
  - bounded reconnect/backoff inside the native publisher;
  - no unbounded queues or duplicate publishers;
  - retry/drop/last-success counters in the loopback snapshot;
  - a sustained ten-sink proof that requires every sink to remain running;
  - product-side `sd` and scoped `hd_ai` read proof only after edge stability.
- Detailed evidence:
  `artifacts/edge/product-sd-hdai-end-to-end-proof.BLOCKED.json`.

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

Example for a vendor: `rediss://<redis-username>:<one-time-password>@veyviz-tenants-redis-publisher.tail4507f4.ts.net:16379/0` means "use TLS Redis, connect to the Tailnet hostname, authenticate as this tenant-scoped Redis user, and validate the server with the provided Redis CA certificate." The password itself is delivered through the approved credential channel, never in documentation or logs. It does not mean "use any Redis IP" and it does not mean "read Redis streams."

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

### 10A. Watchlist Match Binding And Evidence Link Lessons

Finding: a live `watchlist_match` alert is not enough by itself to create a usable Watchlist person match. The alert must bind to a stable Watchlist person id, and the Watchlist UI must link the match back to the source alert evidence.

Root cause: Product originally recorded Watchlist match rows only when the alert payload carried an explicit person id in the expected fields. Some AI-origin rows carried the matched person UUID inside generic `tags`, while the source alert image was stored on the Alert row. The Watchlist match drawer only rendered `match.snapshotUrl`, so it could not open the original alert media when the evidence lived behind the alert media proxy.

Example: an alert with `type=watchlist_match`, a snapshot object, and `tags=["watchlist","<person_uuid>"]` can appear in Alerts with an image. If Product drops the row because `watchlistPersonId` is absent, the Watchlist person's match count stays zero. If Product creates a match row without an alert evidence link, the match drawer can show "No snapshot available" even though the original Alert has media.

Product-side fix: Alerts now forwards `watchlist_match` events to Watchlist even when explicit person id is absent, and Watchlist can temporarily bind a UUID-shaped tag only after validating it against a Watchlist person in the same tenant. Watchlist matches carry the linked alert id. The Watchlist UI must keep Recent Matches as a compact latest report, while person click opens all match entries and match click opens the linked alert evidence through authenticated Veyviz media proxy routes.

Vendor-side contract: AI services must send the matched Watchlist person id explicitly as `watchlistPersonId`, `personId`, `matchedPersonId`, `watchlist.personId`, `watchlist.id`, `watchlistPerson.id`, or `matchedPerson.id`. A UUID in generic tags is migration fallback only. Display names and summary text are not stable identifiers.

Evidence rule: production proof must include an end-to-end Watchlist match with source alert id, person id, snapshot media, optional recording clip, Watchlist match row, person match history, and no cross-tenant visibility. Old pre-fix rows are not proof unless replayed/backfilled through an approved, audited path.

Solution: keep vendor docs as source of truth for the explicit person-id payload and keep Product tests for tag-fallback validation, alert evidence linking, and person match-history UI.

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

### 16. Current Thread Product Repair Addendum

This addendum tracks later issues found after the original RCA so they are not lost.

| Issue                                                                    | Root cause                                                                                                                              | Product-side fix/status                                                                                                                                         | Vendor/operator contract                                                                                                                                                           |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alert image clicked but clip downloaded or browser left app context      | UI treated media evidence as a loose URL/download instead of app-owned evidence preview/playback                                        | Product media UX must open alert snapshot in an in-app image preview and alert recording in an in-app video player; browser reads must use private proxy routes | Vendors upload media first, then send bucket/objectKey. Vendors do not send direct signed read URLs as browser UI targets.                                                         |
| Recording browser playback stalled or used disabled signed-read route    | Security fix disabled human signed-read route, but UI/proxy path still needed stable playback and lazy loading                          | Browser playback path is `/web-api/media/recordings/{recordingId}/clip`; `/signed-url` remains disabled for human reads                                         | Vendors use recording upload-url plus recording metadata. Product owns playback proxy and future thumbnail generation.                                                             |
| Recording cards lacked useful thumbnails                                 | Recording metadata and clip proxy do not automatically provide frame thumbnails                                                         | Product backend should generate or expose Product-owned thumbnails; video remains lazy-loaded only when drawer/player opens                                     | Vendors are not required to provide thumbnails unless a later contract adds optional thumbnail object fields.                                                                      |
| Watchlist Alerts had images but Watchlist people showed zero matches     | AI sent person UUID in generic tags, not in explicit person-id field; Product dropped match rows without explicit id                    | Product accepts same-tenant validated UUID-tag fallback for migration and links match rows to alert id                                                          | Vendors must send explicit Watchlist person id fields. Tags fallback is not production contract.                                                                                   |
| Watchlist match drawer had "No snapshot available" while Alert had media | Watchlist drawer rendered only `match.snapshotUrl`, not source alert media                                                              | Product Watchlist UI must use alert-linked media proxy fallback and person click must show all match entries                                                    | Evidence proof must include Alert row, Watchlist match row, linked media, and person match history.                                                                                |
| Forensics processor enablement remained ambiguous                        | Processor URL/token/callback identity were not fully live-proven                                                                        | Keep processor disabled or pending unless Helm/Secret-backed URL/token/callback identity and live canary pass                                                   | Vendor must confirm processor endpoint, auth, callback payload, callback service-client identity, and redacted submit/callback evidence.                                           |
| Webhook proof remained paused                                            | Receiver returned signature/auth errors and owner paused receiver-side work                                                             | Do not claim webhook GO; keep Veyviz-side signing proof separate from receiver acceptance                                                                       | Receiver owner must configure matching signing secret/auth and return receiver-side accepted evidence, or topology no-push must be documented.                                     |
| Topology owned runtime-config refresh writes directly                    | Topology was still writing runtime-config request state through Mongo/K8s backend instead of delegating runtime configuration authority | Runtime-config controller now exposes owner request/status endpoints; topology uses the owner backend through Helm with local backend only as rollback          | Runtime-config ownership is proved by focused source tests and Helm wiring; broader topology split lanes still own device identity, policy audit, legal, and inventory extraction. |
| Helm deploy rendered invalid webhook egress CIDR                         | Optional integration-dispatcher webhook egress CIDR placeholder was not set in prod values and rendered as a literal `ipBlock.cidr`     | Helm values now set the optional CIDR list to empty, and runtime-bundle templates skip unresolved placeholder values before rendering NetworkPolicy `ipBlock`s  | Optional webhook public egress must be a real CIDR list approved by platform; empty means no broad public CIDR egress is added. Revision 216 deployed after the guardrail fix.     |
| Provider identity leaked through Helm config                             | Twilio fallback account SID was stored in prod Helm values while provider secrets should be operator-owned                              | WhatsApp provider is now explicitly `aisensy`, Twilio is disabled/empty in Helm, and AiSensy runtime keys are read from Secret Manager file mounts              | Twilio fallback can be re-enabled only after an operator-owned Secret Manager reference exists for the SID and token; no raw provider SID/token should live in Helm values.        |

Recurrence rule: when Product changes a vendor-facing contract, update the service-client Bible, external ingest spec, recovery handoff/runbook, and this RCA before marking the issue closed.

## Action Table

| Priority             | Action                                                                                                                                   | Owner/Area                         | Evidence/Exit Criteria                                                                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0 before deployment | Re-run Terraform plan against approved backend/state/project/tfvars. Do not reuse stale plan counts.                                     | Platform/Terraform                 | Fresh plan artifact attached; no unapproved destroy/replacement; exact plan count recorded.                                                       |
| P0 before deployment | Produce Cloud Build image digests for every deployable image in the release and regenerate Helm image pins from digest evidence.         | Platform/Release                   | Production digest gate passes; no tag-only/scaffold image remains.                                                                                |
| P0 before deployment | Run tenant-matrix external Redis proof with at least two tenants and attach final evidence.                                              | Redis publisher/Topology/Analytics | Connectivity, allowed write, wrong-tenant denial, raw shared stream denial, dashboard/API proof, load proof, finalizer all pass.                  |
| P0 before deployment | Prove stream/read-model mapping for `img:stream`, `analytics:footfall`, `analytics:perimeter`, `analytics:lnpr`, and `analytics:stream`. | Topology/Analytics/LNPR            | Each stream has expected UI/API movement and durable/read-model readback where required.                                                          |
| P0 before deployment | Prove canonical camera identity for alert ingest and granular analytics.                                                                 | Alerts/API Gateway/Web/Analytics   | Canonical id, short id + agent, wrong-agent, and cross-tenant cases pass.                                                                         |
| P0 before deployment | Prove signed media upload and dashboard readback for image and video alerts.                                                             | Alerts/API Gateway/GCS/Web         | Upload-url, upload, alert post, fresh read URL, UI preview, and cross-tenant absence pass.                                                        |
| P0 before deployment | Prove Watchlist person match binding and evidence drilldown for both tenants.                                                            | Alerts/Watchlist/Web/Vendor        | Explicit person id payload, same-tenant UUID-tag fallback, Alert media, Watchlist match row, person match history, and cross-tenant absence pass. |
| P0 before deployment | Attach Reports SMTP auth preflight and final report email evidence.                                                                      | Reports/Provider/Secrets           | SMTP preflight passes without sending; provider live canary sends; report PDF remains in GCS.                                                     |
| P0 before deployment | Attach real webhook receiver proof or formal no-push decision for topology.                                                              | Integrations/Vendor                | Receiver returns accepted status with artifact, or no-push decision approved and documented.                                                      |
| P0 before deployment | Keep forensics disabled truthfully unless real processor evidence is attached.                                                           | Forensics/API Gateway/Web          | Disabled processor API/UI proof passes, or live processor URL/token/callback canary/metrics pass.                                                 |
| P1 hardening         | Move watchlist/subscriber durable authority to MongoDB and prove Redis flush recovery.                                                   | Watchlist                          | Add person/subscriber, flush Redis in controlled environment, reload from Mongo/GCS.                                                              |
| P1 hardening         | Add durable per-recipient notification/report delivery outbox/status/retry/provider-id model.                                            | Alerts/Reports/Notifications       | Provider failure can be retried and audited without losing delivery state.                                                                        |
| P1 hardening         | Add aggregate-vs-granular reconciliation tests for dashboard and analytics.                                                              | Web/Topology/Analytics             | Aggregate occupancy, floor cards, camera graphs, Analytics KPIs, and granular panels agree by identity/time window.                               |
| P1 hardening         | Add provider canary cadence for Brevo/Twilio/report SMTP/webhook receiver.                                                               | Platform/Provider                  | Scheduled canary artifacts retained and visible to readiness suite.                                                                               |
| P1 hardening         | Add backup/restore/readback drills for MongoDB, GCS objects, Keycloak Postgres, and forensics Postgres.                                  | Platform/SRE                       | Restore-to-staging proof and sample tenant-scoped readbacks exist.                                                                                |
| Deferred             | Native LPR service authoritative traffic switch.                                                                                         | LPR/API Gateway/Analytics          | ADR/switch plan complete; compatibility stream retired or explicitly bounded.                                                                     |
| Deferred             | Independent Operations Ledger event transport/consumer.                                                                                  | Ledger/Analytics                   | Durable event outbox/stream with replay, DLQ, idempotent writes.                                                                                  |
| Deferred             | Live forensics AI processor activation.                                                                                                  | Forensics/Vendor                   | Approved processor endpoint, callback service client, canary, metrics, and rollback plan.                                                         |
| Deferred             | Per-tenant bucket isolation beyond current prefix/bucket strategy.                                                                       | Platform/Security                  | Separate ADR and migration/restore proof.                                                                                                         |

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

# 2026-07-10 TPC Helm ownership and reproducibility findings

- Effective release values inherited `global.gcpProjectId` and `global.imageRegistry` from obsolete chart defaults even though workload images and runtime placeholders used `vevyiz-tenants`. Production overlay now overrides both values explicitly.
- Operations Ledger Managed Prometheus resources existed in chart source but stayed disabled in production values. Revision 217 enables `PodMonitoring` and `Rules` for the Ledger metrics endpoint.
- Existing generated runtime bundles contain fixes missing from their Kustomize source overlays. A clean regeneration removed those fixes and failed focused chart tests. Generated output was restored; Ledger rollout nonce was added to source, renderer mapping, and current generated bundles. Full source-to-generated reconciliation remains required before claiming generated-bundle reproducibility.
- Service-specific `operationsLedger.rolloutNonce` now permits Helm-owned Ledger restart proof without restarting every workload through the shared runtime-placeholder checksum.
- Managed Prometheus discovered the Ledger target but reported `context deadline exceeded`. Root cause: platform-core ingress policy did not allow collector traffic. Policy now allows only `gmp-system` pods labeled `app=managed-prometheus-collector` on TCP 3000.
- Revision 219 deployed the policy. Collector target became `up`; backend returned required Ledger vectors; all three alert expressions evaluated with zero firing results.
- TPC recovery omitted the existing `mongodb.backup` values while leaving the Helm template present. This caused backup resources to disappear and earlier rollback history to fail on a missing CronJob. Revision 220 restored daily logical backup and passed fresh dump, disposable restore, collection readback, cleanup, and GCS proof upload.
- Native LPR live proof exposed camera registration HTTP 503 after topology delegated runtime refresh to `runtime-config-controller`. Owner service could read `runtime-config-request` but RBAC omitted update/patch on that ConfigMap. Helm RBAC now grants update/patch only for the named request ConfigMap.
- After RBAC was corrected, the same proof exposed a Kubernetes optimistic-concurrency race: two runtime-config request writers could read the same ConfigMap `resourceVersion`, causing the later replace to fail with HTTP 409 and surface as camera registration HTTP 503. The runtime-config owner now retries a bounded three times, rereading the latest ConfigMap before every replace. A focused regression test reproduces the stale-version conflict and proves the retry uses the new version.
- The first conflict fix recognized plain `{statusCode: 409}` test doubles but not the actual `@kubernetes/client-node` error, which reported `HTTP-Code: 409` and embedded the Kubernetes Status body in the error message. It also retried a stale request body, risking lost merged actions. The corrected fix recognizes the real client error shape and retries the entire request read/merge/write transaction so generation, targets, and actions are rebuilt from the latest state. Live proof must use the corrected image; the first image is not accepted as closure evidence.
- After native LPR mTLS ingest returned HTTP 201, the browser compatibility read `/api/analytics/lpr-visit-sessions` remained empty because the Analytics controller still called Analytics directly. Native authority was enabled for `/api/lpr/*`, but the existing UI route bypassed the authority router. The compatibility URLs now delegate to `LprAuthorityRoutingService`; URL, permissions, and response contract remain stable while native LPR becomes the actual read authority.
- The next live run proved another deployment-truth failure: Helm enabled native LPR authority while pinning an LPR image built on June 29, but nested HTTP recognition materialization landed July 4. The old service returned HTTP 201 and queued the command while reporting `materialized=false`, so UI reads correctly stayed empty. The production proof now asserts `materialized=true` in the ingest response, and native authority cannot be accepted unless the current LPR source image is Cloud-Built, digest-pinned, and passes the readback test.
- Deploying the current LPR image then exposed a hidden Helm contract gap: the current authority service calls Operations Ledger over internal TLS and fails closed when `/run/internal-http-pki/internal-http-ca.crt` is unavailable, but the LPR Deployment did not mount the shared internal CA secret. The stale image masked the missing runtime dependency because it did not execute that authority path. Helm now declares the CA path and mounts the existing internal PKI secret read-only. Recurrence rule: a service image may not be promoted when its required runtime files differ from the rendered Deployment; focused chart validation and startup/readiness proof must accompany the digest change.
- Revision 230 current-path AI-rule proof exposed a merge-regression in the Operations Ledger extraction: API Gateway routed area upserts and calibration publication to `operations-ledger-service`, but the owner controller no longer registered `operations.ledger.areas.upsert` or `operations.ledger.calibration_published`. Earlier commits had added each handler, but later branch integration left an older 20-command contract in the final tree. Reads therefore worked while area writes returned HTTP 500 and calibration sync logged “no matching message handler.” The final owner contract now registers both commands and its source test cross-checks the two gateway write paths. Recurrence rule: ancestry alone is not consolidation proof; final-tree contract parity and live current-path writes are required after every merge train.
- The first Ledger image pin copied a visually wrapped Cloud Build digest incorrectly and Kubernetes rejected the new pod with `InvalidImageName`; the previous pod remained available and the release was rolled back. The pin was corrected from Artifact Registry's authoritative `image_summary.digest`, not from terminal text. Recurrence rule: image digests must be machine-read from Artifact Registry or Cloud Build JSON and length/format validated before committing Helm values.
- After the owner handlers were deployed, Ledger area upsert still failed because `operations-ledger-service` delegates the remaining compatibility command to Analytics, while the deployed Analytics digest was built June 30 and the required area-upsert/calibration handlers landed July 6. Unit tests against current source passed, but live RPC correctly reported no matching downstream handler. The current Analytics source is now Cloud-Built and digest-pinned. Recurrence rule: a final integration release must compare each deployed image creation time/source commit against all service files changed since that image; building only the most obvious front-door service is not a valid final-head deployment.
- Revision 234 current-path proof then reached the LPR gate but the visit was invisible. The AI-rule endpoint persisted the recognition and sessionized it inside Analytics, while the public compatibility read had correctly moved to native LPR. This split-brain authority accepted the write into the database that production no longer reads. The repaired path requires `agentId`, validates tenant/site/agent/canonical-camera identity, sends the recognition to native LPR before reporting success, requires `materialized=true`, and suppresses Analytics visit-session writes while native authority is enabled. Analytics keeps only its summarized recognition projection. Recurrence rule: switching reads without switching every write producer is not an authority cutover; live current-path proof must cover every producer, including AI-rule LPR gates.
- Cloud Build `8358cea5-0c13-41b1-9f40-3e00b2d29d7c` produced the repaired Analytics image digest `sha256:e562d49518a808e3362e5d1e135e6112635f9d37efe57cde528a005feb260299`. The digest is pinned in the production Helm values; acceptance still requires two-tenant live AI-rule chain readback after rollout.
- Strict Helm rendering before that rollout found two production values that had silently fallen back to literal placeholders: notification delivery retention and Analytics-to-Topology TLS mode. The production values now explicitly set `notification-delivery-retention-days=180` and `topology-service-tls-enabled=true`, matching the approved retention policy and Topology's TLS-by-default TCP server. Revision 235 briefly set the topology client flag to `false` based on neighboring service flags; live AI-rule proof correctly failed with `Connection closed`, while API Gateway's TLS-default client remained healthy. Recurrence rule: every deployment candidate must pass placeholder rejection, and a newly explicit transport value must be checked against the server bootstrap default rather than inferred from another service.
- The final-tree Operations Ledger package was not an authority service: 21 of 22 commands were forwarded to Analytics, its private database had no collections, and Analytics still owned the replayable outbox, checkpoints, dead letters, rules, events, reports, and duplicate command controllers. The earlier "direct extraction" created a pod boundary by importing or proxying Analytics logic, which is deployment separation without data or behavior ownership. The repair moves the complete Ledger domain and all `operations_*` models into `operations-ledger-service`, makes all 24 owner commands local, turns Analytics into a typed fact publisher, removes Analytics Ledger model registration/controllers, and makes owner authority a required health condition. Recurrence rule: an owner service is not extracted while it imports, proxies, registers, or writes the previous owner's domain models.
- The Helm Operations Ledger seed job also used `topology-service`, the API Gateway image, the topology Mongo secret, and `ANALYTICS_MONGO_DB`; every seed therefore reinforced the false ownership boundary. It now runs as `operations-ledger-service`, uses that image and Secret Manager mount, and targets `veyviz_operations_ledger`. An idempotent Helm pre-upgrade migration copies only valid tenant-scoped `operations_*` rows, preserves indexes, excludes legacy tenantless rows, verifies per-batch readback digests, and records a migration marker without printing document contents. Recurrence rule: seed, migration, backup, restore, service runtime, and health checks must all name the same data owner and database.
- The production overlay inherited `MEDIA_PROOF_PUBLISHER_ENABLED=true` from the premium profile while explicitly setting `mediaProofPublisher.enabled=false`; runtime consumers were told a workload existed when Helm intentionally omitted it. The overlay also labeled its runtime environment `qa`. Production now explicitly advertises the publisher as disabled and uses `env=prod`. Recurrence rule: strict rendering must compare feature flags in generated runtime ConfigMaps with the actual rendered workload set, not validate each value in isolation.
- Runtime Config authority source was complete but the deploy contract was not: Topology targeted `http://runtime-config-controller:4012` while Helm rendered no Service, the pod exported obsolete `MONGO_URI` instead of `RUNTIME_CONFIG_MONGO_URI_FILE`, and its SecretProviderClass mounted no internal token. The chart and canonical Kustomize source now provide the ClusterIP Service, scoped Mongo env/file contract, operator-owned internal token mount, Runtime Config workload identity, and Topology-only ingress. Recurrence rule: an extracted authority is not deployable until caller DNS, credentials, IAM, network policy, startup config, and focused chart tests are all present.
- A clean runtime-bundle regeneration again removed production overlays that exist only in checked-in Helm output, including provider, native-LPR, media, webhook, DB rollout, and Redis publisher settings. The generated files were restored before the narrow Runtime Config changes were applied. Recurrence rule: do not regenerate production runtime bundles until source-to-generated reconciliation moves every retained production overlay into canonical Kustomize or a deterministic post-render layer; chart tests must reject any loss.
- Service-client publish-ticket failures previously returned `401 mTLS certificate is not active` for both confirmed certificate rejection and Device Identity authority outages. This hid migration/availability defects as a credential problem. API Gateway now returns 401 only for confirmed missing, mismatched, revoked, or expired certificates and returns 503 when the certificate authority cannot be reached. The current image and Device Identity migration still require Cloud Build/Helm deployment before this is live proof.
- The first Mongo authority rollout design reconciled service users in a `post-upgrade` hook while dependent workloads could restart with authenticated URIs during the same upgrade. That ordering could deadlock an atomic release: applications would wait for users that Helm would create only after applications became ready. Bootstrap Mongo now mounts the authority secrets, creates root and service users in a `postStart` gate, and does not report ready until the reconciliation marker exists. Recurrence rule: credential consumers may not roll before the credential authority has created and verified their identities.
- A security review found that the long-lived Operations Ledger runtime identity could read the cross-database migration URI, including Analytics read authority. Terraform now gives that secret only to Mongo bootstrap and a dedicated `operations-ledger-migration` identity; the Helm hook uses the dedicated KSA/GSA. Recurrence rule: one-time migration authority must never remain attached to a long-lived runtime pod.
- The optional hub `cloud-processor` was rendered as a permanent `0/0` Deployment with broad Secret Manager access even though production uses external service-client `hd_ai` and the worker supplies only an optional MQTT SD-JPEG fallback. Helm now treats disabled as absent, and Terraform revoked its unused secret access. Recurrence rule: disabled scaffold capabilities must not appear as unhealthy production workloads or retain dormant credential access.
- Device and service-client certificate revocations were written only to the new Device Identity authority after cutover. Rolling back to the compatibility authority could therefore revive a credential revoked after deployment. Revocation now commits to Device Identity first and mirrors the revoke to the compatibility store; a failed authoritative revoke does not mutate the fallback. Recurrence rule: authority rollback windows require revoke-only dual write or rollback must be prohibited.
- Cloud Build `4328d5f2-af27-44b0-9b5b-a6eff7b87d39` completed the 12-image final train successfully. The source changed afterward for certificate revoke mirroring, so Topology requires one narrow follow-up Cloud Build before Helm. Recurrence rule: every image pin must identify the exact source commit, and post-build source changes require a replacement digest for the affected image.
- Rolling back the full release to revision 236 would remove Mongo `--auth` and the extracted authority workloads. Production rollback tooling now validates the target manifest and refuses any revision without authenticated Mongo plus Device Identity, Operations Ledger, Runtime Config, and native LPR. Recurrence rule: after an authority cutover, rollback means a known-good post-cutover revision, never the pre-cutover release.
- The first live Mongo authority rollout failed because the production overlay did not render the Mongo authority KSA and SecretProviderClass even though dependent workloads were switched to authenticated URIs. StatefulSet `OrderedReady` then preserved the unready pod, and historical immutable hook Jobs made a normal rollback unsafe. Recovery stayed inside Helm: correct the render, scale the StatefulSet through Helm, and retain the PVC. Recurrence rule: strict chart tests must prove every credential authority resource exists before any consumer switches credentials; rollback validation must reject historical manifests that remove required authority resources.
- Running service-user reconciliation from MongoDB `postStart` coupled database availability to Secret Manager, user reconciliation, and every shell step. A transient reconciliation failure killed MongoDB and caused a platform-wide outage. Reconciliation now runs as the existing Helm-owned bootstrap Job after Mongo reaches writable-primary state. Recurrence rule: long-lived database lifecycle hooks may gate initial readiness, but must not repeatedly terminate a healthy database because an external reconciliation task fails.
- The first multi-database restore proof used an `admin` database URI, which constrained `mongodump`/`mongorestore` instead of proving the complete server authority set. The proof now uses the server URI and validates Analytics and Operations Ledger independently. Recurrence rule: backup proof must name every authoritative database, compare collection counts after restore, and fail if any requested database is absent.
- The backup identity could restore disposable databases but could not remove them, and stale restore-smoke databases survived an earlier failed hook. The authority now has only the additional database-administration capability required for disposable cleanup; the proof removes its current database and globally verifies no stale restore-smoke database remains. Recurrence rule: restore drills are incomplete until cleanup is verified across the server, and backup authority must not be reused by application runtimes.
- Runtime Config failed after the authority rollout because it attempted to create a custom unique `_id` index, which MongoDB rejects. An older replica temporarily masked the new replica failure. The service now relies on MongoDB's built-in `_id` index and retains its tenant-specific unique index; a focused test rejects future explicit `_id` index declarations. Recurrence rule: rollout acceptance requires every new replica to become ready on the new digest with zero startup restarts, not merely aggregate Deployment availability.
- Device Identity extraction exposed two independent service-boundary defects. API Gateway selected the correct `device-identity-service` host but inherited the generic TCP port `7001` while Device Identity listens on `7012`, so device pages and connector certificate checks failed despite both pods being healthy. After the explicit port was deployed, expected Nest `HttpException` results from Device Identity were serialized by the TCP transport as generic internal errors, turning states such as `active certificate not found` into misleading HTTP 500/503 responses. API Gateway now has an explicit Device Identity host/port contract, and the owner controller converts safe HTTP errors into structured `RpcException` envelopes with status and message. Recurrence rule: every extracted owner must have focused caller-target tests for host and port plus contract tests proving 400/401/403/404 survive the transport boundary; pod readiness alone is not an API contract proof.
- The first live Device Identity mapping write then reached the owner but timed out while the owner validated agent references through Topology. The platform-core ingress policy allowed API Gateway, Analytics, Alerts, Ledger, and Redis publisher callers into Topology on TCP `7001`, but omitted `device-identity-service`. Device listing and certificate reads therefore worked while mapping writes returned HTTP 500. Canonical Kustomize and both Helm runtime bundles now allow only Device Identity pods to reach platform-core TCP `7001`, and the strict chart validator requires that path. Recurrence rule: extraction acceptance must exercise at least one owner write that traverses every declared downstream dependency; read-only health and list calls do not prove the service dependency graph.
- After the forward path opened, the mapping persisted but runtime refresh failed when Topology built its tenant snapshot: Topology must call Device Identity on TCP `7012` to include authoritative device-agent-camera bindings, and that reverse path was also absent. The scoped platform-core policy now declares both directions and the validator checks both. Recurrence rule: authority dependency reviews must model request-response workflows, including callbacks and snapshot hydration, instead of documenting only the first RPC hop.

## 2026-07-11 Extracted-Owner Rollout RCA Addendum

This addendum records failures exposed while deploying the extracted-owner
release. Each repair below is present in the current branch. None is evidence
that the rollout now running completed or that its live acceptance gates pass.

### Runtime-user ordering

The first credential bootstrap reconciled migration identities but could still
let IAM and Redis Publisher Lifecycle runtime pods start before their dedicated
runtime Mongo users existed. The repair extends the pre-cutover bootstrap to
reconcile runtime users before migrations and owner workloads. Recurrence
control: rendered hook weights and tests must prove `runtime identity ->
migration -> workload`, and live acceptance must show owner authentication and
readback on the intended digest. Source repair: `7ac4cdd8`.

### Migration DNS

The isolated pre-upgrade bootstrap could reach Mongo by policy but could not
resolve the Mongo Service because DNS egress was omitted. The repair adds DNS
only for the bootstrap while retaining the narrow Mongo destination. Recurrence
control: every isolated job test must assert DNS plus its exact destination,
not merely the destination port. Source repair: `309dcbfd`.

### Null Mongo index options

The IAM migration copied index metadata such as `sparse: null`; MongoDB accepts
an omitted option but rejects invalid null options during `createIndex`. The
repair copies only supported, non-null portable options and tests null and valid
metadata. Recurrence control: migration proof must include index recreation and
readback, not only document copy. Source repair: `2ad0ff53`.

### Migration/runtime URI authority mix-up

Redis Publisher Lifecycle migration reused the strict runtime authority
resolver. Runtime correctly requires its URI database to equal the owned
database, while migration must read Topology and write the new owner database,
possibly through an `admin` authentication database. The repair resolves source
and target URI/database pairs independently and rejects an identical source and
target. Runtime strictness remains unchanged. Source repair: `32ae3ac5`.

### Stale CSI mounts

Several workloads and Jobs still referenced placeholder or old
SecretProviderClass names after owner-specific secret contents changed. Existing
pods could therefore retain stale mount contracts, and an in-place
SecretProviderClass name did not guarantee a fresh volume contract. The repair
versions owner classes as `owner-v2`, updates every consumer reference and
checksum, and makes the rollout create/remount the intended class. Recurrence
control: render tests must join each volume reference to an existing exact-name
SecretProviderClass and its required paths. Source repair: `1b3481c6`.

### Missing owner PKI certificates

The existing internal PKI Secret predated IAM and Redis Publisher Lifecycle, so
enabling those TLS owners did not imply that `<owner>.crt` and `<owner>.key`
existed. The chart now fails rendering against an existing Secret missing an
enabled owner's pair and requires an approved PKI rotation. Recurrence control:
owner enablement, SAN/name, cert/key presence, client trust, and live TLS calls
are one gate. Source repair: `1b3481c6`.

### Post-upgrade user deadlock

The original chart scheduled migration-user creation as `post-upgrade`, while
pre-upgrade migrations and rolling workloads already required those users. An
atomic release could wait for consumers that were waiting for credentials Helm
would create only after success. The repair moves least-privilege user bootstrap
ahead of migrations and runtime rollout. Recurrence control: hook-order tests
must prove `credential authority -> users -> migrations -> workloads`; a
post-upgrade identity creator is forbidden for same-upgrade consumers. Source
repair: `75f7e501`.

### Topology Docker CMD

The Topology production image invoked
`dist/services/topology/src/main.js`, but the compiled image layout exposes
`dist/main.js`. The container could not start despite a successful build. The
Docker CMD now names the packaged entry point and a focused deployment test
locks it. Recurrence control: every built image needs a container startup smoke,
not only TypeScript compilation. Source repair: `b39456ce`.

### Signaling token path

Signaling declared its owner token at `/run/signaling-owner/...` while the CSI
volume mounted it under `/run/secrets/veyviz/signaling-owner/...`. The owner
could start without reading its dedicated token or fail closed on live-control
calls. Helm, canonical Kustomize, and tests now use the mounted path. Recurrence
control: compare every `*_FILE` value to the exact rendered mount and provider
path. Source repairs: `b39456ce`, `5d58f2e5`.

### Broad egress isolation

A new `Egress` policy selected API Gateway, Topology, and Redis Publisher Bridge
together but listed only the newly extracted-owner destinations. Because any
selecting egress policy isolates a pod and allowed rules are additive only with
other matching policies, this broad selector removed unrelated required caller
paths. The repair removes the broad policy and adds only the missing Redis
Publisher Bridge-to-owner rule to the bridge's existing boundary. Recurrence
control: extend the existing workload boundary and test the full dependency
graph whenever adding egress isolation. Source repair: `edf4cdf6`.

### API Gateway dedicated token env omission and weak regex

The API Gateway CSI provider mounted owner tokens, but the Deployment omitted
the four dedicated `*_TOKEN_FILE` env variables for IAM, Redis Publisher
Lifecycle, Device Identity, and Signaling. An earlier regex test could scan
across YAML documents and find token names in another workload, falsely passing
without proving they belonged to `api-gateway-core`. The repair adds all four
envs to both runtime bundles and scopes tests to the parsed Gateway Deployment
document. Recurrence control: secret presence, volume mount, file env, and
caller ownership must be asserted within one rendered workload object. Source
repair: `01f393bc`.

### IAM caller token file-loader bug

IAM's inbound owner token supported the mounted file, but its outbound Policy
Audit and Topology clients read only `INTERNAL_SERVICE_TOKEN`. Production
supplies `INTERNAL_SERVICE_TOKEN_FILE`, so owner calls failed even though the
secret was mounted. A shared fail-closed loader now reads and trims the mounted
file first, falls back to the direct env only when no file is configured, and is
covered by file-only tests. Recurrence control: every caller must be tested with
the same file-based secret contract used in production. Source repair:
`58df44ee`.

## Addendum Proof Boundary

The commits above explain and repair observed defects at source/render level.
Release acceptance still requires current image digests, completed Helm status,
new-replica readiness and restart evidence, migration markers and readback,
mounted PKI/token proof, owner dependency calls, runtime smoke, and two-tenant
product proof. Until those artifacts exist for the final digest set, the
hard-gate decision remains `NO_GO`.

## 2026-07-12 Forensics Dependency Facade Runtime Boundary

The extracted Forensics owner correctly stopped using broad credentials and
called a purpose-JWT-protected dependency facade. The first live rollout still
failed because only the Forensics-to-facade hop was modeled. The facade could
resolve owner Services but target ingress policies rejected Topology,
Watchlist, Recordings, and Device Identity calls. A search remained open for
134 seconds and then returned HTTP 500 even though every pod was healthy.

The Helm repair models both sides of every declared facade dependency: DNS,
facade egress, target ingress, and exact TCP port. Live revision 345 proved TCP
reachability from the facade to all five declared owners. Recurrence rule: an
extracted facade is not accepted by pod readiness or one-hop connectivity; its
complete caller-to-owner graph must have focused render tests and an in-pod
connection matrix.

## 2026-07-12 Alert Delivery Identity And SMTP Drift

Alerts stored a public/vendor `id`, but notification, event-outbox, and
Watchlist linkage preferred Mongo `_id`. Browser delivery proof queried by the
public alert id and therefore returned an empty list while the durable jobs
existed under the internal row id. The owner now uses the public id whenever it
is supplied and falls back to Mongo id only for Product-created rows without an
explicit id. Focused tests lock the same id across Alerts, delivery outbox,
event outbox, and Watchlist evidence.

The same canary exposed independent SMTP configuration drift: Reports used the
new Brevo login, while Alerts kept the old login with the new password. The
provider rejected Alerts authentication and the durable worker recorded five
attempts ending in `retry_dead`. Helm now owns the corrected Alerts login while
Secret Manager remains operator-owned for the password. Live SMTP verification
passes without sending mail.

Recurrence rules:

- Public source ids, not persistence ids, are cross-domain correlation keys.
- Provider login, password-secret reference, sender address, and non-sending
  authentication preflight are one deployment gate per sending service.
- Retry limits count toward provider-canary send budgets.

## 2026-07-12 Rollback Rehearsal

Helm revision 347 restored revision 345. Helm revision 348 restored the fixed
revision 346. The final release converged, the public health endpoint returned
HTTP 200, Alerts ran the expected digest, and its SMTP authentication preflight
passed. No direct Kubernetes mutation, local image push, database edit, or
Secret Manager mutation was used.

## 2026-07-12 Device Identity Issuing-CA Trust Mismatch

A service-client certificate issued before the final Device Identity wiring
could not reach the strict mTLS ingest host. Device Identity can generate a
database-local fallback CA when the Terraform-managed CA files are absent, but
the GCP frontend trusts only the Terraform-managed service-client CA.

Device Identity now has least-privilege access to the existing CA certificate
and private-key secrets. Helm mounts them and sets
`SERVICE_CLIENT_CA_CERT_PATH` and `SERVICE_CLIENT_CA_KEY_PATH`. Canonical
Kustomize wiring now declares the same files, and its test scopes assertions to
the Device Identity SecretProviderClass instead of accidentally matching
Topology's entries.

A fresh Pukalakkatt Product client, bootstrap token, and certificate each
returned HTTP 201. The certificate completed TLS at `ingest.veyviz.com` and an
intentionally empty request reached Product validation with HTTP 400. Existing
certificates issued by an untrusted fallback CA must be reissued; they cannot
be repaired in place.

## 2026-07-12 Policy Audit TLS And Integrity Verification

Policy Audit was upgraded from plaintext Nest TCP to verified internal TLS, but
IAM still used a plaintext client. The Helm post-upgrade Keycloak bootstrap
therefore reached IAM, failed on IAM's synchronous audit write, and returned
HTTP 500. IAM now validates Policy Audit with the mounted internal CA and fails
closed if that CA is missing. Helm revision 353 proved the corrected bootstrap.

The first live integrity verifier loaded an entire tenant chain in one request.
With millions of historical rows, synchronous hashing starved the health
endpoint and caused a liveness restart. Verification now uses 500-row keyset
batches, carries the expected previous hash between batches, and yields between
full batches. Revision 354 completed both tenant scans while keeping the owner
available.

The live scan found that almost all historical pre-production rows violate the
current canonical hash-chain contract. This is an evidence blocker, not a
reason to weaken verification. Recurrence rules:

- Every secured owner listener change must include every production caller in
  the same focused contract test and rollout.
- Integrity tools must be bounded and remain compatible with liveness probes.
- Approved pre-production exclusions require a Product-owned audited chain
  epoch; never rewrite audit rows directly.

## 2026-07-12 Connector Telemetry Token And Tenant Contract Recurrence

The Pukalakkatt Windows connector was healthy after enrollment repair: MQTT
connected, heartbeats published, the SD publish ticket was granted, and the
media sink was running. The Product still displayed the camera as offline
because the MQTT Bridge telemetry was rejected or malformed after it entered
the cluster.

Two independent Product defects were present:

1. MQTT Bridge used the scoped live-video service token, while the Heartbeat
   and Live State controllers required the unrelated generic internal token.
   Both requests returned HTTP 403 even though the caller had the correct
   least-privilege credential for this domain.
2. After the scoped guard was corrected, Live State still wrapped the camera
   body without forwarding top-level `tenantId` to Analytics. Heartbeats used
   the correct envelope, but Live State returned HTTP 500 with `tenantId is
required`.

The controllers now accept the scoped live-video guard and Live State forwards
the authoritative tenant in the internal command envelope. Cloud Build image
`sha256:8de6dec480a8d35b158c537df138bdd2ec6ef3f9cfb2a9749b14fae2788700d4`
is deployed in Helm revision 360. Repeated production requests now return HTTP
201 for both `/api/heartbeats/ingest` and `/api/live/state/upsert`.

Recurrence rules:

- A scoped caller token and its receiving guard are one contract and must be
  tested together from rendered workload to controller.
- Tenant identity is mandatory at every service boundary; wrapping a body must
  never drop the top-level tenant authority expected by the downstream owner.
- Camera-online acceptance requires connector publish proof, bridge forwarding
  proof, owner persistence proof, and authenticated UI readback. Pod readiness
  or MQTT connection alone is insufficient.

## 2026-07-12 Active Closure Incidents

### Alerts media upload failed before GCS

`POST /ingest-api/api/media/alerts/upload-url` accepted the service-client certificate, then
returned HTTP 500 while checking certificate activity. The Alerts API Gateway expected
`DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE`, but its SecretProviderClass did not mount the
Device Identity token and its workload identity lacked accessor permission for that secret.
The reproducible repair adds the existing secret to the Helm CSI contract and grants only the
`api-gateway-alerts` GSA `roles/secretmanager.secretAccessor` on that secret through Terraform.
Recurrence coverage must verify the caller env name, mounted file path, SecretProviderClass object,
workload IAM binding, and a service-client upload-url response together.

### Viewer HD dead idempotency winner

A failed or interrupted connector-control attempt could leave a short idempotency reservation after
the lease row disappeared. A rapid retry selected the dead winner, waited only 25 ms, and returned
`503 live HD lease idempotency state unavailable`. Signaling now persists candidates before claims,
keeps a retry candidate while a prior winner is checked, and reclaims a dead reservation within a
bounded window. Live closure still requires an HD lease response, connector `hd_forward` receipt,
first usable frame, and clean release back to SD.

### Independent 15-second stream-start contract

Product and Connector implement the same behavior independently; neither imports or calls the
other's implementation. A stream has one 15-second startup deadline. Each network connection
attempt is capped at three seconds. Authentication and negotiation consume the same deadline.
Success requires a usable first video frame before expiry. Expiry marks the stream unavailable and
enters controlled reconnection. ICE, TCP, MQTT, or RTSP connection alone is not video success.

### KGF telemetry and publisher failures

KGF media visibility and dashboard health were different truths: MediaMTX could expose a stream
while the dashboard remained `0/5` because no accepted KGF heartbeat/live-state updates arrived.
Read-only Pi evidence showed MQTT disconnect `rc=7`, no heartbeat successes, repeated RTSP
`ANNOUNCE 400`, and `media_publisher_unavailable`. Connector RCA identified two independent
defects: MQTT CONNECT omitted the enrolled device ID username, and a remote loopback publish URL
could target the connector's own relay. Five-camera SD plus HD_AI remains `NO_GO` until the corrected
bundle is installed and post-fix thermal/uplink continuity is measured.

### Device mapping did not durably refresh tenant MQTT authority

Saving a Device Identity mapping changed the authoritative device document, but did not durably
couple that write to regeneration of the same tenant's Runtime Config snapshot and MQTT ACL. A
separate camera/topology refresh could make one tenant appear healthy while another tenant remained
`0/N` online after an equivalent mapping change. That difference was incidental execution order,
not a valid multi-tenant product rule.

The source repair makes the owner write and refresh intent one PostgreSQL transaction. Device
Identity keeps one coalesced outbox row per tenant, retries with a lease and bounded exponential
backoff, reconciles all device/outbox tenants on startup, and records attempts, failures, delivery,
and stale backlog health without exposing tenant data. Topology is only the narrow projection
facade: it rebuilds the requested tenant snapshot and passes the same event ID to Runtime Config as
the snapshot source and owner idempotency key. Runtime Config remains the owner that regenerates and
applies MQTT authority.

Recurrence rules:

- An authoritative mapping save is successful only when its durable refresh intent is committed in
  the same transaction.
- Downstream unavailability must not block Device Identity startup; the outbox retries until applied
  and readiness fails if backlog age exceeds the configured threshold.
- Device Identity projection RPC uses its scoped token, a bounded timeout, tenant/event validation,
  and an acknowledgement carrying the same tenant and event ID.
- Startup reconciliation includes outbox-only tenants so deleting a tenant's final device can still
  remove stale MQTT permissions.
- Helm must create the outbox schema before the owner starts. The production chart uses a
  schema-only pre-install/pre-upgrade hook and must not rerun the historical Topology identity import.
- Source completion is not live closure. Deployment and two-tenant UI/API readback remain required
  before this recurrence is marked deployed.

# 2026-07-12 Alert media upload URL certificate-authority timeout

- Symptom: authenticated service clients reached `POST /ingest-api/api/media/alerts/upload-url`, but the Alerts gateway returned `500`, then the hardened error mapping returned `503 mTLS certificate authority is unavailable`.
- Root cause: the Device Identity owner token was mounted correctly, but `platform-core-ingress-boundary` allowed `api-gateway-alerts` to reach ports `7001` and `8080` only. The certificate-status command uses Device Identity TCP port `7012`, so the internal connection timed out.
- Reproducible fix: both Helm runtime profiles now allow only pods labelled `app.kubernetes.io/name: api-gateway-alerts` to reach platform-core TCP `7012`. No broad ingress rule or direct runtime patch was used.
- Deployment: Helm release `vevyiz-tenants`, namespace `vevyiz-tenants`, revision `383`.
- Live proof: TCP connectivity from the Alerts gateway to `device-identity-service:7012` passed, and subsequent service-client upload-url requests returned HTTP `201` with request durations between approximately 132 ms and 374 ms.
