# Veyviz Recordings — revised UI, storage and playback plan

**Revision 3 · 8 November 2026**  
**Status:** source-reviewed implementation handoff. No application code, deployment, storage policy or footage was changed. No application, browser, native, camera or provider tests were run.

## 1. Decisions and scope

This revision incorporates the latest user correction and supersedes revision 2 where they differ. It preserves the existing programme and changes the following requirements:

1. **AI boxes over the video are not required.** Use the authorized alert/type, event description, time and timeline marker. Remove overlay implementation and geometry proof from the required task queue. The alert catalog and event correlation remain with their existing owners.
2. **Keep deletion and tenant purge available through explicit IAM permissions, with no automatic/default grants to any user or role, including admin.** An authorized IAM role manager may deliberately grant the applicable permission when needed; the corresponding scoped action must then work. This replaces revision 2's blanket ban on human/admin deletion. Automated retention continues independently. Holds and actual provider restrictions remain enforceable.
3. **Browsing is thumbnails only.** Selection and deep-link navigation may open details, but do not start video. An explicit Play request starts media delivery. No video prefetch, historical reader, decoder, Live lease or peer allocation is permitted as a side effect of browsing.
4. **Do not display storage consumption.** Remove usage/capacity/quota widgets and related new reporting work from this Recordings scope. Keep internal metadata required for media correctness and resource limits.
5. **Ensure direct NVR/DVR historical streaming is supported by the application design and gated by the actual connector capability.** The connector repository is `accumenbridge/connector_linux_bundle`; client/Pi connector updates and field qualification are a separately coordinated boundary.
6. **Run this work in a separate Codex thread and isolated worktree.** Preserve the current ZIP, its running tasks, original operational ledger, release lease, earlier alert-policy correction and completed work. The existing coordinator remains the integration authority.

The desired historical edge/recorder playback path is direct WebRTC where possible, with TURN relay when a direct connection cannot be established. Actual support must be implemented and proved; existing Live P2P is not sufficient evidence.

**One product choice remains open:** for cloud-stored recordings in the redesigned UI, should the existing authenticated HTTP playback remain an allowed transport, or must those recordings also use an on-demand media peer over WebRTC/TURN? Preserve existing HTTP consumers either way. Prepare shared contracts and other work now; hold only the undecided new-UI cloud transport binding/activation. Never silently substitute HTTP or a cloud Live source when a source/session is declared peer-only.

This is a Recordings workstream, primarily under E1, with explicit integration boundaries to Alerts, Forensics, Live, native, tenant lifecycle and final acceptance. It does not restart or replace the full 28-pack programme. The supplied Web design remains a visual and interaction reference, not a drop-in implementation.

## 2. Exact repository and execution identity

| Item | Binding |
|---|---|
| Repository | `https://github.com/accumenbridge/veyviz-mobile-app-v2` |
| Existing receiving branch | `codex/veyviz-handoff-20261108` |
| Immutable reviewed reference | `b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16` |
| Published branch observed during this review | Resolved to that same SHA; an active Codex checkout can contain newer committed or uncommitted work. |
| Proposed new work branch | `codex/recordings-ui-storage-playback-20261108` — a requested name, not a branch created by this study. |
| Actual implementation base | The current coordinator-approved integration SHA, recorded before branch writes. Do not blindly branch from the older reviewed SHA or reset the active worktree. |
| Product target, when integrated and authorized | `veyviz-staging`, under the existing sole release owner. The new thread has no independent deployment authority. |
| Connector repository | `https://github.com/accumenbridge/connector_linux_bundle` |
| Connector reviewed branch/SHA | `main` at `d181687b6277720b4eef8ece08acde0be97bb0a7`; this is repository source, not the installed client build. |
| Proposed connector work branch, if source changes are assigned | `codex/recordings-historical-playback-20261108`, in a separate connector checkout under the same coordinator and lane limit. Not created by this review. |
| Skill | Application repository `.agents/skills/agent-orchestrator/SKILL.md`, with current root instructions and programme controls; also read applicable connector-checkout instructions. |

The original engineering ZIP remains unchanged: `Veyviz_Engineering_Handoff_20261108.zip`, SHA-256 `abc93e732c0b93f04fe7b563829b9e75d0306c5fb1c62bed90b16ecd420d6c6c`. This revision updates the supplementary plan and its separate-thread prompt. It does not change either repository, the active ZIP run or a client connector installation.

Read the current `AGENTS.md`, `context/PROJECT.md`, `context/CURRENT_TASK.md`, `context/RUNBOOK.md`, relevant `context/DECISIONS.md`, `docs/veyviz-packs/controls/RUN.md` and `ACCEPTANCE.md`. Resolve the actual operational ledger and reservations; GitHub documents are not proof of the live thread's latest state. Reuse relevant existing receipts only for their actual source/configuration/assertion. [S15]

The UI inputs are `veyviz_recordings_ui_nvr_timeline (2).tsx` and `veyviz_recordings_engineering_integration_reference.md`. The latter is only a 70-line excerpt, not a complete implemented backend specification. The prior TSX contains sample data, simulated playback, local status/deletion and toast-only export. Preserve its useful layout; replace those demonstrations with actual owners and media state. [U1], [U2]

## 3. Current product: what is established in source

| Question | Evidence from the reviewed code | Consequence |
|---|---|---|
| Where are retained objects stored? | Recordings, Alerts and Gateway each contain concrete `@google-cloud/storage` code. Gateway performs actual private reads and Forensics upload verification. | The inspected path is GCS. Do not claim current plug-and-play S3, Backblaze, NAS or SSD support. [S8], [S16], [S17] |
| Is storage modular? | There are useful owner/service boundaries, but provider assumptions remain across reads, writes, URLs, export jobs and thumbnails. | Extract narrow provider ports at all actual I/O seams. Changing only Recordings' storage class is insufficient. |
| How do current recordings play? | Web uses a protected clip URL in a real HTML video element; native uses an authenticated HTTPS clip source. | Preserve working permission, range, retry and native contracts. Historical WebRTC is new work. [S1], [S14] |
| Does P2P/TURN exist anywhere? | The Web Live player attempts a connector peer, also races a cloud WHEP path, and configures authenticated TURN/STUN. | Reuse the authority and lifecycle where suitable. Do not reuse Live selection policy unchanged for historical peer-only playback. [S18], [S19], [S20] |
| Does Live prove past-footage playback? | The inspected application Live API and connector `viewer_peer.py` are Live/camera oriented. No historical time-range/seek/pause interface was established in that connector path. | Prepare the application contract and capability gate; record the necessary connector update and device proof separately. [C1], [C2] |
| Are thumbnails passive? | Current thumbnail lookup can generate a missing thumbnail by reading source video and running a decoder. | Add/use a cached-only browsing path. A visible image card must not trigger hidden video work. [S7] |
| Can administrators delete now? | A public Recording DELETE route already requires `recording.files.delete` and admin role; a separate tenant-purge route exists. Default grants and bypass behavior need revision. | Keep the actions functional after explicit assignment; deny them by default, including for admin. [S21], [S22] |
| Is there already one complete recording retention system? | Export expiry and Forensics retention bindings exist; no general Recording retain-until/hold scheduler was established in the inspected model/path. | Preserve those existing guarantees; do not describe them as proof of universal footage retention. [S5], [S10], [S23], [S24] |
| Are all recordings/events listed completely? | The current hook discards pagination metadata; the page filters loaded data; Alerts separately owns alert clips. | Fix complete scoped retrieval and source composition before claiming complete results. [S2], [S3], [S4], [S6] |

