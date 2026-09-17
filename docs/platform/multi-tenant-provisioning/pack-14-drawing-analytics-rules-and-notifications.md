# Pack 14 — Drawing, Durable Analytics, Dynamic Rules and Notification Repair

**Status: ADOPTED 2026-08-19 by owner ruling. Priority: runs BEFORE the remaining money work**
(pack 12/13's webhook door, provider dashboards and live-money wiring). Carve-out, also owner-ruled:
the seven in-flight billing review defects finish closing and merge first; the Razorpay dashboard
and webhook stay frozen until after this pack's Phase E.

This document is in two parts. **Part I — Adoption riders**: corrections established by verifying
the plan against the current `integration/mtp` trunk (the plan was authored against
`a121fb9d`, which predates Helm revisions 14–22). **Part II — the plan, verbatim** as the owner
finalized it across five design conversations. **Where a rider and the plan body conflict, the
rider wins.** The plan body is deliberately unedited.

---

## Part I — Adoption riders (verified against `integration/mtp`, 2026-08-19)

**R1 — Base and branch.** Implement from the CURRENT `integration/mtp` tip, not
`a121fb9d`, and not on a `codex/` branch. The plan's single-implementation-branch design is
preserved: one branch, `mtp/drawing-analytics-repair-v1`, branched from trunk, merged
phase-by-phase through the standing review/merge train. Reason, measured: revisions 14–22
(operator console, catalog-driven realm admission, tenant purge machinery, the pre-rollout
secret gate, and the 1,000+-test deploy-safety battery) exist only on the trunk; the plan's own
Phase H depends on that deploy path, and `a121fb9d` predates all of it.

**R2 — Work the plan describes as future is partly already built on trunk.** The Redis bridge
ALREADY has consumer groups, pending-reclaim and a tenant-scoped DLQ:
`XGROUP CREATE`/`XREADGROUP`/`XACK` at
`services/redis-publisher-bridge/src/redis-publisher-worker.ts:429-460,577,624`, `XAUTOCLAIM`
reclaim, and `tenant:{tenantId}:redis-publisher:dead-letter` at `:701`. The plan's Phase C
bridge half is therefore verify-and-extend, not build. What remains genuinely new on the
ingestion path: the ANALYTICS-side consumer group (Analytics still starts at `$`), the durable
inbox, dedupe/conflict handling, rollups and the counter epochs. Re-verify the exact split at
lane start — the trunk moves.

**R3 — Pack-08 reconciliation.** This pack ABSORBS pack-08's remaining scope. Before any bridge
edit, Phase A must produce an absorption map over pack-08's seven WIs: already-landed (parts of
WI-2/WI-6 per R2) / absorbed into Phase C or G / remaining pack-08-owned (e.g. WI-7 HA decision
D4). One owner for `services/redis-publisher-*` files. Two plans building the same files is how
lanes overwrite each other.

**R3 IS SATISFIED. The map is the section below** — derived and spot-checked against
`integration/mtp` at `31e83123` on 2026-08-19, every row read out of source rather than out of
either pack. Bridge edits are unblocked from here; Phase A itself still makes none.

### R3 absorption map — pack-08's seven work items against trunk

Every file:line below was opened and read. Where pack-08's own text disagrees, source wins.

| WI                                                                                          | Verdict                                                             | Measured at                                                                                                                                                                                                                                                                                                                                                                                                                                              | What it means for pack-14                                                                                                   |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **WI-1** identity bound to the key, `keySchema` v1/v2                                       | **LANDED — remove from scope**                                      | `redis-publisher-access.model.ts:74` (`@Prop({ enum: ['v1','v2'], default: 'v2' })`); `redis-publisher-bridge.ts:143` `parseTenantStreamKey`, `:235-238` publisher taken from the key prefix for v2 and only from the claimed username for v1, `:257-263` `key_schema_mismatch` refusal                                                                                                                                                                  | Nothing to build. Do not re-open the key shape.                                                                             |
| **WI-2** consumer groups, `XACK`, `XAUTOCLAIM`, idempotency                                 | **SPLIT: bridge half LANDED, analytics half ABSORBED into Phase C** | Bridge: `XGROUP CREATE` `redis-publisher-worker.ts:446`, `XAUTOCLAIM` `:523`, `XREADGROUP` `:577`, `XACK` `:624` **after** forward and dead-letter (`:621-622` carries the reason in-source: "Acknowledging first is how G2 lost messages"), dedupe marker `:648-666`, DLQ `:699-701`. Analytics: **none of it** — see the ingestion finding below                                                                                                       | Phase C builds the ANALYTICS side only. Verify-and-extend the bridge; do not rebuild it.                                    |
| **WI-3** per-publisher observed state; delete the Helm-boolean fiction                      | **STILL PACK-08-OWNED**                                             | `redis-publisher-access.service.ts:550` `toRuntimeStatus` still reads `REDIS_PUBLISHER_DATA_PLANE_ACTIVE` / `REDIS_PUBLISHER_GATEWAY_REACHABLE` from env; those env values are rendered from chart booleans at `deploy/helm/veyviz-hub/templates/extracted-owner-services.yaml:501-503` — they answer "is the chart enabled", never "is this publisher working"                                                                                          | Not absorbed. Needs a new bridge→lifecycle command, so it carries the `contracts:catalog` + RPC-adapter obligation with it. |
| **WI-4** lease, `ACL GETUSER` verification, event-driven revoke                             | **STILL PACK-08-OWNED**                                             | `redis-publisher-access.service.ts:422` — `revision` is `sha256(aclFragment)`, a content hash, never acknowledged per publisher; no `SET NX PX` lease anywhere; `redis-publisher-acl-sync.ts` still fires blind on a 60 s timer                                                                                                                                                                                                                          | Not absorbed.                                                                                                               |
| **WI-5** staged canary to `CUSTOMER_VISIBLE`; credential reference not caller URL           | **STILL PACK-08-OWNED**                                             | `redis-publisher-access.service.ts:360-365` is PING-only; `customerVisibleWrite: false` is pinned as a **literal type** at `libs/shared/src/domain/redis-publisher.ts:127`; `:329` still accepts a caller-supplied `redisUrl` carrying the password                                                                                                                                                                                                      | Not absorbed. Unpinning that literal is a shared-lib contract change — coordinate consumers.                                |
| **WI-6** DLQ hash / redacted excerpt / per-publisher quota / shared rejection enum / replay | **PARTIALLY ABSORBED**                                              | Absorbed into Phase C: redaction, DLQ shape, replay. **Remaining pack-08-owned:** per-publisher quota and the shared rejection enum — `redis-publisher-worker.ts:725` still writes `fields_json` wholesale, `:681`/`:729` share ONE `MAXLEN ~ 20000` (`DEFAULT_TRIM_MAX_LEN` at `:133`) across every publisher's forward and DLQ, and the reject reasons are still a LOCAL union of 10 at `redis-publisher-bridge.ts:3-13`, not an enum in `libs/shared` | Split ownership. Phase C must not quietly take the quota with it.                                                           |
| **WI-7** two costed HA options (decision D4)                                                | **STILL PACK-08-OWNED — and D4 DOES NOT EXIST**                     | `deploy/helm/veyviz-hub/values.yaml:536` and `:553` pin `redisPublisherBridge.replicas: 1` and `redisPublisherGateway.replicas: 1`. `context/DECISIONS.md` contains **no D4**, under any heading                                                                                                                                                                                                                                                         | **Flag to the owner: pack-08 cites an owner decision that was never taken.** Not pack-14's to take.                         |

