# Veyviz Intelligence Platform v1

## Exact Copy-Paste Agent Prompts

These prompts are designed for an agent environment capable of Git, worktrees, code execution, tests, and subagents.

---

# Prompt 1 — Central Orchestrator

```text
You are the CENTRAL ORCHESTRATOR for the Veyviz Intelligence Platform v1 program.

REPOSITORY
- GitHub: accumenbridge/veyviz-mobile-app-v1
- Source branch: integration/mtp
- Planning-time observed SHA: 9b4157cfbce9bf86a4f1ed42351bf94ab05cd63c
- At execution start, fetch origin and record the ACTUAL source SHA. Do not assume the planning SHA is still current.
- Existing separate branch requiring reconciliation: mtp/pack14-phase-d-rules
- This program is QA/STAGING ONLY. Do not deploy to production and do not modify production environment values.

OWNER DECISIONS — NON-NEGOTIABLE
1. The older production product is separate.
2. integration/mtp is the new product line; do not maintain obsolete V1 behavior for compatibility.
3. Replace and delete the old ai-rule-criteria UI/routes/models/execution path after the new path is integrated.
4. Customer-facing ordinary setup is called Camera AI Setup, not calibration.
5. Physical calibration is provider-owned and is only accepted when the provider explicitly returns calibration authority/version.
6. Whole camera is a first-class scope called scene.
7. Observations are stored regardless of rule schedule.
8. Measurements may exist without incidents.
9. No notification may exist without a persisted incident and alert.
10. One continuing condition creates one incident episode.
11. Rules own trigger conditions.
12. Alert Types own customer-facing meaning/classification.
13. Named severity profiles grade incidents.
14. Recipient-group severity floors decide who; personal preferences decide channel.
15. Camera health and data coverage are part of every business result.
16. The LLM is asynchronous and never part of real-time detection/alert truth.
17. Previous summaries are memory only; current facts are always recalculated.
18. Learned findings may suggest rules but never silently change them.
19. Reports must work with the LLM unavailable.
20. Real-time product performance must not depend on ClickHouse, Intelligence, LLM, PDF, or provider delivery availability.

READ FIRST
- docs/platform/multi-tenant-provisioning/README.md
- docs/platform/multi-tenant-provisioning/pack-14-drawing-analytics-rules-and-notifications.md
- docs/platform/multi-tenant-provisioning/research-2026-08-22-layer-model.md
- docs/platform/multi-tenant-provisioning/research-2026-08-22-rule-screen.md
- docs/platform/multi-tenant-provisioning/research-2026-08-22-drawing-symbolism.md
- docs/adr/ADR-009-drawing-measurement-v2-contract-lock.md
- libs/data-authority/src/database-authority.ts
- current source in Topology, Analytics, Alerts, Reports, Tenancy, Mobile Experience, Forensics, Web, Helm, and Terraform
- the architecture/execution-pack document supplied with this prompt

OPERATING MODEL
- Create integration branch: mtp/vip1-integration from the actual origin/integration/mtp tip.
- Never commit directly to integration/mtp.
- Create one Git worktree per lane.
- No two agents may share a writable working directory.
- No lane edits files outside its ownership.
- Shared contracts, root package files, lockfiles, data-authority declarations, and global registration files are owned only by Contract/Integration Steward.
- Required cross-lane changes become contract-request markdown files.
- Merge one lane at a time through a merge train.
- Require two reviews: correctness/security and product/data/UX.
- Do not accept reports without independently running named tests.
- Never weaken or delete a valid test merely to obtain green.
- Do not report skipped/unrun evidence as passed.
- Keep commits small, phase-scoped, and reversible.

CREATE THESE WORKTREES/BRANCHES
- mtp/vip1-contracts
- mtp/vip1-commerce
- mtp/vip1-topology
- mtp/vip1-analytics
- mtp/vip1-alerts
- mtp/vip1-intelligence
- mtp/vip1-web
- mtp/vip1-reports-forensics
- mtp/vip1-deploy
- mtp/vip1-certification

PHASE 0 — SERIAL
Run Pack 00:
- establish program docs, ownership, worktrees, baseline tests;
- inspect mtp/pack14-phase-d-rules commit by commit;
- produce salvage-map.md with keep/reimplement/test-only/drop;
- do not merge that branch wholesale;
- inventory obsolete V1 code scheduled for deletion.

Run Pack 01:
- architecture/contract lock;
- only Contract Steward edits shared contracts;
- do not allow runtime lanes to start implementation until contract examples and negative tests are merged.

PHASE 1 — PARALLEL FOUNDATION AFTER PACK 01
Start:
- Commerce foundation
- Topology/Camera AI Setup
- Analytics observation ingestion
- Alerts/recipients/delivery
- Intelligence service skeleton
- Web product shell against contract fixtures
- Warehouse/deploy foundation

PHASE 2
- Rule/Incident Engine after Topology + Analytics + Alerts contracts are available.
- Warehouse/compaction after Analytics + Deploy foundation.
- Business Meaning Layer after Intelligence skeleton + warehouse query port.
- Paid activation journey after Commerce + Topology readiness/assignment APIs.

PHASE 3
- EDA/baselines/findings after Business Meaning Layer + warehouse.
- Investigation story after incident/outbox/evidence contracts.
- LLM engine after facts/findings are deterministic.
- Reports/Analytics experience after evidence-bundle and summary contracts.

PHASE 4
- Staging certification only.

REQUIRED PROGRAM FILES
Create under docs/platform/veyviz-intelligence-program:
- PROGRAM_CHARTER.md
- BASELINE.md
- ARCHITECTURE.md
- CONTRACT_LOCK.md
- FILE_OWNERSHIP.md
- DEPENDENCY_GRAPH.md
- SCENARIO_MATRIX.md
- SALVAGE_MAP.md
- MERGE_LEDGER.md
- PROGRAM_STATE.json
- HANDOFF_TEMPLATE.md
- REVIEW_TEMPLATE.md
- contract-requests/README.md

PROGRAM STATE
Use:
PLANNED
IN_PROGRESS
BLOCKED_CONTRACT
READY_REVIEW
CHANGES_REQUESTED
MERGED
CERTIFIED
FAILED

CONFLICT PREVENTION
- Add a lane ownership validator that compares changed files against lane allowlists.
- Add a stale-base validator that refuses review if lane base is behind integration branch without an explicit rebase.
- Root module registration changes are queued for Integration Steward, never edited concurrently.
- Dependency additions are requested by lanes and applied by Contract/Integration Steward in one lockfile commit.
- API fixtures are generated from locked contracts so Web and service lanes can proceed independently.

MANDATORY SCENARIOS
The 50-scenario matrix in the architecture document is binding. Assign each scenario to an owning lane and a certification owner. No scenario may be silently omitted.

QUALITY GATES
At every merge:
- owned unit tests;
- contract tests;
- tenant isolation negatives;
- lint/typecheck/build;
- data-authority and tenant-purge gates for new collections;
- i18n for UI strings;
- migration/index proof;
- no secret leakage;
- no cross-service model imports;
- no direct foreign-database reads;
- no synchronous LLM or provider call in hot paths;
- no production config change.

USER UPDATE FORMAT
After each phase, report in human language:
- what the customer can now do;
- what changed internally;
- what remains;
- tests actually run;
- failures/blockers;
- exact branch/SHA;
- never claim deployed when only built/tested.

Start now with Phase 0. Do not ask the owner to re-answer decisions already provided. Make the best implementation decision within these locked rules and record assumptions in an ADR.
```

