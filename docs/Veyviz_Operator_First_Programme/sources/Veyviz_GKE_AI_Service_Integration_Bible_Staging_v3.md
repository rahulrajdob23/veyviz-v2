# Veyviz GKE AI Service Integration Bible — Staging v3

**Status:** complete current-to-target handover for `veyviz-staging`; transforms the June 2 Bible without discarding its proven operating rules  
**Repository:** `accumenbridge/veyviz-mobile-app-v1`  
**Audited branch:** `integration/mtp` at `3892e144379002a69f288db7171523b3793f12a5`  
**Transforms:** `docs/gke-ai-service-integration-bible.md` while preserving its proven identity, tenancy, endpoint-discovery, watchlist, topology, media, streaming, lifecycle and security rules  
**Important:** a target endpoint is usable only after it appears in the current service-client bootstrap bundle. Never guess a URL from this document.

---

## 1. What this Bible is for

Use this document when an external AI service must:

- learn which tenant, cameras and features it is allowed to process;
- read approved live AI streams;
- synchronize watchlist and topology/configuration;
- report provider capability, configuration status and feature readiness;
- send frequent measurements efficiently;
- send completed person and vehicle tracks;
- send activity, identity, heatmap and camera-quality results;
- send alerts, LPR recognition, recordings and Forensics callbacks while legacy/current routes remain active;
- support many tenants without mixing caches, identities, media or results;
- survive retries, Redis/HTTPS interruption, certificate rotation, tenant removal and cell migration.

The permanent rule remains:

```text
AI sends observed facts and quality.
Veyviz decides customer meaning, rules, incidents, severity, recipients,
notifications, reports, access decisions and audit.
```
---

## 1A. One complete Front Door integration in plain language

This is the shortest accurate explanation of what the AI team must build.

### Before processing begins

1. A Veyviz administrator registers one tenant-bound AI service client.
2. The AI service generates its private key and CSR locally.
3. It uses the one-time bootstrap token to obtain the client certificate and endpoint bundle.
4. It downloads the tenant’s topology, watchlist and AI configuration snapshot.
5. It applies configuration revision `cfg-front-door-17` and tells Veyviz whether application succeeded.
6. It runs the readiness checks and bounded activation trial requested by Veyviz.
7. Only after Veyviz marks the camera feature Active does normal operational emission begin.

### While the camera is operating

The AI service may process many frames per second. It does not send every frame result.

For one person present for 24 seconds it may send:

```text
present state change
one freshness heartbeat
absent state change
one completed person-track summary
```

Frequent small measurement batches use the approved private Redis path when available. Completed tracks, readiness, configuration status and other individually important results use mTLS HTTPS.

### What Veyviz does with the data

- validates service identity, tenant, camera, feature/version and configuration revision;
- refreshes the live state;
- stores one compact continuous presence period;
- opens one rule episode after the configured hold time;
- creates one persisted alert and routes notifications;
- stores one searchable person track in Forensics PostgreSQL;
- links the evidence;
- later creates daily facts and reports.

The AI service does not create the customer’s Rule, Alert Type, recipient list or final report.
---

## 2. Current working integration versus the transformed integration

### What the current integration already does well

The current GKE Bible and repository already establish:

- Hub-issued tenant-bound service-client mTLS certificates;
- certificate bootstrap and rotation;
- watchlist snapshot and delta synchronization;
- topology snapshot and delta synchronization;
- published camera calibration and rule-readiness callbacks;
- rule-oriented measurements for queue, count, dwell, restricted presence and LPR gate;
- alert, recording and LPR ingest;
- private Redis publishing for selected analytics streams;
- scoped live-stream access;
- Forensics task/callback infrastructure;
- strict tenant separation and negative testing.

### What the transformed integration adds

| Current integration | Transformed requirement |
| --- | --- |
| Published calibration and AI-rule criteria | Feature Configuration snapshot/delta with Feature Recipe key/version, scope, emission/history policy and exact revision |
| Calibration/rule readiness | Provider certification, per-camera feature readiness, configuration validation and activation trial |
| Separate Redis stream families and V1 payloads | One canonical MeasurementBatchV3 business payload over Redis or HTTPS batch |
| Provider-specific emission cadence | Feature Recipe change-plus-heartbeat and batching policy |
| No persistent structured person-track contract | PersonTrackSummaryV1 stored for database search |
| No final vehicle/activity/identity/distribution contract | Typed payload families for each |
| Basic camera status | Connector health + AI visual quality + Hub end-to-end health |
| Provider-defined description labels | Versioned appearance taxonomy |
| Generic Alert thresholds in Hub | Typed Severity Profiles and customer Rules; AI still sends facts only |
| Forensics job/callback orientation | Structured search in PostgreSQL first; advanced semantic/Re-ID remains optional |

The AI service team must produce a delta report against these requirements before Veyviz certifies any new recipe.

---

## 3. Source-of-truth order

When two documents disagree:

1. **Current service-client bootstrap response** wins for deployed endpoint URLs and CA information.
2. **Current deployed certificate, route and staging canary evidence** wins for runtime truth.
3. This final Bible wins for the new target contract and behavior.
4. Current `docs/gke-ai-service-integration-bible.md` remains authority for proven GKE identity, tenancy, current host separation and lifecycle instructions that are not superseded here.
5. `docs/external-service-ingest-spec.md` remains authority for current reusable alert/recording/watchlist/topology/media semantics until migrated.
6. `docs/camera-calibration-api-contract.md` remains authority for the current legacy calibration/criteria path during cutover.
7. Machine-readable schemas in this package win over copied JSON examples if they differ.
8. Old VM handovers are historical only.

---

## 4. Environment and endpoint discovery

### Do not hard-code an old environment