These are source findings. No deployed bucket configuration, TURN availability, recorder firmware or current installed behavior was verified in this study.

## 4. Operator experience

### Browse and select

Keep the existing application shell, Configure First behavior, global site selection, canonical camera hierarchy, access gates, translations and deep links. Offer camera groups or a flat grid, search, explicit time range and source-supported kind/event filters. Keep authorized cameras with no footage navigable.

Load scoped metadata and existing still thumbnails only. No video element with a source/preload, no clip fetch, no background video generation, no historical reader, peer offer, WHEP request or SD/HD lease starts on page load, scroll, hover, selection or deep-link entry. Missing thumbnails show a placeholder. If thumbnail creation is needed, ingest/background derivation is a separately owned bounded job, not a side effect of an operator browsing.

Show truthful camera/time, kind or unknown, availability and related event information the user may view. Do not expose bucket names, local paths, raw recorder URLs, credentials, fake FPS, sample confidence or invented model names. Distinguish incomplete results, unavailable sources, missing media and genuinely empty history.

### Explicit Play

Play rechecks tenant, camera, source, time-range and current permission. It opens the permitted transport for that source/session and shows loading until an actual historical frame is decoded. Player time comes from media position and source time mapping, not a timer. Pause, seek, speed and fullscreen are shown only where actually supported. A timeline may traverse several files and gaps; it must not invent a continuous 24-hour file.

Selection can show the still image and event details without starting video. Play/pause and network reconnect within an explicitly started session are separate from silently restoring playback on a later visit. Close/back, source switch, scope change, logout, expiry, revocation and error release resources. A server lease/timeout must recover abandoned sessions after a tab/device crash.

### Event details and actions

Use existing alert-type names, descriptions, effective severity, occurrence time and owner IDs. Different authorized custom alert types work through the existing catalog; no special hardcoded suspicious-activity or camera-offline pipeline is introduced by the video page. Keep an event occurrence ID separate from an incident ID used for shared triage status. Do not count one event twice merely because it has a marker in continuous footage and a retained event clip.

Opening a recording does not create an alert, acknowledge it, change criticality or trigger WhatsApp. Existing authorized alert actions remain with Alerts and require server readback. Preserve the separate alert follow-up correction unchanged, including its blank/zero timing interpretation. It does not define storage TTL.

No AI box overlay is required. Whole-clip download, selected-interval export and optional Live viewing use their actual source owner and capability. The Delete action is absent for actors without its explicit effective permission, including default admins. A deliberately authorized actor receives the confirmed-action flow and truthful outcome. Storage consumption is not shown.

## 5. Explicit-permission deletion and independent retention

### 5.1 Keep the capability, remove automatic authority

The canonical `recording.files.delete` permission and Recording DELETE route already exist. Keep that permission available in IAM and assignable through the existing authorized role-management workflow. Admin status alone is insufficient. No default, bootstrap, profile-derived or repaired role should acquire this sensitive action automatically. A role manager with the actual existing role-write authority can deliberately add it to an eligible role, including admin. Do not introduce a blanket server denial that remains after the permission is granted. [S21]

Audit the entire effective-permission path: permission catalog, capability/entitlement allowance, default role derivation, Helm/bootstrap/repair seeds, inherited roles, legacy aliases, wildcards, cached permissions and admin bypasses. **Keep assignability separate from automatic grants:** a permission must not disappear from the allowed catalog simply to stop it being assigned by default. A wildcard/admin bypass must not silently satisfy an explicit-only deletion requirement.

**Verified IAM findings at the reviewed application SHA:**

- `recording.files.delete` is already canonical. The Recording capability pack includes it, and `tenant-role-bootstrap.service.ts` derives `prod.admin` from those permissions. Legacy Helm bootstrap also expands the tenant catalog and includes this action in its fallback list. Changing the UI or just one seed is insufficient. [S28], [S29], [S30], [S31]
- `permissions.guard.ts` has an early admin admission when `IAM_ADMIN_PERMISSION_BYPASS=true`. This is a conditional code path, not a claim that the setting is active in the running environment. Explicit-only deletion/purge must be excluded from it. Current inspected checks use exact membership; no runtime wildcard matcher was established. All-catalog/default expansions must still exclude these sensitive actions. [S32]
- Legacy `recording.delete` aliases to the canonical action. Preserve deliberate authorized grants through a reviewed canonical migration, while removing accidental default authority. The Gateway also combines token and bound permissions; stale token claims must not retain sensitive access after revoke/default cleanup. [S32], [S33]
- The existing role-edit API uses admin plus `iam.roles.write`; the Web IAM page edits permission IDs. `prod.admin` manual edits disown automatic entitlement revision, so preserve that positive path instead of creating another role editor. [S34], [S35], [S36]

**Implementation direction:** retain the canonical and assignable action; define a shared explicit-only/default-exclusion policy used by capability-derived defaults, legacy Helm/all-catalog expansion, fallback seeds and repair. Update `capabilityGrantFingerprint` to include this effective policy so already managed defaults reconcile; merely changing a filter while retaining the same repair identity is insufficient. Materialize the catalog independently of default grants so the permission remains visible/assignable in a fresh environment. Do not introduce a permission ceiling change that prevents a deliberate role grant from working. [S29], [S30]


Reconcile existing roles with provenance. Remove automatically supplied authority through the reviewed migration; do not indiscriminately wipe deliberately approved custom grants or unrelated IAM settings. Record the exact default-grant delta before applying it. Role management remains governed by existing IAM authority; ordinary admin status must not create a new uncontrolled role-editor bypass.

The UI and server must agree. Without the explicit action permission, hide the destructive control and deny direct API/old-client attempts. With a deliberately assigned permission and valid tenant/camera/action scope, show the existing confirmation and perform the real action. Revoking the permission must affect subsequent authorization, including queued actions before their irreversible execution boundary. Existing cached access must be invalidated or bounded by the actual IAM revision/revalidation contract. Preserve current tenant/camera scope and existing actor prerequisites rather than granting cross-tenant destruction.

### 5.2 Keep tenant purge as a distinct destructive action

The existing tenant purge remains a permitted capability when deliberately granted. Preserve its existing second-person approval, action-bound assertion, tenant ownership, audit and recovery. Nonphysical account/offboarding actions must not accidentally grant physical purge. Conversely, the new permission must be carried through every required catalog, role editor, Gateway and owner assertion check so a permitted purge actually works. [S22], [S26]

