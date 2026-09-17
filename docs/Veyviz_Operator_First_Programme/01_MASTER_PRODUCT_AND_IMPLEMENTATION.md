# Veyviz — operator-first implementation programme
## ZIP repairs first. Dashboard second. Existing Drawing and Alert Taxonomy third.

Prepared 5 September 2026. Source branch inspected: `integration/mtp` at `2b08cd7dca266891c2c39d64eb6c2ccce3cc89c1`.

**What this package is:** a concrete implementation specification, complete source-preserving work packs, Codex prompts, design gates and staged acceptance tests. It is not a statement that the proposed code, screenshots or supplier integrations have been deployed.

**What changes from the earlier plans:** P0 ingest is closed on the owner's confirmation. The attached two-handoff ZIP is the first delivery requirement. Then the capability-adaptive Dashboard. Then the existing Drawing workspace, Rules, Alert Taxonomy, Alerts and Notifications. Customer self-service checkout/subscriptions are held; the existing platform operator console assigns capabilities. The full agreed feature scope remains.

## 1. Start with the application that already exists

There is already a drawing tool at `apps/web/app/[locale]/admin/tools/drawing/page.tsx`. It renders `VideoCanvasOverlay`, uses the existing Tabs components, translates text through `next-intl`, and checks effective access. The replacement work is **not a second canvas or a second admin route**. It adds well-separated controls and saves to the appropriate revision owners behind that existing screen. [GH02]

`DrawingRevisionsService` already contains geometry snapshots, measurement-binding revisions, drawing-rule revisions, optimistic concurrency and a transaction wrapper. Its geometry activation takes a snapshot of the published calibration rather than accepting a rival copy of points. Reuse this foundation; inspect its consumers and the missing parts before writing a new service. [GH04]

Alert Taxonomy already supports custom labels, category, enabled status, default severity and email/WhatsApp notification settings. Preserve its two business categories: **Operational** and **Suspicious**. Severity is a separate field, not a third category. Existing registered contacts remain the source for recipient selection. [GH03]

The platform console already has tenant creation, tenant details, plan/features, inventory and lifecycle workspaces. Add capability grants and readiness projections there. Do not create a second tenant administration product or a customer checkout dependency. [GH06]

**Existing is not the same as complete.** The repository reads above establish code and components, not the state of every staging tenant. Each work pack first proves the currently used route and data owner against the execution-time commit.

## 2. Your exact delivery order

| Release | Customer-visible result | Gate before continuing |
|---|---|---|
| R1A–R1D | Every issue in the two handoffs is implemented, or explicitly blocked with evidence: correct numbers/time, immutable source alerts, Picture Review, evidence, staff actions, delivery links and truthful reports | All 21 source packs and their 169 jobs / 149 verification cases accounted for; no source requirement silently waived |
| R2 | Dashboard shows only the customer's enabled, authorised capabilities and their actual health/data | Home and business walkthroughs on staging; no fabricated data or hidden permission leaks |
| R3 | Existing Drawing screen gains form-based Rules and applied-setup status; existing Taxonomy gains typed severity and consistent recipient routing | Whole-scene and drawn-area paths, classification and numeric rules, notifications and action history tested end to end |
| R4 | Structured person/vehicle search, text/voice request interpretation and the complete event story | Database results, delayed enrichment, permissions, evidence and search UI proved together |
| R5 | Remaining approved packages and full Windows/Linux Connector-health integration activated in capability waves | Provider capability evidence and per-camera qualification; no feature enabled from a claim alone |
| R6 | Daily / optional six-hour / weekly / monthly Business Meaning, EDA, advisory suggestions, actions and reports | Reproducible calculations, quality-aware comparisons, checked LLM output and user action history |
| R7 | Optional semantic search, selected-subject Possible Journey, advanced temporal/retail capabilities | Separate value, cost, privacy and provider certification; no permanent all-camera matching |
| R8 | Customer payment and subscription flow | **Owner hold.** Do not execute until the owner releases it after the main product is complete |

P0 receives the normal regression smoke check, not a fresh repair programme. Existing mandatory tenant access, suspension and deletion safeguards still work while customer payment is held.

The historical two-day home request is an urgency requirement, not a promise that unproven capabilities can be rushed through the new priority order. Deliver each working staging slice as soon as its gates pass. Do not activate incomplete enterprise modules to make a date or erase later requirements to make a home demo.

## 3. What the attached ZIP actually adds

The unchanged source package is preserved under `sources/two_handoffs_original/`. Its preservation script passes 146 package checks and identifies 975 source units, 21 work packs, 169 jobs and 149 operational verification cases. That validates the supplied material's structure, not the application.

### Data corrections: nine obligations

D01 separates directly observed people in an area, boundary crossing events and a properly configured entry/exit estimate. D02 stops a daily rollover from overwriting live counts. D03 retains every accepted crossing once. D04 makes charts, cards, exports and APIs say which metric and location they represent. D05 removes report-local empty copies as a source of business facts. D06 reconciles the data-owner register with actual services. D07 fixes units on every threshold write path. D08 makes counts survive restart, replicas and bursts. D09 makes question answering retrieve verified facts rather than ask a model to interpret ambiguous records.

### Edge handoff: twelve obligations