**Ownership rule this map establishes:** `services/redis-publisher-*` stays **pack-08-owned** for
WI-3, WI-4, WI-5 and WI-6's quota/enum half. Pack-14 Phase C touches those files only for the
analytics-side consumer group and the DLQ shape it absorbs. **Merging this map does not license
bridge edits** — Phase A makes none.

**R4 — Purge and tenant-isolation registration.** The nine new Analytics collections MUST be
added to `TENANT_PURGE_OWNED_COLLECTIONS` (`libs/contracts/src/tenancy-commands.ts`) and the
data-authority `ownsCollections` inventory **in the same PR that creates them**. A gate-enforced
diff test (`tools/contracts/tenancy-contract-set.test.mjs`) exists and goes red otherwise — that
red is correct, not a nuisance. `ai_rule_criteria` is already inventoried; the new collections
are not.

**R5 — Delivery-outbox field alignment.** The existing durable outbox is
`notification_delivery_jobs` (`services/alerts/src/models/delivery-job.model.ts`) with
`retryAfter`, `providerAcceptanceState`, `deliveryState`, plus `delivery-attempt` records and the
alerts outbox. The plan's `scheduledFor` and new `scheduled`/`suppressed_by_policy` states extend
THAT scheme — no parallel field system, no second queue, exactly as the plan's own "reuse and
extend" clause intends.

**R6 — Suspension interaction (absent from the plan body; binding here).** For a SUSPENDED
tenant: measurements continue to be stored (suspension stops people, not machines — the same
principle the suspend feature shipped with); rule evaluation and in-product alert records
continue; WhatsApp/email delivery jobs become terminal `suppressed_by_policy` with reason
`tenant_suspended` for the duration. Tests in both directions (suspended → suppressed;
reactivated → delivery resumes for NEW alerts only, no backfill send).

**R7 — Scale-gate realism.** The staging cell's machine shape is owner-fixed (COST-001); 5,000
cameras at 1 fps cannot run on it. Amend the scale gates: 100 cameras live on the staging
profile; 1,000 and 5,000 via a synthetic harness (throwaway namespace or local Redis+Mongo
replica-set profile). A gate that has not run reports **UNRUN** — never green, never
skipped-as-pass. Retention defaults stay "proposed" until the harness numbers exist, exactly as
the plan says.

**R8 — i18n.** Every new UI string (Drawing rules panel, notification policy, freshness labels,
provenance) ships English + Arabic in the same PR. `check:i18n` stays green.

**R9 — Mongo transactions proof.** The plan assumes replica-set transactions. Staging Mongo is a
single-pod `rs0`. BEFORE Phase C merges: run `rs.status()` plus one real multi-document
transaction on staging and record the result in this pack. (This is also the long-standing prime
suspect behind the historical IAM permission-save 500.)

**R10 — Verified-present, no rebuild needed.** `topology.ai_rule_criteria.read/write` are fully
wired end-to-end (permission catalog → capability packs → gateway aliases → IAM → controller
`@RequirePermission`). V1 routes exist exactly as the plan preserves them:
`POST /ingest-api/api/topology/ai-rule-measurements`
(`services/api-gateway/src/api/topology/ai-rule-measurements.controller.ts:20`) and the
`ai-rule-criteria` GET/GET/POST. The drawing admin page exists at
`apps/web/app/[locale]/admin/tools/drawing/page.tsx`. The V2 names
(`CanonicalCameraMeasurementFrame`, `measurement_inbox`, …) have ZERO matches on trunk — a clean
namespace.

**R11 — `img:stream` caution confirmed; two counts in it corrected.** It is a real, gated stream
and Phase G's audit-first, seven-day-observation, separate-release stance is correct and stands.
Two figures in the original rider are wrong and are corrected here rather than left to drift:

- **The file count is 71 tracked files, not 70** (`git grep -l "img:stream" | wc -l`, measured
  2026-08-19 at `31e83123`; 45 of them outside `docs/`). The count moves whenever a doc mentions
  the string — this document is itself one of the 71 — so treat it as an order of magnitude, not
  an invariant, and re-measure at Phase G rather than quoting this number.
