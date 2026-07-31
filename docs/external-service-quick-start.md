# External Service Quick Start

Use this sheet if you need the shortest possible path to connect an external AI service to the currently validated live environment.

Current tenant-cell alert media rule:

- do not upload alert snapshots to the legacy `veyviz-hub-veyviz-phase-3-alerts` bucket
- request `POST /ingest-api/api/media/alerts/upload-url`, upload with the returned short-lived URL, then send the returned `bucket` and `objectKey` in the alert payload
- current approved alert snapshot bucket returned by that flow is `vevyiz-tenants-alerts`
- for recordings, request `POST /ingest-api/api/media/recordings/upload-url`, upload with the returned short-lived URL, then send the returned `bucket` and `objectKey` in the recording payload
- current approved recording bucket returned by that flow is `vevyiz-tenants-recordings`

For the full explanation, use:

- [external-service-ingest-guide.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/external-service-ingest-guide.md)
- [external-service-lpr-handoff.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/external-service-lpr-handoff.md)

Important LPR rollout note:

- the canonical external LPR write path is `POST https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions`
- if an external service is replacing an already-live LNPR Redis producer, do not turn off `analytics:lnpr` until Veyviz explicitly approves the cutover
- during the current rollout window, an existing live LPR integration may need to dual-write:
  - mTLS recognition POST to `/ingest-api/api/lpr/recognitions`
  - legacy LNPR telemetry to `analytics:lnpr`

## 1. Exact live environment values

| Item                                | Exact value                                                                        |
| ----------------------------------- | ---------------------------------------------------------------------------------- |
| Public product host                 | `https://hub.veyviz.com`                                                           |
| Keycloak public base                | `https://hub.veyviz.com/keycloak`                                                  |
| Keycloak admin console host         | `https://idp-admin.veyviz.com/keycloak/admin/master/console/`                      |
| Realm                               | `demo`                                                                             |
| Tenant                              | `demo`                                                                             |
| Bootstrap endpoint                  | `https://hubingest.veyviz.com/ingest-bootstrap/api/service-clients/bootstrap-cert` |
| Ingest base                         | `https://hubingest.veyviz.com/ingest-api`                                          |
| Redis host                          | `veyviz-hub.tail4507f4.ts.net`                                                     |
| Redis port                          | `16379`                                                                            |
| GCP project                         | `vevyiz-tenants`                                                                   |
| Alerts bucket                       | `vevyiz-tenants-alerts`                                                            |
| Watchlist bucket                    | `vevyiz-tenants-watchlist`                                                         |
| Recordings bucket                   | `vevyiz-tenants-recordings`                                                        |
| Reports bucket                      | `vevyiz-tenants-reports`                                                           |
| Site id used in validation          | `full_screen_cinemas`                                                              |
| Floor id used in validation         | `full_screen_cinemas_ground`                                                       |
| Zone id used in validation          | `full_screen_cinemas_ground-entrance`                                              |
| Camera id used in ingest validation | `Gate-cam-01`                                                                      |

## 2. Decide which type of integration you are building

### 2.1 Write-side only

Use this if your service only needs to:

- send alerts
- send recordings
- send LPR recognitions
- read watchlist snapshot or delta
- send forensics callbacks

Use:

- service-client bootstrap token
- service-client certificate
- mTLS `ingest-api`

Do **not** use a Keycloak client secret for this path.

### 2.2 Read-side or admin bearer-token flow

Use this if your service also needs to:

- request RTSP tickets
- read topology
- call read-side APIs
- automate admin control-plane calls

Use:

- Keycloak client `ai-service`
- its client secret
- bearer tokens from `https://hub.veyviz.com/keycloak/realms/demo/protocol/openid-connect/token`

## 3. Exact way to get each credential

### 3.1 Bootstrap token

Who creates it:

- a Veyviz admin

Where:

- `POST https://hub.veyviz.com/web-api/service-clients/bootstrap-token`

How:

- easiest proven method is the helper script:
  - `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\service_client_issue_bootstrap_token.py`

What you must choose at that step:

- `clientId`
- `ttlMinutes`

What those mean:

- `clientId` = your machine name, for example `vendor-face-ai-prod`
- `ttlMinutes` = how long the one-time token stays usable, usually `10`

What you receive back immediately:

- `clientId`
- `tenantId`
- `bootstrapToken`
- `caCertificatePem`
- `bootstrapEndpoint`
- `rotateEndpoint`
- ingest endpoint URLs

### 3.2 First certificate

Who creates the private key:

- the external service itself

Where:

- on the machine where you run the bootstrap script

How:

- run:
  - `E:\Quadbridge\Veyviz\AI_MOCKS\Rahul_tests\service_client_bootstrap.py`

What gets created:

- `service-client.key`
- `service-client.crt`
- `service-client-ca.pem`

Important:

- the private key is generated locally
- it is not sent to you by Hub
- it must stay with the external service only

### 3.3 Keycloak client secret for bearer-token flows

Who controls it:

- a Veyviz Keycloak admin

Which client to use:

- `ai-service`

Where it is retrieved:

- `https://idp-admin.veyviz.com/keycloak/admin/master/console/`
- realm: `demo`
- Clients
- `ai-service`
- Credentials

Do not use these as your normal external vendor client:

- `hub-web`
- `hub-api`
- `hub-bridge`
- `hub-e2e`

### 3.4 Redis writer credentials

Who controls them:

- Veyviz platform or Redis owner

Exact validated username:

- `ai_occupancy_writer`

Where the password currently lives internally:

- GCP Secret Manager secret:
  - `veyviz-prod-redis-occupancy-writer-password`

What else you need with it:

- the Redis CA certificate PEM

## 4. Exact endpoint choice

### 4.1 Public Keycloak realm endpoints

Use:

- `https://hub.veyviz.com/keycloak`

This is the correct base for:

- token endpoint
- jwks
- well-known OpenID configuration

### 4.2 Keycloak admin console

Use:

- `https://idp-admin.veyviz.com/keycloak/admin/master/console/`

This is the correct host for:

- viewing or rotating client secrets
- managing Keycloak clients

### 4.3 Machine ingest

Use:

- `https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions`
- `https://hubingest.veyviz.com/ingest-api/api/media/alerts`
- `https://hubingest.veyviz.com/ingest-api/api/media/recordings`
- `https://hubingest.veyviz.com/ingest-api/api/watchlist/snapshot`
- `https://hubingest.veyviz.com/ingest-api/api/watchlist/changes`
- `https://hubingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`

Do not use:

- `/en/...` variants of these routes
- browser address bar for the `POST` routes
- `/api/media/*` for external publishing

If the integration is replacing a live legacy LNPR Redis producer:

- keep `analytics:lnpr` publishing enabled during rollout
- use [external-service-lpr-handoff.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/external-service-lpr-handoff.md) as the source of truth for the dual-write rule

## 5. Exact first-time run order

1. Decide whether you need:
   - write-side only
   - or bearer-token read-side access too
2. Choose a machine name such as `vendor-face-ai-prod`
3. Issue the bootstrap token with:
   - `service_client_issue_bootstrap_token.py`
4. Bootstrap the first certificate with:
   - `service_client_bootstrap.py`
5. If you are sending alerts or recordings:
   - request the matching upload-url endpoint, upload media before expiry, then use the returned `bucket` and `objectKey`
6. Send the alert and recording with:
   - `service_ingest_e2e.py`
7. If you need watchlist read sync:
   - run `watchlist_sync_snapshot_test.py`
   - run `watchlist_sync_delta_test.py`
8. If you need live watchlist webhook push:
   - configure webhook sync
   - run `watchlist_webhook_e2e.py`
9. If you publish occupancy, analytics, or LNPR:
   - use the private Redis endpoint and the dedicated writer credentials

## 6. What was actually validated live

This exact environment was externally validated for:

- bootstrap token issue
- first certificate bootstrap
- certificate rotation
- alert ingest
- recording ingest
- watchlist snapshot
- watchlist delta
- watchlist webhook push
- live watchlist-match ingest
- occupancy
- analytics
- LNPR
- forensics realtime completion

Proof log:

- [external-ai-validation-log-2026-04-14.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/external-ai-validation-log-2026-04-14.md)