E01 keeps the first AI statement unchanged. E02 associates messages by full identity, not camera name/time. E03 adds qualified Picture Review to the same alert. E04 records incident grouping and every staff action. E05 manages private evidence through expiry/deletion. E06 separates requested and applied setup. E07 preserves valid observations and quality/coverage. E08 makes every message point to a saved alert. E09 freezes and verifies report facts. E10 adds explicit missing/stale/unavailable screen states. E11 enforces isolation, privacy, retention and deletion. E12 proves supplier retry, corruption recovery, masking, migration and rollout.

The ZIP contains circular conceptual dependencies, not an executable topological order. This programme resolves them with one shared contract foundation and exclusive service owners. For example, Alerts' source-event save, evidence link and delivery work are implemented together by the Alerts owner, not by three agents editing the same method simultaneously.

## 4. The operator and customer journey

The Veyviz platform operator opens the existing tenant detail and Plan/Features section, selects the customer's allowed packages, camera allowance and retention policy, and applies the grant. No payment gateway is called. The system records the actor, reason and version of that grant. The tenant administrator sees only what is granted.

The administrator opens the existing camera inventory, chooses **Checkout Camera 2**, and follows **AI Setup** into the existing Drawing route with that camera selected. They select Queue Monitoring. The product shows whether this provider supports current count, estimated waiting time and the selected scope. Unsupported outputs are not fake zeros.

They choose **Use the whole view**, **Use an existing area**, or **Draw an area**. Selecting a queue polygon reuses the canvas tools; it does not duplicate the drawing. Under **Rules**, they choose the queue template and complete controls described below. They select an existing Alert Type, or create one through the same Taxonomy editor. They select registered recipients/groups. Saving creates a requested setup. The AI acknowledgement and test result determine whether it is shown as active.

When the count passes the selected threshold for the selected duration, Analytics opens one rule episode. Alerts creates the customer case/alert and durable delivery work. The operator can acknowledge or resolve it. The fact that the queue later clears does not erase what staff did.

## 5. Rules are forms, not prompts

There is **no natural-language authoring field required** to create business rules. A sentence such as “more than ten people for two minutes” is generated readback of ordinary controls.

### The actual Queue Rule form

| Control | UI component | Selected example | Stored meaning |
|---|---|---|---|
| What to measure | Feature-filtered Select | Queue count | `queue.current_count` |
| Where | Select + canvas highlight | Checkout Queue | Binding and scope revision IDs |
| Comparison | Select | Greater than | `gt` |
| Limit | Number input; suffix people | 10 | Numeric threshold 10 people |
| Must remain true for | Number input + unit Select | 2 minutes | 120 seconds |
| Clear after | Number input + unit Select | 30 seconds at or below 10 | Explicit clearing duration |
| When active | Always / schedule radio; weekday and time pickers | Site business hours | Site-zone recurring schedule |
| Alert Type | Existing Taxonomy Select + permitted Create action | Checkout Queue Too Long | Stable tenant Alert Type key |
| Seriousness | Use type default / choose profile | Queue Standard | Versioned profile reference |
| Preview | Read-only panel | Generated summary and sample outcomes | No model inference |
| Save | Button | Save rule | Server-authorised versioned command |

Example stored condition: `{"kind":"numeric","signalKey":"queue.current_count","comparison":"gt","value":10,"unit":"people","holdSeconds":120}`. The example values are test selections, not universal defaults.

The client helps prevent invalid values. The server repeats all validations; browser validation alone is never the contract. Numeric values arrive as canonical numbers, not locale-formatted text. A rules form cannot submit a different tenant, an unauthorised camera, or a severity signal the feature does not produce.

### Other templates

Wrong-entry uses object class + crossing direction + selected gate; no arbitrary numeric count is required. After-hours uses presence + weekday/time controls in the site's timezone. Dwell uses a track/visit duration or an explicitly labelled provider estimate. Camera-missing uses the expected feed's missed-report duration. PPE uses an item checklist and measured compliance state. Fire uses a provider classification and declared event semantics. Every template compiles into a typed condition, never JavaScript supplied by a customer.

## 6. How a saved rule actually starts running

1. Backend checks human permission, tenant, camera, feature grant, supported signals, geometry and expected previous revision.
2. The existing Topology transaction writes the requested rule/binding revision and configuration delivery work. Geometry remains the published drawing authority; scene scope needs no fake polygon.
3. Veyviz creates a configuration bundle only if provider observation settings changed. A customer changing only the Hub's alert threshold or recipient list does **not** unnecessarily restart AI inference.
4. Provider acknowledges the exact desired bundle revision. If the current provider contract includes threshold-like settings, those are explicitly fingerprinted too until the provider is migrated; never falsely show a setting applied.
5. Analytics confirms it has applied the rule projection. Activation requires both necessary parties, not just “HTTP returned 200.”
6. The UI separately shows Requested, AI applied, Rule active, and Delivery configured. A rejected provider change leaves the previous approved configuration running and visible.
7. Concurrent editors send `expectedVersion`. The second stale save returns a conflict with Reload/Review changes; it does not overwrite the first silently.

The extension reuses the existing `drawing-geometry`, `measurement-bindings` and `drawing-rules` routes where they fit. A composite save is added only where needed to keep a single user operation consistent. Existing public AI alert/evidence intake stays while consumers migrate. Obsolete V1 UI calls retire after the replacement path is proven, not as a prerequisite for every ZIP repair.

