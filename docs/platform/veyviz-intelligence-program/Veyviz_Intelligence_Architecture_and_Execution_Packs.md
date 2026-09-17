# Veyviz Intelligence Platform v1

## Database Architecture, Business Meaning Layer, Execution Packs, and Delivery Program

**Repository:** `accumenbridge/veyviz-mobile-app-v1`  
**Target branch:** `integration/mtp`  
**Planning baseline observed:** `9b4157cfbce9bf86a4f1ed42351bf94ab05cd63c`  
**Environment rule:** this is the new QA/staging product line. The older production product is separate.  
**Migration rule:** do not preserve obsolete V1 behavior merely for compatibility. Replace it cleanly once the new path is proven in this branch.  
**Deployment rule:** no production deployment is authorized by this program.

---

# 1. The product being built

Veyviz is the product layer between the customer, cameras, AI services, operations teams, analytics, and management reporting.

```text
Customer buys AI capabilities
        ↓
Customer assigns capabilities to cameras
        ↓
Veyviz collects the setup the AI service needs
        ↓
AI service analyses video and returns a Veyviz-standard observation
        ↓
Veyviz stores the observation and its quality
        ↓
Rules decide whether a business situation exists
        ↓
One continuing incident is opened, updated, and closed
        ↓
Alert Type gives the incident the customer's business name
        ↓
Recipient groups and personal preferences decide who is contacted and how
        ↓
Historical data is explored on a schedule
        ↓
Calculated facts, baselines, comparisons, and findings are produced
        ↓
The LLM explains only those prepared facts and findings
        ↓
Reports, analytics, investigation, and recommendations reach the customer
```

Veyviz is not responsible for pretending to perform every computer-vision calculation itself. The AI service owns model inference and, where necessary, physical calibration. Veyviz owns configuration, contracts, business interpretation, history, rules, incidents, customer actions, analytics, summaries, reports, search, billing, and audit.

---

# 2. Locked product decisions

These decisions are binding for this program.

1. **No V1 compatibility burden.** The old `ai-rule-criteria` UI, routes, storage, and execution path may be removed after the new path is integrated and tested in staging.
2. **“Calibration” is not the customer-facing name for ordinary AI setup.** The UI calls it **Camera AI Setup**. “Physical calibration” is reserved for provider-confirmed real-world measurement such as metres, speed, or people per square metre.
3. **Whole camera is a first-class scope.** It is called `scene`, not represented by a missing drawing.
4. **Geometry is only where.** It never owns thresholds, schedules, severity, recipients, or notification behavior.
5. **A feature recipe defines what the AI service requires and what it must return.**
6. **Observations are stored regardless of rule schedule.** Schedules control incident evaluation, not data collection.
7. **Measurements can exist without incidents.**
8. **A notification can never exist without a persisted incident and alert record.**
9. **One continuing situation creates one incident episode, not one alert per AI sample.**
10. **Trigger values live in rules.** The existing generic Alert Type threshold object must not continue carrying seconds, people, percentages, and confidence in the same field.
11. **Alert Types name and classify incidents.**
12. **Named severity/grading profiles determine seriousness.** A rule may select a profile; it must not casually write an unexplained raw severity.
13. **Recipient groups decide who is eligible.**
14. **The recipient’s own preference decides channel.** Severity decides whether; the person decides email, WhatsApp, push, or an allowed combination.
15. **Camera health and data coverage are part of every business result.**
16. **The LLM is never the source of measurements, incidents, severity, or real-time alerts.**
17. **Previous summaries are memory, never factual authority.**
18. **Current facts are recalculated from source data for every daily, weekly, and monthly analysis.**
19. **Learned findings may suggest a new rule, but may not silently alter an operational rule.**
20. **Real-time product performance must not depend on the analytics warehouse or LLM being available.**

---

# 3. Direct database answer

## Not one table

Putting configuration, observations, incidents, findings, summaries, and reports into one table would create:

- unmanageable indexes;
- conflicting retention requirements;
- poor tenant-deletion guarantees;
- slow real-time writes;
- expensive analytics queries;
- privacy problems;
- brittle future expansion.

## Not one table per AI feature

Creating separate tables for queue, dwell, footfall, PPE, LPR, parking, fire, and every future feature would duplicate the same mechanics and make the product impossible to evolve consistently.

## The correct answer

Use **multiple purpose-owned collections and analytical tables**, grouped into four storage layers:

1. **Operational MongoDB:** configuration, current state, rules, incidents, alerts, jobs, and audit.
2. **ClickHouse analytical warehouse:** high-volume historical observations and analysis-friendly history.
3. **Intelligence MongoDB:** Business Meaning Layer, calculated facts, baselines, findings, LLM evidence bundles, and summary memory.
4. **Object storage:** snapshots, clips, PDFs, exports, and large analysis artifacts.

Redis/NATS remain transport mechanisms. They are never the final source of truth.

---

# 4. Storage architecture

```text
                    HOT OPERATIONAL PATH
AI Provider ──▶ Redis/HTTP ──▶ Analytics Mongo
                                │
                                ├── current state
                                ├── incidents
                                ├── dedupe/inbox
                                └── durable warehouse outbox
                                         │
                                         ▼
                              CLICKHOUSE WAREHOUSE
                              historical observations
                              daily/optional 6h rollups
                                         │
                                         ▼
                              INTELLIGENCE SERVICE
                              facts → baselines → findings
                              → LLM evidence → summaries
                                         │
                                         ▼
                               REPORTS / ANALYTICS UI

Evidence media ─────────────────────────▶ Object Storage
```

The operational path commits quickly to MongoDB and returns. The warehouse writer, exploratory analysis, LLM, PDF rendering, and email delivery run outside that hot path.

---

# 5. Operational MongoDB collections

## 5.1 Topology-owned collections

Database authority: `veyviz_topology`

| Collection                      | Purpose                                                                 |
| ------------------------------- | ----------------------------------------------------------------------- |
| `ai_feature_recipes`            | Versioned technical setup recipes for every sellable AI feature         |
| `camera_feature_assignments`    | Which features are assigned to which cameras                            |
| `camera_readiness_assessments`  | Whether a camera can support the assigned feature and why               |
| `scope_revisions`               | Immutable scene/zone/gate/corridor/path/spot/mask/reference definitions |
| `measurement_binding_revisions` | What signals the AI must produce for each scope                         |
| `rule_revisions`                | Customer rules over subjects and signals                                |
| `camera_topology_edges`         | Camera adjacency, likely next camera, and travel-time ranges            |
| `provider_configuration_outbox` | Durable desired configuration sent to AI/runtime providers              |
| `provider_configuration_status` | Last provider-applied revision and rejection details                    |

