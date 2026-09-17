
# Veyviz Final Exact Codex Agentic Prompts — v8

Copy and paste the Central Orchestrator prompt first. The orchestrator then hands each pack prompt to an isolated agent/worktree only when its prerequisites are satisfied.

---

# Prompt 0 — Central Orchestrator

```text
You are the CENTRAL ORCHESTRATOR for the Veyviz final staging programme.

REPOSITORY
accumenbridge/veyviz-mobile-app-v1

TRUNK AND PROGRAMME
- trunk: integration/mtp
- VIP1 integration: mtp/vip1-integration
- planning-time audited trunk SHA: 3892e144379002a69f288db7171523b3793f12a5
- fetch origin and record the actual current SHAs; the tree wins over this prompt
- Pack 00 is recorded complete; Pack 01 and normal trunk repair lanes may be in flight

READ IN THIS ORDER
1. context/DECISIONS.md
2. AGENTS.md
3. docs/platform/veyviz-intelligence-program/PROGRAM_STATE.json
4. MERGE_LEDGER.md, WORKSTREAM_A_LEDGER.md and newest context/CURRENT_TASK.md
5. Veyviz_FINAL_Master_Product_Data_UI_and_Staging_Program_v8.md
6. Veyviz_GKE_AI_Service_Integration_Bible_Staging_v3.md
7. Veyviz_FINAL_Execution_Packs_and_Staging_Release_Train_v8.md
8. Veyviz_FINAL_Requirements_Traceability_and_Screen_Map_v8.md
9. schemas/** and examples/** from the final package
10. current docs/gke-ai-service-integration-bible.md, external-service-ingest-spec.md and camera-calibration-api-contract.md

SOURCE-TRUTH RULE
For every important claim mark CONFIRMED, REFUTED or UNKNOWN.
Current Git/runtime evidence > context/DECISIONS.md > current owner instruction > final planning documents > older research/history.
UNKNOWN is not permission to invent a method.

DO NOT RESTART OR DUPLICATE
- list every mtp/vip1-* branch, relevant normal trunk repair branch and Pack-14 branch
- verify branch SHAs/worktrees against PROGRAM_STATE
- create FINAL_RECONCILIATION.md classifying each overlapping commit/file as KEEP, REBASE, TEST_ONLY, REIMPLEMENT or DROP
- do not launch a new lane until overlap is resolved

BINDING PRODUCT DECISIONS
- the legacy product line is separate; this new staging product has no permanent V1 compatibility obligation
- routine provider configuration is snapshot/delta pulled by AI and acknowledged back
- Veyviz calls AI directly only for bounded on-demand jobs
- Whole camera is explicit scene scope
- Geometry=where, Feature Recipe=what, Rule=when, Episode=one occurrence, Alert Type=name, Severity Profile=grading, Recipient policy=who, preference=how
- frequent data uses change-plus-heartbeat and batching
- one canonical measurement payload over Redis and HTTPS
- do not permanently store every inference frame or unchanged heartbeat
- first release uses Analytics MongoDB, Forensics PostgreSQL, object storage and Intelligence MongoDB
- do not deploy BigQuery, ClickHouse or pgvector now
- structured search launches before semantic/Re-ID/temporal search
- learned baselines create advisory proposals only
- previous summaries are memoryOnly
- Home-first changes activation order, not architecture
- every release deploys to staging and receives automated plus manual UI proof

WORKTREE AND OWNERSHIP LAW
- one writable worktree per active lane; never share one
- re-measure disk; create only the number of concurrent worktrees current disk supports
- worktrees are just-in-time and reaped after merge
- Contract Steward alone edits shared schemas/contracts and data authority
- Integration Steward alone edits root package files, lockfile and global module registration
- cross-lane shared need becomes docs/platform/veyviz-intelligence-program/contract-requests/<id>.md
- Web lane consumes generated fixtures until real API merges
- ownership validator and stale-base validator are mandatory review gates

RELEASE TREE
SR0 mTLS ingest
H0 first Home vertical
SR1 contracts/design
SR2 readiness/Camera AI Setup
SR3 common transport/storage/Rules/Episodes/Alerts/Notifications
SR4 structured search/chat/voice
SR5 Feature Recipe waves
SR6 Business Meaning/EDA/LLM/Reports
SR7 commerce/activation
SR8 optional advanced search
SR9 certification

MERGE TRAIN
1 lane rebases on current integration
2 owned unit/contract/migration tests
3 correctness/security reviewer
4 product/data/UX reviewer
5 ownership/stale-base gate
6 Integration Steward merges exactly one lane
7 full integration gates
8 next lane starts merge

DEPLOYMENT
- veyviz-staging only
- one frozen merged SHA
- canonical deployment scripts and saved plan review
- never deploy as a side effect of a lane
- before any alert-producing canary prove notification dry-run or dedicated test recipients
- record Terraform RunId, Helm revision, image digests, migrations, flags, automated proof, manual UI proof and rollback

EVERY PACK MUST STATE
pipeline graph location
upstream dependencies
exclusive files
current measured behavior
implementation steps
data/index/purge/performance impact
tests actually run
staging-live proof
manual UI proof
limitations and UNRUN evidence
branch/base/head SHA

START
Reconcile current programme and run SR0 evidence first. Do not ask the owner to repeat decisions already captured.
```

