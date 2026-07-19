# External Service Ingest Specification

Status: normative integration contract
Version: 2026-04-15

This document is the reusable integration specification for external AI or machine services that push data into or synchronize data with Veyviz Hub.

For the current GKE multitenant operating model, endpoint grounding, cell changes, onboarding, removal, and AI runtime partitioning rules, read this first:

- [GKE AI Service Integration Bible](./gke-ai-service-integration-bible.md)

Use this document as the contract for:

- occupancy ingest
- analytics ingest
- alerts ingest
- recordings ingest
- watchlist snapshot sync
- watchlist delta sync
- topology snapshot sync
- topology delta sync
- signed watchlist webhook delivery
- signed topology webhook delivery
- forensics callbacks
- service-client certificate bootstrap and rotation

Do not use this document as the environment runbook.
For validated production hostnames, buckets, Tailscale endpoints, and test scripts, use:

- [external-service-ingest-guide.md](./external-service-ingest-guide.md)

## 1. Document split

The Veyviz external integration package is intentionally split into two documents:

- this specification
  - environment-agnostic
  - canonical contract
  - request and response shapes
  - delivery, retry, idempotency, and ordering rules
- the runbook
  - environment-specific
  - validated hostnames, buckets, and scripts
  - operator verification steps

If there is ever a conflict:

- this specification wins for contract semantics
- the runbook wins only for the deployed environment values

## 2. Variables and placeholders

The following placeholders are used throughout this specification:

| Placeholder                                              | Meaning                                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `<hub_base_url>`                                         | Public Veyviz Hub base URL, for example `https://hub.example.com`                           |
| `<ingest_bootstrap_base>`                                | Public bootstrap ingress base, usually `<hub_base_url>/ingest-bootstrap`                    |
| `<ingest_api_base>`                                      | Public machine ingest base, usually `<hub_base_url>/ingest-api`                             |
| `<redis_tls_host>`                                       | Private Redis hostname reachable from the external service over approved private networking |
| `<redis_tls_port>`                                       | Private Redis TLS port                                                                      |
| `<tenant_id>`                                            | Tenant id issued by Veyviz                                                                  |
| `<service_client_id>`                                    | Machine client id issued by Veyviz                                                          |
| `<bootstrap_token>`                                      | One-time bootstrap token issued by Veyviz                                                   |
| `<camera_id>` / `<floor_id>` / `<zone_id>` / `<site_id>` | Canonical Veyviz topology ids                                                               |
| `<bucket>` / `<object_key>`                              | Object storage location already containing the referenced media                             |

## 3. Supported integration interfaces

### 3.1 Redis over private networking

Use private Redis stream publishing for:

- occupancy
- analytics perimeter
- analytics footfall

Security model:

- approved private network path only, such as Tailscale, VPN, or VPC peering
- Redis TLS
- dedicated Redis ACL writer user

Redis is not the public internet contract.

### 3.2 Public mTLS machine ingress

Use mTLS ingress for:

- service-client certificate bootstrap
- service-client certificate rotation
- alerts ingest
- recordings ingest
- watchlist snapshot sync
- watchlist delta sync
- topology snapshot sync
- topology delta sync
- forensics callbacks

Security model:

- TLS at the public edge
- verified client certificate
- service-client identity derived from certificate
- per-client permissions enforced in Hub

## 4. Authentication and identity model

### 4.1 Redis writers

Redis writers authenticate with Redis-native credentials, not Keycloak bearer tokens.

Required onboarding inputs:

- private Redis hostname and port
- Redis ACL username
- Redis ACL password
- Redis CA certificate

### 4.2 mTLS service clients

External machine writers authenticate with a Hub-issued client certificate.

Certificate lifecycle:

1. Veyviz admin issues a one-time bootstrap token.
2. External service generates a private key and CSR locally.
3. External service exchanges the bootstrap token and CSR for a client certificate.
4. External service uses that certificate for all `ingest-api` requests.
5. External service rotates the certificate through the rotate-cert endpoint before expiry.

Expected certificate identity:

- SAN URI: `urn:veyviz:service-client:<tenant_id>:<service_client_id>`
- subject CN fallback: `<service_client_id>`

## 5. Storage authority model for alerts and recordings

This is the canonical rule:

- alerts and recordings ingest payloads reference media that already exists in object storage
- the ingest call persists metadata and object pointers
- the ingest call does not upload the binary file itself

Current product capability:

- the product accepts `bucket` and `objectKey`
- `publicUrl` is legacy/compatibility metadata only and is not the production browser-read contract
- alert media can use `POST <ingest_api_base>/api/media/alerts/upload-url` to request a short-lived signed upload URL before alert ingest
- recording media can use `POST <ingest_api_base>/api/media/recordings/upload-url` to request a short-lived signed upload URL before recording ingest

Supported alert-media and recording-media sequence:

```text
AI asks Veyviz for upload URL
Veyviz returns short-lived upload URL
AI uploads image/video before expiry
AI posts alert or recording with bucket/objectKey
Dashboard asks Veyviz for alert or recording
Veyviz streams private media through authenticated proxy routes
UI shows preview/playback through the authenticated media proxy
```

Alert signed upload URL request:

```http
POST <ingest_api_base>/api/media/alerts/upload-url
```

```json
{
  "alertId": "vendor-alert-0001",
  "kind": "snapshot",
  "contentType": "image/jpeg",
  "fileName": "snapshot.jpg",
  "ttlSeconds": 300
}
```

Response:

```json
{
  "bucket": "vevyiz-tenants-alerts",
  "objectKey": "tenants/kgf-studio/alerts/vendor-alert-0001/snapshot.jpg",
  "uploadUrl": "<short-lived signed upload URL>",
  "method": "PUT",
  "expiresAt": 1780000900000,
  "expiresInSeconds": 300,
  "headers": {
    "Content-Type": "image/jpeg"
  },
  "alertMedia": {
    "bucket": "vevyiz-tenants-alerts",
    "objectKey": "tenants/kgf-studio/alerts/vendor-alert-0001/snapshot.jpg"
  }
}
```

Recording signed upload URL request:

```http
POST <ingest_api_base>/api/media/recordings/upload-url
```

