# Veyviz N100 AI Service Complete Integration Contract

**Audience:** N100 / external AI service engineering team  
**Environment:** `veyviz-staging`  
**Contract review date:** 2026-10-14  
**Status:** step-by-step implementation handoff based on current repository routes, schemas, and verified N100 runtime evidence

This is the single implementation guide for the N100 AI service team. It defines how to:

1. provision the two required machine identities;
2. connect to the MQTT broker and subscribe to the one authorized wake-up topic;
3. validate and route every MQTT notice safely;
4. fetch, apply, and acknowledge Topology changes, including published Drawing rules and criteria;
5. fetch and apply Watchlist changes and maintain a tenant-scoped facebank;
6. report AI measurements, Watchlist matches, alerts, and private evidence;
7. receive Forensics search jobs over HTTPS; and
8. return partial, final, empty, or failed Forensics results.

The endpoint bundle issued during service-client onboarding is authoritative. Hostnames and paths shown here describe the current staging contract, but the AI service must use the URLs from its bundle instead of constructing them.

## Part I: What uses MQTT and what does not

MQTT carries a small wake-up notice. It never carries topology objects, drawings, face images, video, credentials, commands, or AI results. After a valid wake notice, N100 uses the service-client HTTPS identity to fetch the authoritative data.

| Business flow | Wake transport | Authoritative data/result transport | Current N100 status |
| --- | --- | --- | --- |
| Topology: sites, zones, cameras | MQTT `family=topology` | HTTPS Topology snapshot/deltas | Installed and proven |
| Drawing: published calibration, geometry, rules, criteria | MQTT `family=topology` | HTTPS Topology snapshot/deltas | Same Topology handler; positive Drawing acceptance remains to be completed |
| Watchlist profiles and policy | MQTT `family=watchlist` | HTTPS Watchlist snapshot/deltas | Veyviz producer exists; actual bridge-to-N100 delivery and N100 handler remain unproven |
| Watchlist match results | No MQTT result payload | HTTPS evidence upload and Alert ingest | Platform route exists; N100 end-to-end proof remains |
| Forensics search request | No current MQTT flow | Veyviz HTTPS POST to the registered N100 processor | N100 configuration and proof remain |
| Forensics results | No MQTT result payload | N100 HTTPS callback to Veyviz | Platform route exists; N100 proof remains |
| `family=observation_configuration` | Named in the shared schema | No current public deployed fetch/apply route for N100 | Reject as unsupported until Veyviz supplies a versioned contract |
| `kind=ai.jobs.available` | Named in the shared target schema | Generic job-claim contract is not the current N100 Forensics path | Do not enable for this integration |

Drawing is not a fourth MQTT family. A published Drawing change produces a Topology change such as `topology.cameraCalibration.upsert` and, where applicable, `topology.aiRuleCriteria.upsert`. The same `family=topology` notice wakes the Topology consumer.

## Part II: Values Veyviz must give the AI team

Do not start implementation from guessed hostnames or IDs. Obtain and store these values per tenant:

```text
tenantId
connectorDeviceId
connectorAgentId
serviceClientId
associationVersion
selected transport: mqtt
MQTT broker host and port
exact MQTT topic
connector certificate, private key, and CA bundle
service-client certificate, private key, and CA bundle
service-client endpoint bundle
enabled purposes/permissions
Forensics processor authentication settings, when enabled
```

For the current staging installation the network entry points are:

```text
Human/browser: https://staging.veyviz.com
Machine HTTPS: https://ingest-staging.veyviz.com
MQTTS:         mqtt-ingest-staging.veyviz.com:8883
```

The onboarding bundle must supply the exact HTTPS endpoints. Relevant fields are:

```json
{
  "alertsIngestEndpoint": ".../api/media/alerts",
  "alertMediaUploadUrlEndpoint": ".../api/media/alerts/upload-url",
  "watchlistSnapshotEndpoint": ".../api/watchlist/snapshot",
  "watchlistChangesEndpoint": ".../api/watchlist/changes",
  "topologySnapshotEndpoint": ".../api/topology/snapshot",
  "topologyChangesEndpoint": ".../api/topology/changes",
  "aiRuleMeasurementsIngestEndpoint": ".../api/topology/ai-rule-measurements",
  "forensicsSearchResultsEndpoint": ".../api/forensics/callbacks/search-results"
}
```

The following Topology AI-sync routes currently also exist and must be configured from the approved staging base URL:

```text
GET  /ingest-api/api/topology/ai-sync/association
POST /ingest-api/api/topology/ai-sync/applied
POST /ingest-api/api/topology/ai-sync/readiness
POST /ingest-api/api/topology/calibration-readiness
```

## Part III: Identity and authorization model

N100 needs two separate certificate identities.

| Identity | Used for | Must never be used for |
| --- | --- | --- |
| Connector/device certificate `urn:veyviz:device:<tenant>:<device>` | MQTTS connection and exact-topic subscription | HTTPS snapshot, result, ACK, or callback APIs |
| Service-client certificate `urn:veyviz:service-client:<tenant>:<client>` | HTTPS snapshot/delta reads, ACKs, readiness, evidence, Alerts, measurements, and Forensics callbacks | Broker authentication unless an issued bundle explicitly says so |

The broker ACL must permit the connector to subscribe only to:

```text
tenants/<tenantId>/agents/<connectorAgentId>/ai-notices/<serviceClientId>
```

The service-client purposes needed by this complete integration are:

| Purpose | Permission | Flow |
| --- | --- | --- |
| `topology_sync` | `topology.sync.read` | Topology and Drawing snapshot/delta plus applied ACK |
| `calibration_readiness` | `topology.calibration_readiness.write` | Assignment and camera/rule readiness |
| `ai_rule_measurements_ingest` | measurement ingest permission assigned by the service-client owner | Drawing rule measurements |
| `watchlist_sync` | `watchlist.sync.read` | Watchlist snapshot/delta |
| `alerts_ingest` | `alerts.ingest.write` | Watchlist match evidence and Alert ingest |
| `forensics_callbacks` | `forensics.callbacks.write` | Forensics callbacks |
| `self_cert_rotation` | `service_identity.cert_rotation.execute` | Certificate rotation when self-managed |

Authority comes from the authenticated certificate and current association. A `tenantId`, URL, topic, identity, or association version received in a message cannot grant authority.

## Part IV: Step-by-step implementation

### Step 1: Build tenant-isolated durable storage

Create a separate namespace for each `tenantId + serviceClientId`. Persist at least:

```text
trusted connector identity and exact MQTT topic
current associationVersion and enabled state
Topology cursor and last atomically applied revision
Topology sites, zones, cameras, calibrations, rules, and criteria
Watchlist cursor, people, images, embeddings, and policy
pending Topology applied ACKs
pending Alerts/evidence submissions
Forensics task and callback retry state
last accepted MQTT notice IDs until their expiry
```

Never share a cursor, cache, facebank, retry spool, or certificate across tenants.

### Step 2: Fetch and verify the current Topology association

Using service-client mTLS, call:

```http
GET /ingest-api/api/topology/ai-sync/association
```

Verify that the returned tenant, service client, connector agent, positive `associationVersion`, and `enabled=true` match the trusted configuration. Refuse MQTT apply work while the association is disabled or inconsistent.

An association version is monotonic. Do not silently replace a higher trusted version with a lower value.

### Step 3: Bootstrap authoritative HTTPS state before listening for wakes

On first installation, after losing local durable state, or after a `410 Gone`:

