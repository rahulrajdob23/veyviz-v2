# Veyviz Customer Release Stabilization

## Parallel Closure Handoff, Live Lifecycle RCA, Watchlist and Notification Integrity Pack v1.3

**Controlling source pack:** `veyviz_customer_release_stabilization_parallel_execution_pack_v1_1.md`  
**This document:** combines the remaining-pack closure plan with the contained Mobile Live lifecycle RCA.  
**Current stabilization branch:** `codex/mobile-customer-release-stabilization-v1`  
**Current unaccepted branch head:** `f454339c2135de4b4dfd557c93a21d0a17124b55`  
**Last reliably understood Live anchor:** `7dffe03345392d57293dee4b769782711276a6a8`  
**Current release verdict:** `NOT_READY`  
**Wave E production candidate:** not authorized  
**Wave F customer artifact:** not started  
**Target physical device:** Samsung Galaxy F22, Android 13

> **v1.3 controlling update:** This document now also governs Web Watchlist interaction, Watchlist policy precedence, match-score/threshold integrity, Alert-taxonomy severity semantics, WhatsApp/email delivery truth, report-delivery feedback, topology label enrichment, and product-wide customer terminology. Sections 24–35 below supersede any earlier wording that allowed raw provider names, raw internal statuses, unexplained policy switches, unfiltered Recent Matches, or ambiguous score/threshold presentation.
> **iOS:** excluded unless separately authorized and evidenced

---

# 1. Authority, purpose, and precedence

This is the engineering handoff for completing the Veyviz customer-release stabilization in parallel without losing the already completed source work or allowing another round of speculative fixes.

The original Parallel Execution Pack v1.1 remains authoritative for:

- product/domain ownership,
- Web contract protection,
- Mobile Experience/BFF architecture,
- tenant isolation,
- capability-driven UI,
- KEEP/FIX/HIDE decisions,
- release evidence,
- production rollout and rollback.

This v1.2 handoff supersedes v1.1 only for:

1. the current pack-completion status;
2. Lane 2 / Mobile Live foreground-recovery execution;
3. Wave D parallel closure order;
4. branch and merge handling around the rejected Live recovery commits;
5. replacement of the stale Checkback 3 with Checkback 3a.

When this document and v1.1 conflict on those five topics, this document wins. All other v1.1 rules continue unchanged.

The purpose is not another audit. The purpose is to close every remaining release gate with implementation, real runtime evidence, physical-device proof, and an auditable release candidate.

---

# 2. Executive command

Engineering must operate in parallel, but with strict file ownership and one integration authority.

The immediate critical path is the Mobile Live lifecycle RCA. That work must be instrumentation-first and evidence-backed.

The rest of the pack must continue in parallel:

- Watchlist runtime durability proof;
- Alert still/clip proof;
- exact camera/time-filtered Recordings;
- production Recordings `500` read-only RCA;
- camera `unknown` versus `degraded` semantics;
- Camera Detail, Dashboard, counters, navigation and human labels;
- Analytics/LNPR/Notifications/Settings closure;
- rendered Web Cameras, HD_AI, Watchlist and PWA proof;
- AUTH-001, tenant-negative, rollback and customer signing.

Do not stop the whole program because Live is blocked. Do not start production release work while Live or any other P0 gate is blocked.

Permitted overall verdicts during this phase are only:

```text
LIVE_LIFECYCLE_GATE_FAILED — OVERALL NOT_READY

LIVE_LIFECYCLE_GATE_PASSED — OTHER WAVE-D GATES REMAIN, OVERALL NOT_READY

READY_FOR_CONTROLLED_PRODUCTION_CANARY
```

No one may return `READY_FOR_RELEASE` from this handoff.

---

# 3. Ground truth at handoff

## 3.1 What has been completed

- Checkpoint 0 inventory and route catalogue.
- Component-level ledger expansion and P0 contract lock.
- Significant source implementation across Watchlist durability, typed Mobile composition, Live lifecycle, private media, Camera/UI, Analytics, LNPR, Settings and Web safety.
- Focused source and build tests for multiple lanes.
- The false card-level `offscreen` stop defect was identified and corrected at `7dffe033` by removing shared-pool stop authority from virtualized cards.
- Pukalakkatt has demonstrated that the core Mobile live path can negotiate, attach a remote track and render frames.

## 3.2 What is not completed

- Reliable Android background → foreground Live recovery.
- Same-APK two-tenant endurance and recovery proof.
- Controlled Watchlist runtime event proof.
- Real Alert thumbnail/still/clip device proof.
- Exact camera/time-filtered Recordings end to end.
- Production Recordings `500` RCA and closure decision.
- Complete camera status semantics; unknown still risks becoming degraded.
- Rendered Web runtime proof for Cameras, HD_AI, Watchlist freshness and PWA.
- Complete AUTH-001 evidence.
- Integrated tenant-negative matrix.
- Rollback rehearsal.
- Approved customer Android signing identity.
- Customer-signed APK/AAB.

## 3.3 Current pack ledger

| Stage                | Status                        | Required next outcome                              |
| -------------------- | ----------------------------- | -------------------------------------------------- |
| Checkpoint 0         | Complete                      | Do not repeat it                                   |
| Wave A / Checkback 1 | Delivered, some gates open    | Use existing contracts and ledger                  |
| Wave B / Checkback 2 | Source substantially complete | Close runtime gaps, do not rewrite all source      |
| Wave C               | Integrated but unaccepted     | Produce a clean integrated RC after final Live fix |
| Wave D / Checkback 3 | Failed/incomplete             | Replace with Checkback 3a                          |
| Wave E / Checkback 4 | Not authorized                | Requires Checkback 3a pass                         |
| Wave F / Checkback 5 | Not started                   | Requires Wave E pass and customer signing          |

---

# 4. Non-negotiable architecture and product rules

## 4.1 Owner authority

- Topology owns registered tenant/site/floor-agent/zone/camera identity and display labels.
- Alerts owns Alert records, status, taxonomy, acknowledgement and evidence relationships.
- Watchlist owns people and person-match projections.
- Recordings owns recording metadata, playback relationships and export jobs.
- Analytics owns authoritative aggregates.
- LPR/LNPR owns vehicle visits, hits, history and triage.
- Signaling/live-control owns descriptors, WHEP sessions, compatibility leases and media readiness.
- Runtime Config owns stream policy.
- Mobile Experience composes Mobile-safe typed responses; it does not invent business truth.
- API Gateway is the authenticated and authorized public edge.
- Native Mobile owns presentation, navigation, device lifecycle, playback lifecycle and private temporary media.

## 4.2 Web protection

- Do not change existing Web response shapes for Mobile convenience.
- Do not make Native Mobile consume Web hooks or Web presentation routes.
- Do not rebuild or deploy Web unless Web source changes.
- Shared owner changes must remain backward-compatible and receive Web regression proof.
- Do not alter Web Live to imitate Native Mobile recovery.

## 4.3 Mobile BFF boundary

Mobile Experience may:

- authorize and scope;
- call owner services;
- join records through canonical identities;
- provide names, capabilities, completeness and freshness;
- translate owner failures into stable Mobile states.

Mobile Experience must not:

- read another owner’s database directly;
- construct canonical camera IDs;
- infer Watchlist truth from Alert titles or LNPR;
- infer camera health from missing firmware;
- duplicate owner persistence;
- return raw private storage or MediaMTX internals.

## 4.4 Identity

Keep these separate at all times:

```text
tenantId
siteId
canonical Topology camera resourceId
short transport cameraId
agentId / floorId
zoneId
alertId
watchlistPersonId
recordingId
```

Use IDs internally. Show human-readable names to users.

Never add KGF- or Pukalakkatt-specific identity logic.

## 4.5 State rendering

- Authoritative complete zero → show `0`.
- Unknown/incomplete → show `Unavailable`, not `0`.
- Unsupported → hide.
- No owner contract → hide.
- Temporarily unavailable supported feature → show a retry state.
- Permanently disabled action → remove it.
- Missing firmware/diagnostics/storage → never imply video degradation.

## 4.6 Proof

The following are not completion evidence by themselves:

- source exists;
- callback exists;
- route exists;
- unit tests pass;
- regex test passes;
- APK builds;
- pod is `1/1`;
- Gateway returns health `200`;
- Helm deploys.

Required proof is the complete user journey with exact source/artifact attribution.

---

# 5. Branch, worktree, and integration topology

## 5.1 Preserve the current branch

Do not force-push, reset or rewrite:

```text
codex/mobile-customer-release-stabilization-v1
```

The current head `f454339c` is a forensic and source-completion reference. Its Live foreground-recovery subset is rejected/unproven; this does not automatically reject unrelated non-Live source work already on the branch.

## 5.2 Live RCA branch

Create an isolated worktree and branch from:

```text
7dffe03345392d57293dee4b769782711276a6a8
```

Suggested branch:

```text
codex/mobile-live-lifecycle-rca-v1
```

Do not cherry-pick the unproven foreground-recovery commits after `7dffe033` into this branch.

First record:

```bash
git log --oneline 7dffe03345392d57293dee4b769782711276a6a8..f454339c2135de4b4dfd557c93a21d0a17124b55
```

Commit that list to the evidence record as the rejected Live recovery delta.

## 5.3 Non-Live lane branches

Create non-Live lane branches from the current stabilization head so they see the latest source, but they must not modify Live-owned files.

Suggested names:

```text
codex/mobile-closure-watchlist-v1
codex/mobile-closure-media-recordings-v1
codex/mobile-closure-camera-navigation-v1
codex/mobile-closure-analytics-utilities-v1
codex/mobile-closure-web-proof-v1
codex/mobile-closure-auth-release-v1
```

## 5.4 Integration branch

Create one release-integration branch owned only by the Release/Integration DRI:

```text
codex/mobile-release-closure-integration-v1
```

Before final RC assembly, the Integration DRI must ensure the four unproven Live recovery commits between `7dffe033` and `f454339c` are not silently retained.

Allowed approaches:

### Preferred

1. Start the integration branch from `7dffe033`.
2. Cherry-pick every accepted non-Live commit after `7dffe033`.
3. Cherry-pick the final evidence-backed Live fix.
4. Re-run the full source and device gates.

### Alternative

1. Start from `f454339c`.
2. Revert the exact unproven Live recovery commits.
3. Cherry-pick the final evidence-backed Live fix.
4. Prove the resulting tree contains no rejected timing workaround.

The Integration DRI must document which approach was used and provide the exact commit manifest.

---

# 6. Exclusive file ownership

Parallel work is permitted only with the following ownership.

| Lane                                           | Exclusive source ownership                                                                                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lane 0 — Contracts/Integration                 | `libs/contracts/**`, central `services/mobile-experience/**`, Mobile Gateway controllers, generated command catalogue, final `NativeApp.tsx` integration                                |
| Lane 1 — Watchlist                             | Alerts outbox/projection/reconciliation and Watchlist projection/persistence files                                                                                                      |
| Lane 2 — Live RCA                              | Live-specific Native media/pool/coordinator files, Live screen/card, Android lifecycle instrumentation plugin, Live tests; direct `NativeApp.tsx` edits only in the isolated RCA branch |
| Lane 3 — Alert Media/Recordings                | media presenters/cache, Alert/Evidence/Recording screens, Recordings owner/query implementation; shared Mobile contract changes submitted to Lane 0                                     |
| Lane 4 — Camera/Navigation/Dashboard           | Camera Detail, Dashboard, typed navigation presenters and customer copy; no direct `NativeApp.tsx` edit                                                                                 |
| Lane 5 — Analytics/LNPR/Notifications/Settings | their screens, presenters and feature tests; no direct `NativeApp.tsx` edit                                                                                                             |
| Lane 6 — Web                                   | `apps/web/**` only, except test evidence references                                                                                                                                     |
| Lane 7 — QA/Auth/Release                       | evidence docs, test harnesses, build/release scripts, signing and rollback records; no feature implementation unless explicitly assigned                                                |

Rules:

- `NativeApp.tsx` is integrated by Lane 0. Feature lanes deliver helper modules/components plus an integration patch note.
- Lane 2 may modify `NativeApp.tsx` only inside its isolated RCA branch. Lane 0 ports the accepted fix.
- Shared DTO or public route changes are made by Lane 0 after a written feature-lane contract request.
- Generated Helm bundles are regenerated only by Lane 7 at release time.
- No lane edits another lane’s owned files without written handoff.

---

# 7. Parallel dependency graph

```text
Lane 0 contract coordination ───────────────────────────────┐
                                                            │
Lane 2 Live RCA ────────────────────────────────┐            │
                                                │            │
Lane 1 Watchlist runtime proof ───────────────┐ │            │
                                              │ │            │
Lane 3 Media + Recordings ───────────────────┐│ │            │
                                             ││ │            │
Lane 4 Camera + Navigation + Dashboard ─────┐││ │            │
                                            │││ │            │
Lane 5 Analytics + utilities ──────────────┐│││ │            │
                                           ││││ │            │
Lane 6 Web runtime proof ──────────────────┐││││ │            │
                                          │││││ │            │
Lane 7 Auth/security/evidence/signing ─────┘││││ │            │
                                           │││││ │            │
                                           └┴┴┴┴─┴────────────┘
                                                     ↓
                                      Lane 0 controlled integration
                                                     ↓
                                      one exact Android RC artifact
                                                     ↓
                                      Pukalakkatt device gate
                                                     ↓
                                      same APK KGF device gate
                                                     ↓
                                           Checkback 3a verdict
```

No non-Live lane waits for Live to perform source work or non-production proof. All lanes wait for the final accepted Live fix before the integrated RC artifact is declared.

---

# 8. Lane 0 — Contracts, integration, and release ledger

## Objective

Keep all feature lanes consistent, prevent contract drift, merge only accepted work, and produce one exact integrated candidate.

## Immediate actions

1. Create the integration branch and lane branches.
2. Publish the exclusive file ownership table.
3. Create `docs/mobile-v1/pack-completion-ledger.csv` with one row per gate.
4. Create `docs/mobile-v1/contract-change-requests/`.
5. Require every feature lane to submit any shared DTO/route change before implementation.
6. Correct stale evidence references that still identify an earlier APK as current.

## Completion ledger columns

```text
gateId
lane
priority
sourceCommit
automatedProof
integrationProof
deviceProof
productionProof
status: PASS | FAIL | BLOCKED | NOT_RUN
evidenceReference
blocker
nextBoundedAction
DRI
lastUpdated
```

## Contract-change request format

```text
Request ID
User journey
Existing public Mobile route
Existing owner command/route
Current request schema
Current response schema
Required additive change
Canonical identities
Permission
Tenant-isolation behavior
Completeness/freshness behavior
Web impact
Backward-compatibility plan
Tests
Owning lane
```

## Required contract closures

- Exact Recordings query with canonical camera context and optional time window.
- Camera status fields that distinguish unknown from degraded.
- Any missing Alert media relationship fields.
- Stable capability flags used to hide unsupported controls.
- No duplicate Mobile routes when the existing catalogue route can be extended additively.

## Integration order

1. shared contracts;
2. owner-service changes;
3. Mobile Experience;
4. API Gateway;
5. feature components/presenters;
6. final `NativeApp.tsx` wiring;
7. Web changes;
8. evidence/test harnesses;
9. release/deployment source.

## Lane 0 stop conditions

Stop integration when:

- a Web response shape is changed for Mobile;
- canonical identity is reconstructed;
- a cross-owner relationship uses display name;
- unknown is mapped to zero or degraded;
- a feature lane bypasses the contract request;
- a test passes only after weakening an existing assertion;
- a rejected Live recovery commit is still present without explicit review.

---

# 9. Lane 2 — Contained Mobile Live lifecycle RCA

## 9.1 Current decision

Overall release status remains `NOT_READY`.

Ground truth:

1. Initial Pukalakkatt playback can negotiate, attach a remote track and render frames.
2. The false card-level `offscreen` stop defect was real and shared.
3. `7dffe033` corrected card stop authority.
4. Backgrounding intentionally closes WebRTC and leases.
5. Automatic Android foreground recovery remains unresolved.
6. Manual Live → Dashboard → Live restarts immediately, so the source, identity, authorization and transport can work.
7. `f454339c` is a rejected/unproven recovery candidate.
8. No further timing-based recovery change is allowed before a complete lifecycle trace.

No backend, Helm, Terraform, Web, MediaMTX, transcoder, identity or tenant-specific change is authorized for this RCA.

## 9.2 Artifact discipline

For every RCA APK record:

```text
Git commit
versionName
versionCode
APK SHA-256
signing-certificate SHA-256
build timestamp
device model
Android version
adb package version
installed timestamp
tenant/site
canonical camera resourceId
short cameraId
agentId
```

Commands:

```bash
sha256sum app-release.apk
apksigner verify --verbose --print-certs app-release.apk
adb shell dumpsys package ai.veyviz.mobile.v1
adb shell getprop ro.product.model
adb shell getprop ro.build.version.release
```

Increment `versionCode` for every physical RCA APK. Expose the Git commit and build identity in Support/Build Information.

## 9.3 Phase 1 — instrumentation only

The first RCA commit must change observability only.

Do not change:

- restart behavior;
- retry timing;
- viewability thresholds;
- cleanup;
- session ownership;
- transport selection.

Capture one monotonic timeline across Android, React Native, the lifecycle coordinator, Live grid pool and WebRTC.

### Android native events

```text
activity_on_create
activity_on_start
activity_on_resume
activity_on_pause
activity_on_stop
activity_on_destroy
activity_window_focus_gained
activity_window_focus_lost
```

### React Native events

```text
appstate_change_active
appstate_change_inactive
appstate_change_background
appstate_focus
lifecycle_signal_received
lifecycle_signal_deduplicated
lifecycle_epoch_started
```

### Live surface events

```text
live_surface_active_changed
visible_camera_set_computed
visible_camera_restart_requested
fullscreen_restart_requested
live_ui_state_changed
```

### Shutdown events