Current source uses `platform.tenants.delete` for both offboarding request and purge, and the operator default list includes it. **Use a separate proposed canonical `platform.tenants.purge` action for physical purge**, unless the reconciled current checkout already provides an equivalent canonical action. Keep nonphysical offboarding's existing permission unchanged. The proposed purge key is a plan change, not an existing permission at the reviewed SHA. [S22], [S37]

Implement the full chain: canonical catalog and assignable catalog row; operator-reserved explicit-only default policy; Gateway purge decorator; Gateway operator-assertion permission; Tenancy controller assertion admission; platform UI action permission map; and updated shared contract decision. Existing `platform.tenants.delete` alone must not authorize the newly separated purge path. Catalog presence must not cause a default grant. [S38], [S39], [S40], [S41]

Keep purge in the existing **platform/operator realm**. Adding a permission to a customer admin role must not confer global tenant-purge powers. An authorized operator IAM manager can deliberately assign the purge action to the relevant eligible operator role. Recording deletion retains its existing tenant/camera and actor scope. [S36]

The operator bootstrap currently converges to an exact default permission list. Separate managed defaults from deliberate additions, or preserve explicit-grant provenance, so a later bootstrap neither auto-grants purge nor erases a deliberate assignment. Apply equivalent protection to legacy full-role seed writes. A tested role grant must survive expected rebootstrap/repair until explicitly revoked. [S31], [S37]

Apply the appropriate explicit permission to destructive aliases/cascades within the affected flow. A normal camera/site edit, alert navigation, policy edit or import must not bypass action authorization. This is a route audit, not a claim that every such route currently destroys media. Releasing a playback session is not deleting footage and must continue to work.

### 5.3 Separate manual action from scheduled retention

Automatic TTL/retention remains policy-owned. A cleanup decision binds the authenticated internal actor, tenant/object/version, policy revision, eligibility/hold state and durable job/decision ID. A human cannot impersonate this actor to bypass IAM.

An explicitly permitted manual delete is a separate audited intent. Do not force it to wait for the automatic TTL merely by retaining revision 2's retention-only restriction. It must still respect actual active holds/provider-enforced retention and source capability. If the store blocks removal or the source is read-only, return a precise blocked/unsupported result; do not delete only the UI row and claim footage was erased. Deletion permission does not invent an NVR erase capability.

Keep source retention, derived export/evidence retention and playback/upload/download credential expiry separate. Alert-correlation blank/zero semantics do not define storage TTL. Expiring a ticket does not delete a recording, and opening/exporting a recording must not silently reset its retention. Retain existing Forensics create-only upload verification, policy binding and hold metadata. [S23], [S24]

Current Recording delete/purge code can catch object removal errors and still remove metadata. Export metadata also has an independent Mongo TTL. Preserve durable object/version recovery information until physical disposition is known for both permitted manual actions and scheduled cleanup. Retry transient failures without losing the final binding; 403/timeout is not absence. Treat independent retained copies according to their own authority/policy. [S7], [S10], [S27]

Required permission flow: default admin denied → authorized IAM manager grants the exact action permission → intended scoped actor succeeds with confirmation/readback → permission revoked → subsequent requests denied. Test direct APIs, stale clients, aliases, inherited/wildcard/admin-bypass paths, wrong tenant/camera, held media, provider failure and idempotent retry. Test automated retention separately so removing human defaults does not disable the service worker.

## 6. Storage design without storage-consumption UI

### 6.1 Keep ownership; isolate provider I/O

Keep Recordings, Alerts, Forensics, Gateway and existing export workers as owners. Do not add a universal storage service, duplicate metadata database or client-visible raw storage locator solely for the UI change.

Use server-resolved references containing owner/source identity, tenant/camera binding, provider/binding ID and revision, plus opaque object/version identity. Resolve credentials, region, endpoint or mounted root privately. A global storage environment flag cannot safely select the provider for every historical object or tenant.

The narrow object-read capability needs metadata/availability, private streamed reads, bounded byte range, content length/type, abort/cleanup and immutable version/checksum where available. Preserve authenticated 200/206/416 behavior and current private-cache controls. Provider access errors remain unknown/unavailable, not “no recording.”

Add only capabilities needed by a flow: verified ingest/write, precomputed thumbnail write, same-provider copy, bounded cross-provider transfer, retention/hold inspection and internally executed, properly authorized manual or policy deletion. A recorder historical-session interface is distinct from an object store. Read-only recorder sources need not pretend they support arbitrary object writes or deletes.

Apply this boundary at **Recordings, Alerts and Gateway**, including Forensics upload/grant completion, not just one new TypeScript interface. Existing export output and thumbnail paths compare with the current GCS bucket. Replace those comparisons with equally strict approved stored bindings; do not simply remove the checks. [S7], [S8], [S9], [S10], [S16], [S17], [S23], [S24]

### 6.2 Supported-provider roadmap

| Storage | Current evidence | Work to qualify it |
|---|---|---|
| Google Cloud Storage | Implemented in reviewed source; current runtime configuration unverified. | Preserve as the first adapter and prove existing reads/uploads/exports/retention after extraction. |
| Amazon S3 | No working adapter established in inspected paths. | Scoped credentials/binding, range reads, upload completion, versions, copy/error semantics and selected retention/hold policy. |
| Backblaze B2 | No working adapter established. Its vendor supports an S3-compatible API with documented differences. | Qualify the actual B2 endpoint/SDK/options; do not assume all AWS behavior, ACL/tagging or retention operations carry over. [E1] |
| NAS | No working adapter established. | Approved mounted share/connector, root containment, stable identity, permissions, disconnect/restart behavior, bounded reads and internal retention where necessary. |
| SSD on the application/connector host | No working adapter established. | Durable host volume/root, not an ephemeral container path; access only through the authorized server/connector; disk-full/removal/restart and retention proof. |
| NVR/DVR | Connector `main` was inspected at the exact SHA above; Live peer/session-budget code exists, but historical time selection was not established in the inspected interface. | Application readiness and negotiated capability first; connector historical-reader update and real recorder/Pi qualification separately. Do not download/store a whole recording before playback. [S12], [C1], [C3] |

The architecture can support these through separate adapters. “Can be adapted” does not mean “already supports any storage.” Each selected provider is named in the release capability matrix and remains unqualified until its actual read/write/retention behaviors required by that flow pass. Never weaken Forensics guarantees just to mark a provider supported.

For NAS/SSD, validate mount/root boundaries and symlinks, and handle unavailable storage without falling through to an empty directory on the host. Credentials and arbitrary filesystem paths must not come from a playback request. A drive attached to a user's laptop does not become server storage unless an authorized connector on that host supplies it.

### 6.3 Preserve old footage during change

Legacy references without a provider resolve to their known GCS binding, not today's default provider. Keep approved old-bucket reads and credentials as needed; introduce qualified new writes deliberately. Preserve old upload grants, generations, export jobs and playback contracts. Prove old and new reads concurrently before enabling a new provider.

Do not bulk-copy or remove existing footage as part of this UI task. If a later approved migration requires copies, verify destination bytes/binding and preserve source custody; source removal still follows its policy. Rollback must retain reader support for already-created new references or defer new writes until such compatibility exists.

### 6.4 No storage-consumption display or reporting work

