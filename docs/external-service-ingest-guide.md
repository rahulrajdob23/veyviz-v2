# External Service Ingest Runbook

This is the validated environment runbook for external machine services that need to push occupancy, analytics, alerts, recordings, or forensics callbacks into the currently deployed Veyviz Hub environment, and for external machine consumers that need to read watchlist or topology snapshot and delta sync from it.

This document is intentionally environment-specific.

For the reusable integration contract, request and response schemas, retry rules, and delivery semantics, use:

- [external-service-ingest-spec.md](./external-service-ingest-spec.md)

This runbook is based on the flow validated against:

- host: `https://app.example.test`
- validation date: April 14, 2026 IST
- validation path used by Veyviz: external workstation only, not from the VM or any container

Important boundary:

- this runbook proves the deployed Veyviz side from an external path
- it does not prove the exact same path from the vendor's production environment
- the external team must still rerun the same contract from their own deployment environment before go-live

Current production networking model:

- occupancy and analytics are written to Redis over Tailscale only
- alerts, recordings, watchlist snapshot and delta sync, topology snapshot and delta sync, and forensics callbacks are written to `ingest-api` over mTLS
- nothing in this guide requires shell access to the Veyviz VM

Topology sync rollout note:

- watchlist snapshot and delta sync were validated against the live environment before April 15, 2026
- topology snapshot and delta sync are part of the April 15, 2026 rollout and must be revalidated from the external service environment after deployment

## 0A. Integration sizing before you start

The external team should classify the work up front instead of assuming all of these are the same size.

### 0A.1 Alerts and recordings producer

This is an ingest integration.

Your runtime:

- uploads media first
- then sends ingest metadata that points at the uploaded object

Important blocker:

- the ingest API does not upload the file for you
- if the runtime does not have direct bucket write authority or a separate staging workflow, the alerts or recordings path is blocked operationally even if the HTTP client is correct

### 0A.2 Watchlist or topology consumer

This is a sync subsystem, not a simple read-only API client.

Your runtime must include:

- durable cursor storage per domain
- local cache refresh for facebank or topology state
- snapshot bootstrap
- delta replay
- watchlist `410 Gone` recovery
- webhook signature verification and replay-window checks if webhook delivery is enabled
- periodic poll recovery even when webhooks are enabled

### 0A.3 Combined AI integration

If the AI runtime both consumes watchlist or topology and sends alerts or recordings, treat those as separate subsystems with separate operational dependencies.

## 0. Exact validated environment values

For current GKE production values, tenant/cell operations, and AI runtime partitioning rules, do not use the example values in this guide directly. Use the endpoint bundle returned by service-client bootstrap and read:

- [GKE AI Service Integration Bible](./gke-ai-service-integration-bible.md)

Use the values in this section for the currently validated live environment.

Do not copy `hub.example.test` from generic templates such as `.env.vm.example` if your target is the currently validated public deployment.
For the environment validated in this runbook, the real public host is `app.example.test`.

### 0.1 Public host and tenant values

| Item                          | Exact validated value                                         |
| ----------------------------- | ------------------------------------------------------------- |
| Public product host           | `https://app.example.test`                                    |
| Keycloak public base          | `https://app.example.test/keycloak`                           |
| Dedicated Keycloak admin host | `https://idp-admin.veyviz.com/keycloak/admin/master/console/` |
| Keycloak realm                | `demo`                                                        |
| Default tenant id             | `demo`                                                        |
| Public machine ingest base    | `https://app.example.test/ingest-api`                         |
| Public bootstrap base         | `https://app.example.test/ingest-bootstrap`                   |

Use these hosts for different purposes:

- `https://app.example.test/keycloak`
  - use this for public Keycloak realm endpoints such as:
    - token
    - jwks
    - well-known OpenID configuration
- `https://idp-admin.veyviz.com/keycloak/admin/master/console/`
  - use this only for Keycloak admin-console work such as:
    - viewing or rotating a client secret
    - creating or editing a Keycloak client
  - this host is admin-only and is additionally gated before you reach the Keycloak admin console

### 0.2 Exact validated public machine endpoints

| Purpose                     | Exact validated URL                                                            | Method |
| --------------------------- | ------------------------------------------------------------------------------ | ------ |
| Admin bootstrap-token issue | `https://app.example.test/web-api/service-clients/bootstrap-token`             | `POST` |
| Bootstrap first certificate | `https://app.example.test/ingest-bootstrap/api/service-clients/bootstrap-cert` | `POST` |
| Rotate certificate          | `https://app.example.test/ingest-api/api/service-clients/rotate-cert`          | `POST` |
| Alert ingest                | `https://app.example.test/ingest-api/api/media/alerts`                         | `POST` |
| Recording ingest            | `https://app.example.test/ingest-api/api/media/recordings`                     | `POST` |
| Watchlist snapshot          | `https://app.example.test/ingest-api/api/watchlist/snapshot`                   | `GET`  |
| Watchlist delta             | `https://app.example.test/ingest-api/api/watchlist/changes`                    | `GET`  |
| Topology snapshot           | `https://app.example.test/ingest-api/api/topology/snapshot`                    | `GET`  |
| Topology delta              | `https://app.example.test/ingest-api/api/topology/changes`                     | `GET`  |
| Calibration readiness       | `https://app.example.test/ingest-api/api/topology/calibration-readiness`       | `POST` |
| Forensics callback          | `https://app.example.test/ingest-api/api/forensics/callbacks/search-results`   | `POST` |
| Forensics webhook alias     | `https://app.example.test/ingest-api/api/forensics/webhook`                    | `POST` |

