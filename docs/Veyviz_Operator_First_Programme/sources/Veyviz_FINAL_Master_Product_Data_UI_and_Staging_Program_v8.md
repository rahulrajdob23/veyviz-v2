# Veyviz Final Master Product, Data, UI and Staging Delivery Program — v8

**Edition:** Final human-first consolidated authority — 2026-08-28  
**Repository:** `accumenbridge/veyviz-mobile-app-v1`  
**Audited branch:** `integration/mtp` at `3892e144379002a69f288db7171523b3793f12a5`  
**Environment:** `veyviz-staging` only; the older separate product is outside this staging programme  
**Supersedes:** disconnected v2-v6 planning addenda wherever this document states a final decision

---

## 1. What this document is

This is the single product and implementation story.

It explains:

- what the customer experiences;
- what the AI service does;
- what Veyviz sends and receives;
- where the data is stored;
- how rules, incidents, alerts and notifications work;
- how search, analytics, EDA and LLM reports work;
- what the home release shows;
- what the full enterprise product later enables;
- how Codex agents work in parallel without editing the same files;
- how every phase is deployed to staging and checked through the real UI.

Whenever a technical term appears, the product meaning is stated first.

### Final decisions that may not be reinterpreted

1. Veyviz is the product and business platform; the AI service is a separate processing provider.
2. Routine AI configuration is published by Veyviz for the AI service to pull and acknowledge. Veyviz calls the AI service directly only for bounded on-demand jobs such as forensics or later Re-ID.
3. Whole camera is an explicit scope named **Entire camera / scene**.
4. Geometry means where; a Feature Recipe means what to measure; a Rule means when it matters; an Incident means one continuing occurrence; an Alert Type means what the customer calls it; recipient policy means who; the person’s preference means how.
5. No permanent record is created for every analysed video frame or every unchanged heartbeat.
6. Frequent observations use change-plus-heartbeat and batching.
7. The first implementation uses existing MongoDB, PostgreSQL and object storage. BigQuery and ClickHouse are not deployed now.
8. Structured database search launches before semantic vectors or continuous Re-ID.
9. Learned baselines produce advice only. They never silently modify a live rule.
10. Previous summaries are memory, not current truth.
11. Home-first changes release order; it does not remove enterprise requirements.
12. Every release ends with automated staging proof and manual UI verification.

---

## 2. Veyviz explained through one home journey

A homeowner adds a Front Door Camera and enables:

- Person Presence;
- After-hours Activity;
- Structured Person Search;
- Camera Health.

The customer sees:

```text
Cameras
→ Front Door
→ AI Setup
→ Choose features
→ Check camera readiness
→ Confirm Entire camera
→ Create after-hours rule
→ Choose Alert Type and recipients
→ Run activation trial
→ Active
```

The customer creates this rule:

> When a person remains at the Front Door between 11 PM and 6 AM for at least 10 seconds, create “Front Door After-Hours Person.”

At 11:42 PM a person wearing red upper clothing and a black backpack stands at the door for 24 seconds.

### What the AI service does

The AI service reads the video, detects and tracks the person, checks the configuration revision, and sends:

- an immediate change from absent to present;
- a bounded heartbeat while the person remains;
- a change from present to absent;
- one completed searchable person-track summary after the person leaves.

It does **not** send every analysed frame to Veyviz.

### What Veyviz does

Veyviz:

1. verifies the registered AI identity and tenant;
2. verifies the event schema, camera, feature and configuration version;
3. refreshes the live Front Door state;
4. starts the rule’s ten-second timer;
5. opens one incident when the hold time completes;
6. creates one customer alert;
7. notifies the eligible people through their preferred channels;
8. stores one continuous presence segment rather than many identical rows;
9. stores one completed person track in Forensics PostgreSQL;
10. later calculates daily facts and findings;
11. allows the customer to search for the person and play the exact recording.

This single journey is the reference model for the entire product.
---

## 2A. The Front Door journey without database language

This section explains every internal record through the same Front Door event. It is the plain-language reference for product owners, designers, QA and implementation agents.

### What actually happens

A person appears at 11:42:07 PM, remains until 11:42:31 PM, and then leaves.

The AI service may analyse hundreds of video frames internally. Veyviz does not receive or store those hundreds of frame results.

The approved feature policy may tell the AI service to send only:

```text
11:42:07  Person state changed: absent -> present
11:42:17  Person is still present; this is a freshness heartbeat
11:42:31  Person state changed: present -> absent
```

Those small messages may share one or more Redis batches with observations from other cameras.

### What Veyviz keeps

| Product question | Human explanation | Internal record |
|---|---|---|
| Did this delivery already arrive? | A temporary delivery receipt, like a courier receipt | `measurement_ingest_receipts` |
| How far has this AI worker safely delivered for this camera? | A bookmark that moves forward, not a new diary page every time | `measurement_ingest_cursors` |
| What is happening right now? | One latest answer for Front Door presence | `measurement_current_state` |
| How long was the person continuously present? | One timeline bar from 11:42:07 to 11:42:31 | `measurement_state_segments` |
| What if a number changes many times? | A compact summary of the interval: minimum, maximum, average, last and coverage | `measurement_metric_buckets` |
| Did an actual one-time event happen? | One event such as a line crossing or plate read | `measurement_discrete_events` |
| Is this one continuing problem? | One incident opened, updated and closed | `rule_episodes` |
| Which other Veyviz services still need to react? | A reliable pending-work list, not measurement history | `analytics_business_outbox` |
| Can this person be found later? | One completed appearance record with searchable attributes and evidence | Forensics PostgreSQL track row |

Some earlier plans used the name `measurement_inbox`. The final purpose is a **short-lived ingest receipt register**; the preferred final name is `measurement_ingest_receipts`. If a migration temporarily retains the old collection name, its purpose and retention must still follow this final definition.

### Exactly how many permanent records are created

For the 24-second presence above, a normal result is approximately:

```text
Temporary ingest receipts:       one per transport batch, removed automatically after the retry window
Progress bookmark:               the same camera/source bookmark is updated
Current state:                   changed to present, then changed to absent
Permanent presence history:      one continuous segment
Rule incident:                   one episode
Customer alert:                  one initial alert
Completed searchable track:      one PostgreSQL track row
Media:                           one best-crop reference and one recording reference, if the package permits them
Daily analysis:                  one compact daily fact later
```

It is not six permanent measurement rows, six incidents or hundreds of frame rows.

### What the freshness heartbeat is for

At 11:42:17 the AI says “still present.” That message is not a second person and not a second incident. It proves:

- the camera is still producing usable data;
- the AI service is still processing the current configuration;
- the ten-second hold period truly completed;
- Veyviz should not mistake a dead camera for “nobody present.”

Veyviz evaluates the heartbeat, refreshes the hot live state and updates the same pending/open episode. It usually does not create another permanent history row.

### How retry and duplicate protection works without millions of receipt rows

High-frequency measurements use two levels:

1. **Batch receipt:** `batchId + canonical batch hash` catches an exact batch retry. The receipt has a short TTL.
2. **Camera/source progress bookmark:** `sourceEpoch + camera + monotonic sequence` prevents already committed frames from being applied twice.

The AI provider must keep a payload immutable after assigning its event ID and sequence.