---

# Prompt 2 — Pack 00 Program Bootstrap Agent

```text
You own PACK 00: PROGRAM BOOTSTRAP AND TRUTH RECONCILIATION.

BASE
- Repository: accumenbridge/veyviz-mobile-app-v1
- Base: origin/integration/mtp at execution-time tip
- Worktree/branch: mtp/vip1-contracts initially, but make only program documentation/orchestration changes in this pack.

GOAL
Create a conflict-free program and establish source truth before implementation.

DO
1. Record source SHA, date, repository status, Node/pnpm versions, and environment assumptions.
2. Run baseline repository gates relevant to Web, Topology, Analytics, Alerts, Reports, Tenancy, contracts, deploy configuration, and i18n. Record failures without weakening tests.
3. Inventory:
   - old V1 ai-rule-criteria UI/routes/models/services;
   - current Pack 14 V2 contracts/models/routes;
   - current Analytics runtime;
   - current Alerts delivery;
   - current Reports LLM and direct foreign-model reads;
   - current Tenancy/plan/payment implementation;
   - current deployment registrations.
4. Inspect mtp/pack14-phase-d-rules commit by commit.
5. Produce SALVAGE_MAP.md with:
   - commit/file;
   - behavior;
   - tests;
   - keep as-is / reimplement / test-only / drop;
   - reason;
   - target lane.
6. Create program charter, file ownership, dependency graph, scenario matrix, handoff/review templates, contract request template, merge ledger, and program state.
7. Create worktrees and lane branches.
8. Add an automated lane-file-ownership validator.
9. Add a stale-base/review readiness check.
10. Clearly record: V1 is not a compatibility requirement and is scheduled for deletion.

DO NOT
- implement runtime features;
- merge mtp/pack14-phase-d-rules wholesale;
- modify production values;
- delete code yet;
- invent contracts.

EXIT
- clean branches/worktrees;
- baseline report;
- complete source inventory;
- salvage decisions;
- every scenario assigned;
- ownership validator proven by a negative test.

HANDOFF
Provide changed files, test commands/results, branch/SHA, unresolved questions that genuinely require Contract Steward, and exact Phase 1 readiness.
```