### Required indexes

- `camera_feature_assignments`: unique `{tenantId, assignmentId}`
- active assignment: partial unique `{tenantId, registryId, featureKey, active:true}`
- `scope_revisions`: unique `{tenantId, scopeRevisionId}`
- `measurement_binding_revisions`: unique `{tenantId, bindingRevisionId}`
- `rule_revisions`: unique `{tenantId, ruleRevisionId}`
- active rule: partial unique `{tenantId, ruleId, active:true}`
- provider configuration outbox: unique `{tenantId, idempotencyKey}`

## 5.2 Analytics-owned collections

Database authority: `veyviz_analytics`

| Collection                       | Purpose                                                                |
| -------------------------------- | ---------------------------------------------------------------------- |
| `observation_inbox`              | Dedupe and replay authority for incoming frames                        |
| `observation_current_state`      | Latest accepted signal value per camera/scope/signal                   |
| `observation_config_projections` | Read-only copy of active Topology configuration                        |
| `camera_data_quality_state`      | Freshness, health, configuration validity, and provider quality        |
| `incidents`                      | Open/continuing/cleared business situations                            |
| `incident_transitions`           | Immutable opened, updated, escalated, evidence-lost, and closed events |
| `analytics_business_outbox`      | Durable facts sent to Alerts, Ledger, Intelligence, and Forensics      |
| `warehouse_delivery_jobs`        | Durable batches waiting to reach ClickHouse                            |
| `observation_dead_letters`       | Permanent schema, identity, or conflict refusals                       |

### Required indexes

- inbox unique `{tenantId, eventId}`
- inbox TTL on `receivedAt`, default 7 days
- current state unique `{tenantId, registryId, scopeId, signalKey}`
- one active incident partial unique `{tenantId, ruleId, subjectKey, state:"open"}`
- transition unique `{tenantId, incidentId, transitionSeq}`
- outbox unique `{tenantId, idempotencyKey}`
- job claim index `{state, nextAttemptAt, leaseExpiresAt}`
- dead-letter unique `{tenantId, sourceEventId, reasonCode, payloadHash}`

The inbox need not retain the complete raw frame forever. It retains enough to prove duplicate versus conflicting replay and references the warehouse row IDs.

## 5.3 Alerts-owned collections

Database authority: `veyviz_alerts`

| Collection                       | Purpose                                                        |
| -------------------------------- | -------------------------------------------------------------- |
| `alert_types`                    | Customer-owned business names and classifications              |
| `severity_profiles`              | Named, unit-aware grading profiles                             |
| `recipient_groups`               | Reusable groups and minimum severity floors                    |
| `recipient_group_members`        | Principals/contact references in each group                    |
| `notification_preferences`       | Each person’s permitted/preferred channels                     |
| `notification_policies`          | Quiet hours, repeat, escalation, and suppression behavior      |
| `alerts`                         | Immutable alert snapshot for a persisted incident              |
| `notification_delivery_jobs`     | Existing durable delivery queue, extended rather than replaced |
| `notification_delivery_attempts` | Provider attempts and receipts                                 |
| `alerts_workflow_outbox`         | Mobile, Ledger, Watchlist, and other side effects              |

## 5.4 Tenancy/commercial collections

Use the existing Tenancy and Integration Hub domains rather than creating another commerce service.

| Collection/table        | Purpose                                             |
| ----------------------- | --------------------------------------------------- |
| `product_packages`      | Customer-facing bundles such as People Intelligence |
| `feature_skus`          | Individual sellable capabilities                    |
| `plan_versions`         | Immutable price/limit/capability snapshots          |
| `subscriptions`         | Customer subscription lifecycle                     |
| `subscription_items`    | Per-package/per-camera quantities                   |
| `entitlement_grants`    | Runtime capabilities and limits                     |
| `payment_intents`       | Provider-neutral payment request                    |
| `payment_events`        | Idempotent webhook/event ledger                     |
| `invoices`              | GST/tax invoice truth                               |
| `activation_operations` | Paid → setup required → validating → active         |

## 5.5 Reports-owned collections

Database authority: `veyviz_reports`

| Collection               | Purpose                                        |
| ------------------------ | ---------------------------------------------- |
| `report_settings`        | Frequency, locale, recipients, and report type |
| `report_runs`            | One deterministic report-generation run        |
| `report_artifacts`       | PDF/HTML/object-storage references             |
| `report_delivery_jobs`   | Durable report delivery                        |
| `scheduled_report_ticks` | Leased schedule ticks                          |

Reports must stop reading foreign operational collections directly. It receives a frozen, prepared evidence package from Intelligence.

---

# 6. ClickHouse analytical warehouse

The warehouse is separated from the core product workload. It must use a dedicated node pool, separate VM, or managed service. It must not compete with API Gateway, MongoDB, streaming, or alerts for the same constrained node.

## 6.1 Tables

### `numeric_observations`

For counts, duration, confidence, speed, percentage, scores, and other scalar values.

Core columns:

```text
tenant_id
site_id
floor_id
zone_id
registry_id
feature_assignment_id
feature_key
recipe_version
scope_type
scope_id
signal_key
occurred_at
received_at
numeric_value
unit
measurable
result_confidence
quality_confidence
quality_state
provider_id
provider_model
provider_model_version
config_revision_id
event_id
source_sequence
delivery_mode
```

Recommended organization:

```text
PARTITION BY toYYYYMM(occurred_at)
ORDER BY (
  tenant_id,
  site_id,
  feature_key,
  signal_key,
  registry_id,
  scope_id,
  occurred_at
)
```

### `state_observations`

For occupied/empty, compliant/non-compliant, allowed/denied/unknown, online/degraded/offline, and similar categorical states.

### `identity_events`

For privacy-controlled references to LPR/face/watchlist outcomes. Store normalized or tokenized identifiers according to policy; never dump unrestricted biometric payloads into a general analytics table.

### `trajectory_segments`

For summarized travel segments, line crossings, camera transitions, journey duration, and direction. Do not persist every tracker point unless a specifically sold forensics feature requires it.

### `heatmap_cells`