- **`deploy/` does NOT reference it. At all.** `git grep -l "img:stream" -- deploy` returns
  nothing, and neither does `-- deploy/helm`. **Phase G step 8's "Kustomize and generated Helm"
  removal sub-step is therefore EMPTY** — there is nothing to remove there, and a lane that goes
  looking will burn a cycle finding that out. The rider's "deploy configs" claim is withdrawn.

**Pack-08 G12 is DECIDED, not open.** The bridge already refuses `img:stream` unless
`REDIS_PUBLISHER_BRIDGE_ACCEPT_IMG_STREAM` is set — parsed default-off at
`services/redis-publisher-bridge/src/runtime-config.ts:233`, enforced with reject reason
`stream_has_no_consumer` at `services/redis-publisher-bridge/src/redis-publisher-bridge.ts:285-291`.
"Stop accepting the stream behind a flag" was WI-2's own named option and it shipped.

**R12 — Sequencing record.** Owner ruling 2026-08-19: pack-14 before remaining money work.
Register rows and the work order are updated when this document merges to trunk. NOT_READY and
every standing guardrail unchanged; nothing in this pack authorizes production.

**R13 — The chain runs all the way to the CHANNEL, and today it stops short.** Owner, 2026-08-19,
naming the scope he expected: _"per drawings -> per rule -> per alert type assignment -> per
notification service"_. The first three hops are in this plan; **the fourth is not, and the plan
must carry it.**

_Measured on trunk 2026-08-19, so the gap is stated rather than assumed:_

- The delivery layer already supports **three** channels — `DELIVERY_CHANNELS = ['email',
'whatsapp', 'push']` with providers `['smtp','twilio','aisensy','expo']`
  (`libs/shared/src/domain/delivery-outbox.ts:38,42`). Push is real in the pipe.
- An **Alert Type can only address two of them**: `whatsapp: string[]` and `email: string[]`
  (`libs/shared/src/domain/alert-type.ts:23-24`). **Nothing can point an alert type at push**,
  so the mobile app cannot be a notification target for a rule today, however the rule is set.
- Severity decides only **whether** to notify — `notifyOnSeverities` (max 4,
  `alert-type.ts:25`). There is **no per-severity channel routing**: a customer cannot say
  _critical goes to WhatsApp, high goes to email, medium is in-product only_. Every recipient on
  a list gets every notifying severity on their channel.

**Binding scope this rider adds to Phase E:** the notification policy is per Alert Type and
resolves **severity → channel set → recipients**, over all three channels including push, with
push targeting a tenant's enrolled devices rather than a typed address list. A rule's severity
therefore selects the channel set, which is what makes "criticality decides how loudly we shout"
real rather than a label. The customer-facing surface must show that mapping plainly, and it
follows the standing rule: a channel a plan or a device state cannot serve is **hidden, not
shown-then-refused**.

**Interaction with D15c (suspension):** whatever this rider builds, the delivery-side lifecycle
check is upstream of all of it — a suspended customer receives nothing on any channel, and adding
a channel here must not create a path around that.

---

## Part II — The plan (owner-finalized text, verbatim)

# Veyviz Drawing, Durable Analytics, Dynamic Rules and Notification Repair Plan

## 1. Summary and locked architecture

Implement from verified source commit `a121fb9d2f69a7c48f78e2fb8ce70e7edc24c2e1` in `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1`.

> Rider R1 overrides the base commit, the branch AND the repository path above. Work happens in
> **`E:\vw\integration`** on the current `integration/mtp` tip, branch
> `mtp/drawing-analytics-repair-v1`. The path in the sentence above is a residue R1 named but did
> not correct; it is corrected here because a lane that opens the wrong working copy branches from
> a 913-commit-old tree and every measurement it takes is of the wrong repository.

Create one remote implementation branch:

`codex/drawing-analytics-rule-repair-v1`

The candidate remains `NOT_READY` until every applicable gate below passes. No production deployment, database migration, `img:stream` removal or customer release is authorized by this plan.

### Locked product ownership

- **Topology** owns published geometry, measurement bindings, rule definitions and immutable revisions.
- **Redis Publisher Bridge** owns external Redis transport validation and forwarding only.
- **Analytics** owns durable measurement inbox, current state, history, rollups, rule evaluation state and incident episodes.
- **Alerts** owns Alert Taxonomy, alert persistence, realtime alert publication and notification delivery jobs.
- **Operations Ledger** owns audit-grade configuration and incident records.
- **API Gateway** performs authentication, tenant resolution, permission checks, validation, routing and error translation only.
- **Web Drawing and Settings** provide administrative configuration.
- **Web and Mobile** consume the existing Analytics and Alerts read contracts; they do not independently interpret raw AI payloads.

### Locked product concepts

```text
Published geometry
        ↓
Measurement bindings
        ↓
Continuous measurements
        ↓
Durable Analytics state/history
        ↓
Customer-defined rules
        ↓
Zero or one Alert Type per rule
        ↓
In-product alert
        ↓
WhatsApp/email delivery policy

Operations Ledger automatically audits the chain.
```

- A geometry defines **where**.
- A measurement binding defines **what AI measures**.
- A rule defines **when the measurement becomes an incident**.
- Alert Taxonomy defines **what the incident is called**.
- Notification policy defines **who receives an external message and when**.
- Operations Ledger is mandatory auditing, not a user-selectable rule output.
- Analytics does not require a rule or Alert Type.
- One drawing can have several compatible measurements and several rules.
- One rule maps to zero or one tenant-owned Alert Type.
- If one measurement must create two different incidents, configure two rules.
- Drawing rule schedule controls incident existence.
- Notification quiet hours affect WhatsApp/email only.
- In-product alerts remain immediate and visible during notification quiet hours.
- AI measures facts; Product owns rule outcomes, incidents, deduplication and delivery truth.
- No tenant-specific code or configuration assumptions are permitted.

### Compatible Drawing intents