### 0.3 Exact validated Redis and storage values

| Item                                    | Exact validated value          |
| --------------------------------------- | ------------------------------ |
| Redis tailnet host                      | `veyviz-hub.tail4507f4.ts.net` |
| Redis tailnet port                      | `16379`                        |
| Occupancy stream                        | `img:stream`                   |
| Analytics perimeter stream              | `analytics:perimeter`          |
| Analytics footfall stream               | `analytics:footfall`           |
| LNPR stream                             | `analytics:lnpr`               |
| GCP project used in external validation | `vevyiz-tenants`               |
| Alerts bucket                           | `vevyiz-tenants-alerts`        |
| Watchlist bucket                        | `vevyiz-tenants-watchlist`     |
| Recordings bucket                       | `vevyiz-tenants-recordings`    |
| Reports bucket                          | `vevyiz-tenants-reports`       |

Important LNPR rollout note:

- `analytics:lnpr` is still relevant as a legacy compatibility path during live rollout
- the canonical new external LPR write path is `POST https://app.example.test/ingest-api/api/lpr/recognitions`
- if an external service is replacing an already-live LNPR Redis producer, do not turn off `analytics:lnpr` until Veyviz explicitly approves that cutover
- for current rollout, an existing live integration may need to dual-write:
  - mTLS recognition POST to `/ingest-api/api/lpr/recognitions`
  - legacy Redis telemetry to `analytics:lnpr`

### 0.4 Exact validated topology ids used during external-machine testing

These are the exact ids that were used in the live external validation runs:

| Item                                                             | Exact validated value                    |
| ---------------------------------------------------------------- | ---------------------------------------- |
| Site id                                                          | `full_screen_cinemas`                    |
| Floor id                                                         | `full_screen_cinemas_ground`             |
| Floor name                                                       | `Ground Floor`                           |
| Zone id                                                          | `full_screen_cinemas_ground-entrance`    |
| Zone name                                                        | `Entrance`                               |
| Machine ingest camera id used in alert/recording calls           | `Gate-cam-01`                            |
| Camera display name used in payloads                             | `Gate Cam 01`                            |
| Canonical product camera id seen in some downstream UI/API views | `full_screen_cinemas_ground-Gate-cam-01` |

Important note about camera ids:

- the external alert and recording ingest runs succeeded using `Gate-cam-01`
- some downstream UI and analytics views expose the corresponding canonical topology camera id as `full_screen_cinemas_ground-Gate-cam-01`
- when in doubt, ask Veyviz for the exact ids your tenant should use instead of guessing from display labels

### 0.5 Exact Keycloak clients present in the validated environment

Current product-specific Keycloak clients visible in the validated environment:

- `hub-web`
- `hub-api`
- `hub-bridge`
- `hub-e2e`
- `ai-service`
- `ai-live-reader`

Built-in Keycloak clients also visible:

- `account`
- `account-console`
- `admin-cli`
- `broker`

What each one is for in plain language:

| Client id        | What it is for                                                          | Should an external vendor use it?                                                    |
| ---------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `hub-web`        | browser login client for the Veyviz web app                             | no, unless you are signing into the UI as a human                                    |
| `hub-api`        | API audience/resource client                                            | no, not as your normal login client                                                  |
| `hub-bridge`     | internal service-account client for Hub bridge traffic                  | no                                                                                   |
| `hub-e2e`        | test client                                                             | no                                                                                   |
| `ai-service`     | confidential service-account client for machine bearer-token flows      | yes, if Veyviz provisions this client to you for read-side or admin bearer-token use |
| `ai-live-reader` | current live-environment machine client used in some read-side examples | only if Veyviz explicitly provisions it to you                                       |

Most important rule:

- external write-side ingest over `ingest-api` does **not** use these Keycloak clients directly
- external write-side ingest uses the service-client certificate obtained through the bootstrap flow

### 0.6 Exact way each secret or credential is obtained

This section answers the practical question: where does each secret come from, who creates it, and who uses it.

#### 0.6.1 If you only need to send alerts, recordings, watchlist sync, or forensics callbacks

You do **not** need a Keycloak client secret for the write-side machine flow.

You need these instead:

- `clientId`
- `bootstrapToken`
- `service-client.crt`
- `service-client.key`
- `service-client-ca.pem`

How each one is obtained:

| Item                    | Who creates it                      | Where it is created or retrieved                                                                | When it is needed                  | Who uses it next           |
| ----------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------- | -------------------------- |
| `clientId`              | Veyviz onboarding admin or operator | chosen during onboarding                                                                        | before bootstrap-token issue       | admin and external service |
| `bootstrapToken`        | Veyviz onboarding admin or operator | `POST https://app.example.test/web-api/service-clients/bootstrap-token`                         | first certificate bootstrap only   | external service           |
| `service-client.key`    | external service itself             | generated locally by `service_client_bootstrap.py`                                              | during first certificate bootstrap | external service only      |
| `service-client.crt`    | Hub                                 | returned by `POST https://app.example.test/ingest-bootstrap/api/service-clients/bootstrap-cert` | after bootstrap token is issued    | external service           |
| `service-client-ca.pem` | Hub                                 | returned by bootstrap response and saved by the bootstrap script                                | before first mTLS call             | external service           |

