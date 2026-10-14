# Veyviz External AI Contract: Watchlist and Forensics

> **Scope notice:** This is the focused Watchlist and Forensics appendix. It is not the complete MQTT implementation handoff. Give the AI service team [`n100-ai-service-complete-contract.md`](./n100-ai-service-complete-contract.md), which includes MQTT provisioning, validation, Topology, Drawing, Watchlist, results, Forensics, recovery, and acceptance steps.

**Audience:** N100 / external AI service engineering team  
**Environment:** `veyviz-staging`  
**Contract review date:** 2026-10-14  
**Status:** implementation handoff based on current repository routes and schemas

This guide defines the integration required for an external AI service to:

1. receive Watchlist profile changes from Veyviz;
2. maintain a tenant-scoped local facebank;
3. report Watchlist matches with snapshot and optional clip evidence;
4. receive Forensics search jobs from Veyviz; and
5. return partial, final, empty, or failed Forensics results.

The endpoint bundle issued during service-client onboarding is authoritative. Hostnames and paths shown here describe the current staging contract, but the AI service must use the URLs from its bundle instead of constructing them.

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

The installed `veyviz-ai-topology-sync.service` validates only `family=topology` and calls only the Topology APIs. The Veyviz Watchlist producer builds `family=watchlist` notices, but current bridge-to-broker delivery still needs staging proof because the bridge can be configured in a Topology-only mode. The current N100 handler also rejects Watchlist. Veyviz operations must prove bridge publication, and the AI team must add the Watchlist family branch described below.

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
