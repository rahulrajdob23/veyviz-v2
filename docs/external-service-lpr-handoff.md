# External Service LPR Handoff

Use this document when a third-party AI or LPR service needs to send raw plate-recognition results into the live Veyviz Hub product and see them appear on the LPR page.

This handoff is written for the currently validated live environment on April 15, 2026 IST.
It uses the real current product host, the real current LPR ingest route, the real current tenant, and a copy-paste smoke path that works with the repo-local helper scripts.

Important rollout note:

- this document describes the canonical target write path
- it does not mean an existing live Redis LNPR producer can be retired immediately
- if an external service is already feeding a live tenant through the legacy Redis `analytics:lnpr` contract, that legacy feed must stay alive until Veyviz explicitly approves its removal

## 1. What this path is for

Use this path when the external service has already recognized a plate and needs Veyviz Hub to:

- normalize the plate
- derive direction from camera topology
- open or close visit sessions
- apply vehicle policy
- create any downstream LPR alerts
- show the result on the LPR page

Do not use this path for:

- immediately shutting off an already-live legacy Redis `analytics:lnpr` producer during rollout
- direct browser posting
- manually creating LPR alerts through `/ingest-api/api/media/alerts`
- sending derived fields such as `direction`, `entryAt`, `exitAt`, `sessionId`, or `policyStatus`

The canonical external LPR write path is:

```text
POST https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions
```

## 2. Exact live environment values

Everything in this section is fixed for the current live environment except:

- `clientId`
  - must be new and unique for each external service identity
- `bootstrapToken`
  - is one-time and expires quickly
- `timestamp`
  - must be the current Unix epoch in milliseconds for each recognition

| Item                                       | Exact value                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| Public product host                        | `https://hub.veyviz.com`                                                           |
| Keycloak public base                       | `https://hub.veyviz.com/keycloak`                                                  |
| Keycloak realm                             | `demo`                                                                             |
| Tenant id                                  | `demo`                                                                             |
| Bootstrap token issue route                | `https://hub.veyviz.com/web-api/service-clients/bootstrap-token`                   |
| First certificate bootstrap route          | `https://hubingest.veyviz.com/ingest-bootstrap/api/service-clients/bootstrap-cert` |
| LPR recognition ingest route               | `https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions`                     |
| Certificate rotation route                 | `https://hubingest.veyviz.com/ingest-api/api/service-clients/rotate-cert`          |
| Site id used in live validation            | `full_screen_cinemas`                                                              |
| Agent id used in live validation           | `full_screen_cinemas_ground`                                                       |
| Agent name used in live validation         | `Ground Floor`                                                                     |
| Zone id used in live validation            | `full_screen_cinemas_ground-entrance`                                              |
| Zone name used in live validation          | `Entrance`                                                                         |
| External camera id used in live validation | `Gate-cam-01`                                                                      |
| Camera name used in live validation        | `Gate Cam 01`                                                                      |
| Canonical camera id returned by Hub        | `full_screen_cinemas_ground-Gate-cam-01`                                           |
| Plate text used in live validation         | `ZZLPR192150`                                                                      |
| Stable public smoke snapshot URL           | `https://hub.veyviz.com/pwa-512x512.png`                                           |
| Alerts bucket name                         | `vevyiz-tenants-alerts`                                                            |
| Recordings bucket name                     | `vevyiz-tenants-recordings`                                                        |

## 3. Current rollout rule

As of April 15, 2026, the correct vendor rule is:

1. use mTLS `POST https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions` as the canonical new write path
2. if the external service is replacing an already-live Redis LNPR producer, keep the legacy Redis `analytics:lnpr` publish path running in parallel during rollout
3. do not rename, remove, or simplify the legacy Redis payload shape until Veyviz explicitly signs off the cutover

Why this matters:

- the live repo still contains an active Redis LNPR consumer keyed by `LNPR_STREAM_KEY`, defaulting to `analytics:lnpr`
- the live product still has backward-compat pressure around the older LNPR telemetry flow
- a working mTLS recognition POST does not by itself prove it is safe to turn off the old Redis producer

