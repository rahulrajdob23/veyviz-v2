# Veyviz Final Teamwork Engineering Execution Prompt v3

## Selective Native Mobile Replacement, Protected Web Corrections, Runtime Proof, and Customer Release Closure

**Current product verdict:** `NOT_READY`  
**Execution strategy:** selective parallel replacement of the native Mobile presentation/state shell  
**Protected product surface:** the currently working Web application  
**New native source boundary:** `apps/mobile-next/`  
**Primary physical device:** Samsung Galaxy F22, Android 13  
**iOS:** excluded unless separately authorized

---

# 1. Executive directive

This prompt is the single execution authority for the replacement team.

The team must:

1. preserve the working Web application and all existing Web-facing contracts;
2. retain reviewed domain services, security boundaries, media primitives, durable delivery/projection mechanisms, and additive Mobile API work;
3. build a selectively replaced native Mobile presentation and state shell under `apps/mobile-next/`;
4. rewrite only modules that fail evidence-based architecture, security, runtime, UX, or maintainability review;
5. fix only the explicitly allowlisted Web defects and shared business-consistency defects in this prompt;
6. close every applicable P0 gate with real runtime, device, tenant-isolation, and rollback evidence;
7. avoid production deployment until Checkback 3a has been reviewed and accepted.

This is **not** authorization to redesign or rebuild the working Web application.

This is **not** authorization to restart the product from an old baseline.

This is **not** authorization to merge prior branch tips wholesale.

This is **not** authorization to treat a static design, a route, a callback, a passing unit test, a healthy pod, or a built APK as proof that a customer journey works.

---

# 2. Governing inputs and precedence

Before any source change, place these files in the replacement worktree under:

```text
docs/mobile-v1/takeover/
```

Required files:

```text
veyviz_customer_release_stabilization_parallel_execution_pack_v1_1.md
veyviz_customer_release_stabilization_parallel_closure_handoff_v1_3.md
veyviz_customer_release_stabilization_acceptance_ledger_v1_3.csv
findings-corrections-veyviz.pdf
veyviz_final_teamwork_engineering_execution_prompt_v3.md
```

If any required file is missing, stop once and request it. Do not reconstruct requirements from memory.

Authority order:

1. This v3 prompt controls the current branch strategy, Web freeze, parallel ownership, authentication decision, implementation sequence, checkbacks, and release prohibitions.
2. `veyviz_customer_release_stabilization_parallel_closure_handoff_v1_3.md` controls Watchlist policy, match threshold/score integrity, delivery truth, report feedback, customer language, and the remaining Wave-D closure requirements.
3. `veyviz_customer_release_stabilization_parallel_execution_pack_v1_1.md` remains the domain-ownership, BFF, tenant-isolation, evidence, and release-gate baseline.
4. `veyviz_customer_release_stabilization_acceptance_ledger_v1_3.csv` is the mandatory open-gate register.
5. `findings-corrections-veyviz.pdf` is the user-observed product evidence and must be converted into component-level acceptance IDs and tests.
6. Existing branches, reports, tests, screenshots, and APKs are forensic inputs, not automatic proof of completion.

When documents conflict, choose the safer option that:

- preserves tenant isolation;
- preserves current Web contracts;
- is backward-compatible;
- performs no production mutation;
- exposes no unsupported customer feature;
- and reports the conflict explicitly.

---

# 3. Exact Git baseline and selective replacement branch

Reported current integration commit:

```text
e8d152329d7756109d7828fd859deee4d6333f7a
```

Historical comparison baseline only:

```text
9cc566ca1c69b9bed3c717d678f1110bdd304b4d
```

Do not use abbreviated SHAs in branch creation, evidence, artifact names, or release reports.

Run:

```powershell
git fetch origin --prune

git cat-file -e e8d152329d7756109d7828fd859deee4d6333f7a^{commit}
git cat-file -e 9cc566ca1c69b9bed3c717d678f1110bdd304b4d^{commit}

git show -s --format="%H%n%P%n%D%n%s" e8d152329d7756109d7828fd859deee4d6333f7a
git merge-base e8d152329d7756109d7828fd859deee4d6333f7a 9cc566ca1c69b9bed3c717d678f1110bdd304b4d
git diff --stat 9cc566ca1c69b9bed3c717d678f1110bdd304b4d..e8d152329d7756109d7828fd859deee4d6333f7a
```

If either exact commit is unavailable, or the ancestry materially differs from the takeover record, stop with:

```text
BASELINE_BLOCKED
```

Do not silently substitute the latest branch tip.

Create the worktree from the exact integration commit:

```powershell
git worktree add `
  E:\Quadbridge\Veyviz\Veyviz_mobile_app\worktrees\mobile-native-reconciliation-v2 `
  -b codex/mobile-native-reconciliation-v2 `
  e8d152329d7756109d7828fd859deee4d6333f7a