1. fetch the Topology snapshot;
2. validate every site, zone, camera, published calibration, and rule criterion;
3. compile Drawing geometry and criteria into a replacement configuration;
4. atomically swap the replacement Topology/Drawing configuration;
5. persist `nextCursor` only after the swap succeeds;
6. send the Topology applied ACK;
7. fetch and atomically apply the Watchlist snapshot;
8. persist the Watchlist `nextCursor` only after face/image/embedding apply succeeds;
9. start periodic delta polling; and
10. then treat MQTT as the low-latency wake mechanism.

MQTT must never be the only recovery mechanism. A service that starts with no snapshot and waits only for a notice can remain permanently stale.

### Step 4: Connect to MQTT

Use the connector certificate, key, and CA bundle supplied by Veyviz.

```text
Protocol: MQTT over TLS
Port: 8883
Server certificate verification: required
Client certificate authentication: required
Subscription QoS: 1
Published retain flag: false
Maximum accepted notice body: 2048 bytes
Topic: exact assigned topic only
```

Use the broker/client identifier from the issued connector package. Do not derive it from the service-client ID. Do not use wildcard subscriptions.

Recommended client behavior:

1. reconnect with capped exponential backoff and jitter;
2. resubscribe to the exact topic after every connection restoration;
3. immediately poll both durable HTTPS cursors after reconnect;
4. keep the MQTT callback small: validate, deduplicate, enqueue the family, and return;
5. serialize apply work per tenant and family; and
6. coalesce multiple queued wakes because the cursor feed contains the truth.

Correctness must not depend on broker session persistence. Durable HTTPS cursors recover any notice missed while N100 was disconnected.

The Veyviz application contract does not mandate MQTT Clean Start, Session Expiry, Keep Alive, Receive Maximum, or a derived client ID. Use values from the connector package when supplied. Otherwise choose bounded standard client settings and keep them configurable. Regardless of those settings, reconnect must resubscribe and perform HTTPS cursor catch-up.

### Step 5: Validate every MQTT packet before dispatch

The only authorized topic shape is:

```text
tenants/<tenantId>/agents/<connectorAgentId>/ai-notices/<serviceClientId>
```

Current sync notice:

```json
{
  "schemaVersion": "veyviz.ai-wake.v1",
  "noticeId": "unique-safe-id",
  "tenantId": "gated-community",
  "connectorAgentId": "n100-edge",
  "serviceClientId": "n100-local-ai-gated-community",
  "associationVersion": 4,
  "createdAt": "2026-10-14T06:00:00.000Z",
  "expiresAt": "2026-10-14T06:01:00.000Z",
  "kind": "ai.sync.changed",
  "family": "topology"
}
```

Validation order:

1. reject payloads over 2048 bytes;
2. decode strict UTF-8 and parse one JSON object;
3. reject unknown or missing fields;
4. require `schemaVersion=veyviz.ai-wake.v1`;
5. parse the topic and compare all three routing IDs with trusted configuration;
6. compare the same IDs in the body with trusted configuration;
7. require the current association to be enabled;
8. require exact `associationVersion` equality;
9. require `createdAt <= now < expiresAt` and `expiresAt > createdAt`;
10. deduplicate `noticeId` until at least `expiresAt`; and
11. dispatch only a recognized `kind + family` combination.

Do not read a URL, path, command, executable name, credential, cursor, or configuration object from an MQTT notice. Those fields are intentionally absent.

### Step 6: Dispatch the notice

```text
kind=ai.sync.changed, family=topology
    -> enqueue Topology/Drawing delta fetch

kind=ai.sync.changed, family=watchlist
    -> enqueue Watchlist delta fetch

kind=ai.sync.changed, family=observation_configuration
    -> record unsupported-contract telemetry; do not treat it as Topology

kind=ai.jobs.available
    -> record unsupported-current-flow telemetry; do not invent a Forensics claim call

anything else
    -> reject and alert on contract drift
```

The currently installed N100 service dispatches only `family=topology`. The AI team must add a separate `watchlist` branch. Veyviz operations must also prove that the current bridge accepts and publishes the Watchlist family; the bridge can be configured in a Topology-only mode. Never route Watchlist notices through the Topology parser.

### Step 7: Apply Topology and Drawing changes

On the first run, fetch:

```http
GET <topologySnapshotEndpoint>?includeMeasurementConfig=true
```

The response is wrapped in `data` and contains:

```json
{
  "data": {
    "sites": [],
    "zones": [],
    "cameras": [],
    "cameraCalibrations": [],
    "aiRuleCriteria": [],
    "nextCursor": "121"
  }
}
```

The core Topology object shapes are:

```json
{
  "site": {
    "id": "site-1",
    "name": "Main Site",
    "status": "active"
  },
  "zone": {
    "id": "zone-1",
    "floorId": "agent-or-floor-1",
    "siteId": "site-1",
    "name": "Entrance",
    "bounds": { "x": 0, "y": 0, "width": 1, "height": 1 }
  },
  "camera": {
    "id": "registry-camera-1",
    "cameraId": "camera-1",
    "agentId": "n100-edge",
    "siteId": "site-1",
    "zoneId": "zone-1",
    "name": "Entrance Camera",
    "permitted": true,
    "labels": [],
    "lnprEnabled": false,
    "gateControlEnabled": false,
    "enabledAiRuleIntents": ["entry_line", "queue_zone"],
    "streamPolicy": {
      "sdEnabled": true,
      "aiHdEnabled": true,
      "version": 3,
      "updatedAt": "2026-10-14T06:00:00.000Z"
    }
  }
}
```

Optional fields may be absent. Treat IDs as opaque strings. Do not infer `siteId` from a name. `camera.id` is the registry entity ID, while `camera.cameraId` is the camera ID used with its `agentId`.

A calibration payload is a complete published camera-calibration model with:

```text
schemaVersion, id, tenantId, registryId, cameraId, agentId, siteId, zoneId
status, calibrationVersion
frame: sourceFrameId, streamVariant, width, height, rotationDegrees, mirrored,
       optional crop/letterbox, capturedAt, optional frameHash
entranceLines[]
perimeterPolygons[]
ignoreRegions[]
optional detectionGate
optional drawingRuleSet
validationErrors[]
audit timestamps/actors
optional measurementConfigProjection when includeMeasurementConfig=true
```

The exact nested geometry, Drawing rule, compiled measurement, and criteria validators are the machine-readable schemas in `libs/shared/src/domain/camera-calibration.ts` and `libs/shared/src/domain/ai-rule-criteria.ts`. Vendor code should generate or share types from those schemas instead of maintaining a looser handwritten copy.

A delta page is:

```json
{
  "data": {
    "changes": [
      {
        "publicationId": "drawing-publication-12",
        "cursor": "121",
        "eventId": "event-121",
        "type": "topology.cameraCalibration.upsert",
        "entityType": "cameraCalibration",
        "entityId": "calibration-camera-1-v12",
        "occurredAt": "2026-10-14T06:00:00.000Z",
        "schemaVersion": 1,
        "entityVersion": 12,
        "payload": { "status": "published", "calibrationVersion": 12 }
      }
    ],
    "nextCursor": "121"
  }
}
```

The abbreviated `payload` above shows the envelope only. For an upsert, process the complete entity payload returned by the API. A delete carries a `tombstone` instead of a live payload.

Only published calibrations appear. Stream URLs, RTSP credentials, signed media URLs, raw frame bytes, callback settings, and notification policy are deliberately absent.

After bootstrap, fetch:

```http
GET <topologyChangesEndpoint>?after=<durableCursor>&limit=100&includeMeasurementConfig=true
```

