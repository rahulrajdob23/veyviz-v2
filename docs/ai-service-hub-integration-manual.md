# AI Service to Hub Integration Manual

This document is the current integration guide for any AI or external machine service that needs to work with Veyviz Hub.

For live GKE tenant/cell operations, multitenant AI partitioning, endpoint grounding, onboarding, removal, and service-client rules, read this first:

- [GKE AI Service Integration Bible](./gke-ai-service-integration-bible.md)

The canonical vendor contract for external write-side integrations now lives in:

- `docs/external-service-ingest-spec.md`

Use `docs/external-service-ingest-guide.md` only for environment-specific runbook values and validation proof.

It covers:

- how an AI service gets an authorized RTSP stream from Hub
- how an external write-side service bootstraps a certificate and uses mTLS ingest
- which Hub APIs it should call
- which Redis databases and keys it should read or write
- how alerts, recordings, and forensics callbacks should be persisted
- how external services read watchlist snapshot and delta sync
- how signed watchlist webhook delivery is configured
- which internal Hub services AI should not call directly

Use this together with:

- `docs/ai-service-zero-to-live-checklist.md`
- `docs/external-service-ingest-spec.md`
- `docs/external-service-ingest-guide.md`
- `docs/ai-hd-toggle-architecture.md`
- `docs/ai-service-occupancy-redis-contract.md`
- `docs/ai-service-lnpr-redis-contract.md`
- `docs/ai-service-redis-contract.md`
- `docs/agent-to-mediamtx-setup-manual.md`

## 0. Exact current validated environment values

These are the exact values used in the latest external-machine validation against the live public deployment.

Do not assume the generic template hostnames in `.env.vm.example` are the same as this validated live environment.
For the validated environment described here, use `app.example.test`.

| Item                                            | Exact validated value                       |
| ----------------------------------------------- | ------------------------------------------- |
| Public product host                             | `https://app.example.test`                  |
| Keycloak public base                            | `https://app.example.test/keycloak`         |
| Keycloak realm                                  | `demo`                                      |
| Tenant id                                       | `demo`                                      |
| Machine ingest base                             | `https://app.example.test/ingest-api`       |
| Bootstrap base                                  | `https://app.example.test/ingest-bootstrap` |
| Redis tailnet host                              | `veyviz-hub.tail4507f4.ts.net`              |
| Redis tailnet port                              | `16379`                                     |
| GCP project used in the validated external runs | `vevyiz-tenants`                            |
| Alerts bucket                                   | `vevyiz-tenants-alerts`                     |
| Watchlist bucket                                | `vevyiz-tenants-watchlist`                  |
| Recordings bucket                               | `vevyiz-tenants-recordings`                 |
| Reports bucket                                  | `vevyiz-tenants-reports`                    |

Exact validated topology ids used in the external test suite:

| Item                                                               | Exact validated value                    |
| ------------------------------------------------------------------ | ---------------------------------------- |
| Site id                                                            | `full_screen_cinemas`                    |
| Floor id                                                           | `full_screen_cinemas_ground`             |
| Zone id                                                            | `full_screen_cinemas_ground-entrance`    |
| Machine ingest camera id used in alert and recording calls         | `Gate-cam-01`                            |
| Canonical camera id exposed by some downstream UI and API surfaces | `full_screen_cinemas_ground-Gate-cam-01` |

## 1. The short version

Binding clarification:

- `hd_ai` is machine/service-client-only. Browser, mobile, and ordinary human
  principals must use viewer-safe variants such as `sd`, `sd_h264`, or WHEP/WebRTC.
- The bearer-authenticated `/web-api/live/client/*` facade is for machine live reads.
  External write-side ingest on `hubingest.veyviz.com/ingest-api/*` requires the active
  service-client mTLS identity. Neither credential grants the other permission.
- RTSP read tickets expire in no more than 120 seconds. Always honor the returned
  `expiresAt` or `expiresInSec` and never store or log the ticket password.

An AI service should connect to Hub through these supported integration points:

1. Keycloak for service-account bearer tokens used by read-side and admin control-plane calls.
2. Hub service-client bootstrap flow to exchange a one-time bootstrap token for a client certificate.
3. Hub `ingest-api` mTLS endpoints for alerts, recordings, and forensics callbacks.
4. Hub `ingest-api` watchlist snapshot and delta-sync endpoints for external face-index synchronization.
5. Hub admin control-plane route for configuring signed watchlist webhooks.
6. Hub live-access API to get a short-lived RTSP read ticket.
7. MediaMTX RTSP to actually read the stream.
8. Redis for AI camera registry and optional analytics or occupancy streams.
9. Hub alerts, recordings, topology, analytics, and watchlist APIs for read-side access.

An AI service should not connect directly to:

- `alerts-service:7001`
- `recordings-service:7001`
- `topology-service:7001`
- other internal Nest TCP microservices

Those are internal service-to-service transports behind the Hub API gateway.

## 2. Integration map