Do not add storage-used totals, footage-size summaries, capacity/quota gauges, provider usage charts or a storage-consumption reporting API for this Recordings task. Remove those elements from the supplied design if present. REC-31 is retired by the user; retain its ID/disposition so any existing workstream receipts remain understandable.

Internal content length, checksums, upload limits, disk-full detection, reader/session admission and cache/retention controls are still needed for correct media handling. Their existence does not require an operator storage-consumption display. Thumbnails/P2P affect delivery traffic; the selected storage and retention policy still govern where recordings remain.

## 7. Playback transport and lifecycle

Storage answers **where the video lives**. Transport answers **how an authorized player receives it**.

| Source/path | Required behavior |
|---|---|
| Current cloud object consumers | Keep the existing authenticated HTTP clip/range contract compatible. |
| New historical edge/NVR/local reader | After Play, authorize a recorded source/time session; prefer direct WebRTC; use TURN relay when direct cannot connect. |
| Cloud objects in the redesigned UI | Open product decision: allow existing protected HTTP, or supply an on-demand media-reader peer that reads GCS/S3/B2 and publishes WebRTC. An object store alone is not the peer. |
| TURN | Relays packets between the selected peers. It does not locate a recording, add seek support or replace the source reader. [E2] |
| Existing cloud WHEP Live fallback | A different source/path; do not silently substitute it for historical connector playback. |

The existing Live player can discard a relayed connector candidate when cloud has already connected. It therefore cannot be copied unchanged to satisfy “the requested historical recording directly or through TURN.” Preserve Live's own approved behavior while giving the historical session an explicit transport policy. [S18], [S19]

Bind each historical session to principal, tenant, camera, permitted recording/time interval, source/binding version, selected transport policy, expiry and concurrency budget. Use short-lived scoped signaling/ICE credentials. Source-side lease enforcement must stop an established peer after authorization revocation; removing a UI button or expiring an initial HTTP token alone is insufficient.

Define start/open acknowledgment, real media position-to-UTC mapping, pause/resume, supported seek/rate bounds, gaps/end-of-range and idempotent close. Some recorders cannot seek to arbitrary frames or support every speed; expose their real capability. Define pause resource limits, reconnect budget, abort of an unfinished open and server recovery after lost clients. Do not keep an indefinite media reader merely because the video is paused.

A successful connection requires decoded historical media from the authorized source and requested range. ICE connection state is not enough. Prove direct and relay paths using the selected candidate pair and candidate types, together with source/session identity; a TURN URL in configuration does not prove relay use. A relay path to a cloud peer does not prove a relay path to the connector. [E3]

Bound simultaneous historical sessions and their effect on existing Live/HD demand. Do not create a central stored copy for every playback request. Any temporary transcoding/cache requires a declared quota and automatic cleanup policy. An actual incompatible codec or missing connector build is an explicit capability blocker, not permission to show sample footage.

### 7.1 Direct NVR/DVR streaming: application readiness and connector update

**Connector source reviewed:** `accumenbridge/connector_linux_bundle`, branch `main`, SHA `d181687b6277720b4eef8ece08acde0be97bb0a7`. The actual client-installed version must be read separately; repository HEAD is not its installed identity. If device access is unavailable, record the installed state as UNKNOWN with its owner/next step and continue source/contract preparation; activation and device-specific claims remain held.

`src/connector_enterprise/viewer_peer.py` implements signed, renewable **Live SD** viewer sessions with tenant/agent/camera/resource/user/session scope, replay checks and offer/renew/close handling. Its inspected interface does not identify a historical UTC interval or implement historical seek/pause. `docs/NVR.md` and `session_budget.py` describe NVR membership and session limits; they do not establish the missing historical reader. Existing documentation explicitly limits what its opt-in frame tests prove. No NVR, connector, Pi or runtime was operated in this review. [C1], [C2], [C3], [C4]

**Required user flow:** choose the camera and past time → explicit Play → application authorizes that source/time → capable connector opens the recorder's historical stream → connector sends it directly to the player over WebRTC, or through TURN when direct connectivity fails → close releases the recorder and peer sessions. Playback must not require downloading the full recording or first uploading it to cloud storage. Intentional export remains a separate action.

The user previously reported a successful time-bound historical RTSP read from a recorder. Recover that fixture through existing secure custody and revalidate the exact model/firmware/channel/time mapping. It is useful device-specific context, not proof all NVRs or the installed connector implement this integrated flow. Do not copy recorder passwords or credential-bearing URLs into prompts, status reports or source.

**Application scope now:** define and implement the additive authorized historical-playback contract, source selection, lifecycle, UI binding and capability check. Prepare connector-source changes only under an explicitly assigned connector worktree/file lease. Client installation/upgrade and real-device qualification are separate controlled steps; this task does not authorize an unattended update of the existing Raspberry Pi/server.

| Contract boundary | Required behavior |
|---|---|
| Capability discovery | Use authenticated enrolled-connector capability/build evidence, negotiated protocol and actual reader/source support. Historical support is not inferred from Live support or a version string alone. |
| Old/unsupported connector | Preserve Live and existing recording consumers. Show an honest “Recorder playback requires a connector update” or source-specific unavailable state; do not send an unsupported command or substitute a Live frame. |
| Request | Bind principal/tenant, enrolled connector, canonical camera, trusted recorder/channel, authorized UTC interval, source and session identity/expiry. A browser never supplies an arbitrary recorder URL or credentials. |
| Response/control | Actual reader acceptance and supported pause/seek/rate limits, acknowledged source position, UTC/media mapping, gaps/end of range and idempotent cancel/close. Names/fields are proposed contract work until frozen against the actual code. |
| Authority | Extend current signed renewable session/assertion machinery without losing replay protection or scope. Revalidate revocation and expiry at the sender; reject wrong tenant/camera/time/session and expired/replayed requests. |
| Transport | Actual historical connector source, direct first and TURN fallback. Prove selected connection and source identity; no cloud Live substitution. Existing loopback WHEP inside the connector is not itself a conflicting cloud source. |
| Resources | Include historical RTSP/peer readers in existing host/NVR limits and Live-priority admission. Bound open/paused/orphan sessions and release on failure, switch, revoke, disconnect and expiry. |
| Compatibility | An app update alone does not upgrade a connector. Record supported app/connector contract pairs and retain old consumer compatibility through rollout and rollback. |

The Pi guidance in the connector repository favors compressed packet fanout/copy and avoids software decode/transcode/inference. Reuse compatible stream copy/remux where the actual codec/browser supports it. Do not introduce a hidden software encoder on a Pi 3B+ to make unsupported footage appear playable. A codec mismatch is a specific unsupported capability or separately approved compute requirement. [C5], [C6]

### 7.2 Connector handoff units and separate completion states

Use the same global coordinator and active-lane limit across both repositories. The optional connector branch name is specified in section 2; no additional unmanaged agent tree or rollout owner is created. Read the connector checkout's actual applicable instructions before source writes.