Optional `entityTypes` values are `site`, `zone`, `camera`, `cameraCalibration`, and `aiRuleCriteria`. For complete N100 configuration, do not filter unless there is a tested reason.

Change types are upsert/delete events for those entity types, including:

```text
topology.site.upsert/delete
topology.zone.upsert/delete
topology.camera.upsert/delete
topology.cameraCalibration.upsert/delete
topology.aiRuleCriteria.upsert/delete
```

For each page:

1. require strictly ordered cursors;
2. keep all events sharing a `publicationId` in one atomic publication apply;
3. replace complete entity records on upsert;
4. delete derived runtime state on tombstones;
5. resolve camera -> zone -> site references;
6. compile the latest published camera calibration and its active criteria;
7. do not activate a rule whose geometry, criteria revision, or capability is invalid;
8. atomically install the new runtime configuration;
9. persist `nextCursor`; and
10. queue the applied ACK.

If the endpoint returns `410 Gone`, discard the unusable cursor, rebuild from the full snapshot, atomically swap it, and resume. Do not retry an expired cursor forever.

### Step 8: Interpret Drawing configuration

Drawing changes arrive as Topology data:

```text
cameraCalibration
  -> frame transform
  -> entranceLines
  -> perimeterPolygons
  -> ignoreRegions
  -> detectionGate
  -> drawingRuleSet

aiRuleCriteria
  -> enabled state
  -> intent-specific threshold/policy
  -> schedule
  -> severity and contribution settings
  -> criteriaRevisionId and criteriaHash
```

Supported geometry intents currently include:

```text
entry_line
exit_line
passage_line
count_zone
queue_zone
dwell_zone
restricted_zone
lpr_gate
ignore_region
```

N100 must keep the following binding with every compiled rule and emitted measurement:

```text
tenantId
siteId
registryId
cameraId
calibrationVersion
geometryId
ruleId
criteriaRevisionId
criteriaHash
topologyCursor
modelVersion
```

Example behavior:

1. an operator publishes a new queue polygon and threshold;
2. Veyviz emits one or more Topology events and one `family=topology` wake;
3. N100 fetches deltas after its saved cursor;
4. N100 validates and compiles the polygon plus active criteria;
5. N100 atomically swaps camera rule configuration;
6. N100 sends the applied ACK and camera/rule readiness;
7. only then does N100 emit measurements bound to that new revision.

Draft Drawing edits do not appear in AI sync. N100 acts only on published calibration data.

### Step 9: Acknowledge the applied Topology revision

After the configuration is durably and atomically installed, call:

```http
POST /ingest-api/api/topology/ai-sync/applied
Content-Type: application/json
```

```json
{
  "tenantId": "gated-community",
  "connectorAgentId": "n100-edge",
  "serviceClientId": "n100-local-ai-gated-community",
  "associationVersion": 4,
  "family": "topology",
  "revision": "121",
  "cursor": "121",
  "status": "applied"
}
```

If apply fails, send `status=rejected` with a bounded machine-safe `reason`, retain the last known good configuration, and do not advance the durable cursor as successfully applied.

This ACK route currently supports only `family=topology`. Do not post Watchlist ACKs to it.

### Step 10: Report Drawing readiness

After compiling each published camera configuration, post camera/rule readiness to:

```http
POST /ingest-api/api/topology/calibration-readiness
```

Report `ready` only when the exact calibration version, geometry, criteria revision/hash, stream variant, and required model capability are available. Otherwise report `blocked` with bounded error codes. Full ready and blocked examples are in `docs/examples/camera-calibration/`.

The assignment-level route is:

```http
POST /ingest-api/api/topology/ai-sync/readiness
```

It reports connector, MQTT subscription, local relay, AI worker, camera input, applied configuration, result, and evidence readiness. This is operational state; it does not replace the applied ACK.

### Step 11: Emit Drawing measurements and resulting alerts

Post rule measurements to the endpoint bundle's `aiRuleMeasurementsIngestEndpoint`. Bind every result to the exact camera/rule/configuration revision that produced it. Stable event IDs make retries idempotent.

Examples:

```text
queue polygon -> queue_depth measurement
entry line -> directional crossing/count measurement
restricted polygon -> presence/entry measurement
lpr gate -> plate/gate measurement through the applicable LNPR contract
```

Veyviz owns episode creation, alert policy, final severity, notification routing, and customer presentation. N100 reports measured facts and provenance.

### Step 12: Apply Watchlist changes

For `family=watchlist`:

1. read the saved Watchlist cursor;
2. call `<watchlistChangesEndpoint>?after=<cursor>&limit=100`;
3. on first run or `410`, fetch `<watchlistSnapshotEndpoint>`;
4. download short-lived face images immediately;
5. validate the whole person, policy, attachment, and threshold record;
6. build embeddings in a replacement tenant facebank;
7. atomically apply ordered upserts/deletes;
8. persist `nextCursor` only after success; and
9. continue periodic polling even while MQTT is healthy.

The exact Watchlist payloads, match ingest, retry, and UI projection contract appear later in this same document.

### Step 13: Report a Watchlist match

When N100 detects a match:

1. generate a deterministic `alertId`;
2. request a snapshot upload URL;
3. upload snapshot bytes;
4. optionally request and upload an MP4 clip;
5. submit `type=watchlist_match` through Alerts ingest;
6. include the stable Watchlist person ID, score, threshold used, profile revision, and matcher version;
7. retry with the same IDs and object keys on timeout; and
8. treat Veyviz's accepted response as the persistence boundary.

Veyviz then persists the Alert, evaluates current policy/threshold, and projects an eligible match into the Watchlist page. N100 does not separately write to the Watchlist history API.

### Step 14: Process Forensics jobs

Forensics does not wait for or arrive through the MQTT sync topic.

1. expose the registered HTTPS processor endpoint;
2. authenticate the configured Veyviz request, including optional bearer token;
3. require `X-Veyviz-Tenant-Id` to match the body tenant;
4. durably persist `tenantId + searchId + taskId` before returning 2xx;
5. return the same external job ID for duplicate dispatches;
6. fetch the authorized recording and face URLs promptly;
7. send `queued` and `running` callbacks as appropriate;
8. send `done` with results, including an empty array for no match, or `error` with a bounded reason; and
9. retry the identical callback body until Veyviz returns 2xx.

The exact job and callback schemas appear later in this document.

### Step 15: Recover safely after restart or disconnection

On every N100 process start:

1. load trusted identities and current association;
2. load durable Topology and Watchlist cursors;
3. retry pending applied ACKs, Alerts, uploads, and Forensics callbacks;
4. fetch both delta feeds before declaring configuration current;
5. connect and subscribe to the exact MQTT topic;
6. publish current readiness;
7. resume AI processing only for configurations that remain valid; and
8. preserve last known good state if a new apply fails.

### Step 16: Handle transport changes

The current transport selector applies to the Topology synchronization association.

When Veyviz selects `mqtt`:

1. association version advances;
2. MQTT association becomes enabled;
3. N100 must fetch the new association and use the new exact version;
4. notices with an older version are rejected; and
5. HTTPS snapshot/delta remains authoritative.

When Veyviz selects `webhook`:

1. association version advances;
2. MQTT association becomes disabled;
3. old MQTT notices must no longer trigger apply;
4. the saved webhook URL and signing-secret reference must remain valid; and
5. signed webhook delivery must be proved independently.

Do not claim webhook switchback support merely because the UI can select it. The current N100 acceptance proved MQTT operation, but the specific client had no saved webhook configuration to test restoration. That switchback remains an acceptance gap.

