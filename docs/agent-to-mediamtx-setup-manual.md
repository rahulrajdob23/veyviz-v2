# Agent To MediaMTX Setup Manual

This guide explains the current connector-to-Hub media contract.

Status:

- Hub-side statements in this file are verified against the code in this repo.
- Connector runtime behavior is a contract for the external connector repository and deployment packages.
- Older versions of this guide referred to `camera-agent` and static `publisher` credentials. Current Hub deployments use device mTLS plus short-lived RTSP publish tickets.

Hub files of record:

- `mediamtx.yml`
- `docker-compose.vm.yml`
- `services/api-gateway/src/services/rtsp-auth.service.ts`
- `services/api-gateway/src/api/device/device.controller.ts`
- `services/api-gateway/src/api/device/device.service.ts`
- `services/mqtt-bridge/src/index.ts`
- `services/topology/src/services/live-state.service.ts`

Operational companion docs:

- `docs/connector-enterprise-bootstrap-checklist.md`
- `docs/connector-pi-deployment-user-guide.md`
- `docs/ai-hd-toggle-architecture.md`
- `docs/customer-connectivity-architecture-and-runbook.md`

## 1. Current Stream Model

The current product uses these paths:

- `tenants/{tenantId}/agents/{agentId}/{cameraId}/sd`
  - baseline stream from the connector
- `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_ai`
  - durable AI HD stream from the connector
- `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source`
  - temporary viewer-HD source from the connector
- `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc`
  - browser-facing HD stream published by the Hub `live-transcoder`

Important rule:

- connectors should publish `sd`, `hd_ai`, and `hd_source`
- connectors should not publish viewer HD directly to `hd_hevc`

## 2. End-To-End Flow

Current end-to-end flow:

```text
local DVR/NVR RTSP
-> connector
-> ffmpeg forwarder
-> Hub MediaMTX publish path
-> optional Hub live-transcoder for viewer HD
-> RTSP or WHEP readers
```

Viewer HD flow:

```text
connector publishes hd_source
-> live-transcoder reads hd_source
-> live-transcoder publishes hd_hevc
-> browser reads hd_hevc
```

AI flow:

```text
connector publishes hd_ai
-> AI service reads hd_ai over RTSP
```

## 3. Current Hub MediaMTX Configuration

The current Hub MediaMTX config provides:

- `rtspAddress: :8554`
- `webrtc: yes`
- `webrtcEncryption: yes`
- `authMethod: http`
- `authHTTPAddress: https://api-gateway-core:3443/api/internal/rtsp-auth/mediamtx`
- `overridePublisher: yes`
- `paths.all_others`

What this means:

- MediaMTX does not rely on static publisher credentials in `mediamtx.yml`
- publish and read auth are delegated to the Hub RTSP auth service
- arbitrary connector publish paths under `all_others` are allowed if the ticket authorizes them

## 4. Current Publish Auth Model

Current production-style connector publishing uses short-lived publish tickets.

The device-facing endpoint is:

```text
/connector-api/api/device/publish-ticket
```

Internally this maps to:

```text
/api/device/publish-ticket
```

Authentication model:

- device mTLS
- device identity derived from the active client certificate
- no static `publisher` username/password in `mediamtx.yml`

Current request shape:

```json
{
  "streams": [
    {
      "agentId": "veyviz_mall_floor1",
      "cameraId": "cam-01",
      "variant": "sd"
    },
    {
      "agentId": "veyviz_mall_floor1",
      "cameraId": "cam-01",
      "variant": "hd_source"
    },
    {
      "agentId": "veyviz_mall_floor1",
      "cameraId": "cam-01",
      "variant": "hd_ai"
    }
  ]
}
```

Current response shape:

```json
{
  "data": {
    "deviceId": "veyviz-connector",
    "streams": [
      {
        "agentId": "veyviz_mall_floor1",
        "cameraId": "cam-01",
        "variant": "sd",
        "path": "agents/veyviz_mall_floor1/cam-01/sd",
        "publishUrl": "rtsp://hub.tailnet.ts.net:8554/agents/veyviz_mall_floor1/cam-01/sd",
        "token": "<signed-jwt>",
        "expiresAt": "2026-04-12T12:00:00.000Z",
        "refreshAt": "2026-04-12T11:59:30.000Z"
      }
    ]
  }
}
```

Connector implementations can present the publish ticket either:

- as `?jwt=<token>` on the RTSP URL
- or as the RTSP password

The current Hub RTSP auth service accepts both.

## 5. Current Read Auth Model

Current RTSP read flows are separate from publish flows.

Examples:

- machine AI readers call `/web-api/live/client/rtsp-access`
- Hub issues a short-lived RTSP read ticket
- readers typically connect as `jwt:<token>`

Important:

- publish tickets are for connector ingest only
- do not expose publish JWTs to viewers or AI consumers

## 6. Current MQTT Topics

### 6.1 Durable AI Policy

Topic:

```text
agents/{agentId}/cameras/{cameraId}/policy
```

Current payload:

```json
{
  "version": 13,
  "sdEnabled": true,
  "aiHdEnabled": true,
  "reason": "inventory_toggle",
  "updatedAt": 1774439000000
}
```

Properties:

- QoS `1`
- retained

### 6.2 Temporary Viewer-HD Control

Topic:

```text
agents/{agentId}/cameras/{cameraId}/control
```

Current payload:

```json
{
  "hd_forward": true,
  "ttl_sec": 300,
  "reason": "viewer_live",
  "ts": 1774439000000
}
```

Properties:

- QoS `1`
- not retained

### 6.3 Runtime State

Topic:

```text
agents/{agentId}/cameras/{cameraId}/state
```

Current runtime fields expected by the Hub:

```json
{
  "streamRuntime": {
    "sdRunning": true,
    "aiHdRunning": true,
    "viewerHdRunning": false,
    "lastAppliedVersion": 13,
    "lastPolicyAckAt": 1774439012000,
    "lastError": ""
  }
}
```

Optional note:

- ACLs still allow `agents/{agentId}/cameras/{cameraId}/control/ack`
- the current Hub runtime projection depends on `state`, not `control/ack`

## 7. Minimum Hub Requirements

To make connector publishing work, all of these must be true:

1. MediaMTX is running and listening on `8554`
2. MediaMTX HTTP auth can reach `api-gateway-core`
3. the device-facing publish-ticket endpoint is reachable
4. the connector device has an active certificate
5. the device has camera/agent mappings for the requested publish paths
6. the connector can reach the private RTSP publish ingress
7. the MQTT broker is reachable privately and the connector certificate is trusted

For browser HD, one extra requirement exists:

8. `live-transcoder` must be running so `hd_source` can become `hd_hevc`

## 8. Recommended Connectivity Modes

Recommended order:

1. Tailscale-only private RTSP publish
2. enterprise VPN private RTSP publish
3. public RTSP publish only for controlled testing or break-glass compatibility

For current deployments:

- keep RTSP ingest private whenever possible
- do not assume a public hostname exposes `8554`
- validate actual reachability from the connector host before debugging anything else

Example reachability check:

```bash
nc -vz veyviz-hub.tail4507f4.ts.net 8554
```

## 9. Current Connector Expectations

The external connector runtime should:

1. read local SD and HD source RTSP URLs from the site network
2. request publish tickets for the variants it needs to publish
3. refresh publish tickets before `refreshAt`
4. publish `sd` continuously when configured
5. publish `hd_ai` according to retained `policy` state
6. publish `hd_source` only while viewer-HD control is active
7. report `streamRuntime` on the MQTT `state` topic
8. ignore stale retained policy messages by comparing `version`

Use these source-to-target mappings:

- SD source -> `sd`
- HD source -> `hd_ai`
- HD source -> `hd_source`

Do not use:

- HD source -> `hd_hevc`

## 10. Validation Checklist

Use this exact order.

### Step 1: Verify DVR/NVR reachability locally

On the connector host:

```bash
ffmpeg -rtsp_transport tcp -i "<SD_RTSP_SOURCE>" -t 2 -f null -
```

If this fails, stop there and fix local camera reachability first.

### Step 2: Verify private RTSP ingress reachability

From the connector host:

```bash
nc -vz <hub-private-hostname-or-ip> 8554
```

### Step 3: Verify publish-ticket issuance

Confirm the connector can call the publish-ticket endpoint and receives:

- `publishUrl`
- `token`
- `expiresAt`
- `refreshAt`

### Step 4: Verify MediaMTX path readiness

On the Hub:

```bash
docker compose -f docker-compose.vm.yml --env-file .env.local.vm exec mediamtx \
  wget -qO- --no-check-certificate https://127.0.0.1:9997/v3/paths/list
```

Expected:

- `sd` becomes `ready: true`
- `hd_ai` becomes `ready: true` when AI HD is enabled
- `hd_source` appears while viewer HD is active
- `hd_hevc` appears after `live-transcoder` is working

### Step 5: Verify MQTT runtime state

Confirm the connector publishes `state` updates with:

- `sdRunning`
- `aiHdRunning`
- `viewerHdRunning`
- `lastAppliedVersion`

## 11. Current Security Hardening

The current Hub runtime also hardens TURN and WebRTC transport:

- `webrtc-pki-init` provisions DTLS material for MediaMTX and TURN
- TURN denies relay access to reserved IPv4 and IPv6 ranges with repeated `--denied-peer-ip` rules
- TURN disables TLS 1.0 and 1.1
- MediaMTX enables WebRTC encryption and loads dedicated DTLS certs from `/run/webrtc-pki`

Useful verification commands:

```bash
docker compose -f docker-compose.vm.yml --env-file .env.local.vm up -d webrtc-pki-init mediamtx turn
docker compose -f docker-compose.vm.yml --env-file .env.local.vm exec turn sh -lc "tr '\0' '\n' </proc/1/cmdline | grep -E -- '--denied-peer-ip=|--cipher-list=|--no-tlsv1'"
docker compose -f docker-compose.vm.yml --env-file .env.local.vm exec mediamtx sh -lc "grep -E '^webrtc(Encryption|ServerKey|ServerCert):' /mediamtx.yml"
```

## 12. Troubleshooting Map

### Symptom: connector can read locally but nothing appears in MediaMTX

Likely causes:

- private RTSP ingress is unreachable
- publish-ticket request failed
- the publish ticket expired and was not refreshed
- the connector is publishing to the wrong path

### Symptom: SD works but viewer HD never appears

Likely causes:

- no MQTT `control` message is reaching the connector
- connector is publishing viewer HD to `hd_hevc` instead of `hd_source`
- `live-transcoder` is down or cannot publish `hd_hevc`

### Symptom: AI HD never appears

Likely causes:

- no retained `policy` message reached the connector
- connector ignored or mishandled the `version`
- connector never requested a publish ticket for `hd_ai`
- camera mapping does not authorize the requested publish path

### Symptom: old static publisher credentials still seem to be in use

Current Hub deployments do not declare static publisher credentials in `mediamtx.yml`.
If your connector still depends on `publisher:publisher-pass`, that connector flow is older than the current Hub contract and should be upgraded to publish-ticket auth.