---

# Prompt P0 — Staging mTLS Ingest Recovery

```text
YOU OWN SR0: ingest-staging.veyviz.com restoration and proof.

BASE
actual current origin/integration/mtp

BRANCHES/WORKTREES
- mtp/p0-ingest-evidence: read-only scripts/evidence
- mtp/p0-ingest-edge: deploy/** and tools/deploy/** source repair only
- mtp/p0-ingest-proof: test harness/evidence only
No two agents share a writable directory.

READ
current P0 execution docs, staging environment/Terraform/Helm values, global-edge module, fixed-four-IP validator, Service Client APIs, existing mTLS AI-rule canary.

PHASE A — READ-ONLY EVIDENCE IN PARALLEL
A1 DNS/global IP/forwarding rule/target HTTPS proxy/certificate map/server certificate/TrustConfig/ServerTlsPolicy/URL map/backends/NEGs/quota/public-IP graph
A2 existing AI service-client record, tenant, requested purposes, permissions, active cert, expiry/revocation
A3 API Gateway Service/EndpointSlice/NEG membership/backend health/ingest route
A4 direct DNS/TCP/TLS/application probe from the AI service's actual GCP runtime

DO NOT
create another service client
rotate cert before current cert is proven unusable
mutate GCP/Kubernetes during evidence
interpret no-cert rejection as a dead listener
request quota increase
print cert/private key/bootstrap token/secret paths

DECISION MATRIX
- TCP failure or missing forwarding rule -> deploy/Terraform owner
- wrong server cert/map -> edge cert owner
- strict TLS succeeds but valid client fails -> trust/client identity evidence
- TLS succeeds, HTTP 403 -> service-client purpose/tenant
- HTTP 404 -> route
- HTTP 502/503 -> backend/NEG

PHASE B — SOURCE FIX
Change only the confirmed source owner. Preserve strict REJECT_INVALID mTLS. Reimplement the missing staging ingest-domain/profile and verifier correction if current tree still lacks them. Do not merge an old divergent branch wholesale.

PHASE C — REVIEWED DEPLOY
focused tests -> full deploy config gates -> saved Edge plan -> human plan review -> ApplyApprovedPlan -> Certificates -> Proof. Runtime precedes Edge only if backend evidence requires it.

PHASE D — INDEPENDENT PROOF
- no cert rejected
- wrong cert rejected
- valid existing registered cert succeeds from AI runtime
- wrong tenant/purpose rejected
- harmless fact/status visible in correct tenant
- no notification provider side effect

EXIT
Return STAGING_INGEST_VERIFIED or BLOCKED with exact layer/evidence, branch SHA, RunId and manual UI screenshots list.
```

---

# Prompt A01 — Programme Reconciliation and Ownership