## 7. Seriousness is typed, customer-configurable and separate from confidence

Keep the editor under **Settings > Alert Taxonomy > [Alert Type] > Severity**. Use the same Operational / Suspicious categories. A customer can create a new type with the existing form, then choose one of four methods:

| Method | User configures | Example |
|---|---|---|
| Fixed seriousness | One severity choice | Every verified wrong-way classification is High |
| Grade by measured value | Metric, unit, boundary rows | Queue count; people; Medium/High/Critical bands |
| Grade by confidence | Confidence field, explicit display scale, boundaries | 0–100% UI backed by canonical 0–1 model confidence |
| Map classified states | State-to-severity rows | Obstructed -> High; partially obstructed -> Medium |

A clear/normal classification is evaluated by the rule engine as condition-false; a severity profile must not delete or suppress an already persisted incident.

**Confidence is not severity.** A model may be very confident about a minor condition or less confident about a serious one. The provider reports confidence; the configured policy determines seriousness.

A direct wrong-entry classification with no confidence uses a configured fixed severity, or a state mapping. It never invents 100% confidence. If an administrator chooses confidence grading for a provider that does not supply confidence, the UI requires an explicit missing-confidence fallback or blocks that profile. No silent zero, no silent conversion.

Boundary rows use a documented convention: sorted lower-inclusive bounds and upper-exclusive next bounds, with one explicit lowest band. For example, count 16 starts High; 25 remains High when Critical starts at 26. Counts cannot be fractional; percentages cannot exceed their declared scale; durations are converted from the selected display unit. Gaps, duplicate boundaries and overlapping ranges are rejected.

For queue count, one screen previews inputs 10, 11, 15, 16, 25 and 26. For confidence it previews absent, 0, 0.5 and 1. These are regression fixtures, not claimed accuracy thresholds. Custom legacy rows with unknown units go to operator review rather than a guessed migration.

D07 first repairs typed validation and migration across existing consumers, including Camera Offline. R3 completes the richer editor. They share one schema and one owner, not competing severity designs.

## 8. Notifications reuse existing contacts and Taxonomy settings

Registered email and WhatsApp contacts remain in the current settings capability. The Alert Type selects these records, optionally through reusable groups. A group does not create a second address book. Channel preferences refer to the same contact identity; mobile push remains governed by the same eligibility decision before enabling its provider.

The delivery decision is: saved alert -> type's explicitly enabled severities -> permitted recipients -> each person's approved channels -> quiet/suppression/escalation policy -> durable delivery jobs. No severity configuration means no external message unless a separately approved explicit system-type policy supplies it. Seed defaults and the fail-closed change must be migrated together.

The UI shows **No recipient configured**, **Queued**, **Provider accepted**, **Delivered**, **Retrying**, or **Failed**. “Provider accepted” is not claimed delivered/read. Existing approved WhatsApp template slots remain; new template procurement is not silently part of UI work.

Permissions separate viewing delivery history, editing recipients and changing severity. Being able to acknowledge an alert does not grant the ability to redirect every future notification.

## 9. How Veyviz recognises a continuing situation

There are two input contracts and they must not be confused.

**Measurement-driven rule:** count/presence observations provide current truth for one scope. A deterministic state machine uses condition truth, observed time, coverage and the configured durations. The active-condition identity is tenant + stable rule ID + subject scope (or the particular track/visit where the rule is per-person). The episode stores the exact triggering rule revision as evidence; a new revision is not permission to create a second simultaneous incident. Presence of some person in a zone is not proof it is the same person; a same-person dwell rule additionally requires a stable track/visit ID and continuity evidence.

**Provider-originated alert:** the already-working AI alert route may send one-shot findings or an explicit provider episode lifecycle. Retry identity identifies the same message. It does not establish continued activity. An explicit `sourceEpisodeId` and lifecycle open/update/clear may support continuing grouping. When the provider gives only isolated one-shot events, preserve them and either leave condition-ended unknown or use an administrator-defined incident grouping window labelled as grouping—not as proof of the same person.

For each camera/feature/rule, one authority mode is active: Hub measurement rule OR provider classification/episode. Two engines cannot independently create duplicate base alerts for the same occurrence.

### Queue example

At 18:00 the queue rises above 10; hold timing starts. Fresh confirmations continue. At 18:02 the 120-second hold completes: one episode opens. Subsequent readings update evidence and latest value, not create another opening. When it remains at or below 10 for the configured clear duration, the condition clears. Missing observations change observation quality to evidence-lost, never clear the queue automatically. A new occurrence is allowed only according to explicit clear and cooldown rules.

Timers do not prove continued observation. The worker may trigger a hold timer only while the provider's contiguous healthy coverage supports that interval. One isolated reading followed by silence cannot prove two minutes of queue congestion.

Saving a rule while an episode is open records the configuration change and revalidates new evidence. It does not send another initial alert solely because the rule was saved. Disabling a rule records a condition termination reason such as rule disabled, not a claim that staff resolved the investigation. Changing the observed subject/scope requires explicit re-arming under the new configuration; the old evidence stays linked.

Analytics owns measurement evaluation and its runtime episode. Alerts owns the customer incident/case and staff workflow, using the episode key or a provider-event correlation. This is not a second detection engine.