```json
{
  "recordingId": "vendor-recording-0001",
  "camera": {
    "id": "cam-01"
  },
  "floor": {
    "id": "pukalakkatt-builders-edappally"
  },
  "contentType": "video/mp4",
  "fileName": "clip.mp4",
  "ttlSeconds": 300
}
```

Response:

```json
{
  "bucket": "vevyiz-tenants-recordings",
  "objectKey": "tenants/pukalakkatt-builders/recordings/pukalakkatt-builders-edappally-stairs-cam-01/vendor-recording-0001/clip.mp4",
  "uploadUrl": "<short-lived signed upload URL>",
  "method": "PUT",
  "expiresAt": 1780000900000,
  "expiresInSeconds": 300,
  "headers": {
    "Content-Type": "video/mp4"
  },
  "recordingMedia": {
    "bucket": "vevyiz-tenants-recordings",
    "objectKey": "tenants/pukalakkatt-builders/recordings/pukalakkatt-builders-edappally-stairs-cam-01/vendor-recording-0001/clip.mp4"
  }
}
```

Upload rule:

- use `PUT`
- send raw bytes, not multipart form data
- include the exact `Content-Type` header returned by Veyviz
- upload before expiry
- post the returned `bucket` and `objectKey` in the recording payload
- the tenant prefix in `objectKey` comes from the authenticated service-client tenant, not from request body text
- never reuse a KGF upload URL or object key for Pukalakkatt, or the reverse

Also supported:

```text
AI uploads image/video to the approved private object-store location first
AI posts alert with bucket/objectKey
Dashboard asks Veyviz for alert
Veyviz streams private media through authenticated proxy routes
UI shows preview through the authenticated media proxy
```

That means onboarding must choose one of these authority models:

### 5.1 Supported and validated

Direct write access to a Veyviz-managed bucket or prefix.

Examples:

- provider-scoped service account
- workload identity
- equivalent scoped object writer credential

This was the validated rollout path.

### 5.2 Supported

A separate staging workflow uploads the object first, then the external service submits ingest metadata referencing that object.

### 5.3 Not currently provided by the product

- raw multipart media upload in the ingest call

If your deployment requires upload authority without direct bucket write credentials, that needs a separate upload service or a future product enhancement.

Operational consequence:

- if the external runtime does not have media upload authority and no staging workflow exists, alerts and recordings integration is not actually ready, even if the API client code is complete

## 6. Canonical topology rules

These ids must be canonical Veyviz ids, not display labels:

- `camera.id`
- `floor.id`
- `zone.id`
- `siteId` where applicable

For alert and recording ingest, the preferred `camera.id` is `topology.cameras[].id` from the topology snapshot. During migration, Veyviz also accepts `camera.id = topology.cameras[].cameraId` only when `floor.id = topology.cameras[].agentId` is present in the same payload.

Authoritative rule: the preferred `camera.id` is `topology.cameras[].id`; short `camera.id`/`cameraId` fallback is accepted only when `floor.id` equals `agentId` in the same payload. Wrong-tenant camera ids are denied.

Example:

```text
tenant from service-client identity: kgf-studio
camera.id from vendor payload: cam-03
floor.id from vendor payload: full-screen-cinemas-ground
Veyviz topology match: full-screen-cinemas-ground-cam-03
```

If the external service sends non-canonical ids:

- alerts and recordings can be rejected
- occupancy and analytics can be dropped or mapped incorrectly
- forensics callback results can become unreadable or invisible in the product

### 6.1 Stream identifier mapping

The product has one real stream identity model:

- `tenant_id`
- `agent_id`
- `camera_id`

Stream and analytics payloads must include `tenant_id`, `agent_id`, and `camera_id`.

Backward-compatible aliases are still accepted during migration:

| Stream family | Canonical field | Accepted legacy aliases |
| ------------- | --------------- | ----------------------- |
| occupancy     | `camera_id`     | `cam_index`, `cam_id`   |
| analytics     | `camera_id`     | `cam_id`, `cam_index`   |

Rules:

- use the same actual camera value regardless of field name, for example `Gate-cam-01`
- the payload `tenant_id`, stream tenant, and registered publisher tenant must match
- missing `tenant_id`, `agent_id`, or `camera_id` is a contract failure, even when a legacy alias can be temporarily parsed

## 7. Service-client bootstrap contract

### 7.1 Admin control-plane precondition

Bootstrap tokens are issued by Veyviz admin automation or by an authorized admin user.
External vendors usually consume the token; they do not issue it.

Admin control-plane route:

```text
POST <hub_base_url>/web-api/service-clients/bootstrap-token
```

Admin request:

```json
{
  "clientId": "<service_client_id>",
  "ttlMinutes": 10
}
```

Admin success response:

```json
{
  "data": {
    "clientId": "<service_client_id>",
    "tenantId": "<tenant_id>",
    "bootstrapToken": "<bootstrap_token>",
    "expiresAt": "2026-04-13T10:15:00.000Z",
    "ttlMinutes": 10,
    "purpose": "first-cert",
    "caCertificatePem": "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n",
    "caCertificateFingerprint": "sha256:...",
    "caIssuer": "CN=Veyviz Service Client CA",
    "bootstrapEndpoint": "<ingest_bootstrap_base>/api/service-clients/bootstrap-cert",
    "rotateEndpoint": "<ingest_api_base>/api/service-clients/rotate-cert",
    "alertsIngestEndpoint": "<ingest_api_base>/api/media/alerts",
    "alertMediaUploadUrlEndpoint": "<ingest_api_base>/api/media/alerts/upload-url",
    "recordingsIngestEndpoint": "<ingest_api_base>/api/media/recordings",
    "watchlistSnapshotEndpoint": "<ingest_api_base>/api/watchlist/snapshot",
    "watchlistChangesEndpoint": "<ingest_api_base>/api/watchlist/changes",
    "topologySnapshotEndpoint": "<ingest_api_base>/api/topology/snapshot",
    "topologyChangesEndpoint": "<ingest_api_base>/api/topology/changes",
    "aiRuleMeasurementsIngestEndpoint": "<ingest_api_base>/api/topology/ai-rule-measurements",
    "forensicsWebhookEndpoint": "<ingest_api_base>/api/forensics/webhook",
    "forensicsSearchResultsEndpoint": "<ingest_api_base>/api/forensics/callbacks/search-results"
  }
}
```