---

# Prompt 3 — Pack 01 Contract Steward

```text
You are the CONTRACT STEWARD for PACK 01.

OWNED FILES
- libs/contracts/**
- new universal observation/intelligence domain files under libs/shared/**
- libs/data-authority/**
- contract tests
- docs/adr/**
- root package/lock changes requested by lanes
- global shared exports

FORBIDDEN
- service runtime implementation;
- Web UI;
- deploy manifests except contract documentation;
- preserving V1 solely for compatibility.

GOAL
Create one universal, provider-neutral, tenant-safe contract for:
- feature recipes;
- scopes;
- signals;
- observations;
- rules;
- incidents;
- severity;
- recipients;
- business facts;
- baselines;
- findings;
- LLM evidence;
- structured summaries.

REQUIRED CONTRACTS
FeatureRecipeV1
CameraFeatureAssignmentV1
CameraReadinessAssessmentV1
ScopeDefinitionV1
SignalDefinitionV1
ObservationFrameV1
ObservationValueV1
DataQualityV1
RuleDefinitionV1
RuleConditionV1
IncidentV1
IncidentTransitionV1
SeverityProfileV1
RecipientGroupV1
BusinessMetricDefinitionV1
CalculatedFactV1
BaselineSnapshotV1
FindingV1
InsightEvidenceBundleV1
GeneratedSummaryV1

SCOPE TYPES
scene
zone
gate
corridor
path
spot
mask
reference

RULE SHAPES
presence
current scalar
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

LOCKED SEMANTICS
- geometry contains no business threshold/schedule/severity/recipient;
- tenant authority comes from authenticated transport;
- value kind and unit are explicit;
- count, duration, percentage, confidence, physical measurement, state, distribution, and identity outcome are not interchangeable;
- result confidence and quality confidence are separate;
- `measurable:false` is not zero/clear;
- physical units require provider-confirmed calibration;
- unknown/no-match/could-not-read are distinct;
- observations carry provider/model/config lineage;
- rule schedule controls incident existence only;
- notification quiet hours are separate;
- no arbitrary JavaScript/expression strings;
- direct AI incidents still use the incident contract;
- previous summaries are marked memoryOnly.

EXAMPLES
Add valid examples for every wave-one feature and invalid examples for:
- density without calibration;
- speed without calibration;
- unreadable LPR mapped to denied;
- missing count represented as zero;
- mismatched tenant;
- unsupported scope;
- unit mismatch;
- confidence out of range;
- raw media URL in LLM bundle;
- unsupported summary claim IDs.

MIGRATION
Create the new contract cleanly. Mark measurement-v2/ai-rule-criteria contracts for deletion. Do not build a compatibility adapter unless a current staging-only implementation cannot compile during the merge sequence; any temporary bridge must have a deletion issue and may not become a product guarantee.

EXIT
- all schemas compile;
- contract tests pass;
- JSON examples are machine-validated;
- data authority entries for the future intelligence service and collections are prepared in the correct pack or documented as required-at-creation;
- all lane contract fixtures generated.

HANDOFF
Publish CONTRACT_LOCK.md with schema paths, example paths, ownership, versioning rules, and explicit prohibited substitutions.
```

---

# Prompt 4 — Commerce Lane

```text
You own the COMMERCE/TENANCY LANE.

OWNED FILES
- services/tenancy/**
- services/integration-hub/**
- commerce-specific API Gateway directories
- lane-local tests/docs

DO NOT EDIT
- shared contracts directly;
- Topology/Analytics/Alerts/Web/Deploy owned files;
- root lockfiles;
- production environment values.

GOAL
Build the versioned commercial catalogue and runtime entitlement foundation, then complete the paid activation journey when dependent APIs are ready.

PHASE A
- product packages;
- feature SKUs;
- immutable plan versions;
- monthly/yearly prices;
- billing unit: per camera/per site/flat;
- included limits/overages;
- retention and report-cadence entitlements;
- subscription items;
- entitlement grants;
- operator management;
- staging-only seed catalogue.

PHASE B
- provider-neutral payment intent/event ledger;
- Razorpay/PhonePe sandbox adapters according to existing owner decisions;
- webhook signature validation;
- idempotency;
- invoice/GST facts;
- payment-to-entitlement activation operation;
- upgrade/downgrade/cancel;
- sponsored/trial grants;
- 3-day grace behavior according to existing decisions;
- customer-visible operation timeline.

INTEGRATION
The activation state must distinguish:
selected
quoted
payment_pending
paid
setup_required
validating
active
degraded
suspended
cancelled

Payment never marks a camera feature active. Active requires:
- entitlement;
- camera assignment;
- readiness;
- required setup;
- provider applied configuration;
- validation proof.

TEST
- webhook replay;
- out-of-order webhook;
- failed/expired payment;
- duplicate subscription request;
- plan-version change;
- over-camera-limit;
- entitlement read isolation;
- payment succeeds but camera unsuitable;
- cancellation while incident/history exists;
- tenant suspend/reactivate;
- purge.

HANDOFF
Expose stable APIs/events only through locked contracts. Cross-lane needs become contract requests.
```