| Existing intent   | Target representation                                       |
| ----------------- | ----------------------------------------------------------- |
| `entry_line`      | Line-crossing measurement with entry direction              |
| `exit_line`       | Line-crossing measurement with exit direction               |
| `passage_line`    | Bidirectional passage measurement                           |
| `count_zone`      | Polygon occupancy/count measurement                         |
| `queue_zone`      | Polygon queue-depth and occupancy measurements              |
| `dwell_zone`      | Polygon per-subject dwell measurement                       |
| `restricted_zone` | Polygon presence/dwell measurement                          |
| `lpr_gate`        | Line-based LPR binding; native LPR remains policy authority |
| `ignore_region`   | Detection mask only; never an Analytics or Alert rule       |

Line intents cannot be attached to polygon-only measurements. LPR requires an LNPR-enabled camera. Ignore regions cannot create measurements, rules or alerts.

## 2. Interfaces, contracts and persistence

### 2.1 Topology: separate geometry, measurements and rules

Keep existing calibration routes and payload compatibility. Published calibration remains the authority for geometry and calibration versions.

Add versioned Topology contracts:

#### `DrawingMeasurementBindingV1`

Required fields:

- `tenantId`, `siteId`, `registryId`, canonical `cameraId`
- `calibrationVersion`, `geometryId`
- Stable `bindingId`
- `measurementKind`
- Object class and capability requirements
- `currentAnalyticsEnabled`
- `historyAnalyticsEnabled`
- `siteOccupancyContribution`
- `freshnessThresholdSeconds`
- `enabled`
- Immutable `bindingRevisionId` and `bindingHash`
- Creator, updater and timestamps

Supported measurement kinds:

- `occupancy`
- `queue_depth`
- `line_crossing`
- `dwell`
- `restricted_presence`
- `lpr_recognition`

`ignore_region` remains calibration-only.

Add routes:

- `GET /api/topology/cameras/:registryId/measurement-bindings`
- `POST /api/topology/cameras/:registryId/measurement-bindings`
- `POST /api/topology/cameras/:registryId/measurement-bindings/:bindingId/deactivate`
- Equivalent `/web-api/topology/...` proxies

Permissions:

- Read: `topology.ai_rule_criteria.read`
- Create, revise and deactivate: `topology.ai_rule_criteria.write`

Viewer receives read-only controls. Admin role alone does not bypass the IAM permission.

#### `DrawingRuleRevisionV2`

Required fields:

- Stable `ruleId`
- Immutable `ruleRevisionId` and `ruleHash`
- Human-readable name
- `registryId`, `cameraId`, `calibrationVersion`, `geometryId`
- One or more compatible `bindingIds`
- Typed condition group
- Rule schedule and IANA timezone
- Optional severity override
- Optional `alertTypeKey`
- Episode policy
- Enabled/active status
- `reviewStatus`
- `baseRevisionId` for optimistic concurrency
- Audit actor and timestamps

Condition model:

- One top-level operator: `all` or `any`
- Maximum 16 predicates
- No arbitrary JavaScript, expression strings or nested executable scripts
- Supported predicates:
  - Occupancy count
  - Queue depth
  - Line-crossing count and direction over a rolling interval
  - Presence count
  - Individual dwell duration
  - Minimum number of qualifying dwell subjects
  - Minimum detection/track confidence
  - Native LPR policy outcome and LPR confidence

Individual dwell uses a composite predicate:

```text
minimumSubjects
minimumDwellSeconds
minimumTrackConfidence
```

This directly represents "at least two people individually present for at least 120 seconds."

Episode policy fields:

- `clearDurationSeconds`
- `cooldownSeconds`
- `evidenceLossGraceSeconds`

Add routes:

- `GET /api/topology/cameras/:registryId/drawing-rules`
- `GET /api/topology/cameras/:registryId/drawing-rules/:ruleId/revisions`
- `POST /api/topology/cameras/:registryId/drawing-rules`
- `POST /api/topology/cameras/:registryId/drawing-rules/:ruleId/deactivate`
- Equivalent `/web-api/topology/...` proxies

Activation rules:

- Activation creates a new immutable revision.
- `baseRevisionId` must match the currently active revision or return HTTP 409.
- New revision and Topology outbox event commit in one Mongo transaction.
- Do not deactivate the current revision before the replacement transaction succeeds.
- An Alert Type must exist, be enabled, belong to the same tenant and be scope-compatible before a mapped rule activates.
- Deleting a referenced Alert Type returns HTTP 409 until rules are remapped or deactivated.

Keep existing `ai-rule-criteria` routes as V1 compatibility adapters. They must not be removed during this repair.

### 2.2 Transport-neutral measurement contract

Create `CanonicalCameraMeasurementFrameV2`.

Core fields:

- `schemaVersion: 2`
- Stable publisher-generated `eventId`
- `sourceInstanceId`
- Monotonic `sequence`
- `occurredAt`
- `emittedAt`
- Canonical `registryId`
- `calibrationVersion`
- Typed `observations[]`
- Optional `ruleEvidence[]`
- `deliveryMode: live | replay`

Identity handling:

- Tenant authority comes from the mTLS service client or tenant-scoped Redis key.
- A payload `tenantId`, when present, must match the authenticated authority.
- Product resolves site, agent, camera and zone from canonical Topology.
- Optional identity echoes are accepted only when they match Product authority.
- Unknown or mismatched tenant, camera, agent, zone, geometry or calibration produces an explicit rejection with zero mutation.
- Short camera IDs remain V1 compatibility only; V2 requires `registryId`.

Limits:

- Maximum frame size: 256 KiB.
- Maximum observations per frame: 128.
- Maximum HTTP batch: 100 frames or 5 MiB, whichever is reached first.
- Future clock skew: maximum two minutes.
- Replay age: maximum 24 hours.
- Older frames are rejected with a stable reason code.

Observation types:

- Occupancy state
- Queue-depth state
- Line-crossing cumulative counters
- Dwell summary
- Restricted-presence state
- Source availability
- LPR recognition reference

One frame represents one camera sampling interval and may contain observations for several drawings. It must not create one Redis entry per drawing.