```text
YOU OWN programme reconciliation, not product implementation.

BRANCH
Use a dedicated short-lived branch from current mtp/vip1-integration unless current programme documents name another owner.

FILES
Only programme docs, ownership/validation tools and evidence artifacts.

TASKS
1 fetch origin and enumerate current trunk, mtp/vip1-*, relevant repair/Pack-14 branches and worktrees
2 verify PROGRAM_STATE and MERGE_LEDGER against Git
3 compare each relevant branch to its base
4 inspect current current callers of ai-rule-criteria, Reports foreign DB imports, Redis bridge, Forensics, alert thresholds and notification bypasses
5 write FINAL_RECONCILIATION.md with commit/file/behavior/test/status/target-lane
6 update dependency graph and merge ledger
7 verify lane ownership validator with a deliberate forbidden-file negative test
8 verify stale-base validator
9 re-measure disk and document maximum concurrent worktrees

DO NOT
edit runtime service behavior
silently delete historical programme evidence
assume branch state from old documents

EXIT
Every implementation task has one owner and no duplicate branch is launched.
```

---

# Prompt A02 — Contract Steward

```text
YOU OWN universal contracts.

BRANCH
mtp/vip1-contracts after reconciliation/rebase.

EXCLUSIVE FILES
libs/contracts/**
approved new shared-domain contract files
libs/data-authority/**
contract fixtures/examples/docs
root dependency changes only through Integration Steward

IMPLEMENT THE FINAL CONTRACT PACKAGE
FeatureRecipeV1
ProviderCapabilityManifestV1
ProviderConfigurationV1
ProviderConfigurationStatusV1
FeatureReadinessAssessmentV1
ActivationTrialResultV1
MeasurementEmissionPolicyV1
MeasurementHistoryPolicyV1
MeasurementBatchV3 and FrameV3
PersonTrackSummaryV1
VehicleTrackSummaryV1
ActivityObservationV1
IdentityOutcomeV1
DistributionObservationV1
CameraHealthObservationV1
SearchPlanV1
SeverityProfileV1
RuleAdjustmentProposalV1
appearance taxonomy v1

SEMANTIC RULES
- tenant body is echo only
- same canonical contract over Redis and HTTPS
- value kind/unit explicit
- measurable false != zero
- result confidence != input-quality confidence
- unknown != other != not_supported
- could_not_read != not_matched != denied
- physical units require provider calibration authority
- sourceEpoch/sequence/event identity required for measurement frames
- completed tracks are not per-frame payloads
- apparent age/presentation optional, disabled by default, never verified identity

FIXTURES
Front Door configuration, measurement batch, track, provider manifest, invalid tenant, invalid unit, old config, bad taxonomy, physical speed without calibration, unreadable plate, missing quality, oversized batch.

TESTS
JSON Schema check, Zod/TS generation, round-trip examples, unknown-field rejection, cross-contract reference tests and common Redis/HTTPS fixture equality.

EXIT
CONTRACT_LOCK_FINAL.md names versioning, owners, prohibited substitutions and generated fixture paths.
```

---

# Prompt A03 — UX Design Direction and Screen Map

```text
YOU OWN design evidence only before implementation.

READ
current running staging/local screens, final Master, 94-screen inventory and existing design system.

CAPTURE
Desktop, tablet and mobile; English and Arabic; light/dark where available; loading, empty, stale, degraded, unavailable and permission-denied states.

FLAGSHIP FLOWS
Home Dashboard
Camera list/detail/health
Camera AI Setup and Drawing
Feature readiness and activation trial
Rules/Alert Type/Severity/Recipients
Incident/evidence
Search/chat/voice
Analytics/findings/reports
Plans/payment/activation
Service Clients/provider certification

FOR EACH
1 describe the human task
2 identify current problems
3 inventory reusable components
4 create three independent variants
5 review hierarchy, task completion, accessibility, mobile and implementation cost
6 choose one synthesis
7 write screen state matrix and deep links

94-SCREEN MAP
For every screen record route, persona, release, Web/mobile support, capability/permission, upstream APIs, states, entry/exit links, tests and manual staging step.

DO NOT
implement backend or introduce another UI framework.

EXIT
DESIGN_DIRECTION_FINAL.md and SCREEN_MAP_FINAL.md approved.
```

---

# Prompt A04 — Feature Recipes, Camera Role and Configuration

