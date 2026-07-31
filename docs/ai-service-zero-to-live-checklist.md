# AI Service Zero-To-Live Checklist

Use this checklist when you want an AI service to read a Veyviz camera feed over the current Hub contract.

This document uses example values. Replace them with the tenant, host, project, and secret names for your deployment.

## 1. Set Example Variables

```bash
APP_HOST=https://hub.veyviz.com
TENANT_REALM=demo
CLIENT_ID=ai-live-reader
GCP_PROJECT=veyviz-phase-3
SECRET_NAME=veyviz-prod-ai-live-reader-client-secret
AGENT_ID=veyviz_mall_floor3
CAMERA_ALIAS=cam-01
CAMERA_RESOURCE_ID=veyviz_mall_floor3-cam-01
AI_VARIANT=hd_ai
```

Notes:

- `CAMERA_ALIAS` is the short camera id used by the live access API.
- `CAMERA_RESOURCE_ID` is the unique resource id used for IAM camera-scoped bindings.
- For long-running AI readers, use `hd_ai`.

## 2. Before You Start

Have these ready:

- Veyviz admin access on your Hub host
- Keycloak admin access for the tenant realm
- an AI host or AI worker that can reach the Hub private RTSP ingress
- the camera you want to use
- access to your secret store

## 3. Turn On AI HD For The Camera

UI clicks:

1. Sign in to the Hub web app.
2. Open `Site Topology`.
3. Open `Cameras`.
4. Find the camera.
5. Turn on `AI HD`.
6. Wait until the row shows `Enabled`.

Verify:

1. Confirm the mapped connector/device is online.
2. If you have live-state visibility, confirm the camera remains healthy after the toggle.

## 4. Create The Machine Client In Keycloak

UI clicks:

1. Open the Keycloak admin host.
2. Open the tenant realm.
3. Open `Clients`.
4. Click `Create client`.
5. Choose `OpenID Connect`.
6. Enter a stable client id.

Example:

- `ai-live-reader`

7. Turn on:
   - `Client authentication`
   - `Service accounts`
8. Save.
9. Open the client `Credentials` tab.
10. Copy the generated secret.

## 5. Store The Client Secret

Example using GCP Secret Manager:

```bash
gcloud secrets create "${SECRET_NAME}" \
  --replication-policy=automatic \
  --project="${GCP_PROJECT}"

printf '%s' "$CLIENT_SECRET" | gcloud secrets versions add \
  "${SECRET_NAME}" \
  --data-file=- \
  --project="${GCP_PROJECT}"
```

If the secret already exists, run only the second command.

## 6. Create The Stream Read Role

UI clicks in Veyviz:

1. Open `Access Control`.
2. Open `Roles & Permissions`.
3. If role `machine.live.reader` already exists, reuse it.
4. If it does not exist, click `Create Custom Role`.
5. Set:
   - name: `machine.live.reader`
   - permission: `camera.streams.read`
6. Save the role.

## 7. Bind The Machine Client To Cameras

UI clicks in Veyviz:

1. Stay on `Access Control`.
2. Open `Roles & Permissions`.
3. In `Machine & device bindings`, set:
   - `Principal type`: `client`
   - `Client ID`: `${CLIENT_ID}`
   - `Role`: `machine.live.reader`

### 7A. One Camera Only

1. Set `Scope` to `camera`.
2. In `Camera scope picker`, search the camera.
3. Click `Use ID`.
4. Confirm the `Scope ID` field is filled with the unique camera resource id.

Example:

- `veyviz_mall_floor3-cam-01`

5. Click `Save machine binding`.

Do not use the camera alias such as `cam-01` for a camera-scoped machine binding.

### 7B. All Cameras In One Site

1. Set `Scope` to `site`.
2. Select the site id.
3. Click `Save machine binding`.

### 7C. All Cameras In The Tenant

1. Set `Scope` to `global`.
2. Click `Save machine binding`.

## 8. Join The AI Host To The Private Network

Your AI host must be able to reach the Hub RTSP ingress privately. Tailscale is the usual self-serve option.

Example for Linux:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --hostname ai-worker-01
```

Validate reachability to the Hub RTSP ingress:

```bash
nc -vz veyviz-hub.tail4507f4.ts.net 8554
```

Use the hostname or private address that your deployment actually exposes.

## 9. Get An Access Token

```bash
AI_CLIENT_SECRET="$(gcloud secrets versions access latest \
  --secret="${SECRET_NAME}" \
  --project="${GCP_PROJECT}")"

TOKEN="$(curl -s -X POST \
  "${APP_HOST}/keycloak/realms/${TENANT_REALM}/protocol/openid-connect/token" \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  --data-urlencode 'grant_type=client_credentials' \
  --data-urlencode "client_id=${CLIENT_ID}" \
  --data-urlencode "client_secret=${AI_CLIENT_SECRET}" | jq -r '.access_token')"
```

## 10. Ask Hub For RTSP Access

The machine RTSP route accepts `sd`, `hd_hevc`, and `hd_ai`. AI readers should use `hd_ai`.

```bash
RESP="$(curl -s \
  -H \"Authorization: Bearer $TOKEN\" \
  \"${APP_HOST}/web-api/live/client/rtsp-access?agentId=${AGENT_ID}&cameraId=${CAMERA_ALIAS}&variant=${AI_VARIANT}\")"

URL="$(printf '%s' \"$RESP\" | jq -r '.data.rtspUrl')"
USER="$(printf '%s' \"$RESP\" | jq -r '.data.username')"
PASS="$(printf '%s' \"$RESP\" | jq -r '.data.password')"
PATH_VALUE="$(printf '%s' \"$RESP\" | jq -r '.data.path')"
VARIANT_VALUE="$(printf '%s' \"$RESP\" | jq -r '.data.variant')"
```

Expected:

- `VARIANT_VALUE` is `hd_ai`
- `PATH_VALUE` is `agents/${AGENT_ID}/${CAMERA_ALIAS}/hd_ai`
- `USER` is usually `jwt`
- `PASS` is a short-lived signed read ticket

## 11. Verify The Feed

```bash
ffprobe -rtsp_transport tcp "rtsp://${USER}:${PASS}@${URL#rtsp://}"
```

If the feed is live, connect the AI service to the same RTSP URL with the same username and password.

## 12. If The AI Service Needs Every Camera

Do this once:

1. create one client
2. bind it with `scope=global`

Do this per camera:

1. call `/web-api/live/client/rtsp-access`
2. pass that camera's `agentId`
3. pass that camera's `cameraId`
4. open one RTSP session for that camera

The binding can be broad.
The RTSP access call is still one stream at a time.

## 13. Current Contract Notes

- The machine read route is `/web-api/live/client/rtsp-access`.
- Valid variants are `sd`, `hd_hevc`, and `hd_ai`.
- Durable AI readers should use `hd_ai`, not `hd_hevc`.
- Camera-scoped machine bindings must use the unique camera resource id, not the short alias.
- The exact host, realm, secret name, and private RTSP ingress vary by environment. Keep them parameterized in automation and runbooks.