For time-windowed cell distributions. Store aggregated cell values, not one row for every object position forever.

### `incident_facts`

For opened, escalated, evidence-lost, cleared, acknowledged, and resolved incident facts used in business analysis.

### `daily_metric_rollups`

Default long-lived analytical unit.

### `analysis_window_rollups`

Optional six-hour windows only for tenants/packages that buy intraday intelligence. Do not create one-minute or one-hour summary tables by default.

### `data_quality_rollups`

Coverage, stale time, camera-health periods, model/configuration changes, and usable-sample percentages.

## 6.2 Retention

Initial configurable defaults:

| Data                             |                                  Default |
| -------------------------------- | ---------------------------------------: |
| Detailed normalized observations |                                  30 days |
| Heatmap cells                    |                                  90 days |
| Trajectory segments              | 30 days unless forensics plan extends it |
| Daily rollups                    |                                24 months |
| Optional six-hour rollups        |                                12 months |
| Incident facts                   |      according to incident/evidence plan |
| Summary/finding memory           |              according to reporting plan |

These are product defaults, not hard-coded forever. Plan versions may override them.

## 6.3 Ingestion behavior

- Analytics writes a Mongo outbox row in the same transaction as operational state.
- A warehouse writer claims outbox batches.
- Rows are inserted in batches; never one synchronous ClickHouse call per camera sample.
- The outbox is acknowledged only after ClickHouse confirms the batch.
- Warehouse outage increases backlog but does not stop current state, rules, incidents, or alerts.
- Backlog age and row count are exposed as deep-health metrics.
- Raw observations may be compacted by each Feature Recipe:
  - persist state changes immediately;
  - persist event observations individually;
  - sample continuous values on meaningful change or maximum interval;
  - persist periodic quality heartbeats;
  - aggregate heatmap positions into cells;
  - summarize trajectories into segments.

---

# 7. The Business Meaning Layer

The Business Meaning Layer is a new `services/intelligence` service. It is the bridge between machine data and human reports.

It answers:

- What does this metric mean?
- Is a larger value good, bad, or context-dependent?
- How should it be aggregated?
- Which baseline is fair?
- Is there enough healthy data to make a claim?
- Which incidents and evidence support the claim?
- What may the LLM say?
- What must the LLM never say?

## 7.1 Collections

Database authority: `veyviz_intelligence`

| Collection                    | Purpose                                               |
| ----------------------------- | ----------------------------------------------------- |
| `business_metric_definitions` | Versioned human meaning and calculation rules         |
| `analysis_schedules`          | Daily/default and optional six-hour schedules         |
| `analysis_runs`               | Leased execution and reproducible lineage             |
| `calculated_facts`            | Deterministic human-ready facts                       |
| `baseline_snapshots`          | Comparable historical expectations                    |
| `detected_findings`           | Deviations, trends, recurrences, and associations     |
| `finding_relations`           | Links among findings, incidents, metrics, and actions |
| `insight_evidence_bundles`    | Frozen input sent to the LLM                          |
| `llm_summary_jobs`            | Durable leased LLM work                               |
| `summary_revisions`           | Generated, edited, approved, rejected summaries       |
| `recommendation_actions`      | Accepted, dismissed, completed recommendations        |
| `intelligence_outbox`         | Facts and summaries published to Reports/UI           |

## 7.2 `business_metric_definitions`

Each metric definition contains:

```text
metricKey
version
featureKey
humanName
humanDescription
businessQuestion
valueKind
unit
aggregationSemantics
higherIs
validScopeTypes
minimumCoveragePct
maximumStalenessSeconds
physicalCalibrationRequirement
cameraHealthDependencies
baselineStrategy
comparisonStrategy
findingStrategies
allowedCorrelations
privacyClass
humanSentenceTemplates
forbiddenClaims
reportSections
```

Example:

```json
{
  "metricKey": "queue.estimated_wait",
  "version": 1,
  "featureKey": "people.queue_monitoring",
  "humanName": "Estimated customer waiting time",
  "businessQuestion": "How long are customers likely to wait?",
  "valueKind": "duration",
  "unit": "seconds",
  "aggregationSemantics": ["median", "p90", "max", "duration_above_target"],
  "higherIs": "worse",
  "minimumCoveragePct": 90,
  "maximumStalenessSeconds": 120,
  "physicalCalibrationRequirement": "none",
  "baselineStrategy": "same_weekday_same_window_rolling_median",
  "forbiddenClaims": [
    "Do not claim exact per-person waiting time when the provider marks the value as estimated",
    "Do not call missing data zero",
    "Do not claim staffing caused the change without an approved external staffing fact"
  ]
}
```

## 7.3 `calculated_facts`

A calculated fact is deterministic and ready for a human or LLM.

```json
{
  "factId": "fact_...",
  "tenantId": "tenant-a",
  "metricKey": "queue.estimated_wait",
  "metricDefinitionVersion": 1,
  "period": {
    "from": "2026-08-25T00:00:00+05:30",
    "to": "2026-08-26T00:00:00+05:30",
    "timezone": "Asia/Kolkata"
  },
  "scope": {
    "siteId": "site-kochi",
    "businessArea": "Checkout Queue"
  },
  "value": {
    "kind": "duration",
    "seconds": 348
  },
  "statistics": {
    "medianSeconds": 185,
    "p90Seconds": 412,
    "sampleCount": 1080
  },
  "coverage": {
    "expectedSamples": 1440,
    "usableSamples": 1398,
    "usablePct": 97.08
  },
  "quality": {
    "state": "good",
    "cameraHealthPct": 99.1,
    "configurationChanged": false,
    "modelChanged": false
  },
  "lineage": {
    "queryVersion": "queue_daily_v2",
    "warehouseQueryHash": "sha256:...",
    "analysisRunId": "run_..."
  }
}
```

## 7.4 `detected_findings`

A finding is not free-form LLM text. It is a structured result of data exploration.

Finding types:

- baseline deviation;
- upward/downward trend;
- recurring problem window;
- threshold-duration breach;
- incident cluster;
- cross-metric association;
- cross-site contrast;
- data-quality degradation;
- camera/configuration/model change;
- unresolved previous problem;
- improvement after an acknowledged action.

Lifecycle:

```text
new
acknowledged
unresolved
resolved
dismissed
superseded
```

Every finding includes:

```text
findingId
findingType
scope
period
metric/fact IDs
baseline IDs
comparison
magnitude
statistical/heuristic confidence
business attention level
coverage gate result
camera-health gate result
related incident IDs
evidence IDs
firstSeen
lastSeen
recurrenceCount
status
```

“Business attention level” is not the same taxonomy as real-time alert severity.

---

# 8. Analysis cadence

## Default

- **Daily analysis:** default for all intelligence-enabled tenants.
- **Weekly analysis:** based on fresh weekly calculations and daily facts.
- **Monthly analysis:** based on fresh monthly calculations and verified history.
- **Six-hour analysis:** optional per package/tenant for operations that need intraday intelligence.
- **No default minute or hourly summary jobs.**

## Important distinction

The system may still calculate an hourly chart on demand from recent warehouse data. It does not need to pre-create and store an hourly summary for every signal and camera.

## Daily flow

```text
Close tenant-local day
      ↓
Check warehouse completeness and camera coverage
      ↓
Calculate facts
      ↓
Build baselines and comparisons
      ↓
Detect findings
      ↓
Resolve continuing findings
      ↓
Create frozen evidence bundle
      ↓
Queue LLM summary
      ↓
Publish deterministic facts immediately
      ↓
Publish LLM summary when validated
```

## Weekly/monthly flow

Recompute current values and comparisons from facts/warehouse. Retrieve previous approved summaries only for continuity:

- previous concerns;
- recommendations;
- unresolved findings;
- customer-approved edits;
- actions the customer marked completed.

Never use a previous summary as the source of a current number.

---

# 9. Data exploration before the LLM

The first release uses explainable, versioned methods.

## 9.1 Descriptive facts

- total;
- average;
- median;
- min/max;
- percentiles;
- duration above/below target;
- incident count and duration;
- unique count where valid;
- data coverage;
- camera-health coverage.

## 9.2 Baseline

Default baseline:

```text
same tenant
same scope
same metric
same weekday
same configured analysis window
recent comparable periods
excluding poor-coverage periods
excluding invalid calibration/configuration periods
```

Use rolling median as the initial expected value and MAD/IQR as robust variability. Require a minimum number of comparable periods before publishing a learned-baseline finding.

Suggested defaults:

- minimum 4 comparable periods for provisional baseline;
- 8 preferred;
- label provisional baselines visibly;
- never compare across a provider model/config change without a caveat or split.

## 9.3 Findings

- absolute and percentage change;
- robust deviation from baseline;
- repeated deviation in the same business window;
- sustained trend across daily facts;
- lagged association among allowed metric pairs;
- incident clustering;
- cross-site contrast normalized by coverage;
- quality/configuration explanations.

Correlation language is always:

> “associated with,” “followed,” or “coincided with”

unless a separately approved causal data source exists.

## 9.4 Learned rule suggestions

A repeated finding can produce:

```text
Suggested rule:
“While estimated queue wait is above 5 minutes for 3 minutes.”
```

It remains a suggestion until an authorized customer administrator approves it.

---

# 10. Exact LLM evidence bundle

The LLM never queries MongoDB, ClickHouse, camera streams, or object storage directly.

It receives `InsightEvidenceBundleV1`.

```json
{
  "bundleVersion": 1,
  "bundleId": "bundle_...",
  "tenant": {
    "tenantId": "tenant-a",
    "displayName": "ABC Supermarket"
  },
  "reportContext": {
    "reportType": "daily_operations",
    "locale": "en",
    "timezone": "Asia/Kolkata",
    "scope": {
      "siteId": "site-kochi",
      "siteName": "Kochi Branch"
    },
    "period": {
      "from": "2026-08-25T00:00:00+05:30",
      "to": "2026-08-26T00:00:00+05:30"
    }
  },
  "calculatedFacts": [],
  "detectedFindings": [],
  "baselines": [],
  "comparisons": [],
  "dataCoverage": [],
  "relatedIncidents": [],
  "evidenceReferences": [],
  "previousUnresolvedFindings": [],
  "previousApprovedSummaries": [],
  "glossary": [],
  "constraints": {
    "forbiddenClaims": [],
    "maxRecommendations": 5,
    "maxWords": 600,
    "mustSeparateFactsFromRecommendations": true,
    "mustCiteInternalIds": true,
    "previousSummariesAreMemoryOnly": true
  },
  "lineage": {
    "analysisRunId": "run_...",
    "bundleHash": "sha256:...",
    "metricDefinitionVersions": {}
  }
}
```

## 10.1 What previous summaries contain

Only approved summary revisions are eligible. Each is supplied as:

```text
summaryId
period
approvedText
approvedAt
factIds used then
findingIds used then
recommendation status
memoryOnly: true
```

Unapproved, rejected, or stale summaries are excluded.

## 10.2 LLM output contract

The LLM must return structured JSON:

```json
{
  "headline": "...",
  "executiveSummary": "...",
  "keyFindings": [
    {
      "text": "...",
      "factIds": ["fact_1"],
      "findingIds": ["finding_1"]
    }
  ],
  "recommendations": [
    {
      "text": "...",
      "basisIds": ["finding_1"],
      "confidence": "low|medium|high"
    }
  ],
  "caveats": [
    {
      "text": "...",
      "coverageIds": ["coverage_1"]
    }
  ],
  "continuity": [
    {
      "text": "...",
      "previousSummaryIds": ["summary_old"],
      "currentFactIds": ["fact_current"]
    }
  ],
  "followUpQuestions": []
}
```

## 10.3 Validation

Before saving or displaying the summary:

1. Validate JSON schema.
2. Verify every referenced ID belongs to the same tenant and evidence bundle.
3. Reject any key finding without at least one current fact/finding ID.
4. Check numeric tokens against allowed fact values/tolerances.
5. Reject causal language unless the bundle explicitly authorizes it.
6. Reject “zero” claims where coverage says missing/unusable.
7. Reject physical units without provider-confirmed calibration.
8. Reject private media URLs or raw biometric values.
9. Enforce locale and maximum length.
10. On failure, retry once with validation errors.
11. On second failure, use a deterministic non-LLM summary.

---

# 11. Performance isolation

## Real-time path

Must not call:

- ClickHouse synchronously;
- the LLM;
- PDF generation;
- email/WhatsApp/push provider;
- long report queries.

It commits operational state and outbox work in MongoDB.

## Warehouse path

- batched inserts;
- bounded worker concurrency;
- durable backlog;
- no direct user request waits for warehouse catch-up;
- read queries have time/row quotas;
- analysis jobs are staggered by tenant.

