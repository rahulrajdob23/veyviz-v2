# AI HD Toggle Architecture

This document describes the current Hub implementation and the connector-side contract for the AI HD toggle.

Hub-side behavior in this file is verified against the code in this repo.
Connector-side items remain a contract for the external connector repository and must stay aligned with the Hub topics and path conventions documented here.

## 1. Stream Roles

The current product uses four stream roles:

- `sd`
  - always-on baseline stream
- `hd_ai`
  - durable AI-owned HD stream
- `hd_source`
  - temporary viewer-HD source published by the connector
- `hd_hevc`
  - browser-facing HD output produced by the Hub `live-transcoder`

Canonical RTSP paths:

```text
tenants/{tenantId}/agents/{agentId}/{cameraId}/sd
tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_ai
tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source
tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc
```

Rules:

- AI services should prefer `hd_ai`.
- Browser playback should use `sd` or `hd_hevc`.
- Connector viewer-HD source must publish to `hd_source`, not `hd_hevc`.

## 2. Current Hub Implementation

The AI HD toggle is already implemented in the Hub.

Current files of record:

- UI: `apps/web/app/[locale]/inventory/page.tsx`
- generic web API proxy: `apps/web/app/web-api/[...path]/route.ts`
- API Gateway controller: `services/api-gateway/src/api/cameras/cameras.controller.ts`
- API Gateway service: `services/api-gateway/src/api/cameras/cameras.service.ts`
- topology controller: `services/topology/src/domains/topology/topology.controller.ts`
- topology service: `services/topology/src/domains/topology/topology.service.ts`
- topology persistence: `services/topology/src/services/cameras.service.ts`
- camera model: `services/topology/src/models/camera.model.ts`
- AI registry sync: `services/topology/src/services/ai-camera-registry.service.ts`
- runtime projection: `services/topology/src/services/live-state.service.ts`
- MQTT bridge policy publish: `services/mqtt-bridge/src/index.ts`

## 3. Current UI Behavior

The toggle lives under:

- `Site Topology > Cameras`

Current behavior in the web app:

- each camera card renders an `AI HD` switch
- the UI performs an optimistic update
- the badge shows `Enabled`, `Disabled`, `Applying...`, or `Error`
- the switch is disabled while the request is pending
- the current implementation only enables the toggle on live camera cards

The current UI does not yet render explicit disable reasons such as:

- `No mapped connector`
- `No HD source configured`
- `Connector offline`

That behavior appeared in older design notes, but it is not what the current UI ships today.

## 4. Current Request Path

The browser writes AI HD desired state through:

```text
PATCH /web-api/cameras/:cameraId/stream-policy
```

Example body:

```json
{
  "aiHdEnabled": true
}
```

Important implementation detail:

- the web app does not use a dedicated Next.js route file for this path
- `/web-api/cameras/...` is forwarded by the generic proxy in `apps/web/app/web-api/[...path]/route.ts`
- the upstream API Gateway route is `PATCH /api/cameras/:id/stream-policy`

## 5. Camera Data Shape

Current camera documents store desired state and runtime state separately.

```ts
streamPolicy?: {
  sdEnabled?: boolean;
  aiHdEnabled?: boolean;
  version?: number;
  updatedAt?: number;
  updatedBy?: string;
};

streamRuntime?: {
  sdRunning?: boolean;
  aiHdRunning?: boolean;
  viewerHdRunning?: boolean;
  lastAppliedVersion?: number;
  lastPolicyAckAt?: number;
  lastError?: string;
};
```

Why this matters:

- desired state remains separate from observed runtime
- reconnect and duplicate-delivery handling can use `version`
- UI and downstream services can see both policy and runtime

## 6. Current Hub Write Path

When the operator flips the toggle:

1. the web app sends `PATCH /web-api/cameras/:cameraId/stream-policy`
2. the generic `/web-api` proxy forwards to the API Gateway route `PATCH /api/cameras/:id/stream-policy`
3. the API Gateway posts the write to runtime-config-controller over internal HTTP,
   `POST /runtime-config/camera-stream-policies`
   (`services/api-gateway/src/api/cameras/cameras.service.ts`)
4. runtime-config-controller is the persistence authority: it rebuilds the policy record,
   bumps `version` under an optimistic-version replace, and stores it in its own Mongo
   collection (`services/runtime-config-controller/src/authority-store.ts`)
5. the controller immediately publishes that record through `stream-policy-owner` to
   `mqtt-bridge` `POST /bridge/stream-policy`, then marks the record published or failed;
   failed records are retried from the pending queue
   (`services/runtime-config-controller/src/stream-policy-owner.ts`)
6. the same owner writes the AI camera registry hash and event in Redis (see the
   integration manual, section 6.1)
7. mqtt-bridge rebuilds the retained payload and publishes it (section 7.1)

Topology is **not** the persistence authority for this policy. Its `streamPolicy` is a
seeded read-side copy, and it is a second writer of the `ai:camera` Redis hash through its
own camera sync.

There is no `cameras.stream-policy.set` RPC command. The string survives only as the
controller's internal refresh-action label and must not be used as a write API:

```text
cameras.stream-policy.set
```

Source: `services/runtime-config-controller/src/controller.ts` (`action:` field of the
processor/transcoder refresh request issued after the policy is stored).

## 7. MQTT Contracts

### 7.1 Durable AI Policy Topic

Current durable AI policy topic:

```text
tenants/{tenantId}/agents/{agentId}/cameras/{cameraId}/policy
```

Source: `services/mqtt-bridge/src/index.ts`, `/bridge/stream-policy` handler. The topic is
tenant-scoped; the untenanted `agents/{agentId}/cameras/{cameraId}/policy` shape documented
here previously never matched what the bridge publishes.

Current payload shape:

```json
{
  "version": 13,
  "sdEnabled": true,
  "aiHdEnabled": true,
  "reason": "inventory_toggle",
  "updatedAt": 1774439000000
}
```

Optional ai_hd direct-feed fields, published only when the stored policy sets them:

```json
{
  "aiHdDelivery": "direct",
  "aiHdAllowedClients": ["pukalakkatt-ai-runtime-prod-v2"]
}
```

- `aiHdDelivery` is `cloud` or `direct`. **Absent means `cloud`** — an older policy record
  produces exactly the five keys above, byte-identical to today, so a connector that has
  never seen these fields is unaffected.
- `aiHdAllowedClients` is emitted only alongside `aiHdDelivery`, and holds at most 16
  service-client ids. It is a **deny-only narrowing check, never a grant**: the connector
  admits a read only when the caller presents a short-lived hub-signed ticket, and then
  additionally requires that ticket's subject to appear in this list. The subject is the
  service client's stable id, so these are ids — never display names.
- **No address anywhere in this system authorizes a read.** The peer-address surface that
  once stood here (`aiHdAllowedPeers`, `aiHdDirectAddress`) is deleted: the connector never
  consulted it, so it was configuration that looked like authorization and was not.

Rollout order (binding when these fields ship): the **mqtt-bridge image rolls before, or in
the same train as, runtime-config-controller, which rolls before or with api-gateway**. An
older downstream drops the unknown fields and still answers `200`, so the operator sees a
successful write while the connector never receives `direct` — a silent success, not an
error.

Current Hub publish behavior:

- QoS: `1`
- retain: `true`

This is published by runtime-config-controller's `stream-policy-owner` through the internal
`mqtt-bridge` `/bridge/stream-policy` endpoint. The API Gateway does not publish it directly.

### 7.2 Temporary Viewer-HD Control Topic

Viewer-HD control remains separate:

```text
agents/{agentId}/cameras/{cameraId}/control
```

Current payload shape:

```json
{
  "hd_forward": true,
  "ttl_sec": 300,
  "reason": "viewer_live",
  "ts": 1774439000000
}
```

Current Hub publish behavior:

- QoS: `1`
- retain: `false`

This topic is for temporary viewer-HD behavior only.
It must not be reused for durable AI HD state.

### 7.3 Runtime State Topic

Connector runtime still reports on:

```text
agents/{agentId}/cameras/{cameraId}/state
```

Current `streamRuntime` additions expected in state payloads:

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

- connector implementations may still emit `control/ack`
- Hub ACL generation still permits it
- the authoritative runtime signal consumed by the current Hub is the `state` topic with `streamRuntime`

## 8. AI Camera Registry Contract

The Hub syncs the AI camera registry in Redis from topology writes.

Current registry fields include:

```json
{
  "id": "demo-agent-cam-01",
  "agentId": "demo-agent",
  "cameraId": "cam-01",
  "siteId": "demo-site",
  "zoneId": "demo-zone",
  "permitted": true,
  "aiHdEnabled": true,
  "aiHdPath": "tenants/{tenantId}/agents/demo-agent/cam-01/hd_ai"
}
```

Downstream AI consumers should use `aiHdEnabled` and `aiHdPath` instead of guessing from `rtspUrl` or viewer-HD semantics.

## 9. Connector Contract To Maintain

The connector repository is not vendored into this workspace, so the items below are a required contract rather than code verified here.

Connector requirements:

1. subscribe to retained AI policy topics on `agents/{agentId}/cameras/{cameraId}/policy`
2. ignore stale policy messages using the monotonic `version`
3. publish durable AI HD to `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_ai` when `aiHdEnabled=true`
4. stop durable AI HD when `aiHdEnabled=false`
5. keep temporary viewer-HD behavior on the separate `control` topic
6. publish viewer-HD source to `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source`
7. publish runtime state on `agents/{agentId}/cameras/{cameraId}/state`
8. keep reconnect logic idempotent and version-aware

Connector publish-ticket expectations:

- request publish authorization for `sd`, `hd_ai`, and `hd_source`
- do not use `hd_hevc` as the connector viewer-HD target
- `hd_hevc` is the Hub-side target written by `live-transcoder`

## 10. Live Transcoder Relationship

The current browser-HD path is:

```text
connector publishes hd_source
-> live-transcoder reads hd_source
-> live-transcoder publishes hd_hevc
-> browser reads hd_hevc
```

This means:

- browser HD readiness depends on `hd_source` and `live-transcoder`
- `hd_ai` and viewer HD are intentionally separate
- viewer-HD controls must not stop `hd_ai`

## 11. Current Known Gaps Versus Older Design Notes

Older proposal text in this area is no longer accurate in a few places.

Current reality:

- the Hub implementation is already present; this is not a greenfield design
- the actual UI file is `apps/web/app/[locale]/inventory/page.tsx`, not `apps/web/app/inventory/page.tsx`
- the `/web-api/cameras/:cameraId/stream-policy` route is handled by the generic `/web-api` proxy, not a dedicated Next route file
- explicit toggle disable-reason text is not currently implemented in the UI

## 12. Operational Acceptance Criteria

Treat the implementation as healthy when all of the following are true:

1. an operator can toggle `AI HD` in `Site Topology > Cameras`
2. `streamPolicy.aiHdEnabled` persists in topology
3. the Hub publishes retained policy to `agents/{agentId}/cameras/{cameraId}/policy`
4. connector state updates include `streamRuntime.lastAppliedVersion`
5. MediaMTX shows a stable publisher on `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_ai` when AI HD is enabled
6. viewer HD creates `hd_source` first and `hd_hevc` second
7. viewer-HD controls do not affect `hd_ai`
8. the AI camera registry exposes `aiHdEnabled` and `aiHdPath`