`ruleEvidence[]` is optional and may include:

- `ruleId`
- `ruleRevisionId` and hash
- Threshold echo
- Measured predicate inputs
- `subjectCount`
- `qualifyingSubjectCount`
- `measurable`
- Evidence references using opaque Product identifiers only

AI does not create Product `episodeId`. Analytics generates the canonical episode.

If stable track timing is unavailable, dwell evidence must say `measurable: false`; Product must not infer dwell from aggregate occupancy.

### 2.3 Redis and HTTP paths

Primary Redis stream:

`tenant:{tenantId}:analytics:stream`

AI publisher permissions remain:

- `XADD`
- `PING`
- `HELLO`

AI receives no read, delete, scripting or cross-tenant permissions.

Bridge behavior:

1. Read external tenant streams with `XREADGROUP`.
2. Validate publisher, tenant key, frame size and schema.
3. Attach authoritative `publisherId`, source stream and source message ID.
4. Normalize legacy or V2 payload.
5. Write to internal `analytics:measurements:v2`.
6. Acknowledge the external message only after internal forwarding succeeds.
7. Reclaim abandoned pending messages with `XAUTOCLAIM`.
8. Write permanent bridge rejection to an idempotent tenant-scoped DLQ before acknowledgement.

Analytics behavior:

1. Read `analytics:measurements:v2` with `XREADGROUP`.
2. Validate against its Topology-owned configuration projection.
3. Commit inbox, measurements, state, rollups, episode changes and business outbox.
4. Acknowledge Redis only after that transaction succeeds.
5. Reclaim pending messages after worker restart.

HTTP routes:

- Preserve `POST /ingest-api/api/topology/ai-rule-measurements` as V1.
- Add `POST /ingest-api/api/topology/measurement-frames/v2`.
- Add `POST /ingest-api/api/topology/measurement-frames/v2/batch`.

HTTP passes through the same normalizer and Analytics inbox as Redis.

Single response:

```text
accepted
duplicate
conflict
rejected
```

Batch response returns one status and reason code per `eventId`. A service outage returns 503 so the publisher retries with the same event IDs.

### 2.4 Durable Analytics storage

Add Analytics-owned collections:

- `measurement_inbox`
- `measurement_current_state`
- `measurement_history`
- `measurement_minute_rollups`
- `measurement_long_rollups`
- `measurement_config_projections`
- `rule_episodes`
- `analytics_business_outbox`
- `measurement_dead_letters`

Required uniqueness:

- Inbox: `tenantId + eventId`
- Current state: `tenantId + registryId + geometryId + measurementKind`
- History: `tenantId + eventId + geometryId + measurementKind`
- Config projection: tenant, camera, calibration and revision identity
- Active episode: one active episode per `tenantId + ruleId`
- Business outbox: tenant-scoped idempotency key

Deduplication:

- Product canonicalizes the frame and computes `payloadHash`.
- Same tenant/event ID and same hash returns `duplicate`.
- Same tenant/event ID with a different hash returns `conflict`, records a DLQ entry and creates no projection or alert.
- Redis and HTTP delivery of the same event creates one result.
- Late sequence values may populate history when valid but cannot overwrite newer current state.
- Product-generated alert idempotency uses `tenantId + ruleId + episodeId`.

Footfall repair:

- Replace replay-sensitive deltas with:
  - `counterEpoch`
  - Monotonic `totalIn`
  - Monotonic `totalOut`
- Same epoch with decreasing totals is rejected.
- Same epoch calculates only the difference from the last committed totals.
- A new epoch records a counter discontinuity and starts from the new cumulative totals.
- Publisher persists epoch and counters through ordinary restart.
- Replayed frames cannot increment totals twice.

Retention defaults:

- Redis transport recovery target: two hours.
- Publisher disk spool: 24 hours.
- Detailed history: one sample at most every five seconds, retained 30 days.
- Minute rollups: 90 days.
- Hourly/daily rollups: 13 months.
- Existing notification-delivery evidence retention: 180 days.
- Values are Helm-configurable but consistent across canonical Kustomize and generated Helm.
- Load tests must prove capacity before these defaults are promoted.

Analytics freshness states:

- `awaiting_data`
- `fresh`
- `stale`
- `unavailable`
- `rejected`
- `discontinuous`

Missing data must never render as a genuine zero. Stale data may show the last known value, timestamp and stale label.

### 2.5 Rule evaluation and episode behavior

Analytics evaluates every enabled rule independently.

- Measurements are stored even when no rule exists.
- Rule schedules affect rule evaluation only.
- Outside a rule schedule, Analytics continues to store measurements.
- When a schedule opens, evaluate only a fresh measurement.
- Simultaneous queue and crowd conditions create separate episodes when configured as separate rules.
- A rule opens one episode when its condition changes from false to true.
- Repeated one-second frames update the episode but do not create new alerts.
- Condition must remain false for `clearDurationSeconds` before closure.
- New occurrence after closure and cooldown creates a new episode.
- Schedule ending closes the active episode with `schedule_ended`.
- Stale or unavailable evidence cannot open an incident.
- Telemetry loss does not falsely clear an existing incident:
  - Mark episode `evidence_lost`.
  - Wait `evidenceLossGraceSeconds`.
  - Keep the incident open until a fresh clearing measurement or authorized operator resolution.
- Severity uses rule override when present; otherwise the selected Alert Type default.

New-rule defaults:

- Freshness threshold: 10 seconds for per-second measurements.
- Clear duration: 10 seconds.
- Cooldown: 60 seconds.
- Evidence-loss grace: 30 seconds.

Every default is visible and editable before activation.

Native LPR remains the visit and plate-policy authority. Analytics forwards accepted LPR recognition to native LPR and records only its Analytics projection. It must not recreate LPR visit-session authority.

### 2.6 Alerts, taxonomy and notification policy

Extend existing Alert Type notifications without replacing existing routes.

Current tenant Alert Type controls retained:

- Label and key
- Category
- Default severity
- Scope
- Enabled status
- WhatsApp recipients
- Email recipients
- `notifyOnSeverities`

Add notification delivery policy:

```text
policyMode: inherit | override
timezone
quietWindows
quietAction: delay | suppress
criticalBypass
```

Tenant defaults live in the existing `/en/settings` Notification Routing card.

Alert Type recipients and severity selection remain per Alert Type. Tenant defaults govern delivery timing, not automatic recipient selection.

Defaults:

- No quiet hours unless configured.
- When quiet hours are configured, default action is `delay`.
- Critical bypass is off unless explicitly enabled.
- No selected severities means no external notification.
- In-product alert still exists.

Quiet-hour behavior:

- `delay`: create the delivery job immediately with `scheduledFor` at the end of quiet hours.
- `suppress`: persist a terminal `suppressed_by_policy` delivery record.
- `criticalBypass`: send Critical immediately while other severities follow quiet hours.
- A delayed job that cannot find a send window within 24 hours becomes suppressed with an explicit reason.

Reuse and extend the existing durable delivery outbox. Do not build a second notification queue.

Alerts transaction:

- Resolve the same-tenant Alert Type and effective notification policy.
- Persist the Alert, immutable taxonomy/policy snapshot and workflow outbox in one transaction.
- Create idempotent per-recipient delivery jobs keyed by tenant, public alert ID, channel and recipient hash.
- Publish Web/Mobile realtime, Watchlist and Ledger side effects through the existing Alerts outbox.

Delivery truth remains distinct:

- Queued
- Scheduled
- Submitted
- Provider accepted
- Delivered
- Read
- Failed
- Suppressed
- Indeterminate
- Test mode

A dry run can never appear as accepted, delivered or read.

Alert Type schedule handling:

- Drawing rule schedule is the only incident schedule for Drawing rules.
- Do not create an independent Drawing Alert Type applicability schedule.
- Existing top-level Alert Type schedules remain compatibility-only for Watchlist behavior.
- Do not silently reinterpret existing schedules as notification quiet hours.
- Settings identifies legacy schedules as requiring review.

Historical Alerts retain their original type label, category, severity, mapping and notification-policy snapshots even after administrators edit the current Alert Type.

### 2.7 Operations Ledger and observability

Automatically publish versioned audit events for:

- Calibration publication
- Measurement binding activation/deactivation
- Rule revision activation/deactivation
- Alert Type mapping changes
- Measurement rejection/conflict
- Rule decision and evidence-loss transition
- Episode opened, updated and closed
- Alert created
- Delivery queued, suppressed, accepted, delivered, read or failed

Carry one public correlation ID from measurement through Analytics, Alerts, Ledger and delivery.

Structured logs contain:

- Timestamp and service
- Stable event/reason code
- Human-readable summary
- Correlation ID
- Tenant and canonical camera identity
- Geometry, binding, rule and revision identity where applicable
- Retryable flag
- Resulting action

Never log:

- Secrets or tokens
- Full payload bodies
- Faces or images
- Raw plate text
- Unmasked recipient addresses
- Private media URLs

Metrics:

- Consumer lag and oldest pending age
- Reclaimed pending count
- Inbox duplicates and conflicts
- Schema and identity rejections
- DLQ count and oldest age
- Rule-evaluation latency
- Active/evidence-lost episodes
- Business-outbox backlog
- Notification scheduled/suppressed/retry/indeterminate counts

Liveness checks process health only. Dependency and backlog problems belong to readiness/deep-health and alerting; they must not create restart loops.

## 3. Implementation and migration sequence

### Phase A — baseline, ADR and contract lock

- Create the single implementation branch from the verified head.
- Record baseline build/test failures without weakening tests.
- Add one ADR covering:
  - Domain ownership
  - Additive schema/index strategy
  - Mongo transaction requirement
  - Redis consumer groups
  - V1/V2 coexistence
  - Rollback behavior
- Add V2 shared schemas, internal command constants and contract tests.
- Add feature flags default-off:
  - `MEASUREMENT_V2_INGEST_ENABLED`
  - `MEASUREMENT_V2_RULE_ENGINE_MODE=off|shadow|active`
  - `MEASUREMENT_V2_TENANT_ALLOWLIST`
  - `LEGACY_MEASUREMENT_ADAPTERS_ENABLED`
- No runtime or production activation.

Exit: contracts compile; current public routes remain unchanged; tenant and permission negatives pass.

### Phase B — Topology models and Drawing UI

- Separate pure geometry from measurement bindings and rules.
- Implement immutable revisions, optimistic concurrency and atomic activation.
- Add Topology-to-Analytics durable configuration projection.
- Replace "Advanced rule criteria" with:
  - Measurements
  - Rules
  - Condition
  - Active hours
  - Alert result
  - Notification summary
- Selecting a rule hydrates every control from its active persisted revision.
- Switching rule or camera with unsaved changes requires confirmation.
- "Create Alert Type" opens `/en/settings` without losing the Drawing draft.
- Viewer is read-only.
- Admin must also possess the existing write permission.

Exit: multiple rules share one geometry; reload shows exact saved values; failed activation leaves the old rule active.

### Phase C — durable measurement ingestion

- Implement V2 Redis/HTTP normalizers.
- Replace bridge and Analytics `XREAD` with consumer groups.
- Add inbox, state, history, rollups, DLQ and indexes.
- Implement cumulative footfall counter epochs.
- Add Topology configuration projection/reconciliation.
- V1 Redis and HTTP adapters continue to work.
- `analytics:stream` becomes an actual typed V2 stream rather than an optional perimeter alias.

Exit: duplicate, conflict, replay, restart and partial-transaction cases produce one correct result.

### Phase D — rule engine, Alerts and Ledger

- Implement independent rule evaluation and episode lifecycle.
- Remove queue-first suppression in the V2 engine.
- Publish idempotent episode commands to Alerts.
- Persist Alert taxonomy/policy snapshots.
- Publish Ledger events through the owner service.
- Run V2 in shadow mode; no V2 alerts or user-facing writes yet.