Exact first-time sequence:

1. Veyviz operator chooses a machine name such as `vendor-face-ai-prod`.
2. Veyviz operator signs into the product as an admin and runs:
   - `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_issue_bootstrap_token.py`
3. That script saves a JSON file containing:
   - `clientId`
   - `tenantId`
   - `bootstrapToken`
   - `caCertificatePem`
   - endpoint URLs
4. The external service runs:
   - `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_bootstrap.py`
5. That script generates the private key locally and saves:
   - `service-client.key`
   - `service-client.crt`
   - `service-client-ca.pem`

#### 0.6.2 If you also need bearer-token machine reads, live RTSP tickets, or admin control-plane automation

Then you need a Keycloak client secret as well.

Exact current Keycloak client names in this environment:

- `ai-service`
- `ai-live-reader`

Which one to use:

- use `ai-service` for normal external machine bearer-token use unless Veyviz explicitly tells you to use a different client
- use `ai-live-reader` only when Veyviz has provisioned that exact client for your environment

How the client secret is obtained:

| Item                           | Who creates or controls it | Where it is retrieved                                                                                                       | When it is needed                                                        | Who uses it      |
| ------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------- |
| `ai-service` client secret     | Veyviz Keycloak admin      | `https://idp-admin.veyviz.com/keycloak/admin/master/console/` -> realm `demo` -> Clients -> `ai-service` -> Credentials     | only if the external service needs bearer-token flows                    | external service |
| `ai-live-reader` client secret | Veyviz Keycloak admin      | `https://idp-admin.veyviz.com/keycloak/admin/master/console/` -> realm `demo` -> Clients -> `ai-live-reader` -> Credentials | only if Veyviz explicitly provisions this client to the external service | external service |

The external service does **not** use:

- `hub-web`
- `hub-api`
- `hub-bridge`
- `hub-e2e`

Those are product or internal clients, not the normal external vendor clients.

#### 0.6.3 Redis external-writer credentials

These are needed only for the private Redis producer flows:

- occupancy
- analytics perimeter
- analytics footfall
- LNPR

Exact validated current username:

- `ai_occupancy_writer`

How the Redis credentials are obtained:

| Item                  | Who creates or controls it     | Where it is retrieved                                                   | When it is needed                                   | Who uses it      |
| --------------------- | ------------------------------ | ----------------------------------------------------------------------- | --------------------------------------------------- | ---------------- |
| Redis writer username | Veyviz platform or Redis owner | current runtime config value `REDIS_OCCUPANCY_WRITER_USERNAME`          | before any Redis publish test or production publish | external service |
| Redis writer password | Veyviz platform or Redis owner | GCP Secret Manager secret `veyviz-prod-redis-occupancy-writer-password` | before any Redis publish test or production publish | external service |
| Redis CA cert         | Veyviz platform or Redis owner | onboarding bundle or exported PEM file used by the Redis TLS listener   | before any Redis TLS connection                     | external service |

#### 0.6.4 GCS bucket and project values

These are not secrets, but they must still be handed over correctly because the ingest payloads reference them exactly.

Exact validated values:

- project: `vevyiz-tenants`
- alerts bucket: `vevyiz-tenants-alerts`
- watchlist bucket: `vevyiz-tenants-watchlist`
- recordings bucket: `vevyiz-tenants-recordings`
- reports bucket: `vevyiz-tenants-reports`

## 1. How to use this runbook

Use this document for:

- validated production hostnames
- current bucket names
- current port numbers
- operator scripts
- browser-side verification steps

Do not treat the hardcoded values in this document as the generic product contract.
Those values belong to this validated environment only.

### 1.1 Portable `testing_v2` bundle convention

When Veyviz sends you the validated test bundle, extract it anywhere and treat that extracted root as:

- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2`

The portable bundle root should include:

- `README.md`
- `requirements.txt`
- `run-manifest.json`

Do not treat any author-local `E:\...` path from earlier drafts as required.
The bundle you hand to vendors should exclude `__pycache__` and generated screenshots, logs, and result JSON files.

### 1.2 Read this before you try any URL manually

These three rules prevent the most common first-time mistakes:

1. Do not paste machine or admin API routes into the browser address bar and press Enter.
   The browser address bar sends a `GET` request.
   The important bootstrap and ingest routes here are `POST` routes that expect a JSON body.
   If you open them directly, a `404` or method error is expected.

2. Do not add the locale prefix such as `/en/` to the machine or admin API routes.
   Use:
   - `https://app.example.test/web-api/...`
   - `https://app.example.test/ingest-bootstrap/...`
   - `https://app.example.test/ingest-api/...`
     Do not use:
   - `https://app.example.test/en/web-api/...`
   - `https://app.example.test/en/ingest-api/...`

3. Keep the human routes and machine routes separate in your head.
   - `/web-api/...` is the session-backed admin or product API used by a logged-in Veyviz user
   - `/ingest-bootstrap/...` and `/ingest-api/...` are machine-facing routes used by the external service

Plain-language examples:

- `https://app.example.test/web-api/service-clients/bootstrap-token` is real, but it is a `POST` route.
  If you open it directly in the browser, you are sending the wrong HTTP method, so the product replies as if the route does not exist for that request.