The June 2 Bible contains older environment examples and hostnames. Staging uses its own hostnames and can change through deployment.

For each tenant, the AI service persists the endpoint bundle returned by Veyviz. It refreshes the bundle after certificate rotation or an operator-issued new bootstrap package.
### Current staging authority

```text
GCP project:                 veyviz-staging
Region / zone:               asia-south1 / asia-south1-b
Cluster:                     veyviz-staging-gke-asia-south1
Namespace and Helm release:  veyviz-staging
Product/UI host:             https://staging.veyviz.com
HTTPS machine-ingest host:   https://ingest-staging.veyviz.com
RTSPS publish host:          stream-ingest-staging.veyviz.com
MQTTS host:                  mqtt-ingest-staging.veyviz.com
```

The endpoint bundle returned during bootstrap is still authoritative. The AI team must not hard-code a planned target path or an older host.

### CURRENT service-client purpose names on the audited branch

```text
alerts_ingest
recordings_ingest
lpr_recognitions_ingest
watchlist_sync
topology_sync
calibration_readiness
ai_rule_measurements_ingest
forensics_callbacks
self_cert_rotation
```

### TARGET purpose additions

The Contract Steward may add explicit purposes for provider capabilities, configuration status, feature readiness, activation-trial results, common measurement batches, completed tracks and AI visual health. These names are not usable until the current registry schema, permissions and bootstrap bundle advertise them.
### Product/UI host

Used for browser/admin workflows and the administrator’s issuance of a short-lived bootstrap token.

### Machine-ingest host

Used for service-client mTLS sync and write operations. Staging currently requires repair/proof of `ingest-staging.veyviz.com`; do not mark integration ready until the registered AI client succeeds from its actual runtime.

### Current bootstrap fields

The current bundle may advertise:

```text
bootstrapEndpoint
rotateEndpoint
alertsIngestEndpoint
alertMediaUploadUrlEndpoint
recordingsIngestEndpoint
recordingMediaUploadUrlEndpoint
lprRecognitionsIngestEndpoint
watchlistSnapshotEndpoint
watchlistChangesEndpoint
topologySnapshotEndpoint
topologyChangesEndpoint
aiRuleMeasurementsIngestEndpoint
forensicsWebhookEndpoint
forensicsSearchResultsEndpoint
```

### New fields to add after implementation

```text
aiConfigurationSnapshotEndpoint
aiConfigurationChangesEndpoint
providerCapabilityManifestEndpoint
providerConfigurationStatusEndpoint
featureReadinessEndpoint
activationTrialResultsEndpoint
measurementBatchIngestEndpoint
personTrackIngestEndpoint
vehicleTrackIngestEndpoint
activityObservationsIngestEndpoint
identityOutcomesIngestEndpoint
distributionObservationsIngestEndpoint
cameraHealthIngestEndpoint
```

Proposed paths are contract targets, not current proof:

```text
GET  /ingest-api/api/ai/configuration/snapshot
GET  /ingest-api/api/ai/configuration/changes
POST /ingest-api/api/ai/provider-capabilities
POST /ingest-api/api/ai/configuration/status
POST /ingest-api/api/ai/feature-readiness
POST /ingest-api/api/ai/activation-trials/results
POST /ingest-api/api/ai/measurements/batch
POST /ingest-api/api/ai/tracks/person
POST /ingest-api/api/ai/tracks/vehicle
POST /ingest-api/api/ai/activity-observations
POST /ingest-api/api/ai/identity-outcomes
POST /ingest-api/api/ai/distributions
POST /ingest-api/api/ai/camera-health
```

The AI service must not switch until the bootstrap bundle advertises the endpoint and the service-client registry grants the matching permission.

---

## 5. Tenant, cell and identity

### Tenant

A tenant is the security and data partition. Every durable local AI object is keyed by tenant plus the stable object identity.

Good keys:

```text
tenant + camera registry id
tenant + watchlist person id
tenant + configuration revision
tenant + track segment id
tenant + search/task id
```

Bad key:

```text
camera display name alone
```

### Cell

A cell is a deployment and resource boundary. Shared, premium and isolated-premium cells may return different hosts, certs and stream paths.

### Service client

The AI write/sync identity remains:

```text
SAN URI: urn:veyviz:service-client:<tenant_id>:<service_client_id>
CN fallback: <service_client_id>
```

Recommended:

```text
one tenant → one AI service-client identity
```

One process may host many tenants only if it keeps separate:

- certificate and private key;
- endpoint bundle;
- topology/watchlist/configuration cursor;
- camera cache;
- facebank;
- source sequence/epoch;
- media prefix;
- outbound spool;
- logs and metrics.

### Connector identity is different

Connector device certificate:

```text
urn:veyviz:device:<tenant_id>:<device_id>
```

Never use a Connector cert for AI service-client calls or vice versa.

---

## 6. Authentication matrix

| Actor | Authentication | Purpose | Tenant authority |
| --- | --- | --- | --- |
| Browser user | Keycloak session | UI and customer workflows | selected realm/session |
| AI read client | optional confidential-client token plus scoped stream ticket | approved read-side APIs and stream ticket | issuer and claims |
| AI write/sync client | Hub-issued service-client mTLS cert | configuration sync/status, readiness, measurements, tracks, callbacks | certificate identity |
| Redis AI publisher | private Redis TLS + dedicated ACL/key prefix | frequent MeasurementBatchV3 | publisher registry and tenant-scoped key |
| Connector device | Hub-issued device cert | publish ticket and device lifecycle | device certificate |
| Connector transport | approved private-network identity | RTSP/MQTT reachability | network ACL/device identity |

Never provide AI with browser cookies, user passwords, Keycloak administrator credentials, internal service tokens, notification recipients or unscoped cross-tenant credentials.

---