For current rollout work, the safe expectation for an existing integration is:

- dual-write
  - mTLS recognition to `POST /ingest-api/api/lpr/recognitions`
  - existing Redis telemetry to `analytics:lnpr`

For a brand-new integration that is not replacing a live Redis producer:

- use the mTLS recognition path unless Veyviz explicitly asks for temporary dual-write

## 4. Who does each step

### 4.1 Veyviz admin

The Veyviz admin does the one-time identity issue step:

1. choose a unique `clientId`
2. issue the one-time bootstrap token
3. hand the bootstrap result JSON to the external service operator

### 4.2 External service operator

The external service operator does the recurring machine steps:

1. bootstrap the service-client certificate from the one-time token
2. keep the generated private key and certificate safely
3. send LPR recognitions over mTLS to `/ingest-api/api/lpr/recognitions`
4. rotate the certificate before expiry

### 4.3 Veyviz Hub

The Hub does the derived work automatically after ingest:

- canonical camera resolution
- direction derivation
- sessionization
- policy application
- alert creation
- real-time product updates

## 5. Exact first step

The first step is:

1. a Veyviz admin issues a one-time bootstrap token for the external service

The route is:

```text
POST https://hub.veyviz.com/web-api/service-clients/bootstrap-token
```

The request body is:

```json
{
  "clientId": "choose-a-new-unique-client-id",
  "ttlMinutes": 10
}
```

The `clientId` cannot be pre-fixed in this document because it must be unique.

Validated example format:

```text
external-ai-smoke-20260414-000411
```

The response contains:

- `clientId`
- `tenantId`
- `bootstrapToken`
- `bootstrapEndpoint`
- `rotateEndpoint`
- `lprRecognitionsIngestEndpoint`

For the current live environment, the LPR endpoint value should be:

```text
https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions
```

## 6. Fastest working path

The quickest outsider-friendly path is:

1. Veyviz admin creates a bootstrap-result JSON file from the bootstrap-token issue step
2. external operator bootstraps the certificate with the repo helper
3. external operator posts the default smoke recognition with the repo helper
4. if this integration is replacing an existing live Redis LNPR producer, the operator keeps the legacy Redis write path enabled in parallel
5. operator verifies the plate appears in the product

## 7. Repo-local helper scripts

Use these repo-local files:

- [tools/external-service/requirements.txt](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/tools/external-service/requirements.txt)
- [tools/external-service/service_client_bootstrap.py](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/tools/external-service/service_client_bootstrap.py)
- [tools/external-service/lpr_recognition_ingest.py](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/tools/external-service/lpr_recognition_ingest.py)

Install the one required Python dependency:

```powershell
python -m pip install -r E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\tools\external-service\requirements.txt
```

## 8. Step-by-step setup and first send

### 8.1 Step A: Veyviz admin issues the bootstrap token

The admin uses:

```text
POST https://hub.veyviz.com/web-api/service-clients/bootstrap-token
```

The admin must send the resulting JSON file to the external operator.

That JSON file must contain:

- `clientId`
- `tenantId`
- `bootstrapToken`
- `bootstrapEndpoint`

### 8.2 Step B: External operator creates the certificate

Save the admin-provided bootstrap JSON as:

```text
bootstrap-token-result.json
```

Run:

```powershell
python E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\tools\external-service\service_client_bootstrap.py `
  --bootstrap-json .\bootstrap-token-result.json `
  --output-dir .\service-client-material
```

This creates:

- `.\service-client-material\service-client.crt`
- `.\service-client-material\service-client.key`
- `.\service-client-material\service-client-ca.pem`
- `.\service-client-material\bootstrap-result.json`

### 8.3 Step C: External operator sends the first recognition

Run:

```powershell
python E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\tools\external-service\lpr_recognition_ingest.py `
  --material-dir .\service-client-material `
  --output .\lpr_recognition_ingest_result.json
```