```text
live_shutdown_requested
live_shutdown_started
live_shutdown_completed
peer_close_started
peer_close_completed
lease_release_started
lease_release_completed
ephemeral_stream_handle_cleared
```

### Startup events

```text
stream_descriptor_requested
stream_descriptor_received
stream_descriptor_failed
ice_credentials_requested
ice_credentials_received
ice_credentials_failed
peer_created
whep_post_started
whep_answer_received
remote_description_applied
remote_track_received
render_surface_attached
first_frame_rendered
session_start_failed
```

### Recovery events

```text
recovery_requested
recovery_waiting_for_shutdown
recovery_shutdown_wait_completed
recovery_attempt_started
recovery_attempt_superseded
recovery_attempt_succeeded
recovery_attempt_failed
recovery_exhausted
```

### Required safe fields

```text
monotonicTimestamp
wallClockTimestamp
lifecycleSource: android | appstate_change | appstate_focus | native_bridge | route
lifecycleEpoch
poolGeneration
sessionAttemptId
canonicalCameraResourceId
shortCameraId
agentId
activeOperationalTab
appActive
liveSurfaceActive
cardVisible
priorShutdownState
currentPlaybackState
previousPlaybackState
stopOrRecoveryReason
retryCount
remoteStreamAttached
```

Never log:

- access/refresh/stream tokens;
- signed/private URLs;
- SDP;
- ICE credentials;
- passwords;
- private keys;
- service secrets;
- private IP addresses;
- raw remote stream handles.

Use a bounded in-memory trace and redacted export.

## 9.4 Phase 2 — reproduce before fixing

Use the current Pukalakkatt session first. Do not request KGF login yet.

Run:

1. launch → Live → first frame;
2. Home for 10 seconds → reopen;
3. lock for 10 seconds → unlock;
4. Recents for 10 seconds → return;
5. Live → Dashboard → Live;
6. repeat Home/background three times.

For each scenario prove whether these occurred:

```text
Android onResume
React AppState active
React AppState focus
custom native resume event, if present
lifecycle transition accepted/deduplicated
prior shutdown completed
foreground generation incremented
visible camera recomputed
restart requested
fresh descriptor requested
fresh WHEP negotiation
remote track
first frame
```

No behavior change before the missing or incorrectly ordered stage is identified.

## 9.5 Phase 3 — classification decision tree

### Case A

Android `onResume` absent → Activity/task lifecycle problem.

### Case B

Android `onResume` present, React never reports active/focus → native-to-React delivery problem. Only here is a maintained native lifecycle signal justified.

### Case C

React active present, no recovery request → JavaScript coordinator/state problem. Inspect stale closure, dedupe, active tab, selected site and visible cameras.

### Case D

Recovery begins before shutdown completes → shutdown/start race.

### Case E

Descriptor requested but not returned → API/session/authorization failure. Record stable code and request ID.

### Case F

Descriptor/WHEP succeed but no remote track → WebRTC/media/source stage.

### Case G

Remote track arrives but UI stays CONNECTING → render/state ownership problem.

### Case H

Manual route re-entry succeeds but automatic resume fails → the automatic path is not invoking the same fresh-start command, or invokes it with stale/racing state.

## 9.6 Mandatory hypotheses

Prove or reject all:

- **H1 stale closure:** lifecycle listener sees old session/site/data/camera/tab state.
- **H2 shutdown/restart race:** late old cleanup clears or closes new state.
- **H3 duplicate signals:** Android/AppState/focus/native event ordering creates duplicate or lost transitions.
- **H4 event before readiness:** listener, site, camera data or shutdown is not ready.
- **H5 visible camera not recomputed:** generation changes but no restart is assigned.
- **H6 old-generation callback:** late stop/failure overwrites the new generation.
- **H7 UI-only CONNECTING:** UI changes without a real owned network attempt.

A fixed 250-ms delay is not evidence of readiness.

## 9.7 Phase 4 — one evidence-backed fix

Implement one authoritative lifecycle coordinator.

### Inputs

```text
normalized lifecycle state
current authenticated session
current tenant/site
current operational tab
current visible Live cameras
current fullscreen target
current shutdown promise
current playback generation
```

### Background/inactive

1. start an inactive epoch;
2. cancel pending starts/recovery;
3. mark visible surfaces paused for background;
4. close peers;
5. release leases;
6. clear ephemeral handles;
7. await bounded cleanup;
8. record shutdown completion;
9. do not keep hidden streams running.

### Foreground

1. accept one active transition for the new epoch;
2. await previous shutdown;
3. read current state from refs/coordinator, not stale render closures;
4. verify session;
5. recompute visible cameras;
6. request fresh descriptors/credentials/peers/WHEP;
7. ignore old-generation callbacks;
8. set CONNECTING only when a real attempt starts;
9. set LIVE only after renderable media/first frame;
10. bounded retry for explicit retryable failures.

The same restart command must serve:

- initial Live entry;
- Dashboard → Live;
- foreground recovery;
- network recovery;
- explicit Retry.

Do not:

- keep old peer in background;
- weaken cleanup;
- add tenant conditions;
- derive camera IDs;
- switch tabs as a workaround;
- add arbitrary sleeps;
- use infinite retries;
- create a second transport stack;
- change Web/MediaMTX/transcoder/auth envelopes/backend.

Use standard React Native AppState/focus as primary authority when proven sufficient. Add/retain a custom native signal only if instrumentation proves standard signals are insufficient. Native code must never directly start media.

## 9.8 Phase 5 — automated behavior proof

Required tests:

1. active → background closes peer, releases lease, clears handle, pauses;
2. background → active awaits shutdown and creates one fresh session;
3. duplicate lifecycle signals produce one recovery;
4. late old-generation callback cannot stop new session;
5. resume during shutdown creates no old/new overlap;
6. stale-closure simulation reads current state;
7. single-camera visible tenant restarts without viewability manipulation;
8. five-camera tenant restarts only visible/budgeted previews;
9. permission failure stops retry;
10. temporary network failure performs bounded recovery;
11. manual route and foreground use the same restart command;
12. virtualized card has no pool-stop authority.

Run:

```text
Mobile TypeScript
Mobile contracts
Mobile render/behavior tests
Mobile test:all
git diff --check
```

## 9.9 Phase 6 — Pukalakkatt physical acceptance

One exact APK must pass:

1. initial first frame ≤ 15 seconds;
2. ten Home/resume cycles;
3. five lock/unlock cycles;
4. five Recents/return cycles;
5. temporary Wi-Fi off/on recovery;
6. 30-minute foreground playback;
7. Dashboard preview;
8. Live-grid preview;
9. fullscreen Live;
10. Live → Dashboard → Live;
11. no manual workaround after resume;
12. no false offscreen;
13. no stale CONNECTING > 15 seconds;
14. every stop/recovery has a reason;
15. no tenant hardcoding;
16. Recordings failure remains separate and does not close Live.

Every lifecycle cycle passes only when `first_frame_rendered` occurs after return.

## 9.10 Phase 7 — KGF only after Puk passes

After all Puk gates pass, request exactly:

```text
Pukalakkatt lifecycle gate passed on commit <commit> and APK <hash>.
Please switch the Galaxy F22 to the approved KGF account and reply: logged in to KGF.
```

Do not request or extract credentials.

Test the same installed APK:

- five-camera inventory;
- preview budget;
- budget/offscreen means PAUSED, not failure;
- returning cards restart;
- ten Home/resume;
- five lock/unlock;
- five Recents/return;
- Wi-Fi recovery;
- 30-minute visible playback;
- Dashboard/grid/fullscreen;
- no manual workaround;
- reason codes;
- no tenant hardcoding.

## 9.11 Lane 2 deliverables

- instrumentation commit;
- redacted trace export;
- failure classification;
- rejected hypotheses;
- one fix commit;
- automated scenario report;
- Puk device report;
- KGF same-APK report;
- artifact identity report;
- integration patch note for Lane 0.

Lane 2 verdict:

```text
LIVE_LIFECYCLE_GATE_FAILED
```

or:

```text
LIVE_LIFECYCLE_GATE_PASSED
```

---

# 10. Lane 1 — Watchlist runtime closure

## Objective

Prove that durable Watchlist source work actually produces one same-tenant persisted match, updates the Web profile counter and Recent Matches, survives a temporary outage, remains idempotent, and fails closed across tenants.

## Scope rule

Do not redesign the Watchlist event architecture unless runtime proof finds a specific defect. Source durability already exists; the current task is proof and bounded repair.

## Steps

### 10.1 Prepare an approved non-production canary

Record before execution:

```text
tenantId
siteId
canonicalCameraResourceId
shortCameraId
agentId
watchlistPersonId
alertId
event timestamp
expected profile
expected evidence state
```

The event must contain the explicit same-tenant `watchlistPersonId`. Never infer a person by name.

### 10.2 Trace the complete chain

1. ingest accepted;
2. Alert persisted;
3. Alert identity and person ID correct;
4. outbox event persisted;
5. dispatcher attempted;
6. Watchlist received;
7. Watchlist persisted exactly one match;
8. `/api/watchlist` returns it;
9. Web profile count increments;
10. Recent Matches shows it;
11. linked Alert/evidence opens when available;
12. wrong tenant cannot read it.