## 7. Multi-tenant runtime partitioning

Minimum local keys:

| AI local object | Minimum key |
| --- | --- |
| Watchlist facebank | tenantId + personId + attachmentId/contentHash |
| Watchlist cursor | tenantId + watchlist cursor |
| Topology/configuration cursor | tenantId + domain + cursor |
| Camera cache | tenantId + registryId/cameraId |
| Feature configuration | tenantId + assignmentId + configurationRevisionId |
| Track cache | tenantId + registryId + sourceEpoch + providerTrackId |
| Measurement sequence | tenantId + sourceInstanceId + registryId + sourceEpoch |
| Alert/LPR dedupe | tenantId + external event id |
| Forensics task | tenantId + searchId + taskId |
| Object/media prefix | tenantId + approved media family |
| RTSP lease | tenantId + camera + stream kind |

If payload tenant conflicts with cert/Redis authority, stop and report a deployment defect. Do not “correct” it by writing to the body’s tenant.

---

## 8. Watchlist synchronization

Current snapshot/delta behavior remains:

```text
GET watchlist snapshot
persist nextCursor
poll changes
apply person/policy upsert/delete
if 410 Gone: discard tenant replica and rebuild from snapshot
optional webhook: wake-up only
```

The AI may use person policy to reduce work, but Hub re-evaluates scope, schedule and policy on ingest.

Hub must not send email/WhatsApp recipients to AI.

Stable identity is the Veyviz watchlist person ID, not a display name or an arbitrary UUID hidden in tags.

---

## 9. Topology, scopes and new Feature Configuration

### Current topology

Current topology snapshot/delta includes sites, zones, cameras and published calibration. Current calibration contains geometry and limited rule metadata.

### Target configuration

The new AI configuration separates:

```text
where: scene/zone/gate/corridor/path/spot/mask/reference
what: Feature Recipe and required signals
how often: emission policy
what history Veyviz needs: history policy
what evidence: evidence policy
which exact version: configuration revision
```

### AI pull workflow

```text
first start → configuration snapshot
after cursor → configuration changes
optional webhook → wake up and poll
apply revision
post applied/rejected status
```

### ProviderConfigurationV1 example

```json
{
  "schemaVersion": 1,
  "configurationRevisionId": "cfg-front-door-17",
  "tenantId": "home-tenant-1",
  "siteId": "my-home",
  "agentId": "home-connector-1",
  "registryId": "registry-front-door",
  "cameraId": "front-door",
  "cameraRole": {
    "primaryRoleKey": "veyviz:home_front_door",
    "secondaryRoleKeys": []
  },
  "features": [
    {
      "featureKey": "people.presence",
      "featureRecipeVersion": "1",
      "assignmentId": "assign-presence-1",
      "scope": {
        "scopeType": "scene",
        "scopeId": "scene-front-door"
      },
      "settings": {},
      "requiredSignals": [
        "people.current_count",
        "people.presence_state"
      ],
      "optionalSignals": [],
      "emissionPolicy": {
        "mode": "change_plus_heartbeat",
        "emitOnValueChange": true,
        "emitOnQualityChange": true,
        "activeHeartbeatSeconds": 10,
        "idleHeartbeatSeconds": 60,
        "freshnessThresholdSeconds": 20,
        "maxBatchFrames": 100,
        "maxBatchBytes": 5242880,
        "maxBatchDelayMs": 1000
      },
      "historyPolicy": {
        "mode": "state_segment",
        "checkpointSeconds": 300,
        "detailedRetentionDays": 14,
        "sixHourRollupEnabled": false,
        "sixHourRollupRetentionDays": 0,
        "dailyRollupRetentionDays": 365,
        "persistOnChange": true,
        "persistQualityTransitions": true,
        "persistEvidenceTransitions": true
      },
      "physicalCalibration": {
        "status": "not_required"
      },
      "evidencePolicy": {
        "bestSnapshot": "on_incident"
      },
      "retentionPolicy": {
        "detailedDays": 14
      }
    },
    {
      "featureKey": "people.structured_track_search",
      "featureRecipeVersion": "1",
      "assignmentId": "assign-search-1",
      "scope": {
        "scopeType": "scene",
        "scopeId": "scene-front-door"
      },
      "settings": {
        "appearanceTaxonomyVersion": "1",
        "storeBestSnapshot": true
      },
      "requiredSignals": [
        "person_track.completed"
      ],
      "optionalSignals": [
        "descriptionSummary"
      ],
      "emissionPolicy": {
        "mode": "change_plus_heartbeat",
        "emitOnValueChange": true,
        "emitOnQualityChange": true,
        "activeHeartbeatSeconds": 30,
        "idleHeartbeatSeconds": 300,
        "freshnessThresholdSeconds": 600,
        "maxBatchFrames": 100,
        "maxBatchBytes": 5242880,
        "maxBatchDelayMs": 1000
      },
      "historyPolicy": {
        "mode": "completed_track",
        "detailedRetentionDays": 14,
        "sixHourRollupEnabled": false,
        "sixHourRollupRetentionDays": 0,
        "dailyRollupRetentionDays": 365,
        "persistOnChange": true,
        "persistQualityTransitions": true,
        "persistEvidenceTransitions": true
      },
      "physicalCalibration": {
        "status": "not_required"
      },
      "evidencePolicy": {
        "bestSnapshot": true,
        "contextSnapshot": false
      },
      "retentionPolicy": {
        "detailedDays": 14
      }
    }
  ],
  "activationTrial": {
    "required": true,
    "trialId": "trial-front-door-17"
  },
  "effectiveAt": "2026-08-28T20:00:00+05:30",
  "createdAt": "2026-08-28T19:55:00+05:30"
}
```