```text
AI service
  -> Keycloak token endpoint
  -> /web-api/service-clients/bootstrap-token (admin-only control plane)
  -> /web-api/service-clients/:clientId/watchlist-sync
  -> /ingest-bootstrap/api/service-clients/bootstrap-cert
  -> /ingest-api/api/service-clients/rotate-cert
  -> /ingest-api/api/watchlist/snapshot
  -> /ingest-api/api/watchlist/changes
  -> /web-api/live/client/rtsp-access or /api/live/rtsp-access
  -> MediaMTX RTSP
  -> Redis (AI registry, occupancy, analytics, optional watchlist streams)
  -> /ingest-api/api/media/alerts
  -> /ingest-api/api/media/recordings
  -> /ingest-api/api/forensics/webhook
  -> /ingest-api/api/forensics/callbacks/search-results
  -> /api/alerts
  -> /api/recordings
  -> /api/cameras/registry
  -> /api/zones
  -> /api/analytics/*
  -> /api/watchlist/*
```

Recommended deployment model:

- keep RTSP and Redis on private networking such as Tailscale or VPN
- use `ingest-bootstrap` plus `ingest-api` for external write-side services
- keep `/api/media/*` for trusted internal callers only
- do not expose `INTERNAL_SERVICE_TOKEN` to browsers or external publishers

## 3. Which Hub interfaces AI should use

Exact current validated live endpoint map:

| Purpose                 | Exact validated URL                                                                  | Method        | Auth                                                           |
| ----------------------- | ------------------------------------------------------------------------------------ | ------------- | -------------------------------------------------------------- |
| Keycloak token          | `https://app.example.test/keycloak/realms/demo/protocol/openid-connect/token`        | `POST`        | client credentials                                             |
| Bootstrap-token issue   | `https://app.example.test/web-api/service-clients/bootstrap-token`                   | `POST`        | logged-in admin session or equivalent bearer-backed admin path |
| Watchlist-sync config   | `https://app.example.test/web-api/service-clients/<clientId>/watchlist-sync`         | `GET` / `PUT` | logged-in admin session or equivalent bearer-backed admin path |
| Bootstrap first cert    | `https://app.example.test/ingest-bootstrap/api/service-clients/bootstrap-cert`       | `POST`        | bootstrap token + CSR                                          |
| Rotate cert             | `https://app.example.test/ingest-api/api/service-clients/rotate-cert`                | `POST`        | mTLS                                                           |
| Watchlist snapshot      | `https://app.example.test/ingest-api/api/watchlist/snapshot`                         | `GET`         | mTLS                                                           |
| Watchlist delta         | `https://app.example.test/ingest-api/api/watchlist/changes?after=<cursor>&limit=<n>` | `GET`         | mTLS                                                           |
| Topology snapshot       | `https://app.example.test/ingest-api/api/topology/snapshot`                          | `GET`         | mTLS                                                           |
| Topology delta          | `https://app.example.test/ingest-api/api/topology/changes?after=<cursor>&limit=<n>`  | `GET`         | mTLS                                                           |
| Calibration readiness   | `https://app.example.test/ingest-api/api/topology/calibration-readiness`             | `POST`        | mTLS                                                           |
| Alert ingest            | `https://app.example.test/ingest-api/api/media/alerts`                               | `POST`        | mTLS                                                           |
| Recording ingest        | `https://app.example.test/ingest-api/api/media/recordings`                           | `POST`        | mTLS                                                           |
| Forensics callback      | `https://app.example.test/ingest-api/api/forensics/callbacks/search-results`         | `POST`        | mTLS                                                           |
| Forensics webhook alias | `https://app.example.test/ingest-api/api/forensics/webhook`                          | `POST`        | mTLS                                                           |