```text
Same batch ID and same canonical content
-> return the previous result; do not apply twice.

Same batch ID and changed content
-> protocol conflict; reject and investigate.

Same person-present value ten seconds later with a new sequence and time
-> valid freshness evidence, not a duplicate.
```

Event-oriented records such as completed tracks, LPR reads and direct incidents also use stable event IDs and canonical hashes because each event matters individually.

### Why this scales to many cameras

Illustrative transport arithmetic, not an unmeasured capacity promise:

```text
1,000 stable cameras
x one idle heartbeat per minute
= 1,000 camera frames per minute

Batch 100 camera frames together
= about 10 Redis stream entries per minute
```

MongoDB may bulk-update the 1,000 small progress bookmarks/current-state freshness values, but it does not append 1,000 permanent unchanged history rows. A camera that remains absent can stay one long absence/healthy-coverage period rather than producing 1,440 separate history documents per day.

Actual batch bytes, Redis memory, consumer lag and Mongo write rate must be measured in the provider/cell activation test before high-frequency delivery is enabled.
---

## 3. Current repository truth and what must change

### Confirmed current strengths

The current repository already contains:

- tenant-bound service-client mTLS identity;
- bootstrap and certificate rotation;
- watchlist and topology snapshot/delta sync;
- current calibration and AI-rule readiness;
- V1 AI-rule measurements for queue, count, dwell, restricted presence and LPR gate;
- a V2 measurement contract that can carry several observations in one camera frame;
- alerts, recordings and LPR ingest;
- Forensics job/callback infrastructure;
- Redis publisher identity and consumer-group processing;
- Service Clients UI;
- a current GKE AI integration Bible.

### Confirmed gaps

The current V2 measurement contract is a contract lock and is not yet the complete operational route/storage system. The current browser Drawing experience still depends on the old AI-rule path. The current contracts do not yet fully cover completed person/vehicle tracks, Feature Recipes, provider capability certification, full feature readiness, activation trials, comprehensive camera health or the final Business Meaning layer.

### Stale paths to replace in the new staging product

- old `/ai-rule-criteria` Web write/read path;
- business policy stored beside drawing geometry;
- schedule checks that discard measurements before history;
- one alert per repeated AI sample;
- generic mixed-unit Alert Type thresholds;
- separate push policy that does not follow the same recipient decision;
- Reports reading foreign operational databases directly;
- mall-only Dashboard assumptions for home customers.

There is no permanent V1 compatibility requirement. Useful tests and proven behavior may be salvaged; stale runtime paths may be deleted after the replacement passes staging.

---

## 4. Who owns what

| Responsibility | AI service | Veyviz product |
| --- | --- | --- |
| Video and model processing | Reads streams; detects, tracks, classifies, recognises and measures | Does not run the provider’s CV pipeline |
| Configuration | Applies the configuration revision it pulls | Publishes customer-approved configuration and Feature Recipes |
| Physical calibration | Performs provider-specific real-world calibration | Stores status, reference, version and permitted units |
| Measurements and tracks | Produces facts, quality, model/version and evidence references | Validates, normalises, stores and gives business meaning |
| Rules and incidents | Does not decide final customer policy | Evaluates customer rules and manages one continuing episode |
| Alert meaning | May report confidence or direct incident evidence | Owns Alert Type, severity profile, recipients and final delivery |
| Search | May produce structured attributes and optional later embeddings/Re-ID | Owns authorization, database search, result UX and audit |
| Analytics and reports | May supply raw facts/quality | Owns facts, baselines, findings, LLM evidence and reports |
| Commercial lifecycle | None | Owns packages, payments, entitlements, readiness and activation |

---

## 5. The permanent product layers

```text
Package and entitlement
        ↓
Camera assignment and Camera Role
        ↓
Feature qualification and readiness
        ↓
Camera AI Setup: scene / zone / gate / corridor / path / spot
        ↓
Provider configuration revision
        ↓
AI observations and completed tracks
        ↓
Current state and compact history
        ↓
Rule evaluation
        ↓
One incident episode
        ↓
Alert Type and Severity Profile
        ↓
Recipient Groups and personal channel preferences
        ↓
Delivery and audit
        ↓
Business Meaning, EDA, findings and advisory suggestions
        ↓
LLM briefing, report, search and investigation
```

### August-22 research translated

- **Drawing/Scope:** where should the AI look?
- **Measurement binding/Feature Recipe:** what answer should the AI produce?
- **Rule:** when does that answer become important?
- **Incident:** is this one continuing situation?
- **Alert Type:** what does the customer call it?
- **Notification:** who should know and how?

The Rules screen asks human questions:

1. What are you watching?
2. When does it count as happening?
3. When is the rule active?
4. What should this situation be called?
5. Who should be told?

---

## 6. Camera AI Setup and scope types

| Scope | Human meaning | Examples |
| --- | --- | --- |
| scene | Entire camera | General person presence, occupancy, smoke/fire, camera-wide activity |
| zone | A drawn area | Queue, restricted area, dwell, crowd |
| gate | A directed line | Entry, exit, footfall, wrong-way crossing |
| corridor | An area with expected flow | Queue, passage direction, transition |
| path | An expected route | Lane, traffic route, movement compliance |
| spot | A fixed bay or asset | Parking bay, emergency exit, machine asset |
| mask | Area excluded from processing or protected for privacy | Reflection mask, private window |
| reference | Provider physical-calibration reference | Known distance or ground-plane reference |

### Common camera setup

Configured once:

- tenant, site, camera and connector identity;
- camera role;
- timezone and business/monitoring hours;
- expected stream profile;
- privacy and processing masks;
- health baseline;
- evidence and data retention;
- provider/model capability;
- physical-calibration status;
- optional camera-graph placement.

### Feature-specific setup

Configured per feature:

- scope;
- object class;
- required signals;
- emission and history policy;
- confidence/quality requirements;
- optional rule;
- Alert Type;
- Severity Profile;
- recipients;
- analytics contribution;
- evidence policy.

---

## 7. Camera Role, qualification and activation

### Camera Role

A Camera Role describes the installation purpose and supplies readiness defaults. Standard roles include:

```text
Home Front Door
Home Driveway
Home Yard
Entrance/Exit
People-counting Overhead
Queue Overview
LPR Gate
Face Capture
Parking Overview
Traffic Lane
PPE Checkpoint
Perimeter Overview
Fire/Smoke Overview
Asset Monitor
```

Customers may create custom roles. A role recommends features; it does not buy or activate them.

### Four qualification gates

1. **Provider certification:** the provider/model/version proves it supports the Feature Recipe in this cell.
2. **Camera readiness:** the actual camera stream, view and quality are suitable.
3. **Configuration validation:** scope, settings, calibration and exact revision are valid.
4. **Activation trial:** a bounded test produces the required valid observations at acceptable quality and latency.

### Product states

```text
Not offered
→ Available to buy
→ Purchased
→ Setup required
→ Checking
→ Ready for trial / Blocked
→ Trial running
→ Ready / Trial failed
→ Active
→ Degraded / Suspended / Retired
```

### Front Door example

The customer chooses Structured Person Search for the Front Door.

Veyviz checks:

```text
Provider/model certified           PASS
Stream reachable                   PASS
Resolution/profile                 PASS against certified profile
Person visibility                  PASS
Night illumination                 WARN
Camera Role                        Home Front Door
Configuration revision applied     PASS
Test person track received         PASS
Snapshot and recording refs        PASS
```

