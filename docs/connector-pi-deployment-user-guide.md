# Raspberry Pi Connector Deployment Guide

This guide documents the production path that now works for deploying a Veyviz Connector on a Raspberry Pi and connecting it securely to the Hub.

It covers:

- Hub preparation
- Tailscale and MagicDNS setup
- device enrollment and mapping
- certificate bootstrap and MQTT mTLS
- SD, AI HD, and viewer HD stream publishing
- secure outside-app playback
- Live dashboard verification
- troubleshooting for the real failures encountered during deployment

This guide assumes the AI HD design in [AI HD Toggle Architecture](./ai-hd-toggle-architecture.md) is already implemented in the Hub codebase.

## 1. Final Working Architecture

The stable runtime path is:

- Raspberry Pi connector -> `mqtts://veyviz-hub.tail4507f4.ts.net:8883`
- Tailscale Serve on Hub -> `127.0.0.1:8883`
- Docker on Hub -> `127.0.0.1:8883:8883`
- VerneMQ container -> TLS MQTT listener on `8883`

Do not forward the tailnet MQTT port to a Docker bridge IP such as `172.30.x.x`.

Those container IPs are ephemeral. The correct production pattern is:

- stable MagicDNS hostname on the Pi
- stable localhost target on the Hub
- broker published on loopback only

Media paths used by the product:

- SD: `tenants/{tenantId}/agents/{agentId}/{cameraId}/sd`
- AI HD: `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_ai`
- Viewer HD source: `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source`
- Browser HD output: `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc`

The Hub inventory toggle controls `hd_ai`.

The Live page requests temporary viewer HD, the connector publishes `hd_source`, and hub-side `live-transcoder` produces `hd_hevc`.

## 2. Inputs From This Deployment

Example source feeds used in this run:

- SD: `rtsp://admin:***@192.168.1.4:554/Streaming/channels/102`
- HD: `rtsp://admin:***@192.168.1.4:554/Streaming/channels/101`

Example identifiers used in this run:

- `deviceId=veyviz-connector`
- `agentId=veyviz_mall_floor3`
- `cameraId=cam-01`
- `siteId=veyviz-mall`

## 3. Prerequisites

Hub side:

- Hub VM is up and joined to the target tailnet.
- Hub stack is healthy: Mongo, Redis, Topology, API Gateway, mqtt-bridge, VerneMQ, MediaMTX, Caddy, Keycloak, web app.
- `hub.veyviz.com` is reachable.
- the Hub has a Tailscale MagicDNS name, for example `veyviz-hub.tail4507f4.ts.net`.

Pi side:

- Raspberry Pi is reachable by SSH or Raspberry Pi Connect.
- Docker and Docker Compose are installed.
- the connector source tree exists on the Pi.
- the Pi can reach the camera LAN RTSP URLs directly.

## 4. Verify The Hub Architecture First

Before touching the Pi, confirm the Hub already supports:

- durable AI HD policy
- viewer HD control over MQTT
- live-state ingest
- RTSP publish auth
- device MQTT ACL generation

Minimum files to inspect:

- `docs/ai-hd-toggle-architecture.md`
- `services/topology/src/services/live-state.service.ts`
- `services/mqtt-bridge/src/index.ts`
- `services/api-gateway/src/services/rtsp-auth.service.ts`
- `services/topology/scripts/export-device-mqtt-acl.mjs`

If the architecture is implemented locally but not deployed on the VM, push those Hub changes first.

## 5. Hub Preparation

### 5.1 MQTT Must Be Exposed Through Tailscale, Not Public Internet

In `docker-compose.vm.yml`, publish the broker on loopback only:

```yaml
services:
  mqtt:
    ports:
      - '127.0.0.1:8883:8883'
```

Then configure Tailscale Serve on the Hub:

```bash
sudo tailscale serve --tcp=8883 off
sudo tailscale serve --bg --tcp 8883 tcp://127.0.0.1:8883
sudo tailscale serve status
```

Expected result:

- tailnet port `8883` forwards to `127.0.0.1:8883`
- no Docker bridge IP is referenced

### 5.2 RTSP Publish Ingress Must Be Reachable From The Pi

The connector must be able to publish RTSP to the Hub MediaMTX service.

Use the Hub Tailscale identity for RTSP publish ingress. Do not rely on a public hostname unless that host really exposes RTSP on `8554`.