| Hub interface                                          | Purpose                                           | Auth model                                      | AI direction             |
| ------------------------------------------------------ | ------------------------------------------------- | ----------------------------------------------- | ------------------------ |
| Keycloak token endpoint                                | Get OAuth access token                            | `client_credentials`                            | read/admin control plane |
| `/web-api/service-clients/bootstrap-token`             | Issue one-time bootstrap token                    | Bearer token + admin permission                 | admin control plane      |
| `/ingest-bootstrap/api/service-clients/bootstrap-cert` | Exchange bootstrap token for client cert          | bootstrap token + CSR                           | write bootstrap          |
| `/ingest-api/api/service-clients/rotate-cert`          | Rotate service client certificate                 | mTLS + `service_identity.cert_rotation.execute` | write bootstrap          |
| `/ingest-api/api/watchlist/snapshot`                   | Read current watchlist state                      | mTLS + `watchlist.sync.read`                    | read                     |
| `/ingest-api/api/watchlist/changes`                    | Read ordered watchlist delta events               | mTLS + `watchlist.sync.read`                    | read                     |
| `/ingest-api/api/topology/snapshot`                    | Read topology and published calibrations          | mTLS + `topology.sync.read`                     | read                     |
| `/ingest-api/api/topology/changes`                     | Read ordered topology and calibration deltas      | mTLS + `topology.sync.read`                     | read                     |
| `/ingest-api/api/topology/calibration-readiness`       | Report AI calibration load status                 | mTLS + `topology.calibration_readiness.write`   | write                    |
| `/web-api/service-clients/:clientId/watchlist-sync`    | Configure signed watchlist webhooks               | Bearer token + admin permission                 | admin control plane      |
| `/web-api/live/client/rtsp-access`                     | Machine-friendly RTSP ticket issuance             | Bearer token                                    | read                     |
| `/api/live/rtsp-access`                                | Core live ticket issuance                         | Bearer token + `camera.streams.read`            | read                     |
| MediaMTX RTSP                                          | Stream delivery                                   | RTSP URL + short-lived JWT password from Hub    | read                     |
| Redis `AI_REDIS_URL`                                   | AI camera registry                                | Redis auth                                      | read                     |
| Redis `REDIS_URL`                                      | occupancy stream                                  | Redis auth                                      | optional write           |
| Redis analytics streams                                | perimeter, footfall, and LNPR telemetry           | Redis auth                                      | optional write           |
| `/ingest-api/api/media/alerts`                         | Persist alert metadata and media pointers         | mTLS + `alerts.ingest.write`                    | write                    |
| `/ingest-api/api/media/recordings`                     | Persist recording metadata and media pointers     | mTLS + `recordings.ingest.write`                | write                    |
| `/ingest-api/api/forensics/webhook`                    | Persist forensics callback payloads               | mTLS + `forensics.callbacks.write`              | write                    |
| `/ingest-api/api/forensics/callbacks/search-results`   | Persist forensics callback payloads               | mTLS + `forensics.callbacks.write`              | write                    |
| `/api/alerts`                                          | List alerts                                       | Bearer token + permissions                      | read                     |
| `/api/recordings`                                      | List recordings                                   | Bearer token + permissions                      | read                     |
| `/web-api/media/recordings/:id/clip`                   | Stream recording clip through authenticated proxy | Bearer token + permissions                      | read                     |
| `/api/cameras/registry`                                | Camera topology lookup                            | Bearer token + permissions                      | read                     |
| `/api/zones`                                           | Zone lookup                                       | Bearer token + permissions                      | read                     |
| `/api/analytics/*`                                     | Analytics read-side data                          | Bearer token + permissions                      | optional read            |
| `/api/watchlist/*`                                     | Watchlist CRUD                                    | Bearer token + permissions                      | optional read/write      |

## 4. Authentication model

### 4.1 Service-account token

The AI service should use a Keycloak service account.

Exact current validated Keycloak values:

| Item                                                     | Exact validated value               |
| -------------------------------------------------------- | ----------------------------------- |
| Keycloak token base                                      | `https://app.example.test/keycloak` |
| Realm                                                    | `demo`                              |
| Browser client                                           | `hub-web`                           |
| API audience/resource client                             | `hub-api`                           |
| Internal bridge client                                   | `hub-bridge`                        |
| Test client                                              | `hub-e2e`                           |
| Generic machine service-account client                   | `ai-service`                        |
| Read-side live client visible in the current environment | `ai-live-reader`                    |

Which client to use in practice:

- use `ai-service` if Veyviz provisions you a confidential service-account client for bearer-token-based machine reads or admin control-plane automation
- use `ai-live-reader` only if Veyviz explicitly gives you that client for your environment
- do not use `hub-web`, `hub-api`, `hub-bridge`, or `hub-e2e` as your normal external AI client
- do not use any Keycloak client for `ingest-api` write-side mTLS calls

Token endpoint shape:

```text
https://<hub-host>/keycloak/realms/<tenant>/protocol/openid-connect/token
```

Example:

```bash
curl -s -X POST \
  "https://app.example.test/keycloak/realms/demo/protocol/openid-connect/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "grant_type=client_credentials" \
  --data-urlencode "client_id=ai-service" \
  --data-urlencode "client_secret=${AI_CLIENT_SECRET}"
```

Minimum permissions depend on what the AI service does:

- live read: `camera.streams.read`
- topology read: `camera.registry.read`, `topology.zones.read`
- alerts read: `alerts.alerts.read`, `alerts.stats.read`
- alerts write through the public alert create route: `alerts.alerts.write`
- recordings read: `recording.files.read`, `recording.signed_urls.export`
- analytics read: `analytics.*`
- watchlist read/write: `watchlist.people.*`
- admin bootstrap-token issue: `topology.service_identity.configure`

### 4.2 External write-side mTLS ingress

External publishers should not call `/api/media/*` directly.

Use this flow instead:

1. An authenticated admin issues a short-lived one-time bootstrap token with:

```text
POST /web-api/service-clients/bootstrap-token
```

2. The external service generates a private key and CSR locally.
3. The external service exchanges the bootstrap token for a client certificate with:

```text
POST /ingest-bootstrap/api/service-clients/bootstrap-cert
```

4. The external service uses that certificate for all write-side calls to:

- `/ingest-api/api/media/alerts`
- `/ingest-api/api/media/recordings`
- `/ingest-api/api/forensics/webhook`
- `/ingest-api/api/forensics/callbacks/search-results`
- `/ingest-api/api/watchlist/snapshot`
- `/ingest-api/api/watchlist/changes`
- `/ingest-api/api/service-clients/rotate-cert`

Certificate identity model:

- SAN format: `urn:veyviz:service-client:<tenantId>:<clientId>`
- subject CN fallback: `<clientId>`

The client certificate is tenant-bound and client-bound. Rotate it through the Hub rotate-cert endpoint instead of minting long-lived shared secrets.

### 4.4 Watchlist sync model

External face-matching services should treat Hub as the source of truth for people of interest.

Use both of these:

1. snapshot plus delta pull:
   - `GET /ingest-api/api/watchlist/snapshot`
   - `GET /ingest-api/api/watchlist/changes?after=<cursor>&limit=<n>`
2. signed webhook push:
   - configured on `PUT /web-api/service-clients/:clientId/watchlist-sync`

Webhook rules:

- HTTPS only
- destination base URL must be allowlisted by operations with `WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS`
- signed headers:
  - `X-Veyviz-Event-Id`
  - `X-Veyviz-Event-Type`
  - `X-Veyviz-Timestamp`
  - `X-Veyviz-Signature`
  - `X-Veyviz-Replay-Window-Seconds`

Supported event types:

- `watchlist.person.upsert`
- `watchlist.person.delete`

### 4.3 Internal compatibility routes

`/api/media/alerts` and `/api/media/recordings` still exist for trusted internal callers using `x-internal-token`.

Treat them as internal-only and deprecated for external publishers.

## 5. How the AI service gets RTSP from Hub

### 5.1 Use the machine-friendly route

For headless AI readers, use:

```text
GET /web-api/live/client/rtsp-access?agentId=<agentId>&cameraId=<cameraId>&variant=<variant>
```

Required header:

```text
Authorization: Bearer <access-token>
```

Supported variants:

- `sd`
- `hd_hevc`
- `hd_ai`

For AI workloads, prefer `hd_ai` when the camera policy has AI HD enabled. Hub
rejects `hd_ai` unless the authenticated principal is an authorized machine service
client for the requested camera.

Example:

```bash
curl -s \
  -H "Authorization: Bearer ${TOKEN}" \
  "https://hub.example.test/web-api/live/client/rtsp-access?agentId=veyviz_mall_floor3&cameraId=cam-01&variant=hd_ai"
```

Typical response:

```json
{
  "data": {
    "transport": "rtsp",
    "networkScope": "private",
    "rtspUrl": "rtsp://hub-prod.tailnet.ts.net:8554/agents/veyviz_mall_floor3/cam-01/hd_ai",
    "baseUrl": "rtsp://hub-prod.tailnet.ts.net:8554",
    "username": "jwt",
    "password": "<short-lived-jwt>",
    "path": "agents/veyviz_mall_floor3/cam-01/hd_ai",
    "variant": "hd_ai",
    "expiresAt": "2026-03-27T10:00:00.000Z",
    "expiresInSec": 120,
    "principalType": "client"
  }
}
```

### 5.2 Open the returned RTSP URL immediately

The RTSP password is a short-lived JWT. Do not cache it for long periods.
Its configured maximum is 120 seconds; the response may be shorter. Open it
immediately and use the returned expiry rather than a locally assumed TTL.

Example:

```bash
ffprobe -rtsp_transport tcp "rtsp://jwt:${PASSWORD}@hub-prod.tailnet.ts.net:8554/agents/veyviz_mall_floor3/cam-01/hd_ai"
```

### 5.3 Stream semantics matter

The Hub stream model is:

- `sd`: always-on baseline stream
- `hd_ai`: durable AI-owned HD stream
- `hd_hevc`: temporary viewer/live-view HD stream

Do not use `hd_hevc` as the default AI stream. It is meant for viewer TTL control, not continuous AI processing.

## 6. Which Redis connections AI should use

### 6.1 AI camera registry Redis

Primary env vars:

```text
AI_REDIS_URL=<redis_tls_url_from_runtime_secret>
AI_CAMERA_SET_KEY=ai:cameras
AI_CAMERA_HASH_PREFIX=ai:camera
AI_CAMERA_EVENT_STREAM=ai:camera:events
```

This is the machine-friendly registry for AI-enabled cameras.

### Set membership

`ai:cameras` contains the Hub camera ids.

### Per-camera hash

Each camera is stored at:

```text
ai:camera:<cameraId>
```

Current fields written by Hub:

- `id`
- `agentId`
- `cameraId`
- `siteId`
- `zoneId`
- `floorLabel`
- `zoneLabel`
- `rtspUrl`
- `permitted`
- `aiHdEnabled`
- `aiHdPath`
- `aiHdDelivery` (v1.1, see section 6.1.1)

Important meanings:

- `permitted=false` means the camera should not be used for AI processing
- `aiHdEnabled=true` means the AI service should prefer `hd_ai`
- `aiHdPath` gives the canonical MediaMTX path on the cloud broker, which is
  `tenants/<tenantId>/agents/<agentId>/<cameraId>/hd_ai`
- `aiHdDelivery` is `cloud` or `direct`; when the field is absent, treat it as `cloud`

### Change stream

Hub also writes a Redis stream entry to `ai:camera:events`.

Typical fields:

- `op=upsert|delete`
- `cameraId`
- `agentId`
- `siteId`
- `zoneId`
- `rtspUrl`
- `permitted`
- `aiHdEnabled`
- `aiHdPath`
- `aiHdDelivery` (v1.1, see section 6.1.1)

Use this stream to react to camera enablement, disablement, or topology changes without polling the whole registry.

### 6.1.1 Addendum v1.1 — ai_hd direct feed (2026-07-29)

This addendum is additive to the v1.0 contract above. Everything in v1.0 stays true for
cameras in cloud delivery, which is the default and the state of every camera today.
The fields below are not live in production yet; adopt them before the first camera is
flipped, because the flip has no compatibility mode.

**1. Ask Hub for the stream; never build a direct address yourself.**

```text
if aiHdEnabled == false        -> no AI HD feed for this camera
else if aiHdDelivery == 'direct'
                               -> request a read ticket from Hub
                                  (GET /api/live/rtsp-access, variant hd_ai) and open
                                  the `data.rtspUrl` it returns, authenticating with
                                  `data.username` ("jwt") and `data.password` (the
                                  ticket). A 503 means the connector's direct listener
                                  is not up yet: retry, and never fall back to the
                                  cloud path.
else if aiHdPath != ''         -> cloud path, unchanged v1.0 behavior
else                           -> no AI HD feed; do not guess a path
```

The registry deliberately carries **no address** for a direct camera. The routable address
is the connector's own live report of its listener, which only Hub holds, and the ticket
request is the one place it is resolved — so a ticket either carries an address that is up
right now, or it fails closed. A copy of that address in the registry would be a second,
staler answer to the same question, so there is none. The ticket is short-lived and
per-camera; request one each time you open a stream.

**2. In direct mode `aiHdPath` is empty on purpose, and there is no fallback.** When
`aiHdDelivery=direct`, Hub stops the cloud `hd_ai` sink for that camera: the connector no
longer publishes `hd_ai` to the cloud broker, so the cloud path is dead, not merely
unpreferred. `aiHdPath` is written as `''` so an un-migrated client sees "no cloud feed"
instead of pulling a path that will never carry frames. **A client must not fall back to
the cloud path when the direct pull fails.** Silent fallback would resume the cloud egress
this feature exists to remove, at roughly USD 191 per month, with nothing on screen to say
it happened. A failed direct pull is a failure to report, not a case to route around.

**3. Migration order: update the client first, then flip the camera.** The vendor client
adopts the ticket request above and ships. Only then does a Hub admin flip that camera's
`aiHdDelivery` to `direct`. Flipping first leaves a non-migrated client pulling a dead
cloud path with no error from Hub.

**4. Your service client must be authorized for the camera.** A tenant admin authorizes
named service clients per camera on the inventory screen. The connector checks the subject
of your read ticket against that list before serving a byte, so a ticket alone is not
enough — if your client is not on the camera's list, the connector refuses. That check is
deny-only: it narrows what Hub has already authorized and never widens it.

**5. The AI registry Redis lane still has no per-tenant read ACL — open gap, narrowed not
closed.** Deleting `aiHdUrl` takes the connector's own address off the lane, so a direct
camera now publishes no address there at all. It does **not** close the underlying gap:
`ai:cameras` still spans every tenant in the cell, hash keys are still
`ai:camera:<tenantId>:<cameraRecordId>`, and the hash still carries `rtspUrl` for cloud
cameras — so read scoping remains by convention, not by ACL. Treat the lane credential as
tenant-sensitive and do not share it across customers.

**6. Rollback for a pilot camera.** The inventory screen's "Delivery" dialog returns a
camera to cloud delivery. The same write over the API:

```text
PATCH /api/cameras/{cameraDocId}/stream-policy
Authorization: <admin session>   Content-Type: application/json

{"aiHdEnabled": true, "aiHdDelivery": "cloud"}
```

The camera's authorized-client list carries forward. Setting delivery back to `cloud`
re-populates `aiHdPath`, and the next retained MQTT policy tells the connector to resume
the cloud sink.

### 6.2 Occupancy ingest Redis

Primary env vars:

```text
REDIS_URL=<redis_tls_url_from_runtime_secret>
REDIS_STREAM_KEY=img:stream
```

If the AI service is producing occupancy or people-count events, it can publish to `img:stream`.
In VM deployments, Redis is bound to `127.0.0.1:${REDIS_TAILNET_BIND_PORT:-16379}` and exposed to approved AI producers over Tailscale only.
The production deployment validated on April 13, 2026 exposed this on the Hub tailnet DNS host and used the dedicated Redis ACL writer user rather than the shared default credential.