## 10. An immediate alert, a later Picture Review and later descriptions

Use the source handoff's sequence:

```
Camera AI finding -> saved immutable source event -> saved alert -> notification work
                                       |
                                       +-> Picture Review of one selected image
                                       +-> later structured person/vehicle enrichment
```

The source event contains what the first AI said and is never overwritten. A later reviewer provides a separate record referencing the full original identity and exact selected artifact/hash. A later person description references the source event and local track identity. Neither enrichment changes the identity or immutable content of the base finding.

**Current intake is kept.** New optional fields cannot become mandatory on the existing deployed request overnight. A dedicated review endpoint and enrichment endpoint are added and advertised only after deployment/certification. Generic alert metadata is not treated as a verified review.

For Picture Review, the proposed new orchestration is Veyviz-owned: after the saved base alert and verified image exist, one leased review job is created for an operator-enabled, qualified reviewer. The reviewer receives short-lived authorised access to one selected image, not open camera access. This dispatcher is a new design choice beyond the source handoff and remains disabled until the vendor confirms the request/result contract and deadline. A pre-existing vendor-initiated flow may be adapted, but only one initiator is active per assignment.

Review states include queued, running, confirmed, rejected, timed out, unavailable and not requested; local advisory remains separately qualified and non-authoritative. A reviewer saying “rejected” is different from Veyviz rejecting a malformed callback. A rejected/late/unavailable review does not remove, suppress or auto-resolve the base safety alert. Human staff decide the response. No second notification is sent merely because description or review text arrived.

Early review is handled by an explicit retryable `base_not_committed` outcome; the provider retains and retries the same review until its declared deadline. No guessed camera/time association. If later an approved durable waiting queue is used, a persisted `pending` receipt is distinct from applied; do not both claim accepted and require blind resubmission.

The UI order is **What camera AI found -> Picture Review -> Evidence -> Team activity**. The same alert detail updates as permitted data arrives. All attempts stay auditable; one explicitly selected qualified result is the display projection, with other attempts available to permitted reviewers.

## 11. Where acknowledgements and resolutions live

Use the Alerts owner's database for `incident_cases`, `incident_transitions` and `staff_actions` alongside the existing alert summary. Names are target names and must be reconciled to existing models, not duplicated mechanically.

A staff action contains tenant, case/alert reference, actor ID, action ID, expected case version, from/to workflow state, reason code, bounded note, attachments by approved artifact ID, occurred/recorded times and request ID. A unique action ID makes retries safe. Version comparison prevents two managers silently overwriting each other.

Example: alert at 10:02; Ravi acknowledges at 10:04; Anita assigns an investigator at 10:05; Ravi records “person assisted” and resolves at 10:12. Those are four append-only facts. The source AI event remains unchanged. The fast Alerts list reads a current summary derived from these facts.

`conditionState` (active/cleared/evidence-lost) and `workflowState` (open/acknowledged/investigating/resolved/suppressed/reopened) are separate. Suppression changes delivery workflow under permission; it does not erase evidence. Reopening records why and which observed event or human action caused it.

## 12. Camera health: what the Connector heartbeat can and cannot prove

A Connector MQTT heartbeat proves the Connector can reach the reporting channel. It does not prove every attached camera is streaming, the image is useful, or AI is producing valid results.

For each camera, the Connector sends reachability, connection state, last decoded frame time, measured FPS/resolution, reconnect/error counters and supported transport-quality readings. Linux and Windows bundles must implement the same contract but are tested on each real platform; unsupported metrics are declared, not fabricated.

The AI service sends input-quality and output-liveness evidence: blur/illumination/obstruction where supported, last analysed frame, last valid output, applied configuration, per-feature measurable status and errors. Veyviz also observes receipt time and expected message cadence. Veyviz—not a device claiming to be offline—detects absence of expected messages.

The current-state read model has separate Connector, Camera stream, AI processing and Delivery states plus per-feature last-valid-observation time. A feature's freshness threshold depends on its approved cadence; a single global 20-second expiry cannot govern a camera with a 60-second idle heartbeat.

The UI examples are precise: “Connector connected; front-door stream unavailable,” “Video available; person analysis delayed,” or “Last known: 1 person at 23:42; current state unavailable.” If a silence rule is armed, it may create a health incident. An absence-of-person rule requires a healthy observable feed and positive absent state.

## 13. Suitability and activation are a testable product workflow

**Platform operator:** opens the existing provider/service-client administration and enables an approved feature recipe/model revision for this environment. The provider must return supported input scopes, output fields, taxonomy versions, cadence limits, image needs and tested operating envelope. No customer can upload arbitrary model code.

**Customer administrator or installer:** selects camera and feature, chooses scope and runs Check readiness. Veyviz requests the approved Connector/AI tests, stores actual measured results and safe remedy text. A role recommendation is not a passed test.

**Activation:** exact configuration applied; required signals received in a bounded trial; field/quality/latency checks pass; necessary media readback works; tenant-negative/retry checks already pass at provider level. Then activate that assignment, not the provider globally for every camera. A WARN can be accepted only if the readiness profile explicitly permits it and the acknowledgement is stored.