Validate from the Pi:

```bash
nc -vz veyviz-hub.tail4507f4.ts.net 8554
```

### 5.3 mqtt-bridge Must Talk Directly To The Internal API Gateway

Use the internal TLS API gateway, not `http://caddy:80`.

Required runtime pattern:

```env
API_GATEWAY_BASE=https://api-gateway-core:3443
API_GATEWAY_BASE_HEARTBEAT=https://api-gateway-core:3443
API_GATEWAY_BASE_LIVE_STATE=https://api-gateway-core:3443
```

If `mqtt-bridge` points at `http://caddy:80`, live-state and heartbeat ingest will drift or fail.

### 5.4 Regenerate MQTT ACLs After Mapping Changes

When device mappings change, the runtime now queues an automatic ACL refresh and
restarts only `mqtt` after the debounce window. Manual export remains a fallback
only:

```bash
node services/topology/scripts/export-device-mqtt-acl.mjs
```

At minimum, the mapped connector identity must be able to:

- write `agents/{agentId}/heartbeats`
- write `agents/{agentId}/cameras/{cameraId}/state`
- write `agents/{agentId}/cameras/{cameraId}/control/ack`
- read `agents/{agentId}/cameras/{cameraId}/control`
- read `agents/{agentId}/cameras/{cameraId}/policy`

## 6. Enroll The Device In The Hub

Open:

- `https://hub.veyviz.com/devices`

Enroll the device with:

- `deviceId`
- optional `siteId`
- optional `cameraId`
- MQTT identity enabled
- optional explicit `mqttUsername` if you do not want it to default to `deviceId`

Then create ownership mappings:

- add the allowed `agentId`
- add the allowed `cameraId`
- attach the correct `siteId` if needed

For the example deployment, the final mapping was:

- device: `veyviz-connector`
- agent: `veyviz_mall_floor3`
- camera: `cam-01`
- site: `veyviz-mall`

Then generate the enrollment package from the same page.

## 7. Join The Raspberry Pi To Tailscale

Install Tailscale:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
```

Bring it up:

```bash
sudo tailscale up \
  --authkey=tskey-auth-REDACTED \
  --hostname=veyviz-connector \
  --advertise-tags=tag:veyviz-connector
```

Verify:

```bash
tailscale status
getent hosts veyviz-hub.tail4507f4.ts.net
```

Expected result:

- the Pi resolves the Hub MagicDNS name
- the Pi can reach the Hub tailnet address

## 8. Configure The Connector On The Pi

Place the enrollment package and runtime config in the connector config directory.

Minimum connector environment:

```env
DEVICE_ID=veyviz-connector
BOOTSTRAP_ENDPOINT=https://hub.veyviz.com/connector-bootstrap/api/device/bootstrap-cert
PUBLISH_TICKET_ENDPOINT=https://hubingest.veyviz.com/connector-api/api/device/publish-ticket
ROTATE_CERT_ENDPOINT=https://hubingest.veyviz.com/connector-api/api/device/rotate-cert
MQTT_URI=mqtts://veyviz-hub.tail4507f4.ts.net:8883
MQTT_TLS_ENABLED=true
MQTT_TLS_INSECURE_SKIP_VERIFY=false
MQTT_MTLS_REQUIRED=true
MQTT_TLS_CA_CERT_FILE=/app/config/device-ca.crt
MQTT_TLS_CLIENT_CERT_FILE=/app/config/device.crt
MQTT_TLS_CLIENT_KEY_FILE=/app/config/device.key
RTSP_TRANSPORT=tcp
```

`MQTT_USERNAME` and `MQTT_PASSWORD` are not required for connector devices in the current mTLS deployment model. The broker derives device identity from the client certificate, which is issued with `CN=deviceId`.

Connector camera mapping must provide:

- SD source URL
- HD source URL
- `agentId`
- `cameraId`

Use:

- SD source for `sd`
- HD source for both `hd_ai` and `hd_source`

Important:

- the connector container must actually receive the MQTT client cert env vars
- the Pi must not skip hostname verification unless you are doing controlled break-glass debugging
- for browser-playable SD, the connector must transcode `sd` to H.264

Required SD browser-compatibility settings:

```env
SD_TRANSCODE=true
SD_TRANSCODE_PRESET=ultrafast
SD_TRANSCODE_CRF=28
SD_TRANSCODE_MAXRATE_KBPS=1200
SD_TRANSCODE_BUFSIZE_KBPS=2400
```

Why this matters:

- if `SD_TRANSCODE=false`, the connector simply republishes the camera substream codec
- many camera SD substreams are H.265 or other browser-incompatible formats
- WHEP playback in the product requires a browser-supported codec such as H.264

For this deployment, `SD_TRANSCODE=false` was the real reason SD failed in `/live`.

## 9. Start The Connector

From the connector project directory on the Pi:

```bash
docker compose -f docker-compose.enterprise.yml up -d --build connector-enterprise
docker logs -f connector-enterprise
```

Expected early log events:

- `mqtt_connecting`
- `mqtt_connected`
- `camera_initialized`
- `forwarder_spawn` for `sd`
- `forwarder_spawn` for `hd_ai` if AI HD policy is enabled

Certificate bootstrap success produces:

- `device.crt`
- `device.key`
- `device-ca.crt`

## 10. Verify In The Product

### 10.1 Devices

Open:

- `https://hub.veyviz.com/devices`