Use the payload contract in `docs/ai-service-occupancy-redis-contract.md`.

Important fields from the current contract:

- `kind`
- `tenant_id` or `tenantId`
- `agent_id`
- `camera_id`
- `people_count`
- `video_ts_ms` or `ts`
- optional `zone_id`
- optional `zones_now`
- optional `overcrowd`

Backward-compatible aliases still accepted during migration:

- `cam_index`
- `cam_id`

Recommended producer behavior:

- publish on change, plus a 1-second heartbeat per camera
- prefer `XADD img:stream MAXLEN ~ 20000 ...`
- use the dedicated Redis ACL user from `REDIS_OCCUPANCY_WRITER_USERNAME` and `REDIS_OCCUPANCY_WRITER_PASSWORD` for occupancy publishing
- treat Redis as the private transport only; dashboard history is reconstructed from Mongo rollups, while realtime still comes from the websocket snapshot path

### 6.3 Analytics Redis streams

Primary env vars:

```text
PERIMETER_STREAM_KEY=analytics:perimeter
FOOTFALL_STREAM_KEY=analytics:footfall
```

If the AI service produces perimeter or footfall analytics, publish those payloads to these Redis streams.

Use the payload contract in `docs/ai-service-redis-contract.md` for perimeter and footfall, and use `docs/ai-service-lnpr-redis-contract.md` for LNPR telemetry.
In the validated production rollout, the same dedicated Redis ACL writer used for occupancy was allowed to `XADD` to the analytics streams as well, so external AI publishers did not need the shared default Redis credential.

Important fields from the current contract:

- `agent_id`
- `camera_id`
- `zone_id`
- `zone_name`
- `ts`
- `data`

Backward-compatible aliases still accepted during migration:

- `cam_id`
- `cam_index`

### 6.4 What Redis should not be used for

Do not treat Redis as the system of record for:

- alerts
- recordings
- recording playback URLs

In the current Hub codebase:

- alert metadata is stored in the alerts service and Mongo
- recording metadata is stored in the recordings service and Mongo
- recording media is streamed through authenticated Hub media proxy routes

Redis is the event bus and AI registry layer, not the durable storage layer for those objects.

## 7. How AI should persist alerts into Hub

### 7.1 Preferred route for full alert ingest

Use:

```text
POST /ingest-api/api/media/alerts
```

Headers:

```text
Content-Type: application/json
Mutual TLS client certificate: required
```

Body contract:

```json
{
  "alertId": "alert-20260327-0001",
  "type": "watchlist_match",
  "severity": "high",
  "category": "watchlist",
  "timestamp": 1770000000000,
  "camera": {
    "id": "veyviz_mall_floor3-cam-01",
    "name": "Entrance Cam 01"
  },
  "floor": {
    "id": "veyviz_mall_floor3",
    "name": "Floor 3"
  },
  "zone": {
    "id": "veyviz_mall_floor3-entrance",
    "name": "Entrance"
  },
  "snapshot": {
    "bucket": "tenant-alerts",
    "objectKey": "alerts/2026/03/27/alert-20260327-0001/snapshot.jpg",
    "publicUrl": "https://storage.example.com/tenant-alerts/alerts/2026/03/27/alert-20260327-0001/snapshot.jpg",
    "sizeBytes": 193212
  },
  "alertRecording": {
    "bucket": "tenant-recordings",
    "objectKey": "alerts/2026/03/27/alert-20260327-0001/clip.mp4",
    "publicUrl": "https://storage.example.com/tenant-recordings/alerts/2026/03/27/alert-20260327-0001/clip.mp4",
    "durationSeconds": 15
  },
  "watchlistPerson": {
    "id": "person-123",
    "name": "John Doe"
  },
  "metadata": {
    "score": 0.94,
    "modelVersion": "face-v4"
  }
}
```

Hub behavior:

- validates the tenant and referenced camera, floor, and zone
- persists alert metadata in the alerts collection
- keeps snapshot and alert-recording object pointers
- publishes realtime alert fanout
- makes the alert visible through `/api/alerts`

The Product outbox starts after this final request has been accepted and persisted.
Before acceptance, the AI service owns durability: retain the event and media state
in a tenant-partitioned outbox, use the same stable `alertId`, and retry `429`, `503`,
and transport failures with bounded exponential backoff and jitter.

If an upload URL expires, request a fresh URL for the same alert and media kind. If
the upload succeeded but final alert ingest failed transiently, retain the returned
bucket and object key and retry final ingest with the same `alertId`. A `400` is a
caller correction, not a blind retry.

Schema validation errors use `application/problem+json` with status `400`, detail
`Validation failed`, and an `errors` array containing field `path` and `message`.
For mTLS operations, treat an inactive or revoked identity `401` as an identity
repair or rotation condition. Treat certificate-status-authority unavailable `503`
as a Product dependency failure to retry without re-enrolling the client.

### 7.2 Internal compatibility route