Checks are versioned records with PASS/WARN/FAIL/UNKNOWN/NOT_APPLICABLE, actual value, required bound, producer, timestamp, evidence reference, expiry and remediation. The profile carries measured/provider-approved numeric limits. Unmeasured limits are configuration blockers; they are not invented from generic internet advice.

Model, firmware, camera position, stream profile, privacy mask or geometry changes invalidate affected qualification evidence and trigger the appropriate limited recheck. Pure notification editing does not repeat visual qualification.

## 14. Camera roles and their supplied setup choices

Roles are versioned templates, not entitlements and not new feature engines. One primary role plus optional secondary roles; customer custom roles reuse the schema. AI suggestions need confirmation.

| Role | Recommended scopes/features | Readiness evidence |
|---|---|---|
| Home front door | Scene/door line; presence, after-hours, description | Door visible; usable image and person scale; night quality if night use |
| Home driveway | Scene/zone/gate; vehicles, parking, optional LPR | Vehicle path visible; plate suitability separately |
| Home yard | Scene/zone; perimeter, person presence | Boundary visible; outdoor occlusion/lighting |
| Indoor common area | Scene/zone; presence/count as permitted | Privacy exclusions and useful subject view |
| Entrance counter | Directed gate/corridor; exact crossings | Boundary orientation, track continuity and counting evidence |
| Queue overview | Zone/corridor; count/wait/dwell | Queue/service area visibility; wait-estimate method declared |
| LPR gate | Capture area + direction line | Plate visibility/model jurisdiction and capture quality |
| Face capture | Controlled capture area | Consent/policy, face quality; no anonymous-profile spillover |
| Parking overview | Bays/spots/lanes | Visible bays, occlusion; measured versus inferred availability |
| Traffic lane | Lane/path/gates | Lane geometry, time quality; physical calibration for speed |
| PPE checkpoint | Person checkpoint/zone | Required body regions visible; each PPE item's support |
| Perimeter overview | Zone/line/path | Boundary geometry, direction and site schedule |
| Fire/smoke overview | Scene plus exclusions | Model/domain qualification; advisory to existing life-safety systems |
| Asset/exit monitor | Spot/zone | Visible asset/exit extent and obstruction definition |

The role supplies recommended recipes, scope templates, readiness checks and help copy. Camera features are still chosen from the operator-granted set.

## 15. Exact data storage without database proliferation

Start with the existing service-owned MongoDB databases, the existing Forensics PostgreSQL database and approved media storage. Redis is transport/cache, not the long-term business source. No ClickHouse, BigQuery or pgvector is introduced in the initial programme. An alternative analytical store is a held, owner-approved investigation only after measured failure against an agreed workload/cost limit.

| Owner/store | Target records | Customer purpose |
|---|---|---|
| Topology MongoDB | Published geometry, bindings, requested/applied config, rule revisions, role assignment, site clock, readiness | See exactly what each camera should do and actually does |
| Analytics MongoDB | Acceptance receipts, source positions/gaps, exact crossing ledger, compact state/metric history, current state, runtime episodes, facts/rollups | Accurate live state, event counting and historical analytics |
| Alerts MongoDB | Immutable base source events, alerts, cases, reviews, evidence associations, action history, notification work/attempts | One explainable incident and accountable human response |
| Forensics PostgreSQL | Track identities/revisions, structured appearance/vehicle facets, searchable event/evidence references, query audit | Fast authorised retrieval without reopening every camera |
| Intelligence MongoDB | Metric definitions, analysis runs, baselines, findings, recommendations/actions, summary revisions, frozen evidence bundles | Reproducible advice and report continuity |
| Reports owner store | Report definitions/runs/artifact references/delivery/audit | Render and deliver prepared facts, not duplicate source databases |
| Approved object store | Verified evidence/artifacts and recordings under policy | Safe playback with expiry/deletion state |

Transaction boundaries are per actual database owner. A source alert, alert summary, evidence association and its delivery work can be committed in the Alerts owner's transaction; an uploaded object is pre-validated and linked there but is not part of a MongoDB transaction. Analytics commits its episode and outgoing fact in its transaction; Alerts consumes idempotently. Do not claim a single atomic transaction across Mongo, PostgreSQL, object storage and message providers.

## 16. What is compacted and what must never be dropped

**States:** present/absent or healthy/degraded can form contiguous periods. Equal readings at different times are freshness evidence, not duplicate events. A gap creates an unknown interval; it cannot be filled by extending the last state.

**Numerical observations:** preserve meaningful changes, timestamped quality boundaries, bounded checkpoints and exact sufficient aggregates for promised reports. Time-weighted means require duration weights, not the average of change-only samples. Percentiles require retained distributions/mergeable sketches or underlying samples with explicit approximation labels. Min/max/average alone cannot reconstruct exact percentiles or arbitrary future threshold durations.

**Discrete crossings, accepted base alerts and staff actions:** each unique event must remain represented exactly. D03's five-second history sampler must not survive under the name “compaction.” Batch inserts are permitted; losing a delta is not. The ZIP fixture of 1,000 deliveries with 50 duplicate IDs must retain 950 unique events and exact sums.

**Evidence and tracks:** default to one best approved crop for enabled search, with an explicit optional context/alternate crop tier. Do not store every video frame. Base-alert images governed by the new Edge handoff become Veyviz-owned evidence after verified receipt; older provider-owned artifact assumptions do not override that requirement. Track-only image custody is declared per certified integration, never presumed.