Business thresholds, final severity, recipients, signed playback URLs and credentials are forbidden in provider configuration. A customer Rule remains Hub-owned.

---

## 10. Feature Recipe keys and versions

### Feature key

A stable machine name such as:

```text
people.presence
people.queue_monitoring
lpr.entry_exit
camera_health.stream_quality
```

The UI label can be translated without changing the key.

### Feature Recipe version

The exact contract for configuration, required signals, readiness and history.

```text
people.presence@1
```

A later version may change required quality or output semantics. The AI service must certify the new version before Veyviz assigns it. Historical data retains the version that created it.

### Provider capability manifest

Example:

```json
{
  "schemaVersion": 1,
  "manifestId": "manifest-ai-service-x-20260828",
  "provider": {
    "providerId": "ai-service-x",
    "serviceVersion": "2026.08.28",
    "runtimeId": "gke-ai-prod-1",
    "region": "asia-south1"
  },
  "environment": "staging",
  "appearanceTaxonomyVersions": [
    "1"
  ],
  "supportedRecipes": [
    {
      "featureKey": "people.presence",
      "featureRecipeVersion": "1",
      "modelFamily": "person-detection-tracking",
      "modelVersion": "4.2",
      "status": "supported_now",
      "supportedSignals": [
        "people.current_count",
        "people.presence_state"
      ],
      "unsupportedSignals": [],
      "supportedScopeTypes": [
        "scene",
        "zone"
      ],
      "supportsPhysicalCalibration": false,
      "supportsBestSnapshot": true,
      "supportsContextSnapshot": false,
      "supportsClipEvidence": true,
      "measuredLimits": {
        "maxCamerasPerWorker": 16
      },
      "limitations": [
        "Night performance depends on illumination and activation-trial result."
      ]
    },
    {
      "featureKey": "people.structured_track_search",
      "featureRecipeVersion": "1",
      "modelFamily": "person-attributes",
      "modelVersion": "4.2",
      "status": "supported_with_change",
      "supportedSignals": [
        "person_track.completed"
      ],
      "unsupportedSignals": [
        "semantic_embedding",
        "person_reid_embedding"
      ],
      "supportedScopeTypes": [
        "scene",
        "zone"
      ],
      "supportsPhysicalCalibration": false,
      "supportsBestSnapshot": true,
      "supportsContextSnapshot": false,
      "supportsClipEvidence": false,
      "measuredLimits": {},
      "limitations": [
        "Requires controlled appearance taxonomy v1 output."
      ]
    }
  ],
  "outboundDelivery": {
    "redisSupported": true,
    "httpsBatchSupported": true,
    "sourceSpoolSupported": true,
    "certifiedRecoverySeconds": 1800
  },
  "generatedAt": "2026-08-28T18:00:00+05:30"
}
```

The provider must explicitly report unsupported signals rather than quietly omit them.

---

## 11. Provider configuration acknowledgement

After applying a revision, post:

```json
{
  "schemaVersion": 1,
  "eventId": "config-front-door-17-status",
  "configurationRevisionId": "cfg-front-door-17",
  "registryId": "registry-front-door",
  "status": "applied",
  "appliedFeatureKeys": ["people.presence", "people.structured_track_search"],
  "warnings": ["Night illumination below preferred profile"],
  "provider": {
    "providerId": "ai-service-x",
    "serviceVersion": "2026.08.28",
    "modelVersions": {"person": "4.2"}
  },
  "occurredAt": "2026-08-28T20:01:00+05:30"
}
```

Statuses:

```text
received
applying
applied
rejected
superseded
```

An observation carrying an inactive/superseded revision is rejected or quarantined according to the cutover policy. Do not silently reinterpret it using the current geometry.

---

## 12. Feature readiness and activation trial

### Provider certification

Environment/cell-wide proof that provider + model + recipe version is supported.

### Camera readiness

Camera-specific checks:

```text
stream reachable
measured FPS/resolution
viewpoint and Camera Role
subject scale and visibility
illumination/blur/obstruction
required scope present
physical calibration if required
privacy prerequisites
```

### Configuration validation

Exact revision is syntactically and semantically usable by the provider.

### Activation trial

A short controlled test proves:

- required event/schema arrives;
- quality meets the certified profile;
- latency is acceptable;
- evidence references work;
- no unexpected event flood or duplicate incident occurs.

A feature becomes active only after Hub accepts the trial.

---

## 13. Common measurement transport

### Preferred split

| Payload | Preferred transport | Reason |
| --- | --- | --- |
| Configuration/readiness/trial/status | mTLS HTTPS | explicit accepted/rejected result |
| Frequent measurement batches | private Redis Stream | efficient high-volume conveyor |
| Frequent measurement fallback | mTLS HTTPS batch | works without private Redis |
| Completed person/vehicle tracks | mTLS HTTPS | important event-oriented record |
| LPR/direct incidents/callbacks | mTLS HTTPS | auditable individual event |
| AI visual quality | bounded HTTPS or private batch stream | state/change data |
| Connector stream health | Connector/MQTT contract | source/transport owner |

### One business payload

Redis and HTTPS use the same MeasurementBatchV3 and FrameV3. A Redis-only meaning and an HTTP-only meaning are forbidden.

### Redis stream used for the target batch payload

The current allowed generic analytics stream is reused rather than creating a needless new stream name:

```text
tenant:<tenantId>:publisher:<username>:analytics:stream
```

The `MeasurementBatchV3` schema version and frame `eventType` distinguish the payload. Adding a new stream family would require explicit allow-list, ACL, lifecycle, bridge and consumer changes and is not assumed.

Entry fields:

```text
payload = JSON MeasurementBatchV3
```

The bridge adds trusted publisher/source provenance. Do not send reserved bridge provenance fields.

### Change-plus-heartbeat