AI rule measurement callbacks use the advertised `aiRuleMeasurementsIngestEndpoint`.
The production canary for this contract is:

```text
E2E_PROD_MUTATION_TESTS=1 pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-ai-rule-measurements-ingest.spec.ts --project=chromium
```

The canary creates temporary Queue, Dwell, Restricted, and LPR rules, sends
readiness plus measurement callbacks through a scoped service-client
certificate, and verifies Analytics, Alerts, and LNPR product readbacks. It is
still a Hub-side canary; final vendor acceptance requires the real external AI
runtime to send the same contract from its own environment.

### 7.2 Bootstrap certificate exchange

Route:

```text
POST <ingest_bootstrap_base>/api/service-clients/bootstrap-cert
```

Request:

```json
{
  "clientId": "<service_client_id>",
  "bootstrapToken": "<bootstrap_token>",
  "csr": "-----BEGIN CERTIFICATE REQUEST-----\n...\n-----END CERTIFICATE REQUEST-----\n"
}
```

Success response:

```json
{
  "data": {
    "clientId": "<service_client_id>",
    "tenantId": "<tenant_id>",
    "serial": "7d7f7e0d...",
    "issuer": "CN=Veyviz Service Client CA",
    "validFrom": "2026-04-13T10:16:00.000Z",
    "validTo": "2026-07-12T10:16:00.000Z",
    "fingerprint": "sha256:...",
    "csrFingerprint": "sha256:...",
    "publicKeyFingerprint": "sha256:...",
    "certificatePem": "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n",
    "certificateChainPem": ["-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n"],
    "caCertificatePem": "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n",
    "caCertificateFingerprint": "sha256:...",
    "caIssuer": "CN=Veyviz Service Client CA"
  }
}
```

Rules:

- bootstrap tokens are single-use
- bootstrap tokens are short-lived
- the server remains authoritative for tenant binding

### 7.3 Rotate certificate

Route:

```text
POST <ingest_api_base>/api/service-clients/rotate-cert
```

Request:

```json
{
  "clientId": "<service_client_id>",
  "csr": "-----BEGIN CERTIFICATE REQUEST-----\n...\n-----END CERTIFICATE REQUEST-----\n"
}
```

Success response:

```json
{
  "data": {
    "clientId": "<service_client_id>",
    "serial": "97c1dfd9...",
    "issuer": "CN=Veyviz Service Client CA",
    "validFrom": "2026-04-13T11:00:00.000Z",
    "validTo": "2026-07-12T11:00:00.000Z",
    "fingerprint": "sha256:...",
    "csrFingerprint": "sha256:...",
    "publicKeyFingerprint": "sha256:...",
    "revokedAt": null,
    "certificatePem": "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n",
    "certificateChainPem": ["-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n"]
  }
}
```

### 7.4 Watchlist sync read contract

Routes:

```text
GET <ingest_api_base>/api/watchlist/snapshot
GET <ingest_api_base>/api/watchlist/changes?after=<cursor>&limit=<n>
```

Authorization:

- verified service-client certificate
- `watchlist.sync.read`

Snapshot success response:

```json
{
  "data": {
    "people": [
      {
        "id": "<watchlist_person_id>",
        "name": "Person Of Interest",
        "riskLevel": "high",
        "enabled": true,
        "tags": ["vip", "monitor"],
        "createdAt": "2026-04-13T10:31:08.745Z",
        "updatedAt": "2026-04-13T10:31:09.268Z",
        "lastSeenAt": "2026-04-13T11:05:10.000Z",
        "notes": "Optional notes",
        "similarityThreshold": 0.61,
        "photoCount": 1,
        "attachments": [
          {
            "id": "<attachment_id>",
            "url": "<redacted_signed_media_url>",
            "label": "face-1",
            "uploadedAt": "2026-04-13T10:31:08.745Z",
            "uploadedBy": "inventory",
            "storage": {
              "provider": "gcs",
              "bucket": "veyviz-watchlist-bucket",
              "objectKey": "tenant/demo/watchlist/<watchlist_person_id>/face-1.jpg",
              "uri": "gs://veyviz-watchlist-bucket/tenant/demo/watchlist/<watchlist_person_id>/face-1.jpg"
            },
            "meta": {
              "storageKey": "tenant/demo/watchlist/<watchlist_person_id>/face-1.jpg",
              "storageBucket": "veyviz-watchlist-bucket"
            }
          }
        ]
      }
    ],
    "nextCursor": "1776076242649-0"
  }
}
```

Delta success response:

```json
{
  "data": {
    "changes": [
      {
        "cursor": "1776076268745-0",
        "eventId": "<event_uuid>",
        "schemaVersion": 1,
        "type": "watchlist.person.upsert",
        "personId": "<watchlist_person_id>",
        "occurredAt": "2026-04-13T10:31:08.745Z",
        "person": {
          "id": "<watchlist_person_id>",
          "name": "Person Of Interest",
          "riskLevel": "high",
          "enabled": true,
          "createdAt": "2026-04-13T10:31:08.745Z",
          "updatedAt": "2026-04-13T10:31:08.745Z",
          "similarityThreshold": 0.46,
          "photoCount": 1,
          "attachments": [
            {
              "id": "<attachment_id>",
              "url": "<redacted_signed_media_url>",
              "uploadedAt": "2026-04-13T10:31:08.745Z",
              "storage": {
                "provider": "gcs",
                "bucket": "veyviz-watchlist-bucket",
                "objectKey": "tenant/demo/watchlist/<watchlist_person_id>/face-1.jpg",
                "uri": "gs://veyviz-watchlist-bucket/tenant/demo/watchlist/<watchlist_person_id>/face-1.jpg"
              }
            }
          ]
        }
      },
      {
        "cursor": "1776076269821-0",
        "eventId": "<event_uuid>",
        "schemaVersion": 1,
        "type": "watchlist.person.delete",
        "personId": "<watchlist_person_id>",
        "occurredAt": "2026-04-13T10:31:09.820Z",
        "tombstone": {
          "personId": "<watchlist_person_id>"
        }
      }
    ],
    "nextCursor": "1776076269821-0"
  }
}
```

Rules:

- `nextCursor` is opaque; callers must persist it exactly as returned
- watchlist change events now include `schemaVersion`
- an optional `entityVersion` can be added to watchlist changes when present in the backing domain
- deleted people are emitted as tombstones, not silent removals
- disabled people remain in the snapshot and delta feed with `enabled=false`
- attachment `storage` is the durable image source for AI facebank sync; consumers should read the Hub-owned `gcs` bucket/object using their service account
- Hub ignores client-supplied GCS bucket/object values unless they match the tenant/person watchlist object prefix
- attachment URLs may be signed HTTPS read URLs for convenience and UI display, but consumers must not treat those URLs as the durable source of truth
- `GET /api/watchlist/changes` can return `410 Gone` when the requested cursor is older than retained Redis stream history; callers must recover with a fresh snapshot and resume delta reads from the returned `nextCursor`
- consumers should treat watchlist sync as a stateful local replica problem:
  - maintain durable cursor storage
  - rebuild or refresh the local facebank from snapshot plus delta
  - treat webhook delivery as a wake-up signal, not as the source of truth

### 7.5 Topology sync read contract

Routes:

```text
GET <ingest_api_base>/api/topology/snapshot
GET <ingest_api_base>/api/topology/changes?after=<cursor>&limit=<n>&entityTypes=site,zone,camera,cameraCalibration
```

Authorization:

- verified service-client certificate
- `topology.sync.read`

Snapshot success response:

```json
{
  "data": {
    "sites": [
      {
        "id": "<site_id>",
        "name": "Full Screen Cinemas"
      }
    ],
    "zones": [
      {
        "id": "<zone_id>",
        "floorId": "<floor_id>",
        "siteId": "<site_id>",
        "name": "Entrance",
        "bounds": {
          "type": "Polygon",
          "coordinates": [
            [
              [77.0, 28.0],
              [77.1, 28.0],
              [77.1, 28.1],
              [77.0, 28.1],
              [77.0, 28.0]
            ]
          ]
        }
      }
    ],
    "cameras": [
      {
        "id": "<canonical_topology_camera_id>",
        "cameraId": "<camera_id>",
        "agentId": "<agent_id>",
        "siteId": "<site_id>",
        "zoneId": "<zone_id>",
        "name": "Gate Cam 01",
        "permitted": true,
        "labels": ["entry"],
        "lnprEnabled": false,
        "gateControlEnabled": false,
        "lprFlowRole": "none",
        "streamPolicy": {
          "sdEnabled": true,
          "aiHdEnabled": false,
          "version": 7
        }
      }
    ],
    "cameraCalibrations": [
      {
        "id": "<canonical_topology_camera_id>:calibration:v1",
        "tenantId": "<tenant_id>",
        "registryId": "<canonical_topology_camera_id>",
        "cameraId": "<camera_id>",
        "agentId": "<agent_id>",
        "siteId": "<site_id>",
        "zoneId": "<zone_id>",
        "status": "published",
        "calibrationVersion": 1,
        "schemaVersion": "1",
        "frame": {
          "streamVariant": "hd_ai",
          "width": 1920,
          "height": 1080,
          "rotationDegrees": 0,
          "mirrored": false,
          "capturedAt": "2026-04-27T10:35:00.000Z",
          "frameHash": "sha256:<hash>"
        },
        "entranceLines": [],
        "perimeterPolygons": [],
        "ignoreRegions": [],
        "validationErrors": [],
        "audit": {
          "createdAt": "2026-04-27T10:37:00.000Z",
          "updatedAt": "2026-04-27T10:37:00.000Z",
          "publishedAt": "2026-04-27T10:37:00.000Z"
        }
      }
    ],
    "nextCursor": "1842"
  }
}
```

Delta success response:

```json
{
  "data": {
    "changes": [
      {
        "cursor": "1841",
        "eventId": "<event_uuid>",
        "schemaVersion": 1,
        "type": "topology.camera.upsert",
        "entityType": "camera",
        "entityId": "<canonical_topology_camera_id>",
        "occurredAt": "2026-04-15T12:30:00.000Z",
        "entityVersion": 7,
        "payload": {
          "id": "<canonical_topology_camera_id>",
          "cameraId": "<camera_id>",
          "agentId": "<agent_id>",
          "siteId": "<site_id>",
          "zoneId": "<zone_id>",
          "name": "Gate Cam 01",
          "permitted": true,
          "labels": ["entry"],
          "lnprEnabled": false,
          "gateControlEnabled": false,
          "lprFlowRole": "none",
          "streamPolicy": {
            "sdEnabled": true,
            "aiHdEnabled": false,
            "version": 7
          }
        }
      },
      {
        "cursor": "1842",
        "eventId": "<event_uuid>",
        "schemaVersion": 1,
        "type": "topology.cameraCalibration.upsert",
        "entityType": "cameraCalibration",
        "entityId": "<canonical_topology_camera_id>:calibration:v1",
        "occurredAt": "2026-04-15T12:31:00.000Z",
        "entityVersion": 1,
        "payload": {
          "id": "<canonical_topology_camera_id>:calibration:v1",
          "registryId": "<canonical_topology_camera_id>",
          "cameraId": "<camera_id>",
          "status": "published",
          "calibrationVersion": 1
        }
      },
      {
        "cursor": "1843",
        "eventId": "<event_uuid>",
        "schemaVersion": 1,
        "type": "topology.cameraCalibration.delete",
        "entityType": "cameraCalibration",
        "entityId": "<canonical_topology_camera_id>:calibration:v1",
        "occurredAt": "2026-04-15T12:32:00.000Z",
        "entityVersion": 1,
        "tombstone": {
          "id": "<canonical_topology_camera_id>:calibration:v1",
          "registryId": "<canonical_topology_camera_id>",
          "cameraId": "<camera_id>",
          "calibrationVersion": 1,
          "status": "deleted"
        }
      },
      {
        "cursor": "1844",
        "eventId": "<event_uuid>",
        "schemaVersion": 1,
        "type": "topology.camera.delete",
        "entityType": "camera",
        "entityId": "<canonical_topology_camera_id>",
        "occurredAt": "2026-04-15T12:31:00.000Z",
        "tombstone": {
          "id": "<canonical_topology_camera_id>"
        }
      }
    ],
    "nextCursor": "1844"
  }
}
```