## Part V: Complete MQTT state machine

```text
DISABLED
  association disabled or transport=webhook
  -> no MQTT apply work

BOOTSTRAP
  verify association
  -> fetch/apply Topology snapshot
  -> ACK exact cursor
  -> fetch/apply Watchlist snapshot
  -> CONNECTING

CONNECTING
  connector mTLS to broker
  -> subscribe exact topic QoS1
  -> CATCHING_UP

CATCHING_UP
  poll Topology cursor
  -> poll Watchlist cursor
  -> READY

READY
  valid Topology wake -> enqueue Topology fetch/apply/ACK
  valid Watchlist wake -> enqueue Watchlist fetch/apply
  duplicate wake -> coalesce
  disconnect -> reconnect and CATCHING_UP
  association mismatch -> SUSPENDED

SUSPENDED
  stop applying notice-triggered work
  -> fetch current trusted association
  -> BOOTSTRAP, CONNECTING, or DISABLED
```

## Part VI: Required end-to-end examples

### Example A: Drawing update reaches N100

```text
Operator publishes camera drawing v12
-> Veyviz stores calibration/rule criteria
-> Veyviz writes ordered Topology events
-> Veyviz publishes family=topology wake
-> N100 validates exact topic/body/version/expiry
-> N100 GETs Topology changes after cursor 120
-> N100 receives calibration/rule events through cursor 121
-> N100 compiles and atomically activates v12
-> N100 persists cursor 121
-> N100 POSTs applied ACK for topology cursor 121
-> N100 POSTs ready/blocked status per camera/rule
-> N100 measurements include v12 rule provenance
```

### Example B: Watchlist edit reaches N100 and a match returns

```text
Operator edits person threshold/photo
-> Veyviz writes Watchlist upsert
-> Veyviz publishes family=watchlist wake
-> N100 validates and routes to Watchlist handler
-> N100 GETs changes after its Watchlist cursor
-> N100 downloads face image and rebuilds that person's embeddings
-> N100 atomically replaces the profile and saves nextCursor
-> later N100 detects a match
-> N100 uploads evidence and POSTs one deterministic watchlist_match Alert
-> Veyviz rechecks current policy/threshold
-> accepted Alert appears in Alerts
-> durable projection makes it appear in that Watchlist person's history
```

### Example C: Forensics search and result

```text
Operator starts a Forensics search for one Watchlist person
-> Veyviz POSTs one task to the registered N100 processor endpoint
-> N100 durably accepts and returns stable job_id
-> N100 analyzes the supplied authorized recording interval
-> N100 POSTs running callback with optional partial results
-> N100 POSTs done with final results, or done with [] for no match
-> Veyviz validates tenant/person/task, deduplicates, stores, audits, and shows results
```

## Part VII: Implementation completion gates

The AI team must demonstrate all of these from the actual N100 runtime against `veyviz-staging`:

- cold bootstrap with no local cursors;
- genuine Topology wake, HTTPS delta apply, durable restart, and accepted applied ACK;
- published Drawing geometry plus criteria applied and reported ready;
- duplicate, expired, wrong-topic, wrong-tenant, and wrong-association notices rejected safely;
- broker disconnect/reconnect followed by HTTPS catch-up;
- Watchlist create, edit, photo, threshold, disable, and delete applied through MQTT wake plus HTTPS delta;
- one real N100 match visible in Alerts and the correct Watchlist history with evidence;
- one real Forensics request accepted by N100 and final/empty/error callbacks visible in Veyviz;
- restart recovery for pending ACK, Alert, and callback spools;
- strict tenant isolation; and
- webhook switchback only when an actual saved webhook URL and signing reference are preserved and delivery is observed.

Passing broker connection alone is insufficient. Passing one MQTT message proves only the notice path. A family is complete only when the notice, authoritative fetch, durable apply, acknowledgement where defined, result return, and customer-visible outcome all pass.

## Part VIII: Detailed Watchlist and Forensics wire contracts

The remaining sections provide the exact Watchlist and Forensics schemas, payload examples, retry rules, evidence rules, and acceptance matrix.

## 1. Responsibilities

### External AI service owns

- downloading and applying Watchlist profiles;
- downloading face images before their signed URLs expire;
- keeping one isolated facebank and cursor per tenant;
- performing face matching;
- generating stable external alert and result IDs;
- uploading alert evidence before alert ingest;
- processing Forensics jobs;
- retrying safely without creating duplicate business events;
- keeping private keys, certificates, bearer tokens, and signed URLs out of logs.

### Veyviz owns

- tenant and camera authorization;
- Watchlist people, profile revisions, thresholds, enablement, and policy;
- final alert admission, type, severity, recipients, notifications, and suppression;
- storing Alerts and projecting eligible Watchlist matches into Watchlist history;
- creating Forensics searches and task IDs;
- validating, deduplicating, storing, auditing, and presenting Forensics callbacks;
- browser access to Alerts, Watchlist, Forensics, and evidence.

The AI service reports observed facts. It does not choose final customer notification behavior.

## 2. Identity and transport

Two machine identities are involved and must remain separate.

| Use | Identity | Authentication |
| --- | --- | --- |
| Subscribe to MQTT wake notices | Connector/device identity | Broker mTLS and exact-topic ACL |
| Watchlist snapshot and changes | Service-client identity | HTTPS mTLS |
| Alert media upload URL and alert ingest | Service-client identity | HTTPS mTLS |
| Forensics callback to Veyviz | Service-client identity | HTTPS mTLS |
| Veyviz dispatch to the AI processor | Veyviz processor integration | HTTPS, optional configured bearer token, and tenant header |

The HTTPS service-client certificate identity is tenant-bound. Its canonical SAN URI is:

```text
urn:veyviz:service-client:<tenant_id>:<service_client_id>
```

The connector/device certificate is a different identity:

```text
urn:veyviz:device:<tenant_id>:<device_id>
```

Never use the connector certificate for service-client HTTPS calls. Never use a browser cookie, human password, Keycloak administrator credential, or Veyviz internal-service token.

### Required service-client purposes

The service client assigned to the AI runtime must have:

| Purpose | Effective permission | Needed for |
| --- | --- | --- |
| `watchlist_sync` | `watchlist.sync.read` | Watchlist snapshot and delta reads |
| `alerts_ingest` | `alerts.ingest.write` | Evidence upload URLs and Watchlist match alerts |
| `forensics_callbacks` | `forensics.callbacks.write` | Forensics callbacks |
| `self_cert_rotation` | `service_identity.cert_rotation.execute` | Certificate rotation, when the client rotates itself |

The current N100 client already needs the first two for Watchlist. It must be granted `forensics_callbacks` before it can submit Forensics results.

### Current staging hosts

```text
Browser/admin:  https://staging.veyviz.com
Machine HTTPS:  https://ingest-staging.veyviz.com
MQTTS:          mqtt-ingest-staging.veyviz.com:8883
```

Use the CA bundle from onboarding. Verify the server certificate. Do not disable TLS verification.

## 3. Endpoint discovery

Persist the complete onboarding bundle separately for each tenant. Relevant fields are:

```json
{
  "alertsIngestEndpoint": "https://ingest-staging.veyviz.com/ingest-api/api/media/alerts",
  "alertMediaUploadUrlEndpoint": "https://ingest-staging.veyviz.com/ingest-api/api/media/alerts/upload-url",
  "watchlistSnapshotEndpoint": "https://ingest-staging.veyviz.com/ingest-api/api/watchlist/snapshot",
  "watchlistChangesEndpoint": "https://ingest-staging.veyviz.com/ingest-api/api/watchlist/changes",
  "forensicsWebhookEndpoint": "https://ingest-staging.veyviz.com/ingest-api/api/forensics/webhook",
  "forensicsSearchResultsEndpoint": "https://ingest-staging.veyviz.com/ingest-api/api/forensics/callbacks/search-results"
}
```

Prefer `forensicsSearchResultsEndpoint`. `forensicsWebhookEndpoint` remains a compatible alias.

Do not infer endpoints that are missing from the bundle. A missing endpoint or permission is an onboarding/configuration failure.

## 4. Tenant isolation and durable local state

Keep these values separate for every tenant:

- service-client certificate and private key;
- connector certificate and MQTT session;
- endpoint bundle and CA;
- current association version;
- Watchlist cursor;
- Watchlist people, profile versions, images, and embeddings;
- alert retry spool;
- Forensics search/task state;
- logs and metrics.

Minimum local keys:

```text
watchlist person: tenantId + personId
face image:       tenantId + personId + attachmentId
watchlist cursor: tenantId + serviceClientId
alert:            tenantId + alertId
forensics task:   tenantId + searchId + taskId
forensics result: tenantId + searchId + taskId + resultId
```

The tenant is derived from the authenticated certificate at Veyviz. If any body, local configuration, or MQTT notice conflicts with the authenticated tenant, stop processing and report a configuration defect.

## 5. Watchlist change notification over MQTT

MQTT is a wake-up mechanism. It does not contain the Watchlist profile or cursor. HTTPS remains the source of truth.

### Topic

Subscribe to exactly one assigned topic:

```text
tenants/<tenantId>/agents/<connectorAgentId>/ai-notices/<serviceClientId>
```

Current N100 example:

```text
tenants/gated-community/agents/n100-edge/ai-notices/n100-local-ai-gated-community
```

Broker requirements:

```text
Transport: MQTTS
Port:      8883
QoS:       1
Retained:  false
Max body:  2048 bytes
```

### Watchlist wake payload

```json
{
  "schemaVersion": "veyviz.ai-wake.v1",
  "noticeId": "25fe152a-3117-44e6-bca9-2b383cd41cde",
  "tenantId": "gated-community",
  "connectorAgentId": "n100-edge",
  "serviceClientId": "n100-local-ai-gated-community",
  "associationVersion": 4,
  "createdAt": "2026-10-14T06:00:00.000Z",
  "expiresAt": "2026-10-14T06:01:00.000Z",
  "kind": "ai.sync.changed",
  "family": "watchlist"
}
```

All fields are required. Reject the notice when:

- the topic does not exactly match the assigned topic;
- `schemaVersion` or `kind` differs;
- `family` is unsupported;
- tenant, connector, service client, or association version differs from current trusted configuration;
- the association is disabled;
- `createdAt` is in the future;
- `expiresAt` has passed or does not follow `createdAt`;
- JSON is invalid, contains unexpected fields, or exceeds 2048 bytes.

QoS 1 permits duplicates. Deduplicate `noticeId` for the notice lifetime, coalesce repeated wakes, and still use the HTTPS cursor as the durable truth.

### Family dispatch

The same exact topic carries multiple notice families. Dispatch explicitly:

```text
family=topology                  -> topology snapshot/changes handler
family=watchlist                 -> Watchlist snapshot/changes handler
family=observation_configuration -> only when that contract is enabled
```

Never treat an unknown family as Topology. Never read a URL, file path, credential, command, or executable value from the notice.

### Current N100 implementation gap

The installed `veyviz-ai-topology-sync.service` validates only `family=topology` and calls only the Topology APIs. Veyviz already emits `family=watchlist`, but the current N100 handler rejects it. The AI team must add the Watchlist family branch described below.

## 6. Watchlist snapshot contract

### Request

```http
GET <watchlistSnapshotEndpoint>
Accept: application/json
```

Authenticate with the tenant's service-client certificate and key.

### Response

```json
{
  "data": {
    "people": [
      {
        "id": "person-123",
        "name": "John Doe",
        "riskLevel": "high",
        "enabled": true,
        "tags": ["vip-watch"],
        "createdAt": "2026-10-01T09:30:00.000Z",
        "updatedAt": "2026-10-14T05:58:00.000Z",
        "similarityThreshold": 0.82,
        "photoCount": 1,
        "attachments": [
          {
            "id": "face-1",
            "url": "https://signed.example/temporary-face-url",
            "label": "Primary",
            "uploadedAt": "2026-10-01T09:30:00.000Z"
          }
        ],
        "alertPolicy": {
          "enabled": true,
          "alertTypeKey": "watchlist_match",
          "severity": "high"
        }
      }
    ],
    "policy": {
      "key": "watchlist_match",
      "label": "Watchlist match",
      "category": "suspicious",
      "enabled": true,
      "defaultSeverity": "high"
    },
    "nextCursor": "1770789480000-0"
  }
}
```

Important rules:

- `person.id` is the stable identity used in match reports.
- `similarityThreshold` is a number between 0 and 1.
- `enabled=false` means the profile must not produce matches.
- attachment URLs may be short-lived signed URLs. Download immediately and do not persist the URL as permanent identity.
- `availability="unavailable"` with an empty URL means the stored face could not be delivered. Keep the profile visibly unhealthy; do not silently treat it as a person with no photo.
- notification recipients are intentionally redacted from the AI sync payload.
- unknown additive fields must be ignored.

Apply a full snapshot atomically:

1. validate the whole response;
2. download and verify all usable images;
3. build a replacement tenant facebank;
4. record per-profile failures;
5. swap to the new facebank only after the replacement is internally consistent;
6. persist `nextCursor` only after the apply succeeds.

## 7. Watchlist delta contract

### Request

```http
GET <watchlistChangesEndpoint>?after=<url-encoded-cursor>&limit=100
Accept: application/json
```

`after` is opaque. Never increment, parse, or manufacture it. `limit` is optional and must be from 1 through 500.

### Response

```json
{
  "data": {
    "changes": [
      {
        "cursor": "1770789540000-0",
        "eventId": "d6d055b6-9dc4-4a83-8904-c30c8b71a9d1",
        "type": "watchlist.person.upsert",
        "personId": "person-123",
        "occurredAt": "2026-10-14T05:59:00.000Z",
        "schemaVersion": 1,
        "entityVersion": 7,
        "person": {
          "id": "person-123",
          "name": "John Doe",
          "riskLevel": "high",
          "enabled": true,
          "createdAt": "2026-10-01T09:30:00.000Z",
          "updatedAt": "2026-10-14T05:59:00.000Z",
          "similarityThreshold": 0.82,
          "photoCount": 1,
          "attachments": []
        }
      },
      {
        "cursor": "1770789541000-0",
        "eventId": "4ca2eff3-b745-46b2-988b-bdf814dc9a26",
        "type": "watchlist.person.delete",
        "personId": "person-456",
        "occurredAt": "2026-10-14T05:59:01.000Z",
        "schemaVersion": 1,
        "tombstone": { "personId": "person-456" }
      }
    ],
    "nextCursor": "1770789541000-0"
  }
}
```

Supported change types:

| Type | Required action |
| --- | --- |
| `watchlist.person.upsert` | Replace the complete local person/profile record and its embeddings |
| `watchlist.person.delete` | Remove the person, images, embeddings, and cached policy |
| `watchlist.policy.upsert` | Replace the local global Watchlist policy view |