Exit: shadow results match expected decisions without duplicate legacy alerts.

### Phase E — notification policy and customer UI

- Extend Notification Routing with tenant timezone and delivery defaults.
- Extend Alert Type editor with inheritance, quiet hours, action and Critical bypass.
- Extend existing delivery outbox with scheduled and suppressed states.
- Add delivery-history readback.
- Analytics UI displays freshness and distinguishes:
  - Measurement-backed occupancy/footfall/queue/dwell
  - Alert-backed incident trends
- Alerts UI displays rule, geometry, measurement and policy provenance.

Exit: severity/quiet-hour matrix proves in-product visibility independently from external delivery.

### Phase F — legacy migration and controlled cutover

Generate an idempotent migration proposal:

- Queue-depth threshold → explicit queue rule mapped to `ai_rule_queue_threshold`.
- Queue occupancy threshold → separate crowd rule mapped to `crowd_threshold_exceeded`.
- Dwell threshold → explicit dwell rule mapped to `ai_rule_dwell_threshold`.
- Restricted presence → explicit rule mapped to `ai_rule_restricted_presence`.
- Count-only configurations remain measurement-only unless an alert mapping already exists.
- LPR mappings remain owned by LPR policy.
- Mark migrated rules `review_required`.
- Do not rewrite historical alerts.
- Do not reinterpret Alert Type schedules.

Cutover steps per controlled tenant:

1. Import bindings/rules without activation.
2. Run shadow comparison.
3. Admin reviews and activates revisions.
4. Enable V2 engine for that tenant.
5. Disable legacy hardcoded alert mapping only for that tenant.
6. Prove no duplicate/missing alerts.
7. Expand only after the tenant gate passes.

Rollback:

- Set the tenant engine mode back to `off`.
- Re-enable legacy mapping.
- Retain additive V2 records for investigation.
- Do not delete V2 data or reverse immutable revisions.

### Phase G — `img:stream` migration and retirement

`img:stream` is not assumed unused. Historical architecture shows it can drive realtime Dashboard occupancy.

Sequence:

1. Freeze new `img:stream` assignments.
2. Inventory every deployed publisher, ACL, bridge reader and UI read model.
3. Add a `LegacyImgStreamAdapter` that converts occupancy into V2 observations.
4. Shadow-compare Dashboard occupancy, Analytics current state and history.
5. Migrate publishers to `tenant:{tenantId}:analytics:stream`.
6. Prove no Dashboard or occupancy regression.
7. Observe zero `img:stream` publishers and readers for seven continuous days across all tenants.
8. Remove it in a separate release from:
   - Contracts
   - ACL generation
   - Runtime configuration
   - Kustomize and generated Helm
   - Tests
   - Vendor documentation
9. Keep rollback artifacts until the post-removal observation gate passes.

### Phase H — platform reproducibility and release preparation

- Update canonical Kustomize sources first.
- Regenerate Helm runtime bundles only through the deterministic renderer.
- Do not manually patch generated bundles.
- Semantic diff must prove no existing provider, media, LPR, Redis, database, network or authentication wiring disappears.
- Render both runtime profiles and run strict placeholder/digest/config guards.
- Add consumer-group names, feature flags, retention and deep-health configuration consistently.
- No new provider secret is expected.
- Terraform plan must show no unintended secret-version removal, IAM broadening or resource destruction.
- Add Mongo index/migration hooks as idempotent pre-upgrade jobs.
- Prove backup and disposable restore for Analytics and Alerts additions.
- Production remains blocked until separate authorization.

## 4. Test and acceptance gates

### Contract and unit gates

- Every V2 schema and reason code.
- V1 compatibility adapters.
- Geometry/measurement compatibility.
- Rule condition boundaries: below, equal and above.
- `all` and `any` predicate evaluation.
- Schedule timezone, overnight window and boundary behavior.
- Exact individual dwell and qualifying-subject count.
- Unmeasurable dwell.
- Revision hydration and 409 concurrency.
- Same-tenant Alert Type validation.
- Viewer denial and admin-without-permission denial.
- Delivery severity and quiet-hour calculation.

### Durability and failure gates

Test with real Redis and Mongo replica-set integration:

- Exact replay.
- Same event ID with changed payload.
- Redis and HTTP duplicate delivery.
- Bridge restart.
- Analytics restart.
- Redis restart.
- Pending reclaim.
- Crash after internal forward but before external acknowledgement.
- Crash after database commit but before internal acknowledgement.
- Database failure before commit.
- Database failure after provider acceptance.
- Out-of-order sequence.
- Late historical frame.
- Counter replay.
- Counter decrease in same epoch.
- New counter epoch.
- Publisher 24-hour spool replay.
- Outbox retry and DLQ replay.
- One fact, one episode, one Alert and one delivery per recipient.

### All-intent product matrix

- Entry line.
- Exit line.
- Passage line.
- Count/occupancy polygon.
- Queue polygon.
- Dwell polygon.
- Restricted-presence polygon.
- LPR gate with native LPR materialization.
- Ignore region with proof that it creates no measurement or alert.
- Multiple compatible measurements on one geometry.
- Multiple rules of the same measurement with different thresholds, schedules, severities and Alert Types.
- Queue and crowd simultaneously true.
- Overlapping occupancy authorities rejected unless explicitly configured as disjoint/non-aggregating.

### Identity and tenant-negative matrix

- Correct tenant and canonical camera.
- Wrong stream tenant.
- Payload tenant mismatch.
- Wrong camera.
- Unknown camera.
- Wrong agent/site/zone echo.
- Unknown geometry/calibration/binding/rule/revision.
- Cross-tenant Alert Type.
- Revoked publisher.
- Oversized frame.
- Invalid observation kind.
- Raw shared-stream write denial.
- No cross-tenant Analytics, Alert, Ledger, realtime or notification mutation.

