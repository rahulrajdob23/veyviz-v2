# Checkpoint 0 - Customer Release Stabilization

Date: 2026-07-20
Release status: NOT_READY
Baseline source: 9cc566ca1c69b9bed3c717d678f1110bdd304b4d
Stabilization branch: codex/mobile-customer-release-stabilization-v1
Delivery branch frozen at: origin/codex/mobile-execution-packs-v1 = 9cc566ca1c69b9bed3c717d678f1110bdd304b4d
Production Helm: veyviz-product revision 99
Production mutation at Gate 0: none
Target Android: Samsung Galaxy F22, Android 13
iOS: excluded from this customer stabilization release unless separately authorized and evidenced

## Release DRI and workstream DRIs

| Workstream | Named DRI | Accountability |
|---|---|---|
| Release | Codex root release DRI | Gate enforcement, commit isolation, rollout and rollback |
| Inventory and Mobile contracts | Mobile Experience DRI | Route catalogue, typed DTOs, composition and completeness |
| Native application | Native Mobile DRI | Interaction, navigation, device lifecycle and responsive layout |
| Watchlist chain | Alerts/Watchlist DRI | Durable projection, idempotency, reconciliation and Web freshness |
| Live | Live/Signaling DRI | Session state machine, safe telemetry, recovery and endurance |
| Alert media | Alerts/Recordings DRI | Private thumbnails, stills, clips and recording relationships |
| Camera identity/status | Topology DRI | Canonical IDs, display labels and truthful health states |
| Analytics | Analytics DRI | Authoritative sections, windows, completeness and separation |
| Web protection | Web Regression DRI | Frozen existing contracts and additive Mobile-only changes |
| Production | Platform DRI | Cloud Build digests, Helm, runtime proof and rollback |

These are accountable workstream roles within this task, not claims that separate people or sessions have completed the work.

## Frozen baseline

### Source

- Local HEAD at Gate 0: 9cc566ca1c69b9bed3c717d678f1110bdd304b4d.
- Remote delivery head: 9cc566ca1c69b9bed3c717d678f1110bdd304b4d.
- Gate-0 worktree started clean and detached, then a dedicated stabilization branch was created at the exact baseline.
- No branch history was rewritten.
- Gate-0 source edit: remove the repeated severity-card caption. It is not deployed.

### Production images at Helm revision 99

| Deployment | Image digest | Gate-0 state |
|---|---|---|
| web | web@sha256:5ff5e40961cb132bde5801bd83949290daa20f39b8c7312a25f64405ffc9834a | 1/1; unchanged |
| api-gateway-core | api-gateway@sha256:2f3e839a8022d36216c75b779d093b9f56a2a583ca369075927471fb862b327e | 1/1; unchanged |
| api-gateway-alerts | api-gateway@sha256:2f3e839a8022d36216c75b779d093b9f56a2a583ca369075927471fb862b327e | 1/1; unchanged |
| mobile-experience-service | mobile-experience-service@sha256:84c983063c16b5011df6168dac30f1b92f03a2e2aba0da6500e6a094531ec01c | 1/1; source 9cc566ca Mobile Experience change not deployed |
| alerts-service | alerts-service@sha256:5954c3a4ccf44d5ff959229c4e7eb10ca2ce9c08ca449ceeb97a9278c11222c9 | 1/1 |
| watchlist-service | watchlist-service@sha256:b67d32ff84f98b901cc843ba11428d58832e3e6103677793975272d3e860d670 | 1/1 |
| topology-service | topology-service@sha256:479a830624bc4d3e474c2d08aef642608329391b8cd29b3d3888f66ec51e7da9 | 1/1 |
| runtime-config-controller | runtime-config-controller@sha256:9b679bc10d2859054da049faf88e4fbb03cf4a10ff689e40e14e5109e083c039 | 1/1 |
| signaling | signaling@sha256:07e80c187a8cc684a37c88b89f4ba79e8cf21f955039b066a1c770335c071e0f | 1/1 |
| mqtt-bridge | mqtt-bridge@sha256:a764b868feca7361c574aad65390da127713e3c710d8f7cd147069655792df7c | 1/1 |
| mediamtx | mediamtx@sha256:af1e5b2f2dff655cef9725f3792b95a2b099ee4e5a3a107b63e776e5380d6561 | 1/1 |