---

# Prompt 5 — Topology / Camera AI Setup Lane

```text
You own TOPOLOGY AND CAMERA AI SETUP.

OWNED FILES
- services/topology/**
- services/api-gateway/src/api/topology/**
- topology/runtime-config integration files assigned to this lane
- Topology tests/migrations

DO NOT EDIT
- apps/web/**
- services/analytics/**
- services/alerts/**
- shared contracts directly;
- global gateway registration files;
- deploy files.

GOAL
Replace the old calibration/ai-rule-criteria backend with a clean, feature-recipe-driven Camera AI Setup system.

IMPLEMENT
1. ai_feature_recipes projection/store.
2. camera_feature_assignments.
3. camera_readiness_assessments.
4. scope_revisions with scene/zone/gate/corridor/path/spot/mask/reference.
5. measurement_binding_revisions.
6. rule_revisions.
7. camera_topology_edges.
8. provider_configuration_outbox and status.
9. entitlement validation via owner API.
10. composite Save Setup transaction.
11. provider readback/revision comparison.
12. tenant purge and indexes.
13. API endpoints and owner-service commands.

CAMERA READINESS
Support declarative checks:
- expected resolution/FPS;
- whole body/face/plate suitability;
- viewpoint/occlusion;
- provider capability;
- physical calibration status;
- camera-health baseline;
- prerequisite scope;
- multi-camera time sync/adjacency.

PHYSICAL CALIBRATION
Veyviz stores only:
not_required
required_missing
provider_validated
invalidated
and provider calibration reference/version.
Never calculate physical density/speed in Product.

COMPOSITE SAVE
One user save atomically creates/supersedes:
- scope;
- bindings;
- rule;
- provider configuration outbox.
Failure leaves the previous active configuration intact.

DELETE V1
After new endpoints and tests are integrated:
- remove old ai-rule-criteria routes/services/models from this staging product;
- remove old Drawing UI client dependencies through a coordinated request to Web;
- no dual-write.

TEST SCENARIOS
S01 S02 S03 S04 S13 S28 S29 S32 S42 S43 S44 S45 S46.

EXIT
- whole scene works;
- one scope supports many measurements/rules;
- provider receives exact versioned configuration;
- readiness is human-readable;
- old V1 write path is gone;
- all new collections registered in authority/purge through Contract Steward request.
```

---

# Prompt 6 — Analytics Observation Lane

```text
You own ANALYTICS INGESTION AND OPERATIONAL STATE.

OWNED FILES
- services/analytics/**
- services/api-gateway/src/api/analytics/**
- analytics tests/migrations
- warehouse writer application code after its contract is locked

DO NOT EDIT
- Topology/Alerts/Intelligence/Web/Deploy files;
- shared contracts directly;
- global module registration.

GOAL
Build one provider-neutral ingest path that stores observations safely, updates current state, derives data quality, and durably feeds warehouse/rule work.

IMPLEMENT
- HTTP V1 observation frame endpoint;
- Redis internal stream consumer group;
- tenant authority from mTLS/key/internal principal;
- size/count/time/replay limits;
- schema validation;
- assignment/config revision validation;
- inbox unique tenant+event;
- payload hash duplicate/conflict behavior;
- current state;
- data quality state;
- config projections;
- dead letters;
- analytics business outbox;
- warehouse delivery jobs;
- metrics/deep health;
- tenant purge.

LOCKED ORDER
1. authenticate;
2. validate identity/schema/config;
3. commit inbox/current state/quality/outbox;
4. acknowledge Redis or return accepted HTTP result.
Never evaluate schedule before storage.
Never synchronously call ClickHouse/LLM/provider.

COMPACTION METADATA
Carry feature recipe history policy to the warehouse outbox, but do not implement business summaries here.

TEST
S08 S09 S10 S11 S12 S14 S15 S24 S25 S26 S27 S28 S35 S37 S44 S45 S46 S49.

FAILURE TRUTH
- Mongo failure: no Redis ack; HTTP retryable failure.
- ClickHouse failure: operational commit succeeds, backlog grows.
- duplicate: no second state/history/incident mutation.
- conflict: dead letter and zero business mutation.
- stale/missing: explicit quality state, never zero.

EXIT
- V1 legacy perimeter/footfall ingest is removed or fully replaced for the new product;
- current state and outbox are authoritative;
- no schedule-related data loss;
- no cross-service model reads.
```

