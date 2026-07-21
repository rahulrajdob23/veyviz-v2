# Veyviz Customer Release Stabilization

## Parallel Execution Pack v1.1

**Validated starting branch:** `codex/mobile-customer-release-stabilization-v1`  
**Checkpoint commit:** `cc2754d35a0392cf1e25a8a6e5929771370b4f85`  
**Frozen implementation baseline:** `9cc566ca1c69b9bed3c717d678f1110bdd304b4d`  
**Current release verdict:** `NOT_READY`  
**Target release:** Android customer stabilization on Samsung Galaxy F22 / Android 13  
**iOS:** excluded unless separately authorized and evidenced

---

# 1. Authorization and mission

Checkpoint 0 is accepted as the inventory starting point. This pack authorizes implementation, integration, controlled validation, and—only after the pre-production gates pass—a narrowly controlled production canary.

The mission is to make the native Mobile application customer-usable without destabilizing the existing Web application.

The team must deliver completed user journeys, not another audit, source-only proof, route count, test total, pod-health result, or Helm-only claim.

The release must preserve this architecture:

```text
Authoritative domain owners
  ├── existing Web routes → existing Web application
  └── Mobile Experience/BFF → /api/mobile/v1 → native Mobile application
```

The existing Web application remains contract-frozen unless a separately proven shared business defect requires a backward-compatible owner change.

---

# 2. Checkpoint 0 corrections that must be made before parallel implementation

1. **Install dependencies and establish a real green baseline.** Checkpoint 0 deferred TypeScript because dependencies were absent. No lane may claim a clean baseline until typecheck, builds, and focused tests run from the checkpoint commit.

2. **Correct the component matrix source references.** Camera Detail rows currently point to `CameraDiagnosticsScreen.tsx`; the user-facing Camera Detail implementation must be mapped to `CameraDetailScreen.tsx` and its real mapper/coordinator.

3. **Expand grouped rows into element-level acceptance IDs.** The 46-row matrix is a useful surface inventory, but one grouped row such as “Fullscreen controls” is not sufficient. Split it into Quality, Snapshot, Recordings, Audio, More, status, close, and error-state entries. Do this incrementally while implementing; do not restart Checkpoint 0 from scratch.

4. **Do not interpret `KEEP` as release-ready.** Sign-in is retained structurally, but still needs security, tenant, failure, restore, logout, and device proof.

5. **Resolve the authentication directive conflict.** Earlier production-readiness directives require system-browser OIDC Authorization Code + PKCE; Checkpoint 0 retains a native credential form. The Release DRI must create `AUTH-001` and record the approved release model. Do not silently claim compliance with both.
   - Do not re-platform authentication in this stabilization unless the Identity/Security owner rejects the current model.
   - If the current flow remains, prove there is no embedded client secret, no password grant outside an approved first-party owner contract, secure token storage, refresh rotation, logout purge, tenant binding, MFA, and fail-closed behavior.
   - If it is rejected, authentication becomes P0 and the release remains `NOT_READY`.

6. **Separate pre-production gates from production-canary gates.** It is impossible to require production evidence before authorizing any production candidate. This pack authorizes production only after source, integration, staging, Android RC, rollback, and tenant-negative gates pass.

7. **Do not rely on GitHub CI.** The checkpoint commit currently has no associated workflow run. Required tests must be executed and recorded explicitly.

---

# 3. Non-negotiable architecture and product rules

## 3.1 Owner boundaries

- Topology owns tenant/site/floor-agent/zone/canonical camera identity and registered labels.
- Alerts owns Alert records, status, severity, category, acknowledgement, and Alert evidence relationships.
- Watchlist owns people and person-match projections.
- Recordings owns recording metadata, playback relationships, and export jobs.
- Analytics owns authoritative analytics aggregates.
- LPR/LNPR owns vehicle visits, hits, histories, and triage.
- Signaling/live-control owns stream readiness, descriptors, WHEP sessions, compatibility leases, and quality selection.
- Runtime Config owns stream policy.
- Mobile Experience owns Mobile-safe composition, capabilities, completeness/freshness, Mobile preferences, notifications, and Mobile presentation state.
- API Gateway is the thin public edge: auth, tenant resolution, permission enforcement, validation, rate limiting, routing, and stable HTTP translation.
- Native Mobile owns rendering, navigation state, device lifecycle, playback lifecycle, private temporary media, and bounded non-sensitive cache.

## 3.2 Web protection

- Do not change an existing Web response shape for Mobile convenience.
- Do not make Mobile consume Web hooks, Web components, or Web-formatted routes.
- Do not rebuild or deploy Web unless Web source changes.
- Shared owner fixes must remain backward-compatible and must run focused Web regression.
- Do not redesign Web during stabilization.

## 3.3 Mobile Experience/BFF

Mobile Experience may:

- call a fixed, bounded set of authoritative owners;
- compose data through canonical identifiers;
- apply tenant/site/camera/role filters;
- calculate Mobile-specific view models;
- return capabilities, completeness, freshness, and reason codes;
- translate owner errors into stable Mobile states.

Mobile Experience may not:

- read another owner’s database or Redis directly;
- duplicate owner persistence;
- construct canonical camera IDs;
- infer Watchlist matches from Alert labels;
- infer camera degradation from missing firmware;
- treat loaded-page counts as complete totals;
- return raw storage keys, signed storage URLs, RTSP, MediaMTX internals, or service credentials.

