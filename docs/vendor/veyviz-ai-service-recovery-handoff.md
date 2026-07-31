# Veyviz AI Service Recovery Handoff

Status: active recovery contract

Audience: external AI vendors, Veyviz operators, tenant admins, and integration testers

This document explains how an AI service should integrate with Veyviz after the alert camera identity recovery work. It covers what failed, what Veyviz fixed, what the vendor must send, and how to verify tenant-safe topology, RTSP `hd_ai`, alerts, calibration, watchlist, Redis telemetry, and dashboard visibility.

## 1. What Failed

The vendor payload contained enough identity for Veyviz to resolve the camera:

```json
{
  "camera": { "id": "cam-03" },
  "floor": { "id": "full-screen-cinemas-ground" }
}
```

Plain English: `cam-03` is the camera's short name. `full-screen-cinemas-ground` is the connector/floor/agent that owns that camera. Together they identify one camera inside the tenant.

The bug was in Veyviz alert ingest. It accepted `camera.id` and `floor.id`, but it did not reliably use `floor.id` as the camera agent when resolving the camera. If the local alerts camera cache was stale, Veyviz could reject the alert as:

```text
Camera "cam-03" is not registered
```

That was a Veyviz product bug, not proof that the camera did not exist in the tenant.

## 2. What Veyviz Now Supports

Vendors should prefer the canonical camera id from topology:

```json
{
  "camera": { "id": "full-screen-cinemas-ground-cam-03" }
}
```

Veyviz also supports the short form when the floor/agent is included:

```json
{
  "camera": { "id": "cam-03" },
  "floor": { "id": "full-screen-cinemas-ground" }
}
```

In the short form, Veyviz resolves:

```text
tenant: kgf-studio
agent/floor: full-screen-cinemas-ground
camera short id: cam-03
= canonical camera id: full-screen-cinemas-ground-cam-03
```

Plain English: if two tenants both have a `cam-03`, Veyviz still knows which one is meant because the service-client certificate supplies the tenant and the payload supplies the agent/floor.

## 3. Tenant Boundary Rule

The service-client certificate decides the tenant. Vendors must not send a different tenant in the body to switch tenants.

For a KGF service-client:

```text
Allowed: KGF cameras, KGF topology, KGF alerts, KGF Redis streams
Denied: Pukalakkatt cameras, Pukalakkatt topology, Pukalakkatt alerts, Pukalakkatt Redis streams
```

For a Pukalakkatt service-client:

```text
Allowed: Pukalakkatt cameras, Pukalakkatt topology, Pukalakkatt alerts, Pukalakkatt Redis streams
Denied: KGF cameras, KGF topology, KGF alerts, KGF Redis streams
```

## 4. Vendor Startup Sequence

The vendor must start with topology. Do not hardcode camera IDs from memory or screenshots.

Startup:

```http
GET https://hubingest.veyviz.com/ingest-api/api/topology/snapshot
Auth: service-client mTLS certificate
```

The vendor should build a local dictionary:

```text
canonical camera id -> cameras[].id
short camera id -> cameras[].cameraId
agent/floor id -> cameras[].agentId
site id -> cameras[].siteId
zone id -> cameras[].zoneId
stream policy -> cameras[].streamPolicy
published calibration -> cameraCalibrations[] by registryId
```

Example topology camera:

```json
{
  "id": "full-screen-cinemas-ground-cam-03",
  "cameraId": "cam-03",
  "agentId": "full-screen-cinemas-ground",
  "siteId": "full-screen-cinemas",
  "zoneId": "kgf-entry-zone",
  "name": "cam-03",
  "permitted": true,
  "streamPolicy": {
    "sdEnabled": true,
    "aiHdEnabled": true,
    "version": 7
  }
}
```

Loop:

```http
GET https://hubingest.veyviz.com/ingest-api/api/topology/changes?after=<cursor>&limit=500
Auth: service-client mTLS certificate
```

If the cursor is too old or invalid, the vendor must reload the snapshot and continue from the new `nextCursor`.

Plain English: snapshot is "give me the whole world I am allowed to see." Changes is "tell me what changed since the last cursor."