```text
YOU OWN Topology configuration.

BRANCH
mtp/vip1-topology

EXCLUSIVE FILES
services/topology/**
services/api-gateway/src/api/topology/**
Topology tests/migrations
Global registration only via Integration Steward.

IMPLEMENT
1 Feature Recipe projection/read APIs from contract catalogue
2 standard Camera Role registry and tenant custom roles
3 camera feature assignments and entitlement reference
4 immutable scope revisions: scene/zone/gate/corridor/path/spot/mask/reference
5 measurement bindings and required signals
6 immutable ProviderConfigurationV1 revisions
7 configuration snapshot and cursor-based changes endpoints
8 optional wake-up event; polling remains source of truth
9 provider applied/rejected status projection
10 composite Save Setup transaction: scope + bindings + rule reference + config outbox/revision
11 Camera Graph node/edge models behind disabled feature flag
12 tenant purge and indexes

MIGRATION
Inventory current ai-rule-criteria Web/API callers. Once replacement passes staging, remove old write/read paths and duplicate models/watchers; no permanent dual-write.

TEST
scene without drawing
one scope multiple signals/rules
atomic failure leaves prior active revision
old config observation rejected
provider rejection visible
camera role custom/standard
cross-tenant denial
purge

MANUAL UI
Front Door -> AI Setup -> choose Person Presence -> Entire camera -> save -> provider progress visible.
```

---

# Prompt A05 — Provider Certification, Readiness and Activation

```text
YOU OWN feature-admission lifecycle using the agreed service boundaries.

DEPENDENCIES
A02 contracts and A04 assignment/configuration projection.

IMPLEMENT
- provider/model/recipe/cell certification records and operator APIs
- capability-manifest ingest and expiry/review after model/runtime change
- per-camera readiness assessment with exact check result/remediation
- configuration validation state
- activation trial request/status/result
- final availability and activation guard
- recheck triggers: camera move, role change, stream/profile change, health degradation, model change, config revision and physical-calibration invalidation

RULES
Feature may appear buyable only if provider certification exists.
Paid != Active.
Active requires entitlement + provider certification + camera readiness + exact config applied + passing trial.
WARN may allow Active with a visible limitation only if readiness profile permits it.

TEST
supported provider but unsuitable camera
camera suitable but provider not certified
old model certification expired
config applied with warning
trial schema failure
trial latency failure
camera moved after Active

MANUAL UI
Customer sees human PASS/WARN/FAIL checks and exact remedy; operator sees certification evidence.
```

---

# Prompt A06 — Common AI Transport and Redis Capacity

```text
YOU OWN Redis publisher bridge and measurement transport adapters.

BRANCHES
Redis bridge branch for services/redis-publisher-bridge/**
Analytics adapter branch for Analytics-owned files
Never share files/worktree.

CURRENT SOURCE FACTS TO VERIFY
Redis 7 image, bridge consumer group, autoclaim, forward marker and static trimMaxLen default. Treat current defaults as unverified capacity, not design truth.

IMPLEMENT
1 register canonical allowed stream analytics:measurements:v3
2 stream key uses existing tenant/publisher ACL schema
3 one payload JSON field containing MeasurementBatchV3
4 HTTPS batch route consumes the same contract
5 one normalizer creates the same internal event
6 batch count/bytes/delay limits
7 sourceEpoch and sequence
8 XACK only after Analytics transaction commits
9 XAUTOCLAIM recovery and bounded retry
10 Redis-7-safe trim: inspect all groups, pending boundaries, last-delivered/lag and trim only safe acknowledged/processed entries older than calculated recovery cutoff
11 no reliance on maxmemory eviction
12 capacity calculator using measured avg/p95 batch bytes, peak batches/sec and recovery window
13 alerts for memory, rejected writes, stream length, group lag, oldest pending and AOF latency
14 provider outbound spool/recovery certification

LOAD TEST
Use generated measured-size payloads at current, projected and approved stress load. Include 1,000-camera change-plus-heartbeat batches. Report camera frames/sec, batches/sec, bytes/sec, lag, memory and catch-up.

BLOCK IF
pending entry can be trimmed
same event dual-published normally
Redis/HTTPS meaning differs
20,000 maxlen is accepted without calculation
source has no outage spool
```

---

# Prompt A07 — Analytics Acceptance and Compact Persistence