For high-frequency Dashboard reads, prefer an existing Mobile projection/cache when available. Do not introduce a new distributed projection platform merely to finish this release. Fixed bounded parallel owner calls with explicit timeouts and partial semantics are acceptable where already established.

## 3.4 Native client

Native Mobile may:

- format dates and human labels;
- display applied filters;
- sort a small already-authorized result;
- manage responsive layout;
- manage live reconnect/backoff;
- cache private media for a bounded TTL;
- render capability-driven actions.

Native Mobile may not:

- derive business truth from `Record<string, unknown>`;
- join by camera/person display name;
- build canonical IDs;
- convert unknown to zero;
- infer authoritative totals;
- expose raw error text as normal user copy.

## 3.5 Identity and labels

Maintain separately:

- `tenantId`
- `siteId`
- canonical Topology `cameraResourceId`
- short transport `cameraId`
- `agentId` / floor ID
- `zoneId`
- `alertId`
- `watchlistPersonId`
- `recordingId`
- `visitId`

Use IDs internally. Use names in normal UI.

Do not display raw IDs as normal titles. If a name is absent, show `Unnamed camera` or `Location unavailable` and emit a safe data-quality reason code.

## 3.6 Capability and state rendering

Every element must use one of:

- `loading`
- `available`
- `empty`
- `partial`
- `unavailable`
- `unsupported`
- `denied`
- `stale`

Rules:

- complete authoritative zero → show `0`;
- unknown/incomplete → show `Unavailable`, never `0`;
- unsupported/no owner contract → hide;
- temporarily unavailable supported feature → show retry;
- direct denied deep link → access-denied state;
- permanently disabled action → remove;
- busy action → temporarily disable with progress;
- optional unhelpful field → omit.

Greyed-out permanent controls are not acceptable.

## 3.7 Security and tenant isolation

- No KGF/Pukalakkatt conditional in shared code.
- Cross-tenant camera, Alert, person, match, recording, media, notification, and LPR access fails without confirming resource existence.
- Client telemetry never logs tokens, SDP, ICE credentials, signed URLs, private IPs, passwords, or service secrets.
- Media remains behind authenticated Mobile byte-proxy routes and private local storage.

---

# 4. Parallel team topology and branch ownership

All workstreams branch from:

`cc2754d35a0392cf1e25a8a6e5929771370b4f85`

The integration branch remains:

`codex/mobile-customer-release-stabilization-v1`

Only the Release/Integration DRI may integrate into that branch.

## Lane 0 — Release integration and Mobile contracts

Suggested branch:

`codex/stabilization-contracts-integration`

Owns:

- common Mobile DTO/schema package;
- API Gateway Mobile controllers and stable error translation;
- central Mobile Experience composition/validation;
- contract fixtures;
- integration sequencing;
- Checkback reports;
- final integration branch.

Exclusive hotspots:

- Mobile API DTO definitions;
- `services/mobile-experience/src/mobile-experience.service.ts` or equivalent central composer;
- Mobile Gateway controllers;
- shared Mobile route schemas.

Other lanes must not edit these hotspots without Lane 0 approval.

## Lane 1 — Watchlist consistency and durability

Suggested branch:

`codex/stabilization-watchlist`

Owns:

- Alerts outbox/event payload changes;
- Alerts → Watchlist durable projection;
- Watchlist idempotency;
- unresolved projection observability;
- reconciliation command;
- backend canary runbook.

Primary paths:

- `services/alerts/**`
- `services/watchlist/**`
- existing event/outbox contract files
- only canonical deployment source needed for this lane

Does not own Web refresh UI; coordinate with Lane 6.

## Lane 2 — Live telemetry and recovery

Suggested branch:

`codex/stabilization-live`

Owns:

- shared live session coordinator;
- WHEP lifecycle;
- compatibility-lease recovery;
- safe client telemetry;
- backend correlation fields where missing;
- Dashboard/Live-grid/fullscreen playback adapters.

Primary paths:

- `apps/mobile/src/services/mobileWhepSessionRuntime.ts`
- `apps/mobile/src/native/media/**`
- live preview/session components
- Signaling/live-control files only when required

Does not own `NativeApp.tsx`; expose typed adapters and callbacks to Lane 4.

## Lane 3 — Alert media and Recordings

Suggested branch:

`codex/stabilization-alert-media`

Owns:

- Alert thumbnail runtime;
- Alert Detail still;
- Evidence Viewer still/clip behavior;
- private cache/cleanup;
- recording thumbnails/playback/export;
- direct Alert → recording relationship handling.

Primary paths:

- Alert/Evidence/Recording native screens and media runtimes
- Alerts/Recordings owner relationship fields only where absent
- Mobile media route tests

Does not own central Mobile API DTOs or `NativeApp.tsx`.

## Lane 4 — Native shell, camera, navigation, Dashboard

Suggested branch:

`codex/stabilization-native-shell`

Owns:

- `NativeApp.tsx`;
- typed navigation intents;
- Dashboard KPIs/counters;
- Camera Detail;
- camera status presentation;
- human labels;
- fullscreen control integration;
- responsive integration;
- unsupported action removal across shared shell.