The AI may infer continuously but emits only:

- immediate value/state change;
- input-quality change;
- bounded heartbeat while active;
- slower heartbeat while stable/idle;
- discrete event;
- completed track;
- aggregated distribution window.

The recipe provides the actual cadence. The provider certifies it during load and activation trials.

### Batching

Flush at the earliest of:

```text
max approved frames
max approved bytes
max approved delay
```

Default contract cap:

```text
100 frames
5 MiB
```

A batch may contain multiple cameras for the same authenticated publisher/tenant; every frame retains its camera, event ID, source epoch and sequence.

---

## 14. MeasurementBatchV3

```json
{
  "schemaVersion": 3,
  "batchId": "batch-ai-worker-7-8801",
  "sourceInstanceId": "ai-worker-7",
  "emittedAt": "2026-08-28T23:42:18+05:30",
  "frames": [
    {
      "eventId": "front-door-epoch-3-1001",
      "sourceEpoch": "epoch-3",
      "sequence": 1001,
      "occurredAt": "2026-08-28T23:42:07+05:30",
      "siteId": "my-home",
      "agentId": "home-connector-1",
      "registryId": "registry-front-door",
      "cameraId": "front-door",
      "scopeId": "scene-front-door",
      "scopeType": "scene",
      "featureKey": "people.presence",
      "featureRecipeVersion": "1",
      "providerConfigurationRevisionId": "cfg-front-door-17",
      "deliveryMode": "redis_stream",
      "observations": [
        {
          "signalKey": "people.current_count",
          "valueKind": "count",
          "value": 1,
          "unit": "people",
          "measurable": true
        },
        {
          "signalKey": "people.presence_state",
          "valueKind": "state",
          "value": "present",
          "measurable": true
        }
      ],
      "quality": {
        "state": "good",
        "inputQualityConfidence": 0.91
      },
      "provider": {
        "providerId": "ai-service-x",
        "modelVersion": "person-stack-4.2"
      }
    },
    {
      "eventId": "front-door-epoch-3-1002",
      "sourceEpoch": "epoch-3",
      "sequence": 1002,
      "occurredAt": "2026-08-28T23:42:17+05:30",
      "siteId": "my-home",
      "agentId": "home-connector-1",
      "registryId": "registry-front-door",
      "cameraId": "front-door",
      "scopeId": "scene-front-door",
      "scopeType": "scene",
      "featureKey": "people.presence",
      "featureRecipeVersion": "1",
      "providerConfigurationRevisionId": "cfg-front-door-17",
      "deliveryMode": "redis_stream",
      "observations": [
        {
          "signalKey": "people.current_count",
          "valueKind": "count",
          "value": 1,
          "unit": "people",
          "measurable": true
        },
        {
          "signalKey": "people.presence_state",
          "valueKind": "state",
          "value": "present",
          "measurable": true
        }
      ],
      "quality": {
        "state": "good",
        "inputQualityConfidence": 0.91
      },
      "provider": {
        "providerId": "ai-service-x",
        "modelVersion": "person-stack-4.2"
      }
    }
  ]
}
```

Required frame fields:

- event ID;
- source epoch and monotonic sequence;
- observation time;
- camera/registry/site;
- Feature key/version;
- configuration revision;
- typed observations;
- quality and model lineage.

### Retry and duplicate behavior

High-frequency batches and important event-oriented payloads use related but different protection:

```text
Batch retry:
same batchId + same canonical batch hash
-> return/replay the existing batch outcome; never apply twice.

Batch protocol conflict:
same batchId + changed canonical batch content
-> reject and investigate.

Camera-frame replay:
same sourceEpoch + camera + sequence already committed
-> do not apply twice; use the durable camera/source progress cursor.

Freshness evidence:
same value at a later time + new sequence/time
-> valid new evidence, not a duplicate.

Completed track/LPR/direct incident:
same eventId + same canonical event hash
-> duplicate;
same eventId + changed canonical event content
-> conflict.
```

The provider must assign immutable IDs/sequences after the canonical business payload is final. Normal operation must not dual-publish one event. If transport failover is supported, preserve the same identity and payload.

### Source-side spool

Certification must state:

- durable spool technology;
- capacity in bytes/events;
- recovery duration;
- retry/backoff;
- disk-full behavior;
- behavior when Redis and HTTPS are unavailable;
- safe release condition after acceptance.

---

## 15. What Veyviz stores from measurements

AI should understand the product consequence, although Hub owns the storage implementation.

| Signal behavior | Veyviz history form | Example |
| --- | --- | --- |
| State | continuous state segment | present from 23:42:07 to 23:42:31 |
| High-change number | compact metric bucket | queue min/max/average/last/sample count |
| Discrete event | one event record | line crossing or plate recognition |
| Completed track | one PostgreSQL track row | red shirt + black backpack |
| Distribution | time-windowed grid/cells | five-minute heatmap window |
| Current only | latest state plus coverage | temporary provider status |

AI must not assume every heartbeat becomes a permanent row. Heartbeats still matter for freshness and rule evidence.
### How Veyviz receives and stores one batch

The AI team does not write MongoDB directly. The operational consequence is useful for correct retry behavior:

```text
Redis/HTTPS accepts a transport batch
-> Analytics validates every frame
-> Analytics bulk-updates camera/source progress bookmarks
-> current live state is refreshed
-> only state changes, compact numeric buckets, discrete events and episode transitions are written permanently
-> MongoDB transaction commits
-> Redis entry is acknowledged or HTTPS returns per-frame outcomes
```

A repeated heartbeat can update freshness without creating another permanent history row or another incident.
---

## 16. PersonTrackSummaryV1

### Processing behavior

```text
person appears
→ provider opens local track
→ attributes improve over frames
→ provider selects evidence
→ track completes or meaningful update occurs
→ one summary is sent
```