- `https://app.example.test/ingest-bootstrap/api/service-clients/bootstrap-cert` is also real, but it is another `POST` route.
  It only works when the service sends a JSON body containing the bootstrap token, client id, and CSR.

## 2. What your service needs from Veyviz

Before you can send data, ask the Veyviz team for:

1. a tenant id
2. a Tailscale node identity approved to reach the Hub tailnet services
3. the Redis tailnet endpoint for stream publishing
4. the Redis writer username and password for AI stream publishing
5. the Redis CA certificate bundle used by the Hub Redis TLS listener
6. a service client id
7. a one-time bootstrap token
8. the permission set for your service client:
   - `alerts.ingest.write`
   - `recordings.ingest.write`
   - `forensics.callbacks.write` if you send forensics callbacks

- `watchlist.sync.read` if you read watchlist snapshot or delta sync
- `topology.sync.read` if you read topology snapshot or delta sync
- `topology.calibration_readiness.write` if you report AI calibration readiness
- `service_identity.cert_rotation.execute` if you rotate your own cert

9. the camera, floor, zone, and site ids you are allowed to reference
10. if you are using Veyviz-managed storage, the GCS bucket names you should upload to

Bootstrap tokens are single-use and short-lived. Use them immediately.

### 2.1 Human meaning of the bootstrap inputs

Before the first certificate can be issued, the Veyviz admin side creates a short-lived enrollment ticket for your machine service.

What `clientId` means:

- `clientId` is just the machine identity label Veyviz will use for this integration.
- It is not the name of a human user.
- It is not forced to match a Keycloak client.
- It is usually chosen as a clear machine name such as:
  - `vendor-face-ai-prod`
  - `store-12-lnpr-writer`
  - `external-ai-smoke-20260414-000411`

If you do not already have a name, use a descriptive one that answers:

- which vendor or system is this
- what does it do
- which environment is it for

What `ttlMinutes` means:

- `ttlMinutes` is how long the one-time bootstrap token stays usable.
- It is only the life of the temporary enrollment ticket.
- It is not the lifetime of the certificate.
- A typical safe value is `10`.

What the admin receives back:

- the application returns a JSON response immediately
- it is not emailed automatically
- it is not sent by any out-of-band channel automatically
- the validated helper script saves that JSON to disk so the next step can use it

The returned fields mean:

- `bootstrapToken`: the one-time enrollment secret used exactly once to get the first certificate
- `expiresAt`: when that one-time token stops working
- `caCertificatePem`: the service-client CA certificate the external machine must trust
- `bootstrapEndpoint`: where the first certificate request goes
- `rotateEndpoint`: where future certificate rotation goes
- `alertsIngestEndpoint`, `recordingsIngestEndpoint`, `watchlistSnapshotEndpoint`, `watchlistChangesEndpoint`, `topologySnapshotEndpoint`, `topologyChangesEndpoint`, `aiRuleMeasurementsIngestEndpoint`, `forensicsWebhookEndpoint`, `forensicsSearchResultsEndpoint`: the machine endpoints returned by the current deployment

### 2.2 Why Keycloak clients still exist if machine ingest uses mTLS

This environment uses two different identity systems because they solve two different problems.

Keycloak clients are still needed for:

- human login to the Veyviz UI
- browser-backed product APIs
- admin automation
- other bearer-token-based service flows

mTLS service-client certificates are used for:

- machine alert ingest
- machine recording ingest
- watchlist snapshot and delta sync
- forensics callbacks

So the presence of Keycloak clients does not mean alert upload should use bearer tokens.
It means the product has normal OIDC clients for user and service-account flows, while the write-side machine ingress uses certificates.

## 3. Supported machine interfaces

There are two different external integration paths.

Use Redis over tailnet for:

- occupancy (`img:stream`)
- analytics (`analytics:perimeter`, `analytics:footfall`)
- LNPR telemetry (`analytics:lnpr`)

Use the public mTLS ingress for:

- alerts
- recordings
- watchlist snapshot and delta sync
- forensics callbacks

### 3.1 Tailnet Redis stream endpoint

Current validated production endpoint:

- host: `veyviz-hub.tail4507f4.ts.net`
- port: `16379`
- transport: Redis TLS
- authentication: dedicated ACL writer user

The validated dedicated writer user can publish to:

- `img:stream`
- `analytics:perimeter`
- `analytics:footfall`
- `analytics:lnpr`
- `analytics:stream` if the deployment enables it

Do not use the shared default Redis credential for external publishers.

### 3.2 Public mTLS endpoints

Use these public endpoints only:

- bootstrap certificate:
  - `POST https://app.example.test/ingest-bootstrap/api/service-clients/bootstrap-cert`
- rotate certificate:
  - `POST https://app.example.test/ingest-api/api/service-clients/rotate-cert`
- ingest alert:
  - `POST https://app.example.test/ingest-api/api/media/alerts`
- ingest recording:
  - `POST https://app.example.test/ingest-api/api/media/recordings`
- read full watchlist snapshot:
  - `GET https://app.example.test/ingest-api/api/watchlist/snapshot`
- read watchlist delta changes:
  - `GET https://app.example.test/ingest-api/api/watchlist/changes?after=<cursor>&limit=<n>`
- read full topology snapshot:
  - `GET https://app.example.test/ingest-api/api/topology/snapshot`
- read topology delta changes:
  - `GET https://app.example.test/ingest-api/api/topology/changes?after=<cursor>&limit=<n>&entityTypes=site,zone,camera`