Revision 99 proves only the Watchlist ingress rule. It does not prove match persistence, Mobile UI delivery, or a new native binary.

### Native artifact baseline

- Expo app version: 0.1.0.
- Android package: ai.veyviz.mobile.v1.
- Source build type supported by the current proof lane: release APK signed with a debug certificate; not Play Store production signing.
- No APK or AAB exists in this new Gate-0 worktree.
- Prior recorded Galaxy proof APK hashes belong to earlier source revisions and are not accepted as the 9cc566ca release artifact.
- ADB did not return device metadata during this Gate-0 capture; installed version is therefore UNRESOLVED, not assumed.
- iOS build, signing and physical-device proof: excluded/unavailable.

## Architecture boundary

Authoritative domain owners remain unchanged:

- Topology: tenant/site/floor-agent/zone/canonical camera identity and registered camera labels.
- Alerts: alert record, status, severity, category and evidence relationships.
- Watchlist: people and person-match projections.
- Recordings: recording records, playback and export relationships.
- Analytics: authoritative analytics aggregates.
- Signaling/live services: descriptors and session lifecycle.
- Runtime Config: stream policy.
- Mobile Experience: tenant-safe Mobile composition only.
- API Gateway: authentication, permission, schema validation, routing and stable HTTP translation.
- Native Mobile: rendering, navigation, device lifecycle and bounded temporary media.

No Mobile requirement is authorized to change an existing Web response shape. New Mobile behavior must be additive under /api/mobile/v1.

## Screen decision summary

The complete component-level matrix is in checkpoint-0-screen-component-matrix.csv.

| Decision | Surfaces |
|---|---|
| KEEP (1 matrix row) | Native credential sign-in is the only current component retained without a product-structure change; it still requires release proof. |
| FIX NOW (40 matrix rows) | Tenant discovery; MFA integration; site selection; Dashboard; Live grid/fullscreen; Camera Detail; Alerts list/detail/evidence; exact filters; recordings playback/context/export; supported Analytics; LNPR; notifications; preferences; session expiry; offline recovery; responsive layouts. |
| HIDE (5 matrix rows) | Full Camera Diagnostics, LNPR export, Person Watchlist analytics, session management, and unsupported/developer-facing placeholders until real owner-backed capabilities exist. |

## Route catalogue summary

The full 46-route catalogue is in checkpoint-0-mobile-route-catalogue.csv. The count is derived from the 46 HTTP method decorators in the four Mobile Gateway controllers at baseline `9cc566ca`.

- Auth routes are Gateway-owned brokers around tenant discovery and Keycloak/session lifecycle.
- Read/composition routes delegate through Mobile Experience.
- Live routes delegate to existing live/signaling/authorization paths.
- Media routes reuse the existing authenticated MediaService and return bytes, never storage URLs.
- Existing Web routes are not Mobile dependencies.
- No duplicate Mobile routes should be created until the catalogue gap column says ADD.
- The most serious current contract gap is generic owner response parsing in Mobile Experience and generic native field guessing in NativeApp.

## Owner wiring findings