Confirm:

- the device row exists
- the site and camera columns match the intended mapping
- the MQTT identity is the expected username
- the active certificate is present
- `Last Seen` moves forward while the connector is online

### 10.2 Site Topology

Open:

- `https://hub.veyviz.com/inventory`

Go to:

- `Cameras`

Confirm:

- the camera exists under the correct site, floor, and zone
- the `AI HD` toggle is visible
- the toggle can be enabled
- the label changes to `Enabled`

### 10.3 Live

Open:

- `https://hub.veyviz.com/live`

Confirm:

- the camera card appears
- the card goes online
- the HD stats become non-zero
- switching the card to `SD` shows a live bitrate instead of `stale` or `unsupported codec`

In the working deployment, the card settled to:

- `HD 15 fps | 1080 kbps`
- `SD 0 fps | 974 kbps` in headless browser verification, with MediaMTX confirming H.264 on the `sd` path

## 11. Runtime Validation Commands

Hub:

```bash
sudo tailscale serve status
sudo docker ps --format '{{.Names}} {{.Ports}}' | grep mqtt
sudo docker logs --since 2m veyviz-hub-mqtt-bridge-1 | grep heartbeat_forwarded
sudo docker logs --since 2m veyviz-hub-mediamtx-1 | grep 'veyviz_mall_floor3/cam-01'
```

Pi:

```bash
docker logs --since 2m connector-enterprise
docker exec connector-enterprise cat /app/config/runtime-status.json
```

Expected runtime-state indicators:

- `mqttConnected=true`
- `sd.running=true`
- `hd_ai.running=true` when AI HD is enabled
- `hd.running=true` when a live viewer requests HD

MediaMTX should show browser-compatible SD:

```bash
docker logs --since 2m veyviz-hub-mediamtx-1 | grep "veyviz_mall_floor3/cam-01/sd"
```

Expected result for this deployment:

- `is publishing to path 'agents/veyviz_mall_floor3/cam-01/sd', 1 track (H264)`

## 12. Viewing Streams Outside The Application

Use WHEP for browser viewers. Use direct RTSP for durable AI ingest.

### 12.1 Stream Variants

Browser/session routes:

- viewer HD: `/web-api/live/whep/tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc/whep`
- durable AI HD: `/web-api/live/whep/tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_ai/whep`
- SD: `/web-api/live/whep/tenants/{tenantId}/agents/{agentId}/{cameraId}/sd/whep`

Machine-client routes:

- ICE config: `/web-api/live/client/credentials`
- stream token: `/web-api/live/client/stream-token?agentId={agentId}&cameraId={cameraId}`
- direct RTSP ticket: `/web-api/live/client/rtsp-access?agentId={agentId}&cameraId={cameraId}&variant={sd|hd_ai|hd_hevc}`
- viewer HD: `/web-api/live/client/whep/tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc/whep`
- durable AI HD: `/web-api/live/client/whep/tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_ai/whep`
- SD: `/web-api/live/client/whep/tenants/{tenantId}/agents/{agentId}/{cameraId}/sd/whep`

Use the stream by purpose:

- `hd_hevc` for temporary human live view
- `hd_ai` for durable AI consumers over direct RTSP by default
- `sd` for low-bandwidth preview or fallback

Current runtime behavior of those variants:

- `sd` is durable and currently reachable over WHEP with the machine route
- `hd_hevc` is viewer-driven and returns `404` when no active viewer HD publisher exists
- `hd_ai` is durable, but in the current connector design it stays on the source codec; if that codec is not WebRTC-compatible, WHEP playback will fail even though the path is published
- `hd_ai` remains suitable for direct RTSP ingest by AI services even when WHEP cannot negotiate that codec

### 12.2 Create The Machine Identity In Keycloak

This is where `client_id` and `client_secret` come from.
They are created in Keycloak for a confidential machine client.
Tailscale does not create them.

Exact operator flow:

1. Open the Keycloak admin host over Tailscale.
   Use the runbook in [Keycloak Admin Host Runbook](./keycloak-admin-host-runbook.md) if you do not already have admin access working.
2. Open the tenant realm that owns the cameras.
   For the current production example, that realm is `demo`.
3. Go to `Clients` and create a new `OpenID Connect` client.
4. Set the client id to a stable machine name such as `ai-live-reader`.
5. Turn on:
   - `Client authentication`
   - `Service accounts`
6. Save the client.
7. Open the client `Credentials` tab and copy the generated secret.
   That value is the `client_secret`.
8. Store the secret in your secret store.
   For the current production deployment, the source of truth is GCP Secret Manager secret `veyviz-prod-ai-live-reader-client-secret`.

Current production example:

- `client_id`: `ai-live-reader`
- current camera alias: `cam-01`
- current unique camera resource ID: `veyviz_mall_floor3-cam-01`
- current production secret in Secret Manager: `veyviz-prod-ai-live-reader-client-secret`

If the machine role does not already exist, create one with permission `camera.streams.read`.
You can do that from the IAM UI or through the API.

Example role payload:

```json
{
  "id": "machine.live.reader",
  "name": "machine.live.reader",
  "description": "Machine read access for camera streams",
  "permissionIds": ["camera.streams.read"]
}
```

Example API call from an admin session or admin bearer token:

```bash
curl -X POST 'https://hub.veyviz.com/web-api/iam/roles' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  --data '{
    "id": "machine.live.reader",
    "name": "machine.live.reader",
    "description": "Machine read access for camera streams",
    "permissionIds": ["camera.streams.read"]
  }'
```

Then bind that role to the machine client in Hub IAM.

Important scope rule for machine clients:

- user-facing camera alias example: `cam-01`
- globally unique camera resource id example: `veyviz_mall_floor3-cam-01`

For `principalType=client`, do not bind to alias `cam-01` when aliases can repeat across agents.
Bind to the unique camera resource ID instead when you want one exact camera.

Example binding for one camera:

```json
{
  "id": "machine.live.reader.ai-live-reader.veyviz_mall_floor3-cam-01",
  "principalType": "client",
  "principalId": "ai-live-reader",
  "roleId": "machine.live.reader",
  "scope": "camera",
  "scopeId": "veyviz_mall_floor3-cam-01"
}
```

Example binding for all cameras in one site:

```json
{
  "id": "machine.live.reader.ai-live-reader.veyviz-mall",
  "principalType": "client",
  "principalId": "ai-live-reader",
  "roleId": "machine.live.reader",
  "scope": "site",
  "scopeId": "veyviz-mall"
}
```

Example binding for every camera in the tenant:

```json
{
  "id": "machine.live.reader.ai-live-reader.global",
  "principalType": "client",
  "principalId": "ai-live-reader",
  "roleId": "machine.live.reader",
  "scope": "global"
}
```

Example API call to create the binding:

```bash
curl -X POST 'https://hub.veyviz.com/web-api/iam/bindings' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  --data '{
    "id": "machine.live.reader.ai-live-reader.global",
    "principalType": "client",
    "principalId": "ai-live-reader",
    "roleId": "machine.live.reader",
    "scope": "global"
  }'
```

What `all camera access` means in practice:

- `scope=global` means the AI client can request RTSP or WHEP access for any camera in that tenant
- `scope=site`, `scopeId=<site-id>` means the AI client can request any camera under that site
- `scope=camera`, `scopeId=<unique-camera-resource-id>` means the AI client can request one exact camera only

`agentId` is still required at stream-request time.
It is used to pick the exact published path.
It is not the IAM binding scope.

The Hub machine routes do not validate OIDC locally in Next.js.
They forward the bearer token to `api-gateway`, which remains the source of truth for:

- bearer validation
- tenant resolution
- `principalType=user|client|device`
- scoped `camera.streams.read` enforcement

### 12.3 Browser Flow

Minimum request sequence for browser or Hub-session playback:

1. Authenticate to `hub.veyviz.com`.
2. Call `GET /web-api/live/stream-token?agentId={agentId}&cameraId={cameraId}`.
3. Call `GET /web-api/live/credentials`.
4. Create a WebRTC offer.
5. POST the SDP offer to the desired browser WHEP path with:
   - `Content-Type: application/sdp`
   - `Accept: application/sdp`
   - `x-veyviz-stream-token: <token>`
6. Apply the returned SDP answer.

### 12.4 Machine WHEP Flow

Minimum request sequence for AI services or headless consumers:

1. Obtain an OAuth access token from Keycloak using the client-credentials grant.
2. Call `GET /web-api/live/client/credentials` with:
   - `Authorization: Bearer <access-token>`
3. Call `GET /web-api/live/client/stream-token?agentId={agentId}&cameraId={cameraId}` with:
   - `Authorization: Bearer <access-token>`
4. Create a WebRTC offer.
5. POST the SDP offer to the desired machine WHEP path with:
   - `Authorization: Bearer <access-token>`
   - `Content-Type: application/sdp`
   - `Accept: application/sdp`
   - `x-veyviz-stream-token: <short-lived-stream-token>`
6. Apply the returned SDP answer.
7. Use the same bearer token plus stream token for subsequent `PATCH` or `DELETE` WHEP session calls.

The machine stream token is short-lived, camera-scoped, and tenant-scoped.
The Hub also revalidates the bearer token on WHEP calls and rejects:

- wrong tenant
- missing `camera.streams.read`
- token subject mismatch
- token/camera mismatch

Observed production verification for this deployment:

- `GET /web-api/live/client/credentials` returned `200`
- `GET /web-api/live/client/stream-token?...` returned `200`
- `POST /web-api/live/client/whep/.../sd/whep` reached MediaMTX and failed only because the sample SDP was intentionally invalid
- `POST /web-api/live/client/whep/.../hd_hevc/whep` returned `404` when no viewer HD publisher was active
- `POST /web-api/live/client/whep/.../hd_ai/whep` reached MediaMTX but failed because the current published codec was not WebRTC-compatible

### 12.5 Machine RTSP Flow

Use this path for scaled AI ingest. Do not force AI onto WHEP unless the consumer specifically requires WebRTC.

Minimum request sequence for direct RTSP AI consumers:

1. Put the AI worker on the same private network path as the Hub RTSP listener.
   In the current production setup, that means the AI host or AI cluster joins the same Tailscale tailnet and can reach `veyviz-hub.tail4507f4.ts.net:8554`.
2. Load the machine client secret into the AI runtime from your secret store.
   For the current production deployment, the source of truth is GCP Secret Manager secret `veyviz-prod-ai-live-reader-client-secret`.
3. Obtain an OAuth access token from Keycloak using the client-credentials grant.
4. Call `GET /web-api/live/client/rtsp-access?agentId={agentId}&cameraId={cameraId}&variant=hd_ai` with:
   - `Authorization: Bearer <access-token>`
5. Receive a short-lived response that contains:
   - `rtspUrl`
   - `username`
   - `password`
   - `baseUrl`
   - `path`
   - `variant`
   - `expiresAt`
6. Connect the AI worker directly to the returned `rtspUrl` using the returned `username` and `password`.

If the client has `scope=global` or a broad `scope=site` grant, repeat step 4 for each camera the AI worker wants to read.
The grant controls which cameras the client may request.
The RTSP ticket is still issued one camera stream at a time.

Example:

```bash
AI_CLIENT_SECRET="$(gcloud secrets versions access latest \
  --secret=veyviz-prod-ai-live-reader-client-secret \
  --project=veyviz-phase-3)"

TOKEN="$(curl -s -X POST \
  'https://hub.veyviz.com/keycloak/realms/demo/protocol/openid-connect/token' \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode 'grant_type=client_credentials' \
  --data-urlencode 'client_id=ai-live-reader' \
  --data-urlencode "client_secret=${AI_CLIENT_SECRET}" | jq -r '.access_token')"

RESP=$(curl -s -H "Authorization: Bearer $TOKEN" \
  "https://hub.veyviz.com/web-api/live/client/rtsp-access?agentId=veyviz_mall_floor3&cameraId=cam-01&variant=hd_ai")

URL=$(printf '%s' "$RESP" | jq -r '.data.rtspUrl')
USER=$(printf '%s' "$RESP" | jq -r '.data.username')
PASS=$(printf '%s' "$RESP" | jq -r '.data.password')

ffprobe -rtsp_transport tcp "rtsp://${USER}:${PASS}@${URL#rtsp://}"
```