### 10.3 Duplicate proof

Replay the same `tenantId + alertId` at least twice. Count must remain one.

### 10.4 Outage/recovery proof

In an isolated non-production environment:

1. make Watchlist unavailable;
2. ingest the approved event;
3. prove the event remains pending/requeued;
4. restore Watchlist;
5. prove exactly-once projection;
6. prove no duplicate count.

Do not simulate this by mutating production networking.

### 10.5 Missing/invalid person proof

- missing person ID → observable unlinked failure;
- unknown same-tenant ID → unresolved failure;
- wrong-tenant ID → fail closed without disclosure.

No silent success/no-op.

### 10.6 Web freshness

Keep the Watchlist page open before the event. The profile counter and Recent Matches must update within 10 seconds of persistence without hard reload or sign-out.

### 10.7 Reconciliation

Run dry-run only:

```text
alreadyProjected
missingProjection
missingPersonId
sameTenantPersonMissing
duplicateProjection
```

No apply without separate written approval.

## Tests and evidence

- source tests;
- integrated service tests;
- non-production runtime trace;
- Web screen recording/capture;
- wrong-tenant negative;
- reconciliation dry-run artifact.

## Lane 1 stop conditions

Stop when:

- event lacks explicit person ID;
- a person is resolved by name;
- production data mutation is proposed without approval;
- network health is presented as persistence proof;
- Web update is not tied to Watchlist persistence.

---

# 11. Lane 3 — Alert media and Recordings closure

## Objective

Complete the private Alert media journey and exact camera/time-filtered Recordings without coupling it to Live lifecycle work.

## 11.1 Exact Recordings contract

The current client contract must be replaced or additively extended from:

```text
getRecordings(session, siteId, page)
```

into an explicit query object such as:

```ts
type MobileRecordingQuery = {
  siteId: string;
  cameraResourceId?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
  state?: string;
};
```

Required path:

```text
Native typed navigation intent
→ VeyvizApiPorts typed query
→ /api/mobile/v1/recordings query schema
→ Mobile Experience scope/identity resolution
→ Recordings owner exact filter
→ typed result/completeness
```

Rules:

- never use camera display name as filter authority;
- never locally filter only the loaded page and call it exact;
- use canonical resource ID at the public Mobile boundary;
- if the Recordings owner stores short IDs, resolve canonical identity through Topology inside the authorized server path;
- preserve site and optional event time window;
- carry direct `recordingRef` when available.

## 11.2 Production Recordings `500` read-only RCA

Capture:

```text
tenant/site
request URL without secrets
query
requestId/correlationId
HTTP status
stable error code
Mobile Gateway log
Mobile Experience log
Recordings owner log
owner dependency status
```

Classify:

- invalid filter;
- owner contract mismatch;
- database/query error;
- missing storage relationship;
- permission translation;
- upstream timeout;
- data corruption;
- unrelated owner outage.

Do not mutate production data. Do not claim it caused Live failure.

Fix only when the cause is bounded and backward-compatible. Otherwise make Recordings visibly unavailable and keep the release blocked if Recordings is customer-critical.

## 11.3 Alert list thumbnails

- map preview capability into each item;
- use authenticated public Mobile media route;
- bounded tenant/principal cache;
- concurrency limit;
- cancellation on unmount/session/tenant change;
- no raw storage URL;
- compact no-image state, not an empty fake rectangle.

## 11.4 Alert Detail and Evidence

- automatic still image when available;
- Review Evidence only for expanded evidence;
- Play Video only when clip exists;
- accurate actions: Save Snapshot, Download Video Clip, Share Evidence, Open Live, Open Related Recording;
- remove disabled bell and decorative unavailable controls;
- rename textual Capture Sequence to Event Timeline unless actual frames exist.

## 11.5 Required fixture matrix

Obtain approved safe fixtures for:

- snapshot only;
- clip only;
- snapshot + clip;
- no evidence;
- processing;
- expired;
- denied;
- wrong tenant.

When no production fixture exists, use a controlled non-production fixture. Do not fabricate customer production evidence.

## 11.6 Device proof

- Alert list thumbnail;
- Alert Detail still;
- Evidence Viewer still;
- clip playback;
- cache purge on logout/tenant change;
- expired/denied/wrong-tenant handling;
- related recording exact navigation.

## Lane 3 stop conditions

Stop when:

- raw private URL reaches the client;
- local page filtering is used as authoritative query;
- recording relation is guessed by name;
- no approved media fixture exists but success is claimed;
- a production `500` is hidden as an empty result.

---

# 12. Lane 4 — Camera semantics, Camera Detail, Dashboard, navigation

## Objective

Deliver truthful status, human labels, exact navigation and understandable Dashboard counts without touching Live lifecycle implementation.

## 12.1 Camera status contract

Required independent fields:

```text
registrationStatus: registered | unavailable
agentConnection: online | offline | unknown
sourceAvailability: available | unavailable | unknown
currentPlayback: idle | connecting | live | recovering | failed
diagnosticsAvailability: available | partial | unavailable
storageHealth: healthy | warning | failed | unknown
firmware: version | unavailable
```

Rules:

- unknown must never fall through to degraded;
- missing firmware/diagnostics/storage never degrades video;
- current successful playback displays Live even when inventory health is unknown;
- playback failure says “Live view could not be started”;
- degraded requires an owner-provided reason.

## 12.2 Human labels

Show:

```text
Camera name
Site name › Floor name › Zone name
```

Do not show raw IDs as primary title. Missing names become `Unnamed camera` or `Location unavailable` and create a data-quality warning.

## 12.3 Camera Detail

Keep:

- one Open Live;
- current availability;
- Recent Alerts;
- exact camera Alerts;
- exact camera Recordings;
- compact real health summary.

Hide/remove:

- duplicate Open Live;
- ordinary Technical Specs;
- full Diagnostics without owner API;
- unavailable reboot;
- unavailable diagnostic ID;
- raw IDs in title;
- developer wording.

## 12.4 Dashboard

KPI actions:

- Online Cameras → Live with online filter;
- Needs Attention → actual camera-health scope;
- Incidents → Alerts with active incident filter.

Counter model:

```text
total
recentReturned
visibleDisplayed
```

Never show a truncated array length as total.

## 12.5 Exact navigation intents

Use typed intents:

```ts
type CameraOperationalIntent = {
  destination: 'alerts' | 'recordings' | 'lnpr' | 'health';
  cameraResourceId: string;
  siteId: string;
  from?: string;
  to?: string;
};
```

No free-text name search.

## 12.6 Fullscreen controls

Until real capabilities exist:

- SD is a status badge, not disabled HD;
- Audio hidden when unsupported;
- Snapshot hidden until secure capture exists;
- Recordings uses exact canonical filter;
- More shown only with at least two valid actions;
- every rendered icon has visible text.

## Lane 4 deliverables

- camera status mapping table;
- contract request to Lane 0;
- Camera Detail component changes;
- Dashboard count/action proof;
- typed navigation presenter;
- phone/tablet render proof;
- integration patch note.

---

# 13. Lane 5 — Analytics, LNPR, Notifications, Settings

## 13.1 Analytics

Treat Analytics as a Dashboard-owned workspace.

Supported selector:

```text
Overview
Alerts
Cameras
Occupancy
LNPR
```

Rules:

- Dashboard remains selected for every Analytics section;
- section state is separate from operational tab state;
- 24h/7d/30d is a time filter;
- preserve site and window;
- hide unsupported sections;
- retry temporarily unavailable supported sections;
- remove inert local pseudo-tabs;
- remove Pending/developer actions;
- never derive authoritative totals from the first page.

Separate:

- Person Watchlist Hits → Watchlist owner;
- Vehicle Watchlist Hits → LNPR owner;
- Suspicious Alerts → Alerts owner.

Hide Person Watchlist analytics until owner-backed.

## 13.2 LNPR

Phone UI:

- Search;
- one Filter button with active count;
- Sort;
- applied chips only when active.

Sheet:

- disposition;
- site;
- floor;
- zone;
- camera;
- time;
- status;
- sort;
- Reset;
- Apply.

No duplicate permanent filters. Hide LNPR export until owner capability exists.

## 13.3 Notifications

Prove:

- list/read/unread;
- resolver to exact authorized target;
- target missing;
- wrong tenant;
- signed-out notification;
- offline/retry;
- no prior-tenant state leak after logout.

## 13.4 Settings

Hide:

- session management without owner contract;
- push controls when provider is unavailable;
- developer/admin placeholders.

Prove:

- preferences persist/restore;
- local cache clear removes protected temporary media;
- sign-out purge;
- change site;
- user-safe failure wording.

## Lane 5 deliverables

- supported-section capability matrix;
- Analytics device proof;
- LNPR filter request proof;
- Notifications negative matrix;
- Settings KEEP/HIDE proof;
- integration patch note.

---

# 14. Lane 6 — Web runtime and non-regression

## Objective

Prove additive Web changes and existing Web journeys without using Web as a substitute for Mobile and without deploying unrelated changes.