**Retry receipts:** bounded technical records survive at least the accepted retry window plus agreed recovery margin. A suggested 48 hours from previous plans is not a universally approved retention requirement. Ingest progress is the highest *contiguous* committed sequence per producer generation/partition, with gaps and recent per-event hashes. Receiving sequence 103 does not prove 102 arrived. Batch receipts alone cannot protect against the same events being regrouped into a new batch.

**Redis:** process all logical frames; batching reduces entries/network overhead, not underlying data bytes or evaluation work. Batches stay tenant-bound and respect delay/size caps. `XADD` is transport acceptance, not proof of a saved customer alert; `XACK` follows durable outcomes. Redis trimming preserves all required groups' pending and undelivered work. Use only commands supported by the measured deployed Redis version. A finite buffer cannot guarantee infinite outage recovery: supplier spool/backpressure, capacity alarms and explicit exhausted-buffer failure are required. [TECH-R]

## 17. Example: original alert now, person description later

At 23:42 the provider sends source event `DET-781` for the front door. Veyviz saves it and the alert immediately. A qualified review for exactly its selected image arrives at 23:42:04. A completed person-track summary arrives at 23:42:31, then a higher-quality attribute revision later.

The track's stable identity includes tenant, provider, producer generation, camera and local track ID. Each enrichment has its own event/revision identity and `baseRef` to the original finding where association is known. A retry of the same revision with changed content is a conflict; improved attributes use a new revision. The immutable original statement and earlier revisions remain.

Forensics upserts a fast current searchable projection and keeps revision lineage. Search may initially show “Description pending” on an alert-linked result; later it gains “red upper clothing; black backpack.” The source event does not wait for these attributes, and review disagreement does not rewrite them as certain truth.

No natural-language description can supply hidden certainty: each facet has observed/unknown/not_supported/not_visible state and confidence where the provider supports it. Absence of a bag detection does not prove no bag unless the contract reports an explicit visible-negative result.

## 18. Search from request to response

Search does not require a new database for every feature. A small allow-listed tool set routes to existing data owners:

- `search_tracks`: Forensics PostgreSQL person/vehicle metadata and revisions.
- `search_events`: Alerts/incident owner, optionally an authorised Forensics read projection.
- `search_recordings`: Recording owner.
- `get_event_story`: assembles permitted source, rule, review, action, notification and evidence references from their owners.
- `get_metrics_and_findings`: Analytics/Intelligence typed facts, never arbitrary SQL.

Needle2 is a proposed typed request interpreter, not a necessary step for filters/buttons and not the database engine. Its tool definitions constrain valid fields/operators; they do not pre-enumerate every combination. The backend validates nesting/limits, resolves site-local time, adds authenticated tenant and permitted camera/scope predicates, and compiles parameterised queries. A larger LLM is unnecessary to return matching rows. A narrative is optional and evidence-bound.

For “red upper clothing and black backpack,” both backpack type and black colour must match the **same accessory object**. PostgreSQL JSONB structured containment or a normalised accessory child table provides this relation; separate global `accessory_types` and `accessory_colors` arrays alone are insufficient. [TECH-P]

Search results show thumbnail, exact occurrence time, camera/location, safe matching reasons, data/evidence state and Play. They do not expose internal similarity scores or storage credentials. Pagination is stable and signed to query/scope. Permission is rechecked when opening a result, streaming an image or exporting a clip; a search authorisation snapshot is not permanent access.

## 19. Every part has access control

Reuse effective access and the existing permission catalogue. New names in this programme are proposed semantic keys until the Contract/IAM owner maps them into actual grants. Never infer powers from a role label alone.

Platform operator may grant modules and inspect service qualification under scoped administrative permission; it does not automatically receive unrestricted customer evidence. Tenant administrator may configure their own cameras/rules/types/recipients subject to granted modules. Installer may configure assigned cameras but not redirect notifications or view unrelated forensic history. Responder may acknowledge/assign/resolve within scope. Viewer may read only authorised results. AI and Connector principals use separate machine identities and exact purposes; they cannot act as human staff.

Apply the check at navigation, page/server route, domain action, list filter, aggregate, realtime subscription, media view, report build, export and replay. A hidden button is not access control. Dashboard counts cannot reveal hidden cameras. PWA offline storage excludes evidence, authentication responses and personal search results by default; logout/tenant switch clears sensitive client state. Never cache an unsafe authorised API response merely to improve offline appearance.

## 20. Dashboard — exactly what changes

Extend the existing `hub-dashboard.tsx` shell and secure media/alert components. The backend composes a module manifest using operator grants, user permissions, chosen site, configured assignments and actual source quality. The client renders that manifest; it does not guess capabilities from “home” or “mall” text. [GH05–GH07]

A home with front-door person monitoring, driveway vehicles and Camera Health sees status, active incidents, favourite camera previews, recent activity, camera/AI health, pending setup and authorised search/recordings actions. Queue, commercial footfall and floor capacity modules are absent because they are not assigned—not displayed as empty upsells. A business granted queue analytics sees the queue module once a relevant assignment exists; if assigned but unavailable, it shows a truthful unavailable/setup state.