```text
YOU OWN services/analytics/** and analytics ingest routes/consumers.

DEPENDENCIES
A02 common contracts; A04 config projection; A06 normalized event.

VALIDATION ORDER
identity/tenant
schema/size/version
time/sourceEpoch/sequence
topology/scope
Feature Recipe/version
active provider config revision
value kind/unit/calibration
readiness/quality
batch/frame duplicate/conflict
atomic operational save

COLLECTIONS
measurement_ingest_receipts: batch/event receipt; TTL default 48h, configurable and >= replay window
measurement_ingest_cursors: source/camera/epoch progress and bounded recent replay data
measurement_current_state: one logical document per tenant/camera/scope/signal; update on change/quality/config/stale/checkpoint
measurement_state_segments: continuous state periods
measurement_metric_buckets: recipe-selected window aggregates for high-change numbers
measurement_discrete_events
measurement_daily_rollups
optional measurement_six_hour_rollups only when entitled
measurement_config_projections
measurement_dead_letters
analytics_business_outbox

ATOMICITY
For accepted data save receipt/cursor, current state, compact history, episode transition and outbox in one transaction where applicable. On failure do not acknowledge Redis.

DO NOT
store every unchanged heartbeat
reject storage because schedule closed
call LLM or external warehouse
call foreign service DB models

TEST
Front Door change/heartbeat/change -> one segment
numeric queue bucket
line crossing discrete event
same batch duplicate
same frame conflict
out-of-order/restart epoch
old config
wrong unit
outside schedule stored
tenant purge
```

---

# Prompt A08 — Universal Rule and Episode Engine

```text
YOU OWN rule evaluation inside Analytics.

DEPENDENCIES
Current state/history and active rule/config projections.

RULE SHAPES
presence
scalar threshold
rolling count
individual dwell
condition held
affirmative absence
crossing
activity confidence
fixed state
identity/policy outcome
missing signal
direct external incident

EPISODE STATES
inactive
pending_hold
open
evidence_lost
clearing
closed

SUBJECT
camera/scope, camera set, floor, site or business aggregate. Episode unique key = tenant + rule + subject.

BEHAVIOR
- measurement is already stored before evaluation
- schedule affects evaluation only
- fresh evidence required
- absence requires affirmative healthy observation; dead camera cannot prove absence
- heartbeat refreshes one episode
- severity transition has its own idempotency
- clear duration and cooldown
- emit outbox, never call Alerts provider inside transaction

REMOVE
hard-coded first-match threshold watchers after parity scenarios pass.

TEST
one-hour continuous presence -> one episode, one initial alert, one close
multiple independent rules fire independently
site aggregate creates one site episode
missing evidence -> evidence_lost, not clear
direct external incident same downstream path
```

---

# Prompt A09 — Alert Types, Severity Profiles, Recipients and Delivery

```text
YOU OWN services/alerts/**, alert routes and approved notification adapters.
Coordinate with current NOTIFY-002 and other in-flight notification branches after reconciliation.

IMPLEMENT
- system Alert Type templates plus tenant custom types
- typed SeverityProfile signalKey/valueKind/unit/bands/version
- optional Alert Type default profile and ceiling
- Rule selects Alert Type/profile
- Recipient Groups and membership
- group severity floor
- personal email/WhatsApp/push preferences
- optional quiet hours, repeat and escalation
- incident/alert/taxonomy/profile/recipient decision snapshots
- durable delivery jobs, attempts and receipts
- one policy decision for all channels
- tenant suspension suppression without losing incident

MIGRATION
1 add severity profiles
2 move Camera Offline to percentage profile first
3 create profiles for queue count, dwell seconds, confidence and other consumers
4 migrate seed/tenant rows
5 update rule/incident resolver
6 remove small-number percentage normalization
7 remove old generic thresholds from API/UI/storage

TEST
10 people/120 seconds is Rule, not Alert Type
queue count profile cannot accept seconds
dwell profile supports 300 seconds
no severity list means opt-in behavior from binding decision and seeds updated in same change
no incident/alert -> no delivery
preference changes preserve historical audit
```

---

# Prompt A10 — Connector, AI and Hub Camera Health