## 5. RTSP `hd_ai` Read Flow

Live feed access is not a permanent RTSP password. The AI service asks Hub for a short-lived read ticket.

Step 1: choose a camera from topology where:

```text
cameras[].permitted = true
cameras[].streamPolicy.aiHdEnabled = true
```

Step 2: call the machine-friendly ticket endpoint:

```http
GET https://hub.veyviz.com/web-api/live/client/rtsp-access?agentId=full-screen-cinemas-ground&cameraId=cam-03&variant=hd_ai
Authorization: Bearer <access-token>
```

Step 3: Hub checks:

```text
tenant identity
service/user principal
camera permission
agent/camera path
variant = hd_ai
```

Step 4: Hub returns a short-lived RTSP URL/token.

Step 5: the AI service opens that returned RTSP URL immediately and refreshes before expiry.

Plain English: the vendor does not log in to the browser to fetch video. The vendor calls an API, gets a temporary RTSP ticket, and then reads the returned RTSP URL with VLC, ffprobe, OpenCV, GStreamer, or its AI runtime.

`hd_ai` is machine/service-client-only. It is not a browser, mobile, or ordinary
human-viewer stream. The bearer-authenticated read facade is separate from the mTLS
trusted-ingest edge: a bearer token does not replace the certificate for alert
ingest, and the certificate does not automatically authorize camera reads.

The read ticket expires in no more than 120 seconds. Use the returned `expiresAt`
or `expiresInSec`, open it immediately, and never persist or log the RTSP ticket
password.

## 6. Alert Ingest

Endpoint:

```http
POST https://hubingest.veyviz.com/ingest-api/api/media/alerts
Auth: service-client mTLS certificate
```

Preferred payload:

```json
{
  "alertId": "kgf-cam03-test-0001",
  "type": "crowd_threshold_exceeded",
  "severity": "medium",
  "category": "occupancy",
  "timestamp": 1780000000000,
  "camera": {
    "id": "full-screen-cinemas-ground-cam-03",
    "name": "cam-03"
  },
  "floor": {
    "id": "full-screen-cinemas-ground",
    "name": "Ground"
  },
  "zone": {
    "id": "kgf-entry-zone",
    "name": "Entrance"
  },
  "snapshot": {
    "bucket": "tenant-approved-alerts-bucket",
    "objectKey": "tenants/kgf-studio/alerts/kgf-cam03-test-0001.jpg"
  },
  "metadata": {
    "source": "vendor-ai",
    "sourceCameraId": "cam-03",
    "agentId": "full-screen-cinemas-ground",
    "registryId": "full-screen-cinemas-ground-cam-03",
    "confidence": 0.91
  }
}
```

Supported short-form payload:

```json
{
  "alertId": "kgf-cam03-test-0002",
  "type": "crowd_threshold_exceeded",
  "severity": "medium",
  "category": "occupancy",
  "timestamp": 1780000000000,
  "camera": { "id": "cam-03" },
  "floor": { "id": "full-screen-cinemas-ground" },
  "zone": { "id": "kgf-entry-zone" },
  "snapshot": {
    "bucket": "tenant-approved-alerts-bucket",
    "objectKey": "tenants/kgf-studio/alerts/kgf-cam03-test-0002.jpg"
  }
}
```

Required behavior:

- `alertId` should be stable across retries.
- `camera.id` should be `cameras[].id` from topology when possible.
- If `camera.id` is only `cameras[].cameraId`, then `floor.id` must be `cameras[].agentId`.
- The tenant comes from the service-client identity, not from the body.
- Object keys must stay inside the tenant-approved storage prefix.

Media handoff reality:

- Current production alert ingest is an object-reference contract. The alert POST does not upload image or video bytes.
- `snapshot.bucket` plus `snapshot.objectKey` must point to media that already exists in approved object storage.
- `alertRecording.bucket` plus `alertRecording.objectKey` works the same way for optional clips.
- In the current `vevyiz-tenants` cell, approved alert media uses bucket `vevyiz-tenants-alerts` and tenant-scoped object prefixes such as `tenants/kgf-studio/alerts/...` or `tenants/pukalakkatt-builders/alerts/...`.
- Preferred vendor upload model: ask Veyviz for a short-lived upload URL, upload the media with `PUT`, then post the alert with the returned bucket/objectKey.
- Direct GCS prefix write can still be used for trusted/staged integrations, but vendors should receive only the minimum object-store permission required for their tenant prefix. For a direct GCS handoff that usually means create-only access to `tenants/<tenantId>/alerts/...`; list, delete, cross-tenant prefixes, and bucket-wide admin access are not required.
- Veyviz owns dashboard/API readback. After ingest stores the bucket and object key, the browser reads alert snapshots and clips through authenticated Veyviz media proxy routes. Vendors should not send signed read URLs in the alert payload.
- The upload URL endpoint is source-backed by API Gateway and requires the same service-client mTLS identity plus `alerts.ingest.write` permission as alert ingest. It also requires the Terraform-owned `api-gateway-alerts` GCS signing/object IAM to be applied before live use.

Plain English: the alert endpoint is "save this alert and point to this already-stored evidence," not "receive and store this image/video file." A vendor-realistic media test must use the same storage handoff the vendor will use in production.

Signed upload URL sequence:

```text
AI asks Veyviz for upload URL
Veyviz returns short-lived upload URL
AI uploads image/video before expiry
AI posts alert with bucket/objectKey
Dashboard asks Veyviz for alert
Veyviz serves evidence through an authenticated media proxy
UI shows preview without exposing direct GCS signed-read URLs
```

Copy/paste vendor instruction for signed upload URL flow:

```text
Veyviz alert media upload handoff

1. Ask Veyviz for a short-lived alert media upload URL over service-client mTLS:

   POST https://hubingest.veyviz.com/ingest-api/api/media/alerts/upload-url

   Request body for a snapshot:

   {
     "alertId": "vendor-alert-0001",
     "kind": "snapshot",
     "contentType": "image/jpeg",
     "fileName": "snapshot.jpg",
     "ttlSeconds": 300
   }

   Request body for an optional video clip:

   {
     "alertId": "vendor-alert-0001",
     "kind": "alertRecording",
     "contentType": "video/mp4",
     "fileName": "clip.mp4",
     "ttlSeconds": 300
   }

2. Veyviz responds with:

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

3. Upload the media before expiry:

   PUT <uploadUrl>
   Content-Type: image/jpeg
   <raw image bytes>

   The Content-Type header must match exactly what Veyviz returned.

4. After the upload succeeds, call:

   POST https://hubingest.veyviz.com/ingest-api/api/media/alerts

5. In the alert payload, send only the returned bucket/object references:

   "snapshot": {
     "bucket": "vevyiz-tenants-alerts",
     "objectKey": "tenants/kgf-studio/alerts/vendor-alert-0001/snapshot.jpg"
   }

   "alertRecording": {
     "bucket": "vevyiz-tenants-alerts",
     "objectKey": "tenants/kgf-studio/alerts/vendor-alert-0001/clip.mp4",
     "durationSeconds": 10
   }

6. Veyviz will serve authorized dashboard/API reads through Product-owned media proxy routes.
   Your service must not put signed read URLs, public URLs, or raw image/video bytes in the alert ingest request.

Rules:
- The upload URL is short-lived. Request a fresh URL for each media object.
- Do not reuse one tenant's upload URL or bucket/objectKey for another tenant.
- The object key tenant prefix is created from the authenticated service-client tenant, not from a caller-controlled body field.
- The same `alertId` may be used independently by two tenants, but the returned object keys must stay in separate tenant prefixes.
- Do not upload after the expiry time.
- Do not send public URLs or signed read URLs to Veyviz.
- Do not upload to a bucket or prefix that Veyviz did not return.
```

Durable recovery responsibility:

- Veyviz's Alerts outbox starts only after the final alert request is accepted and
  persisted. Until then the AI service must retain the event and media state in its
  own tenant-partitioned durable outbox.
- Keep the same `alertId` through every retry.
- On expired upload URL, request another URL for the same ID and media kind.
- If bytes uploaded but final alert ingest failed transiently, reuse the exact
  returned bucket and object key and retry final ingest.