### Example

```json
{
  "schemaVersion": 1,
  "eventType": "person_track.completed",
  "eventId": "track-event-front-door-42",
  "sourceInstanceId": "ai-worker-7",
  "occurredAt": "2026-08-28T23:42:31+05:30",
  "emittedAt": "2026-08-28T23:42:33+05:30",
  "tenantId": "home-tenant-1",
  "siteId": "my-home",
  "agentId": "home-connector-1",
  "registryId": "registry-front-door",
  "cameraId": "front-door",
  "featureKey": "people.structured_track_search",
  "featureRecipeVersion": "1",
  "providerConfigurationRevisionId": "cfg-front-door-17",
  "track": {
    "trackSegmentId": "provider-track-42",
    "startedAt": "2026-08-28T23:42:07+05:30",
    "endedAt": "2026-08-28T23:42:31+05:30",
    "durationMs": 24000,
    "lifecycle": "completed"
  },
  "appearance": {
    "upperGarment": {
      "type": "shirt",
      "colors": [
        {
          "value": "red",
          "confidence": 0.9
        }
      ],
      "pattern": "solid"
    },
    "lowerGarment": {
      "type": "trousers",
      "colors": [
        {
          "value": "black",
          "confidence": 0.78
        }
      ]
    },
    "accessories": [
      {
        "category": "bag",
        "type": "backpack",
        "colors": [
          "black"
        ],
        "confidence": 0.82
      }
    ]
  },
  "motion": {
    "direction": "entering",
    "activityTags": [
      "walking"
    ]
  },
  "descriptionSummary": "Person in red upper clothing carrying a black backpack.",
  "quality": {
    "state": "good",
    "measurable": true,
    "trackQuality": 0.86,
    "occlusion": "partial",
    "visibleBodyFraction": 0.76,
    "reasons": []
  },
  "evidenceRefs": {
    "bestSnapshotRef": "provider-artifact:front-door-track-42",
    "recordingRef": "veyviz-recording:front-door:234200"
  },
  "provider": {
    "providerId": "ai-service-x",
    "modelFamily": "person-detection-tracking-attributes",
    "modelVersion": "4.2"
  }
}
```

### Required

- event/camera/config/model identity;
- track ID and start/end;
- quality/measurable state;
- at least one structured attribute or explicit reason none is measurable;
- model lineage.

### Optional

- human description summary;
- garment type/pattern;
- accessories and carried objects;
- direction/activity tags;
- one to three media references according to entitlement;
- optional later provider semantic/Re-ID/temporal artifact references.

### Prohibited default inference

Do not infer or require ethnicity, religion, disability or exact age.

Apparent age group and gender presentation are optional, disabled by default, confidence-based and never verified identity or a high-impact decision input.

---

## 17. Appearance taxonomy

Canonical colours:

```text
black, white, gray, red, orange, yellow, green, blue, purple, pink, brown, beige, maroon, navy, teal, multicolor, unknown, other
```

Rules:

- `grey` normalizes to `gray`;
- provider raw labels may be retained;
- `unknown` means could not determine;
- `other` means determined but outside canonical values and requires raw label;
- multiple colours may be returned with confidence;
- search synonyms are Hub-owned;
- unsupported attribute families are declared in capability certification.

Garments, patterns and category/type accessory values are in `person-appearance-taxonomy-v1.json`.

---

## 18. Vehicle, activity, identity, distribution and health

### VehicleTrackSummaryV1

One completed/updated track. Include class, colour, optional plate outcome, direction, quality, evidence and model/config lineage.

### ActivityObservationV1

Use one bounded observation for known activity vocabulary. Confidence-based behavior should use `suspected`/`could_not_determine`, not unquestionable accusation.

### IdentityOutcomeV1

Use distinct outcomes:

```text
matched
not_matched
could_not_read
could_not_determine
multiple_candidates
```

Unreadable plate/face is not a deny decision.

### DistributionObservationV1

Send grid/cell aggregates for a window. Do not send every track coordinate indefinitely.

### CameraHealthObservationV1

AI sends visual/model quality only. Connector sends source/transport health. Hub combines them into customer health and analytics coverage.

---

## 19. Alerts, recordings and LPR

Current routes continue during migration.

### Alert

AI may send a direct incident candidate with external ID, camera/time, type key, confidence and evidence. AI severity is evidence only. Hub resolves Alert Type, Severity Profile, recipients and final actions.

### Recording/media

Current signed upload URL or approved scoped object writer flow remains:

```text
request upload URL or use approved scoped writer
upload bytes
post returned bucket/object reference
Hub serves authenticated playback
```

Do not put PII in external alert IDs.

### LPR

Prefer canonical mTLS recognition ingest. Distinguish read failure from no policy match and policy denial. Do not send final gate or authority outcome as AI authority.

---

## 20. Forensics and search

### Current job/callback path

Hub can submit configured Forensics jobs and AI posts callbacks. Do not claim external processing is live until the real processor URL, credentials, allowlists and callback identity are configured and tested.

### Initial structured search

Normal text/voice person search queries Veyviz’s completed track database. AI is not called during retrieval.

### Later semantic search

When commercially approved, AI may own a visual embedding/index. Veyviz sends an authorized bounded query and receives track IDs/scores/evidence. Image and text must use the same compatible multimodal model family.

### Later Re-ID/Possible Journey

Veyviz supplies a selected track and candidate tracks narrowed by approved Camera Graph and travel windows. AI ranks only the bounded candidates. Result wording is “Possible journey.”

### Later temporal search

Used only for ordered clip behavior not represented by structured activity fields.

---

## 21. Live-stream reading

Browser, Connector publishing and AI reading remain separate.