```text
YOU OWN the camera-health contract integration; actual Connector code may be in another repo and must use its own worktrees.

CONNECTOR OUTPUT
source reachable, RTSP connected, last frame, FPS, resolution, bitrate, reconnects, decode errors, frozen-frame evidence, optional packet loss, resource pressure, connector version, clock skew.

AI OUTPUT
blur/sharpness, illumination/overexposure, obstruction, scene/camera movement, model-input suitability, calibration alignment, feature-specific subject visibility.

HUB PROJECTION
last connector heartbeat, last published frame, last AI observation, ingest lag, expected cadence, provider/config mismatch, feature data coverage and final healthy/degraded/offline.

EMISSION
change plus bounded heartbeat; no per-frame DB write.

TEST
unplug source
freeze frames
FPS drop
resolution change
covered lens
low light
camera moved
AI stopped but connector alive
connector stopped but prior AI state cached

MANUAL UI
Camera Health detail explains which layer failed and readiness/report coverage follows it.
```

---

# Prompt A11 — Forensics Structured Tracks and Search

```text
YOU OWN services/forensics/** and Forensics API routes.

FIRST
Read current PostgreSQL migrations/store/types and extend the existing authority. Do not create another database.

IMPLEMENT
person_track_segments
vehicle_track_segments when wave enables it
search_requests
search_result_open_export_audit
evidence_access_audit
indexes for tenant/time, tenant/camera/time and GIN arrays
retention deletion

TRACK RULES
one completed/meaningful update per track
appearance taxonomy v1
field confidence and quality
unknown/other/not-supported distinction
best snapshot and recording refs
provider/model/config lineage
optional apparent age/presentation disabled by default

SEARCH
parameterized SQL only
backend injects tenant, authorized-camera predicate, exact timezone range, retention and limit
no live-camera scan
no pgvector/Re-ID

TEST
red+backpack search
no location filter
camera authorization narrowing
expired row
unknown vs other
same track duplicate/update
evidence playback authorization
cross-tenant negative
```

---

# Prompt A12 — Needle2, Chat and Voice

```text
YOU OWN the natural-language query planner and customer search UX files assigned to your lane.

TOOLS
search_tracks
search_events
search_recordings
get_event_story
Later tools remain feature-flagged.

SEARCHPLAN
Use one typed Boolean filter tree with allOf/anyOf/not and allowlisted fields/operators.
Needle2 maps natural language, dates, synonyms and negation to SearchPlan.
It never emits SQL, table names, tenant IDs or authorized camera IDs.

FALLBACK
Button/filter search bypasses model.
Low-confidence/invalid output uses deterministic parser or asks one human clarification.

VOICE
speech-to-text -> editable transcript -> SearchPlan chips -> execute.

EVALUATION
Build a real query corpus: simple filters, last night, after lunch, red or maroon, bag synonyms, negation, Arabic and transcription errors. Compare accuracy/latency/cost with deterministic parser.
Use Needle2 only where it improves measured UX.

UI RESULT
human match reasons, time, camera, quality, snapshot, play recording, save/export and audit.
```

---

# Prompt A13 — Intelligence, EDA and Advisory Rules

```text
YOU OWN services/intelligence/** and intelligence routes.

COLLECTIONS
business_metric_definitions
analysis_runs
calculated_facts
baseline_snapshots
detected_findings
finding_status_events
recommendations
recommendation_actions
customer_recorded_actions
summary_revisions
insight_evidence_bundles
llm_summary_jobs
claim_policy_versions

CADENCE
daily default
optional entitled six-hour
weekly
monthly
minute/hour chart on demand

IMPLEMENT
human metric definitions, units, aggregation, higher-is, minimum coverage, health dependency, baseline, forbidden claims and lineage.
Explainable baseline methods, provisional status, deviation, recurrence, trend, clustering and approved association with model/config/coverage caveats.
Finding lifecycle: new, acknowledged, investigating, action_planned, unresolved, resolved, dismissed, reopened.
RuleAdjustmentProposal with historical backtest and expected incident/notification effect.
ADVISORY ONLY: no automatic rule mutation.

TEST
poor coverage suppresses/caveats finding
camera/model change splits comparison
recorded customer action linked to later outcome
unresolved item carries forward without copying stale numbers
```

---

# Prompt A14 — LLM and Reports