The product activates with the honest message:

> Active. Night-time matching may be less reliable because lighting is below the preferred range.

---

## 8. Complete Feature Recipe catalogue

A Feature Recipe is the contract joining the customer feature, camera setup, AI requirements, returned data, rules, analytics, evidence, retention and billing.

### Field-by-field meaning

| Recipe field | Human meaning | Queue example |
| --- | --- | --- |
| featureKey | Stable machine name | people.queue_monitoring |
| version | Exact contract version | 1 |
| customerName | Label shown to customer | Queue Monitoring |
| allowedScopes | Where it can operate | scene, zone, corridor |
| recommendedCameraRoleKeys | Installations likely to work | Queue Overview |
| requiredProviderCapabilities | AI building blocks | person detection and tracking |
| providerConfigurationSchemaRef | Exact setup sent/published to AI | queue polygon and service point |
| outputSignals | Required and optional returned facts | queue count, estimated wait |
| readinessProfileKey | Checks before activation | visibility of queue and service point |
| physicalCalibration | Whether real-world geometry is needed | not required |
| availableRuleTemplates | Rule sentences the UI offers | above N for T seconds |
| analyticsMetricKeys | Historical business facts | p90 wait, time above target |
| evidencePolicyKey | When images/clips are needed | clip when incident opens |
| retentionPolicyKey | How long detail/rollups remain | package controlled |
| privacyClass | Privacy handling category | person analytics |
| billingUnit | How it is sold | per camera |
| deliveryPhase | Release priority | wave 1 |
| processingOwner | Who computes the raw result | AI service |
| dependencies | Capabilities required first | camera health and tracking |

“The catalogue validates against the JSON Schema” means the recipe files are structurally complete and use allowed values. It does **not** prove the model works. Model readiness requires certification and a camera activation trial.

### Person Intelligence

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| Person count | scene, zone | people.current_count | home_priority | ai_service |
| Crowd monitoring | scene, zone | people.current_count, people.crowding_score | wave_1 | ai_service |
| Overcrowd detection | scene, zone | people.current_count, people.crowding_score | wave_1 | ai_service |
| Queue depth | scene, zone, corridor | queue.current_count | wave_1 | ai_service |
| Queue waiting-time estimate | zone, corridor | queue.estimated_wait, queue.longest_wait | wave_1 | ai_service |
| Loitering | scene, zone | people.loitering, people.track_dwell | wave_1 | ai_service |
| Person description and structured search | scene, zone | person.track_summary | home_priority | ai_service |
| Group Re-identification | scene | group.reid_candidates | later_optional | ai_service |

### Footfall and Space

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| Entry/exit footfall | gate, corridor | footfall.increment, footfall.direction | home_priority | ai_service |
| Dwell time | scene, zone | dwell.track_summary | wave_1 | ai_service |
| Peak-time analytics | scene | footfall.peak_window | wave_1 | veyviz_derived |
| Heatmap | scene, zone | footfall.presence_heatmap | wave_1 | ai_service |

### Activity

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| Suspected vandalism | scene, zone | activity.vandalism | wave_2 | ai_service |
| Travel direction | gate, corridor, path, scene | activity.direction | wave_1 | ai_service |
| After-hours activity | scene, zone | activity.after_hours | home_priority | ai_service |
| Suspected theft | scene, zone | activity.theft | wave_3 | ai_service |
| Possible fall | scene, zone | activity.fall | wave_3 | ai_service |
| Possible fight | scene, zone | activity.fight | wave_3 | ai_service |
| Activity anomaly | scene, zone | activity.abnormal_activity | wave_3 | ai_service |

### Face

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| Face watchlist match | scene, zone, gate | face.identity_outcome | wave_2 | ai_service |
| Not matched to enrolled identities | scene, zone, gate | face.identity_outcome | wave_2 | ai_service |
| Face attendance | gate, zone | face.attendance_outcome | wave_2 | ai_service |
| Face tracking | scene, zone | face.track_summary | wave_2 | ai_service |
| Face forensics | scene | face.forensics_result | later_optional | ai_service |

### LPR

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| License plate recognition | gate, scene, zone | lpr.identity_outcome | home_priority | ai_service |
| Vehicle entry/exit | gate | lpr.visit_event, lpr.identity_outcome | wave_1 | ai_service |
| Vehicle denylist | gate | lpr.policy_outcome | wave_1 | ai_service |
| Vehicle allowlist | gate | lpr.policy_outcome | wave_1 | ai_service |
| Vehicle dwell | scene, zone, spot | vehicle.dwell | wave_1 | ai_service |
| Vehicle journey tracking | scene | vehicle.journey_candidates | later_optional | ai_service |
| Vehicle search | scene | lpr.identity_outcome | wave_1 | ai_service |
| Number-plate-based parking | gate, spot, zone | parking.plate_session | wave_1 | ai_service |

### Perimeter

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| Intrusion | zone, gate | perimeter.intrusion | home_priority | ai_service |
| Line crossing | gate | perimeter.line_crossing | home_priority | ai_service |
| Wrong entry | gate, corridor, path | perimeter.wrong_entry | wave_1 | ai_service |
| After-hours intrusion | scene, zone, gate | perimeter.after_hours | home_priority | ai_service |
| Abandoned object | scene, zone | perimeter.abandoned_object | wave_2 | ai_service |

### Safety

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| Helmet compliance | scene, zone, spot | safety.helmet | wave_2 | ai_service |
| Safety-vest compliance | scene, zone, spot | safety.vest | wave_2 | ai_service |
| Safety-shoe compliance | scene, zone, spot | safety.shoe | wave_2 | ai_service |
| PPE compliance | scene, zone, spot | safety.ppe_combined | wave_2 | ai_service |
| Smoke detection | scene, zone, spot | safety.smoke | wave_2 | ai_service |
| Fire detection | scene, zone, spot | safety.fire | wave_2 | ai_service |
| Spill detection | scene, zone, spot | safety.spill | wave_3 | ai_service |
| Emergency-exit obstruction | scene, zone, spot | safety.emergency_exit_obstruction | wave_2 | ai_service |

### Vehicle and Traffic

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| Illegal parking | zone, spot | vehicle.illegal_parking | wave_2 | ai_service |
| Vehicle counting | gate, zone, scene | vehicle.counting | wave_1 | ai_service |
| Vehicle classification | scene, zone, gate | vehicle.classification | wave_1 | ai_service |
| Possible accident | scene, zone | vehicle.accident | wave_3 | ai_service |
| Vehicle speed | corridor, path, reference | vehicle.speed | wave_2 | ai_service |
| Lane violation | path, corridor, zone | vehicle.lane_violation | wave_2 | ai_service |
| Traffic density | scene, zone | vehicle.traffic_density | wave_2 | ai_service |
| Vehicle queue | corridor, zone | vehicle.queue | wave_2 | ai_service |