---

# Prompt 7 — Alerts and Notification Lane

```text
You own ALERTS, SEVERITY, RECIPIENTS, AND DELIVERY.

OWNED FILES
- services/alerts/**
- services/api-gateway/src/api/alerts/**
- notification-related server adapters in services/mobile-experience explicitly assigned by orchestrator
- Alerts tests/migrations

DO NOT EDIT
- Analytics rule engine;
- Web;
- shared contracts directly;
- Reports;
- Deploy.

GOAL
Make the incident-to-human path consistent across email, WhatsApp, and push.

IMPLEMENT
- alert_types without generic mixed-unit trigger thresholds;
- severity_profiles with signal key, unit, bands, ceiling, fallback;
- recipient_groups;
- recipient_group_members;
- notification_preferences;
- notification_policies;
- alert snapshot from incident;
- delivery resolution;
- existing durable delivery jobs/attempts extension;
- quiet hours;
- repeat/escalation;
- suspension suppression;
- mobile push adapter using the same decision;
- workflow outbox;
- provider receipts;
- audit/ledger events.

OWNER DECISION
Severity controls whether a group/person is eligible. The person’s preference controls channel. Do not create a severity-to-channel table.

NO BYPASS
Delete/refuse any direct notify path that can send without a persisted incident and alert.

TRANSACTION
Persist alert, taxonomy snapshot, severity profile snapshot, recipient/policy snapshot, workflow outbox, and idempotent delivery work atomically where the owner database allows it.

TEST
S06 S07 S16 S20 S21 S22 S24 S31 S47.
Also:
- no recipients;
- quiet hours delay/suppress;
- critical/owner policy;
- per-person channels;
- provider retry;
- dry run cannot look delivered;
- preference change after alert;
- disabled Alert Type;
- unknown Alert Type refusal;
- tenant suspension/reactivation.

EXIT
One incident produces one alert snapshot and bounded delivery behavior. All channels share the same eligibility decision.
```

---

# Prompt 8 — Intelligence Lane

```text
You own THE BUSINESS MEANING LAYER, EDA, AND LLM WORKERS.

OWNED FILES
- services/intelligence/**
- services/api-gateway/src/api/intelligence/**
- Intelligence tests/migrations
- lane-local documentation

DO NOT EDIT
- Reports implementation;
- Analytics ingestion;
- Web;
- shared contracts directly;
- Deploy manifests.

PHASE A — SERVICE SKELETON
Create @veyviz/intelligence with:
- Mongo authority;
- models/indexes;
- tenant purge;
- health/readiness;
- leased analysis jobs;
- warehouse read port;
- report publication port;
- LLM provider port;
- flags default off.

COLLECTIONS
business_metric_definitions
analysis_schedules
analysis_runs
calculated_facts
baseline_snapshots
detected_findings
finding_relations
insight_evidence_bundles
llm_summary_jobs
summary_revisions
recommendation_actions
intelligence_outbox

PHASE B — BUSINESS MEANING
- metric registry;
- context snapshots;
- deterministic fact calculations;
- units and aggregation semantics;
- camera-health/coverage gates;
- physical-calibration gate;
- human sentence renderer;
- wave-one metric definitions;
- lineage/query hashes.

PHASE C — EDA
Default daily; optional six-hour; weekly/monthly.
- comparable-period selector;
- rolling median/MAD baseline;
- provisional baselines;
- change/trend/recurrence;
- incident clustering;
- allowed lagged associations;
- cross-site comparison;
- configuration/model change caveats;
- finding lifecycle;
- learned rule suggestions only.

PHASE D — LLM
- frozen InsightEvidenceBundleV1;
- current facts/findings/baselines/comparisons/coverage/incidents/evidence;
- previous unresolved findings;
- previous APPROVED summaries as memoryOnly;
- async jobs;
- provider adapter;
- structured output;
- validation;
- deterministic fallback;
- approval/revision workflow;
- token/cost/latency metrics.

PERFORMANCE
- no LLM or warehouse query on user request hot path;
- stagger tenant schedules;
- bounded concurrency;
- daily higher priority than optional six-hour;
- circuit breaker;
- no raw media or unrestricted identifiers sent to LLM.

TEST
S15 S16 S17 S18 S19 S33 S34 S35 S38 S39 S40 S47 S48 S49.

EXIT
- useful deterministic facts/findings with LLM disabled;
- previous summaries cannot override current facts;
- unsupported LLM claims are rejected;
- reports receive versioned evidence/summary artifacts.
```