| Unit | Owner / prerequisite | Bounded output |
|---|---|---|
| CON-01 | B; REC-20 | Record exact source and installed build/config separately; if device/fixture inaccessible, record UNKNOWN with owner/next step. Recover recorder model/firmware/channel/time/codec privately when available. Unknowns hold dependent device-specific work, not source/contract preparation. |
| CON-02 | B; frozen REC-20 interface | Prepare additive connector historical capability/request validation, with unsupported behavior for older protocol/source combinations. Preserve existing signed Live peer behavior. |
| CON-03 | Assigned connector worker; CON-02 | Implement on-demand historical reader and actual supported controls using recorder mapping, copy/remux, existing admission, renewable source scope and complete cleanup. Return exact connector diff/build inputs. |
| CON-04 | B/W; CON-03 and REC-21/22 | Prove contract compatibility in the approved test environment, including old connector, no idle reader, scope/replay/expiry/revoke and failures. Source/fixture tests do not prove an installed recorder stream. |
| CON-05 | Existing R + authorized device owner; CON-04 plus separate upgrade/test authorization and qualification | Follow existing client upgrade/recovery procedure on the designated machine. Capture installed build, config and rollback identity; preserve existing streams. No current-client mutation from this planning review. |
| CON-06 | B/W under reserved device/fixture lease; CON-05 and matching installed app (REC-37) | Actual historical frame/time/control proof, connector-direct and forced-TURN, reader release and approved Pi workload measurement. Bind results to the tested recorder/firmware/connector/app combination. |

On a Pi 3B+, qualify before/during/after the existing five SD streams plus one admitted historical session: source/session counts, frame continuity, CPU, memory, network, temperature/throttling and cleanup. Preserve current limits and refuse additional playback when the real admission budget is exhausted. This review establishes no spare capacity or performance result. [C3], [C4], [C5]

Report three distinct states: **application capability prepared**, **connector change qualified/installed**, and **actual NVR/DVR playback proved**. Completing the first state is useful progress and must not be reported as completion of the other two. The new UI can release an honestly unavailable capability under the approved partial scope; full historical-playback/E1 acceptance remains open until actual matching connector and recorder proof exists.

## 8. Data contracts and UI modules

Current public routing uses `/api/recordings` and established Web BFF routes. Dates are epoch milliseconds and pagination is page/limit; the uploaded `/v1/recordings`, ISO fields, cursor and filters are proposals. Registered internal schemas are strict. Propagate a compatible contract deliberately through DTO, Gateway, registered internal schema, owner and consumers. Tenant identity always comes from authenticated authority. [S3], [S4]

Fix server-side scope/filtering before pagination and retain pagination/completeness metadata. Public max limit 200 versus internal max 100 is a concrete mismatch. A merged catalog needs stable time+identity ordering across both owners, not one page from each concatenated. Preserve overlapping/overnight recordings; document existing inclusive list versus strict summary boundaries. Local dates convert with an explicit display/site timezone; never append `Z` to an unconverted local input. [S2], [S3], [S4], [S7]

Preserve source owner/ID, camera, capture interval, authoritative kind or unknown, availability, permitted actions and independently authorized event references. Recording permission is `recording.files.read`; alert media currently uses `alerts.alerts.read`. Mixed lists, search facets, counts and thumbnails must not reveal restricted event data. The existing Alerts download route serves the alert recording clip, not its snapshot; do not pass an Alert ID into a Recording export job. [S6], [S11]

| Module | Responsibility |
|---|---|
| Workspace controller | Scope, query/deep-link restoration, cached selection, cancellation and session transitions. |
| Browser/filter components | Authorized hierarchy, complete paging, honest counts and cached-only thumbnails. |
| Playback controller | Explicit Play, source/capability dispatch, current session, teardown and actual player state. |
| HTTP and peer adapters | Transport-specific opening, seeking, events, errors and cleanup behind one UI contract. |
| Timeline | Indexed coverage/gaps plus actual playback clock; markers and accessible seeking. |
| Event panel | Existing alert/type/description, occurrence context and owner-confirmed actions. No required video overlay. |
| Export/action controls | Source-aware whole clip and selected-range requests; confirmed delete only for an actor with the explicit effective permission. No storage-consumption UI. |
| Optional Live panel | Existing Live owner/lifecycle, opened explicitly and bounded against historical playback. |

Preserve current retry behavior, exact-item deep links beyond the visible page and Forensics handoff. The inspected export worker copies a whole object; selected-interval export needs actual trim/remux or source-window handling and UI request binding. Do not label a whole-object download as a selected interval. [S1], [S9], [S10]

Adapt controls to keyboard/touch, focus restoration, narrow screens, English/Arabic and RTL. Reuse the current Expo/native protected playback and lifecycle when shared contracts change. Native layout parity is a separate surface task; native compatibility and the same explicit-permission deletion behavior are mandatory regardless. Bind any new native peer implementation to the actual supported native stack/device evidence, not browser-only success. [S14]

## 9. Separate-thread operation and ownership

The new thread is a bounded worker under the existing programme, not a second release coordinator. It may prepare an isolated implementation against frozen interfaces. It must not edit the ZIP, restart its coordinator prompt, overwrite the current operational ledger, replace task IDs or claim completed work again.

Before writing, inspect actual HEAD, dirty paths, active worktrees and file/effect reservations. Obtain the approved integration SHA and freeze the small interfaces needed by the first task. Create a dedicated worktree and the proposed branch only if the name is unused; if it already exists, inspect ownership and resume only if it belongs to this workstream. Never reset, clean, stash, overwrite or force-push another owner's work.

An isolated worktree avoids shared working-file edits; it does not avoid conflicting integration changes or duplicate runtime effects. Reserve exact files/symbols before writing. Shared contracts, Gateway registrations, permission catalogs, translations, package/lockfiles, database migrations and deployment values have one integrator. A worker returns file+symbol+pre/postcondition and a scoped patch; the current coordinator applies each shared hunk once.

Keep a branch-local workstream receipt, for example `docs/workstreams/recordings-20261108/STATUS.md`, with the new task IDs, base/head, owned paths, source facts, evidence and integration requests. It is not a second authoritative operational ledger. Do not start another agent tree if it would exceed three active lanes across the existing programme. A separate thread does not create extra capacity. Reuse/reassign a lane through the existing coordinator; if none is available, queue this work without disturbing the active owners. Do not rename the same active work as “read-only” to evade the limit.

### Named ownership required at the first checkpoint

| Role | Responsibility | How selected |
|---|---|---|
| Existing coordinator (C) | Global slots, interface/file reservations, integration SHA, operational ledger and acceptance joins. | Reuse the actual roster; do not appoint a replacement. |
| Recordings backend/connector owner (B) | Source bindings, explicit IAM actions/retention, storage, data and historical session implementation. | Named person/agent from the current coordinator's available lane. |
| Web/native owner (W) | Design adaptation, explicit playback UI, event flow and native compatibility. | Named person/agent; rotate work when capacity/files overlap. |
| Existing sole release owner (R) | Qualification submissions/effects, installed candidate and rollback. | Preserve actual current lease holder. No new release lease for this thread. |