This lane is the only NativeApp integration owner.

## Lane 5 — Analytics, LNPR, Notifications, Settings

Suggested branch:

`codex/stabilization-analytics-utilities`

Owns:

- Analytics section selector and section presentation;
- LNPR filter UX;
- Notification list/resolver;
- Settings/preferences/device capability presentation;
- failure-state and user-language cleanup;
- feature hiding for its screens.

Does not edit `NativeApp.tsx`; provides components/presenters to Lane 4.

## Lane 6 — Web protection, Web Cameras, Watchlist freshness, PWA

Suggested branch:

`codex/stabilization-web-safety`

Owns only `apps/web/**` and Web tests.

Owns:

- truthful Site Topology → Cameras states;
- HD_AI Web runtime proof/fix only when evidence proves a Web defect;
- Watchlist visible-page refresh/invalidation;
- persistent PWA installation entry;
- Web regression suite.

No broad Web redesign.

## Lane 7 — QA, security, evidence, platform and release

Suggested branch:

`codex/stabilization-qa-release`

Owns:

- defect register;
- test data manifest;
- tenant/role/device matrix;
- evidence capture;
- build metadata;
- Cloud Build/Helm release packaging;
- deployment runbooks;
- rollback proof;
- Android RC and customer artifact.

Exclusive deployment ownership:

- generated Helm runtime bundles;
- image values/digests;
- production rollout commands;
- Terraform review records.

Generated Helm bundles must be regenerated from canonical source, not hand-edited.

## Reduced staffing

If fewer engineers are available:

- merge Lanes 1 and 6;
- merge Lanes 4 and 5;
- merge Lanes 3 and 7 only after implementation is complete;
- keep Lane 0 independent;
- keep Live independent from Native shell until integration.

Do not let one person simultaneously author a feature and approve its release evidence.

---

# 5. Execution waves and dependencies

## Wave A — Baseline, correction, contract lock

All lanes may prepare, but no shared implementation merges until Lane 0 completes:

1. dependency installation;
2. baseline typecheck/build/tests;
3. Checkpoint matrix source correction;
4. element-level acceptance IDs for P0 components;
5. `AUTH-001` decision record;
6. typed Mobile P0 contract freeze;
7. branch/file ownership lock;
8. one-time operator input manifest;
9. defect register initialization.

### Required baseline commands

Run from a clean checkpoint worktree:

```bash
corepack enable
pnpm install --frozen-lockfile

pnpm --filter @veyviz/mobile run typecheck
pnpm --filter @veyviz/mobile run test:all

pnpm --filter @veyviz/mobile-experience run test
pnpm --filter @veyviz/mobile-experience run build

pnpm --filter @veyviz/api-gateway run test
pnpm --filter @veyviz/api-gateway run build

pnpm --filter @veyviz/alerts run test
pnpm --filter @veyviz/alerts run build

pnpm --filter @veyviz/watchlist run test
pnpm --filter @veyviz/watchlist run build

pnpm run check:domain-boundaries
pnpm run contracts:check
pnpm run check:tenant-isolation:static-gate
git diff --check
```

If a baseline command fails on unmodified checkpoint source:

- record it as `BASELINE-*`;
- identify whether it is environment or source;
- do not hide it by weakening tests;
- do not attribute it to a later lane.

## Wave B — Parallel implementation

After the P0 contract freeze:

- Lane 1 implements Watchlist durability.
- Lane 2 implements Live telemetry first, then recovery.
- Lane 3 implements Alert media/Recordings against fixed DTO fixtures.
- Lane 4 implements Native shell/camera/navigation/Dashboard.
- Lane 5 implements Analytics/LNPR/Notifications/Settings.
- Lane 6 performs Web runtime diagnosis and additive Web fixes.
- Lane 7 builds test harnesses and prepares device/release evidence.

## Wave C — Integration

Lane 0 integrates in dependency order:

1. common contracts;
2. owner-service changes;
3. Mobile Experience;
4. API Gateway;
5. native feature adapters;
6. `NativeApp.tsx` integration;
7. Web changes;
8. tests/evidence tooling;
9. deployment source.

Every lane must forward-sync from the current integration branch and rerun focused tests before handoff.

## Wave D — Controlled non-production validation

Required before any production candidate:

- owner integration tests;
- Mobile API contract tests;
- Web regression;
- tenant-negative tests;
- Android RC build;
- Galaxy F22 install;
- KGF/Pukalakkatt device journeys where safe against staging/non-production;
- media proof;
- Live endurance/recovery;
- rollback rehearsal;
- exact image/artifact manifest.

## Wave E — Controlled production candidate

After Checkback 3 authorization:

- build only affected backend/Web images;
- sign and attest exact digests;
- render digest-pinned Helm;
- review Terraform plan;
- do not apply unrelated destruction;
- capture pre-release Helm revision;
- deploy a controlled candidate;
- run approved production canaries;
- rollback immediately on failed P0 canary.

## Wave F — Customer release

Only after the production-canary gate:

- build final Android customer artifact from the exact accepted commit;
- sign with approved long-lived release key, not a debug certificate;
- record SHA-256, version code/name, source commit, API environment, and installation proof;
- perform clean install and upgrade test;
- publish/distribute only through the approved channel.

---

# 6. Lane 0 execution pack — Contracts and integration

## Objective