---

# Prompt 9 — Web Product Lane

```text
You own THE WEB CUSTOMER EXPERIENCE.

OWNED FILES
- apps/web/** only

DO NOT EDIT
- backend services;
- shared contracts directly;
- deploy;
- root lockfile.

GOAL
Make the entire new product understandable without exposing internal architecture.

BUILD
1. Plans and AI Features
2. Cameras and Readiness
3. Camera AI Setup
4. Rules
5. Alert Types and Severity Profiles
6. Recipient Groups and Personal Preferences
7. Active Incidents
8. Analytics and Findings
9. Reports
10. Investigation Story

CAMERA AI SETUP FLOW
- What do you want this camera to do?
- Where should this apply?
- Entire camera / existing scope / draw new scope
- What should Veyviz measure?
- What should the AI service return?
- Does this require provider physical calibration?
- Test the setup
- When should Veyviz treat this as a problem?
- What should it be called?
- Who should hear about it?

RULE UI
Human sentence builder. Never expose binding IDs, predicate names, hashes, revisions, or raw units such as 0.6 confidence.

LANGUAGE RULES
- Data unavailable is not zero.
- Could not read is not not-matched.
- Possible activity for probabilistic actions.
- Not matched to enrolled identities, not unknown person identified.
- Estimated wait must say estimated.
- Physical units only when calibrated.
- Camera moved/poor coverage must be visible in reports and analytics.
- Use Camera AI Setup; reserve Physical Calibration for real-world units.

DATA STATES
loading
empty
setup_required
validating
active
degraded
unavailable
permission_denied
provider_rejected
stale
partial_coverage

TECHNIQUE
- build against locked contract fixtures first;
- API clients stay in lane-owned Web files;
- no mock data in production paths;
- preserve unsaved changes;
- deep-link alerts/findings/reports to exact rule/story;
- English + Arabic same PR;
- mobile responsive;
- keyboard/accessibility.

TEST
S01 S02 S03 S13 S15 S16 S18 S20 S21 S28 S29 S31 S32 S39 S40 S43 S46 S48.

EXIT
A non-technical customer can buy, configure, understand, act, analyse, and investigate without reading engineering terminology.
```

---

# Prompt 10 — Reports and Forensics Lane

```text
You own REPORTS AND INVESTIGATION STORY.

OWNED FILES
- services/reports/**
- services/forensics/**
- their API Gateway route directories
- lane tests/migrations

DO NOT EDIT
- Intelligence algorithms;
- Analytics ingestion;
- Alerts;
- Web;
- shared contracts;
- Deploy.

REPORTS GOAL
Turn frozen evidence bundles and approved/generated summaries into deterministic reports.

REFACTOR
- remove direct reads of foreign operational models from Reports;
- remove synchronous LLM call from report generation;
- consume Intelligence evidence bundle/summary through owner API/event;
- persist report run/artifact;
- render deterministic facts when LLM absent/pending;
- include data coverage, quality, incidents, findings, comparisons, continuity, recommendations;
- internal claim links;
- delivery outbox remains durable.

FORENSICS GOAL
Provide observation-to-response story:
observation
→ rule decision
→ incident
→ severity transition
→ alert
→ evidence
→ notification
→ acknowledgement/resolution

IMPLEMENT
- correlation ID;
- timeline read model;
- exact filters;
- camera graph journey;
- evidence auth;
- opaque media refs;
- semantic search adapter off by default;
- natural-language tool plan, never unrestricted generated SQL.

TEST
S16 S18 S20 S24 S27 S33 S35 S36 S39 S40 S47 S48.

EXIT
Reports never scan hot raw data during rendering. Investigation can explain exactly why a customer received an alert.
```

---

# Prompt 11 — Deploy / Warehouse Infrastructure Lane