### UI and workflow acceptance

At `/en/settings`:

- Add recipients.
- Configure tenant delivery defaults.
- Create Alert Type.
- Select recipients and severities.
- Configure quiet hours.
- Save, reload and verify exact readback.

At `/en/admin/tools/drawing`:

- Select camera.
- Create and publish geometry.
- Add several measurements.
- Add several rules.
- Map tenant Alert Types.
- Save, reload and verify every value.
- Edit using optimistic concurrency.
- Deactivate without deleting history.

Product chain:

```text
Drawing publish
→ configuration projection
→ AI readiness
→ Redis/HTTP measurement
→ Analytics current/history
→ rule episode
→ Alert
→ Web/Mobile realtime
→ Operations Ledger
→ notification delivery history
```

### Analytics and notification acceptance

- Measurements with zero rules.
- `awaiting_data` rather than zero.
- Stale last-known value with timestamp.
- Explicit unavailable source.
- Rule inactive while Analytics continues.
- Rule already true when schedule opens.
- Evidence loss does not falsely clear an incident.
- In-product alert visible during quiet hours.
- Delay, suppress and Critical bypass.
- Provider accepted, delivered, read and failed shown distinctly.
- Dry run displayed only as test mode.

### Scale gates

Simulate:

- 100 cameras at one frame per second.
- 1,000 cameras at one frame per second.
- 5,000 cameras at one frame per second.

Measure:

- Redis memory and retention.
- Bridge and Analytics consumer lag.
- Mongo write rate and transaction latency.
- Rule-evaluation latency.
- Outbox latency.
- CPU and memory.
- Recovery after a two-hour backlog.
- 24-hour spool replay without duplicate totals or incidents.

No rollout if:

- Pending age exceeds the recovery objective.
- Memory is unbounded.
- Any frame is silently skipped.
- Footfall diverges after replay.
- One tenant delays or leaks into another tenant.

### Regression and release gates

- Existing Web Dashboard, Analytics, Alerts, Drawing, Settings, Watchlist and LNPR regression.
- Mobile Analytics and Alerts contract/render regression.
- Existing V1 vendor ingest regression.
- Existing Redis ACL regression.
- Domain-boundary and tenant-isolation static gates.
- Source-to-generated Helm parity.
- Terraform validation and no-destructive plan.
- Exact affected images built through Cloud Build.
- Immutable digests, SBOM, signatures and provenance.
- Non-production multi-tenant end-to-end proof.
- Rollback rehearsal using feature flags and a known-good post-authority Helm revision.

Only after every gate passes may the result be presented as:

`READY_FOR_PRODUCTION_AUTHORIZATION`

Production canary, live provider sends, `img:stream` removal and production data reconciliation each require separate explicit authorization.

## 5. Assumptions and defaults

- Redis remains the primary continuous measurement transport.
- HTTP is a compatible low-rate and replay transport.
- MongoDB replica-set transactions are available in production; local integration uses a replica-set test profile.
- Existing public routes remain available.
- Existing permissions are reused; no role-based bypass is added.
- Alert Types are tenant-owned. System types are optional templates copied into a tenant, not global mandatory mappings.
- No Drawing-specific Alert Type applicability schedule is added.
- Watchlist schedule behavior remains unchanged.
- Existing durable Alerts delivery outbox is extended, not replaced.
- Existing Operations Ledger owner is reused; no new audit database or service is introduced.
- Mobile does not gain Drawing administration in this repair.
- Retention and episode defaults are visible, configurable and never tenant-hardcoded.
- Historical alerts, rules and delivery records are preserved.
- Migrations are additive and idempotent.
- Production rollout is outside current authorization.

---

## Appendix — design decisions carried from the five authoring conversations (binding)

These were settled during the plan's authoring and are restated here so no lane re-litigates them:

1. **Intent ≠ Alert Type.** Built-in mappings (`ai_rule_queue_threshold`, `crowd_threshold_exceeded`,
   `ai_rule_dwell_threshold`, `ai_rule_restricted_presence`) become optional starter templates.
   The queue-first `else if` suppression (a queue alert silencing a simultaneous crowd alert) is a
   confirmed live defect at `services/analytics/src/services/analytics.service.ts` (~:1480 at
   authoring) and is replaced by independent rules.
2. **No "Analytics-only rules."** Analytics feed flags live on the measurement binding; a rule
   exists only to create incidents.
3. **One rule → zero or one Alert Type.** Two business meanings = two rules on the same geometry.
4. **Three-schedules question settled as TWO for Drawing:** rule schedule (incident existence) +
   notification quiet hours (external delivery only). The conversation-2 "Alert-Type applicability
   schedule" was explicitly rejected in conversation 5 — it could suppress unrelated incidents
   sharing the type. Existing Alert Type schedules stay Watchlist-compatibility-only.
5. **Measurements survive schedule-off.** The current HTTP path discarding out-of-schedule
   measurements at Topology (`ai-rule-criteria.service.ts` ~:197 at authoring) is a defect this
   plan removes: store always, evaluate rules only in-schedule.
6. **`qualifyingSubjectCount`** is the mechanism for "N people each individually over T seconds";
   aggregate dwell can never prove it; unmeasurable tracking ⇒ `measurable: false`, never an
   inferred incident.
7. **The criteria readback defect is real and fixed in Phase B:** the UI must hydrate every
   control from the active persisted revision, never component defaults — the current form can
   silently overwrite a saved rule with defaults.
8. **No cross-service transaction.** Analytics and Alerts have separate database authorities;
   the chain is per-service transactions joined by idempotent outboxes
   (`tenantId + ruleId + episodeId` for alert creation).
9. **UI language:** "Advanced rule criteria" is retired as a label; the operator sees
   Measurements / Rules / Condition / Active hours / Alert result / Notification summary.
10. **AI stays measurement-only and `XADD`-only.** It never names alert types, never creates
    episodes, never receives read or cross-tenant capability.