## Intelligence path

- separate service and pod;
- leased jobs;
- per-tenant concurrency;
- global LLM concurrency;
- token and cost budgets;
- circuit breaker;
- no automatic retry storm;
- daily analysis priority above optional six-hour analysis;
- reports can render deterministic content when the LLM is unavailable.

## Report path

Reports read a frozen evidence bundle and summary revision. They do not scan raw observation history during PDF generation.

---

# 12. Wave-one feature recipes

Build these first because they create the reusable foundation and the clearest commercial value.

1. Camera Health
2. Person Count
3. Footfall
4. Occupancy
5. Queue Depth
6. Queue Wait Estimate
7. Dwell
8. Peak-Time Analytics
9. Heatmap
10. Perimeter Presence/Intrusion
11. Line Crossing
12. Wrong Direction
13. After-Hours Activity
14. LPR Entry/Exit
15. LPR Whitelist/Blacklist
16. LPR Search

Wave two:

- calibrated crowd density;
- illegal parking;
- vehicle speed/lane violations;
- PPE;
- emergency exit obstruction;
- smoke/fire;
- face watchlist;
- attendance;
- vehicle journey;
- suspected vandalism.

Wave three:

- person/group Re-ID;
- customer journey;
- accident detection;
- abandoned-object ownership;
- spill;
- fall/fight/theft;
- generic anomaly;
- shelf/product interaction.

---

# 13. Program branches and worktrees

## 13.1 Integration branch

Create:

```text
mtp/vip1-integration
```

from the current remote tip of:

```text
origin/integration/mtp
```

Record the exact base SHA at execution time.

## 13.2 Lane branches

```text
mtp/vip1-contracts
mtp/vip1-commerce
mtp/vip1-topology
mtp/vip1-analytics
mtp/vip1-alerts
mtp/vip1-intelligence
mtp/vip1-web
mtp/vip1-reports-forensics
mtp/vip1-deploy
mtp/vip1-certification
```

Every lane uses its own Git worktree. No two agents share a writable working directory.

## 13.3 File ownership

| Lane                | Exclusive ownership                                                                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Contract Steward    | `libs/contracts/**`, new intelligence/observation contracts under `libs/shared/**`, `libs/data-authority/**`, root dependency/lock files |
| Commerce            | `services/tenancy/**`, `services/integration-hub/**`, commerce-specific gateway/API files                                                |
| Topology            | `services/topology/**`, topology gateway route directory, runtime-config topology contracts                                              |
| Analytics           | `services/analytics/**`, analytics gateway route directory, warehouse writer code                                                        |
| Alerts              | `services/alerts/**`, alert gateway route directory, notification-related mobile backend adapters                                        |
| Intelligence        | `services/intelligence/**`, intelligence gateway route directory                                                                         |
| Web                 | `apps/web/**` only                                                                                                                       |
| Reports/Forensics   | `services/reports/**`, `services/forensics/**`, their route directories                                                                  |
| Deploy              | `deploy/**`, `cloudbuild*`, infrastructure scripts, image registration, observability deployment                                         |
| Integration Steward | shared module registration files, global package manifests, gateway root bundle registration, conflict resolution                        |
| Certification       | tests and certification artifacts only; implementation changes return to owning lane                                                     |

No lane may edit another lane’s files. A required cross-lane change becomes a written contract request.

---

# 14. Contract-change protocol

Create:

```text
docs/platform/veyviz-intelligence-program/contract-requests/
```

A request contains:

```text
request ID
requesting lane
required behavior
existing contract limitation
proposed additive/breaking shape
consumer impact
example payload
test required
urgency
```

Only the Contract Steward modifies shared contracts.

A lane may build against a local fixture while waiting, but may not independently invent a competing wire shape.

---

# 15. Merge train

1. Lane rebases on the latest `origin/mtp/vip1-integration`.
2. Lane runs owned tests and repository gates.
3. Lane writes a handoff report.
4. Correctness/security reviewer reviews.
5. Product/UX/data reviewer reviews.
6. Integration Steward validates file ownership.
7. Integration Steward merges one lane at a time.
8. Full integration gates run.
9. Next merge begins only after the integration branch is green.
10. Agents never merge each other’s branches directly.

---

# 16. Phase and execution-pack map

```text
SERIAL
Pack 00 Program bootstrap
   ↓
Pack 01 Contract and architecture lock
   ↓
PARALLEL FOUNDATION
Pack 02A Commerce foundation
Pack 02B Camera AI Setup / Topology
Pack 02C Observation ingestion / Analytics
Pack 02D Alerting / Recipients / Delivery
Pack 02E Intelligence service skeleton
Pack 02F Web product shell
Pack 02G Warehouse infrastructure
   ↓
PARALLEL DOMAIN COMPLETION
Pack 03 Rule and Incident Engine
Pack 04 Warehouse and Compaction
Pack 05 Business Meaning Layer
Pack 09 Commerce Activation Journey
   ↓
Pack 06 EDA, Baselines, and Findings
Pack 10 Investigation Story
   ↓
Pack 07 LLM Evidence and Summary Engine
   ↓
Pack 08 Reports and Analytics Experience
   ↓
Pack 11 Staging Certification
```

---

# 17. Detailed execution packs

## Pack 00 — Program bootstrap and truth reconciliation

### Goal

Create a conflict-free execution environment and determine what current work is kept, replaced, or deleted.

### Work

- fetch all branches;
- record actual `integration/mtp` SHA;
- create `mtp/vip1-integration`;
- create worktrees;
- record baseline build/test failures;
- inventory V1 Drawing/AI Rule paths;
- inventory Pack 14 V2 paths;
- inspect `mtp/pack14-phase-d-rules`;
- produce a commit-by-commit salvage map:
  - keep as-is;
  - reimplement in new architecture;
  - keep test idea only;
  - drop;
- declare obsolete V1 files scheduled for deletion;
- add program charter, ownership matrix, dependency graph, scenario matrix, handoff template, and contract-request template;
- create a lane-ownership validation script.

### Exit

- clean integration branch;
- every lane has a unique worktree;
- no unexplained unmerged Pack 14 work;
- baseline evidence stored;
- all agents know what they may edit.

---

## Pack 01 — Architecture and contract lock

### Goal

Create one universal language for packages, scopes, signals, observations, rules, incidents, facts, findings, and LLM evidence.

### Contracts