That command already uses the exact live defaults:

- ingest route: `https://hubingest.veyviz.com/ingest-api/api/lpr/recognitions`
- camera id: `Gate-cam-01`
- camera name: `Gate Cam 01`
- agent id: `full_screen_cinemas_ground`
- agent name: `Ground Floor`
- zone id: `full_screen_cinemas_ground-entrance`
- zone name: `Entrance`
- plate text: `ZZLPR192150`
- plate confidence: `0.982`
- snapshot URL: `https://hub.veyviz.com/pwa-512x512.png`
- bbox: `[0.35, 0.4, 0.18, 0.12]`

The script automatically generates the current millisecond `timestamp`.

### 8.4 Step D: If this service already publishes LNPR to Redis, do not turn that off yet

If the service is already feeding a live tenant through the legacy Redis LNPR stream, continue publishing the old contract in parallel during rollout.

The exact current legacy stream key is:

```text
analytics:lnpr
```

The exact current field name is:

```text
meta
```

The exact current legacy contract is documented here:

- [docs/ai-service-lnpr-redis-contract.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/ai-service-lnpr-redis-contract.md)

The legacy producer must not remove or rename these fields yet:

- `kind: "lnpr_data"`
- `cam_id`
- `agent_id`
- `zone_id`
- `zone_name`
- `ts`
- `data[]`
- detection fields such as `plate_text`, `confidence`, `direction`, `bbox`, `watchlist_status`, `watchlist_label`, and `vehicle_class`

## 9. Exact payload format

This is the payload shape the product accepts today:

```json
{
  "timestamp": 1776194556435,
  "camera": {
    "id": "Gate-cam-01",
    "name": "Gate Cam 01"
  },
  "agent": {
    "id": "full_screen_cinemas_ground",
    "name": "Ground Floor"
  },
  "zone": {
    "id": "full_screen_cinemas_ground-entrance",
    "name": "Entrance"
  },
  "plate": {
    "text": "ZZLPR192150",
    "confidence": 0.982
  },
  "snapshot": {
    "publicUrl": "https://hub.veyviz.com/pwa-512x512.png"
  },
  "bbox": [0.35, 0.4, 0.18, 0.12]
}
```

Required fields:

- `timestamp`
- `camera.id`
- `agent.id`
- `plate.text`
- `snapshot.publicUrl`

Optional fields:

- `camera.name`
- `agent.name`
- `zone.id`
- `zone.name`
- `plate.confidence`
- `snapshot.bucket`
- `snapshot.objectKey`
- `bbox`
- `recording.publicUrl`
- `recording.bucket`
- `recording.objectKey`
- `recording.durationSeconds`
- `recording.mimeType`

## 10. Fields the external service must not send

The external service must not send:

- `direction`
- `entryAt`
- `exitAt`
- `sessionId`
- `policyStatus`
- `alertType`
- any other session-derived or policy-derived field

Hub derives those values internally.

## 11. Example success responses

An earlier validated live success response was:

```json
{
  "acknowledged": true,
  "cameraId": "full_screen_cinemas_ground-Gate-cam-01",
  "siteId": "full_screen_cinemas",
  "direction": "inbound",
  "timestamp": 1776194556435
}
```

The repo-local smoke helper also succeeded live on April 15, 2026 and returned:

```json
{
  "acknowledged": true,
  "cameraId": "full_screen_cinemas_ground-Gate-cam-01",
  "siteId": "full_screen_cinemas",
  "direction": "outbound",
  "timestamp": 1776202866952
}
```

Interpretation:

- `acknowledged: true`
  - the recognition was accepted
- `cameraId`
  - Hub resolved the canonical topology camera id
- `siteId`
  - Hub resolved the site
- `direction`
  - Hub derived direction from camera flow role and session state
  - this is not a fixed smoke-test constant
  - a repeated test of the same plate can return `inbound` or `outbound` depending on whether that plate already has an open visit session