Apply changes in returned order. Treat `eventId` as an idempotency aid and the cursor as the durable ordering position. Persist `nextCursor` only after every returned change is safely applied.

When no changes exist, `changes` is empty and `nextCursor` may equal the supplied cursor.

### Cursor recovery

Veyviz returns `410 Gone` when the cursor is ahead of the stream or older than retained history. On `410`:

1. stop applying deltas;
2. fetch a new full snapshot;
3. atomically rebuild the tenant facebank;
4. save the snapshot's `nextCursor`;
5. resume delta polling.

Do not retry the same invalid cursor indefinitely.

### Polling fallback

MQTT notices can be delayed or lost during disconnects. Poll the delta endpoint periodically even when MQTT is healthy. On reconnect, poll immediately from the durable cursor.

No Watchlist apply-acknowledgement endpoint is currently required. The AI service's durable cursor and operational telemetry are the apply record.

## 8. Reporting a Watchlist match

A Watchlist match is submitted through the Alerts media-ingest contract. Veyviz then projects the accepted match into Watchlist history.

The reliable order is:

```text
request snapshot upload URL
-> upload snapshot bytes
-> optionally request/upload clip
-> submit alert metadata
-> retry the same alertId until accepted
```

### 8.1 Request an evidence upload URL

```http
POST <alertMediaUploadUrlEndpoint>
Content-Type: application/json
```

Snapshot request:

```json
{
  "alertId": "n100.cam-01.track-778.watchlist",
  "kind": "snapshot",
  "contentType": "image/jpeg",
  "fileName": "match.jpg",
  "ttlSeconds": 300
}
```

Clip request:

```json
{
  "alertId": "n100.cam-01.track-778.watchlist",
  "kind": "alertRecording",
  "contentType": "video/mp4",
  "fileName": "match.mp4",
  "ttlSeconds": 300
}
```

Allowed content types are `image/jpeg`, `image/png`, `image/webp`, and `video/mp4`. TTL must be 60 through 900 seconds.

Response:

```json
{
  "bucket": "veyviz-alerts-bucket",
  "objectKey": "tenants/gated-community/alerts/n100.cam-01.track-778.watchlist/snapshot-match.jpg",
  "uploadUrl": "https://storage.example/signed-upload",
  "method": "PUT",
  "expiresAt": 1770789900000,
  "expiresInSeconds": 300,
  "headers": { "Content-Type": "image/jpeg" },
  "alertMedia": {
    "bucket": "veyviz-alerts-bucket",
    "objectKey": "tenants/gated-community/alerts/n100.cam-01.track-778.watchlist/snapshot-match.jpg"
  }
}
```

Upload the raw bytes with `PUT` and exactly the returned `Content-Type`. Do not attach the service-client certificate to the signed object-store URL unless that URL explicitly requires it. Do not log the signed URL.

### 8.2 Submit the alert

```http
POST <alertsIngestEndpoint>
Content-Type: application/json
```

```json
{
  "alertId": "n100.cam-01.track-778.watchlist",
  "type": "watchlist_match",
  "timestamp": 1770789600123,
  "camera": {
    "id": "n100-edge-cam-01",
    "name": "Entrance Camera"
  },
  "floor": {
    "id": "ground-floor",
    "name": "Ground Floor"
  },
  "zone": {
    "id": "main-entry",
    "name": "Main Entry"
  },
  "snapshot": {
    "bucket": "veyviz-alerts-bucket",
    "objectKey": "tenants/gated-community/alerts/n100.cam-01.track-778.watchlist/snapshot-match.jpg",
    "sizeBytes": 42187
  },
  "alertRecording": {
    "bucket": "veyviz-alerts-bucket",
    "objectKey": "tenants/gated-community/alerts/n100.cam-01.track-778.watchlist/clip-match.mp4",
    "sizeBytes": 2841900,
    "durationSeconds": 8.5
  },
  "watchlistPerson": {
    "id": "person-123",
    "name": "John Doe"
  },
  "metadata": {
    "similarity": 0.94,
    "score": 0.94,
    "watchlistThresholdApplied": 0.82,
    "watchlistThresholdSource": "person",
    "profileRevision": 7,
    "matcherVersion": "n100-face-3.4.1",
    "providerTrackId": "track-778",
    "sourceEpoch": "n100-boot-20261014-01"
  }
}
```

Field rules:

| Field | Rule |
| --- | --- |
| `alertId` | Required, stable, maximum 160 characters; only letters, digits, `_`, `.`, `:`, `-` |
| `type` | Use exactly `watchlist_match` |
| `timestamp` | Required Unix epoch milliseconds |
| `camera.id` | Required canonical Veyviz camera/registry ID |
| `floor.id` | Required |
| `zone.id` | Required |
| `snapshot` | Required and must reference the returned allowed bucket/object key |
| `alertRecording` | Optional clip reference |
| `watchlistPerson.id` | Required for projection into the correct Watchlist person |
| `metadata.similarity` or `score` | Number from 0 through 1 |
| `metadata.watchlistThresholdApplied` | Threshold used by the matcher, from 0 through 1 |
| `metadata.watchlistThresholdSource` | `person`, `global`, `vendor`, or `unknown` |
| `metadata.profileRevision` | Non-negative Watchlist profile revision when known |
| `metadata.matcherVersion` | Matcher/model version, maximum 100 characters |

`severity` and `category` may be supplied as AI observations, but Veyviz does not accept them as final policy. Veyviz owns final severity and category.

Veyviz rechecks the current Watchlist threshold. A score below the applicable threshold, a disabled person/policy, a scope miss, or an unresolved threshold can suppress the incident. This prevents stale AI configuration from lowering the current customer threshold.

### Idempotency

Generate `alertId` deterministically from tenant/camera/source epoch/track or event identity. When a request times out, retry with the same `alertId` and the same evidence object keys. Never generate a new ID merely because the HTTP response was lost.

After acceptance:

1. the Alerts page reads the persisted alert;
2. the durable Alerts outbox projects an eligible `watchlist_match` into Watchlist;
3. the Watchlist page reads the match history using the same public `alertId`;
4. evidence links resolve through Veyviz's authenticated media proxy.

## 9. Forensics processor registration

The Veyviz administrator must configure the service client with:

- purpose `forensics_callbacks`;
- an enabled Forensics processor integration;
- the exact HTTPS processor endpoint or an approved processor base URL;
- an allowlisted destination;
- optional outbound bearer-token secret;
- current execution configuration in `live` mode when live processing is intended.

The processor endpoint must use HTTPS, must not contain URL credentials, and must be reachable from Veyviz staging. Redirects are refused.

The current N100 service client is not yet proven to have this purpose and processor configuration. Forensics cannot be declared operational until both are active.

## 10. Veyviz to AI Forensics job contract

Veyviz creates one task per selected Watchlist person and sends one HTTP request per task to the registered processor endpoint.

```http
POST <registered-processor-endpoint>
Content-Type: application/json
Authorization: Bearer <configured-token>   # when configured
X-Veyviz-Tenant-Id: <tenantId>
```

Body:

```json
{
  "searchId": "search-6a474df0",
  "taskId": "task-9849c7e2",
  "tenantId": "gated-community",
  "requestId": "request-2201",
  "callbackUrl": "https://ingest-staging.veyviz.com/ingest-api/api/forensics/callbacks/search-results",
  "source": {
    "type": "recording",
    "recordingId": "recording-20261014-cam01-1000",
    "url": "https://signed.example/temporary-recording-url",
    "cameraId": "n100-edge-cam-01",
    "zoneId": "main-entry",
    "siteId": "gated-community-site",
    "recordingInterval": {
      "from": "2026-10-14T10:00:00.000Z",
      "to": "2026-10-14T11:00:00.000Z",
      "basis": "recordings_owner"
    }
  },
  "person": {
    "personId": "person-123",
    "personName": "John Doe",
    "faceUrl": "https://signed.example/temporary-face-url",
    "faceLabel": "Primary",
    "riskLevel": "high",
    "similarityThreshold": 0.82
  }
}
```

The `source` can also be:

```json
{
  "type": "approvedUrl",
  "url": "https://approved-source.example/video.mp4",
  "label": "Exported clip",
  "cameraId": "n100-edge-cam-01",
  "zoneId": "main-entry",
  "siteId": "gated-community-site"
}
```

Rules:

- validate bearer authentication when it is configured;
- require `X-Veyviz-Tenant-Id` to agree with `tenantId`;
- use `searchId` and `taskId` exactly as received;
- fetch signed recording and face URLs promptly;
- never log signed URLs or bearer tokens;
- process only the supplied person and authorized source;
- treat `recordingInterval` as the authoritative searchable interval;
- do not follow the source URL to a different host through redirects;
- persist the task before acknowledging it.

### Processor acceptance response

Return any 2xx response only after the task is durably accepted. A recommended response is:

```json
{
  "accepted": true,
  "job_id": "n100-job-7712"
}
```

Veyviz recognizes `job_id`, `opId`, or `taskId` in the response as the external processor job ID.

Veyviz currently uses a 15-second request timeout and one retry by default. The AI endpoint must therefore make repeated dispatches idempotent on `tenantId + searchId + taskId`. Return the previously assigned external job ID for a duplicate dispatch.

Veyviz retries transport failures and HTTP 5xx responses. A non-2xx response marks dispatch unsuccessful and may ultimately surface as a failed task.

## 11. AI to Veyviz Forensics callback contract

Send callbacks to the exact `callbackUrl` received in the job. Authenticate with the tenant's service-client mTLS certificate that has `forensics.callbacks.write`.

```http
POST <callbackUrl>
Content-Type: application/json
```

At least one of `taskId`, `opId`, or `job_id` is required. Prefer `taskId` and also send your external `job_id` when available.

### Queued callback

```json
{
  "searchId": "search-6a474df0",
  "taskId": "task-9849c7e2",
  "job_id": "n100-job-7712",
  "status": "queued",
  "text": "Accepted by N100 processor"
}
```

### Running callback with partial results

```json
{
  "searchId": "search-6a474df0",
  "taskId": "task-9849c7e2",
  "job_id": "n100-job-7712",
  "status": "running",
  "results": [
    {
      "id": "n100-result-001",
      "personId": "person-123",
      "personName": "John Doe",
      "confidence": 0.91,
      "capturedAt": "2026-10-14T10:24:18.420Z",
      "cameraId": "n100-edge-cam-01",
      "cameraName": "Entrance Camera",
      "zoneId": "main-entry",
      "siteId": "gated-community-site",
      "frameUrl": "https://evidence.example/frame-001.jpg",
      "snippetUrl": "https://evidence.example/snippet-001.mp4",
      "description": "Candidate match"
    }
  ]
}
```

### Successful final callback

```json
{
  "searchId": "search-6a474df0",
  "taskId": "task-9849c7e2",
  "job_id": "n100-job-7712",
  "status": "done",
  "results": [
    {
      "id": "n100-result-001",
      "personId": "person-123",
      "personName": "John Doe",
      "confidence": 0.91,
      "capturedAt": "2026-10-14T10:24:18.420Z",
      "cameraId": "n100-edge-cam-01",
      "cameraName": "Entrance Camera",
      "zoneId": "main-entry",
      "siteId": "gated-community-site",
      "frameUrl": "https://evidence.example/frame-001.jpg",
      "snippetUrl": "https://evidence.example/snippet-001.mp4",
      "description": "Confirmed candidate"
    }
  ]
}
```

### Successful empty result

An empty search is a successful terminal outcome:

```json
{
  "searchId": "search-6a474df0",
  "taskId": "task-9849c7e2",
  "job_id": "n100-job-7712",
  "status": "done",
  "results": []
}
```

Do not convert “no match” into an error.

### Failed final callback

```json
{
  "searchId": "search-6a474df0",
  "taskId": "task-9849c7e2",
  "job_id": "n100-job-7712",
  "status": "error",
  "error": "recording_decode_failed",
  "text": "The source recording could not be decoded"
}
```

### Result field rules

| Field | Rule |
| --- | --- |
| `id` or `externalId` | Stable result identity; strongly recommended |
| `personId` | Required and must be the task's person |
| `personName` | Recommended; Veyviz can supply the stored name when absent |
| `confidence` | Optional number from 0 through 1 |
| `capturedAt` | ISO-8601 timestamp with offset recommended |
| `cameraId` | Canonical camera ID recommended |
| `frameUrl` | Optional HTTPS image URL |
| `snippetUrl` | Optional HTTPS video URL |
| `recordingUrl` | Optional HTTPS recording URL; accepted as an additive callback field |
| `description` | Optional, maximum 2,000 characters in the owner model |

Callback status is one of:

```text
queued
running
done
error
```

`done` and `error` are terminal for the task. Do not send later `running` updates after a terminal callback.

### Callback correlation and deduplication

Veyviz validates:

- certificate tenant against the search tenant;
- service-client purpose and client principal type;
- `searchId` existence;
- `taskId`/`opId`/`job_id` correlation;
- task person against every result `personId`;
- cancellation state;
- callback/result schema.

Veyviz computes a deterministic callback dedupe key from search, task, status, results, error, text, and raw payload. An identical retry is safe and returns the current public status without applying the callback twice.

The AI service should also maintain its own stable callback event ID and result IDs. Retry the identical body until a 2xx response is received.

### Callback HTTP handling

| Response | AI action |
| --- | --- |
| 2xx | Callback accepted or already applied; stop retrying that exact event |
| 400 | Contract/correlation error; quarantine and alert an operator |
| 401 | Certificate/authentication failure; stop and repair credentials |
| 403 | Missing purpose, wrong principal, tenant policy, or disabled callback mode; stop and repair configuration |
| 404 | Unknown search/task; quarantine instead of creating a replacement search |
| 409 | Task cancelled or state conflict; treat as terminal for that task |
| 429 | Retry with exponential backoff and jitter |
| 5xx / timeout | Retry the identical callback body with exponential backoff and jitter |

Recommended retry schedule: 1s, 2s, 5s, 10s, 30s, then every 60s up to the agreed retention period. Persist retries across process restarts.

## 12. Evidence rules

### Watchlist Alerts

- use the Veyviz upload-URL endpoint;
- upload bytes before alert ingest;
- pass only the returned allowed bucket and object key;
- keep the same object key across retries;
- do not make customer evidence public.

### Forensics

The current callback accepts HTTPS `frameUrl`, `snippetUrl`, and additive `recordingUrl` values. URLs must not contain username/password components. The AI team must agree with Veyviz operations on evidence URL lifetime and reachability before live enablement. A callback that points to a short-lived or AI-private URL may store successfully but later become unreadable in the UI.

The callback model also supports additive evidence metadata, including kind, URL, content type, checksum, captured time, task, result, person, and camera references. Coordinate before relying on fields beyond the public minimum because there is not yet a dedicated external Forensics evidence upload endpoint in the onboarding bundle.

## 13. Required local state machine

### Watchlist sync