Operational rules:

- keep `8554` private and reachable only over Tailscale or another private network path
- set `MEDIA_MTX_RTSP_PUBLIC_BASE` to the private or tailnet listener that the AI worker can actually reach
- Tailscale is there for private reachability, not for authentication; authentication still happens through Keycloak and Hub IAM
- treat the returned RTSP credentials as short-lived bearer secrets
- keep the long-lived Keycloak client secret in Secret Manager or your platform secret store, not on the VM filesystem
- for machine clients, bind `camera.streams.read` to the unique camera resource ID, not the alias camera id
- if the AI service needs every camera in the tenant, use `scope=global` on the machine binding instead of creating one binding per camera
- prefer `hd_ai` for durable AI jobs
- use `sd` only when the AI workload intentionally wants lower bandwidth or lower resolution
- do not build long-running AI jobs on `hd_hevc`; that path is temporary by design

### 12.6 Security Rules

Follow these rules for both browser and machine playback:

- never expose `MEDIA_MTX_READ_USER` or `MEDIA_MTX_READ_PASS`
- never expose RTSP publish tickets or publish JWTs to viewers
- never expose MQTT credentials
- never expose `device.crt`, `device.key`, or `device-ca.crt`
- never place browser WHEP stream tokens in query strings
- never bypass the Hub and talk directly to MediaMTX from viewers
- use TLS end to end
- scope every token to the exact `agentId` and `cameraId`
- use `hd_ai` only for durable AI consumption; do not overload `hd_hevc` for long-running AI jobs
- keep direct RTSP access private; do not expose `8554` publicly by default
- use short-lived RTSP read tickets for machine readers instead of shared static viewer credentials

## 13. Troubleshooting

### MQTT hostname is correct but the connector still does not connect

Root cause seen in production:

- Tailscale Serve on the Hub was forwarding `8883` to an ephemeral Docker IP like `172.30.0.10`

Fix:

- publish the broker on `127.0.0.1:8883`
- point Tailscale Serve at `tcp://127.0.0.1:8883`

### `/live` shows repeated `404` for `hd_hevc`

Interpretation:

- the Live page is requesting viewer HD
- MediaMTX does not yet have a ready browser-HD path on `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc`

Check:

- connector log for `hd_control`
- connector log for `forwarder_spawn` on `hd_source`
- live-transcoder log for the corresponding `hd_source -> hd_hevc` work
- MediaMTX log for `is publishing to path .../hd_source` and then the resulting `hd_hevc` path

The same rule applies to machine WHEP on `hd_hevc`:

- if no viewer HD publisher exists, outside-app WHEP reads on `hd_hevc` will also return `404`

### `/live` SD shows `stale`, `unsupported codec`, or never plays

Root causes seen in production:

- the UI was using an old JPEG-over-WebSocket preview path instead of the real SD WHEP stream
- the Pi connector had `SD_TRANSCODE=false`, so the `sd` path was published in a browser-incompatible codec

Fix:

- render SD from the secure WHEP path, not the legacy `sd/frame` preview bus
- set `SD_TRANSCODE=true` on the Pi connector
- recreate the connector container
- verify MediaMTX reports `1 track (H264)` for the `sd` path

Do not treat a stale SD tile as proof that RTSP publishing is down until you verify the actual published `sd` path codec.

### Machine `hd_ai` WHEP returns unsupported codec

Interpretation:

- the machine client auth path is working
- MediaMTX can see the `hd_ai` publisher
- the published AI path codec is not compatible with the current WebRTC/WHEP playback stack

Important implementation detail in the current connector:

- `sd` can transcode
- `hd_hevc` can transcode for viewer playback
- `hd_ai` intentionally stays on the source codec

That means:

- `hd_ai` is fine for durable AI ingest if the downstream consumer can handle the source codec
- `hd_ai` is not automatically browser or WHEP playable when the camera source is HEVC or another unsupported codec