- forensics callback:
  - `POST https://app.example.test/ingest-api/api/forensics/callbacks/search-results`
  - `POST https://app.example.test/ingest-api/api/forensics/webhook`

Do not use public `/api/media/*` routes. Those are internal compatibility routes only.

### 3.3 Domain webhook push configuration

If your service wants low-latency watchlist or topology change notifications in addition to snapshot and delta pull, Veyviz configures that on the admin control plane:

- canonical routes:
  - `GET /web-api/integrations/<clientId>/watchlist`
  - `PUT /web-api/integrations/<clientId>/watchlist`
  - `GET /web-api/integrations/<clientId>/topology`
  - `PUT /web-api/integrations/<clientId>/topology`
- compatibility aliases:
  - `GET /web-api/service-clients/<clientId>/watchlist-sync`
  - `PUT /web-api/service-clients/<clientId>/watchlist-sync`
  - `GET /web-api/service-clients/<clientId>/topology-sync`
  - `PUT /web-api/service-clients/<clientId>/topology-sync`

Webhook delivery rules:

- HTTPS only
- destination must be explicitly allowlisted by Veyviz operations
- callback target can be an internal GCP IP or an external hostname only when it is reachable from the dispatcher runtime over HTTPS and presents a certificate trusted by the dispatcher CA bundle
- provide `signingSecretRef` as a secret or environment reference, not a plaintext shared secret
- signed headers:
  - `X-Veyviz-Event-Id`
  - `X-Veyviz-Event-Type`
  - `X-Veyviz-Timestamp`
  - `X-Veyviz-Signature`
  - `X-Veyviz-Replay-Window-Seconds`
  - `X-Veyviz-Domain`
  - `X-Veyviz-Cursor`

Supported event types:

- `watchlist.person.upsert`
- `watchlist.person.delete`
- `topology.site.upsert`
- `topology.site.delete`
- `topology.zone.upsert`
- `topology.zone.delete`
- `topology.camera.upsert`
- `topology.camera.delete`

## 4. Canonical contract vs this runbook

The current production contract is:

- occupancy and analytics:
  - private Redis over approved tailnet or equivalent private network
- alerts, recordings, watchlist snapshot sync, watchlist delta sync, topology snapshot sync, topology delta sync, and forensics callbacks:
  - public `ingest-api` over mTLS
- watchlist and topology webhook push configuration:
  - admin control-plane routes managed by Veyviz operations on `/web-api/integrations/<clientId>/<domain>`

The canonical request and response schemas are documented in:

- [external-service-ingest-spec.md](./external-service-ingest-spec.md)

This runbook below shows the exact validated values and scripts used against the current deployment.

## 5. Publish occupancy to the dashboard

The current `testing_v2` harness does not include a dedicated occupancy publisher.
Keep the older dashboard examples here only if you still maintain that legacy workflow.

This section is retained for legacy dashboard producers only. The portable `testing_v2` harness does not ship a dedicated occupancy publisher.

Migration validation note:

- the script now defaults to the canonical `camera_id` field
- use `--camera-field cam_index` or `--camera-field cam_id` only when you intentionally want to prove backward compatibility against older producers

Recommended write shape:

```text
XADD img:stream MAXLEN ~ 20000 * meta '<json>'
```

Validated burst proof from the Rahul test harness on April 13, 2026:

- `img_stream_burst_test.py --events-per-second 30 --seconds 10 --pipeline-batch-size 10`
- result: `300` events sent in `9.705s`
- measured acknowledged rate: `30.91 events/sec`

Producer guidance from that validation:

- keep one Redis TLS connection open for the whole publish session
- pipeline multiple `XADD` commands on that same connection for burst traffic instead of waiting for every acknowledgement before sending the next event

The full payload contract lives in:

- [ai-service-occupancy-redis-contract.md](./ai-service-occupancy-redis-contract.md)
- [ai-service-lnpr-redis-contract.md](./ai-service-lnpr-redis-contract.md)
- [external-service-ingest-spec.md](./external-service-ingest-spec.md)

The current `testing_v2` harness does not maintain a dedicated dashboard publisher script.
Treat the legacy example below as historical reference only if you still operate that stream.

Expected result:

- live websocket update visible on the dashboard
- `/web-api/dashboard/history` returns the new rollup points

## 6. Publish analytics

The current `testing_v2` harness does not maintain a dedicated analytics publisher script.
Treat the legacy example below as historical reference only if you still operate that stream.

Validated production streams:

- `analytics:perimeter`
- `analytics:footfall`
- `analytics:lnpr`

Example remains in the older runbook drafts, but it is not part of the portable `testing_v2` bundle.

Migration validation note:

- the script now defaults to the canonical `camera_id` field
- use `--camera-field cam_id` or `--camera-field cam_index` only when you intentionally want to prove backward compatibility against older analytics producers

Expected result:

- perimeter records appear in `/web-api/analytics/directory`
- totals update in `/web-api/analytics/global-kpis`
- the Analytics page shows the new perimeter and footfall data

## 7. Certificate bootstrap

This is the full first-time bootstrap flow in human order.

### 7.1 Step 1: issue the one-time bootstrap token from the admin side

Use the validated helper script:

`E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_issue_bootstrap_token.py`

What this script really does:

- opens `https://app.example.test`
- signs in as a normal Veyviz admin user
- sends a `POST` request to `/web-api/service-clients/bootstrap-token`
- saves the JSON response to a file

Why this script exists:

- the route is session-backed and `POST` only
- first-time operators often try to open the URL directly and hit `404`
- this script performs the request the correct way

Example:

```powershell
python E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_issue_bootstrap_token.py `
  --app-url https://app.example.test `
  --login-username YOUR_ADMIN_USERNAME `
  --login-password YOUR_ADMIN_PASSWORD `
  --client-id your-service-client-id `
  --ttl-minutes 10 `
  --output E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_bootstrap_token_result.json
```

If you do not pass `--client-id`, the script generates one automatically.
That is useful for first-time smoke tests.

Validated example result:

- request path: `/web-api/service-clients/bootstrap-token`
- method: `POST`
- status: `201`
- output file: `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_bootstrap_token_result.json`

### 7.2 Step 2: read the bootstrap-token result file

Open the saved JSON file from step 1.
You will see the fields needed for the next step:

- `clientId`
- `tenantId`
- `bootstrapToken`
- `caCertificatePem`
- `bootstrapEndpoint`
- `watchlistSnapshotEndpoint`
- `watchlistChangesEndpoint`
- `topologySnapshotEndpoint`
- `topologyChangesEndpoint`
- `aiRuleMeasurementsIngestEndpoint`

Do not copy these values by memory.
Use the saved file directly when possible.

### 7.3 Step 3: exchange the bootstrap token for the first certificate

Use the provided Python script:

`E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_bootstrap.py`

Example:

```powershell
python E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_bootstrap.py `
  --bootstrap-url https://app.example.test/ingest-bootstrap/api/service-clients/bootstrap-cert `
  --client-id your-service-client-id `
  --bootstrap-token YOUR_ONE_TIME_BOOTSTRAP_TOKEN `
  --tenant-id YOUR_TENANT_ID `
  --output-dir E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service-client-material-your-client
```

What this script really does:

- creates a new private key locally
- creates a CSR locally
- sends the CSR, client id, and bootstrap token to the bootstrap endpoint
- writes the returned certificate material to the output directory

This generates:

- `service-client.crt`
- `service-client.key`
- `service-client-ca.pem`
- `bootstrap-result.json`

Important:

- `service-client.key` stays only with the external service
- it is the private machine credential
- Veyviz does not send this private key to you
- the script generates it locally on the machine where you run the script

Your service must keep the private key private and use the certificate for all `ingest-api` requests.

## 7A. Read watchlist snapshot and delta sync

Use the validated scripts:

- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\sync_client.py snapshot`
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\sync_client.py delta`

Expected result:

- snapshot returns `people` plus `nextCursor`
- delta returns ordered `watchlist.person.upsert` and `watchlist.person.delete` events
- delta can return `410 Gone` when your saved cursor is older than retained watchlist stream history; when that happens, fetch a fresh snapshot and resume from its `nextCursor`
- signed watchlist face URLs are fetchable by the caller

## 7B. Read topology snapshot and delta sync

Use the same mTLS certificate material returned from bootstrap.

Expected result:

- snapshot returns `sites`, `zones`, `cameras`, `cameraCalibrations`, and `nextCursor`
- delta returns ordered `topology.site.*`, `topology.zone.*`, `topology.camera.*`, and `topology.cameraCalibration.*` events
- topology payloads expose joined external fields only and omit internal-only Mongo/runtime data

Recommended first pull:

```powershell
curl --cert service-client.crt --key service-client.key --cacert service-client-ca.pem `
  "https://app.example.test/ingest-api/api/topology/snapshot"
```

Recommended delta pull:

```powershell
curl --cert service-client.crt --key service-client.key --cacert service-client-ca.pem `
  "https://app.example.test/ingest-api/api/topology/changes?after=<saved-cursor>&limit=100&entityTypes=site,zone,camera,cameraCalibration"
```

After your AI service loads a published camera calibration, report readiness
with `POST /ingest-api/api/topology/calibration-readiness`.
For Queue/Dwell/Restricted/LPR criteria, include `ruleReadiness[]` entries
keyed by `ruleId`, `geometryId`, `intent`, `criteriaRevisionId`, and
`criteriaHash`. Do not include raw frames, signed media URLs, callback URLs, or
credentials.
Use `docs/examples/camera-calibration/readiness-ready.json` and
`docs/examples/camera-calibration/readiness-blocked.json` as payload examples.

## 7C. Enable signed domain webhook push

What Veyviz operations must do first:

1. allowlist your HTTPS receiver base URL in `INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS`
2. if you need domain-specific allowlists, also set:
   - `WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS`
   - `TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS`
3. store your shared secret as an environment-backed secret reference, for example `env:EXT_SYNC_SIGNING_SECRET`
4. configure your service client's webhook target and subscribed events on `/web-api/integrations/<clientId>/<domain>`

Expected result for watchlist:

- `watchlist.person.upsert` is delivered on create and update
- `watchlist.person.delete` is delivered on delete
- the signature matches the shared secret
- `X-Veyviz-Domain` is `watchlist`

Expected result for topology:

- `topology.site.*`, `topology.zone.*`, and `topology.camera.*` are delivered asynchronously after the matching mutation commits
- `X-Veyviz-Domain` is `topology`
- `X-Veyviz-Cursor` matches the cursor from the `/api/topology/changes` feed