- `FeatureRecipeV1`
- `CameraFeatureAssignmentV1`
- `CameraReadinessAssessmentV1`
- `ScopeDefinitionV1`
- `SignalDefinitionV1`
- `ObservationFrameV1`
- `ObservationValueV1`
- `DataQualityV1`
- `RuleDefinitionV1`
- `RuleConditionV1`
- `IncidentV1`
- `IncidentTransitionV1`
- `SeverityProfileV1`
- `RecipientGroupV1`
- `BusinessMetricDefinitionV1`
- `CalculatedFactV1`
- `BaselineSnapshotV1`
- `FindingV1`
- `InsightEvidenceBundleV1`
- `GeneratedSummaryV1`

### Rule sentence shapes

1. presence;
2. current scalar;
3. rolling count;
4. individual dwell;
5. condition held for;
6. affirmative absence;
7. crossing;
8. activity confidence;
9. fixed state;
10. identity/policy outcome;
11. missing signal;
12. direct external incident.

### Critical rules

- no arbitrary scripts;
- no unitless numeric field;
- `measurable:false` is first-class;
- result confidence and quality confidence are different;
- `unknown`, `no-match`, and `could-not-read` are different;
- physical units require provider-confirmed calibration;
- tenant comes from authenticated authority;
- observations carry provider/model/config lineage;
- whole scene is explicit;
- V1 contracts are marked for deletion, not compatibility.

### Exit

- schemas compile;
- examples for every wave-one recipe validate;
- negative tests prove invalid unit/calibration/confidence/identity combinations fail;
- no runtime code yet.

---

## Pack 02A — Commercial catalogue and entitlement foundation

### Goal

Represent what can be bought, how it is priced, what a customer owns, and the limits.

### Work

- product packages;
- feature SKUs;
- immutable plan versions;
- monthly/yearly prices;
- per-camera/per-site/flat billing units;
- included quantities and overages;
- retention/report-frequency entitlements;
- subscription states;
- entitlement read API;
- activation-operation state machine;
- operator management endpoints;
- seed a staging-only example catalogue;
- no production money activation.

### Exit

- a staging tenant can receive a versioned package entitlement;
- entitlement APIs return exact camera limits and feature keys;
- changed plan versions do not mutate existing subscription truth.

---

## Pack 02B — Camera AI Setup and Topology

### Goal

Replace the old calibration/AI-rule interface with a clean Camera AI Setup backend.

### Work

- feature recipe storage/projection;
- camera-feature assignment;
- scopes: scene, zone, gate, corridor, path, spot, mask, reference;
- camera readiness;
- physical calibration status supplied by provider;
- measurement bindings;
- composite Save Setup transaction;
- rule revisions;
- camera graph;
- provider configuration outbox;
- provider status/readback;
- reject feature activation without entitlement;
- reject physical units without valid provider calibration;
- delete old V1 `ai-rule-criteria` routes/models/UI integration after the new path compiles.

### Composite save

One user action may create/update:

- scope revision;
- measurement binding revisions;
- rule revision;
- provider configuration outbox.

All commit atomically or none commit.

### Exit

- whole-scene queue/occupancy setup works without geometry;
- one polygon supports multiple measurements/rules;
- reload reproduces exact saved setup;
- provider receives versioned desired configuration;
- old V1 write path is gone.

---

## Pack 02C — Universal observation ingestion

### Goal

Accept provider-neutral observations safely and store current truth without schedule-related data loss.

### Work

- HTTP and Redis ingestion;
- authenticated tenant authority;
- frame size and count limits;
- dedupe/conflict;
- current state;
- data quality;
- replay age;
- config revision validation;
- provider/model lineage;
- durable warehouse outbox;
- dead letters;
- no rule evaluation in the ingest validator;
- no schedule rejection;
- no synchronous ClickHouse write.

### Exit

- same event/hash = duplicate;
- same event/different hash = conflict and zero mutation;
- outside-schedule observation is stored;
- provider/model/config identifiers are queryable;
- ClickHouse unavailable does not stop accepted current state.

---

## Pack 02D — Alert Types, grading, recipients, and delivery

### Goal

Create one notification decision for email, WhatsApp, and push.

### Work

- remove generic mixed-unit Alert Type thresholds;
- add named severity profiles with typed input metric/unit;
- preserve Alert Type as business name/category/default profile/ceiling;
- recipient groups with minimum severity floor;
- principal/contact membership;
- per-person channel preferences;
- quiet hours optional;
- escalation and repeat policies;
- extend existing durable outbox;
- alerts transaction;
- incident snapshot;
- delivery snapshot;
- remove direct message-without-record path;
- unify mobile push behind the same decision.

### Exit

- one recipient can prefer push while another prefers WhatsApp;
- severity controls eligibility, not channel mapping;
- no incident/alert means no delivery job;
- suspended tenant suppresses external delivery while observations/incidents continue;
- historical delivery remains auditable after preferences change.

---

## Pack 02E — Intelligence service skeleton

### Goal

Create an isolated service for the Business Meaning Layer, EDA, and LLM jobs.

### Work

- new Nest service;
- own Mongo authority;
- models and indexes;
- tenant purge;
- internal APIs;
- scheduled-job leasing;
- warehouse read port;
- reports publication port;
- LLM provider port;
- all feature flags default off;
- no algorithms or provider calls yet.

### Exit

- service boots;
- indexes are proven;
- purge covers all collections;
- empty analysis run can be scheduled/claimed/completed;
- no core-product dependency on service readiness.

---

## Pack 02F — Web product shell and language

### Goal

Build the complete customer-facing navigation and wording against locked contracts.

### Screens

1. Plans and AI Features
2. Cameras and Readiness
3. Camera AI Setup
4. Rules
5. Alert Types and Severity Profiles
6. Recipient Groups and Preferences
7. Active Incidents
8. Analytics and Findings
9. Reports
10. Investigation Story

### Required language

- “Where should this apply?”
- “Entire camera”
- “Draw an area”
- “What should Veyviz measure?”
- “When should Veyviz treat this as a problem?”
- “What should this situation be called?”
- “Who should hear about it?”
- “How should this person be contacted?”
- “Data unavailable” must never render as zero.
- “Possible activity” for confidence-based activity models.
- “Not matched to enrolled identities,” not “unknown person identified.”

### Exit

- responsive desktop/mobile;
- English and Arabic;
- no backend identifiers exposed;
- screens run against contract fixtures;
- accessibility and state/error/loading tests.