```

Verify:

```powershell
cd E:\Quadbridge\Veyviz\Veyviz_mobile_app\worktrees\mobile-native-reconciliation-v2
git branch --show-current
git rev-parse HEAD
git status --short
git remote -v
git worktree list
```

Expected branch:

```text
codex/mobile-native-reconciliation-v2
```

Expected initial commit:

```text
e8d152329d7756109d7828fd859deee4d6333f7a
```

Do not delete, force-push, reset, overwrite, or rewrite prior branches, worktrees, APKs, evidence, patches, or logs.

---

# 4. Web application protection - strict change freeze

## 4.1 Default rule

The existing Web application is a protected, working regression surface.

No broad Web rework is permitted.

The replacement Mobile project must not:

- redesign Web navigation;
- redesign Web Dashboard, Live, Analytics, Alerts, Recordings, Settings, authentication, or general page layouts;
- replace working Web components merely to make Web and Mobile look alike;
- change existing Web response shapes for Mobile convenience;
- make Web consume Mobile view models;
- change Web authentication because Mobile is moving to OIDC/PKCE;
- change Web Live playback or media routing to imitate native Mobile lifecycle logic;
- rename or reorganize unrelated Web features;
- rewrite permission or role behavior without a separately proven security defect;
- remove administrator-only technical configuration that is genuinely required;
- deploy a Web image when no allowlisted Web source changed.

## 4.2 Allowlisted Web corrections

Web changes are permitted only for the following known defects or a directly required backward-compatible shared-owner correction.

### WEB-ALLOW-001 - Site Topology -> Cameras

Permitted scope:

- restore truthful Camera view loading;
- distinguish loading, empty, denied, unavailable, stale, and loaded states;
- stop converting access or service failures into an unexplained empty screen;
- prove HD_AI write, authoritative readback, failure rollback, and downstream state;
- use the exact registered Topology camera identity;
- preserve existing Web page layout unless a minimal state/feedback correction is required.

Not permitted:

- broad Site Topology redesign;
- unrelated inventory refactor;
- tenant-specific KGF or Pukalakkatt logic.

### WEB-ALLOW-002 - Watchlist projection and profile counts

Permitted scope:

- ensure an accepted linked `watchlist_match` is durably projected to Watchlist;
- increment the correct registered person count;
- show the new match in Recent Matches;
- update an already-open Watchlist page within the agreed window;
- expose unresolved/missing projection as an observable reconciliation state;
- preserve duplicate idempotency and tenant isolation.

### WEB-ALLOW-003 - Watchlist page interaction

Permitted scope:

- selecting a person on the left filters the right-side Recent Matches to that person;
- clicking the row selects the person without opening Person Details;
- clicking the separate three-dot/kebab action opens Person Details;
- Person Details contains profile, edit, delete, person policy, and forensics actions;
- remove the duplicated full match-history list from Person Details;
- retain match details in the Watchlist Recent Matches area.

### WEB-ALLOW-004 - Watchlist policy clarity and recipient configuration

Permitted scope:

- clearly distinguish global Watchlist policy from per-person policy;
- replace ambiguous switches with explicit modes:
  - use Watchlist default;
  - use custom policy for this person;
  - disable this person’s Watchlist alerts;
- support clearly defined recipient inheritance/add/replace/mute behavior;
- permit per-person WhatsApp/email recipient configuration only through an owner-backed, typed, tenant-scoped contract;
- show recipient names/labels when configured;
- prove save, reload, policy projection, and alert resolution.

### WEB-ALLOW-005 - Alert taxonomy threshold semantics

Permitted scope:

- replace `Threshold thresholds` with `Severity thresholds` or `Severity bands`;
- explain that Watchlist face-match threshold and Alert severity thresholds are different concepts;
- document how Low, Medium, High, and Critical are assigned;
- make Critical explicit as policy/default/explicit severity when no Critical numerical band exists;
- expose an explicit notification severity rule such as `notifyOnSeverities` when required;
- preserve current Alert taxonomy records through backward-compatible migration.

### WEB-ALLOW-006 - Notification routing and delivery truth

Permitted scope:

- correctly resolve global, alert-type, Watchlist, and per-person recipients;
- preserve a recipient-label snapshot in delivery proof;
- show customer language such as:
  - Waiting to send;
  - Submitted to messaging service;
  - Delivered;
  - Read;
  - Will retry;
  - Could not be sent;
  - Test mode - no message sent;
- place provider names, internal IDs, raw statuses, and technical failure details in Support Details only;
- never present `aisensy-dry-run:*` as a real sent, accepted, delivered, or read WhatsApp message;
- never present provider HTTP acceptance as delivery/read without provider callback evidence;
- distinguish SMTP/AiSensy/Twilio technical details from user-facing channel names;
- prove provider callback authentication, tenant scope, idempotency, and replay safety when Delivered/Read are supported.

### WEB-ALLOW-007 - Alert detail customer wording and Topology labels

Permitted scope:

- show configured recipient labels instead of provider/channel internals;
- show configured camera/site/floor/zone names instead of raw IDs where Topology contains them;
- show a clear data-quality state when a name is absent;
- preserve evidence image/clip behavior;
- preserve Support Details for authorized administrators;
- correct score/threshold display so the user can see:
  - match score;
  - threshold applied at event time;
  - threshold source;
  - decision;
  - current profile threshold separately when it differs.

### WEB-ALLOW-008 - PWA installation discoverability

Permitted scope:

- restore a persistent Install Veyviz App entry in the account/profile menu and Web Settings;
- show explicit states:
  - Install app;
  - Already installed;
  - Install from browser menu;
  - Installation unavailable;
  - Update available;
- support small and large Web layouts.

### WEB-ALLOW-009 - Report delivery feedback

Permitted scope:

- Send Report returns a durable job/reference;
- show immediate queued feedback;
- show final success/failure status;
- notify the user when completed or failed;
- provide safe Retry when supported;
- preserve report owner authority and delivery outbox behavior.

### WEB-ALLOW-010 - Product-wide customer terminology on affected surfaces

Permitted scope:

- remove raw backend exceptions, internal provider names, internal statuses, developer phase labels, and technical IDs from ordinary operator surfaces touched by the allowlisted defects;
- retain technical details in authorized, expandable Support Details;
- do not perform a general visual redesign.

## 4.3 Shared backend corrections allowed for Web defects

A shared owner service may be changed only when the allowlisted Web defect cannot be correctly resolved at presentation level.

Requirements:

- owner service remains authoritative;
- change is tenant-scoped;
- change is backward-compatible;
- existing Web response shape is preserved or additively versioned;
- existing Mobile response shape is preserved or additively versioned;
- no direct owner-database access from Mobile Experience;
- Web regression tests are added;
- tenant-negative tests are added;
- change and rollback are documented.

Examples of allowed shared corrections:

- durable Alerts -> Watchlist projection;
- recipient label snapshots in delivery records;
- provider lifecycle callback state;
- Topology name enrichment;
- persisted match threshold/decision evidence;
- explicit severity notification policy;
- report delivery job status.

## 4.4 Web Change Request stop condition

Any proposed Web change outside WEB-ALLOW-001 through WEB-ALLOW-010 must stop and return a Web Change Request containing:

```text
proposed change
user problem
evidence
why the current working Web behavior must change
routes/components affected
backward-compatibility risk
security/tenant risk
tests
rollback
```

No out-of-scope Web change may be implemented without explicit approval.

---

# 5. Product architecture and owner boundaries

The shared backend is the Veyviz product backend, not a Web-only backend.

Owner authority:

- **Topology:** registered tenant/site/floor-agent/zone/camera identity and human-readable labels.
- **Alerts:** Alert records, taxonomy, severity, category, status, acknowledgement, and Alert evidence relationships.
- **Watchlist:** people, profiles, person policies, match projections, match decision evidence, and Watchlist policy.
- **Recordings:** recordings, thumbnails, playback, export, and recording relationships.
- **Analytics:** authoritative aggregates and supported sections.
- **LNPR/LPR:** vehicle visits, hits, history, triage, and vehicle Watchlist facts.
- **Live/signaling/media:** authorized stream descriptors, WHEP sessions, compatibility leases, media readiness, and session lifecycle.
- **Runtime Config:** operational stream policy.
- **Reports/delivery:** report jobs and report-delivery lifecycle.
- **API Gateway:** authenticated and authorized public boundary.
- **Mobile Experience/BFF:** tenant-safe, Mobile-specific composition only.
- **Native Mobile:** presentation, typed navigation, device lifecycle, playback lifecycle, and bounded private temporary media.

Required architecture:

```text
Authoritative owner services
  |-- existing Web routes --> existing Web application
  `-- Mobile Experience / BFF
        `-- versioned public Mobile API
              `-- native Mobile application
```