## 8. Upload media objects

The current tenant-cell production flow uses Veyviz-issued short-lived alert media upload URLs.

This is an environment choice, not the generic product contract.
The canonical storage authority model is documented in:

- [external-service-ingest-spec.md](./external-service-ingest-spec.md)

For this validated environment, the alert media upload model is:

- external service asks Veyviz for `POST /ingest-api/api/media/alerts/upload-url` or `POST /ingest-api/api/media/recordings/upload-url`
- Veyviz returns a short-lived `PUT` upload URL plus `bucket` and `objectKey`
- external service uploads media before the URL expires
- ingest payload then references the returned `bucket` and `objectKey`

Validated bucket names:

- alerts snapshots:
  - `vevyiz-tenants-alerts`
- watchlist:
  - `vevyiz-tenants-watchlist`
- recordings:
  - `vevyiz-tenants-recordings`
- reports:
  - `vevyiz-tenants-reports`

Do not upload alert snapshots to the legacy `veyviz-hub-veyviz-phase-3-alerts` bucket.
That old path can produce signed-looking URLs that are not readable by the current tenant-cell runtime.
Do not upload recordings to the legacy `veyviz-hub-veyviz-phase-3-recordings` bucket for the current tenant-cell runtime.

The validated test scripts can upload the files for you when you pass local file paths.

## 9. Send alerts and recordings

Use the validated script:

`E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\recording_ingest.py`

Example:

```powershell
python E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\recording_ingest.py `
  --ingest-base https://app.example.test/ingest-api `
  --client-id your-service-client-id `
  --client-cert E:\path\to\service-client.crt `
  --client-key E:\path\to\service-client.key `
  --ca-cert E:\path\to\service-client-ca.pem `
  --gcp-project veyviz-phase-3 `
  --camera-id YOUR_CAMERA_ID `
  --camera-name "Your Camera Name" `
  --floor-id YOUR_FLOOR_ID `
  --floor-name "Your Floor Name" `
  --zone-id YOUR_ZONE_ID `
  --zone-name "Your Zone Name" `
  --snapshot-bucket vevyiz-tenants-alerts `
  --snapshot-file E:\path\to\snapshot.jpg `
  --recordings-bucket vevyiz-tenants-recordings `
  --recording-file E:\path\to\clip.mp4
```

What this does:

1. uploads the local snapshot image to the alert bucket
2. uploads the local clip to the recordings bucket
3. sends `POST /ingest-api/api/media/alerts` over mTLS
4. sends `POST /ingest-api/api/media/recordings` over mTLS

Expected result:

- alert response: `201`
- recording response: `201`

The full payload and response contract lives in:

- [external-service-ingest-spec.md](./external-service-ingest-spec.md)

## 9A. Send live watchlist matches

Live watchlist monitoring uses the same alert-ingest endpoint as other alerts:

- `POST /ingest-api/api/media/alerts`

For a live watchlist hit:

- set `type` to `watchlist_match`
- include the matched Watchlist person id explicitly
- include similarity or score in metadata
- include camera, floor, zone, and snapshot media
- include optional `alertRecording` media when a clip exists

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

Do not rely on a person display name or summary text. During migration, Veyviz can validate a UUID in `metadata.tags`, but that is fallback behavior only. The production payload should send the person id in one of the explicit fields above.

Use the validated script:

- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\run_full_e2e.py`

Expected result:

- the alert lands in Alerts as `watchlist_match`
- Watchlist recent matches updates
- clicking the Watchlist person opens all match entries
- clicking a match opens the linked alert snapshot/clip through Veyviz proxy routes
- the person `lastSeenAt` changes

## 10. Run forensics callbacks

If your service is sending search-result callbacks, use the same script and add:

```powershell
  --search-id YOUR_SEARCH_ID `
  --forensics-task-id YOUR_TASK_ID
```

Expected result:

- forensics callback response: `201`

Your client must have `forensics.callbacks.write`.

The callback contract lives in:

- [external-service-ingest-spec.md](./external-service-ingest-spec.md)
- [forensics-processor-integration-guide.md](./forensics-processor-integration-guide.md)

## 10A. Approved forensics URLs

Forensics search can use Veyviz recordings or approved HTTPS URLs.

"Approved URL" means the URL host is already allowlisted by Veyviz operations in `FORENSICS_ALLOWED_SOURCE_HOSTS`.

External services and end users do not self-approve new hosts. If you need a new source host, ask Veyviz operations to add it and redeploy.

## 11. Rotate the certificate

The validated bootstrap script also supports rotation.

Use the same script with the existing certificate material plus the rotate endpoint:

```powershell
python E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_bootstrap.py `
  --client-id your-service-client-id `
  --tenant-id YOUR_TENANT_ID `
  --rotate-url https://app.example.test/ingest-api/api/service-clients/rotate-cert `
  --client-cert E:\path\to\service-client.crt `
  --client-key E:\path\to\service-client.key `
  --ca-cert E:\path\to\service-client-ca.pem `
  --rotate-cert-output-dir E:\path\to\rotated
```

That call:

- `POST https://app.example.test/ingest-api/api/service-clients/rotate-cert`
- generates a fresh key and CSR
- writes:
  - `service-client-rotated.crt`
  - `service-client-rotated.key`
  - `service-client-rotated-chain.pem`
  - `rotate-result.json`

Use the rotated certificate and key for future requests.

## 12. Negative tests