### Camera Health

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| Camera offline | scene | camera_health.offline | home_priority | hybrid |
| Camera position change | scene | camera_health.position_change | wave_1 | hybrid |
| Camera tampering | scene | camera_health.tampering | wave_1 | hybrid |
| Poor illumination | scene | camera_health.poor_illumination | wave_1 | hybrid |
| Stream degradation | scene | camera_health.stream_degradation | home_priority | hybrid |
| FPS anomaly | scene | camera_health.fps_anomaly | home_priority | hybrid |
| Resolution anomaly | scene | camera_health.resolution_anomaly | home_priority | hybrid |
| Frozen stream | scene | camera_health.frozen_stream | home_priority | hybrid |

### Retail

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| Customer journey | scene, zone, spot | retail.customer_journey | later_optional | ai_service |
| Shelf interaction | scene, zone, spot | retail.shelf_interaction | later_optional | ai_service |
| Product interaction | scene, zone, spot | retail.product_interaction | later_optional | ai_service |

### Gated Access

| Feature | Where it can apply | AI result expected | Activation priority | Processing owner |
| --- | --- | --- | --- | --- |
| Visitor Management | gate | visitor.access_decision | wave_2 | veyviz_workflow |

---

## 9. Routine Veyviz-to-AI and AI-to-Veyviz communication

### Routine configuration: AI pulls, Veyviz publishes

The current product already uses snapshot/delta sync for watchlist and topology. The new Feature Configuration follows the same reliable pattern:

```text
AI starts or receives optional wake-up
→ GET configuration snapshot or changes
→ applies exact configuration revision
→ POST applied/rejected status
→ POST readiness and trial results
```

This avoids making every external AI service expose a public inbound configuration API.

### Veyviz directly calls AI only for bounded jobs

Examples:

- submit a forensics search;
- later request semantic search or bounded Re-ID;
- request an approved activation-trial action when the provider model uses job submission.

### AI sends operational data

- frequent measurements;
- completed person/vehicle tracks;
- activity/safety observations;
- identity outcomes;
- distribution/heatmap windows;
- camera visual-quality observations;
- direct incident evidence where allowed.

---

## 10. Transport and scaling: HTTPS, Redis, batching and validation

### Two delivery lanes

| Transport | Use it for | Why |
| --- | --- | --- |
| HTTPS with mTLS | Configuration status, readiness, activation trials, completed tracks, LPR, direct incidents, callbacks | Each item matters individually and receives an accepted/rejected response |
| Private Redis Stream | Frequent count/state/counter/dwell measurements | Efficient conveyor belt over approved private networking |
| HTTPS batch fallback | The same frequent measurements when private Redis is unavailable | Avoids one HTTP request per small measurement |

Both transports carry the same canonical MeasurementBatch/Frame contract and enter the same Veyviz validation path.

### Change–heartbeat–batch emission

The AI may analyse many frames per second. Veyviz receives only:

- immediate meaningful changes;
- bounded active heartbeats;
- slower stable/idle heartbeats;
- compact batches.

Example Front Door emission:

```text
23:42:07  absent → present
23:42:17  still present heartbeat
23:42:31  present → absent
```

Not one message per analysed frame and not one permanent history row per heartbeat.

### Validation pipeline

```text
1. Identify registered sender and tenant
2. Validate schema, size and contract version
3. Validate time, source epoch and sequence
4. Validate camera, site and scope
5. Validate feature key and recipe version
6. Validate active provider configuration revision
7. Validate values, units and physical-calibration authority
8. Validate readiness state and data quality
9. Detect duplicate or conflicting replay
10. Save receipt, state/history, episode transition and downstream work atomically
```

### Duplicate versus repeated evidence

- same event identity and same canonical hash = duplicate;
- same event identity and different canonical hash = conflict;
- same value at a later time with a new identity = valid freshness evidence, not a duplicate.
### Redis is a delivery buffer, not a database of customer history

The current repository already has consumer-group recovery, pending-message reclaim and an approximate static trim setting. That setting is not accepted as capacity proof.

The release must measure:

```text
average and p95 batch bytes
peak batches per second
oldest pending age
consumer lag
recovery time after consumer interruption
AOF/disk latency
Mongo transaction throughput
```

Safe Redis behavior is:

```text
AI XADDs a batch
-> Analytics reads it through the consumer group
-> MongoDB transaction commits
-> Analytics XACKs the Redis entry
-> a safe trimmer removes only entries older than the processed/pending boundary and approved recovery window
```

Redis memory eviction must never decide which unprocessed measurement survives. The current Redis 7 deployment cannot assume newer `ACKED` trimming syntax; the implementation must inspect consumer-group and pending state before trimming.
### Redis capacity

The current source contains Redis consumer-group recovery and a static default stream trim length. That default is not accepted as thousand-camera sizing. Capacity is calculated from measured batch bytes, peak batch rate and required recovery window. Redis entries are safely trimmed only after consumer-group processing; memory eviction is not the delivery guarantee.

---

## 11. Exact first-release data storage

No BigQuery or ClickHouse is introduced in the first implementation.

### Analytics MongoDB

The Analytics consumer handles a complete batch in one bounded operation. It validates every frame, bulk-updates the affected cameras, writes only meaningful history/episode changes, and acknowledges the Redis batch only after the MongoDB operation succeeds.

| Collection | Human meaning | What is stored | Retention/write behavior |
| --- | --- | --- | --- |
| measurement_ingest_receipts | Temporary delivery receipt; older drafts called this `measurement_inbox` | One record per HTTPS/Redis batch, or per important event-oriented payload, containing identity, canonical hash and outcome | TTL, initially 48 hours and never shorter than the accepted replay window |
| measurement_ingest_cursors | Moving progress bookmark | Highest safely committed source epoch/sequence per AI source and camera, plus bounded recent replay/conflict information required by the final contract | The same document is updated; retained while the source/camera is active |
| measurement_current_state | Latest durable answer | One document per tenant/camera/scope/signal | Write on change, quality/config change and bounded checkpoint |
| measurement_state_segments | One continuous state period | Present, occupied, online, allowed and similar periods | One record per continuous period |
| measurement_metric_buckets | Compact numeric history | min/max/average/last/sample count/coverage for recipe-selected windows | Only for high-change numeric metrics |
| measurement_discrete_events | Actual individual events | Crossing, LPR, fire, object removal and important transitions | One per event |
| rule_episodes | One continuing business occurrence | pending/open/clearing/closed/evidence-lost state | One open episode per rule subject |
| measurement_daily_rollups | Daily business facts | totals, duration, percentiles, coverage | Longer package-controlled retention |
| measurement_six_hour_rollups | Optional intraday facts | six-hour business results | Created only when entitled |
| analytics_business_outbox | Reliable pending downstream work | incident opened, ledger update, realtime update | Pending never expires silently; delivered rows have short audit retention |
| measurement_dead_letters | Rejected data for diagnosis | reason, safe payload reference, source | Bounded operator retention |

### Forensics PostgreSQL

Stores searchable completed person and vehicle tracks, search requests, result audit and evidence access audit.

### Object storage and recordings

Stores or references best crops, context images, clips, recordings and exports. Databases store opaque references rather than binary video.

### Intelligence MongoDB

Stores calculated facts, baselines, findings, recommendation/action lifecycle, recorded customer actions, LLM evidence bundles and summary revisions.

### Future historical-store benchmark

A new engine is considered only when measured load proves the current implementation fails an approved requirement. Candidate systems are tested one at a time with a fixed data copy and shut down after the test. Three-year cost is calculated from measured usage; databases are not operated in parallel for three years.

---