Rules:

- topology cursors are tenant-scoped monotonic sequence values represented as strings
- `entityTypes` is optional and accepts `site`, `zone`, `camera`, and `cameraCalibration`
- topology snapshot and delta payloads expose only external sync fields, not raw Mongo documents, internal-only metadata, or secrets
- topology sync responses do not include raw RTSP credentials, signed stream URLs, frame image bytes, or internal processor runtime state
- consumers must treat webhook delivery as a wake-up signal and still use snapshot plus delta pull for full recovery
- consumers should treat topology sync as a stateful local replica problem:
  - maintain durable cursor storage
  - keep a local topology cache updated from snapshot plus delta
  - use webhook delivery only to reduce polling latency

Calibration readiness proof is written separately after the AI service has
loaded a published camera calibration:

```text
POST <ingest_api_base>/api/topology/calibration-readiness
```

Authorization:

- verified service-client certificate
- `topology.calibration_readiness.write`

Advanced rules should be reported in `ruleReadiness[]` with `ruleId`, `geometryId`, `intent`, `status`, `criteriaRevisionId`, `criteriaHash`, and the supported metric kinds. Do not include raw frames, signed media URLs, callback URLs, or credentials.

Calibration readiness and AI-rule measurement events must include `tenantId`, `siteId`, `agentId`, `registryId`, `cameraId`, `calibrationVersion`, and the relevant `geometryId`/`ruleId` identifiers. The `registryId` is the canonical topology camera id, for example `full-screen-cinemas-ground-cam-03`; `cameraId` remains the short camera id, for example `cam-03`; `agentId` must equal the selected topology camera's agent/floor id. Veyviz rejects missing or mismatched agent context instead of guessing a camera across tenants or floors.

For `intent=lpr_gate`, an HTTP success means the recognition was accepted and materialized by the native LPR authority. Analytics may retain a summarized projection, but it is not the visit-session write authority. A native LPR rejection or `materialized=false` is returned as a failed ingest and must be retried with the same stable `eventId`.

Ready and blocked examples:

- `docs/examples/camera-calibration/readiness-ready.json`
- `docs/examples/camera-calibration/readiness-blocked.json`

### 7.6 Signed domain webhook delivery

Purpose:

- low-latency notification of watchlist or topology changes in addition to snapshot and delta pull

Events:

- `watchlist.person.upsert`
- `watchlist.person.delete`
- `topology.site.upsert`
- `topology.site.delete`
- `topology.zone.upsert`
- `topology.zone.delete`
- `topology.camera.upsert`
- `topology.camera.delete`
- `topology.cameraCalibration.upsert`
- `topology.cameraCalibration.delete`

Delivery headers:

- `X-Veyviz-Event-Id`
- `X-Veyviz-Event-Type`
- `X-Veyviz-Timestamp`
- `X-Veyviz-Signature`
- `X-Veyviz-Replay-Window-Seconds`
- `X-Veyviz-Domain`
- `X-Veyviz-Cursor`

Rules:

- webhook delivery is HTTPS only
- webhook destinations must be allowlisted by Veyviz operations
- callback URLs can use an internal GCP address or an external hostname only when the dispatcher can reach them over HTTPS and the presented server certificate chains to a trusted CA bundle available in the dispatcher runtime
- signatures are computed as HMAC-SHA256 over `eventId + "." + timestamp + "." + requestBody` using the configured signing secret reference
- the webhook request body is the exact change-event body returned by the matching `/changes` route
- a `2xx` response means the event was accepted and the per-subscription cursor may advance
- retries use exponential backoff for retryable failures such as timeout, network error, `408`, `429`, or `5xx`
- unchanged validation-style `4xx` responses are treated as non-retryable
- delivery ordering is preserved per subscription and per domain, but not across domains
- webhook push is a latency optimization, not a replacement for snapshot plus delta recovery
- canonical admin routes for subscription management are:
  - `GET <hub_base_url>/web-api/integrations/<service_client_id>/watchlist`
  - `PUT <hub_base_url>/web-api/integrations/<service_client_id>/watchlist`
  - `GET <hub_base_url>/web-api/integrations/<service_client_id>/topology`
  - `PUT <hub_base_url>/web-api/integrations/<service_client_id>/topology`
- compatibility aliases remain available at:
  - `GET|PUT <hub_base_url>/web-api/service-clients/<service_client_id>/watchlist-sync`
  - `GET|PUT <hub_base_url>/web-api/service-clients/<service_client_id>/topology-sync`
- any older wording that describes a different watchlist or topology distribution path should be treated as legacy or alternate architecture, not the current production contract

## 8. Occupancy ingest contract

Detailed field semantics live in:

- [ai-service-occupancy-redis-contract.md](./ai-service-occupancy-redis-contract.md)

Canonical write:

```text
XADD img:stream MAXLEN ~ <stream_maxlen> * meta '<json>'
```

Required JSON shape:

```json
{
  "kind": "occupancy",
  "tenant_id": "<tenant_id>",
  "agent_id": "floor-or-agent-id",
  "camera_id": "camera-alias",
  "people_count": 4,
  "video_ts_ms": 1770000000000,
  "zone_id": "optional-zone-id",
  "zones_now": "optional-zone-name",
  "overcrowd": false
}
```

Redis wire result:

```text
1776018295264-0
```

If a helper library returns `{"entryId":"1776018295264-0"}`, that is a client-side wrapper around the Redis `XADD` result, not the Redis wire contract itself.

Operational meaning:

- treat occupancy as latest-state data
- publish on change plus heartbeat
- do not treat the stream as an immutable event ledger
- `cam_source` is a compatibility alias for `agent_id`
- `cam_index` and `cam_id` remain accepted as compatibility aliases for `camera_id`
- `zoneId` is derived from `zone_id`, or falls back to `zones_now`
- `zoneName` is derived from `zones_now`
- keep a long-lived Redis TLS connection open instead of reconnecting per event
- for higher-frequency publishers, pipeline multiple `XADD` commands on the same connection
- legacy `cam_index` and `cam_id` are still accepted for backward compatibility

## 9. Analytics ingest contract

Detailed field semantics live in:

- [ai-service-redis-contract.md](./ai-service-redis-contract.md)