## 14.1 Web Cameras

Prove rendered states:

- loading;
- no cameras;
- denied;
- temporary unavailable;
- stale/cached;
- loaded.

Do not convert 403 or 500 into an unexplained empty list.

HD_AI proof:

- PATCH succeeds;
- authoritative readback matches;
- failed write rolls back optimistic UI;
- downstream publication is observable;
- KGF and Pukalakkatt;
- wrong-tenant negative.

## 14.2 Watchlist freshness

With page already open:

- controlled match persists;
- profile count updates ≤ 10 seconds;
- Recent Matches appears;
- no hard reload.

## 14.3 PWA

Persistent Install entry in account menu and Settings.

Prove:

- eligible desktop;
- eligible Android browser;
- installed;
- prompt dismissed;
- unsupported browser;
- small viewport;
- update available where implemented.

## 14.4 Web regression

Run focused journeys:

- auth entry;
- Dashboard;
- Alerts;
- Watchlist;
- Live;
- Site Topology;
- tenant menu;
- responsive shell;
- accessibility;
- PWA assets/state.

Do not deploy Web merely to claim runtime proof. Use local/staging first; read-only production smoke only when approved.

## Lane 6 stop conditions

Stop when:

- Mobile requirements change existing Web contracts;
- test mocks are reported as rendered runtime proof;
- Web image is built while Web source is unchanged;
- a cross-tenant negative is absent.

---

# 15. Lane 7 — AUTH, security, QA, evidence, rollback, signing

## 15.1 AUTH-001

Produce one explicit release disposition for the native credential model.

Required proof:

- tenant binding;
- no embedded client secret in APK;
- secure token storage;
- refresh rotation;
- superseded refresh-token replay rejection;
- session restoration;
- logout purge;
- wrong-tenant failure;
- denied role;
- MFA disposition;
- offline behavior;
- no browser/WebView transition when native credentials are the approved model.

If Security rejects the model, release remains blocked. Do not silently change auth architecture during final integration.

## 15.2 Tenant-negative matrix

Must include:

- camera;
- live session;
- Alert;
- evidence;
- recording;
- Watchlist person/match;
- LNPR visit;
- notification target.

Failure must not disclose existence.

## 15.3 Android artifact evidence

Every RC:

```text
source commit
versionName/versionCode
APK SHA-256
signing certificate SHA-256
build type
architecture
device install version
clean install result
upgrade result
```

## 15.4 Customer signing

Resolve one approved long-lived signing identity.

Debug-certificate release APK is internal RC only.

Before Wave F:

- approved key ownership;
- certificate SHA-256;
- auditable build lane;
- protected key handling;
- versionCode plan;
- clean-install and upgrade proof;
- rollback artifact.

## 15.5 Rollback rehearsal

Rehearse before Wave E:

- Native rollback to exact accepted prior APK;
- backend Helm rollback to exact revision/digests if backend candidate exists;
- Web rollback only if Web changes;
- no reconciliation apply rollback fiction—data mutation requires a separate plan.

## 15.6 Evidence rules

Evidence levels:

```text
L0 source/static
L1 unit/component
L2 integrated service/runtime
L3 physical device/browser
L4 controlled production canary
```

P0 journeys require the level stated in their gate. Do not upgrade L1 into L3 through wording.

---

# 16. Work that must remain separate

## RECORDINGS-PROD-500

Separate read-only RCA. It is not the cause of Live foreground recovery.

## WATCHLIST

No changes to Live lifecycle files.

## ALERT MEDIA

No changes to Live lifecycle files.

## WEB

No Web Live changes to imitate Mobile behavior.

## WAVES E/F

Blocked until Checkback 3a passes.

No:

- Helm;
- Terraform apply;
- production data reconciliation apply;
- customer distribution;
- release signing claim;
- production backend mutation from the Live RCA.

---

# 17. Common implementation SOP

Before any change, create a change card:

```text
Change ID
User problem
Affected journey
Current behavior
Proven root cause or explicit hypothesis
Owner service
Public Mobile/Web contract
Canonical identities
Permission
Tenant impact
Proposed change
Files owned
Files not allowed
Backward compatibility
Failure states
Tests
Runtime proof
Deployment unit
Rollback
```

## Pre-commit checklist

- branch/worktree correct;
- only owned files modified;
- no secret/private URL logged;
- no tenant hardcoding;
- no canonical ID derivation;
- no Web shape break;
- no unknown→zero/degraded fallback;
- tests added before or with implementation;
- `git diff --check` passes;
- commit message names one bounded change.

## Commit rules

- one logical concern per commit;
- no mixed Web/Mobile/backend/deploy commit unless the contract requires all and the Integration DRI approves;
- no generated runtime bundles in feature commits;
- no force-push after evidence is recorded;
- preserve rejected candidates.

## Handoff package per lane

```text
commits
files changed
contract changes
implementation summary
tests by scenario
runtime evidence
tenant negatives
known failures
integration instructions
rollback
verdict
```

---

# 18. Parallel checkback cadence

## Checkback A — lane start

Each lane returns:

- branch/worktree;
- DRI;
- owned files;
- current gate rows;
- operator inputs needed;
- contract requests;
- first bounded action.

## Checkback B — source completion

Each lane returns:

- commits;
- tests by scenario;
- unresolved runtime proof;
- integration patch note;
- no deployment claim.

## Checkback C — runtime proof

Each lane returns its L2/L3 evidence and updates the completion ledger.

## Checkback 3a — integrated Android RC

The stale Checkback 3 must be replaced by:

```text
docs/mobile-v1/checkback-3a-integrated-android-rc.md
```

It must contain:

- integrated source commit;
- accepted Live fix commit;
- exact APK and certificate hashes;
- installed package version;
- Pukalakkatt proof;
- same-APK KGF proof;
- Watchlist proof;
- Alert media proof;
- Recordings status and exact-filter proof;
- camera semantics;
- navigation/counters/Analytics;
- Web regression;
- AUTH/security/tenant-negative;
- rollback rehearsal;
- open gates.

Only this verdict may authorize Wave E:

```text
READY_FOR_CONTROLLED_PRODUCTION_CANARY
```

---

# 19. One-time operator input bundle

Engineering must request all external inputs in one message, except KGF login which is requested only after Puk Live passes.

Request:

1. approved Web admin identity;
2. approved Web viewer/denied-role identity;
3. approved Watchlist canary tuple;
4. approval for non-production Watchlist outage test;
5. separate approval for any production Watchlist canary in Wave E;
6. separate approval for reconciliation apply, not dry-run;
7. approved safe Alert with snapshot;
8. approved safe Alert with clip;
9. Galaxy F22 ADB authorization;
10. confirmation that current Puk session may be used for RCA;
11. approved Android customer signing owner/channel;
12. confirmation iOS remains excluded.

Never request secrets in chat or commit them.

KGF request occurs only after Puk passes, using the exact wording in Lane 2.

---

# 20. Final Wave D acceptance gates

## Live P0

- Puk initial/grid/fullscreen works;
- repeated foreground recovery;
- network recovery;
- 30-minute run;
- no false offscreen;
- same APK KGF;
- five-camera preview-budget behavior;
- reason-coded timelines;
- no manual workaround.

## Watchlist P0

- real controlled match;
- persisted profile linkage;
- duplicate one;
- outage/recovery;
- wrong tenant;
- open-Web refresh ≤ 10 seconds;
- reconciliation dry-run.

## Alert media P0

- list thumbnail;
- detail still;
- evidence still;
- clip playback where available;
- clean no-media state;
- private cache purge;
- denied/expired/wrong tenant;
- related recording exact context.

## Recordings P0

- exact canonical camera/time query;
- no display-name search;
- production `500` classified;
- customer-visible truthful state;
- playback where fixture exists.

## Camera/navigation/counters P0

- unknown not degraded;
- firmware/diagnostics absence does not degrade;
- human labels;
- one Open Live;
- exact Alerts/Recordings navigation;
- Dashboard total/recent/displayed correct;
- KPI actions correct.

## Analytics/UX P0 when visible

- supported section selector;
- Dashboard remains selected;
- unsupported hidden;
- Person versus Vehicle Watchlist semantics;
- no Pending/dead controls;
- LNPR filters concise;
- Settings unsupported rows hidden.

## Web P0

- Cameras truthful states;
- HD_AI write/readback;
- Watchlist freshness;
- existing journeys regressions;
- wrong-tenant negative;
- PWA discoverability.

## Auth/security/release P0

- AUTH-001 disposition;
- token/session/logout proof;
- tenant-negative matrix;
- rollback rehearsal;
- exact RC provenance;
- approved customer signing plan.

---

# 21. Stop conditions

Stop the affected lane and report when:

- a speculative Live fix is proposed without instrumentation;
- a fixed delay is used as readiness proof;
- an individual card regains pool-stop authority;
- a tenant-specific conditional is proposed;
- a canonical ID is derived;
- a display name is used for an owner query;
- Mobile requires a breaking Web response change;
- Mobile Experience reads an owner database directly;
- a raw storage/MediaMTX URL reaches the client;
- unknown becomes zero or degraded;
- an unsupported feature is left as a permanent disabled control;
- a real media fixture is missing but media success is claimed;
- a production mutation is proposed before Wave E;
- Terraform shows unrelated destruction;
- source/unit proof is described as physical proof;
- an APK is described as customer-ready while debug signed;
- current source commit and installed APK cannot be attributed exactly.

---

# 22. Required engineering response

Return one consolidated Checkback 3a package with:

## A. Verdict

One permitted verdict only.

## B. Exact baseline

- branches;
- source commits;
- rejected Live commits;
- integration commit;
- APK/certificate/device identity;
- deployed backend/Web baseline.

## C. Completion ledger

Every gate row, no omissions.

## D. Lane 0

Contracts, integration manifest and rejected-delta handling.

## E. Live RCA

- instrumentation timeline;
- exact root cause;
- rejected hypotheses;
- fix;
- automated scenarios;
- Puk proof;
- same-APK KGF proof.

## F. Watchlist

- controlled event;
- outbox;
- persistence;
- duplicate;
- outage/recovery;
- Web refresh;
- tenant-negative;
- dry-run.

## G. Alert media/Recordings

- fixtures;
- thumbnails/stills/clips;
- cache;
- exact query;
- `500` RCA;
- navigation.

## H. Camera/Dashboard/navigation

Status mapping, labels, actions and counts.

## I. Analytics/LNPR/Notifications/Settings

Supported capabilities, hidden items and runtime proof.

## J. Web

Rendered Cameras/HD_AI/Watchlist/PWA and regression evidence.

## K. AUTH/security/tenant-negative

AUTH-001, role matrix, token/session evidence.

## L. Rollback/signing

Rehearsal, approved signing status and final blockers.

## M. Open defects

Each with owner and next bounded action.

Do not conclude with:

- implemented;
- tests passed;
- APK built;
- services healthy;
- Waves A–C complete.

---

# 23. Final instruction to engineering

Execute this handoff in parallel under the exclusive file-ownership model.

Do not repeat Checkpoint 0. Do not rewrite the whole Mobile app. Do not abandon the v1.1 execution pack. Do not allow the Live lifecycle blocker to stall independent Watchlist, media, Recordings, camera, Web, AUTH and release-evidence work.

For Live, instrument first, classify the exact missing/racing transition, make one evidence-backed correction, and prove repeated recovery on Pukalakkatt before requesting the one manual KGF switch. Use the same APK for both tenants.

For every other lane, close the already identified runtime and contract gaps, then submit bounded commits and evidence to Lane 0.

No Wave E production candidate is authorized until Checkback 3a returns:

```text
READY_FOR_CONTROLLED_PRODUCTION_CANARY
```

---

# 24. v1.3 product-integrity addendum and new evidence

This section converts the latest customer observations into implementation work, owner boundaries, acceptance gates, and parallel lane assignments. It is not a request for another design review.

The customer-supplied Alert Detail capture is retained as evidence:

```text
user_evidence_alert_delivery_watchlist_match_2026-07-20.png
```

The capture visibly contains:

- a `watchlist_match` Alert with score `0.413`;
- an Alert image;
- a WhatsApp delivery row displaying `whatsapp / aisensy`;
- a provider identifier beginning with `aisensy-dry-run:`;
- a status presented as sent/accepted;
- an email row displaying `email / smtp`, `retry_dead`, and a provider-unavailable failure.

This evidence creates four immediate correctness requirements:

1. Test/dry-run delivery must never be presented as a real sent, delivered, or read message.
2. Provider transport names and internal job states must not be the primary customer-facing language.
3. A match score must be explained against the exact threshold that was applied when the decision was made.
4. Camera, site, floor, and zone must be presented using owner-provided names when the registered Topology relationship exists.

The screenshot does not by itself prove whether the external provider received a request. The source contract must distinguish that fact explicitly.

---

# 25. Grounded source findings that engineering must not reinterpret

## 25.1 Watchlist selection and Recent Matches

Current Web source computes the right-hand Recent Matches list from all Watchlist matches plus the search query. `selectedPersonId` does not filter that list.

Current Person Details also renders an `All match entries` block.

Required product behaviour:

```text
Click person row
    → select that person
    → keep the main page open
    → right-hand Recent Matches shows only that person's matches

Click three-dot action
    → open Person Details
    → edit / delete / policy / forensics only
    → do not duplicate the person's full match history inside the dialog
```

Default state before a person is selected may be either:

- `All recent matches`, clearly labelled; or
- a neutral prompt: `Select a person to see recent matches`.

Do not silently show all matches while visually implying that the selected person controls the panel.

## 25.2 Global Watchlist policy versus person policy

The global Watchlist policy currently supports WhatsApp and email recipient lists.

The person policy data type can contain notifications, but the current person editor does not expose WhatsApp or email recipients. It exposes two switches that effectively mean:

1. use a person-specific policy instead of inheriting the global policy;
2. enable or disable that person-specific policy.

This is too easy to misunderstand and does not provide an explicit recipient inheritance model.

Required replacement model:

```text
Alert handling for this person

( ) Use Watchlist defaults
( ) Customize for this person
( ) Do not create notifications for this person
```

When `Customize for this person` is selected, expose independent, explicit settings:

- Alert creation: enabled / disabled.
- Severity assignment.
- Scope.
- Active schedule.
- Tags.
- Notification recipient mode:
  - Inherit global recipients.
  - Add person-specific recipients to global recipients.
  - Replace global recipients with person-specific recipients.
  - Do not notify anyone.
- Person-specific recipient selection by routing-recipient ID, not raw retyped address where possible.

Do not use two unexplained switches to represent these states.

## 25.3 Policy precedence must be deterministic

Implement and document this precedence:

```text
1. Alert type must be enabled and in scope.
2. Global Watchlist policy is the baseline.
3. Person policy mode is evaluated.
4. Person enable/suppression, scope, and schedule are applied.
5. Severity is resolved.
6. Notification recipients are resolved using the explicit recipient mode.
7. The final resolved policy is snapshotted onto the Alert and delivery jobs.
```

No implicit object replacement is accepted.

For each Alert persist a non-secret `resolvedPolicy` audit summary containing:

- global policy revision;
- person policy revision or `inherited`;
- alert type key;
- final severity;
- scope decision;
- schedule decision;
- notification mode;
- resolved recipient IDs;
- suppressed or created decision;
- reason code.

Do not persist clear-text secrets or unmasked contacts in user-visible proof.

## 25.4 Similarity threshold and severity thresholds are different

Use these exact product terms:

- **Match score:** score received for this detection.
- **Match threshold:** minimum score required to treat the person as a match.
- **Severity bands:** score bands used to label an accepted Alert Low, Medium, or High.
- **Critical:** an explicit business-policy severity unless a separate critical score band is deliberately added.

Do not call both concepts simply `threshold`.

The current Alert-taxonomy label `Threshold thresholds` must be replaced with:

```text
Severity bands
```

with help text such as:

```text
After an event is accepted, these score boundaries assign Low, Medium, or High severity. They do not decide whether a Watchlist face is a match.
```

Current severity resolution has Low, Medium, and High score boundaries. A score does not automatically become Critical through those three boundaries. Critical currently comes from an explicit severity/default/policy value.

Engineering must choose and document one release rule:

### Accepted release rule

Keep Critical policy-driven. The UI states:

```text
Critical severity is assigned by an explicit Alert policy; it is not calculated from the Low/Medium/High score bands.
```

### Alternative requiring explicit product approval

Add a fourth `critical` score boundary, migrate all tenants, validate ordering, and regression-test every Alert type.

Do not add a critical boundary silently.

## 25.5 Match score `0.413` versus current threshold `0.60`

The product must not present this combination without explanation.

The Alerts-side Watchlist policy resolver currently retrieves the person policy but does not independently compare the incoming match score with `person.similarityThreshold`.

This means the current product cannot prove, from the Alert alone, which threshold was applied by the external matcher or whether the profile threshold changed after detection.

Required event contract for every Watchlist match:

```text
similarityScore
scoreScale                // 0..1 or 0..100, fixed by schema
appliedMatchThreshold
thresholdRevision
watchlistPersonRevision
matcherName
matcherVersion
matchDecision             // matched | below_threshold | indeterminate
occurredAt
```

Required acceptance rule:

- Normalize score and threshold to the same scale.
- A newly accepted `watchlist_match` must have `similarityScore >= appliedMatchThreshold`.
- When the external matcher owns the decision, it must send the applied threshold and policy revision.
- When the required decision evidence is missing, record `indeterminate`; do not fabricate an explanation.
- Persist the threshold-at-match snapshot. Do not compare an old Alert only against the person's current threshold without explaining that the threshold may have changed.

For the observed `0.413` versus `0.60` case, engineering must produce one of these proven explanations:

- the threshold was lower at match time;
- the displayed values use inconsistent scales and are corrected;
- the external matcher applied a different policy revision and the contract is repaired;
- the Alert was incorrectly accepted and is treated as a defect.

## 25.6 Camera and location names