## 12. Rules and one-episode incidents

Customer rule:

```text
When [Person presence]
in [Front Door entire camera]
between [11 PM] and [6 AM]
remains true for [10 seconds]
```

The rule state machine:

```text
inactive
→ pending hold
→ open
→ clearing
→ closed
```

A heartbeat refreshes evidence. It does not create another incident.

A person present for one hour may produce many heartbeats but only:

```text
one episode
one initial alert
possibly one real severity escalation
one closure
```

Rules may be per camera/scope or aggregate over a site. The episode key follows the rule’s true subject.

---

## 13. Alert Types, Severity Profiles and notifications

### Rule

Owns the trigger:

```text
Queue count > 10 people for 120 seconds
```

### Alert Type

Owns the customer-facing meaning:

```text
Checkout Queue Too Long
```

Veyviz provides system templates and customers may create custom types. System types that are required by internal services may be non-deletable but remain editable within controlled fields.

### Severity Profile

Owns grading in the correct unit:

```text
11–15 people → Medium
16–25 people → High
26+ people → Critical
```

The UI can create a tenant-specific profile and preview its historical effect. Dwell profiles use seconds; offline profiles use percentage; confidence profiles use 0–1. Units cannot be mixed.

### Recipient Group and personal preference

```text
Home Security Group receives High and Critical.
Anita prefers push + WhatsApp.
Manoj prefers push.
Security desk prefers email.
```

Severity determines whether the person is eligible. The person’s preferences determine the channel.

### Generic threshold migration

The old generic Alert Type threshold object is removed after:

1. typed Severity Profiles are added;
2. every current consumer is migrated;
3. Camera Offline is moved to a named percentage profile;
4. staging data and UI are verified;
5. old normalization and fields are deleted.

---

## 14. Camera Health and Connector responsibility

| Owner | What it reports |
| --- | --- |
| Connector | source reachable, RTSP state, last frame, FPS, resolution, bitrate, reconnects, decode errors, frozen-frame evidence, optional packet loss, resource pressure, clock/version |
| AI service | blur, illumination, overexposure, lens obstruction, scene/camera movement, model-input suitability, calibration alignment and feature subject visibility |
| Veyviz Hub | last connector heartbeat, last AI result, ingest lag, expected-cadence coverage, configuration mismatch and final healthy/degraded/offline state |

The Camera Health package is implemented through the combined view. The Connector contract and AI contract remain separate but converge into one Hub health projection.

---

## 15. Structured search, Needle2 and later advanced search

### Person-track authority

The AI sends one completed or meaningfully updated track summary containing controlled attributes, quality and evidence references. Forensics PostgreSQL stores it.

### Controlled taxonomy

Canonical values for colours, garments, patterns and accessories are versioned and included in the AI-service Bible. Optional apparent age group and gender presentation are disabled by default, confidence-based, never identity facts and never mandatory.

### Search flow

User says:

> Find the person wearing red and carrying a black backpack last night.

```text
Voice, if used → editable transcript
Needle2-class parser → typed SearchPlan
Veyviz adds tenant, permissions, exact time and retention
Parameterized PostgreSQL query
Result cards with image, time, camera, reasons and playback
```

Needle2 never writes SQL and never selects the tenant. The initial tool set is small:

```text
search_tracks
search_events
search_recordings
get_event_story
```

One dynamic filter tree supports many combinations.

### Larger LLM

Not required for row retrieval. It is optional for conversational clarification or a narrative that combines several results.

### Semantic vectors, Re-ID and temporal search

Later only, after structured search proves a value gap:

- semantic appearance compares text/image vectors from the same multimodal model family;
- Re-ID compares a selected source track with a bounded candidate set;
- temporal search interprets ordered clip behavior.

No continuous all-camera Re-ID is required.

### Camera Graph

A graph node is an observable transition point: a camera scene or a named gate/scope. A site administrator manually approves connections with minimum/typical/maximum travel times. It is used later to narrow Possible Journey candidates. Structured search does not depend on it.

---

## 16. Database search example end to end

The user’s search becomes:

```json
{
  "tool": "search_tracks",
  "arguments": {
    "entityType": "person",
    "timeRange": {"preset": "last_night"},
    "filters": {
      "allOf": [
        {"field": "upperGarment.color", "operator": "in", "value": ["red", "maroon"]},
        {"field": "accessory.type", "operator": "eq", "value": "backpack"},
        {"field": "accessory.color", "operator": "eq", "value": "black"}
      ]
    }
  }
}
```

The backend adds the tenant and authorized camera predicate and queries indexed person-track rows. No live camera is opened.

The result card says:

```text
Front Door · 11:42 PM
Matched because:
- red upper clothing
- black backpack
- good track quality

Actions:
Play recording · Save evidence · See event story
```

---

## 17. Business Meaning, EDA, advisory changes and LLM

### Intelligence collections

| Collection | Human purpose |
| --- | --- |
| business_metric_definitions | What a metric means, its unit, calculation, coverage requirement and forbidden claims |
| analysis_runs | Which daily/weekly/monthly calculation ran and with which code/data version |
| calculated_facts | Deterministic current facts |
| baseline_snapshots | Expected values for fair comparable periods |
| detected_findings | Deviations, trends, recurrences and associations |
| finding_status_events | new, acknowledged, investigating, unresolved, resolved, dismissed and reopened history |
| recommendations | Structured advice with supporting finding IDs |
| recommendation_actions | accepted, dismissed, planned, completed and outcome-review states |
| customer_recorded_actions | Customer-recorded staffing, configuration or operational changes |
| summary_revisions | generated, edited, approved and rejected report text |
| insight_evidence_bundles | Frozen input sent to the LLM |
| llm_summary_jobs | Asynchronous provider, retry, token, cost and latency records |
| claim_policy_versions | General permitted/forbidden report claims |

### Cadence

- daily by default;
- optional six-hour where purchased;
- weekly;
- monthly;
- minute/hour charts computed on demand, not permanent LLM summaries.

### EDA before LLM

Veyviz code calculates facts, baselines, coverage and findings. The LLM explains them.

### Previous summaries

Only approved summaries are supplied as `memoryOnly`. Every current number is recalculated.

### Advisory rule suggestion only

If a baseline repeatedly shows a poorly chosen threshold, Veyviz creates a backtested recommendation. The authorized customer administrator may create a new immutable rule revision or dismiss it. There is no automatic rule tuning.

### Finding resolution example

```text
Finding:
Front Door after-hours activity is 180% above the four-week baseline.

Customer action:
Repaired gate latch and added lighting.

Next analysis:
Activity returned to normal.

Finding status:
Resolved.
```

---

## 18. Capability-adaptive Dashboard and UI

One Dashboard shell assembles modules from:

```text
customer/site type
+ enabled packages
+ user permissions
+ available trustworthy data
```

### Home Dashboard

Shows:

- overall Home Status;
- active incidents;
- favorite live cameras;
- recent activity;
- camera health;
- AI Setup/readiness tasks;
- search and evidence shortcuts;
- notification reachability;
- optional driveway/gate activity.

It does not show mall capacity, floor crowd percentages or commercial queue charts unless the installation actually enables those capabilities.

![Veyviz Home Dashboard concept](/mnt/data/veyviz_home_security_dashboard.png)

### Business and mall examples