---

## Pack 02G — Warehouse and intelligence infrastructure

### Goal

Provision isolated infrastructure without affecting the core staging product.

### Work

- dedicated ClickHouse staging workload;
- dedicated node selector/pool or separate VM;
- private network only;
- workload identity/service account;
- secret management;
- PVC/backup;
- resource requests/limits;
- NetworkPolicies;
- analytics and intelligence service images;
- health/readiness;
- warehouse migration job;
- metrics and alerts;
- staging flags off until certification;
- no production values changed.

### Exit

- warehouse survives pod restart;
- backup/restore test passes;
- core API latency is unchanged under warehouse load;
- warehouse endpoint is inaccessible publicly;
- no deployment proceeds when isolation prerequisites are absent.

---

## Pack 03 — Universal Rule and Incident Engine

### Goal

Evaluate all operational rules consistently and generate one durable incident per occurrence.

### Work

- subject resolution: camera, scope, camera set, floor, site, business;
- named signal reads;
- all 12 rule sentence shapes;
- active schedule;
- held-for;
- K-of-M noise tolerance;
- data freshness;
- affirmative absence handling;
- missing-data rules;
- episode open/update/escalate/evidence-lost/clear;
- cooldown;
- severity profile selection;
- direct external incident path;
- incident outbox;
- Operations Ledger events;
- delete old hand-written duplicate watchers where replaced.

### Exit

- sustained queue condition creates one incident;
- severity rise creates a transition and optional escalation delivery;
- dead camera cannot satisfy “nobody present”;
- stale evidence cannot open a normal incident;
- schedule closed stores data but creates no incident;
- direct external AI incident uses same downstream path.

---

## Pack 04 — Warehouse writer, compaction, and rollups

### Goal

Create scalable historical data without minute/hour summary sprawl.

### Work

- ClickHouse DDL/migrations;
- batched writer;
- backpressure;
- retry/dead-letter;
- Feature Recipe compaction policy;
- daily rollups;
- optional six-hour rollups;
- quality rollups;
- heatmap cells;
- trajectory segments;
- incident facts;
- query APIs/views;
- retention enforcement;
- backfill/rebuild command.

### Exit

- replay does not double count;
- warehouse outage drains later;
- raw retention deletes without deleting daily facts;
- 6-hour rollups exist only for enabled plans;
- no default minute/hour rollup tables;
- analytical queries do not hit hot operational Mongo.

---

## Pack 05 — Business Meaning Layer

### Goal

Convert warehouse measurements into deterministic human-ready facts.

### Work

- metric-definition registry;
- context snapshots;
- calculation registry;
- fact lineage;
- data-quality gates;
- physical-calibration gates;
- wave-one metric definitions;
- deterministic human sentence builder;
- fact APIs;
- UI projections;
- report bundle inputs.

### Exit

- every fact has metric definition, unit, scope, period, coverage, quality, and lineage;
- no physical-density/speed fact without provider validation;
- camera degradation appears in the fact;
- fact text can be rendered without an LLM.

---

## Pack 06 — EDA, baselines, comparisons, and findings

### Goal

Discover useful patterns before the LLM runs.

### Work

- daily/default scheduler;
- optional six-hour scheduler;
- weekly/monthly runs;
- comparable-period selection;
- robust median/MAD baseline;
- provisional-baseline state;
- change, trend, recurrence, clustering, association, cross-site findings;
- quality/config/model-change exclusions;
- finding fingerprint/lifecycle;
- unresolved-finding carry-forward;
- suggestion generation;
- no operational rule mutation.

### Exit

- low coverage prevents unsupported business finding;
- model/config change creates caveat or split;
- repeated Tuesday queue issue becomes one recurring finding;
- resolved finding remains linked to history;
- associations never claim causation.

---

## Pack 07 — LLM evidence, memory, and summary engine

### Goal

Generate useful human reports from controlled evidence without affecting product performance.

### Work

- frozen evidence bundle;
- previous approved summary retrieval;
- unresolved finding retrieval;
- async LLM jobs;
- provider abstraction;
- structured output;
- support-ID validation;
- numeric validation;
- causal-language validation;
- deterministic fallback;
- prompt/model/version audit;
- cost/token metrics;
- approval/edit workflow;
- remove synchronous `ReportSummaryLlmService` from the Reports request path.

### Exit

- LLM sees no raw DB or media;
- LLM outage leaves deterministic report working;
- unsupported number is rejected;
- previous summary cannot override current fact;
- approved customer edit is retained as memory;
- rejected summary is never retrieved.

---

## Pack 08 — Reports and Analytics Experience

### Goal

Present facts, findings, evidence, summaries, and recommendations as one understandable business story.

### Work

- Reports consumes frozen evidence bundle;
- no direct foreign-model reads;
- report run/artifact persistence;
- daily/weekly/monthly templates;
- deterministic and LLM sections;
- internal citations/deep links;
- data-coverage section;
- changes since prior report;
- unresolved findings;
- accepted/completed recommendation tracking;
- analytics dashboard;
- finding detail;
- comparison views;
- report approval/download/delivery.

### Exit

- report renders with LLM disabled;
- every claim links to fact/finding/evidence;
- poor camera coverage is visible;
- weekly/monthly current numbers are freshly calculated;
- reports do not scan raw history during rendering.

---

## Pack 09 — Paid activation journey

### Goal

Complete customer purchase through feature activation.

### Flow

```text
Choose package
→ choose quantity/cameras
→ quote
→ payment
→ entitlement
→ camera assignment
→ readiness
→ Camera AI Setup
→ provider validation
→ active
```

### Work

- sandbox Razorpay/PhonePe adapters according to existing decisions;
- webhook idempotency;
- invoice;
- entitlement publication;
- camera assignment;
- readiness status;
- setup-required state;
- provider activation;
- upgrade/downgrade/cancel;
- failed payment/grace;
- operator-sponsored/trial grants;
- customer-visible progress.

### Exit

- webhook replay creates no duplicate entitlement;
- payment does not mark unsuitable camera active;
- paid-but-unconfigured is visible;
- entitlement removal stops new provider configuration safely;
- no production provider activation.

---

## Pack 10 — Investigation and complete event story

### Goal

Let a customer retrieve the exact story behind an incident or finding.

### Work