Replace P0 generic field guessing with small, typed, versioned Mobile contracts while keeping existing Web contracts frozen.

## Required common primitives

Create or normalize:

```ts
type MobileAvailability =
  | 'available'
  | 'empty'
  | 'partial'
  | 'unavailable'
  | 'unsupported'
  | 'denied'
  | 'stale';

type MobileCompleteness = 'complete' | 'partial' | 'unavailable';

type MobileScope = {
  tenantId: string;
  siteId?: string;
};

type MobileFreshness = {
  generatedAt: string;
  completeness: MobileCompleteness;
  reasonCode?: string;
};

type MobileIdentity = {
  resourceId: string;
  cameraId?: string;
  agentId?: string;
  siteId?: string;
  zoneId?: string;
};

type MobileDisplayLocation = {
  cameraName: string;
  siteName: string;
  floorName?: string;
  zoneName?: string;
};
```

## Required P0 DTOs

- `MobileDashboardResponse`
- `MobileCameraSummary`
- `MobileCameraDetail`
- `MobileLiveTarget`
- `MobileAlertListItem`
- `MobileAlertDetail`
- `MobileAlertEvidence`
- `MobileRecordingSummary`
- `MobileRecordingDetail`
- `MobileRecordingRelationship`
- `MobileAnalyticsResponse`
- `MobileCapabilities`

## Rules

1. Use existing routes first.
2. Add query fields additively.
3. Do not create duplicate routes.
4. Validate owner responses at the Mobile Experience boundary using strict schemas.
5. Preserve unknown/partial instead of manufacturing zero.
6. Return fixed reason codes; map to user copy in Native.
7. Use bounded owner timeouts.
8. Return section-level completeness for composed responses.
9. Never return raw owner exceptions to Native.
10. Preserve backward compatibility for old installed Mobile builds where currently supported; use additive optional fields or a contract version.

## Exact filter additions

Existing list routes must support and prove exact typed filters:

- Alerts:
  - `cameraResourceId`
  - site
  - severity
  - status
  - category/type
  - from/to
  - page/cursor

- Recordings:
  - `cameraResourceId`
  - from/to
  - page/cursor

- LNPR:
  - `cameraResourceId`
  - site/floor/zone
  - disposition/status
  - from/to
  - page/cursor

Do not pass camera IDs into a free-text search field as the authoritative filter.

## Acceptance

- strict fixture tests for complete, partial, empty, denied, and unavailable owner responses;
- tenant mismatch rejected;
- canonical ID and human labels both present;
- no Web response shape changed;
- API Gateway remains thin;
- Mobile Experience tests/build pass;
- API Gateway tests/build pass;
- old client compatibility decision recorded.

---

# 7. Lane 1 execution pack — Watchlist durability

## Objective

Guarantee that an accepted linked `watchlist_match` becomes exactly one same-tenant Watchlist match and updates the Web profile/Recent Matches surface.

## Inspect first

1. Existing Alerts outbox.
2. Existing `alerts.alert.created.v1` schema and consumers.
3. Existing direct `watchlist.ingest_alert_match` path.
4. Watchlist match model/indexes.
5. Existing retry/dead-letter capabilities.
6. Existing Web Watchlist refresh/realtime mechanisms.

Do not create a second event system.

## Implementation

1. Extend the existing durable event after successful Alert persistence with:
   - schema version;
   - event ID;
   - alert ID;
   - tenant ID;
   - explicit watchlist person ID;
   - canonical camera resource ID;
   - occurredAt/ts;
   - similarity if provided;
   - snapshot/evidence state;
   - safe correlation ID.

2. Ensure the direct synchronous forwarding path is no longer the only durability path. It may remain as a low-latency optimization.

3. Implement idempotent Watchlist projection:
   - unique logical key: `tenantId + alertId`;
   - duplicate delivery returns existing projection;
   - counter increments once.

4. Missing link handling:
   - missing `watchlistPersonId` → unresolved record/metric with reason `watchlist_person_id_missing`;
   - unknown same-tenant ID → `watchlist_person_not_found`;
   - wrong-tenant ID → fail closed without resource disclosure;
   - never infer by name, face label, or free-text tag.

5. Retry:
   - transient Watchlist failure leaves durable event pending;
   - retries use existing outbox policy;
   - exhausted retry becomes observable;
   - do not swallow the failure into a log-only warning.

6. Reconciliation command:
   - dry run first;
   - compare Alerts to Watchlist by tenant + alert ID;
   - classify projected/missing/unlinked/person-missing/duplicate;
   - apply only explicitly valid same-tenant missing projections;
   - idempotent;
   - no deletes;
   - before/after counts;
   - separate approval before production apply.

7. Coordinate with Lane 6 for visible-page refresh:
   - prefer existing realtime invalidation;
   - otherwise poll only while Watchlist page is visible;
   - pause when hidden/offline;
   - bounded interval/backoff;
   - update within 10 seconds of persistence.

## Tests

- linked match persists;
- duplicate event;
- direct path and outbox race;
- Watchlist unavailable then recovers;
- missing person ID;
- unknown same-tenant person;
- wrong-tenant person;
- snapshot present/absent;
- Web page already open;
- reconciliation dry run;
- reconciliation apply on non-production fixture;
- cross-tenant negative.

## Production canary