The current `testing_v2` harness does not include a dedicated negative-test script.
Use the live harness with intentionally invalid credentials or certificates only in an isolated test environment.

This validates failures for:

- missing certificate
- bad certificate
- wrong client during rotation
- other auth and permission errors

Expected results:

- no cert: `401`
- bad cert: TLS failure
- wrong client rotate: `403`

## 13. What fields must be correct

These fields must match Veyviz topology data:

- `camera.id`
- `floor.id`
- `zone.id`

If they do not match the registered tenant topology, the ingest call will fail or produce unusable records.

Use Veyviz-provided ids, not display names.

## 14. Proven browser-side verification

These product-side checks were validated on `app.example.test` with Playwright from an external workstation:

- dashboard occupancy updated live from Redis `img:stream`
- dashboard history populated from the ingested occupancy samples
- analytics directory and KPIs updated from the Redis analytics streams
- alerts page showed the ingested alert
- alert snapshot displayed through the authenticated Veyviz alert media proxy
- recordings page showed the ingested recording
- recording clip played through the authenticated Veyviz recording media proxy
- browser-facing recording signed-read routes returned `410 Gone` when tested directly
- watchlist upload worked and returned a signed GCS attachment URL
- forensics search started from the UI, reached `DONE`, and returned a result item
- reports upload worked and returned a signed GCS PDF URL

Current security rule:

- vendors may receive short-lived signed upload URLs for `PUT` uploads
- human browser reads must use Veyviz authenticated proxy routes
- do not use direct GCS signed read URLs for alert snapshot or recording playback in the product UI
- `/web-api/recordings/<recordingId>/signed-url` is not the approved browser playback path

Validated Playwright scripts:

- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\ui_e2e.py`
- `apps/web/tests/e2e/prod-ai-rule-measurements-ingest.spec.ts` for the Hub-side AI rule callback canary. Run it only with explicit live mutation approval:

  ```text
  E2E_PROD_MUTATION_TESTS=1 pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-ai-rule-measurements-ingest.spec.ts --project=chromium
  ```

Supporting local harness scripts:

- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\mock_external_ai.py`
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\run_full_e2e.py`

## 15. Environment-specific validation notes

What this runbook has already proven:

- the current Veyviz deployment accepts the documented external paths
- the product UI at `app.example.test` reflects the ingested data

What this runbook has not proven for the vendor:

- the same connectivity from the vendor's own runtime environment
- the vendor's own retry, replay, or duplicate-send behavior
- the vendor's own media upload authority configuration

The external team should treat this as the Veyviz-side proof plus a starting point for their own environment validation.

## 16. Operational rules

- originate all ingest traffic from your service environment, not from the Veyviz VM
- keep Redis reachable only over the approved tailnet path
- use the dedicated Redis writer user for stream publishing
- keep your certificate private
- rotate the certificate periodically or whenever Veyviz requests it
- do not use shared internal tokens
- do not call internal service ports directly
- do not use browser-only `/web-api/*` routes for machine ingest except where Veyviz explicitly instructs you
- use [external-service-ingest-spec.md](./external-service-ingest-spec.md) as the contract and this document as the deployment runbook

## 17. Troubleshooting

If you open a bootstrap or ingest URL in the browser and get `404`:

- check whether you used the browser address bar for a `POST` route
- check whether you accidentally added `/en/`
- check whether the route expects JSON body fields that were never sent

Expected examples:

- `GET https://app.example.test/web-api/service-clients/bootstrap-token` -> wrong method for this flow
- `GET https://app.example.test/ingest-bootstrap/api/service-clients/bootstrap-cert` -> wrong method for this flow

If Redis stream publishing fails:

- confirm your Tailscale node can reach `veyviz-hub.tail4507f4.ts.net:16379`
- confirm you are using the dedicated Redis writer user, not the shared default password
- confirm your client trusts the Hub internal Redis CA certificate
- confirm you are writing to the correct stream key:
  - `img:stream`
  - `analytics:perimeter`
  - `analytics:footfall`

If bootstrap fails:

- confirm the bootstrap token is still valid
- confirm the token was issued for your tenant and client id

If ingest fails with `401`:

- confirm you are sending the client certificate and key
- confirm the certificate chains back to the Veyviz service-client CA

If ingest fails with `403`:

- confirm the client id has the required permission
- confirm the certificate identity matches the client id

If records ingest but the product cannot display the media:

- confirm the uploaded object exists
- confirm the bucket and object key in the payload are correct
- confirm Veyviz can generate signed URLs for that bucket

If forensics callbacks succeed but search readback fails:

- confirm the search source camera id matches the canonical Hub camera id
- confirm the initiating user has `forensics.searches.read`
- confirm the callback client identity matches `FORENSICS_CALLBACK_CLIENT_ID`

## 18. Validation scripts

These are the validated scripts created for this integration:

- use `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\README.md` for setup and prerequisites
- use `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\run-manifest.json` for the portable script inventory
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\admin_auth.py`
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_issue_bootstrap_token.py`
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\service_client_bootstrap.py`
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\gcs_seed.py`
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\recording_ingest.py`
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\sync_client.py`
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\mock_external_ai.py`
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\ui_e2e.py`
- `E:\Quadbridge\Veyviz\AI_MOCKS\testing_v2\run_full_e2e.py`

The older placeholder examples from earlier drafts are consolidated into the scripts above.