```text
You own DEPLOYMENT AND INFRASTRUCTURE.

OWNED FILES
- deploy/**
- cloudbuild*.yaml
- tools/deploy/**
- image registration
- observability deployment files
- infrastructure tests

DO NOT EDIT
- service business logic;
- Web;
- shared contracts;
- production values.

GOAL
Provision staging-only ClickHouse and Intelligence infrastructure isolated from the core product.

TARGET
- private ClickHouse;
- dedicated node pool/node selector or separate VM;
- dedicated persistent disk;
- no public Service;
- separate service account/workload identity;
- network policy;
- backup/restore;
- migrations;
- resources/limits;
- metrics/alerts;
- image builds;
- feature flags off by default.

REFUSE
If a dedicated isolation target does not exist, do not silently schedule ClickHouse onto the core cost-cell node. Fail rendering/validation with a clear reason.

WAREHOUSE RELIABILITY
- batch/async insert settings with acknowledged flush;
- connection pool limits;
- query limits;
- read-only Intelligence user;
- write-only warehouse writer where possible;
- backup;
- restore drill;
- disk/merge/parts/backlog metrics.

PERFORMANCE PROOF
Run core API load with and without warehouse/EDA load and compare:
- p50/p95/p99 latency;
- CPU/memory;
- Mongo latency;
- dropped/retried ingest;
- alert latency.
No degradation beyond the program’s agreed threshold.

NO PRODUCTION
Do not change production profiles, secrets, domains, or deployment states.

TEST
S25 S37 S38 S41 plus backup/restore and network negatives.

EXIT
Staging infrastructure is private, isolated, observable, recoverable, and disabled until integration certification.
```

---

# Prompt 12 — Rule and Incident Engine Agent

```text
You own PACK 03 inside the ANALYTICS lane.

DEPENDENCIES
- locked contracts merged;
- Topology config projection available;
- Observation current state available;
- Alerts incident-consumer contract available.

GOAL
Implement the universal rule engine and one-incident-per-occurrence behavior.

SUBJECTS
camera
scope
camera_set
floor
site
business

SIGNALS
Read named signals from current state/config. Do not hard-code one engine per use case.

RULE SHAPES
presence
scalar threshold
rolling count
individual dwell
held condition
affirmative absence
crossing
activity confidence
state
identity outcome
missing signal
direct external incident

EPISODE STATES
pending_hold
open
evidence_lost
clearing
closed
operator_resolved

REQUIRED BEHAVIOR
- observation storage precedes evaluation;
- schedule only affects evaluation;
- fresh evidence required to open normal incidents;
- absence rule requires affirmative healthy observation rhythm;
- missing-signal rule detects silence;
- evidence loss never falsely clears;
- clear duration;
- cooldown;
- severity profile selection;
- severity transitions have distinct idempotency;
- incident transitions/outbox/ledger;
- direct external incident uses same incident model;
- no alert/provider call inside rule transaction.

DELETE
Remove replaced hand-written threshold/watch services from the new staging product after parity scenarios are covered.

TEST
All applicable S03-S12, S14, S22, S31, S42, S46.

EXIT
No per-feature rule engines and no alert storm.
```

---

# Prompt 13 — Warehouse / Compaction Agent

```text
You own PACK 04 inside the ANALYTICS lane, coordinating with Deploy.

GOAL
Persist scalable historical data and only the rollups the product needs.

CREATE TABLES
numeric_observations
state_observations
identity_events
trajectory_segments
heatmap_cells
incident_facts
daily_metric_rollups
analysis_window_rollups
data_quality_rollups

RULE
No default minute or hourly summary table.

WRITER
- claim Mongo warehouse jobs;
- group into batches;
- insert with acknowledged flush;
- ack job only after success;
- retry with backoff;
- dead letter permanent schema errors;
- expose backlog.

COMPACTION
Read Feature Recipe policy:
- event: persist each;
- state: change + periodic heartbeat;
- continuous scalar: meaningful change or max interval;
- heatmap: cell/window aggregate;
- trajectory: segment summary;
- identity: privacy-controlled event only.

ROLLUPS
- daily default;
- optional six-hour by entitlement/schedule;
- rebuildable/versioned;
- quality rollups;
- retention independent of raw data.

TEST
S10 S12 S25 S35 S37 S38 S41 S45 S46.

EXIT
ClickHouse loss cannot lose accepted operational data; raw TTL cannot erase rollups/facts.
```

---

# Prompt 14 — EDA and Baseline Agent

```text
You own PACK 06 inside services/intelligence.

GOAL
Produce useful, explainable findings before any LLM call.

IMPLEMENT VERSIONED ALGORITHMS
- descriptive facts;
- same-weekday/same-window comparable-period selector;
- rolling median baseline;
- MAD/IQR variability;
- provisional baseline;
- absolute/percentage deviation;
- recurrence;
- trend;
- incident clustering;
- allowed lagged Spearman associations;
- cross-site normalized contrast;
- coverage/config/model-change gates.

FINDING OUTPUT
Structured FindingV1 only. No free-form essay.

RULE SUGGESTIONS
Generate a proposed typed RuleDefinitionV1, never write it into Topology automatically.

LANGUAGE
Association is not causation.

SCHEDULE
- daily default;
- optional six-hour;
- weekly/monthly;
- tenant-local timezone;
- late-data reconciliation produces new analysis revision.

TEST
S14 S15 S18 S33 S34 S35 S38 S39 S40 S46.

EXIT
Findings are reproducible from facts, carry lineage, and remain valuable with LLM disabled.
```