Order: attention-required items first, then favourite camera previews, activity, health/setup tasks, then optional analysis. “No incident received” is not “All safe.” With an offline camera the summary reads “Monitoring incomplete: 1 camera unavailable.” Counts and denominators use only the user's authorised scope.

Module controls map to real actions: incident badge -> filtered Alerts list; card -> same Alert detail; camera preview -> authorised Live view; health warning -> camera health detail; setup task -> existing Drawing route with camera selected; report tile -> saved report; search -> existing Forensics search mode. No decorative button lacks an action contract.

Preview cost is bounded: start with authorised snapshots; start the established low-bandwidth stream only for visible/user-selected previews; pause hidden tabs and offscreen players; cap concurrent streams using a measured client profile. Do not autoplay HD AI feeds for every camera.

## 21. Image first, function map second, implementation third

Every changed/new view follows this gate. It applies to ZIP repair screens as well as the dashboard and later forms.

1. Capture the existing authorised screen and reusable design tokens. Do not invent an existing screen or use another tenant's evidence.
2. Generate the proposed view as an image, using the actual current brand/components and synthetic non-sensitive content.
3. Map each visible element to an element ID, permission, data source, event, backend owner/command, next screen/state, empty/error/loading condition and automated/manual test.
4. Review the image and map together. A beautiful element with no implementable data/action is removed or marked future; it cannot become a dead control.
5. Discover and read the actual installed image-to-code/design skill in the execution environment. Record its path/version. Product Design was discoverable as installed in this chat; that is not proof of a Codex skill path or invocation. If the execution environment lacks it, hold UI coding while backend work continues; do not claim it was used.
6. Convert the approved image into semantic React components within the existing Tailwind/Radix/next-intl system. Text remains translatable DOM text, not a flattened picture.
7. Compare implemented screenshots at the image viewport and at mobile/Arabic/long-text layouts. Record reviewed differences for accessibility and responsive reflow. Pixel similarity alone does not prove function.
8. Store image checksum, mapping checksum, implementation SHA, UI test evidence and human approval in the design manifest.

This planning package contains per-screen generation briefs and functional maps. It does **not** claim that all 94 screen images have been generated or approved. No UI lane may mark the image gate complete without actual image files and review evidence.

### Proposed layout rules to validate in the image review

Use the existing semantic colour/font tokens first. Proposed spacing is a 4px base with 16px mobile and 24px desktop content gutters; 16/24px card padding; 12/16px form gaps; at least 44px primary touch rows. Do not rebrand the whole application. Desktop rule editor: measured form area plus readable preview; mobile: one column with sticky Save/Cancel not covering validation text. Numeric input carries its unit next to the value. Severity bands are rows with clear inclusive boundaries, not an unlabeled graph. Arabic uses logical spacing and RTL layout, but does not reverse camera image geometry or crossing directions. These are design proposals to approve, not falsely claimed measurements of the current UI.

## 22. Timezone and reporting day

When a site is first configured, suggest the browser's IANA timezone using `Intl.DateTimeFormat().resolvedOptions().timeZone`. Ask the authorised site administrator to confirm it because a remote operator's laptop may not be at the camera site. Keep viewer display zone separate from the site's business zone. [TECH-T]

Store site timezone, business-day start, effective-from time, version and confirming actor. Use UTC instants for events plus that versioned business context. Rules, daily totals, charts, reports and “last night” search resolve through the same site-time service. Do not silently reset direct counts at midnight or 07:00.

For DST, nonexistent/ambiguous local inputs require explicit validation/disambiguation. A business day can be 23 or 25 hours. A site-zone change affects future windows; historical report snapshots keep their original interpretation. Multi-site comparisons name each site timezone or use a clearly selected common display window. Offline/aged browser preferences never rewrite site policy.

## 23. All packages follow one complete lifecycle

Every feature row in `controls/FEATURE_LIFECYCLE_MATRIX.json` names scope choices, provider inputs/outputs, setup controls, rule templates, typed seriousness modes, observation/history family, user result screens, permissions, qualification checks and release. This prevents “PPE supported” from meaning only a detector exists.

Platform operator grants -> tenant admin chooses camera -> role suggests templates -> feature qualification -> scope/setup -> desired/applied evidence -> activate -> observations -> optional rules/alerts -> evidence/actions -> analytics -> disable/retire with retention. This applies to every listed People, Footfall, Activity, Face, LPR, Perimeter, Safety, Vehicle, Camera Health, Retail and Gated capability.

Identity-sensitive Watchlist, face attendance and Possible Journey remain explicitly governed and separate from anonymous aggregate analytics. No new employee-productivity observer is authorised. Group Re-ID, open-ended theft/fight/abnormal activity and retail interactions remain future scope; no constant cross-camera compute is required for a home or ordinary search.

## 24. Business Meaning, advice and reports without harming monitoring

Analytics owns calculations from exact crossings, observable-state history, distributions and health intervals. Intelligence stores outputs: metric definitions, analysis runs, baseline snapshots, findings, recommendation/action history and frozen LLM bundles. It is not a second raw-video store. Reports reads owner-provided snapshots rather than private copies of foreign collections.

Daily is the scheduled default; six-hour is operator-enabled; weekly/monthly re-calculate actual current totals. Technical hourly bins may be produced when an exact crossing/report contract requires them; that does not create hourly LLM jobs. The data handoff's required hourly numerical proof is retained, rather than erased by the “no hourly summaries” instruction.