Mobile Experience may:

- authenticate and authorize;
- enforce tenant/site/role/camera scope;
- call owner services through approved contracts;
- compose records using canonical identities;
- return Mobile-specific names, capabilities, completeness, freshness, totals, and stable reason codes.

Mobile Experience must not:

- read an owner database directly;
- use Redis as a replacement for an owner contract;
- duplicate owner persistence;
- infer Watchlist truth from Alerts or LNPR;
- infer camera health from optional metadata;
- construct canonical camera IDs;
- expose raw storage or MediaMTX internals;
- change Web response shapes for Mobile convenience.

Native Mobile must not:

- infer business truth from `Record<string, unknown>`;
- construct canonical IDs;
- calculate authoritative totals from a loaded page;
- join records by display name;
- treat missing fields as zero;
- treat missing firmware/diagnostics/storage data as camera degradation;
- call owner services, databases, Redis, RTSP, MediaMTX, or storage objects directly.

---

# 6. Canonical identity and user-facing labels

Keep these values separate:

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
deliveryJobId
reportJobId
```

Rules:

1. The client never derives the canonical camera resource ID.
2. APIs and navigation use canonical identities.
3. Ordinary user interfaces use human-readable names.
4. Raw IDs appear only in authorized Support Details, audit, diagnostics, or integration configuration.
5. Do not use a raw ID as a friendly-name fallback.
6. When a label is absent, show `Unnamed camera` or `Location unavailable` and record a data-quality warning.
7. No KGF- or Pukalakkatt-specific identity logic is permitted.

---

# 7. Authentication decision - locked P0 architecture

The customer Mobile application must use:

```text
SYSTEM-BROWSER OIDC AUTHORIZATION CODE WITH PKCE S256
```

This decision is locked. Agents may not choose the native username/password flow for convenience.

Requirements:

- system browser or approved external authorization session;
- no embedded WebView;
- PKCE S256;
- cryptographically random state;
- OIDC nonce where applicable;
- exact redirect allowlist;
- no OAuth client secret in the APK;
- no Veyviz-native password form in the customer artifact;
- MFA/SSO/passkey/account recovery handled by the identity provider;
- OS-backed secure token/session storage;
- refresh-token rotation;
- superseded refresh-token rejection;
- session restoration;
- foreground revalidation;
- logout revocation and local purge;
- wrong-tenant rejection;
- offline-safe behavior;
- immediate server-side kill switch for the transitional route.

The legacy credential route may remain temporarily for internal migration only when:

- disabled by default;
- controlled independently by native-build and server-side flags;
- excluded from the customer-signed artifact;
- no passwords enter logs, telemetry, evidence, screenshots, fixtures, or artifacts;
- removal/disablement is proven before customer release.

The existing Web authentication flow must not be redesigned by this Mobile authentication work.

---

# 8. Integrity and tool policy

Permitted:

- maintained, pinned, licensed frameworks and libraries;
- repository-owned tools and scripts;
- compilers, package managers, CI, Android tools, Playwright, linters, security scanners;
- reading existing tests;
- adding behavioral, integration, tenant-negative, and physical-device tests;
- bounded subordinate-agent work with explicit file ownership and human accountability.

Prohibited:

- copying third-party core business, authentication, authorization, cryptography, tenant-isolation, or delivery logic without provenance, license review, security review, and tests;
- arbitrary remote scripts such as `curl | bash` or mutable unpinned binaries;
- sending source, credentials, customer data, tokens, screenshots, SDP, signed URLs, or private URLs to unapproved external tools;
- weakening or deleting tests solely to make a failing implementation pass;
- treating source-regex tests, mocks, screenshots, or fabricated data as runtime proof;
- broad generated-code overwrites without a reviewed diff and named DRI;
- an `anything that works` standard.

---

# 9. Selective replacement and salvage gate

Create:

```text
apps/mobile-next/
```

Use an internal side-by-side Android application ID or suffix so the replacement can be installed without overwriting the current package.

Do not adopt the production package ID until Checkback 3a is accepted.

Before implementation, classify every existing module as:

```text
REUSE
REUSE_WITH_CORRECTION
PORT_BEHIND_NEW_INTERFACE
REWRITE
RETIRE_OR_HIDE
```

The salvage manifest must contain:

```text
path
current purpose
owner/dependencies
security risk
tenant-isolation risk
current tests
runtime proof
salvage decision
reason
new owner
Web impact
migration plan
rollback plan
```

No central-shell or shared-contract implementation begins before Checkback 1 reviews the salvage manifest and file-ownership map.

Expected review direction:

### Likely reuse after verification

- versioned Mobile API transport;
- typed/generated contracts;
- tenant and permission guards;
- secure-storage primitives;
- private media proxy and bounded cache;
- Watchlist projection outbox;
- delivery outbox;
- owner-service contracts;
- build configuration and design tokens.

### Likely reuse with correction or behind a new interface

- WHEP peer primitive;
- compatibility lease primitive;
- session restoration;
- Alert evidence runtime;
- recording playback runtime;
- notification resolver;
- Analytics transport;
- camera identity resolver.

### Likely rewrite

- native mega-coordinator;
- cross-screen operational mega-state;
- field-guessing mappers;
- Live lifecycle orchestration;
- navigation based on labels/text searches;
- Camera Detail presentation;
- camera status presentation;
- Analytics workspace navigation;
- dead-control rendering;
- developer-facing user messages.

### Retire or hide unless owner-backed and proven

- full Camera Diagnostics;
- unsupported session management;
- unsupported Person Watchlist Analytics;
- unsupported LNPR export;
- disabled Reboot;
- disabled Copy Diagnostic ID;
- unsupported Audio;
- unsupported Snapshot capture;
- inert More menu;
- provider-specific/developer placeholders.

---

# 10. Component-to-contract implementation rule

Every visible screen element and action receives its own acceptance ID.

For each component, record:

```text
acceptance ID
screen/section
visible label/icon
user intent
native file/component
native state/mapper
public Mobile route
request schema
response field
Mobile Experience handler
owner service and route
persistence/read model
composition/calculation rule
filters
canonical identities
human-readable labels
permission
capability
freshness/completeness
loading state
empty state
partial state
denied state
wrong-tenant state
error state
retry/recovery
telemetry
decision: KEEP/FIX/HIDE
behavioral test
Android proof
```

A component is not `wired` merely because:

- a route exists;
- a callback exists;
- a prop exists;
- a component renders;
- a regex test passes;
- a service is healthy.

For every component, engineering must be able to state:

> This element exists because the user needs to accomplish X; it uses Mobile route Y; Mobile Experience obtains authoritative data from owner Z; it joins through these canonical identities; and test T proves the complete outcome.

If this sentence cannot be completed:

- FIX when an owner-backed contract exists;
- HIDE when no real contract or action exists.

---

# 11. Parallel execution tracks and exclusive ownership

## Track 0 - Release architecture, baseline, contracts, and integration

Responsibilities:

- exact Git baseline and ancestry;
- governing-file checksums;
- salvage manifest;
- component ledger;
- typed P0 DTOs;
- owner wiring;
- integration branch;
- completion ledger;
- conflict resolution.

Exclusive ownership:

- shared Mobile DTO contracts;
- central Mobile Experience composition interfaces;
- acceptance ledger and Checkback documents.

## Track 1 - Authentication and secure session

Responsibilities:

- system-browser OIDC/PKCE;
- redirect handling;
- secure storage;
- refresh rotation;
- session restoration;
- logout purge/revocation;
- tenant switch and wrong-tenant denial;
- migration flag and customer-build disablement.

Must not modify:

- Live lifecycle;
- Web authentication;
- Alert/Watchlist business logic.

## Track 2 - Native Live and media lifecycle

Responsibilities:

- instrumentation-first lifecycle RCA;
- common lifecycle coordinator;
- grid, Dashboard, and fullscreen session lifecycle;
- WHEP/lease recovery;
- stop/reconnect telemetry;
- Pukalakkatt then same-APK KGF physical proof.

Exclusive ownership:

- native Live lifecycle/coordinator;
- WHEP session orchestration;
- Live telemetry and state machine.

Must not change:

- Web Live;
- MediaMTX configuration;
- transcoder policy;
- tenant identity;
- authentication envelopes;
- backend services without separately proven evidence.

## Track 3 - Mobile Alerts, evidence, and Recordings

Responsibilities:

- Alert list thumbnails;
- Alert Detail still;
- Evidence Viewer still/clip;
- private media cache;
- exact Alert-to-recording relationship;
- exact camera/time-filtered Recordings;
- recording playback/export capability;
- wrong-tenant and expired-media states.

Exclusive ownership:

- Mobile Alert/evidence/recording presentation and adapters.

## Track 4 - Watchlist, delivery truth, and reports

Responsibilities:

- durable Watchlist projection;
- selected-person Recent Matches behavior;
- global/person policy precedence;
- person recipient modes;
- match score/threshold-at-event integrity;
- notification severity routing;
- recipient label snapshots;
- provider callback lifecycle;
- dry-run truth;
- report job/delivery feedback.

Exclusive ownership:

- Watchlist owner logic;
- delivery/report owner logic;
- corresponding typed contracts.

## Track 5 - Native shell, Dashboard, Camera, Analytics, LNPR, Notifications, Settings

Responsibilities:

- `apps/mobile-next/` shell;
- typed navigation;
- site/tenant selection;
- Camera Detail;
- Dashboard actions and totals;
- Analytics workspace/sections;
- LNPR filter sheet;
- Notifications;
- capability-driven Settings;
- human-readable labels and user-safe language.

Exclusive ownership:

- new shell coordinator and central native navigation.

## Track 6 - Protected Web allowlist corrections

Responsibilities:

- only WEB-ALLOW-001 through WEB-ALLOW-010;
- rendered Web regression;
- PWA states;
- Watchlist page behavior;
- Web Cameras/HD_AI;
- delivery/report wording;
- affected customer-language cleanup.

Exclusive ownership:

- `apps/web/**` changes.

Any out-of-scope Web proposal triggers the Web Change Request stop condition.

## Track 7 - QA, security, physical-device evidence, release, and rollback

Responsibilities:

- test matrix;
- tenant-negative matrix;
- physical-device evidence;
- source-to-APK provenance;
- artifact hashes/signing identity;
- Web staging/read-only production tests;
- rollback rehearsal;
- customer signing readiness;
- Checkback verdicts.

Exclusive ownership:

- final evidence pack;
- release manifests and rollback records.

## Central file ownership

One owner only for each central area:

```text
apps/mobile-next central coordinator/navigation -> Track 5
shared Mobile DTO contracts -> Track 0
Mobile Experience central composition -> Track 0
Live lifecycle/media coordinator -> Track 2
Mobile Alerts/evidence/recordings -> Track 3
Watchlist/delivery/report owner code -> Track 4
apps/web/** -> Track 6
release/Helm evidence and rollout records -> Track 7
```

Other tracks submit schemas, adapters, or components through reviewed commits. They do not concurrently edit central files.

---

# 12. Detailed implementation requirements

## 12.1 Live lifecycle - instrumentation before correction

Do not apply another speculative foreground-recovery patch.

Execution order:

```text
instrumentation-only commit
-> reproduce on Pukalakkatt
-> classify exact failing transition
-> implement one evidence-backed correction
-> repeated Pukalakkatt proof
-> request manual KGF login
-> prove same exact APK on KGF
```

Required state model:

```text
idle
requesting
connecting
playing
recovering
paused
offline
unavailable
```

Required event families:

- Android Activity lifecycle;
- React Native AppState/focus;
- visible-camera recomputation;
- shutdown start/completion;
- peer/lease release;
- descriptor request/result;
- WHEP negotiation;
- remote track;
- first frame;
- recovery generation;
- stop/reconnect reason.

Required stop reasons include:

```text
user_closed
route_changed
offscreen
preview_budget_evicted
app_backgrounded
peer_disconnected
peer_failed
lease_renewal_failed
stream_token_expired
descriptor_expired
first_frame_timeout
network_unavailable
camera_source_unavailable
session_superseded
permission_denied
terminal_contract_error
```

Rules:

- offscreen/budget eviction is Paused, not camera failure;
- foreground recovery waits for prior shutdown completion;
- read current state from stable coordinator state/refs, not stale render closures;
- duplicate lifecycle signals are deduplicated by epoch/generation;
- late callbacks from old generations cannot stop a new session;
- fresh descriptors/credentials/sessions are obtained on recovery;
- `Connecting` is shown only after a real attempt starts;
- `Live` is shown only after renderable media/first-frame proof;
- manual route re-entry and automatic recovery use the same restart command;
- no tenant-specific correction;
- no second media stack.

Physical acceptance per exact APK:

Pukalakkatt:

- initial first frame within target;
- 10 Home/resume cycles;
- 5 lock/unlock cycles;
- 5 Recents/return cycles;
- Wi-Fi interruption/recovery;
- 30-minute foreground playback;
- Dashboard, grid, fullscreen;
- no false offscreen;
- no manual tab workaround.

After Pukalakkatt passes, request:

```text
Pukalakkatt lifecycle gate passed on commit <commit> and APK <hash>. Please switch the Galaxy F22 to the approved KGF account and reply: logged in to KGF.
```

KGF uses the same installed APK without rebuilding and repeats the same lifecycle matrix for its authorized five-camera environment.

## 12.2 Camera state semantics

Return independent fields:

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

- missing firmware never means degraded;
- missing diagnostics never means degraded;
- missing storage data never means degraded;
- unknown means `Status unavailable`;
- successful playback means Live even when inventory health is unknown;
- playback failure says `Live view could not be started`;
- a real degraded state requires an authoritative reason.

Camera Detail customer surface:

- camera name;
- site/floor/zone names;
- current Live availability;
- one Open Live action;
- Recent Alerts;
- exact Recordings;
- small real Camera Health summary.

Hide ordinary Technical Specs and full Diagnostics unless an owner-backed contract is proven.

## 12.3 Mobile Alert media

Alert list:

- authenticated thumbnail when still exists;
- no blank fake media rectangle;
- distinguish loading, no evidence, unavailable, denied, expired, wrong tenant, and available;
- bounded private cache;
- cancel work on tenant/session change.

Alert Detail:

- show the still automatically;
- do not require Review Evidence just to see the main image;
- show precise evidence capability.

Evidence Viewer:

- still when available;
- Play Video only with clip;
- prove one real clip;
- use accurate actions:
  - Save Snapshot;
  - Download Video Clip;
  - Share Evidence;
  - Open Live;
  - Open Related Recording;
- remove decorative/disabled bell and unsupported controls.

`Capture Sequence` is shown only for actual timestamped captured images. Textual events become `Event Timeline`.

## 12.4 Recordings

All filtering must be server-side and typed:

```text
cameraResourceId
siteId
from
to
recordingId
page
limit
```

Priority from Alert:

1. explicit recording reference;
2. explicit evidence relationship;
3. exact canonical camera plus bounded Alert time window.

Do not search by camera display name or filter only the currently loaded page.

The production Recordings 500 is a separate defect with a read-only RCA until deployment is authorized.

## 12.5 Watchlist projection and UI

Projection:

- accepted linked match creates a durable event;
- Watchlist consumes idempotently on tenantId + alertId;
- transient failure retries;
- exhausted retry is observable;
- missing/invalid person ID is not silently dropped;
- wrong-tenant person is rejected without disclosure;
- reconciliation is dry-run first.

Web interaction:

- row click selects person;
- right-side Recent Matches filters to selected person;
- separate three-dot action opens Person Details;
- Person Details does not duplicate all match entries;
- opened page refreshes after new persisted match.

## 12.6 Watchlist score and threshold integrity

Persist for each match:

```text
matchScore
scoreScale
thresholdApplied
thresholdSource
profileRevision
matcherVersion
decision
matchedAt
```

Rules:

- score and threshold use a declared consistent scale;
- event-time threshold is immutable evidence;
- current profile threshold is displayed separately when changed;
- a score below the applied threshold cannot be shown as a confirmed match unless a documented review-band decision exists;
- boundary, scale-mismatch, historical-profile, and wrong-person tests are required.

## 12.7 Global and per-person Watchlist policy

Expose explicit policy modes:

```text
inherit Watchlist default
custom person policy
disable person alerts
```

Define recipient behavior:

```text
inherit
add
replace
mute
```

Do not use an ambiguous empty notifications object.

Record in Alert resolution evidence:

```text
policy source
policy revision
scope result
schedule result
severity rule
recipient source
suppression reason when applicable
```

## 12.8 Alert taxonomy and notification severity

Rename `Threshold thresholds` to `Severity thresholds` or `Severity bands`.

Explain:

- Watchlist similarity threshold decides whether a face qualifies as a match;
- Alert severity thresholds classify an accepted event;
- Critical is explicit policy/default/explicit severity unless a Critical numerical band is added.

Introduce a backward-compatible explicit notification severity rule when required:

```text
notifyOnSeverities: [low, medium, high, critical]
```

Prove the per-severity routing matrix.

## 12.9 Notification delivery truth

Primary customer statuses:

```text
Waiting to send
Sending
Submitted to messaging service
Delivered
Read
Will retry
Could not be sent
Test mode - no message sent
```

Rules:

- `aisensy-dry-run:*` is test-only and never shown as real sent/accepted/delivered/read;
- provider HTTP success is `Submitted`, not Delivered;
- Delivered and Read require authenticated provider callback evidence;
- show recipient label snapshot when present;
- fallback to safe masked contact when no label exists;
- show `WhatsApp` or `Email`, not AiSensy/Twilio/SMTP, on the primary surface;
- raw provider, job ID, provider ID, retry state, and technical failure belong in Support Details;
- provider callback is tenant-scoped, authenticated, idempotent, and replay-safe.

## 12.10 Reports

Send Report must:

- create/return a job ID;
- show immediate queued feedback;
- expose status after reload;
- notify on success/failure;
- offer Retry when safe;
- distinguish submitted/delivered when evidence supports it;
- preserve report owner and delivery outbox authority.

## 12.11 Dashboard and counters

Return separately:

```text
full total
recent rows returned
rows displayed
```

Dashboard actions:

- Online Cameras -> Live filtered to online cameras;
- Needs Attention -> owner-defined camera-health/attention view, not Alerts unless the metric is explicitly Alert-derived;
- Incidents -> Alerts filtered to active incidents.

Severity facets remain visible while one severity is selected. The selected facet is visually clear.

Do not label a truncated list length as the total.

## 12.12 Analytics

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

- Dashboard remains selected in bottom navigation throughout Analytics;
- 24h/7d/30d is an independent time selector;
- preserve site and window when switching sections;
- hide unsupported sections;
- supported but temporarily unavailable sections show Retry;
- no false zero, Pending, or inert actions;
- separate Person Watchlist Hits from Vehicle Watchlist Hits and Suspicious Alerts.

## 12.13 LNPR

Phone layout:

- Search;
- one Filter button with active count;
- one Sort action;
- applied chips only when active.

Move All Visits/Watchlist/Restricted/Logged, site, floor, zone, camera, time, status, and sort into the fly-in/bottom sheet.

Do not keep duplicated permanent filter controls.

## 12.14 Fullscreen Live controls

Render only real capabilities.

- SD-only -> non-interactive SD badge;
- quality selector only with multiple real qualities;
- Snapshot only after secure capture/storage exists;
- Recordings uses exact canonical camera filter;
- hide Audio when no audio is delivered;
- show More only with at least two real actions;
- every icon has visible human-readable text;
- hide unsupported actions rather than greying them permanently.

## 12.15 Settings and unsupported features

Hide or remove:

- full Diagnostics without owner API;
- unavailable Reboot;
- unavailable Copy Diagnostic ID;
- unsupported session management;
- unsupported MFA/password/biometric actions;
- unsupported user management;
- unsupported audit log;
- unsupported Person Watchlist Analytics;
- unsupported LNPR export;
- push-device settings without configured provider capability;
- developer placeholders and raw internal errors.

## 12.16 PWA

Persistent installation entry in account/profile and Web Settings.

Prove:

- eligible desktop;
- eligible Android browser;
- dismissed prompt;
- already installed;
- unsupported browser;
- update available;
- small viewport.

## 12.17 Product language

Ordinary customer surfaces must not show:

```text
authoritative owner
bounded result
contract unavailable
diagnostics authority
Phase 2
Pending
permission-checked action
raw backend error code
raw exception
smtp
aisensy
twilio
retry_dead
raw canonical IDs
```

Use customer language. Keep technical detail in authorized Support Details.

---

# 13. Mandatory acceptance ledger

Maintain every gate below as:

```text
PASS | FAIL | BLOCKED | NOT_RUN
```

Each row requires:

```text
gate ID
DRI
source commit
automated test
integration test
physical-device proof
Web proof where applicable
production proof where applicable
evidence reference
blocker
next bounded action
```

Mandatory gates:

```text
LIVE-LIFECYCLE-001
WEB-CAMERAS-001
WATCHLIST-PROJECTION-001
WATCHLIST-UI-001
WATCHLIST-DETAILS-001
WATCHLIST-POLICY-001
WATCHLIST-RECIPIENTS-001
WATCHLIST-SCORE-001
ALERT-TAXONOMY-001
NOTIFY-SEVERITY-001
DELIVERY-TRUTH-001
DELIVERY-LABEL-001
DELIVERY-EMAIL-001
DELIVERY-CALLBACK-001
REPORT-DELIVERY-001
TOPOLOGY-LABELS-001
PWA-001
MOBILE-ALERT-MEDIA-001
MOBILE-CAMERA-STATUS-001
MOBILE-NAV-001
MOBILE-COUNTERS-001
MOBILE-ANALYTICS-001
MOBILE-LNPR-001
MOBILE-FULLSCREEN-001
LANGUAGE-001
AUTH-001
ANDROID-SIGNING-001
```

Do not remove a gate because the feature has source code. Close it only with the required evidence or explicitly hide/defer it with approved customer impact.

---

# 14. Test and evidence strategy

## 14.1 Development tests

For every vertical slice:

```text
typed contract test
component/render behavior test
failure/state test
tenant-negative test
focused integration test
focused physical-device journey where applicable
```

Do not run every broad suite after every edit.

Do not weaken tests to accept the implementation.

Record inherited failures as:

```text
BASELINE-###
```

## 14.2 Full pre-RC gates

Before Checkback 3a:

- full Mobile typecheck;
- full Mobile contract tests;
- full native behavior/render tests;
- Mobile Experience build/tests;
- API Gateway build/tests;
- affected owner-service build/tests;
- domain-boundary gate;
- tenant-isolation gate;
- Web regression;
- Android RC build;
- physical KGF/Pukalakkatt journey matrix;
- rollback rehearsal.

## 14.3 Web test safety

Mutating Web tests must run only in local or approved staging.

Production Web tests are read-only unless an explicit, separately approved canary exists.

Do not let a Playwright suite on `app.veyviz.com`:

- change HD_AI;
- edit Watchlist policy;
- add/delete a person;
- acknowledge/create an Alert;
- send a report;
- change Settings;
- mutate recipients;
- modify tenant data.

Every production-safe test must be tagged/read-reviewed as read-only.

## 14.4 Physical-device evidence

Primary device:

```text
Samsung Galaxy F22
Model: SM-E225F
Android: 13
```

Every proof records:

```text
source commit
versionName/versionCode
APK SHA-256
signing certificate SHA-256
install method
installed package version
tenant
site
role
acceptance ID
expected result
actual result
timestamp
log/screenshot/video reference
```

Debug-signed APKs are internal evidence only.

The same exact APK must be used for Pukalakkatt and KGF proof.

---

# 15. One-time operator inputs

Request these once and never request secrets in chat:

1. Pukalakkatt Mobile test identity and role, entered manually.
2. KGF Mobile test identity and role, entered manually after the Pukalakkatt Live gate passes.
3. Web admin and viewer test identities.
4. Galaxy F22 ADB authorization.
5. Approved Watchlist canary person and camera.
6. Safe Alert with still evidence.
7. Safe Alert with clip evidence.
8. Safe Alert with direct recording relationship.
9. Approved notification recipient labels and safe canary contacts.
10. Provider callback configuration/canary approval where required.
11. Approval for production Watchlist canary.
12. Separate approval for reconciliation apply.
13. Approved Android long-lived release-signing channel.
14. Confirmation that iOS remains excluded.

No credential, token, provider secret, password, or private URL may be placed in source, chat, ADB command history, logs, screenshots, evidence, or fixtures.

---

# 16. Checkbacks and authorization boundaries

## Checkback 0 - Baseline and governing inputs

Return:

- exact full SHAs and ancestry;
- clean worktree/branch;
- governing-file presence/checksums;
- path-level diff summary;
- existing evidence inventory;
- operator-input list;
- no source implementation.

## Checkback 1 - Salvage, contracts, architecture, ownership

Return:

- path-level salvage manifest;
- corrected component ledger;
- typed P0 DTO proposal;
- owner route/wiring map;
- OIDC/PKCE sequence and threat model;
- transitional auth-disablement plan;
- exclusive file ownership;
- baseline tests and inherited failures;
- Web allowlist mapping;
- out-of-scope Web changes: none or Web Change Requests.

Shared-contract and central-shell implementation begins only after Checkback 1 is accepted.

## Checkback 2 - Parallel source completion

For every track return:

- commits;
- files;
- contracts;
- components/screens;
- scenario tests;
- tenant-negative tests;
- Web impact;
- unresolved defects;
- no deployment.

## Checkback 3a - Integrated Android release candidate

Return:

- integrated source commit;
- full build/test results;
- exact APK hash/signing certificate;
- installed Galaxy version;
- Pukalakkatt proof;
- same-APK KGF proof;
- Live lifecycle proof;
- Watchlist projection/UI/policy/score proof;
- notification delivery truth proof;
- Alert still/clip proof;
- Recordings exact-filter proof;
- Camera status proof;
- Dashboard/counter/Analytics/LNPR proof;
- Web allowlist regression proof;
- PKCE/auth proof;
- tenant-negative matrix;
- rollback rehearsal;
- every remaining limitation.

Permitted verdicts:

```text
NOT_READY
READY_FOR_CONTROLLED_PRODUCTION_CANARY
```

## Checkback 4 - Controlled production canary

Only after explicit authorization:

- exact affected images only;
- immutable signed digests;
- provenance/SBOM;
- Terraform plan review only;
- digest-pinned Helm rendering;
- pre-release revision/rollback;
- approved canaries;
- post-deploy P0 proof;
- immediate rollback on failure.

Permitted verdicts:

```text
NOT_READY
READY_FOR_CUSTOMER_RELEASE
```

## Checkback 5 - Customer release

Return:

- final source commit;
- final image digests;
- customer-signed APK/AAB;
- versionName/versionCode;
- APK/AAB SHA-256;
- signing identity;
- clean-install proof;
- upgrade proof;
- support handoff;
- rollback artifacts;
- customer-visible limitations.

---

# 17. Production prohibitions before Checkback 3a

Do not perform:

- Helm deployment;
- Terraform apply;
- direct `kubectl` mutation;
- secret payload change;
- DNS or traffic change;
- Web deployment;
- Mobile Experience production rollout;
- production Watchlist canary;
- reconciliation apply;
- production Alert/report mutation;
- provider production canary;
- customer signing/distribution;
- Store submission.

Read-only production diagnosis may be performed only with redacted evidence and no mutation.

---

# 18. Stop conditions

Stop the affected track and report when:

- a Mobile requirement needs a breaking Web response change;
- a proposed Web change is outside WEB-ALLOW-001 through WEB-ALLOW-010;
- Mobile Experience would read an owner database directly;
- a relationship would be joined by display name;
- canonical identity is ambiguous;
- zero cannot be distinguished from unknown;
- no owner exists for a displayed fact/action;
- no permission exists for an action;
- a permanently disabled control is proposed;
- a raw ID is proposed as the normal label;
- a raw private URL/token would reach Mobile/Web;
- a cross-tenant negative test is absent;
- a production mutation lacks rollback;
- Terraform proposes unrelated destruction;
- tenant-specific logic is proposed;
- a source-regex test is presented as runtime proof;
- a native UI change is claimed live without a new native build;
- provider submission is presented as Delivered/Read without callback evidence;
- a below-threshold Watchlist score is presented as a confirmed match without recorded decision logic;
- a production Playwright test is mutating and not explicitly approved.

---

# 19. Required final team response format

Every Checkback response must contain:

1. **Verdict**
2. **Exact baseline/artifact identity**
3. **Updated acceptance ledger**
4. **Track-by-track commits and ownership**
5. **Issue-by-issue RCA table**
6. **Contract and owner wiring changes**
7. **Automated tests by scenario**
8. **Integration/runtime tests by scenario**
9. **Physical-device evidence**
10. **Web allowlist changes and regression proof**
11. **Tenant-negative proof**
12. **Security/privacy proof**
13. **Production/deployment impact**
14. **Rollback**
15. **Remaining blockers and next bounded action**

Do not conclude with:

```text
implemented
tests passed
APK built
services healthy
pods 1/1
Helm deployed
```

Use only the permitted verdict for the active Checkback.

---

# 20. Definition of done

The Veyviz customer-release stabilization is complete only when:

- every customer-visible Mobile control has a component acceptance ID;
- every rendered action is real, authorized, owner-backed, and tested;
- unsupported controls are absent;
- the native client uses typed Mobile contracts without field guessing;
- no canonical identity is constructed by the client;
- ordinary surfaces show human names, not raw IDs;
- missing metadata does not create false degradation;
- Pukalakkatt and KGF pass the same-APK Mobile journey matrix;
- Live grid/fullscreen/background/network recovery passes;
- Watchlist projection, selected-person Recent Matches, policy precedence, and match threshold evidence pass;
- WhatsApp/email/report delivery wording reflects real evidence, including dry-run versus submitted/delivered/read;
- Alert thumbnails/stills/clips pass;
- Recordings filters and relationships are server-authoritative;
- Dashboard counters and actions are correct;
- Analytics navigation and capability behavior pass;
- LNPR phone filtering is usable;
- PWA installation is discoverable;
- Web changes are limited to the allowlist and all working Web journeys regress successfully;
- OIDC/PKCE, session restoration, refresh rotation, logout, tenant switch, and wrong-tenant negatives pass;
- Checkback 3a passes;
- controlled production canary is separately authorized and passes;
- the final artifact is customer-signed;
- clean install, upgrade, rollback, and support handoff are complete.

Until all applicable P0 gates are passed or an unsupported feature is explicitly hidden with approved limitation, the only valid product verdict is:

```text
NOT_READY
```

---

# Launch instruction

Launch the teamwork system for:

```text
CHECKBACK 0 AND CHECKBACK 1 ONLY
```

Do not launch source implementation, central-shell changes, shared-contract changes, production actions, or broad Web work until Checkback 1 is reviewed and accepted.