AI obtains authorized path-specific read access and uses the approved private network route. A ticket/lease for one camera/stream kind must not read another. Refresh authorization before expiry without interrupting a valid long-running inference session where runtime policy allows.

Topology/configuration must not expose raw unrestricted RTSP URLs or customer playback signed URLs.

---

## 22. Redis security and capacity

### Private only

Redis is not a public internet API. Use TLS, dedicated ACL identity, tenant/publisher-scoped key prefix and registered allowed streams.

### Current bridge behavior to preserve

- publisher identity from approved key/registry;
- payload tenant must match stream and publisher tenant;
- reserved provenance fields are stamped by bridge, not trusted from vendor;
- consumer group and recovery;
- dead-lettering of invalid messages.

### Capacity and trimming

Do not depend on current static `20,000` entry trim as a scale guarantee. Measure batch bytes and rate and size for the approved recovery window.

Redis 7 requires explicit group/pending-aware trimming. Do not trim an unacknowledged or not-yet-delivered entry. Do not rely on LRU eviction as delivery retention.

### Provider load proof

Before high-frequency activation:

- average and p95 batch bytes;
- batches/second;
- consumer throughput and lag recovery;
- source spool recovery;
- no pending entry loss;
- Mongo write/compaction rate;
- no incident multiplication;
- measured 1,000-camera synthetic scenario.

---

## 23. Object storage and evidence

Veyviz databases store opaque references, not large binary media.

Evidence tiers:

| Tier | Provider artifact | Product value |
| --- | --- | --- |
| Metadata only | no crop | lowest storage; no visual verification |
| Default structured search | one best crop | result thumbnail and human verification |
| Stronger evidence | best crop + context frame | better situational context |
| Optional semantic/Re-ID | up to three quality-diverse crops or provider index artifact | better angle/occlusion coverage |
| Temporal premium | short track clip | ordered action review; higher storage/compute |

The package/retention policy decides which tier is enabled. Do not send every frame crop.

---

## 24. Business Meaning and LLM boundary

AI sends observations and quality. It does not author product findings, change customer rules, choose notifications or write management conclusions.

Veyviz calculates facts and baselines, stores findings and customer actions, freezes an evidence bundle and validates any LLM summary. Previous summaries are memory only.

---

## 25. Tenant addition, disablement and migration

### New tenant

- create/activate tenant/cell according to operator plan;
- issue tenant-bound AI service client;
- use returned endpoint bundle;
- create separate cursors, caches, sequence epochs, spool and object prefixes;
- fetch snapshots from zero;
- certify provider/recipes and run camera trials;
- run cross-tenant negative tests.

### Disable/revoke

- stop sync and processing;
- revoke service-client identity;
- stop retries on 401/403/disabled tenant;
- stop new stream access;
- retain or purge tenant AI cache according to approved export/retention decision;
- preserve audit.

### Cell migration

- bootstrap target cell separately;
- obtain new endpoint bundle and certificate;
- build target snapshots/cache;
- validate streams and object prefixes;
- cut over per camera/site;
- drain and revoke old identity;
- do not copy old opaque cursors unless continuity is proven.

---

## 26. Security requirements

| Threat | Required control |
| --- | --- |
| Tenant spoofing | mTLS/Redis identity is authoritative; body tenant mismatch rejected |
| Publisher spoofing | publisher-scoped Redis key/ACL; bridge stamps provenance |
| Camera/rule tampering | Hub validates topology, Feature Recipe and configuration revision |
| Policy elevation | AI cannot choose final severity, recipients, gate decision or notification |
| Cross-tenant leakage | separate certs, caches, cursors, prefixes, jobs and negative tests |
| Media disclosure | tenant-scoped object references and authenticated playback |
| Flood/retry storm | bounded payloads, change/heartbeat, batching, rate limits, retry classification and hard stop on authorization failure |
| Repudiation | event IDs, service identity, source epoch/sequence and audit |
| Stale configuration | active revision check and applied-status projection |
| Unreliable absence | freshness/health required before “nobody present” can be true |

---

## 27. Required negative, recovery and scale tests

1. Tenant A identity references Tenant B camera.
2. Body tenant mismatches authenticated tenant.
3. Redis key tenant/publisher mismatch.
4. Missing tenant/camera/feature/configuration identity.
5. Revoked/expired service-client cert.
6. Unsupported Feature Recipe version.
7. Configuration status rejected or old revision used.
8. Wrong value unit.
9. Physical value without calibration authority.
10. Same event ID with changed payload.
11. Same value later with new event ID is accepted as freshness.
12. Redis consumer interruption, reclaim and catch-up.
13. No pending/unprocessed stream entry is trimmed.
14. Provider spool interruption and recovery.
15. Camera movement invalidates readiness.
16. Model/version change requires certification review.
17. Continuous condition creates one incident episode.
18. Completed track is one summary, not per frame.
19. `could_not_read` is not `denied`.
20. 1,000-camera synthetic batching uses measured payload bytes.
21. Cross-tenant media prefix rejected.
22. Disabled tenant causes hard stop, not retry storm.
23. Forensics callback for another tenant/task rejected.
24. Staging UI shows exact readiness/health/result state.

---

## 28. Go-live checklist

### Identity and endpoint

- [ ] correct tenant/cell confirmed;
- [ ] service-client registered with exact purposes/permissions;
- [ ] private key/CSR generated locally;
- [ ] valid certificate stored securely;
- [ ] returned endpoint bundle stored;
- [ ] rotation tested;
- [ ] staging mTLS positive and negative canaries pass.

### Sync and configuration

- [ ] watchlist snapshot/delta/cursor and 410 recovery pass;
- [ ] topology snapshot/delta/cursor pass;
- [ ] AI configuration snapshot/delta pass;
- [ ] ProviderCapabilityManifest accepted;
- [ ] exact Feature Recipe versions agreed;
- [ ] configuration applied/rejected status works.