Use a pre-approved person/camera and unique alert ID. Record count before and after. Mark the event as an approved release canary through a supported non-business field/tag; do not create tenant-specific code.

## Deployment unit

Expected:

- Alerts image;
- Watchlist image;
- Web only if visible-page refresh source changes;
- Helm/config only when existing outbox wiring requires it.

---

# 8. Lane 2 execution pack — Live telemetry and recovery

## Objective

Make Dashboard preview, Live grid, and fullscreen live use one observable lifecycle and recover from transient failure.

## Required shared state machine

```text
idle
→ requesting
→ connecting
→ playing
→ recovering
→ playing

or

paused / offline / unavailable
```

## Required events

- `live_preview_requested`
- `stream_descriptor_requested`
- `stream_descriptor_received`
- `stream_descriptor_failed`
- `ice_credentials_requested`
- `ice_credentials_failed`
- `whep_negotiation_started`
- `whep_negotiation_succeeded`
- `whep_negotiation_failed`
- `remote_track_received`
- `first_rendered_frame`
- `playback_stalled`
- `compatibility_lease_renew_started`
- `compatibility_lease_renew_succeeded`
- `compatibility_lease_renew_failed`
- `connection_state_changed`
- `preview_stopped`
- `reconnect_scheduled`
- `reconnect_started`
- `reconnect_succeeded`
- `reconnect_exhausted`
- `app_backgrounded`
- `app_foregrounded`

## Safe fields

- server-resolved tenant;
- site;
- canonical camera resource ID;
- short camera ID;
- agent ID;
- surface (`dashboard`, `live_grid`, `fullscreen`);
- app version;
- device/platform/OS;
- attempt;
- duration;
- reason code;
- retryable;
- correlation ID.

If no safe existing telemetry ingestion path exists, propose one additive, schema-limited, rate-limited Mobile telemetry route at Checkback 1. Do not create it without Lane 0 approval.

## Stop reason codes

- `user_closed`
- `route_changed`
- `offscreen`
- `preview_budget_evicted`
- `app_backgrounded`
- `peer_disconnected`
- `peer_failed`
- `lease_renewal_failed`
- `stream_token_expired`
- `descriptor_expired`
- `first_frame_timeout`
- `network_unavailable`
- `camera_source_unavailable`
- `session_superseded`
- `permission_denied`
- `terminal_contract_error`

## Recovery rules

1. `offscreen` and `preview_budget_evicted` produce `paused`, not degraded/offline.
2. Visible again → fresh session.
3. Peer disconnected/failed while visible → reconnect.
4. Lease renewal failure → release old lease, request fresh descriptor, fresh ICE, fresh peer.
5. Foreground return → fresh sessions for visible cards.
6. Network unavailable → wait for connectivity; do not burn retry budget.
7. Permission/identity errors → terminal, no retry loop.
8. Never run WHEP and compatibility fallback concurrently.
9. Reset backoff after stable playback.
10. Preserve phone preview budget; measure before changing it.

Recommended bounded reconnect schedule:

`1s, 2s, 4s, 8s, 16s, then max 30s with jitter`

## User states

- Connecting…
- Live
- Reconnecting…
- Paused while off screen
- Camera unavailable
- Live view could not be started
- Retry

Do not use firmware/diagnostics data to set playback status.

## Tests

- fake-clock state-machine tests;
- descriptor failure;
- ICE failure;
- first-frame timeout;
- lease renewal failure;
- peer disconnect;
- network loss/return;
- background/foreground;
- offscreen/visible;
- session superseded;
- permission denied;
- cleanup and no leaked sessions.

## Device proof

KGF:

- five cameras;
- visible previews;
- scroll pause/restart;
- 30-minute visible run;
- network interruption;
- background/foreground;
- exact stop/reconnect reasons.

Pukalakkatt:

- one camera auto-starts in Live grid;
- identical identity tuple on Dashboard/grid/fullscreen;
- all three surfaces work;
- 30-minute run;
- exact failure stage if not.

## Deployment unit

Expected:

- native Android;
- Mobile Experience/API Gateway only for safe correlation/telemetry;
- Signaling only if owner correlation or session behavior must change.

Do not build a second transcoder.

---

# 9. Lane 3 execution pack — Alert media and Recordings

## Objective

Make Alert snapshots and clips visible and make all recording actions contextually correct.

## Contract requirements

Alert list item:

- media state;
- authenticated preview availability;
- no raw URL.

Alert detail:

- preview state;
- clip state;
- recording relationship/reference;
- camera identity;
- occurrence time.

Recording relationship priority:

1. explicit recording ID/ref;
2. explicit Alert evidence/recording relationship;
3. canonical camera + bounded timestamp window.

## Native implementation

1. Create a bounded private thumbnail loader:
   - authenticated Mobile preview route;
   - private cache;
   - user/tenant partition;
   - TTL;
   - concurrency cap;
   - cancellation when row/session/scope changes;
   - purge on logout/clear cache.

2. Alert list:
   - show thumbnail when available;
   - compact “No image” state when complete missing;
   - loading placeholder only while loading;
   - no blank decorative media frame.

3. Alert Detail:
   - load still automatically;
   - Review Evidence is for expanded evidence, not basic image visibility.