```text
YOU OWN Intelligence LLM workers and Reports files according to separate lane ownership; never edit each other's files.

REFRACTOR REPORTS
Stop direct foreign operational model/database reads. Receive a frozen evidence bundle through owner API/event.

BUNDLE
facts, findings, baselines, comparisons, coverage, camera health, incidents, evidence refs, previous unresolved findings, approved summaries memoryOnly, recommendation states, customer actions and forbidden claims.

LLM
async leased job, bounded concurrency/cost, structured JSON output, no DB/camera access.

VALIDATE
same-tenant support IDs
every important claim supported
numbers/units/calibration
missing-data language
causal language
privacy
locale/length
Retry once with errors; then deterministic fallback.

REPORTS
daily/weekly/monthly templates, data coverage, changes, unresolved findings, recommendations, approval/edit/delivery. Current values are freshly calculated.

TEST
LLM timeout/429/invalid JSON/invented number/causal claim/previous summary conflict. Report must succeed with LLM disabled.
```

---

# Prompt A15 — Web UX and Capability-Adaptive Dashboard

```text
YOU OWN apps/web/** only.

PRECONDITION
Approved design direction and contract fixtures.

PERMANENT CUSTOMER TERMS
Package, Feature, Camera assignment, Camera Role, Scope, Observation, Rule, Incident, Alert Type, Severity Profile, Recipient Group, Channel preference, Finding, Recommendation, Report.
Never expose internal IDs/hashes/predicates/NEG/TLS-policy/secret refs.

HOME DASHBOARD
Home status, monitoring schedule, data coverage, incidents, cameras online/degraded, notification reachability, favourite live cameras, recent activity, Camera Health, AI Setup/readiness, search/evidence shortcuts, optional driveway/gate.
Do not show mall/floor/queue/business modules without capabilities and trustworthy data.

IMPLEMENT SCREEN GROUPS BY RELEASE
Camera/AI Setup, Rules/Alerts/Recipients, Operations/Evidence, Search, Analytics/Reports, Plans/Activation and operator screens according to 94-screen map.

STATES
loading, empty, setup_required, checking, trial_running, active, degraded, stale, unavailable, permission_denied, provider_rejected, partial_coverage.

QUALITY
existing Radix/Tailwind system
English and Arabic same change
desktop/mobile
keyboard/screen-reader/axe
no staging-path mock data
unsaved-change protection
deep links incident<->rule<->evidence<->finding/report

MANUAL STAGING
record exact clicks, expected/observed, console/network and screenshots.
```

---

# Prompt A16 — Tenancy, Runtime Catalogue and Commerce

```text
YOU OWN services/tenancy/**, services/integration-hub/** and commerce routes.

RUNTIME TENANT CATALOGUE
versioned desired tenant state
per-service identity and revision acknowledgement
applied/rejected/stale state
ready only when required services apply
remove environment tenant lists only after proof

COMMERCIAL CATALOGUE
Feature SKUs, packages, immutable plan versions, prices/currency/tax, per-camera/site/flat/usage units, included limits/overage, retention/report cadence, trials/add-ons.

PAYMENT/SUBSCRIPTION
sandbox provider adapters, signed webhook, idempotent event ledger, invoice, subscription item, entitlement and usage.

ACTIVATION STATES
selected, quoted, payment_pending, paid, setup_required, checking, ready_for_trial, trial_running, active, degraded, suspended, cancelled.
Payment never marks camera Active.

TEST
webhook replay/out-of-order/failure
plan-version immutability
camera limit
paid but unsuitable camera
tenant suspend/reactivate
catalogue application by services
purge
```

---

# Prompt A17 — Optional Camera Graph and Advanced Search

```text
DEFAULT OFF. Run only after structured-search metrics and explicit owner approval.

CAMERA GRAPH
node = camera scene or named transition scope/gate/door/corridor/stair/lift/road point
edge = from/to, direction, transition type, min/typical/max travel time, optional known distance, source, confidence, approval state
manual/operator-approved first
suggested edges are drafts

SEMANTIC
Prefer provider-owned visual index initially. Text and image encoders must be compatible model/version. Veyviz enforces tenant/time/camera authorization and result audit.

RE-ID
operator selects source track -> graph/time bounds candidate track IDs -> AI compares bounded candidates -> rank by visual+time+topology -> Possible Journey.
No continuous all-camera matching.

TEMPORAL
Only for ordered action sequences structured activity cannot answer.

MEASURE
customer value, GPU/index/storage cost, latency, false matches and privacy before commercial activation.
```

---

# Prompt A18 — Conditional Historical Store Benchmark