These are roles, not invented names. The new thread must return actual names/agent IDs, worktree, reserved paths and next assertion. If two active people hold coordination and release separately, only one further active lane fits the limit. Review tasks also consume available capacity; use them sequentially when necessary.

## 10. Dependency-ordered microtasks

IDs `REC-01` onward belong to this supplementary workstream. The coordinator maps accepted results to the existing E1/affected pack tasks without replacing the original queue. Each row is a bounded result, not a promise that implementation finishes in five minutes. At each five-minute checkpoint report the current row's concrete change/evidence and next boundary; split any oversized implementation before dispatch.

**Owners:** C = current coordinator/integrator; B = named backend/connector worker; W = named Web/native worker; R = existing release owner. Shared-path changes below are integration requests unless explicitly leased to that worker. Dependencies are implementation prerequisites; acceptance additionally requires all applicable flow proofs.

| ID | Owner | After | Bounded result and completion evidence |
|---|---|---|---|
| REC-01 | C | — | Reconcile actual repo/base/dirty paths, roster, slot and leases. Record isolated worktree/branch and exact first reservations; preserve ZIP hash and earlier corrections. |
| REC-02 | C | 01 | Freeze user decisions, minimal read/playback/storage-policy interfaces and capability matrix. Record cloud transport decision as open until answered; assign E1 and affected owners. |
| REC-03 | B | 02 | Map Recording delete/purge IAM catalogs, assignability, default seeds/role derivation/repair, aliases/wildcards/admin bypasses, role management and action authority. Record exact existing/proposed keys and default-grant delta. |
| REC-04 | B | 03 | Keep recording.files.delete canonical/assignable; exclude automatic/default grants, repair-fingerprint omissions and admin bypasses. Preserve approved explicit grants through rebootstrap; wire default-denied → grant → scoped success → revoke-denied through IAM/server/cache. |
| REC-05 | B | 03 | Add proposed platform.tenants.purge (or current equivalent) as assignable/operator-scoped and default-empty through catalog, IAM/UI, Gateway minting and Tenancy assertions. Preserve nonphysical platform.tenants.delete, deliberate grants on rebootstrap and two-person/recovery controls. |
| REC-06 | B | 02,03 | Separate manual action intent from automatic retention authority; bind policy revision/eligibility and source/derived clocks while preserving actual holds. No policy-edit or internal-token bypass of human action IAM. |
| REC-07 | B | 04,05,06 | Make permitted manual delete/purge and automated cleanup truthful, bounded and recoverable. Retain exact object/version intent on failures; confirmed disposition precedes final metadata cleanup. |
| REC-08 | B | 07 | Join thumbnails/exports/evidence retention and metadata TTL. Automatic cleanup preserves not-due/held/unknown items; permitted manual action follows its separate intent and actual hold/capability rules. Unresolved cleanup retains recovery evidence. |
| REC-09 | B | 02 | Define backward-compatible provider/binding/version references and actual capability fields across owner/Gateway contracts. Legacy missing-provider means known GCS. |
| REC-10 | B | 09 | Extract GCS I/O ports across Recordings, Alerts, Gateway and relevant Forensics/export seams; preserve permissions, range, create-only grants and lifecycle checks. |
| REC-11 | B | 10 | Implement dual-read/new-write routing and old-binding allowance for thumbnails/export jobs. Record in-flight and rollback handling; no bulk migration. |
| REC-12 | B | 09 | Supply cached-only authorized thumbnail read/availability, with placeholder state. Move generation out of browse-triggered GET behavior without losing authorized background derivation. |
| REC-13 | B | 02 | Correct end-to-end filters, paging metadata, limit mismatch, UTC/overlap rules and stable ordering; preserve old clients and exact-item reads. |
| REC-14 | B | 09,13 | Compose scoped Recording/Alert clips and occurrence markers without duplicate objects/catalog/triage state. Verify separate authorities and honest counts. |
| REC-15 | W | 02 | Extract design layout into existing Web shell/controller/modules; remove fake player/state/export, required overlays and storage-consumption UI; expose delete only after explicit effective permission. Keep existing route gates. |
| REC-16 | W | 12,14,15 | Bind thumbnail browser, filtering, paging, selection and query restoration. Demonstrate idle/deep-link request plan contains no playback allocation. |
| REC-17 | W | 14,15 | Bind event detail/description, markers and real owner actions; opening details has no alert-policy/notification side effects. |
| REC-18 | W | 09,11,15 | Wrap current HTTP player with explicit-Play lifecycle and actual media state; preserve compatible old consumers. New-UI cloud activation remains subject to recorded transport choice. |
| REC-19 | W | 14,18 | Bind real UTC-to-media timeline, file transitions, gaps, seek readback and supported rates. Declare transport-neutral hooks for peer integration. |
| REC-20 | B | 02,09 | Bind current/reviewed connector source; record installed build/config as observed or explicitly UNKNOWN with owner/next step. Freeze additive historical contract from source without waiting for device access. Unknown installed state blocks activation/device proof, not independent preparation. |
| REC-21 | B | 06,09,20 | Implement application historical-session authorization/dispatch and negotiated-capability gating. Match the connector reader contract with expiry/revoke/admission/cleanup; distinguish app contract readiness from later installed connector and NVR proof. |
| REC-22 | W | 15,21 | Implement historical peer client using authorized signaling/ICE; direct then TURN, no cloud Live substitution, abort/reconnect/close and actual source/time readback. |
| REC-23 | W | 17,19,22; also 24 when cloud-peer chosen | Join selected peer sources to timeline/events and transport-neutral controller, including the cloud peer when selected; prove source switches cannot retain stale frame/metadata or change source silently. |
| REC-24 | B | 10,11,21 | Conditional on cloud-peer choice: implement bounded object-reader media peer, seeking/time map, codec handling and temporary resource policy; preserve old HTTP consumers. If HTTP chosen, record this task out of selected scope without claiming peer support. |
| REC-25 | W | 15,23 | Bind optional explicit Live action with existing Live lifecycle and shared resource budget; close/return restores historical selection without auto-restarting it. |
| REC-26 | B | 09,11,14 | Bind whole Recording export and Alerts-owned clip download to correct source/authority; preserve idempotency, expiry, recovery and protected download. |
| REC-27 | B | 06,20,26 | Implement selected-interval export contract/worker and exact output bounds where required; define cancellation if supplied. No whole-object copy mislabeled as trim. |
| REC-28 | W | 04,07,19,23,26,27 | Bind export controls/range selection/status/readback to actual owners. Bind permitted deletion confirmation/readback and denial after revoke; no fake success. |
| REC-29 | B | 06,10,11 | Implement/qualify the selected S3 provider binding and Backblaze variant separately; retain provider-specific upload/range/copy/retention capabilities and error evidence. |
| REC-30 | B | 06,10,11,20 | Implement/qualify registered NAS and local-SSD bindings/reader as selected, including mount containment, missing/full disk, crash and policy cleanup. No arbitrary client paths. |
| REC-31 | — | — | RETIRED_BY_USER in revision 3: no storage-consumption display/reporting implementation. Preserve any prior receipt as historical; do not reuse this ID for a different task. |
| REC-32 | W | 12,17,23,28 | Complete responsive/keyboard/touch/RTL/error/empty states without storage-consumption UI; review every visible action through its actual server flow. |
| REC-33 | W | 04,07,09,12,21,26 | Preserve native contracts, thumbnail-only browsing and explicit-permission deletion with no default grants. Adapt new native peer/layout only to the named supported scope and actual device capability. |
| REC-34 | C | applicable implementation rows | Independent adversarial review of authorization, policy bypasses, source/time/transport identity, migration and current alert-work integration; resolve objections or hold exact flow. No acceptance by consensus alone. |
| REC-35 | R | 34 | Run/reuse focused application/contract/migration checks in Cloud Build on exact selected source; capture actual results. Tests not run stay NOT_RUN. |
| REC-36 | C/R | 35 | Integrate reserved patches against current HEAD and review intervening changes. Obtain passing qualification bound to the actual integrated source and selected image inputs before release; reuse valid unchanged-input receipts and run required changed-input checks through R. Preserve other lanes/ledger/corrections. |
| REC-37 | R | 36 plus current release gates | Sole owner installs the exact qualified candidate through existing staging mechanism, with schema/backward-reader/rollback compatibility and convergence proof. |
| REC-38 | W | 37 | Authorized real browser proof: zero idle media/reader work, actual playback, complete filters/markers/actions, IAM default-deny/grant-success/revoke-deny, no storage-consumption display and scope/time/retention negatives. |
| REC-39 | B | 37 and relevant provider/peer implementation | Actual direct and forced-TURN historical source proof; selected provider old/new reads, retention, failures/restart and existing Live load/resource bounds. |
| REC-40 | W | 37,33 | Actual supported native proof; disclose untested devices and visual scope. Browser success is not native proof. |
| REC-41 | C | required 38,39,40 and selected feature proofs | Join exact source/Cloud/installed/user-flow receipts into original pack gates. Report qualified capability matrix, held providers/flows and precise remaining critical path. |