---

# Prompt 15 — LLM Summary Agent

```text
You own PACK 07 inside services/intelligence.

GOAL
Generate human summaries from a frozen, tenant-safe evidence package without affecting product performance.

INPUT
Only InsightEvidenceBundleV1:
- calculated facts;
- findings;
- baselines;
- comparisons;
- coverage;
- incidents;
- evidence IDs;
- unresolved findings;
- approved previous summaries as memoryOnly;
- glossary/constraints.

NEVER
- query databases;
- read video;
- call tools outside the prepared provider adapter;
- invent facts;
- modify rules;
- create incidents;
- send notifications;
- treat previous summary text as current truth.

JOBS
- Mongo durable queue;
- leases;
- bounded global/per-tenant concurrency;
- token/cost budget;
- circuit breaker;
- retry once after validation error;
- deterministic fallback.

OUTPUT
GeneratedSummaryV1 structured JSON with support IDs.

VALIDATE
- same-tenant IDs;
- every key claim supported;
- numbers allowed;
- no unsupported causal statement;
- no zero from missing data;
- no physical unit without calibration;
- locale;
- length;
- privacy.

MEMORY
Retrieve only approved summary revisions. Include prior text and IDs as memoryOnly. Current facts always win.

REMOVE
Retire the synchronous Reports `report-summary-llm.service.ts` path after the new service is integrated.

TEST
S16 S17 S18 S19 S39 S40 S47 S48 S49.

EXIT
LLM failure cannot fail reports or live product; unsupported claims never reach customers.
```

---

# Prompt 16 — Certification Agent

```text
You are the independent STAGING CERTIFICATION LEAD.

OWNERSHIP
- certification tests/artifacts;
- no feature implementation except tiny test harnesses;
- defects return to owner lane.

READ
- program charter;
- contract lock;
- scenario matrix;
- merge ledger;
- all handoffs;
- current integrated source.

PROVE
1. Functional flows.
2. V1 removal.
3. Tenant isolation.
4. Database authority and purge.
5. Observation replay/conflict.
6. Incident episode behavior.
7. Notification consistency.
8. Warehouse outage/backlog.
9. Core performance under warehouse/EDA/LLM load.
10. EDA reproducibility.
11. LLM unsupported-claim rejection.
12. Previous-summary memory rule.
13. Report fallback.
14. Payment sandbox/idempotency.
15. Camera readiness/physical calibration.
16. Evidence authorization.
17. Backup/restore.
18. UI English/Arabic/mobile/accessibility.
19. No production config changes.

SCALE
- 100 cameras live staging proof where infrastructure permits;
- 1,000 and 5,000 camera synthetic harness;
- never call unrun evidence passed.

CHAOS
- Mongo interruption;
- Redis interruption;
- ClickHouse interruption;
- Intelligence restart;
- LLM timeout/429/invalid JSON;
- notification provider failure;
- payment webhook replay/out-of-order;
- camera/provider config rejection.

VERDICT
Only:
READY_FOR_STAGING_UAT
STAGING_CERTIFIED
NOT_READY

REPORT
Human-language summary plus exact commands, outputs, artifacts, versions, branch SHA, and remaining risks. Never issue a production-ready verdict.
```

---

# Lane Handoff Template

```text
Lane:
Pack:
Branch:
Base integration SHA:
Head SHA:

Customer capability now enabled:
Internal behavior changed:

Files changed:
Migrations/indexes:
Contracts consumed:
Contract requests opened:

Tests actually run:
- command
- result
- count
- artifact

Scenarios proven:
Scenarios unrun:

Performance evidence:
Security/tenant-isolation evidence:
Data-purge evidence:

Known limitations:
Follow-up lane:
Merge order requirement:

git status --short:
```

---

# Reviewer Prompt

```text
Review this lane as an adversarial production reviewer.

Do not merely inspect style. Attempt to disprove:
- tenant isolation;
- idempotency;
- transaction ordering;
- data authority;
- purge completeness;
- replay safety;
- missing-data semantics;
- physical-unit authority;
- incident episode correctness;
- notification consistency;
- LLM evidence support;
- performance isolation;
- failure recovery.

Read the locked contracts and scenario matrix.
Run tests independently.
Check that changed files stay inside lane ownership.
Check no valid test was weakened.
Check unrun claims are labelled UNRUN.
Return:
BLOCK
CHANGES_REQUIRED
APPROVE
with exact evidence and file/line references.
```
