# External Service Sync Handoff

Date: 2026-04-15
Target environment: `https://app.example.test`
Tenant used in current production examples: `demo`
GCP project: `veyviz-phase-3`

This document is the step-by-step handoff for an external machine service that needs to:

- read watchlist snapshot and delta sync
- read topology snapshot and delta sync
- optionally receive signed webhook wake-up notifications for either domain

For canonical schemas and retry semantics, also read:

- [external-service-ingest-spec.md](./external-service-ingest-spec.md)
- [external-service-ingest-guide.md](./external-service-ingest-guide.md)

## 0. Choose The Integration Shape First

Do not start implementation until you decide which of these you are actually building:

### 0.1 Alerts and recordings producer

This is the smaller integration.

Your service:

- uploads media first
- then calls the ingest API with `bucket` and `objectKey`

Important operational rule:

- alerts and recordings ingest accepts metadata plus `bucket` and `objectKey`; upload the bytes first with the matching upload-url endpoint or an approved scoped bucket writer
- if your runtime cannot use the upload-url endpoint and does not already have bucket write authority or a separate staging workflow, this path is blocked operationally even if your API client code is correct

### 0.2 Watchlist or topology consumer

This is not a simple API client.
It is a stateful sync subsystem inside your AI service.

Your service must implement:

- durable cursor storage per domain
- local cache or replica for watchlist faces and topology objects
- snapshot bootstrap
- delta apply logic
- watchlist `410 Gone` recovery
- periodic polling even if webhooks are enabled
- webhook signature verification and replay-window checks if webhooks are enabled
- cache refresh logic for facebank or topology state when changes arrive

### 0.3 Combined producer plus consumer

If your AI service both sends alerts or recordings and consumes watchlist or topology, treat these as two separate subsystems with separate failure handling.

## 1. Ask Veyviz For The Onboarding Inputs

Before your service connects, ask the Veyviz team for:

1. `tenantId`
2. `clientId`
3. a one-time `bootstrapToken`
4. permission grants:
   - `watchlist.sync.read` if you will read watchlist
   - `topology.sync.read` if you will read topology
   - `service_identity.cert_rotation.execute` if you will rotate your certificate yourself
5. the CA certificate returned in the bootstrap-token response
6. the storage authority model if you will send alerts or recordings:
   - direct write access to a Veyviz-managed bucket or prefix
   - or a separate staging workflow that uploads media before ingest
7. if you want webhooks, the approved callback base URL and the secret reference that Veyviz will store for your subscription

Important identity note:

- the `clientId` in this flow is a Hub service-client identity, not a Keycloak realm client that you create in the `demo` tenant
- a Keycloak bearer token may still be used by a Veyviz admin to issue the one-time bootstrap token
- the steady-state machine traffic itself uses the service-client certificate that comes from the bootstrap exchange

## 2. Bootstrap The Client Certificate

The first certificate is issued in two steps.

### 2.1 Admin side

Veyviz issues a bootstrap token through:

```text
POST https://app.example.test/web-api/service-clients/bootstrap-token
```

The response includes:

- `bootstrapEndpoint`
- `rotateEndpoint`
- `watchlistSnapshotEndpoint`
- `watchlistChangesEndpoint`
- `topologySnapshotEndpoint`
- `topologyChangesEndpoint`
- `aiRuleMeasurementsIngestEndpoint`

### 2.2 External service side

Generate your private key locally, create a CSR, then call:

```text
POST https://app.example.test/ingest-bootstrap/api/service-clients/bootstrap-cert
```

Send:

```json
{
  "clientId": "your-service-client-id",
  "bootstrapToken": "the-one-time-token",
  "csr": "-----BEGIN CERTIFICATE REQUEST-----\n...\n-----END CERTIFICATE REQUEST-----\n"
}
```

Store these files securely:

- `service-client.crt`
- `service-client.key`
- `service-client-ca.pem`

Use them on every `ingest-api` request.

## 3. Read Watchlist Sync

Start with a full snapshot:

```powershell
curl --cert service-client.crt --key service-client.key --cacert service-client-ca.pem `
  "https://app.example.test/ingest-api/api/watchlist/snapshot"
```

Persist `data.nextCursor`, then read deltas:

```powershell
curl --cert service-client.crt --key service-client.key --cacert service-client-ca.pem `
  "https://app.example.test/ingest-api/api/watchlist/changes?after=<saved-cursor>&limit=100"
```

Important watchlist rules:

- persist the cursor exactly as returned
- delta events are `watchlist.person.upsert` and `watchlist.person.delete`
- watchlist face attachments include a durable `storage` reference when Hub stores the face in GCS
- use Hub-owned `attachment.storage.provider=gcs`, `bucket`, and `objectKey` to refresh your local AI facebank; signed attachment URLs are convenience links and may expire
- if the API returns `410 Gone`, your cursor is older than retained watchlist stream history
- on `410 Gone`, fetch a fresh snapshot and restart from its `nextCursor`
- update your local facebank or watchlist cache from snapshot plus deltas rather than assuming the webhook body alone is sufficient state

## 4. Read Topology Sync

Start with a full snapshot:

```powershell
curl --cert service-client.crt --key service-client.key --cacert service-client-ca.pem `
  "https://app.example.test/ingest-api/api/topology/snapshot"
```

Persist `data.nextCursor`, then read deltas:

```powershell
curl --cert service-client.crt --key service-client.key --cacert service-client-ca.pem `
  "https://app.example.test/ingest-api/api/topology/changes?after=<saved-cursor>&limit=100&entityTypes=site,zone,camera,cameraCalibration"
```

Important topology rules:

- topology cursors are tenant-scoped monotonic sequence strings
- snapshot data includes latest published camera calibrations in `data.cameraCalibrations`
- delta events are `topology.site.*`, `topology.zone.*`, `topology.camera.*`, and `topology.cameraCalibration.*`
- payloads expose external sync fields only
- raw RTSP credentials, signed stream URLs, frame image bytes, internal runtime state, and raw Mongo documents are intentionally not part of the contract
- update your local topology cache from snapshot plus deltas rather than treating webhook delivery as the source of truth
- cache calibration by `registryId + calibrationVersion`, and replace the active camera calibration when a higher published version arrives

## 5. Optional: Enable Signed Webhooks

Use webhooks only as a wake-up signal. Your recovery path must still be:

1. snapshot
2. save cursor
3. consume delta changes
4. on missed webhook or cursor issue, recover with snapshot plus delta

Canonical admin routes:

- `GET /web-api/integrations/<clientId>/watchlist`
- `PUT /web-api/integrations/<clientId>/watchlist`
- `GET /web-api/integrations/<clientId>/topology`
- `PUT /web-api/integrations/<clientId>/topology`

Compatibility aliases:

- `GET|PUT /web-api/service-clients/<clientId>/watchlist-sync`
- `GET|PUT /web-api/service-clients/<clientId>/topology-sync`

Recommended payload shape for subscription updates:

```json
{
  "enabled": true,
  "webhookUrl": "https://receiver.example.com/veyviz/watchlist",
  "signingSecretRef": "env:EXT_SYNC_SIGNING_SECRET",
  "subscribedEvents": ["watchlist.person.upsert", "watchlist.person.delete"],
  "replayWindowSeconds": 300
}
```

For topology, use the same shape with topology event names.

## 6. Callback URL Rules

Your callback URL may use:

- an internal GCP IP
- an external IP
- a public hostname

But all of these are allowed only when every condition below is true:

1. the URL is `https://...`
2. the base URL is allowlisted by Veyviz
3. the dispatcher can route to it from the Veyviz runtime
4. the server certificate is trusted by the dispatcher CA bundle
5. the URL does not contain embedded credentials
6. the URL does not contain a query string or fragment

## 7. Verify The Signature

Each webhook includes:

- `X-Veyviz-Event-Id`
- `X-Veyviz-Event-Type`
- `X-Veyviz-Timestamp`
- `X-Veyviz-Signature`
- `X-Veyviz-Replay-Window-Seconds`
- `X-Veyviz-Domain`
- `X-Veyviz-Cursor`

Verify the signature as:

```text
HMAC-SHA256(signingSecret, eventId + "." + timestamp + "." + rawRequestBody)
```

The request body is the same change event shape returned by the matching `/changes` route.

## 8. Production Cutover Checklist

Before go-live, confirm:

1. if you send alerts or recordings, the matching upload-url or scoped bucket writer flow is working before ingest calls begin
2. snapshot read succeeds for every sync domain you use
3. delta read succeeds from a saved cursor
4. watchlist consumers recover correctly from `410 Gone`
5. webhook signature verification passes
6. your webhook handler returns `2xx` only after you have durably accepted the event
7. your service can rebuild state from snapshot plus delta without any webhook dependency
8. certificate rotation has been rehearsed with `POST /ingest-api/api/service-clients/rotate-cert`

## 9. Recommended Consumer Pattern

The safest consumer loop is:

1. fetch snapshot
2. build local state
3. save `nextCursor`
4. poll `/changes`
5. if webhook arrives, wake the poller immediately
6. if poll fails or cursor is invalid, restart from snapshot

That pattern works the same way for both watchlist and topology and hides the fact that Veyviz stores those domains on different internal backends.