- one correlation ID through observation, rule, incident, alert, delivery, acknowledgement, and evidence;
- timeline API;
- exact structured search;
- plate/face privacy controls;
- camera graph journey;
- evidence access authorization;
- opaque media references;
- semantic-search adapter behind a flag;
- natural-language query translated into approved query tools;
- LLM never directly executes unrestricted database queries.

### Exit

- “Why did this alert occur?” returns rule, readings, timeline, coverage, evidence, and delivery;
- cross-tenant search fails;
- unreadable plate is not interpreted as a non-match;
- expired evidence link is re-signed only after authorization.

---

## Pack 11 — Staging certification

### Goal

Prove the complete new product in staging. No production work.

### Required certification areas

- functional;
- tenant isolation;
- data authority and purge;
- performance;
- scale;
- chaos;
- LLM validation;
- provider outage;
- warehouse outage;
- notification delivery;
- payment sandbox;
- UI/UAT;
- security;
- privacy;
- backup/restore;
- cost observation.

### Release verdict

```text
READY_FOR_STAGING_UAT
STAGING_CERTIFIED
NOT_READY
```

There is no production-ready verdict in this program.

---

# 18. Scenario simulation matrix

Every relevant pack must implement automated tests for its owned scenarios.

| ID  | Scenario                                      | Required truth                                                |
| --- | --------------------------------------------- | ------------------------------------------------------------- |
| S01 | Whole-scene crowd/occupancy                   | No drawing required                                           |
| S02 | One polygon, two rules                        | Rules remain independent                                      |
| S03 | Measurement only                              | History/report, no incident or notification                   |
| S04 | Rule without drawing                          | Camera health/whole-scene smoke works                         |
| S05 | Direct external AI incident                   | Same incident/alert/delivery path                             |
| S06 | Sustained queue condition                     | One incident, not one alert per frame                         |
| S07 | Severity rises while open                     | Transition and idempotent escalation                          |
| S08 | Rule schedule closed                          | Observation stored; no incident                               |
| S09 | Camera dead during absence rule               | “Cannot tell”/health incident, not false absence              |
| S10 | Same event/hash over Redis and HTTP           | One accepted result                                           |
| S11 | Same event/different payload                  | Conflict; zero business mutation                              |
| S12 | Counter restart                               | New epoch; no double count                                    |
| S13 | Camera moved                                  | Readiness/config invalidated; reports caveat                  |
| S14 | Provider model changes                        | Period split/caveat; no silent baseline mix                   |
| S15 | Poor data coverage                            | Finding suppressed or clearly caveated                        |
| S16 | LLM unavailable                               | Deterministic report succeeds                                 |
| S17 | LLM invents a number                          | Validator rejects                                             |
| S18 | Previous summary conflicts with current facts | Current facts win                                             |
| S19 | Unapproved summary                            | Never used as memory                                          |
| S20 | Alert Type renamed                            | Historical alert snapshot unchanged                           |
| S21 | Recipient preference changes                  | New alerts use new preference; old audit remains              |
| S22 | Tenant suspended                              | Observations/incidents continue; external delivery suppressed |
| S23 | Tenant deleted                                | Mongo, ClickHouse, object storage, and summary memory purged  |
| S24 | Cross-tenant query                            | 403/zero results; no existence leak                           |
| S25 | Warehouse unavailable                         | Operational path remains healthy; durable backlog             |
| S26 | Mongo unavailable during ingest               | No ack; retryable failure                                     |
| S27 | LPR unreadable                                | `could_not_read`, never `denied`                              |
| S28 | No physical calibration                       | No people/m², metres, or km/h claim                           |
| S29 | Feature paid, camera unsuitable               | `setup_required`, never `active`                              |
| S30 | Payment webhook replay                        | One payment event/entitlement                                 |
| S31 | Notification disabled                         | Incident remains; no delivery                                 |
| S32 | Whole-scene and polygon heatmap               | Independent scopes and distributions                          |
| S33 | Multi-site comparison                         | Coverage-normalized and tenant-safe                           |
| S34 | Overnight schedule/DST/timezone               | Correct tenant-local period                                   |
| S35 | Late event after daily run                    | Reconciliation/versioned rerun                                |
| S36 | Evidence URL expired                          | Opaque reference re-signed after auth                         |
| S37 | 1,000-camera synthetic ingest                 | Core API latency stays within target                          |
| S38 | 5,000-camera synthetic analysis               | Runs outside core workload                                    |
| S39 | Finding unresolved over weeks                 | Continuity without copying stale numbers                      |
| S40 | Customer marks recommendation completed       | Later report measures outcome                                 |
| S41 | ClickHouse raw TTL runs                       | Rollups/facts remain                                          |
| S42 | Rule deleted                                  | Audit remains; provider config removes it                     |
| S43 | Scope revision changes                        | Existing rule requires review/rebind                          |
| S44 | AI provider sends wrong tenant                | Rejected with zero mutation                                   |
| S45 | Provider reports calibrated density           | Unit accepted with calibration lineage                        |
| S46 | Provider loses calibration                    | Physical metric becomes unavailable, not zero                 |
| S47 | LLM output has causal language                | Rejected unless explicitly supported                          |
| S48 | Report requested while summary pending        | Deterministic content returned                                |
| S49 | Two workers claim same analysis               | Lease/idempotency creates one result                          |
| S50 | Purge re-drive after partial failure          | Idempotent completion with counts                             |

---

# 19. Definition of done for the complete program

The program is complete only when:

1. V1 AI Rule Criteria UI/routes/models are removed from the new staging product.
2. Every wave-one feature is represented by a Feature Recipe.
3. Whole-scene and drawing-based setup both work.
4. The AI provider receives versioned configuration.
5. Observations are accepted through one contract.
6. Data is stored independent of rule schedules.
7. Incidents are episode-based.
8. Alert Type, severity profile, recipient group, and personal channel preference are separate.
9. No notification bypasses persisted incident/alert truth.
10. Historical observations reach the isolated warehouse.
11. Daily and optional six-hour analysis work.
12. Weekly/monthly analysis recalculates current facts.
13. Business Meaning facts carry coverage, quality, and lineage.
14. Learned baselines/findings work without an LLM.
15. The LLM receives only a frozen evidence bundle.
16. Previous summaries are memory only.
17. Reports work with the LLM disabled.
18. Search returns the observation-to-response story.
19. Payment sandbox activates entitlements without falsely activating unsuitable cameras.
20. All scenario gates pass in staging.