REC-34/35/36 operate per selected coherent increment, not only after every optional adapter. REC-36 cannot pass merely by selecting checks: current passing receipts must cover the actual integrated source and image inputs before REC-37. Reuse unchanged-input evidence; requalify affected assertions when integration changes their inputs.

A narrowly qualified GCS browser increment can cover REC-16 and, only if the new-UI HTTP choice is approved, REC-18 with their prerequisites and matching scoped installed proof. It does **not** complete the full multi-transport REC-23, export REC-28, all-path UI REC-32 or their broader proof rows while those dependencies are missing. Record accepted subassertions and PARTIAL status; keep the remaining row open. If cloud-peer is selected, its new-UI playback also requires REC-24 and the corresponding REC-23 binding/proof. Do not bypass a literal dependency by calling an all-path task DONE. Preserve full E1/provider/peer blockers and final acceptance scope. A conditional task disposition is not proof of the capability it omits.

Before dispatching REC-29 or REC-30, split the selected providers into individually reserved child results (S3, B2, NAS and SSD as applicable); each has its own configuration, range/error/retention proof and status. A passing provider does not complete a missing sibling. Split other rows at actual owner/file boundaries when the reserved implementation is larger than one bounded unit.

### First eligible assignments and reporting

- **C:** REC-01 then REC-02; return actual roster and file reservations. Reuse current reconciliation where it is still valid.
- **B:** once REC-02 is frozen, choose REC-03/04 to enforce explicit-only deletion authority or REC-09/12 for source/thumbnail contracts, according to current reserved paths. Do not touch both owners' shared contracts concurrently.
- **W:** REC-15 against the frozen interface, without replacing working media. Bind REC-16 only when real cached-thumbnail/catalog contracts exist.
- **R:** report existing lease/release constraints; no new deployment is needed for branch preparation.

At five-minute intervals report: actual base/head, active task and owner, paths held, completed observable result, evidence, blocked dependency and next ready task. Preserve the original run's clocks and recovery windows. At its 60-minute and 120-minute milestones report actual implementation/qualification and actual release outcome, respectively. This separate thread may report its own elapsed time, but must not reset or extend the original deadlines.

There is no evidence that multiple new storage adapters, historical P2P, retention hardening and UI/native proof fit one hour of implementation plus one hour of release. The coordinator must report a measured critical path and any qualified increment; never manufacture completion to meet a time label.

## 11. Correlations, dynamic cases and release gates

| Correlation | Failure to prevent | Required observation |
|---|---|---|
| Thumbnail × idle browsing | Card requests start source video reads, decoder jobs or writes. | Cached-only requests; missing image is a placeholder; provider/reader observation confirms no hidden browse-triggered work. |
| Selection/deep link × Play | Merely visiting a link starts video or restores an old session. | Metadata/still only until explicit Play; preserve exact-item lookup and scope. |
| Catalog × Alerts | One loaded page looks complete; restricted alert details leak through counts; duplicate events. | Multi-page scoped results, honest completeness and correct occurrence/source identity. |
| Timeline × recorder/files | Wrong UTC/frame, fake continuous gaps, unsupported seek/rate. | Actual timestamp/readback, honest capability and source transitions. |
| Direct × TURN × cloud | Successful ICE or a cloud frame is mislabeled connector historical P2P. | Chosen pair/type plus source/session identity and decoded historical frame; forced relay passes; no silent source fallback. |
| Auth × established peer | Revoked user keeps receiving after initial token expires. | Source-side revocation/expiry stops delivery and releases resources; wrong principal/camera/time denied. |
| Close/reconnect × quotas | Late open or lost client leaves a reader/TURN allocation running. | Bounded abort/close/retry and server timeout; resource counters return to allowed state. |
| Manual delete × IAM × old clients | Default admin, wildcard or stale cache bypasses explicit permission; a deliberate grant still cannot execute. | Default denied; authorized grant succeeds within scope; revoke denies; aliases/bypass/default repair cannot restore authority. Session-close still works. |
| Tenant lifecycle × purge permission | Default offboarding authority grants physical purge, or a new decorator breaks owner assertions. | Nonphysical lifecycle survives; explicit purge grant and existing approval work end to end; holds/cleanup disposition remain truthful. |
| Retention × playback/export | Ticket expiry deletes source; export prolongs source; active reader outlives policy. | Distinct clocks, bounded active-session rule, correct independent copies/holds. |
| Cleanup × metadata TTL | Failed physical removal loses its last retry binding. | Failure/restart tests retain durable intent until known disposition. |
| GCS × new provider | Global switch breaks old clips, thumbnails, uploads or export jobs. | Dual reads, exact old bindings/grants, qualified new writes and rollback reader compatibility. |
| UI × removed scope | Storage consumption survives in a card/widget or causes new usage-reporting work. | No consumption UI or new reporting task; internal media lengths/resource limits remain correct. |
| Recordings × earlier alert correction | New hardcoded types/timing logic or video opens trigger notifications. | Existing catalog/policy owner untouched; browsing is not business evidence. |
| Historical × Live | Extra decoders/readers starve current monitoring. | Actual bounded concurrency/load, source identity and teardown. |
| Web × native | New fields/transport or explicit deletion grants or new session capabilities break old clients. | Version-compatible contract and real supported native flow proof. |
| Branch × active run | New thread overwrites dirty work, runs extra effects or restarts ledger/recovery. | Approved integration SHA, exact leases, one integrator/release owner and preserved original clocks. |
| Application × installed connector | Live support is mistaken for historical support, or app rollout assumes device upgrade. | Negotiated historical capability, correct unavailable state, separately recorded installed build and actual NVR proof. |
| Historical reader × Pi/NVR budget | Extra stream exhausts source sessions or disrupts existing five SD streams. | Real admission/accounting, bounded reader, compatible copy/remux, before/during/after workload and cleanup evidence. |