## 12. Exact failure to avoid

A live failed request happened when `timestamp` was sent as an ISO string instead of an integer epoch.

Wrong:

```json
{
  "timestamp": "2026-04-14T19:22:00.818665+00:00"
}
```

That returned `400`.

Correct:

```json
{
  "timestamp": 1776194556435
}
```

## 13. Optional full-media payload

The live validation also succeeded with a recording attached.

Current recording values:

- recording bucket: `vevyiz-tenants-recordings`
- recording object key shape: `tenants/<tenant_id>/recordings/<camera_id>/<recording_id>/clip.mp4`
- upload path: request `POST /ingest-api/api/media/recordings/upload-url`, upload the raw clip bytes with the returned `PUT` URL, then post the returned `bucket` and `objectKey` in recording ingest

Important:

- do not put direct public or signed GCS read URLs in browser-facing recording payloads
- legacy public GCS recording URLs returned `403` in the original validation period and are not a production browser playback contract
- use the Veyviz-issued upload URL plus authenticated media proxy playback path instead

## 14. When to use this route

Use `POST /ingest-api/api/lpr/recognitions` when:

- the external service is sending raw plate-recognition observations
- the external service wants Hub to derive sessions and alerts
- the external service wants the result to show on the LPR page

Use `POST /ingest-api/api/media/alerts` only when:

- the external service is intentionally creating a separate alert object

Use `POST /ingest-api/api/media/recordings` only when:

- the external service is intentionally creating a standalone recording record

Do not treat Redis `analytics:lnpr` as the long-term canonical interface for a new external LPR integration.

Current rollout safety rule:

- if there is already a live Redis LNPR producer for the tenant, keep it running until Veyviz confirms retirement of the old compatibility path
- do not infer from a successful mTLS smoke test that the old Redis producer is safe to remove

## 15. How to verify the result in the product

1. Sign in to [hub.veyviz.com](https://hub.veyviz.com)
2. Open `https://hub.veyviz.com/en/lnpr`
3. Search for `ZZLPR192150`
4. Confirm the row appears under:
   - camera `Gate Cam 01`
   - zone `Entrance`
5. Open the row inspector from the ledger

The direction label may show a different visit state on repeated tests of the same plate.
That is expected because Hub derives session state instead of trusting the external payload.

If the result is accepted but the image is missing:

- the ingest still worked
- the snapshot URL itself is the part that needs to be replaced with a currently accessible object

## 16. Rotation

Before the certificate expires, rotate it with:

```powershell
python E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\tools\external-service\service_client_bootstrap.py `
  --client-id <same existing clientId> `
  --tenant-id demo `
  --client-cert .\service-client-material\service-client.crt `
  --client-key .\service-client-material\service-client.key `
  --ca-cert .\service-client-material\service-client-ca.pem `
  --rotate-cert-output-dir .\service-client-material-rotated
```

The exact live rotate route is:

```text
https://hubingest.veyviz.com/ingest-api/api/service-clients/rotate-cert
```

## 17. Troubleshooting

### `400 Bad Request`

Usually means:

- `timestamp` is not an integer epoch
- `camera.id` is missing
- `agent.id` is missing
- `plate.text` is missing
- `snapshot.publicUrl` is missing

### `401 Unauthorized`

Usually means:

- the request was not made with a valid service-client certificate

### `403 Forbidden`

Usually means:

- the certificate is valid but the service client does not have `lpr.recognitions.ingest`

### “Can we stop publishing the old Redis LNPR payload now?”

Not by default.

The safe answer is:

- no, not until Veyviz explicitly approves retirement of the legacy `analytics:lnpr` producer for that tenant
- during current rollout, existing live integrations should dual-write
- the mTLS path is the canonical target, but the legacy Redis path still carries backward-compat pressure in the live product

### Row does not appear in the product

Check:

- the call really returned `201`
- the plate search is `ZZLPR192150`
- the route used was `/ingest-api/api/lpr/recognitions`, not an older Redis or media path