4. Evidence Viewer:
   - show still;
   - show Play Video only with a clip;
   - remove disabled bell;
   - remove dead actions;
   - accurate labels:
     - Save Snapshot
     - Download Video Clip
     - Share Evidence
     - Open Live
     - Open Related Recording

5. Rename textual Capture Sequence to Event Timeline. Use Capture Sequence only for real image frames.

6. Recordings:
   - exact camera filter;
   - direct recording where available;
   - camera/time fallback;
   - private thumbnail;
   - private range-capable playback;
   - export job states;
   - expiry and denied states.

## Tests

- snapshot only;
- clip only;
- both;
- neither;
- processing;
- expired;
- denied;
- wrong tenant;
- network interruption;
- cache purge;
- clip range response;
- direct relation;
- camera/time relation;
- no relation hides action.

## Deployment unit

Expected:

- Mobile Experience/API Gateway if DTO/relationship changes;
- Alerts/Recordings only for missing authoritative relationship fields;
- native Android.

---

# 10. Lane 4 execution pack — Native shell, Camera, Dashboard, navigation

## Objective

Own the final native user journey and eliminate ID-driven, dead, or contradictory UI.

## Typed navigation intents

Replace free-text navigation with typed intent objects:

```ts
type AlertsIntent = {
  cameraResourceId?: string;
  status?: string[];
  severity?: string;
  category?: string;
};

type RecordingsIntent = {
  cameraResourceId?: string;
  from?: string;
  to?: string;
  recordingId?: string;
};

type LnprIntent = {
  cameraResourceId?: string;
  disposition?: string;
};
```

Native route transitions carry intent; API requests use typed filters.

## Camera semantics

Use separate fields:

- registration status;
- agent connection;
- source availability;
- current playback;
- diagnostics availability;
- storage health;
- firmware.

Rules:

- missing firmware does not degrade video;
- missing diagnostics does not degrade camera;
- unknown → `Status unavailable`;
- successful playback → `Live`;
- playback failure on an otherwise online camera → `Live view could not be started`.

## Camera Detail

Display:

- camera name;
- site › floor › zone;
- current live availability;
- one Open Live action;
- Recent Alerts;
- exact camera Recordings;
- compact health summary only for real values.

Remove/hide:

- raw ID title;
- duplicate Open Live;
- normal Technical Specs;
- full Diagnostics;
- reboot unavailable;
- copy diagnostic ID unavailable;
- developer wording.

## Dashboard

1. Separate:
   - full total;
   - recent returned rows;
   - currently displayed rows.

2. Display:
   - `13 active incidents`
   - `Showing 2 most recent`
   - `View all 13`

3. KPI actions:
   - Online Cameras → Live filtered online;
   - Needs Attention → camera-health/list filtered to real attention state;
   - Incidents → active Alert filter.

4. Do not make a non-interactive card look interactive.

5. Keep severity count correction and selected state; use one heading `Alerts by severity`.

## Fullscreen controls

Render only real, capability-backed actions:

- SD badge when only SD exists;
- quality selector only when multiple qualities exist;
- Capture Snapshot only after secure implementation;
- Recordings exact-filtered;
- Audio hidden while unsupported;
- More shown only with at least two valid actions;
- every visible icon has visible text.

## Acceptance

- raw IDs absent from ordinary titles;
- exact owner filters proven;
- one Open Live;
- no hidden route opens dead Diagnostics;
- counts are internally consistent;
- phone and tablet layouts;
- accessibility labels match visible actions;
- Galaxy F22 interaction recording.

---

# 11. Lane 5 execution pack — Analytics, LNPR, Notifications, Settings

## Analytics

Treat Analytics as a Dashboard-owned workspace.

Restore selector:

- Overview
- Alerts
- Cameras
- Occupancy
- LNPR

Rules:

- Dashboard remains selected in operational navigation;
- section selection is independent from bottom tabs;
- 24h/7d/30d remains separate;
- preserve site/window;
- hide unsupported sections;
- retry supported temporary failure;
- remove inert local tabs and Pending actions.

Metric ownership:

- Person Watchlist Hits → Watchlist;
- Vehicle Watchlist Hits → LPR/LNPR;
- Suspicious Alerts → Alerts.

Person Watchlist analytics remains hidden until owner-backed.

## LNPR

Phone layout:

- Search;
- one Filter button with active count;
- Sort;
- applied chips only when active.

Fly-in sheet:

- disposition;
- site/floor/zone/camera;
- time range;
- status;
- sort;
- Clear;
- Apply.

Hide LNPR export until a real owner contract exists.

## Notifications

- typed notification target union;
- list pagination;
- unread/read consistency;
- resolver rechecks owner authorization;
- missing/denied targets handled safely;
- no cross-tenant disclosure;
- deep-link tests for Alert/camera/recording/LNPR targets.

## Settings

Keep/fix:

- human profile/role/site;
- Mobile preferences;
- secure local cache clear;
- privacy/support/version;
- push device controls only when provider capability is configured.

Hide:

- session management;
- future/admin rows without owner contracts;
- unavailable controls.

## Failure language

Replace owner/developer language with user-safe copy. Keep support reason codes in a hidden/copyable support packet.

## Acceptance

- Analytics selector;
- Dashboard selected;
- no false Watchlist zero;
- no Pending/Phase 2;
- LNPR filters not duplicated;
- push settings hidden when unavailable;
- notification resolver tenant-safe;
- offline/session-expired paths work.