`/api/media/alerts` still exists for trusted internal callers using `x-internal-token`.

Treat it as internal-only and deprecated for external publishers.

### 7.3 Simpler alert create route

If the AI service only needs to create a plain alert record and does not need the richer media-ingest contract, it can use:

```text
POST /api/alerts
```

That route is permission-based instead of internal-token-based, but it accepts a narrower payload.

## 8. How AI should persist recordings into Hub

Use:

```text
POST /ingest-api/api/media/recordings
```

Headers:

```text
Content-Type: application/json
Mutual TLS client certificate: required
```

Body contract:

```json
{
  "recordingId": "rec-20260327-0001",
  "camera": {
    "id": "veyviz_mall_floor3-cam-01",
    "name": "Entrance Cam 01"
  },
  "floor": {
    "id": "veyviz_mall_floor3",
    "name": "Floor 3"
  },
  "zone": {
    "id": "veyviz_mall_floor3-entrance",
    "name": "Entrance"
  },
  "time": {
    "start": 1770000000000,
    "end": 1770000015000
  },
  "media": {
    "bucket": "tenant-recordings",
    "objectKey": "recordings/2026/03/27/rec-20260327-0001.mp4",
    "publicUrl": "https://storage.example.com/tenant-recordings/recordings/2026/03/27/rec-20260327-0001.mp4",
    "durationSeconds": 15,
    "sizeBytes": 2488123
  },
  "metadata": {
    "sourceAlertId": "alert-20260327-0001",
    "modelVersion": "face-v4"
  }
}
```

Hub behavior:

- validates tenant and topology references
- upserts the recording metadata in the recordings collection
- stores the object key used later by authenticated media proxy playback
- exposes the recording through `/api/recordings`

`/api/media/recordings` remains available for trusted internal callers only and is deprecated for external publishers.

## 9. How AI reads alerts and recordings back from Hub

### Alerts

List alerts:

```text
GET /api/alerts?page=1&limit=50&cameraId=<cameraId>
GET /api/alerts/stats
```

### Recordings

List recordings:

```text
GET /api/recordings?page=1&limit=50&cameraId=<cameraId>
```

Stream playback through the authenticated media proxy:

```text
GET /web-api/media/recordings/<recordingId>/clip
```

Important: the recordings list route returns metadata only. Human browser playback must use the authenticated media proxy route, not direct GCS signed read URLs.

## 10. How AI looks up topology from Hub

Use these routes when the AI service needs camera, floor, or zone metadata from Hub:

- `GET /api/cameras/registry`
- `GET /api/cameras`
- `GET /api/zones`
- `GET /api/analytics/*` for read-side analytics views
- `GET /api/watchlist/*` if watchlist context is needed

Recommended pattern:

1. use Redis AI camera registry for fast machine discovery
2. use topology APIs when richer metadata or permission-filtered views are required

## 11. Public `/web-api/*` versus core `/api/*`

This distinction matters.

### Use `/web-api/live/client/*` for machine live access

The Next.js middleware explicitly allows:

- `/web-api/live/client/rtsp-access`
- `/web-api/live/client/stream-token`
- `/web-api/live/client/whep/*`

These routes are meant for machine or headless live clients using bearer tokens.
They do not replace service-client mTLS on the trusted ingest edge.

### Use `/web-api/service-clients/bootstrap-token` for admin bootstrap only

This route is a browser-safe control-plane path for authenticated admins to mint one-time bootstrap tokens for external publishers.

### Do not depend on generic `/web-api/*` for non-live machine integrations

Most generic `/web-api/*` routes are browser BFF routes that expect the normal web app session model.

For AI services, prefer:

- `/api/alerts`
- `/api/recordings`
- `/api/cameras`
- `/api/zones`
- `/api/analytics/*`
- `/api/watchlist/*`
- `/ingest-api/*` for external write-side ingest
- `/api/media/*` only for trusted internal compatibility

## 12. Recommended end-to-end flows

### Flow A: AI reader only

1. Get bearer token from Keycloak.
2. Read `ai:cameras` and `ai:camera:<cameraId>` from Redis.
3. Pick cameras where `permitted=true`.
4. Prefer `hd_ai` when `aiHdEnabled=true`.
5. Call `/web-api/live/client/rtsp-access` (variant `hd_ai`) for a read ticket. This is the
   one place a routable address is resolved, for cloud and direct delivery alike — the
   registry carries no address for a direct camera (section 6.1.1).
6. Open the RTSP session immediately, using the ticket's `rtspUrl`, `username` and
   `password`.
7. When `aiHdDelivery=direct` and the pull fails, report the failure and retry the ticket.
   Never fall back to the cloud path: it is switched off for that camera (section 6.1.1).

### Flow B: AI reader plus alert writer

1. Complete Flow A.
2. Have an admin issue a bootstrap token from `/web-api/service-clients/bootstrap-token`.
3. Generate a local private key and CSR, then exchange them at `POST /ingest-bootstrap/api/service-clients/bootstrap-cert`.
4. Request Product-issued alert media upload URLs over mTLS, upload each object, and
   retain the returned bucket and object keys in the durable outbox.