Calibration-correlated canary examples:

- `docs/examples/camera-calibration/footfall-with-calibration-correlation.json`
- `docs/examples/camera-calibration/perimeter-with-calibration-correlation.json`

### 9.1 Perimeter

Canonical write:

```text
XADD analytics:perimeter MAXLEN ~ <stream_maxlen> * meta '<json>'
```

Request:

```json
{
  "kind": "perimeter_data",
  "tenant_id": "<tenant_id>",
  "camera_id": "camera-id",
  "agent_id": "agent-id",
  "zone_id": "optional-zone-id",
  "zone_name": "optional-zone-name",
  "ts": 1770000000000,
  "data": [
    {
      "perimeter_id": 1,
      "name": "Entrance Perimeter",
      "occupancy": 11,
      "is_mall_entry": true
    }
  ]
}
```

### 9.2 Footfall

Canonical write:

```text
XADD analytics:footfall MAXLEN ~ <stream_maxlen> * meta '<json>'
```

Request:

```json
{
  "kind": "footfall_data",
  "tenant_id": "<tenant_id>",
  "camera_id": "camera-id",
  "agent_id": "agent-id",
  "zone_id": "optional-zone-id",
  "zone_name": "optional-zone-name",
  "ts": 1770000000000,
  "data": [
    {
      "line_entrance_id": 1,
      "name": "Main Entrance",
      "in": 15,
      "out": 4,
      "is_mall_entry": true
    }
  ]
}
```

Redis wire result:

```text
1776018295265-0
```

If a helper library returns `{"entryId":"1776018295265-0"}`, that is a client-side wrapper around the Redis `XADD` result, not the Redis wire contract itself.

Operational meaning:

- `camera_id` is now the canonical field for analytics writes
- legacy `cam_id` and `cam_index` remain accepted during migration
- `tenant_id` is recommended and should be sent whenever cross-tenant ambiguity is possible

## 10. Alerts ingest contract

Route:

```text
POST <ingest_api_base>/api/media/alerts
```

Request:

```json
{
  "alertId": "alert-20260413-0001",
  "type": "intrusion",
  "severity": "medium",
  "category": "integration-test",
  "timestamp": 1770000000000,
  "camera": {
    "id": "<camera_id>",
    "name": "Optional display name"
  },
  "floor": {
    "id": "<floor_id>",
    "name": "Optional display name"
  },
  "zone": {
    "id": "<zone_id>",
    "name": "Optional display name"
  },
  "snapshot": {
    "bucket": "<bucket>",
    "objectKey": "<object_key>",
    "sizeBytes": 193212
  },
  "alertRecording": {
    "bucket": "<bucket>",
    "objectKey": "<object_key>",
    "sizeBytes": 2488123,
    "durationSeconds": 8
  },
  "watchlistPersonId": "person-123",
  "watchlistPerson": {
    "id": "person-123",
    "name": "Optional display name"
  },
  "matchedPerson": {
    "id": "person-123",
    "name": "Optional display name"
  },
  "metadata": {
    "sourceSystem": "vendor-ai",
    "score": 0.94,
    "tags": ["watchlist", "person-123"]
  }
}
```

Success response:

```json
{
  "id": "alert-20260413-0001"
}
```

Contract rules:

- `alertId` is strongly recommended and should be stable across retries
- `camera.id` should be `cameras[].id` from topology when possible
- if `camera.id` is only `cameras[].cameraId`, `floor.id` must be `cameras[].agentId`
- Veyviz stores the alert under the resolved topology camera id when short camera id plus floor/agent resolves successfully
- if the camera does not belong to the authenticated tenant, Veyviz rejects or marks the record as `Wrong tenant`
- if a short `camera.id` is sent without `floor.id`, Veyviz rejects or marks the record as `Missing agent/floor context`
- if the tenant and floor are valid but no topology camera matches, Veyviz rejects or marks the record as `Unknown camera`
- `snapshot.bucket` and `snapshot.objectKey` are required
- `alertRecording` is optional
- do not use `publicUrl` or signed read URLs for production browser playback; Veyviz browser reads use authenticated media proxy routes
- the object must already exist before the ingest request is sent

### 10.1 Watchlist match alert contract

For live face/watchlist detections, use the same alert ingest route:

```text
POST <ingest_api_base>/api/media/alerts
```

Required watchlist-match fields:

- `type = "watchlist_match"`
- stable `alertId`
- resolved camera/floor/zone identity
- snapshot media `bucket` and `objectKey`
- confidence/score in `metadata.score` or top-level score where supported
- the matched Watchlist person id in one of these explicit fields:
  - `watchlistPersonId`
  - `personId`
  - `matchedPersonId`
  - `watchlist.personId`
  - `watchlist.id`
  - `watchlistPerson.id`
  - `matchedPerson.id`

Preferred payload:

```json
{
  "alertId": "watchlist-cam01-20260709-001",
  "type": "watchlist_match",
  "severity": "high",
  "category": "suspicious",
  "timestamp": 1783577931833,
  "camera": { "id": "pukalakkatt-builders-edappally-stairs-cam-01", "name": "cam-01" },
  "floor": { "id": "pukalakkatt-builders-edappally-stairs", "name": "Edappally" },
  "zone": { "id": "pukalakkatt-builders-edappally-stairs-stairs", "name": "Entrance" },
  "snapshot": {
    "bucket": "vevyiz-tenants-alerts",
    "objectKey": "tenants/pukalakkatt-builders/alerts/watchlist-cam01-20260709-001/snapshot.jpg"
  },
  "alertRecording": {
    "bucket": "vevyiz-tenants-recordings",
    "objectKey": "tenants/pukalakkatt-builders/recordings/pukalakkatt-builders-edappally-stairs-cam-01/watchlist-cam01-20260709-001/clip.mp4"
  },
  "watchlistPersonId": "c8c9edf2-b73f-4cf1-8884-9c1acaa8c307",
  "matchedPerson": {
    "id": "c8c9edf2-b73f-4cf1-8884-9c1acaa8c307",
    "name": "Optional display name"
  },
  "metadata": {
    "sourceSystem": "vendor-ai",
    "score": 0.6,
    "matchType": "face"
  }
}
```

Temporary migration fallback:

- During migration, Veyviz may bind a `watchlist_match` alert when the only person id appears as a UUID-shaped value in `metadata.tags` or `payload.tags`.
- That fallback is accepted only after Veyviz validates the UUID against a Watchlist person in the same authenticated tenant.
- Same tenant means the Watchlist person id must belong to the tenant authenticated by the service-client certificate; a UUID from another tenant must not bind.
- Do not rely on this fallback as the production contract.
- Do not put only a display name in `summary`; names are not stable identifiers.

Product evidence behavior:

- Alerts remain the source event and media holder.
- Watchlist match rows link back to the originating alert id.
- Human browsers must read snapshots and clips through authenticated Veyviz media proxy routes, not direct GCS signed read URLs.
- If a `watchlist_match` omits a stable Watchlist person id, Veyviz treats the alert only as unlinked evidence and does not create or count a Watchlist person match.
- If a watchlist alert has no uploaded snapshot/object key, Watchlist can still show the match but cannot show evidence media.
- Existing historical alerts are not automatically re-bound unless Veyviz runs an approved replay/backfill.

Plain English: the AI service must say exactly which Watchlist person matched. Veyviz can temporarily rescue a UUID hidden in tags, but the proper payload must carry an explicit person id and alert media pointers.

## 11. Recordings ingest contract

Route:

```text
POST <ingest_api_base>/api/media/recordings
```

Request:

```json
{
  "recordingId": "rec-20260413-0001",
  "camera": {
    "id": "<camera_id>",
    "name": "Optional display name"
  },
  "floor": {
    "id": "<floor_id>",
    "name": "Optional display name"
  },
  "zone": {
    "id": "<zone_id>",
    "name": "Optional display name"
  },
  "time": {
    "start": 1770000000000,
    "end": 1770000010000
  },
  "media": {
    "bucket": "<bucket>",
    "objectKey": "<object_key>",
    "sizeBytes": 2488123,
    "durationSeconds": 10
  },
  "metadata": {
    "sourceAlertId": "alert-20260413-0001",
    "sourceSystem": "vendor-ai"
  }
}
```

Success response:

```json
{
  "id": "rec-20260413-0001"
}
```

Contract rules:

- `recordingId` is required and should be stable across retries
- `camera.id` should be `cameras[].id` from topology when possible
- if `camera.id` is only `cameras[].cameraId`, `floor.id` must be `cameras[].agentId`
- Veyviz stores the recording under the resolved topology camera id when short camera id plus floor/agent resolves successfully
- `media.bucket` and `media.objectKey` are required
- the object must already exist before the ingest request is sent

## 12. Forensics callback contract

Route:

```text
POST <ingest_api_base>/api/forensics/callbacks/search-results
```

Legacy alias accepted today:

```text
POST <ingest_api_base>/api/forensics/webhook
```

Request:

```json
{
  "searchId": "search-uuid",
  "taskId": "task-uuid",
  "status": "done",
  "results": [
    {
      "externalId": "vendor-result-1",
      "personId": "person-123",
      "personName": "Brian Lara",
      "confidence": 0.91,
      "capturedAt": "2026-04-13T10:30:00Z",
      "cameraId": "<camera_id>",
      "cameraName": "Optional display name",
      "zoneId": "<zone_id>",
      "siteId": "<site_id>",
      "frameUrl": "https://processor.example.com/frame/1.jpg",
      "snippetUrl": "https://processor.example.com/snippet/1.mp4",
      "description": "Potential match near entrance"
    }
  ]
}
```

Allowed statuses:

- `queued`
- `running`
- `done`
- `error`

Error callback example:

```json
{
  "searchId": "search-uuid",
  "taskId": "task-uuid",
  "status": "error",
  "error": "face index unavailable"
}
```

Public callback result fields are intentionally limited to the evidence URLs Hub understands today:

- `frameUrl`
- `snippetUrl`

Do not document `recordingUrl` as part of the public callback DTO.

Success response:

```json
{
  "data": {
    "id": "search-uuid",
    "status": "done",
    "updatedAt": "2026-04-13T10:31:00.000Z"
  }
}
```

Contract rules:

- `taskId`, `opId`, or `job_id` must identify the same logical task across retries
- callback identity must match the configured machine client
- callback payloads should be monotonic; do not send `running` after `done`

## 13. Common error envelope

Public machine-ingress validation and authorization failures typically follow the NestJS error shape:

```json
{
  "statusCode": 400,
  "message": "camera.id, floor.id and zone.id are required",
  "error": "Bad Request"
}
```

Treat `4xx` responses as caller or contract errors unless Veyviz documents otherwise for a specific route.

### 13.1 Endpoint error and retry matrix

#### Bootstrap certificate

| Status | Meaning                                                                                              | Retry? | Notes                                                     |
| ------ | ---------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------- |
| `400`  | invalid bootstrap token, expired token, reused token, invalid CSR, active certificate already exists | no     | issue a new bootstrap token or use rotate-cert            |
| `401`  | not typically emitted by the app route itself                                                        | no     | TLS or edge auth failures can still block before app code |
| `403`  | not expected on this endpoint                                                                        | no     | bootstrap token scope is the primary gate                 |
| `409`  | not currently emitted                                                                                | no     | active-certificate conflicts currently return `400`       |
| `422`  | not currently emitted                                                                                | no     | validation failures currently return `400`                |
| `5xx`  | transient Hub failure                                                                                | yes    | retry with backoff                                        |

#### Rotate certificate

| Status | Meaning                                             | Retry? | Notes                                                  |
| ------ | --------------------------------------------------- | ------ | ------------------------------------------------------ |
| `400`  | invalid CSR or malformed request                    | no     | fix request before retrying                            |
| `401`  | missing or invalid client certificate               | no     | renew or correct mTLS material                         |
| `403`  | certificate identity mismatch or missing permission | no     | caller/action mismatch                                 |
| `409`  | not currently emitted                               | no     | rotation conflicts currently resolve as `400` or `403` |
| `422`  | not currently emitted                               | no     | validation failures currently return `400`             |
| `5xx`  | transient Hub failure                               | yes    | retry with backoff                                     |

#### Alerts ingest