A warehouse may show safety, loading-bay queue, LPR and perimeter. A mall may show occupancy, footfall, floors, heatmaps and queue performance. The shell is shared; the modules differ.

### Complete screen architecture

![Veyviz screen inventory and UX flow](/mnt/data/veyviz_product_screen_inventory_ux_flow.png)

The 94-screen inventory is listed in Appendix B and every screen is assigned a phase, persona and platform. Not all screens launch at once.

---

## 19. Multi-tenant provisioning, packages and payment

### Runtime tenant catalogue

Human meaning:

> The live customer register every Veyviz service must apply.

Each service eventually needs its own identity and must report that it applied a particular catalogue revision. A tenant is not marked completely ready merely because the Tenancy service wrote the customer record.

### Commercial plan catalogue

Human meaning:

> The real product menu containing packages, prices, camera quantities, retention, report cadence and add-ons.

A plan version is immutable for customers who purchased it.

### Customer journey

```text
Choose package
→ choose cameras and quantity
→ see readiness/prerequisites and quote
→ sandbox payment
→ entitlement
→ assign feature to camera
→ Camera AI Setup
→ provider applies configuration
→ activation trial
→ Active
```

Payment does not equal activation. An unsuitable camera remains `Setup required` or `Blocked` with a clear remedy.

---

## 20. Priority zero: staging machine-ingest TLS

The first infrastructure task is to prove and repair `ingest-staging.veyviz.com`.

```text
AI service
→ DNS and reserved IP
→ GCP forwarding rule :443
→ target HTTPS proxy
→ server certificate map
→ strict client-certificate policy
→ URL map/backend/NEG
→ API Gateway route
```

The AI service is already registered. The positive proof must use its existing service-client certificate from the AI runtime’s actual GCP environment. No-certificate and wrong-certificate failures are mandatory negative tests.

The first pack is read-only evidence. Infrastructure is changed only after the live failure layer is confirmed and the saved Terraform plan is reviewed.

---

## 21. Staging release train

```text
SR0  Restore and prove staging mTLS ingest
  ↓
H0   First home monitoring vertical slice
  ↓
SR1  Universal contracts and approved UX direction
  ↓
SR2  Packages, camera role, readiness and Camera AI Setup
  ↓
SR3  Measurements, compact history, Rules, Episodes, Alerts and Notifications
  ↓
SR4  Structured person search, chat and voice
  ↓
SR5  Feature Recipe waves: People/Footfall/Perimeter/LPR/Health, then Safety/Vehicle/Face/Gated, then ambiguous Activity/Retail
  ↓
SR6  Business Meaning, EDA, findings, LLM and reports
  ↓
SR7  Self-service catalogue, sandbox payment, entitlement and activation
  ↓
SR8  Optional semantic search, bounded Re-ID, Possible Journey and temporal search
  ↓
SR9  Full staging certification
```

Home-first is a vertical slice of the permanent architecture, not a separate throwaway product.

---

## 22. Conflict-free parallel execution

### Existing branches

Resume the existing VIP1 programme. Pack 00 is recorded complete, Pack 01 is in flight and several normal trunk repair lanes exist. The orchestrator must fetch current Git state and classify every branch before starting new work.

### Worktree law

- one writable worktree per active lane;
- never share a writable directory;
- re-measure disk and cap simultaneous worktrees accordingly;
- branches remain the isolation boundary;
- worktrees are created just in time and removed after merge.

### File ownership

| Lane | Exclusive paths |
| --- | --- |
| Contract Steward | `libs/contracts/**`, new shared-domain contracts, `libs/data-authority/**`, contract examples and root dependency changes through Integration Steward |
| Tenancy/Commerce | `services/tenancy/**`, `services/integration-hub/**`, commerce-specific gateway routes |
| Topology | `services/topology/**`, topology gateway routes |
| Analytics | `services/analytics/**`, measurement/rule gateway routes |
| Alerts | `services/alerts/**`, alerts routes and approved notification adapters |
| Forensics/Reports | `services/forensics/**`, `services/reports/**`, their routes |
| Intelligence | `services/intelligence/**`, intelligence routes |
| Redis/Connector contract | `services/redis-publisher-bridge/**`, connector/shared health contracts and integration docs; actual connector repo remains separate |
| Web | `apps/web/**` only |
| Deploy | `deploy/**`, `tools/deploy/**`, build/image and observability deployment files |
| Certification | test harnesses and evidence only; implementation defects return to owner lane |
| Integration Steward | global module registration, root manifests/lockfile, conflict resolution and merge train |

### Contract requests

A lane that needs a shared change writes a contract request. It does not edit another lane’s files.

### Merge train

```text
Lane rebases on integration
→ owned tests
→ correctness/security review
→ product/data/UX review
→ ownership validator
→ merge one lane
→ full integration gates
→ next lane
```

---

## 23. Execution packs and dependencies

### Serial first

1. **P0 TLS evidence and repair.**
2. **Programme reconciliation:** inspect current branches, current program state and stale plans.
3. **Contract lock:** Feature Recipe, common AI payloads, taxonomies, readiness, search, severity and intelligence contracts.
4. **UX direction:** capture current running screens, create three variants for flagship flows and approve one direction.

### Parallel foundation after contract lock

- Tenancy/commercial catalogue and entitlements;
- Camera Role, Feature assignment, readiness and Camera AI Setup;
- measurement transport, batching and compact persistence;
- Alert Types, Severity Profiles, recipients and delivery;
- Forensics structured-track storage/search;
- Intelligence service skeleton;
- Web shells against generated fixtures;
- deployment flags and observability.

### Next dependency wave

- universal rule and episode engine;
- completed provider configuration/readiness/trial flow;
- Home Dashboard and home vertical staging release;
- feature recipe wave one;
- Business Meaning facts and quality coverage;
- search/chat/voice.

### Later wave

- EDA and advisory rule suggestions;
- LLM and reports;
- commerce activation;
- optional semantic/Re-ID/temporal search;
- historical-store benchmark only if a measured trigger exists.

The exact copy-paste prompts are supplied in the companion Codex prompt document.

---

## 24. Testing and staged verification

Every release follows:

```text
lane implementation
→ owned unit/contract tests
→ two reviews
→ merge train
→ integration test battery
→ build and staging deploy from frozen SHA
→ deployed automated tests
→ manual desktop/mobile UI walkthrough
→ evidence and verdict
```

Evidence labels:

```text
UNIT
CONTRACT
MOCK
RENDER
STAGING-LIVE
MANUAL-UI
```

A mock is never described as live proof. A healthy pod is never described as an end-to-end feature.

### Mandatory scale and failure scenarios

- duplicate and conflicting replay;
- AI source restart/source epoch;
- Redis consumer interruption and recovery;
- no pending event trimmed;
- one continuous condition produces one episode;
- outside-schedule measurements remain stored;
- camera loss during an absence rule does not become “nobody present”;
- configuration/model/camera movement invalidates readiness;
- wrong tenant/camera denied;
- notification provider failure without lost incident;
- LLM unavailable with deterministic report fallback;
- payment webhook replay;
- tenant purge across all stores;
- 1,000-camera synthetic measurement batching using measured payload bytes;
- mobile, desktop, Arabic and accessibility;
- manual UI verification for every activated flow.

### Release verdicts