Normal user surfaces must show:

```text
Camera name
Site name
Floor name
Zone name
```

not:

```text
cam-01
unknown
raw agent ID
raw canonical resource ID
```

Use the canonical camera resource ID internally to retrieve the exact Topology row. Persist the identity tuple on the Alert and enrich presentation from Topology.

When Topology names are genuinely absent, show:

```text
Unnamed camera
Location unavailable
```

and create a data-quality issue. Do not use `unknown` as though it were authoritative location data.

---

# 26. Notification-routing and delivery-truth contract

## 26.1 Recipient catalogue

Settings Notification Routing is the tenant-owned recipient catalogue.

A recipient must be a structured object:

```text
recipientId
label
channel              // whatsapp | email
contact               // stored securely in owner service
active
createdAt
updatedAt
```

Policies should reference `recipientId` rather than copy arbitrary contacts whenever possible.

At Alert creation/delivery enqueue, persist a safe historical recipient snapshot:

```text
recipientId
recipientLabelSnapshot
channel
recipientMasked
```

This allows the Alert Detail to display the configured name even when the routing catalogue later changes.

Fallback when no label exists:

```text
WhatsApp recipient ending 6977
Email recipient o***z@gmail.com
```

Do not show raw addresses unless the authorized product requirement explicitly permits it.

## 26.2 Alert-type notification meaning

Alert Taxonomy notification routing currently means:

> For every Alert of this type that survives enablement, scope, schedule, and policy resolution, enqueue notifications to the selected recipients.

It does not currently mean `only High` or `only Critical` unless an explicit severity-routing condition is added.

Add an explicit control if severity-gated delivery is needed:

```text
Send notifications for
[ ] Low
[ ] Medium
[ ] High
[ ] Critical
```

Contract field:

```text
notifyOnSeverities: AlertSeverity[]
```

Default for backward compatibility:

```text
all severities
```

Do not infer delivery eligibility from which AiSensy campaign is selected.

## 26.3 Provider state versus user state

Keep internal job states separate from customer presentation.

### Internal states

```text
queued
sending
sent
failed
retry_scheduled
retry_dead
```

### Provider lifecycle evidence

```text
not_submitted
submitted
provider_accepted
delivered
read
rejected
unknown
```

### User-facing states

| Evidence                                                | Customer wording                                           |
| ------------------------------------------------------- | ---------------------------------------------------------- |
| queued                                                  | Queued                                                     |
| sending                                                 | Sending                                                    |
| retry_scheduled                                         | Delivery delayed — retrying                                |
| HTTP/provider request accepted but no delivery callback | Submitted to WhatsApp service / Submitted to email service |
| provider delivered callback                             | Delivered                                                  |
| provider read callback                                  | Read                                                       |
| failed, retryable                                       | Could not send yet — retrying                              |
| retry_dead/non-retryable                                | Not sent                                                   |
| dry run                                                 | Test mode — no message was sent                            |
| status cannot be determined                             | Delivery status unavailable                                |

Never use `sent` as a synonym for `delivered`.

Never use `accepted` as a synonym for `delivered` or `read`.

## 26.4 AiSensy dry-run integrity

The current AiSensy adapter returns an identifier beginning with:

```text
aisensy-dry-run:
```

without contacting the provider when dry-run mode is enabled.

Therefore, any Alert Detail that displays such an ID as sent or accepted is misleading.

Required behaviour:

- Production customer UI must display `Test mode — no message was sent` for dry-run jobs.
- A production release must either disable dry-run for real delivery or clearly operate as a test environment.
- Do not record a dry-run as provider accepted.
- Do not count a dry-run in delivered-message analytics.
- Add a release gate that rejects customer production configuration when real delivery is required but `AISENSY_DRY_RUN=true`.

## 26.5 Delivered and read require callbacks

A successful outbound HTTP request proves only submission/acceptance by the provider endpoint.

To claim Delivered or Read:

- implement the supported provider webhook/callback;
- authenticate and validate the callback;
- map provider message ID to the tenant-scoped delivery job;
- persist the provider event and timestamp;
- make updates idempotent;
- reject cross-tenant/provider-ID mismatch;
- expose the normalized user status.

When AiSensy does not provide or has not configured these callbacks, the final user state must remain `Submitted`, not `Delivered` or `Read`.

## 26.6 Email delivery

Do not display:

```text
email / smtp
retry_dead
SMTP alert provider unavailable
```

as the primary UI.

Display:

```text
Email to <recipient label>
Not sent
The email service was unavailable after all retry attempts.
```

Optional `Support details` may show:

- provider;
- internal status;
- attempt count;
- correlation ID;
- last safe reason code.

## 26.7 Alert Detail delivery design

Customer-visible example:

```text
Notifications

Security Manager — WhatsApp
Test mode — no message was sent
20 Jul 2026, 5:14 PM

Operations Email
Not sent
The email service was unavailable after all retry attempts.
```

Do not show by default:

- `aisensy`;
- `smtp`;
- `retry_dead`;
- raw provider IDs;
- raw campaign names;
- raw internal exception strings.

---

# 27. Watchlist page and Person Details information architecture

## 27.1 Main page

Left panel:

- Watchlist people.
- Name.
- Risk level.
- Enabled state.
- Last match time.
- Match count.
- Selection state.
- Separate three-dot action.

Right panel:

- `Recent matches for <person name>` when selected.
- Exact match count for selected person.
- Match rows ordered newest first.
- Match score.
- Camera name.
- Site/floor/zone names.
- Timestamp.
- Evidence state.
- Open linked Alert.

Provide an explicit `Show all recent matches` action when needed.

## 27.2 Three-dot Person Details

Person Details contains only:

- person name and face/profile information;
- risk level;
- enabled/disabled state;
- match threshold;
- notes/tags;
- Edit Profile;
- Delete;
- Alert Policy;
- Run Forensics;
- Support details when authorized.

Remove the duplicated `All match entries` list from Person Details.

## 27.3 Selection acceptance tests

1. Select Person A → right panel contains only Person A matches.
2. Select Person B → panel changes to only Person B matches.
3. Match count equals returned Watchlist owner count.
4. Search does not silently break person selection.
5. New match arrives while page is visible → selected person's count and list update within ten seconds.
6. Three-dot click does not change selected person unless deliberately specified.
7. Closing Person Details preserves main-page selection.
8. Wrong-tenant person/match never appears.

---

# 28. Alert Detail and Watchlist match presentation

The Alert Detail must show:

```text
Watchlist match
Matched person: Rahul2
Match score: 41.3%
Threshold used at match time: 60.0%   // only when truly the applied threshold
Decision: <explainable state>
Camera: <configured camera name>
Location: <site> › <floor> › <zone>
Occurred: <localized date/time>
```

If the score is below the threshold and the contract cannot explain why, show an internal data-integrity state to authorized support users and mark the release gate failed. Do not tell ordinary users a fabricated reason.

The Alert Detail may show the current person threshold separately only with clear wording:

```text
Current profile threshold
```

It must not imply the current value was necessarily the threshold used historically.

The raw `watchlistPersonId`, camera ID, provider ID, job ID, campaign name, and internal retry state belong only in Support Details.

---

# 29. Report sending and delivery feedback

A `Send report` action must never end without an observable result.

Required journey:

```text
User presses Send report
    → request returns report delivery job ID
    → immediate toast: Report queued
    → action becomes View delivery status
    → status updates: preparing / sending / submitted / delivered / failed
    → final in-app notification or toast
```

Required result states:

- Report queued.
- Preparing report.
- Submitted to email service.
- Delivered, only with provider evidence.
- Not sent, with a user-safe reason.
- Delivery delayed — retrying.

The Reports owner must expose a tenant-scoped status route. The Web UI must not assume success from a `2xx` enqueue response.

Required tests:

- valid recipient;
- no recipients;
- provider unavailable;
- retry then success;
- retry exhausted;
- duplicate Send click idempotency;
- page reload and status restoration;
- wrong-tenant job denial;
- user-visible notification on final state.

---

# 30. Product-wide user-language and technical-detail audit

This is a release gate, not optional polish.

Audit all Web and Mobile customer-visible strings for:

- protocol/provider names;
- queue/job states;
- internal IDs;
- database/storage terminology;
- internal owner terminology;
- raw error codes;
- raw exception messages;
- `authoritative`, `bounded`, `contract`, `provider unavailable`, `retry_dead`, `SMTP`, `AiSensy`, `MediaMTX`, `WHEP`, `RTSP`, `tenantId`, `agentId` where not needed by the user;
- placeholders such as `Pending`, `Phase 2`, `Unavailable action`;
- technical specs in normal operator flows.

Required pattern:

```text
Primary UI: human task, state, and next action.
Optional Support Details: safe technical metadata and correlation ID.
```

Web administration may expose technical configuration through progressive disclosure, but normal operations pages must use human names and task language.

No raw secret, token, private URL, unmasked recipient, or provider credential may appear anywhere.

---

# 31. Updated parallel execution tracks

The following work may proceed in parallel with the contained Live RCA.

## Track A — Live lifecycle critical path

Owner: Lane 2.