```text
NO_SNAPSHOT
  -> fetch snapshot
  -> download faces
  -> atomic apply
  -> READY(cursor)

READY(cursor)
  -> MQTT wake or poll
  -> fetch changes(after=cursor)
  -> ordered idempotent apply
  -> persist nextCursor

410 Gone
  -> discard cursor
  -> rebuild from snapshot
```

### Forensics task

```text
RECEIVED
  -> persist task
  -> return 2xx
  -> QUEUED callback
  -> RUNNING callbacks, optionally with partial results
  -> DONE(results may be empty) or ERROR
```

Persist the last successfully acknowledged callback body or event ID. A process restart must not duplicate results or lose a terminal callback.

## 14. Operational telemetry

Expose per tenant/service client without logging private data:

- MQTT connected state and last reconnect time;
- exact subscribed topic hash or redacted identity;
- current association version;
- last valid Watchlist notice time;
- rejected notice count by reason;
- Watchlist cursor and last successful apply time;
- profile totals: active, disabled, healthy, image unavailable, embedding failed;
- delta lag and snapshot recovery count;
- alert spool depth, oldest retry age, accepted/rejected counts;
- Forensics accepted/running/done/error task counts;
- callback retry depth and oldest callback age;
- certificate expiry time;
- last successful HTTPS mTLS request.

Never expose face images, embeddings, signed URLs, private keys, bearer tokens, or raw certificate material in metrics or logs.

## 15. Acceptance checklist

The AI integration is complete only after these checks pass against `veyviz-staging` from the actual N100 runtime.

### Identity and isolation

- [ ] Correct service-client certificate succeeds.
- [ ] Missing certificate fails.
- [ ] Wrong tenant certificate fails.
- [ ] Missing purpose fails.
- [ ] Connector identity cannot call service-client HTTPS routes.
- [ ] Tenant A data never enters Tenant B facebank, alert spool, or Forensics state.

### Watchlist outbound

- [ ] Initial snapshot creates the expected local facebank.
- [ ] Person create emits `family=watchlist` and N100 applies it.
- [ ] Person photo/threshold/edit is applied as a complete replacement.
- [ ] Disable stops new matches.
- [ ] Delete removes profile and embeddings.
- [ ] Policy update is applied.
- [ ] Duplicate MQTT notice causes no duplicate apply.
- [ ] MQTT disconnect followed by reconnect catches up through HTTPS.
- [ ] Invalid/expired/wrong-association notice is rejected.
- [ ] Old cursor returns 410 and triggers an atomic snapshot rebuild.
- [ ] Signed attachment expiry is handled by re-fetching current data.

### Watchlist inbound

- [ ] Snapshot upload URL is issued and bytes are uploaded.
- [ ] A valid `watchlist_match` appears in Alerts.
- [ ] The same alert appears under the correct Watchlist person's match history.
- [ ] Snapshot preview opens through the Veyviz media proxy.
- [ ] Optional clip opens.
- [ ] Duplicate `alertId` does not create a second alert or match.
- [ ] Below-threshold event is suppressed or classified correctly.
- [ ] Disabled person/policy does not create a customer incident.
- [ ] Wrong tenant/bucket/object key is rejected.

### Forensics

- [ ] Veyviz dispatches one task per selected person to the configured N100 endpoint.
- [ ] Duplicate dispatch returns the same external job ID.
- [ ] Queued and running callbacks update the search.
- [ ] Partial results appear without marking unfinished tasks complete.
- [ ] Final results and evidence appear on the Forensics page.
- [ ] `done` with an empty result array appears as a successful empty search.
- [ ] `error` appears as a truthful failed task.
- [ ] Duplicate callback is accepted once and projected once.
- [ ] Wrong tenant, wrong task, wrong person, and missing purpose are rejected.
- [ ] Cancelled task rejects later result callbacks.
- [ ] Callback retry survives an N100 restart.
- [ ] Audit history contains accepted/projected/rejected callback outcomes.

## 16. Current implementation status

As of 2026-10-14:

| Chain | Platform mechanism | Current N100 runtime |
| --- | --- | --- |
| Topology MQTT wake and HTTPS fetch | Implemented | Installed and operationally proven |
| Watchlist MQTT wake publication | Producer implemented; current bridge-to-broker delivery still needs staging proof | Notice family is not handled by the installed Topology-only agent |
| Watchlist snapshot/delta APIs | Implemented | Client handler still required |
| Watchlist match alert -> Alerts page | Implemented | Actual N100 match ingest still requires staging proof |
| Alert -> Watchlist match projection | Implemented with durable outbox | Actual N100 match chain still requires staging proof |
| Forensics job dispatch | Implemented | N100 processor endpoint/configuration not yet proven |
| Forensics callback/result/audit | Implemented | Current N100 requires purpose/configuration and staging proof |

Do not describe Watchlist or Forensics as operational on N100 until the corresponding acceptance rows above pass.

## 17. Source-of-truth files

These current source files define the contract:

- MQTT notice/topic/validation: `libs/contracts/src/ai-wakeup-v1.ts`
- Topology snapshot/delta public routes: `services/api-gateway/src/api/topology/topology-sync.controller.ts`
- Topology snapshot/delta behavior and cursor recovery: `services/topology/src/services/topology-sync.service.ts`
- Topology/Drawing event types: `services/topology/src/models/topology-sync-event.model.ts`
- Topology applied ACK and assignment readiness routes: `services/api-gateway/src/api/topology/ai-sync.controller.ts`
- Topology applied ACK binding and association validation: `services/api-gateway/src/api/topology/ai-sync.service.ts`
- Drawing/calibration contract: `docs/camera-calibration-api-contract.md`
- Camera/rule readiness examples: `docs/examples/camera-calibration/readiness-ready.json` and `docs/examples/camera-calibration/readiness-blocked.json`
- Topology public TypeScript shapes: `libs/shared/src/types.ts`
- Exact Drawing/calibration schemas: `libs/shared/src/domain/camera-calibration.ts`
- Exact AI rule criteria schemas: `libs/shared/src/domain/ai-rule-criteria.ts`
- Watchlist public routes: `services/api-gateway/src/api/watchlist/watchlist.controller.ts`
- Watchlist snapshot/delta behavior: `services/watchlist/src/services/watchlist.service.ts`
- Watchlist cursor recovery and event types: `services/watchlist/src/services/watchlist.store.ts`
- Watchlist MQTT publication: `services/watchlist/src/services/watchlist-sync-notice.ts`
- Alert media ingest schema: `services/api-gateway/src/dto/media.dto.ts`
- Alert media routes: `services/api-gateway/src/api/media/media.controller.ts`
- Watchlist match projection: `services/alerts/src/workflow/watchlist-match-projection.event.ts`
- Alerts to Watchlist projection: `services/alerts/src/app.service.ts`
- Forensics public routes and callback guard: `services/api-gateway/src/api/forensics/forensics.controller.ts`
- Forensics public DTOs: `services/api-gateway/src/dto/forensics.dto.ts`
- Forensics processor dispatch: `services/forensics/src/services/processor-adapter.service.ts`
- Forensics callback validation and projection: `services/forensics/src/domains/forensics/forensics.service.ts`
- Forensics durable types/read models: `services/forensics/src/services/forensics.types.ts`
- Service-client endpoint bundle: `services/device-identity/src/domain/service-client-lifecycle-owner.service.ts`
- Service-client purpose mapping: `apps/web/lib/service-clients.ts`

Machine-readable schemas and the live onboarding endpoint bundle take precedence over copied examples in this document.