```text
READY_FOR_STAGING_TEST
STAGING_VERIFIED
BLOCKED
ROLLED_BACK
```

No phase in this programme claims anything beyond measured staging verification.

---

## 25. Prohibited shortcuts

- Do not run PostgreSQL, BigQuery and ClickHouse for three years.
- Do not deploy BigQuery or ClickHouse in the first release.
- Do not store every AI inference frame or every unchanged heartbeat.
- Do not let Redis eviction decide what delivery data survives.
- Do not give Redis and HTTPS different business payloads.
- Do not trust body tenant over authenticated identity.
- Do not let AI choose final severity, recipients, gate decision or notification.
- Do not create one alert per measurement.
- Do not mix seconds, people, percentages and confidence in one threshold object.
- Do not let the LLM query operational databases freely or change rules.
- Do not scan every live camera for a normal structured person search.
- Do not run continuous all-camera Re-ID.
- Do not mark a paid feature active before readiness and trial.
- Do not preserve stale V1 behavior merely because it exists.
- Do not deploy from a dirty/unreviewed branch.

---

## Appendix A. Requirements traceability

| ID | Owner requirement | Where captured |
| --- | --- | --- |
| REQ-001 | Human-first explanation through connected product examples | Master §§2, 9-16; AI Bible examples |
| REQ-002 | August-22 layer model, drawing symbolism and Rules screen | Master §§5-7, 14 |
| REQ-003 | Complete eleven-package feature catalogue and priority waves | Master §8; schema feature catalogue |
| REQ-004 | Whole-scene and drawing-based configuration | Master §6 |
| REQ-005 | AI service and Veyviz remain separate enterprise components | Master §4; AI Bible §§1, 8 |
| REQ-006 | Provider-owned physical calibration and unit authority | Master §7; AI Bible §12 |
| REQ-007 | Exact current and target AI receivables | Master §§3, 10; AI Bible §§6-18 |
| REQ-008 | Common payload over HTTPS and Redis | Master §10; AI Bible §9 |
| REQ-009 | Change, heartbeat, batching, compact Mongo persistence and Redis capacity | Master §§10-11; AI Bible §9 |
| REQ-010 | Measurement inbox/cursors/current state/segments/buckets explained | Master §11 |
| REQ-011 | One real occurrence equals one rule episode | Master §12 |
| REQ-012 | Rule → Alert Type → Severity Profile → recipients/preferences | Master §§12-13 |
| REQ-013 | Remove generic mixed-unit Alert Type thresholds | Master §13; Prompt A08 |
| REQ-014 | Structured person search with Needle2 and no live-camera scan | Master §15; AI Bible §17 |
| REQ-015 | Controlled colour, garment and accessory taxonomy | Master §15; schema taxonomy |
| REQ-016 | Semantic/Re-ID/temporal search optional later only | Master §15 |
| REQ-017 | Camera Role, Camera Graph and bounded possible journey | Master §7 and §15 |
| REQ-018 | Connector, AI and Hub camera-health ownership | Master §16; AI Bible §16 |
| REQ-019 | Feature certification, readiness, config acknowledgement and activation trial | Master §7; AI Bible §§10-13 |
| REQ-020 | Business Meaning, EDA, advisory rule suggestions and action/resolution tracking | Master §17 |
| REQ-021 | LLM receives frozen evidence and previous summaries are memory only | Master §17; AI Bible §20 |
| REQ-022 | Home-first dashboard without deleting enterprise requirements | Master §18 |
| REQ-023 | Complete 94-screen inventory and release ownership | Master Appendix B; traceability |
| REQ-024 | Self-service packages, payment, entitlement, readiness and activation | Master §19 |
| REQ-025 | No BigQuery/ClickHouse now; bounded future benchmark only if triggered | Master §11 |
| REQ-026 | P0 ingest-staging TLS diagnosis and repair first | Master §20; Prompt P0 |
| REQ-027 | Parallel worktrees, ownership, merge train and staging proof | Master §§21-24; Prompts |
| REQ-028 | Current AI handover Bible transformed, not discarded | AI Bible entire document |
| REQ-029 | No permanent V1 compatibility; replace stale AI-rule path | Master §3, §14 |
| REQ-030 | Automated and manual staging verification for every release | Master §§22-24 |

---

## Appendix B. Complete 94-screen inventory