If you need `hd_ai` over WHEP for external consumers, add a dedicated connector-side `hd_ai` transcode path or change the connector policy so `hd_ai` is published in H.264.

### Direct RTSP AI ingest fails but WHEP still works

Interpretation:

- the Hub auth path may be correct
- MediaMTX may be publishing the path
- the AI worker may not be able to reach the private RTSP listener

Check:

- `MEDIA_MTX_RTSP_PUBLIC_BASE` points at the private or tailnet Hub hostname, not a dead public host
- `tailscale serve status` on the Hub shows `8554` forwarding to `127.0.0.1:8554` if tailnet ingress is used
- the AI worker can open TCP `8554` to that private address
- the returned RTSP ticket has not expired

Do not solve this by publicly exposing `8554` unless you explicitly accept that risk and layer network restrictions around it.

### Live control succeeds but viewer HD starts too slowly

Root cause seen in production:

- the connector HD forwarder was waiting out stale restart backoff even after a fresh enable request

Fix:

- make the HD forwarder wake immediately on explicit enable or source changes

### `/devices` shows an old `Last Seen`

Interpretation:

- state messages may be flowing, but heartbeat ingest or device `lastSeen` updates are missing

Check:

- `mqtt-bridge` logs for `heartbeat_forwarded`
- connector is publishing `agents/{agentId}/heartbeats`
- Topology updates `devices.lastSeen` from resolved heartbeat `deviceId`

### `AI HD` toggle is missing or disabled

Check:

- device is enrolled
- device has mapped `agentId`
- device has mapped `cameraId`
- the camera has an HD source configured
- the connector is online

## 14. Which Document To Use For The Next Connector

Use these documents in this order:

1. [AI Service Zero-To-Live Checklist](./ai-service-zero-to-live-checklist.md)
   - use this when the goal is specifically to get an AI service reading a live feed fast
   - contains only UI steps and commands
2. [AI HD Toggle Architecture](./ai-hd-toggle-architecture.md)
   - explains the role of `sd`, `hd_ai`, `hd_source`, and `hd_hevc`
   - explains why viewer HD and AI HD are separate
3. [Raspberry Pi Connector Deployment Guide](./connector-pi-deployment-user-guide.md)
   - use this as the primary runbook for a new Pi deployment
   - covers enrollment, mapping, Tailscale, MQTT mTLS, and product verification
4. [Connector Enterprise Bootstrap Checklist](./connector-enterprise-bootstrap-checklist.md)
   - use this for certificate bootstrap, enrollment package structure, and device identity lifecycle
5. [Agent To MediaMTX Setup Manual](./agent-to-mediamtx-setup-manual.md)
   - use this for RTSP publish paths, MediaMTX expectations, and connector ingest wiring
6. [Deploy VM](./deploy-vm.md)
   - use this when the Hub VM runtime must be updated before onboarding another connector

If you only open one document for the next rollout, open this guide first, then cross-check the architecture document.

## 15. Minimal Operator Checklist

1. Verify the Hub deployment already contains the AI HD architecture.
2. Join both Hub and Pi to the same tailnet.
3. Expose MQTT through Tailscale Serve to `127.0.0.1:8883`.
4. Verify RTSP publish ingress is reachable from the Pi.
5. Enroll the device in `/devices`.
6. Add agent and camera mappings.
7. Generate the enrollment package.
8. Configure the Pi connector with bootstrap endpoints, MagicDNS MQTT URI, and MQTT mTLS file paths.
9. Set `SD_TRANSCODE=true` so SD is browser-playable.
10. Start the connector container.
11. Verify `/devices`, `/inventory`, and `/live`.
12. Verify all four relevant formats behave as intended:
    - `sd` for preview
    - `hd_source` as the temporary internal viewer-HD source
    - `hd_hevc` for live viewers
    - `hd_ai` for durable AI

Operational note:

- `sd` should be WHEP-playable all the time
- `hd_hevc` is expected to be on-demand
- `hd_ai` is not guaranteed to be WHEP-playable unless its published codec is WebRTC-compatible

If all three are true, the deployment is healthy:

- `/devices` shows the connector with a current `Last Seen`
- `/inventory` shows `AI HD` enabled for the intended camera
- `/live` shows a working SD tile and HD playback for that camera