| Status | Meaning                                                                | Retry? | Notes                                                       |
| ------ | ---------------------------------------------------------------------- | ------ | ----------------------------------------------------------- |
| `400`  | schema error, missing topology references, bad payload                 | no     | fix request before retrying                                 |
| `401`  | missing or invalid client certificate                                  | no     | correct mTLS material                                       |
| `403`  | machine client lacks `alerts.ingest.write` or identity is not accepted | no     | permission issue                                            |
| `409`  | not currently emitted                                                  | no     | duplicate alerts are handled idempotently, not as conflicts |
| `422`  | not currently emitted                                                  | no     | validation failures currently return `400`                  |
| `5xx`  | transient Hub failure                                                  | yes    | retry with backoff and same `alertId`                       |

#### Recordings ingest

| Status | Meaning                                                                    | Retry? | Notes                                       |
| ------ | -------------------------------------------------------------------------- | ------ | ------------------------------------------- |
| `400`  | schema error, missing topology references, bad payload                     | no     | fix request before retrying                 |
| `401`  | missing or invalid client certificate                                      | no     | correct mTLS material                       |
| `403`  | machine client lacks `recordings.ingest.write` or identity is not accepted | no     | permission issue                            |
| `409`  | not currently emitted                                                      | no     | duplicate recordings are handled as upserts |
| `422`  | not currently emitted                                                      | no     | validation failures currently return `400`  |
| `5xx`  | transient Hub failure                                                      | yes    | retry with backoff and same `recordingId`   |

#### Forensics callback ingest

| Status | Meaning                                                       | Retry? | Notes                                            |
| ------ | ------------------------------------------------------------- | ------ | ------------------------------------------------ |
| `400`  | malformed callback body or missing task identifier            | no     | fix payload before retrying                      |
| `401`  | missing or invalid client certificate                         | no     | correct mTLS material                            |
| `403`  | wrong machine identity or missing `forensics.callbacks.write` | no     | permission issue                                 |
| `404`  | unknown search or task                                        | no     | usually stale or incorrect callback              |
| `409`  | not currently emitted                                         | no     | callback conflicts are currently last-write-wins |
| `422`  | not currently emitted                                         | no     | validation failures currently return `400`       |
| `5xx`  | transient Hub failure                                         | yes    | retry with same `taskId` or `job_id`             |

## 14. Delivery semantics and integration safety rules

### 14.1 Transport model

- occupancy and analytics are at-least-once stream publishing
- alerts, recordings, and forensics callbacks are at-least-once HTTPS delivery
- exactly-once delivery is not guaranteed

### 14.2 Retry and backoff guidance

Recommended client behavior:

- Redis connect timeout: 5 seconds
- Redis command timeout: 5 seconds
- HTTP request timeout: 30 seconds
- Retry on:
  - network errors
  - TLS handshake resets
  - `408`
  - `429`
  - `5xx`
- Do not retry unchanged `4xx` contract errors
- Use exponential backoff with jitter, for example:
  - attempt 1: immediate
  - attempt 2: 1 second plus jitter
  - attempt 3: 2 seconds plus jitter
  - attempt 4: 4 seconds plus jitter
  - cap at 30 seconds

### 14.3 Idempotency and duplicate handling

Occupancy:

- treat duplicates as acceptable latest-state updates
- no event-id dedupe is currently enforced by Hub
- the latest valid sample for a camera drives the current snapshot

Analytics perimeter:

- duplicate messages with the same occupancy count are usually harmless
- no event-id dedupe is currently enforced

Analytics footfall:

- this stream carries deltas, not absolute totals
- duplicate deliveries will inflate totals
- producers must avoid replaying the same logical delta without upstream dedupe

Alerts:

- stable `alertId` gives the best idempotency behavior
- the Hub also keeps a deterministic dedupe key when `alertId` is absent
- producers should still send an explicit stable `alertId`

Recordings:

- `recordingId` is the idempotency key
- repeated ingest with the same `recordingId` acts as an upsert

Forensics callbacks:

- reuse the same `taskId` or `job_id` when retrying the same callback
- duplicate callbacks for the same task update the same task record
- conflicting terminal callbacks are last-write-wins and should be avoided

### 14.4 Ordering guidance

Occupancy and analytics perimeter:

- ordering matters per camera or logical region
- send monotonically increasing timestamps where possible
- producers should preserve order per camera stream

Analytics footfall:

- ordering matters per line or checkpoint
- reordering or duplicate replay can distort cumulative totals

Alerts and recordings:

- no strict cross-record ordering guarantee is required
- each record must be self-contained and reference already-uploaded media

Forensics callbacks:

- status progression should be monotonic:
  - `queued -> running -> done`
  - `queued -> running -> error`

## 15. Producer cadence guidance

Recommended occupancy cadence:

- publish on change
- otherwise publish a 1-second heartbeat per camera
- when validating or running above approximately 10 writes per second from one producer, prefer pipelined `XADD` batches on one connection instead of synchronous write-wait-write loops

Recommended analytics cadence:

- perimeter can be published on change or at a steady low-latency interval
- footfall should publish each logical delta once

Do not publish every video frame forever unless you intentionally need frame-level debugging data and have planned for the resulting storage and noise.

## 16. Validation responsibility

Veyviz has validated the interface contract from an external operator workstation using the runbook and test harness.

That is not the same as vendor-environment acceptance.

External teams must additionally validate from their own deployment environment:

- same private Redis path
- same mTLS ingress path
- same certificates and permissions
- same media upload authority model
- same topology ids

Minimum vendor acceptance should include:

- Redis connectivity and write proof
- alert ingest success plus visible alert in product
- recording ingest success plus authenticated proxy playback
- forensics callback success plus visible search completion
- retry of one failed request
- duplicate-send behavior for the vendor's own producer

## 17. Related documents

- [external-service-ingest-guide.md](./external-service-ingest-guide.md)
- [ai-service-hub-integration-manual.md](./ai-service-hub-integration-manual.md)
- [ai-service-occupancy-redis-contract.md](./ai-service-occupancy-redis-contract.md)
- [ai-service-redis-contract.md](./ai-service-redis-contract.md)
- [forensics-processor-integration-guide.md](./forensics-processor-integration-guide.md)
- [vendor/veyviz-ai-service-recovery-handoff.md](./vendor/veyviz-ai-service-recovery-handoff.md)