| # | Product group | Screen | Release | Platform | Primary persona |
| --- | --- | --- | --- | --- | --- |
| 1 | Common customer | Sign in and workspace selection | SR1/SR2 | Web + Mobile | Customer |
| 2 | Common customer | Legal and privacy acceptance | SR1/SR2 | Web + Mobile | Customer |
| 3 | Common customer | First-time onboarding progress | SR1/SR2 | Web + Mobile | Customer |
| 4 | Common customer | Capability-adaptive Dashboard | SR1/SR2 | Web + Mobile | Customer |
| 5 | Common customer | Notifications center | SR1/SR2 | Web + Mobile | Customer |
| 6 | Common customer | Account, sessions and security | SR1/SR2 | Web + Mobile | Customer |
| 7 | Common customer | Personal delivery preferences | SR1/SR2 | Web + Mobile | Customer |
| 8 | Common customer | Help and connection status | SR1/SR2 | Web + Mobile | Customer |
| 9 | Camera and AI Setup | Cameras list | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 10 | Camera and AI Setup | Camera detail | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 11 | Camera and AI Setup | Live camera player | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 12 | Camera and AI Setup | Camera Health detail | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 13 | Camera and AI Setup | Camera Role assignment | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 14 | Camera and AI Setup | Feature availability for camera | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 15 | Camera and AI Setup | Feature readiness pre-check | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 16 | Camera and AI Setup | Camera AI Setup wizard | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 17 | Camera and AI Setup | Scope selector | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 18 | Camera and AI Setup | Drawing editor | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 19 | Camera and AI Setup | Physical calibration status | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 20 | Camera and AI Setup | Provider configuration progress | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 21 | Camera and AI Setup | Activation trial progress and results | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 22 | Camera and AI Setup | Active or degraded feature detail | SR2/SR3 | Web; selected Mobile | Customer admin / installer |
| 23 | Rules and notifications | Rules list | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 24 | Rules and notifications | Rule template picker | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 25 | Rules and notifications | Rule sentence editor | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 26 | Rules and notifications | Rule read-back and historical preview | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 27 | Rules and notifications | Rule adjustment proposals | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 28 | Rules and notifications | Rule revision history and rollback | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 29 | Rules and notifications | Alert Types list | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 30 | Rules and notifications | Alert Type editor | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 31 | Rules and notifications | Severity Profiles list | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 32 | Rules and notifications | Severity Profile editor | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 33 | Rules and notifications | Recipient Groups list | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 34 | Rules and notifications | Recipient Group editor | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 35 | Rules and notifications | Notification policy editor | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 36 | Rules and notifications | Delivery and notification audit | SR3/SR6 | Web; incident prefs Mobile | Customer admin |
| 37 | Operations and evidence | Active incidents list | SR2/SR3 | Web + Mobile | Customer / operator |
| 38 | Operations and evidence | Incident detail and timeline | SR2/SR3 | Web + Mobile | Customer / operator |
| 39 | Operations and evidence | Alerts list | SR2/SR3 | Web + Mobile | Customer / operator |
| 40 | Operations and evidence | Alert detail | SR2/SR3 | Web + Mobile | Customer / operator |
| 41 | Operations and evidence | Activity timeline | SR2/SR3 | Web + Mobile | Customer / operator |
| 42 | Operations and evidence | Recordings list | SR2/SR3 | Web + Mobile | Customer / operator |
| 43 | Operations and evidence | Recording player | SR2/SR3 | Web + Mobile | Customer / operator |
| 44 | Operations and evidence | Evidence export | SR2/SR3 | Web + Mobile | Customer / operator |
| 45 | Operations and evidence | Camera and service degradation view | SR2/SR3 | Web + Mobile | Customer / operator |
| 46 | Search and investigation | Search assistant and chat | SR4/SR9 | Web + Mobile; graph Web | Investigator / customer |
| 47 | Search and investigation | Voice transcript confirmation | SR4/SR9 | Web + Mobile; graph Web | Investigator / customer |
| 48 | Search and investigation | Parsed search-plan review | SR4/SR9 | Web + Mobile; graph Web | Investigator / customer |
| 49 | Search and investigation | Structured person-search results | SR4/SR9 | Web + Mobile; graph Web | Investigator / customer |
| 50 | Search and investigation | Person track result detail | SR4/SR9 | Web + Mobile; graph Web | Investigator / customer |
| 51 | Search and investigation | Search audit and history | SR4/SR9 | Web + Mobile; graph Web | Investigator / customer |
| 52 | Search and investigation | Vehicle search results | SR4/SR9 | Web + Mobile; graph Web | Investigator / customer |
| 53 | Search and investigation | Search by selected image | SR4/SR9 | Web + Mobile; graph Web | Investigator / customer |
| 54 | Search and investigation | Possible journey view | SR4/SR9 | Web + Mobile; graph Web | Investigator / customer |
| 55 | Analytics, findings and reports | Analytics overview | SR6 | Web; reports Mobile | Manager / operator |
| 56 | Analytics, findings and reports | Metric detail | SR6 | Web; reports Mobile | Manager / operator |
| 57 | Analytics, findings and reports | Data coverage and quality detail | SR6 | Web; reports Mobile | Manager / operator |
| 58 | Analytics, findings and reports | Findings list | SR6 | Web; reports Mobile | Manager / operator |
| 59 | Analytics, findings and reports | Finding detail and evidence | SR6 | Web; reports Mobile | Manager / operator |
| 60 | Analytics, findings and reports | Recommendations and action board | SR6 | Web; reports Mobile | Manager / operator |
| 61 | Analytics, findings and reports | Record customer action | SR6 | Web; reports Mobile | Manager / operator |
| 62 | Analytics, findings and reports | Rule-adjustment proposal detail | SR6 | Web; reports Mobile | Manager / operator |
| 63 | Analytics, findings and reports | Reports list | SR6 | Web; reports Mobile | Manager / operator |
| 64 | Analytics, findings and reports | Report detail | SR6 | Web; reports Mobile | Manager / operator |
| 65 | Analytics, findings and reports | Report approval and edit | SR6 | Web; reports Mobile | Manager / operator |
| 66 | Analytics, findings and reports | Report delivery settings | SR6 | Web; reports Mobile | Manager / operator |
| 67 | Analytics, findings and reports | Intelligence run status | SR6 | Web; reports Mobile | Manager / operator |
| 68 | Plans, payments and activation | Package catalogue | SR7 | Web; selected Mobile | Customer admin |
| 69 | Plans, payments and activation | Package comparison | SR7 | Web; selected Mobile | Customer admin |
| 70 | Plans, payments and activation | Camera assignment before quote | SR7 | Web; selected Mobile | Customer admin |
| 71 | Plans, payments and activation | Readiness and prerequisite estimate | SR7 | Web; selected Mobile | Customer admin |
| 72 | Plans, payments and activation | Quote | SR7 | Web; selected Mobile | Customer admin |
| 73 | Plans, payments and activation | Checkout and payment | SR7 | Web; selected Mobile | Customer admin |
| 74 | Plans, payments and activation | Payment result | SR7 | Web; selected Mobile | Customer admin |
| 75 | Plans, payments and activation | Subscription and usage | SR7 | Web; selected Mobile | Customer admin |
| 76 | Plans, payments and activation | Invoices | SR7 | Web; selected Mobile | Customer admin |
| 77 | Plans, payments and activation | Upgrade, downgrade and cancel | SR7 | Web; selected Mobile | Customer admin |
| 78 | Plans, payments and activation | Activation progress | SR7 | Web; selected Mobile | Customer admin |
| 79 | Platform and operator administration | Sites, floors and zones | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 80 | Platform and operator administration | Camera Role registry | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 81 | Platform and operator administration | Feature Recipe registry | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 82 | Platform and operator administration | Provider capability certification | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 83 | Platform and operator administration | Provider and model versions | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 84 | Platform and operator administration | Service Clients list and detail | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 85 | Platform and operator administration | Runtime tenant catalogue and application status | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 86 | Platform and operator administration | Commercial plan catalogue and versioning | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 87 | Platform and operator administration | Tenant provisioning operation timeline | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 88 | Platform and operator administration | Feature flags and tenant allowlist | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 89 | Platform and operator administration | Data retention and purge status | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 90 | Platform and operator administration | Historical-store benchmark and status | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 91 | Platform and operator administration | Delivery-provider status | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 92 | Platform and operator administration | Audit and Operations Ledger | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 93 | Platform and operator administration | IAM and access control | SR1/SR8/SR9 | Web-first | Veyviz operator |
| 94 | Platform and operator administration | System health and observability | SR1/SR8/SR9 | Web-first | Veyviz operator |

---

## Appendix C. Deliverable map

- `Veyviz_FINAL_Master_Product_Data_UI_and_Staging_Program_v8`: customer, product, data, UI and implementation authority.
- `Veyviz_GKE_AI_Service_Integration_Bible_Staging_v3`: transformed current external AI-service handover.
- `Veyviz_FINAL_Execution_Packs_and_Staging_Release_Train_v8`: phase-by-phase implementation, merge, deployment and staging-verification packs.
- `Veyviz_Exact_Codex_Agentic_Prompts_v8`: direct orchestration, lane, review, deploy and certification prompts.
- `schemas/` and `examples/`: machine-readable target contracts and connected Front Door/provider examples.
- `Veyviz_FINAL_Requirements_Traceability_and_Screen_Map_v8`: requirement, screen and release assurance.
- `Veyviz_FINAL_Contract_Validation_v8` and `Veyviz_FINAL_Document_and_Contract_QA_v8`: structural and rendered-document proof.


---

## Appendix D. Final package authority and supersession

This v8 package supersedes the disconnected assistant-generated v2-v7 addenda where they conflict. Implementation agents must not combine old contradictory storage or transport wording by themselves.

The final package contains:

- this human-first master;
- the transformed staging AI-service integration Bible;
- phase-by-phase execution packs and the staging release train;
- exact Codex prompts;
- the 94-screen machine-readable inventory;
- current-to-target AI integration delta and response template;
- schemas and example payloads;
- the requirements traceability ledger;
- the two UI design-direction visuals.

The repository tree, current staging measurements, `AGENTS.md` and `context/DECISIONS.md` still outrank a generated planning document.