1. Alerts list/detail/aggregate call Alerts owner commands. Alert list thumbnails are not mapped into native list items even when evidence exists.
2. Camera list/detail scope starts from Topology, but the projected camera DTO omits several fields that Camera Diagnostics tries to guess. Full Diagnostics is HIDE.
3. Dashboard combines Analytics snapshot, live cameras, Alerts and LPR. Recent arrays are truncated in native code and must not be presented as authoritative totals.
4. Analytics calls Analytics, Alerts and LPR owners. Person Watchlist activity is not sourced from Watchlist matches and must be hidden until added.
5. Recordings list/detail use Recordings owner commands. Native camera navigation currently supplies an ID, but list retrieval lacks a typed exact camera filter at the native port boundary.
6. Live camera identity carries canonical resource ID, short cameraId and agentId separately. Playback lifecycle lacks the required stop-reason telemetry and shared observable state machine.
7. Notification persistence is Mobile Experience-owned presentation state, with resource authorization rechecked against owners.
8. Settings contains several future/admin rows without real Mobile owner contracts. Those rows must be hidden.
9. Watchlist Web counts are derived from Watchlist match persistence. Revision 99 removed the network block only; durability, canary and idempotent replay remain unproven.

## RCA table

| Issue | Symptom | Root cause/evidence | Gate decision |
|---|---|---|---|
| Watchlist match missing | Profile count and Recent Matches remain empty | Alerts logs showed forwarding timeout; Watchlist store empty; revision 99 only opens TCP | FIX NOW with canary, durable outbox, idempotency and reconciliation |
| KGF/Pukalakkatt Live instability | Grid disconnect or single camera absent | No complete stop-reason telemetry; three surfaces have lifecycle behavior without one proven state machine | FIX NOW before UI claims |
| Blank alert images | Empty rectangle/list and evidence confusion | mapAlert omits authenticated preview; protected runtime exists only after evidence action | FIX NOW |
| Camera degraded/diagnostics | Playback can work while detail says degraded; many unavailable fields | sparse Topology projection plus native generic guessing; missing optional fields overloaded as health | FIX Camera semantics; HIDE full Diagnostics |
| Severity counts disappear | Selecting severity removes other counts | aggregate previously applied selected severity; source fix exists but Mobile Experience image not deployed | FIX source is present; release only with image/device proof |
| Camera navigation is contextual only | Alerts/Recordings may not be exact-filtered | camera ID is passed, but recording port/list contract does not expose exact typed camera filter end-to-end | FIX NOW |
| Dashboard total mismatch | KPI total differs from visible recent rows | full aggregate and truncated native arrays are conflated in presentation | FIX NOW |
| Analytics Watchlist ambiguity | Watchlist hit metric unavailable or semantically mixed | Analytics response does not obtain person matches from Watchlist owner | HIDE person metric until owner-backed |
| PWA install missing | Install action disappears | prompt-dependent rendering hides discoverability | FIX Web additively, with Web regression gates |
| Developer placeholders | Unavailable diagnostics/admin controls visible | mock completeness was treated as product completeness | HIDE |

## Gap list before implementation

P0:
1. Controlled Watchlist canary and full tenant-negative trace.
2. Existing Alerts durability path inspection; no second event system.
3. Shared Live session coordinator plus safe stop-reason telemetry.
4. Typed P0 Mobile DTOs replacing unknown/generic parsing incrementally.
5. Protected thumbnail/detail still/clip journey.
6. Truthful camera status DTO and human labels.
7. Exact camera filtering for Alerts and Recordings.
8. Dashboard total/recent/displayed separation.
9. Analytics section/capability correction.
10. Web camera/HD_AI regression protection.

P1:
1. PWA persistent install entry.
2. LNPR full fly-in filter reconciliation.
3. Fullscreen capability cleanup.
4. Settings/notification/failure-state cleanup.
5. Tablet-specific proof.

External/device:
1. Interactive KGF and Pukalakkatt credentials entered manually on device.
2. Connected Galaxy F22 available for fresh install and recording.
3. A real Alert with safe snapshot/clip evidence.
4. A controlled same-tenant Watchlist person/camera canary.
5. iOS remains excluded unless separately authorized.

## Proposed commits in required order