- Retry `429`, `503`, and transport failure with bounded backoff and jitter.
- On `400 application/problem+json`, correct the fields named in `errors[].path`
  and `errors[].message`; do not create a replacement alert ID.
- An inactive or revoked service-client identity is a `401` repair or rotation
  condition. Certificate-status-authority unavailable is a retryable `503`; it
  does not require deleting or re-enrolling the service client.

How upload access is granted:

```text
There are only two approved upload models.

Model A: Direct GCS prefix upload

The AI vendor gives Veyviz its Google principal, for example:

serviceAccount:vendor-ai-prod@vendor-project.iam.gserviceaccount.com

Veyviz grants that principal create-only access to one tenant prefix, for example:

Bucket:
vevyiz-tenants-alerts

Allowed prefix:
tenants/kgf-studio/alerts/

Result:
The vendor can upload:
gs://vevyiz-tenants-alerts/tenants/kgf-studio/alerts/<alert-id>/snapshot.jpg

The vendor cannot list the bucket, read existing objects, delete objects, or upload to:
tenants/pukalakkatt-builders/...

Model B: Veyviz signed upload URL

The AI vendor does not get direct GCS IAM.
Instead, the vendor calls a Veyviz service-client API to request a short-lived upload URL.
The vendor uploads the file to that one URL.
The vendor then posts the returned bucket/objectKey to the alert ingest API.

Status today:
This model is implemented in source and must be used only after the API Gateway image, Helm release, and Terraform-owned `api-gateway-alerts` GCS signing/object IAM have been deployed and live-proven.

Model B is the preferred vendor handoff after the rollout is deployed and proven.
Model A remains valid for operator-approved staging or trusted integrations that already have scoped object-store write authority.
```

## 7. Calibration Empty State

If topology returns no `cameraCalibrations[]` row for a camera, that means no published geometry is available to the AI service.

AI can still read video, but line/perimeter analytics should not claim geometry-backed decisions until calibration is published.

Normal empty state:

```text
Tenant admin has not drawn or published line/perimeter geometry.
Topology snapshot cameraCalibrationCount = 0.
Vendor should not invent lineId, polygonId, ruleId, or geometryId.
```

Veyviz bug state:

```text
Tenant UI shows published calibration for the same tenant/camera.
Topology snapshot still omits that camera calibration.
```

In that case, report the topology snapshot response and the camera id to Veyviz.

## 8. Watchlist Empty State

If watchlist snapshot returns zero people, that is normal when the tenant has not uploaded subjects.

Normal empty state:

```text
No people uploaded in the tenant watchlist.
GET /ingest-api/api/watchlist/snapshot returns an empty people list.
```

Veyviz bug state:

```text
Tenant UI shows people/subjects.
The same tenant service-client snapshot returns zero people.
```

Watchlist webhook delivery is a wake-up signal. Vendors must still support snapshot plus changes recovery:

```http
GET /ingest-api/api/watchlist/snapshot
GET /ingest-api/api/watchlist/changes?after=<cursor>&limit=500
```

## 8A. Live Watchlist Match Alerts

When AI detects a watched person in a live feed, it must create a normal Veyviz alert with `type = watchlist_match`.

The alert must include:

- stable `alertId`
- camera/floor/zone ids from topology
- snapshot media `bucket` and `objectKey`
- optional alert recording `bucket` and `objectKey`
- the matched Watchlist person id in an explicit field

Accepted explicit person-id fields:

```text
watchlistPersonId
personId
matchedPersonId
watchlist.personId
watchlist.id
watchlistPerson.id
matchedPerson.id
```

Preferred payload shape:

```json
{
  "alertId": "watchlist-cam01-20260709-001",
  "type": "watchlist_match",
  "severity": "high",
  "category": "suspicious",
  "timestamp": 1783577931833,
  "camera": {
    "id": "pukalakkatt-builders-edappally-stairs-cam-01",
    "name": "cam-01"
  },
  "floor": {
    "id": "pukalakkatt-builders-edappally",
    "name": "Edappally"
  },
  "zone": {
    "id": "pukalakkatt-builders-edappally-stairs-stairs",
    "name": "Entrance"
  },
  "snapshot": {
    "bucket": "vevyiz-tenants-alerts",
    "objectKey": "tenants/pukalakkatt-builders/alerts/watchlist-cam01-20260709-001/snapshot.jpg"
  },
  "alertRecording": {
    "bucket": "vevyiz-tenants-recordings",
    "objectKey": "tenants/pukalakkatt-builders/recordings/pukalakkatt-builders-edappally-stairs-cam-01/watchlist-cam01-20260709-001/clip.mp4"
  },
  "watchlistPersonId": "c8c9edf2-b73f-4cf1-8884-9c1acaa8c307",
  "metadata": {
    "source": "vendor-ai",
    "score": 0.6,
    "matchType": "face"
  }
}
```

Temporary migration behavior:

- Veyviz may bind a match if the only person id is a UUID in `metadata.tags`.
- Veyviz validates that UUID against the same tenant Watchlist before creating the match row.
- This fallback exists so current AI rows can be rescued while AI updates payloads.
- Do not rely on `summary` text or person names. Names are not stable identifiers.

Operator result:

- Alerts page shows the source `watchlist_match` alert.
- Watchlist page shows the person's match history.
- Person click opens all match entries.
- Match click opens the linked alert evidence through Veyviz private media proxy.
- If no snapshot was uploaded, Product can show the match but cannot show an evidence image.

Plain English: Watchlist sync gives AI the person id. Live alert ingest must send that same person id back when a match happens.

## 9. Redis Publisher Handoff

Redis publisher access is separate from service-client mTLS. Do not use the service-client certificate or `service-client-ca.pem` for Redis.

Network:

```text
Host: veyviz-tenants-redis-publisher.tail4507f4.ts.net
Port: 16379
Protocol: rediss
DB: 0
TLS: required
CA file: veyviz-redis-ca.crt
```

Allowed Redis commands:

```text
XADD
PING
HELLO
```

Not allowed:

```text
XREAD
GET
SET
DEL
SCAN
CONFIG
FLUSHALL
raw shared stream writes
cross-tenant stream writes
```

Every `XADD` must include:

```text
publisher_username=<assigned Redis username>
meta=<JSON payload>
```

KGF publisher:

```text
Tenant: kgf-studio
Username: redis_test_writer
Redis URL:
rediss://<redis-username>:<one-time-password>@veyviz-tenants-redis-publisher.tail4507f4.ts.net:16379/0

The one-time password is delivered only through the approved credential channel. Do not place it in this handoff, source control, logs, or test artifacts.

Allowed streams:
tenant:kgf-studio:img:stream
tenant:kgf-studio:analytics:footfall
tenant:kgf-studio:analytics:stream
tenant:kgf-studio:analytics:perimeter
tenant:kgf-studio:analytics:lnpr
```

Pukalakkatt publisher:

```text
Tenant: pukalakkatt-builders
Username: redis_pukalakkat_test_writer
Redis URL:
rediss://<redis-username>:<one-time-password>@veyviz-tenants-redis-publisher.tail4507f4.ts.net:16379/0

The one-time password is delivered only through the approved credential channel. Do not place it in this handoff, source control, logs, or test artifacts.

Allowed streams:
tenant:pukalakkatt-builders:img:stream
tenant:pukalakkatt-builders:analytics:footfall
tenant:pukalakkatt-builders:analytics:stream
tenant:pukalakkatt-builders:analytics:perimeter
tenant:pukalakkatt-builders:analytics:lnpr
```

Python occupancy example:

```python
import json
import ssl
import time

import redis

TENANT_ID = "kgf-studio"
USERNAME = "redis_test_writer"
PASSWORD = "PASTE_ONE_TIME_PASSWORD"
HOST = "veyviz-tenants-redis-publisher.tail4507f4.ts.net"
PORT = 16379
CA_FILE = "./veyviz-redis-ca.crt"

r = redis.Redis(
    host=HOST,
    port=PORT,
    db=0,
    username=USERNAME,
    password=PASSWORD,
    ssl=True,
    ssl_cert_reqs=ssl.CERT_REQUIRED,
    ssl_ca_certs=CA_FILE,
    decode_responses=True,
)

print(r.ping())

payload = {
    "kind": "occupancy",
    "tenant_id": TENANT_ID,
    "agent_id": "full-screen-cinemas-ground",
    "camera_id": "cam-03",
    "people_count": 4,
    "video_ts_ms": int(time.time() * 1000),
    "zone_id": "kgf-entry-zone",
    "zones_now": "Entrance",
    "overcrowd": False,
}

r.xadd(
    f"tenant:{TENANT_ID}:img:stream",
    {
        "publisher_username": USERNAME,
        "meta": json.dumps(payload, separators=(",", ":")),
    },
    maxlen=20000,
    approximate=True,
)
```

## 10. What Each Redis Stream Means

| Stream                                | Use                                                     |
| ------------------------------------- | ------------------------------------------------------- |
| `tenant:<tenant>:img:stream`          | Occupancy/current people count                          |
| `tenant:<tenant>:analytics:footfall`  | Footfall in/out counts                                  |
| `tenant:<tenant>:analytics:perimeter` | Perimeter or zone analytics                             |
| `tenant:<tenant>:analytics:lnpr`      | LNPR/LPR recognition stream                             |
| `tenant:<tenant>:analytics:stream`    | Agreed general analytics only, not arbitrary debug JSON |

Redis publisher credentials are write-only. Vendors must not read Redis streams for topology, watchlist, alert status, or dashboard state.

## 11. Manual Acceptance Checklist

Topology:

- KGF service-client snapshot shows only KGF sites, agents, zones, cameras, and calibrations.
- Pukalakkatt service-client snapshot shows only Pukalakkatt data.
- KGF cannot fetch Pukalakkatt topology with the same certificate.

RTSP:

- KGF service/client can request `hd_ai` ticket for KGF `cam-03`.
- A human or browser principal cannot request `hd_ai`.
- Redacted ticket evidence shows an expiry of no more than 120 seconds.
- The returned RTSP URL opens with an external RTSP client before expiry.
- The same principal cannot read a wrong-tenant camera path.

Alerts:

- KGF alert with canonical camera id succeeds.
- KGF alert with `camera.id=cam-03` and `floor.id=full-screen-cinemas-ground` succeeds.
- Wrong floor/agent or unknown camera returns a caller-fixable `400`, not a generic `500`.
- The `400` evidence is `application/problem+json` with a field path and message,
  and the corrected request succeeds with the same `alertId`.
- Expired-upload and uploaded-but-not-accepted recovery preserve the same `alertId`
  without a duplicate business alert.
- Inactive-certificate `401` and certificate-authority-unavailable `503` are
  handled differently.
- The KGF alert appears only in KGF Alerts/Dashboard.
- The same proof token is absent in Pukalakkatt.

Redis:

- KGF Redis publisher can `PING`.
- KGF Redis publisher can `XADD` to KGF tenant-prefixed streams.
- KGF Redis publisher cannot write Pukalakkatt streams.
- KGF Redis publisher cannot write raw shared streams such as `img:stream` or `analytics:lnpr`.
- Redis read attempts are denied by design.

Calibration/watchlist:

- Empty calibration is accepted only when no calibration is published in that tenant.
- Empty watchlist is accepted only when no people/subjects are uploaded in that tenant.
- If UI has data but service-client snapshot omits it, report the snapshot and tenant/camera/person evidence to Veyviz.

## 12. Vendor Must Not Do

- Do not hardcode camera IDs without first reading topology.
- Do not send display labels where IDs are required.
- Do not use one tenant credential for another tenant.
- Do not put Redis passwords in source code, Git, tickets, or chat.
- Do not use service-client mTLS credentials as Redis credentials.
- Do not read Veyviz Redis streams.
- Do not invent calibration line IDs, polygon IDs, rule IDs, or geometry IDs.
- Do not retry failed alert ingest with a new `alertId`; retry with the same stable `alertId`.
- Do not use `hd_ai` from a browser, mobile app, or human-user principal.
- Do not send bearer tokens, ticket passwords, private keys, full certificate PEM,
  or signed upload URLs as acceptance evidence.