Add boundary cases: tenant/site/account switch with late responses; paused session expiry; concurrent Play clicks; duplicate signals; seek after source expired; partial uploads; missing mount; full disk; reconnect with changed IP; TURN unavailable; revoked source credential; sparse clips/overlaps; midnight/timezone/DST; export of gaps; unknown recording kind; media present but undecodable; stale thumbnails after retention; source version replaced; cleanup while tenant is inactive.

The minimum acceptance receipts name actor, tenant/camera/source, requested UTC range, provider/binding/version, chosen transport, exact build, expected and actual result and evidence. Redact secrets. Separate **SOURCE**, **CLOUD**, **INSTALLED** and **USER-FLOW/DEVICE** outcomes. An unavailable camera/provider/device is BLOCKED/NOT_RUN for that assertion, not a pass. Prove each advertised storage and transport combination; do not multiply a single GCS test into universal support.

Independent IAM/retention and connector/playback reviewers challenge the revised defaults, positive grant flow, cross-repository capability boundary and remaining dependencies. Preserve earlier findings on cleanup recovery, multi-service GCS coupling, thumbnail generate-on-read and active-session revocation. Review agreement is not runtime acceptance.

## 12. What to give the new Codex thread

Paste the accompanying `Veyviz_Recordings_Separate_Codex_Thread_20261108.txt`. If a separate Recordings thread is already running, give it revision 3 as a scoped correction and continue its current work; do not restart it. Attach this revised plan and the original TSX design; attach the short integration reference if available. The prompt supplies the exact repo, baseline, proposed isolated branch and control boundaries.

Do not tell the new thread to execute the old ZIP startup or coordinator prompt. It reads current controls for context, prepares its reserved work and returns integration requests to the existing coordinator. The active ZIP run and earlier alert correction continue under their present authority.

## Sources

Repository evidence is pinned to the reviewed SHA; follow current HEAD separately before implementation. External protocol/provider documentation was consulted for the narrow transport and compatibility statements. No runtime result is implied.

[U1]: https://chatgpt.com/library?file_id=libfile_16e401799d108191824b7d0c6dcbe870&account_id=personal
[U2]: https://chatgpt.com/library?file_id=libfile_907602ce4e588191b304294e2305fd29&account_id=personal
[S1]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/apps/web/app/%5Blocale%5D/recordings/page.tsx
[S2]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/apps/web/hooks/use-mock-data.ts
[S3]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/api-gateway/src/dto/common.ts
[S4]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/libs/contracts/src/api-gateway-commands.ts
[S5]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/recordings/src/models/recording.model.ts
[S6]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/alerts/src/models/alert.model.ts
[S7]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/recordings/src/services/recordings.service.ts
[S8]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/recordings/src/services/storage.service.ts
[S9]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/recordings/src/services/recording-export.worker.ts
[S10]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/recordings/src/services/recording-export-jobs.service.ts
[S11]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/api-gateway/src/api/media/media.service.ts
[S12]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/docs/veyviz-packs/packs/E1.md
[S14]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/apps/mobile/src/services/mobileRecordingPlaybackRuntime.ts
[S15]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/.agents/skills/agent-orchestrator/SKILL.md
[S16]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/alerts/src/services/storage.service.ts
[S17]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/api-gateway/src/services/storage.service.ts
[S18]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/apps/web/components/webrtc/WebRTCPlayer.tsx
[S19]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/apps/web/lib/live/connector-peer.ts
[S20]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/apps/web/lib/live/ice-servers.ts
[S21]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/api-gateway/src/api/recordings/recordings.controller.ts
[S22]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/api-gateway/src/api/platform/platform-tenants.controller.ts
[S23]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/forensics/src/services/forensics-evidence-upload.ts
[S24]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/libs/contracts/src/forensics-evidence-upload.ts
[S25]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/recordings/src/domains/recordings/recordings.service.ts
[S26]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/tenancy/src/tenant-operation.engine.ts
[S27]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/recordings/src/models/recording-export-job.model.ts
[E1]: https://www.backblaze.com/docs/cloud-storage-s3-compatible-api
[E2]: https://www.rfc-editor.org/rfc/rfc8656
[E3]: https://www.w3.org/TR/webrtc-stats/

[C1]: https://github.com/accumenbridge/connector_linux_bundle/blob/d181687b6277720b4eef8ece08acde0be97bb0a7/src/connector_enterprise/viewer_peer.py
[C2]: https://github.com/accumenbridge/connector_linux_bundle/blob/d181687b6277720b4eef8ece08acde0be97bb0a7/docs/VIEWER_PEER_AND_AI_LEASES.md
[C3]: https://github.com/accumenbridge/connector_linux_bundle/blob/d181687b6277720b4eef8ece08acde0be97bb0a7/docs/NVR.md
[C4]: https://github.com/accumenbridge/connector_linux_bundle/blob/d181687b6277720b4eef8ece08acde0be97bb0a7/src/connector_enterprise/session_budget.py
[C5]: https://github.com/accumenbridge/connector_linux_bundle/blob/d181687b6277720b4eef8ece08acde0be97bb0a7/docs/PI3B_FANOUT.md
[C6]: https://github.com/accumenbridge/connector_linux_bundle/blob/d181687b6277720b4eef8ece08acde0be97bb0a7/README.md

[S28]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/libs/shared/src/domain/permission-catalog.ts
[S29]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/libs/shared/src/domain/capability-pack-catalog.ts
[S30]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/iam/src/domain/tenant-role-bootstrap.service.ts
[S31]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml
[S32]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/api-gateway/src/auth/permissions.guard.ts
[S33]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/api-gateway/src/auth/permission-aliases.ts
[S34]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/api-gateway/src/api/iam/iam.controller.ts
[S35]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/apps/web/components/iam/iam-page.tsx
[S36]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/iam/src/domain/iam.service.ts
[S37]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/iam/src/domain/operator-realm-bootstrap.service.ts
[S38]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/api-gateway/src/api/platform/platform-tenants.service.ts
[S39]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/services/tenancy/src/tenancy-command.controller.ts
[S40]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/apps/web/lib/platform/operator-portal.ts
[S41]: https://github.com/accumenbridge/veyviz-mobile-app-v2/blob/b3376b7ce1a7322433ca8bdcb0c9fa93eb6dec16/libs/contracts/src/tenancy-commands.ts