---

# 12. Lane 6 execution pack — Web safety, Cameras, Watchlist freshness, PWA

## Web Cameras

Capture actual runtime behavior before editing:

- `GET /web-api/cameras/registry`
- `PATCH /web-api/cameras/{canonicalCameraResourceId}/stream-policy`

Record:

- status;
- request ID;
- tenant;
- permission;
- response/error code;
- camera identity;
- stream policy.

Fix only proven defects.

Required truthful states:

- loading;
- empty registered inventory;
- denied;
- temporary failure;
- stale/cached;
- loaded.

Do not convert 403 to empty.

HD_AI:

- write authoritative owner;
- read authoritative owner;
- refresh same value;
- rollback optimistic UI on failure;
- downstream publication observable;
- restore original canary setting.

## Watchlist freshness

Coordinate with Lane 1.

Use existing realtime invalidation if safe. Otherwise visible-page bounded polling.

Do not change Watchlist business ownership.

## PWA

Add persistent installation entry to:

- profile/account menu;
- Web Settings.

States:

- Install app;
- Already installed;
- Install from browser menu;
- Installation unavailable;
- Update available.

Do not hide on small screens.

## Web tests

```bash
pnpm --filter @veyviz/web run test
pnpm --filter @veyviz/web run build
pnpm --filter @veyviz/web run test:e2e:smoke
pnpm --filter @veyviz/web run test:e2e:release-signoff
```

Run focused:

- Site Topology/Cameras;
- Watchlist;
- Alerts;
- Dashboard;
- Live;
- PWA;
- admin/viewer;
- KGF/Pukalakkatt;
- wrong tenant.

Do not update snapshots merely to hide a regression.

---

# 13. Lane 7 execution pack — QA, evidence, platform, release

## Defect register

Create:

`docs/mobile-v1/production-readiness/defects.csv`

Fields:

- ID;
- severity;
- title;
- tenant;
- role;
- device/build;
- screen/component ID;
- prerequisites;
- steps;
- expected;
- actual;
- screenshot/video/request IDs;
- root cause;
- owner;
- fix commit;
- tests;
- retest evidence;
- status.

Severity:

- P0: security/tenant/data loss/crash/release catastrophe;
- P1: core customer journey unavailable;
- P2: material degraded UX/performance/accessibility;
- P3: minor polish.

Release requires zero P0 and zero P1.

## Evidence levels

Every claim must state one:

- source;
- automated;
- emulator;
- physical device;
- deployed non-production;
- production canary.

Never promote a lower evidence level into a higher claim.

## Evidence directories

Create/update:

```text
docs/mobile-v1/production-readiness/
  baseline/
  contracts/
  watchlist/
  live/
  alert-media/
  navigation/
  analytics/
  web-regression/
  android/
  production-canary/
  release-manifest/
```

Do not commit secrets, full tokens, private URLs, or customer media. Use redacted metadata and approved screenshots.

## Android proof

Required:

- exact commit;
- app version and version code;
- package ID;
- production API config;
- approved signing identity;
- APK/AAB SHA-256;
- clean install;
- upgrade;
- launch;
- login;
- logout/cache purge;
- KGF/Puk journeys;
- live endurance;
- media;
- navigation;
- offline/recovery;
- responsive/accessibility.

A debug-signed release APK is not a final customer artifact.

## Platform release

Run applicable static gates:

```bash
pnpm run deploy:config:test
pnpm run deploy:readiness:static
pnpm run check:secret-hygiene
pnpm run check:tenant-isolation:release-gate
pnpm run release:docker:verify
```

Before production:

- build only changed images;
- immutable digests;
- SBOM/provenance/signing;
- digest-pinned Helm render;
- Terraform plan reviewed;
- no unrelated apply;
- pre-release revision recorded;
- rollback command verified.

---

# 14. Mandatory change SOP

Before coding each item, add a change card:

```text
Change ID:
User problem:
Checkpoint matrix row/component ID:
Current Mobile route:
Current owner:
Current canonical identities:
Current failure:
Proposed contract:
Proposed composition:
Native presentation:
Capabilities:
Web impact:
Permission impact:
Tenant-isolation impact:
Telemetry:
Tests:
Deployment unit:
Rollback:
```

## Pre-commit checklist

- correct branch/worktree;
- clean status before change;
- read repository `AGENTS.md`, `context/CURRENT_TASK.md`, route catalogue, and relevant owner contract;
- no tenant hardcode;
- no raw secret/media URL;
- no direct cross-owner database read;
- no unapproved new route;
- no edit to another lane’s exclusive hotspot;
- focused tests;
- build/typecheck where applicable;
- `git diff --check`;
- update defect/evidence matrix;
- intentional commit message;
- clean status after commit.

## Integration checklist

- forward-sync current integration head;
- rerun focused tests;
- Lane 0 reviews contract/boundary;
- Lane 7 reviews proof/security;
- Web regression for shared owner change;
- tenant-negative test;
- no generated file hand edits;
- integration commit recorded.

---

# 15. One-time operator input bundle

The team must request these once, in one message:

1. Approved KGF Mobile credentials/role, entered manually.
2. Approved Pukalakkatt Mobile credentials/role, entered manually.
3. Web admin and viewer test identities.
4. Connected Galaxy F22 with ADB authorization.
5. Approved same-tenant Watchlist canary:
   - tenant ID;
   - person ID;
   - canonical camera resource ID;
   - short camera ID;
   - agent ID;
   - site ID;
   - safe canary Alert ID convention.
6. Approved real Alert with safe snapshot and, separately, safe clip where available.
7. Approval for production Watchlist canary.
8. Separate approval for reconciliation **apply**; dry run may proceed when read-only access is authorized.
9. Approved Android release-signing channel/key access.
10. Confirmation that iOS remains excluded.

Do not request secrets in chat or commit them. Use approved secure/operator entry.

When an item is unavailable, continue all source/non-production work and mark only the affected proof gate blocked.

---

# 16. Checkbacks

## Checkback 1 — Baseline and contract lock

Return:

- exact heads;
- baseline command results;
- corrected/expanded matrix;
- AUTH-001 decision;
- typed P0 schemas;
- route changes/additions;
- lane/file ownership;
- one-time input status;
- risks.

No production deployment.

## Checkback 2 — Parallel source completion

Return per lane:

- commits;
- files;
- implementation;
- tests by scenario;
- Web impact;
- tenant negatives;
- unresolved defects.

No production deployment.

## Checkback 3 — Integrated RC and physical-device proof

Return:

- integrated commit;
- all builds/tests;
- Web regression;
- Android RC hash;
- Galaxy install/version;
- Watchlist non-production proof;
- KGF/Puk Live timelines;
- media proof;
- navigation/counter/analytics proof;
- rollback plan;
- exact candidate image list.

Verdict:

- `NOT_READY`, or
- `READY_FOR_CONTROLLED_PRODUCTION_CANARY`.

## Checkback 4 — Production canary

Return:

- pre-release Helm revision;
- exact digests;
- rollout record;
- Watchlist production canary;
- Web Cameras/HD_AI proof if changed;
- KGF/Puk Live proof;
- Alert media;
- cross-tenant negatives;
- logs/reason codes;
- rollback result if any gate failed.

Verdict:

- `NOT_READY`, or
- `READY_FOR_CUSTOMER_RELEASE`.

## Checkback 5 — Final customer release

Return:

- final source commit;
- final image digests;
- final Android artifact hash/version/signing identity;
- clean-install and upgrade proof;
- customer limitation list;
- rollback artifacts;
- support handoff.

---

# 17. Release gates

## Watchlist P0

- linked match persists;
- correct profile count increments;
- Recent Matches displays;
- visible page updates;
- duplicate remains one;
- outage retries;
- missing person ID observable;
- wrong tenant denied;
- reconciliation dry-run report.

## Web Cameras P0

- truthful loading/empty/denied/error;
- registry request verified;
- HD_AI write/readback;
- KGF/Puk proof;
- wrong tenant denied;
- no unrelated Web regression.

## Live P0

- Puk single camera Live grid;
- Dashboard/grid/fullscreen;
- KGF visible previews;
- 30-minute run;
- network recovery;
- background recovery;
- lease failure recovery;
- every stop reasoned;
- missing firmware never degrades video.

## Alert media P0

- list thumbnail;
- detail still;
- evidence still;
- real clip when present;
- clean no-media state;
- denied/wrong tenant safe;
- no raw storage detail.

## Navigation/counters P0

- exact camera Alerts;
- exact camera Recordings;
- Alert recording relation/time;
- KPI actions;
- stable severity totals;
- selected state;
- full/recent/displayed incident counts.

## UX P0

- one Open Live;
- no disabled bell;
- no unavailable reboot/copy;
- no ordinary Technical Specs;
- no primary raw IDs;
- no developer error text;
- HIDE decisions actually hidden.

## Analytics P1 but required when visible

- section selector;
- Dashboard remains selected;
- time window independent;
- unsupported sections hidden;
- person/vehicle Watchlist separated;
- no Pending controls.

## PWA P1

- persistent install entry;
- small/large layout;
- installed/dismissed/unavailable/update states.

## Security/release P0

- tenant negatives;
- exact artifact/digests;
- no secret leaks;
- rollback;
- approved Android signing;
- no debug-signed customer artifact;
- production claims tied to production evidence.

---

# 18. Required final engineering response

Return:

## A. Verdict

One of:

- `NOT_READY`
- `READY_FOR_CONTROLLED_PRODUCTION_CANARY`
- `READY_FOR_CUSTOMER_RELEASE`

## B. Exact baseline and current heads

## C. Lane-by-lane implementation matrix

## D. Component-to-contract matrix changes

## E. Route and owner wiring changes

## F. Watchlist proof

## G. Live proof

## H. Alert media/Recordings proof

## I. Camera/navigation/Dashboard proof

## J. Analytics/LNPR/Notifications/Settings proof

## K. Web regression/PWA proof

## L. Tenant/role/device matrix

## M. Test results by scenario and evidence level

Do not report totals alone.

## N. Build and deployment manifest

## O. Open defects and hidden/deferred features

For each deferred item:

- reason;
- hidden status;
- customer impact;
- owner;
- follow-up.

## P. Rollback and support handoff

Final responses such as “implemented and tests passed,” “services 1/1,” or “Helm deployed” are not acceptable release conclusions.