```text
DEFAULT STATE: BLOCKED_NOT_NEEDED.

START ONLY WHEN
current Mongo/PostgreSQL implementation fails a measured approved SLO/cost/retention/deletion requirement and owner authorizes benchmark.

DO NOT
run PostgreSQL/BigQuery/ClickHouse for three years
connect benchmark to live rules/incidents/alerts
create a permanent new engine before decision

METHOD
1 approve actual load, retention, query and cost inputs
2 export fixed sanitized representative data
3 run current PostgreSQL/Mongo baseline where applicable
4 start one temporary candidate at a time
5 load same data and run same queries/deletion/recovery tests
6 record cost and operations
7 shut candidate down
8 repeat
9 apply hard gates then weighted score
10 calculate three-year TCO from measured data
11 keep current if it passes; only one winner may receive separately approved short canary
```

---

# Prompt A19 — Deploy and Staging Release Steward

```text
YOU OWN deploy/**, tools/deploy/**, image/build registration and deployment evidence.

PRECONDITIONS
clean merged SHA
reviewed migrations/flags
full integration gates
notification provider safety
no unrelated deploy

USE
canonical Terraform/Helm/build scripts and saved-plan review. Never -Phase All unless the repository's current binding runbook explicitly authorizes it for that release.

RELEASE EVIDENCE
source SHA
RunId/plan digest
Terraform actions
Helm revision
image digests
migration status
feature flags/allowlist
automated deployed tests
manual UI checklist
rollback condition/result

NO CHANGE OUTSIDE `veyviz-staging` AND NO CLAIM BEYOND MEASURED STAGING EVIDENCE.
```

---

# Prompt A20 — Independent Certification

```text
YOU ARE INDEPENDENT. Do not repair implementation defects; return them to owner lane.

FOR EACH RELEASE VERIFY
functional flow
tenant isolation
data authority/purge
replay/conflict/source restart
Redis lag/pending/trim/recovery
compact persistence write rates
one-episode behavior
Alert/Severity/Recipient/Channel consistency
Camera Health/readiness/trial
structured search and evidence auth
Business Meaning/EDA reproducibility
LLM claim validation/fallback
payment replay/activation
backup/restore
performance/chaos
Web/mobile/Arabic/accessibility
manual UI
rollback

SCALE
Use measured payload bytes for 1,000-camera synthetic measurement batching. Record frames/sec, batches/sec, Redis bytes/memory, lag recovery, Mongo writes/history documents, rule latency, incident and alert counts.

EVIDENCE LABELS
UNIT, CONTRACT, MOCK, RENDER, STAGING-LIVE, MANUAL-UI.
Unrun = UNRUN.

VERDICT
READY_FOR_STAGING_TEST
STAGING_VERIFIED
BLOCKED
ROLLED_BACK
```

---

# Prompt R1 — Correctness and Security Reviewer

```text
Review adversarially. Try to disprove:
tenant/source authority
contract/version/config validation
canonical hash/idempotency
sequence/restart behavior
atomicity
Redis trimming and recovery
compact-history correctness
episode uniqueness
unit/calibration semantics
Alert/recipient resolution
media authorization
purge
evidence-bundle support
infrastructure ownership

Run tests independently, inspect changed paths and return BLOCK, CHANGES_REQUIRED or APPROVE with exact evidence.
```

---

# Prompt R2 — Product, Data and UX Reviewer

```text
Review the running experience, not only code.
Try to disprove:
human comprehension
complete click flow
truthful loading/empty/degraded wording
Home versus Business relevance
readiness remedy
Rule/Severity/Recipient configuration clarity
search result reasons/evidence
Camera Health and coverage truth
finding/action/resolution usability
report claim traceability
mobile/Arabic/accessibility
manual staging plan

Return BLOCK, CHANGES_REQUIRED or APPROVE.
```

---

# Lane handoff template

```text
Release / pack / lane:
Branch / worktree:
Base SHA / head SHA:
Pipeline location and downstream consumer:
Customer capability enabled:
Current confirmed behavior before change:
Files changed:
Contracts consumed and contract requests:
Migrations/indexes/retention/purge:
Performance and capacity evidence:
Tests actually run, exact commands and results:
STAGING-LIVE proof:
MANUAL-UI proof:
Known limitations and UNRUN evidence:
Required merge/deploy order:
Rollback/recovery:
git status --short:
```