### Readiness and data

- [ ] per-camera readiness checks work;
- [ ] activation trial passes;
- [ ] common Redis/HTTPS measurement fixture passes;
- [ ] change-plus-heartbeat and batching measured;
- [ ] source spool and outage recovery pass;
- [ ] person/vehicle track canary passes where enabled;
- [ ] camera visual-quality health works;
- [ ] object storage/evidence path works.

### Security and operations

- [ ] cross-tenant negatives pass;
- [ ] hard-stop authorization behavior pass;
- [ ] logging includes safe tenant/client/camera/feature/config/event IDs;
- [ ] no recipients/secrets in AI config;
- [ ] Redis capacity and trimming proof pass;
- [ ] staging product UI verifies received data.

---

## 29. Anti-patterns

Do not:

- use old VM hostnames/configuration;
- guess endpoints instead of using bootstrap bundle;
- reuse Connector and AI certificates;
- share one identity/cache/index across tenants;
- publish Redis to the internet;
- publish every inference frame;
- create Redis-only and HTTPS-only business schemas;
- change event IDs on retry;
- use body tenant as authority;
- send final severity/category/recipient/gate outcome as AI authority;
- embed credentials, callbacks or recipients in drawing/configuration;
- send one completed track per frame;
- use free-form colours/accessories without taxonomy;
- treat an unreadable plate as denied;
- assume Forensics is live because a UI route exists;
- run continuous all-camera Re-ID;
- keep retrying a revoked/disabled tenant;
- claim readiness without a real camera trial.

---

## 30. Troubleshooting map

| Symptom | Likely cause | Check |
| --- | --- | --- |
| TLS cannot connect | staging listener, server certificate or client cert issue | DNS/forwarding/proxy/certificate map/TrustConfig and existing service-client cert |
| 403 permission denied | wrong cert/tenant or missing route permission | service-client registry and bootstrap bundle |
| Configuration not applied | cursor, unsupported recipe or validation error | configuration changes and status response |
| Measurements rejected | old config, bad unit, unknown recipe, camera mismatch or readiness state | rejection reason and current assignment/config |
| Redis message dead-lettered | publisher/key/tenant/payload mismatch or unsupported stream | bridge rejection code and publisher registry |
| Rule never opens | schedule, hold time, freshness or signal mismatch | current state, quality, rule subject and episode state |
| Many alerts for one occurrence | legacy/per-sample path still active or episode key wrong | rule episode uniqueness and old watcher removal |
| Person search empty | no completed track, taxonomy mismatch, retention expired or permission filter | track ingest, PostgreSQL row and parsed SearchPlan |
| Person result has no image | evidence tier disabled/expired or provider ref invalid | package evidence policy and provider artifact |
| Camera marked healthy but analytics unavailable | Connector alive but AI result cadence missing | Hub end-to-end coverage state |
| LLM report unsupported | facts/findings/coverage absent or validator rejected claim | frozen evidence bundle and validation log |
| Forensics processor not configured | processor integration remains disabled | processor URL, credentials, allowlists and callback identity |
---

## 30A. Mandatory current-to-target implementation delta

The AI team must compare its currently working implementation with the transformed contract. The answer must be concrete; “supported” without payload, model, throughput and test evidence is insufficient.

| Area | Current working expectation | New requirement to confirm/add |
|---|---|---|
| Identity | tenant-bound service-client mTLS and/or tenant-scoped Redis publisher | preserve separate identity per tenant and add new purposes only when advertised |
| Configuration | watchlist/topology/calibration/criteria sync | Feature Configuration snapshot/delta, Feature Recipe version and exact revision acknowledgement |
| Readiness | calibration/rule readiness | provider certification, feature readiness checks and activation-trial result |
| Measurements | current V1 Redis/rule payloads | common `MeasurementBatchV3` over `analytics:stream` or HTTPS batch |
| Emission | provider-specific cadence | change + active heartbeat + idle heartbeat + batching policy supplied by recipe |
| Replay | existing event IDs where present | batch ID/hash, immutable frame event ID, source epoch and monotonic camera sequence |
| Person search | no final persistent completed-track feed | `PersonTrackSummaryV1` with controlled taxonomy, quality and evidence references |
| Vehicle/activity/identity/distribution | separate or missing shapes | typed target payload families; do not hide mandatory data in free-form metadata |
| Camera Health | source/transport facts may be elsewhere | AI visual-quality payload separated from Connector health and Hub-derived health |
| Media | current object pointers/upload URLs | best crop/context/clip behavior according to evidence and retention policy |
| Scale | current measured workload | source spool, batch bytes/rate, Redis interruption recovery and synthetic camera-load evidence |
| Search vectors | implementation-specific or absent | optional later only; structured search must not depend on them |

The AI team returns one row per Feature Recipe with:

```text
SUPPORTED_NOW
SUPPORTED_WITH_CHANGE
NOT_SUPPORTED
NEEDS_BENCHMARK
NEEDS_PRODUCT_DECISION
```

and names the exact code/config change and staging proof required.
---

## 31. Required AI-service response

The AI team returns one capability row per recipe:

```text
Feature key/version:
Provider/model version:
Status:
Supported scopes:
Required signals supported:
Optional signals supported:
Unsupported signals:
Taxonomy versions:
Configuration fields accepted:
Readiness checks returned:
Evidence returned:
Redis/HTTPS support:
Emission/heartbeat/batching behavior:
Source spool and recovery duration:
Measured throughput/latency:
Known limitations:
Code/config changes required:
Staging tests actually run:
```

A complete machine-readable schema and example package accompanies this Bible.