Use the instrumentation-first RCA already defined in this pack.

Exclusive files include Native Live lifecycle, grid pool, WHEP runtime, lifecycle coordinator, and related tests.

## Track B — Watchlist policy, score, and projection integrity

Owner: Lane 1, with contract changes routed through Lane 0.

Work:

- selected-person Recent Matches backend/UI contract;
- global/person policy precedence;
- recipient inheritance modes;
- similarity decision evidence;
- resolved policy audit snapshot;
- durable match projection runtime proof;
- reconciliation dry run;
- same-tenant enforcement.

Exclusive backend files:

- `services/watchlist/**`;
- Watchlist-specific sections of `services/alerts/src/app.service.ts` only through the designated Lane 1 owner;
- Watchlist policy/projection tests.

Lane 1 must not edit Native Live files or Web components.

## Track C — Notification delivery and report truth

Owner: dedicated Alerts/Reports delivery DRI. Shared contracts through Lane 0.

Work:

- structured recipient references and label snapshots;
- severity-gated notification option;
- dry-run status;
- submitted/delivered/read separation;
- provider callback normalization;
- user-safe delivery proof DTO;
- report delivery status and notification;
- delivery retry and idempotency proof.

Exclusive files:

- `services/alerts/src/notification.service.ts`;
- Alerts delivery outbox models/services;
- `services/reports/**` delivery paths;
- delivery domain contracts/tests.

Do not edit Web Alert Detail in this track.

## Track D — Web Watchlist, Alerts, Settings, PWA, Cameras

Owner: Lane 6.

Exclusive files:

- `apps/web/components/watchlist/**`;
- `apps/web/app/[locale]/alerts/**`;
- Alert-taxonomy sections of `apps/web/app/[locale]/settings/**`;
- Web notification-routing UI;
- Reports send/status UI;
- PWA and Web Cameras files;
- Web locale messages and tests.

Work:

- person row selection versus three-dot details;
- selected-person Recent Matches;
- remove match duplication from Person Details;
- clear Watchlist policy UI and precedence;
- recipient labels;
- severity bands terminology;
- Alert Detail customer delivery card;
- score/threshold/location presentation;
- report status feedback;
- product-language cleanup;
- existing Web Cameras and PWA gates.

Lane 6 must consume DTOs from Tracks B/C. It must not recreate business rules in React.

## Track E — Mobile non-Live closure

Owners: Lanes 3, 4, and 5 under existing exclusive-file rules.

Continue:

- Alert thumbnails/still/clip;
- exact Recordings filters;
- Recordings `500` RCA;
- camera status semantics;
- Dashboard/navigation/counters;
- Analytics/LNPR;
- user-language and unsupported-feature hiding.

Do not edit Live lifecycle files.

## Track F — QA, security, evidence, release

Owner: Lane 7.

Work:

- acceptance ledger;
- same-APK device proof;
- Watchlist and notification canaries;
- provider/dry-run configuration proof;
- Web rendered proof;
- cross-tenant negative matrix;
- rollback rehearsal;
- Android signing;
- Checkback 3a.

---

# 32. Cross-track contract lock and merge order

Before Tracks B, C, and D implement in parallel, Lane 0 must freeze additive contracts for:

```text
WatchlistMatchDecisionEvidence
WatchlistResolvedPolicySummary
NotificationRecipientReference
ResolvedNotificationRecipientSnapshot
DeliveryProofV2
DeliveryProviderLifecycleEvent
ReportDeliveryStatus
TopologyDisplayContext
```

Required merge order:

```text
1. Shared additive contracts and fixtures.
2. Watchlist/Alerts owner implementation.
3. Notification/Reports delivery implementation.
4. Mobile Experience/API Gateway composition when required.
5. Web UI implementation.
6. Native non-Live consumption.
7. QA evidence and release documentation.
```

No Web lane may invent fields while contracts are unsettled.

No backend lane may change an existing Web envelope incompatibly.

---

# 33. New mandatory acceptance gates

## WATCHLIST-UI-001

- Selecting a person filters Recent Matches to that person.
- Three-dot opens Person Details without changing the list unexpectedly.
- Person Details contains no duplicate match-history list.

## WATCHLIST-POLICY-001

- Global versus person policy is clearly explained.
- Person policy supports explicit recipient inheritance mode.
- Resolved policy is deterministic and audited.

## WATCHLIST-SCORE-001

- Match score and applied threshold are persisted on the same scale.
- Below-threshold matches are not silently accepted.
- Historical threshold is distinct from current profile threshold.
- The `0.413` versus `0.60` observed case is explained or recorded as a defect.

## ALERT-TAXONOMY-001

- `Threshold thresholds` is removed.
- UI uses `Severity bands`.
- Critical semantics are explicit.
- Low/Medium/High ordering and validation are enforced.

## NOTIFICATION-ROUTING-001

- Policies reference labelled tenant recipient records.
- Alert delivery proof contains a safe label snapshot.
- Person override recipient mode is proven.

## DELIVERY-TRUTH-001

- Dry run displays `Test mode — no message was sent`.
- Provider submission is not called Delivered.
- Delivered/Read require authenticated callback evidence.
- Internal provider/status fields are hidden from normal UI.

## DELIVERY-PROVIDER-001

- Production configuration proves whether AiSensy dry run is enabled.
- One approved real provider canary proves request receipt.
- Provider callback mapping is proven where supported.
- Email provider failure and retry exhaustion are proven with user-safe wording.

## REPORT-DELIVERY-001

- Send Report provides queue and final-status feedback.
- Status survives reload.
- Duplicate send is idempotent.

## TOPOLOGY-LABELS-001

- Alert and match surfaces show camera/site/floor/zone names.
- Internal IDs remain available only in Support Details.

## LANGUAGE-001

- Product-wide customer-language audit passes.
- No provider/protocol/internal-state jargon remains on normal user surfaces.

These gates are P0 when the affected feature is visible in the customer release.

---

# 34. New test matrix

## Policy resolution

Test every combination:

```text
global enabled / disabled
person mode inherit / add / replace / mute
person policy enabled / disabled
scope match / miss
schedule active / inactive
severity Low / Medium / High / Critical
recipient active / disabled / deleted
```

Expected resolved recipients and suppression decisions must be asserted.

## Score and threshold

```text
score 0.413, threshold 0.60 → below threshold
score 0.600, threshold 0.60 → accepted boundary
score 60, threshold 0.60 → reject schema scale mismatch
score 0.95, threshold 0.60 → accepted
threshold changed after Alert → historical display remains threshold-at-match
missing threshold revision → indeterminate, no fabricated explanation
```

## Notification status

```text
dry run
queued
sending
provider HTTP accepted
provider delivered callback
provider read callback
provider rejection
retry scheduled
retry then success
retry exhausted
unknown/indeterminate acceptance
```

Assert internal state and customer wording separately.

## Watchlist UI

- Person A / Person B selection.
- All-matches mode.
- Search plus selection.
- Visible-page refresh.
- New match count increment.
- Empty selected person.
- Wrong-tenant denial.

## Alert Detail

- labelled recipient;
- unlabeled legacy recipient fallback;
- score and threshold;
- camera and location names;
- snapshot and clip;
- dry-run delivery;
- failed email;
- Support Details closed by default.

## Reports

- queue, final success, final failure, reload, duplicate send, wrong tenant.

---

# 35. Checkback 3a additions and permitted verdicts

Checkback 3a must now include, in addition to the existing v1.2 requirements:

1. Screenshot/evidence reference and defect disposition.
2. Selected-person Recent Matches proof.
3. Global versus person Watchlist policy proof.
4. Score/threshold decision evidence, including the observed mismatch case.
5. Alert-taxonomy Severity Bands proof.
6. Notification recipient label proof.
7. AiSensy dry-run configuration and UI proof.
8. Real provider submission/callback proof where authorized.
9. Email retry/failure customer-language proof.
10. Send Report status proof.
11. Topology name enrichment proof.
12. Product-wide user-language audit result.

Permitted verdicts remain:

```text
LIVE_LIFECYCLE_GATE_FAILED — OVERALL NOT_READY

LIVE_LIFECYCLE_GATE_PASSED — OTHER WAVE-D GATES REMAIN, OVERALL NOT_READY

READY_FOR_CONTROLLED_PRODUCTION_CANARY
```

`READY_FOR_CONTROLLED_PRODUCTION_CANARY` is forbidden while any visible-feature P0 gate in Sections 20 or 33 is failed, blocked without an approved release limitation, or not run.

# 36. Final engineering command for v1.3

Do not return another inventory-only report.

Execute the work in parallel under the file ownership in Sections 5, 7, and 31.

Do not allow the Live lifecycle blocker to hide unresolved Watchlist, policy, notification, Alert Detail, Report, topology-label, or product-language defects.

Do not present dry-run delivery as sent.

Do not present provider acceptance as delivered.

Do not show all Recent Matches while implying a person-specific selection.

Do not mix Match Threshold with Severity Bands.

Do not show internal IDs and provider jargon as normal customer language.

Return evidence per gate, exact commits and artifacts, and one permitted verdict only.