A finding has evidence and state: new, acknowledged, investigating, action planned, unresolved, resolved, dismissed or reopened. A recommendation and a customer's action are separate records with actor/version/time. Later analysis can evaluate a recorded action but must not invent staffing data or claim causation from correlation.

Learned rule changes are **advisory only**. The administrator opens a suggestion, reviews its facts and historical effect, and deliberately creates a new rule revision through the normal permission-checked form. No auto-tuning mode or background threshold editing is included.

The writer receives one sealed fact bundle plus approved older summaries marked memory-only. A returned matching seal proves association, not truth of arbitrary prose. Use constrained claim outputs bound to fact IDs and deterministic calculation/rendering; reject unsupported numbers, reversed comparisons, hidden missing-data caveats and causal claims. If source facts are unsafe/incomplete under the approved policy, show facts/coverage and withhold writer narrative. Reports still work without LLM text.

Jobs have bounded per-tenant/global concurrency, query time/range caps, query cancellation, fair scheduling, model budgets and a kill switch. No current-state, rule or notification transaction waits for a writer or PDF renderer. Measurements, dimensions, window definitions and backtest information retained must be sufficient for each promised result; mark approximations explicitly.

## 25. Staging delivery and agent organisation

Preserve the existing VIP1 integration branch if it is still the active programme. Inspect worktrees and ahead/behind commits before creating anything. Use one writable worktree per lane; source packages are read-only. A central coordinator owns scope, task state and deployment scheduling. One Contract/IAM steward owns shared schemas, permission catalogues and RPC registration. One integration steward owns root exports, lockfiles and shared registration files. One deploy steward alone mutates the staging runtime.

Exclusive resource leases include code paths, database migrations, shared translation files, global navigation/tokens, fixture data and the staging deploy. Disjoint worktrees do not make changes to the same file safe. D01/D02/D03/D08 share Analytics and run under one coordinated owner, not competing writers. E01/E02/E04/E05/E08 share Alerts and use one owner or explicit non-overlapping subfiles. Backend and UI may run in parallel from a locked DTO/fixture set; shared DTO changes go through the Contract steward.

Each release has local tests, merge-result tests, image/function-map evidence for altered UI, signed-off migration plan, one frozen source SHA/digest set, narrow staging deploy, live canaries and actual human manual verification. Manual verification is a human record; agents do not self-sign it by running Playwright. If blocked, report that exact release gate; independent work may continue but the release is not declared passed.

No deployment or AI provider qualification has been executed while producing these files. The owner has requested staged execution; the supplied original handoffs' no-deployment clause is preserved as historical document scope, while the new coordinator follows the current repository's approval and deploy rules. Sensitive DNS/secret/destructive changes remain separately controlled. Tests use dry-run providers or dedicated recipients: never the owner's real contact list.

## 26. Limits, conflicts and approvals that remain real

The 28 source decisions are not silently marked “settled.” `controls/DECISION_DISPOSITION.md` records a concrete engineering proposal, governing owner instruction and the remaining approval/measurement gate for each. Missing supplier parameters block that feature's activation, not unrelated code or safe tests.

The ZIP describes a mall entry/exit estimate while an earlier repo decision insisted direct occupancy never be derived. Both are reconciled by different named metrics: `area_people_count` is direct; `mall_occupancy_estimate` is an optional estimate requiring an approved complete exterior boundary set and explicit opening baseline. Never label the estimate direct occupancy or silently sum overlapping cameras. Until site policy is present, show unavailable.

Staging is a developer environment, so obsolete paths need not receive permanent compatibility support. However, the latest ZIP explicitly preserves the current AI alert/evidence path during additive migration. That is an integration sequence to avoid losing today's supplier messages—not a requirement to carry V1 forever.

New IDs, routes, collection names and default profiles in this package are **target specifications**, not claims that deployed handlers already accept them. The reconciliation pack maps each to current source, tests and provider acceptance before activation. This is how the programme is practical without pretending unmeasured facts are confirmed.

## 27. Evidence register

Repository evidence [GH01–GH07] is recorded with pinned paths in `source_evidence/VERIFIED_BASELINE.json`. The attached Data handoff explicitly audits the same branch SHA and does not claim live tenant measurements. Both originals and every original job/test remain in the package.

Primary technical references used for mechanism checks:

- [TECH-R] Redis Streams documentation: `https://redis.io/docs/latest/develop/data-types/streams/`. Confirm the deployed version before using any newer command. Acknowledgement and entry deletion are different operations.
- [TECH-P] PostgreSQL JSON functions: `https://www.postgresql.org/docs/current/functions-json.html`. Structured accessory predicates must bind attributes to the same item; parameterise all user values.
- [TECH-T] MDN Intl.DateTimeFormat.resolvedOptions: `https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/resolvedOptions`. Browser detection is a suggestion, not proof of site location.
- [TECH-M] MongoDB transaction and TTL documentation: inspect the execution environment's server/driver compatibility. TTL cleanup is asynchronous and never the authority for access-after-expiry or legal holds.

The documented design mechanisms require tests against this repository and supplier. Primary documentation alone is not a Veyviz certification result.