5. Call `POST /ingest-api/api/media/alerts` over mTLS with the same stable `alertId`.
6. Optionally ingest the saved clip with `POST /ingest-api/api/media/recordings`.
7. Verify visibility through `/api/alerts` and `/api/recordings`.

### Flow C: AI producer of occupancy or analytics streams

1. Connect to Redis over Tailscale or another approved private network path.
2. Publish occupancy samples to `img:stream` using `docs/ai-service-occupancy-redis-contract.md`.
3. Publish perimeter or footfall metrics to the analytics stream keys using `docs/ai-service-redis-contract.md`.
4. For calibration-aware analytics:
   - read topology sync and cache `cameraCalibrations`
   - report readiness with `POST /ingest-api/api/topology/calibration-readiness`
   - include calibration correlation IDs in Redis analytics payloads
   - use `docs/camera-calibration-api-contract.md` and `docs/camera-calibration-operator-runbook.md`
5. For LPR specifically:
   - use `docs/external-service-lpr-handoff.md` for the canonical mTLS recognition path
   - only keep publishing LNPR telemetry to `analytics:lnpr` if this integration is replacing an already-live Redis LNPR producer and Veyviz has not yet approved retirement of the old compatibility path
6. Let Hub services consume and project those events into dashboards.

## 13. Security rules

- keep RTSP and Redis on private networking whenever possible
- use mTLS certificates for external write-side publishers
- do not put bearer tokens or RTSP JWTs in query parameters
- treat `INTERNAL_SERVICE_TOKEN` as an internal-only secret
- do not hardcode Redis passwords, RTSP passwords, or client secrets in code
- rotate service-account secrets and internal tokens
- rotate service-client certificates through the Hub rotate endpoint
- use `hd_ai` only when the Hub policy enables it
- use `hd_ai` only as an authorized machine service client; never as a browser or
  mobile viewer
- never include bearer credentials, mTLS private keys, signed upload URLs, or RTSP
  ticket passwords in acceptance evidence
- do not connect directly to Hub internal TCP microservices

Camera identity is endpoint-specific: live-ticket queries use short `cameraId` plus
`agentId`; alert and recording payloads prefer canonical `topology.cameras[].id`
and accept a short ID only with matching floor/agent context; stream and analytics
payloads carry `tenant_id`, `agent_id`, and `camera_id`; calibration and rule
events carry both `registryId` and `cameraId` plus versioned rule or geometry
context.

Acceptance evidence must include authorized and wrong-tenant denial, machine-only
`hd_ai`, ticket expiry at or below 120 seconds, usable-frame proof, one redacted
field-specific `400` and corrected success, partial-upload replay without a
duplicate, and distinct `401` versus retryable `503` handling. Use references and
redacted metadata only, never credentials or raw certificate material.

## 14. Practical implementation guidance

If you are building a new AI service against Hub, use this sequence:

1. Implement Keycloak client-credentials auth.
2. Implement Redis AI camera registry consumption.
3. Implement RTSP ticket fetch plus stream open.
4. Implement service-client bootstrap and certificate rotation.
5. Implement alert, recording, and LPR recognition ingest with the `ingest-api` mTLS path.
6. Add optional occupancy or analytics Redis publishing only after the read path is stable.
7. If you are replacing an already-live LNPR Redis producer, keep that `analytics:lnpr` contract alive until Veyviz explicitly signs off the cutover.

## 15. Current repo-backed source of truth

This document is based on the current Hub code and config in:

- `services/api-gateway/src/api/live/live.controller.ts`
- `services/api-gateway/src/api/live/live.service.ts`
- `services/api-gateway/src/services/rtsp-auth.service.ts`
- `apps/web/app/web-api/live/client/rtsp-access/route.ts`
- `services/api-gateway/src/api/service-clients/service-clients.controller.ts`
- `services/api-gateway/src/auth/service-client-mtls-identity.ts`
- `services/api-gateway/src/api/media/media.controller.ts`
- `services/api-gateway/src/dto/media.dto.ts`
- `services/api-gateway/src/dto/service-client.dto.ts`
- `services/alerts/src/domains/alerts/alerts.service.ts`
- `services/alerts/src/app.service.ts`
- `services/recordings/src/domains/recordings/recordings.service.ts`
- `services/recordings/src/services/recordings.service.ts`
- `services/topology/src/services/service-clients.service.ts`
- `services/topology/src/services/service-client-ca.service.ts`
- `services/topology/src/services/ai-camera-registry.service.ts`
- `services/topology/src/services/camera-calibrations.service.ts`
- `services/topology/src/services/camera-calibration-frames.service.ts`
- `services/topology/src/services/camera-calibration-readiness.service.ts`
- `services/api-gateway/src/api/topology/camera-calibration-readiness.controller.ts`
- `services/topology/src/services/occupancy.service.ts`
- `.env.vm.example`