1. checkpoint-0 inventory and removal of repeated severity captions.
2. Watchlist durability, idempotency and reconciliation.
3. Minimal Web camera truthful-state repair, only if runtime evidence shows a defect.
4. Live telemetry.
5. Live recovery/state coordinator.
6. Typed P0 Mobile contracts.
7. Camera semantics and Camera Detail cleanup.
8. Alert media and contextual recording relationship.
9. Exact navigation and counters.
10. Analytics selector/contracts.
11. Fullscreen capability controls.
12. Unsupported-feature hiding and user language.
13. PWA/LNPR additive Web/native cleanup.

## Service and image impact forecast

| Commit group | Images |
|---|---|
| Inventory/caption | Native Android only; no backend/Web image |
| Watchlist durability | Alerts and Watchlist; possibly Helm wiring only when existing outbox requires it |
| Web camera truthful state | Web only if source changes; owner image only if a proven shared defect exists |
| Live telemetry/recovery | Native Android; Signaling/API Gateway only if backend correlation fields are missing |
| Typed Mobile contracts | Mobile Experience and API Gateway; native Android |
| Camera/Alert/Navigation/Analytics | Mobile Experience and native Android; owner images only for proven missing owner contracts |
| PWA | Web only |

Terraform impact is expected to be none unless a new operator-managed secret/permission is proven necessary. Any non-zero Terraform plan receives a separate review.

## Web regression plan

For every shared backend correction:

1. Freeze existing Web response fixtures.
2. Run Web unit/contract tests for the affected route.
3. Run auth-entry.
4. Run protected production route matrix for admin and viewer.
5. Run focused Web Alerts, Watchlist, Dashboard, Live and Site Topology journeys.
6. Prove KGF and Pukalakkatt plus a wrong-tenant negative.
7. Do not build or deploy Web when Web source is unchanged.

## Rollout and rollback plan

No production change occurs before Checkbacks 1 and 2 pass.

- Build only affected images in Cloud Build.
- Record signed digest, SBOM and provenance.
- Render the digest-pinned production chart.
- Review Terraform; do not apply unrelated destruction.
- Deploy with Helm only, with exact values/digest overlays and unrelated hooks disabled when appropriate.
- Capture the pre-release Helm revision.
- Backend rollback: Helm rollback to the recorded pre-release revision.
- Native rollback: reinstall the last accepted APK; no backend rollback is represented as a native rollback.
- Web rollback: deploy the prior Web digest only if Web changed.
- Watchlist reconciliation apply is a separately approved data mutation; dry-run comes first.

## Gate-0 verification

- Screen/component ledger: 46 rows; all required control-ledger columns present; decisions are KEEP 1, FIX 40, HIDE 5.
- Route catalogue: 46 rows, matching all 46 Mobile HTTP decorators in the Gateway source.
- Alerts wording: neither `Alerts in current scope` nor the user-facing phrase `In result` remains in Mobile screen source. The unrelated TypeScript operator expression `'notificationId' in result` is code, not visible wording.
- Focused native screen contracts: 15/15 passed.
- `git diff --check`: passed.
- Mobile TypeScript: deferred because this clean worktree has no installed dependencies (`tsc` unavailable). This is a Gate-0 environment gap, not a passing result.
- No APK/AAB build, device install, Web test, backend build, Cloud Build, Terraform, Helm, secret, data, or production mutation occurred.
## Checkpoint 0 conclusion

NOT_READY

Failed or deferred gates:

- Watchlist persistence/idempotency/outage/reconciliation/user proof.
- KGF and Pukalakkatt Live telemetry, recovery and endurance.
- Alert thumbnails/still/clip device proof.
- Typed P0 Mobile contracts.
- Camera status and human-readable detail.
- Exact camera recording filters.
- Dashboard counters/actions.
- Analytics ownership and navigation.
- Unsupported-feature cleanup.
- Web regression matrix.
- Fresh Android artifact/hash/installed-version proof.
- iOS excluded/unproven.
