# Platform Migration Change Report

Last updated: April 12, 2026

Audience:

- teams migrating this product to Kubernetes
- teams packaging the stack for bare-metal customer installs
- platform engineers who need to know what changed in the running product before reproducing it elsewhere

## 1. Executive summary

This rollout changed the platform in six high-impact areas:

1. device enrollment and mapping now has stronger ACL/runtime convergence guarantees
2. dashboard "cameras online" now follows fresh live-state instead of stale camera runtime remnants
3. viewer HD is now a two-stage flow:
   - connector publishes `hd_source`
   - hub-side `live-transcoder` produces browser-facing `hd_hevc`
4. live viewer-HD reliability now depends on:
   - browser lease renewal
   - a larger/tuned `live-transcoder` service envelope
5. forensics now has a documented external processor contract and websocket-first browser updates
6. operational security was tightened around:
   - Keycloak admin isolation
   - callback identity
   - processor target controls
   - env/secret hygiene

## 2. Architecture changes that affect migration

### 2.1 Device mapping and ACL convergence

Changed behavior:

- device mutations no longer just "request" an ACL refresh and return immediately
- they now wait for ACL application to catch up before the admin action returns success

Key implementation points:

- [runtime-config-refresh.service.ts](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/services/topology/src/services/runtime-config-refresh.service.ts)
- [devices.service.ts](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/services/topology/src/services/devices.service.ts)

Why this matters for Kubernetes / bare metal:

- a topology mutation now assumes there is a reliable control path from DB state to runtime broker/manifests
- your target platform must preserve that guarantee, not only the Mongo write

Important migration implication:

- `runtime-config-refresher` currently writes generated files and restarts services using the Docker socket
- in Kubernetes, that should become a controller/operator/config rollout pattern instead of Docker socket restarts
- on bare metal, that can remain a file-render + service-restart pattern, but the restart primitive may differ from Docker Compose

Relevant refresher code:

- [main.mjs](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/services/runtime-config-refresher/src/main.mjs)

### 2.2 Runtime-config self-heal

Changed behavior:

- the runtime refresher is no longer purely event-driven
- it also does periodic full reconciliation by default every 5 minutes

Why this exists:

- if an ACL/manifest refresh trigger is missed, the system should still self-heal instead of staying stale forever

Current env knob:

- `RUNTIME_CONFIG_REFRESH_FULL_RECONCILE_MS=300000`

### 2.3 Live dashboard online semantics

Changed behavior:

- the dashboard online camera count no longer trusts stale `streamRuntime` alone
- it now requires fresh live-state/heartbeat data

Why this matters:

- "4/4 cameras online" now means fresh live-state updates are arriving
- it does not mean `hd_ai` is enabled
- it does not mean viewer HD is active
- it does not mean `hd_hevc` is already ready

Relevant code:

- [dashboard.service.ts](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/services/topology/src/services/dashboard.service.ts)
- [live-state.service.ts](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/services/topology/src/services/live-state.service.ts)

### 2.4 Viewer-HD architecture

Current model:

- `sd` = default baseline browser/live stream
- `hd_ai` = durable HD path for AI / external RTSP consumers
- `hd_source` = temporary internal viewer-HD source published by the connector
- `hd_hevc` = browser-facing viewer-HD output produced by hub `live-transcoder`

Why this matters for migration:

- browser HD is no longer a direct connector publish to `hd_hevc`
- any migration that only preserves old `sd + hd_ai + hd_hevc` assumptions is now incomplete
- the hub-side `live-transcoder` is part of the production data path

Relevant docs:

- [ai-hd-toggle-architecture.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/ai-hd-toggle-architecture.md)
- [agent-to-mediamtx-setup-manual.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/agent-to-mediamtx-setup-manual.md)

### 2.5 Viewer-HD lease renewal

Changed behavior:

- the browser now renews the viewer-HD request while the session remains open
- the API clamps TTL with `LIVE_HD_MAX_TTL_SEC`

Relevant code:

- [WebRTCPlayer.tsx](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/apps/web/components/webrtc/WebRTCPlayer.tsx)
- [live.service.ts](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/services/api-gateway/src/api/live/live.service.ts)

Migration implication:

- if you move to another ingress/runtime stack, preserve this lease-based behavior
- otherwise viewer-HD will appear flaky even when the media path itself is correct

### 2.6 Live-transcoder service envelope

Changed behavior:

- `live-transcoder` has been tuned and upsized for multi-camera viewer-HD load

Current validated VM envelope:

- memory limit: `1536m`
- `LIVE_TRANSCODER_PRESET=ultrafast`
- `LIVE_TRANSCODER_THREADS=2`
- `LIVE_TRANSCODER_CRF=28`
- `LIVE_TRANSCODER_MAXRATE_KBPS=6000`
- `LIVE_TRANSCODER_BUFSIZE_KBPS=12000`
- `LIVE_TRANSCODER_FFMPEG_LOGLEVEL=error`

Migration implication:

- do not size this service using the older 512 MB assumption
- in Kubernetes, give this component explicit CPU/memory requests and limits
- if you split this stack for bare metal, keep `live-transcoder` isolated enough that multi-camera HD load cannot starve unrelated services

Relevant code:

- [main.py](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/services/live-transcoder/main.py)
- [docker-compose.vm.yml](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docker-compose.vm.yml)

## 3. Identity, auth, and security changes

### 3.1 Keycloak admin isolation

Current model:

- public app login/OIDC stays on `APP_HOST`
- Keycloak admin console is isolated on `KEYCLOAK_ADMIN_PUBLIC_HOST`
- an outer Caddy basic-auth gate sits in front of the admin console entry path

Migration implication:

- preserve the split-host design and outer gate behavior
- do not collapse Keycloak admin back onto the main app host

Primary doc:

- [keycloak-admin-host-runbook.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/keycloak-admin-host-runbook.md)

### 3.2 Forensics callback identity and push model

Current model:

- processor results are accepted only from the configured machine client identity
- browser updates are websocket-first, with polling only as fallback

Migration implication:

- preserve both the callback identity check and the push channel behavior
- do not regress to a publicly writable callback endpoint or browser-only polling

Primary docs:

- [forensics-processor-integration-guide.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/forensics-processor-integration-guide.md)
- [user-guide-live-watchlist-forensics.md](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/docs/user-guide-live-watchlist-forensics.md)

### 3.3 Environment hygiene

Changed practice:

- the real `.env.vm` should be treated as an operator-local file, not a tracked repo artifact
- `.env.vm.example` is the committed source-of-truth template
- runtime secrets continue to come from Secret Manager during render

Migration implication:

- Kubernetes should map these values into Secret / ConfigMap resources rather than committing an environment file
- bare-metal customer installs should keep the real env file local to the host and outside version control

## 4. Services and runtime components that migration teams must account for

These components are now part of the real product behavior and should not be treated as optional if you want parity:

- `runtime-config-refresher`
- `live-transcoder`
- `watchlist-service`
- `forensics-service`
- `loki`
- `promtail`

And these service relationships matter:

- `runtime-config-refresher` -> Mongo + runtime files + restart primitive
- `live-transcoder` -> MediaMTX + API gateway + runtime transcoder manifest
- `web` -> websocket-first forensics updates + viewer-HD lease renewal

## 5. Device identity semantics clarified

Important behavior:

- removing agent/camera mappings does not require rewriting the device certificate
- the certificate proves the device identity
- mappings/ACL decide what that device may publish/read
- deleting the device is separate from removing its mappings

Why this matters for migration:

- do not over-couple cert lifecycle to camera mapping lifecycle
- preserve the split between:
  - enrollment / identity
  - mappings / authorization
  - certificate revoke / rotate

## 6. Test coverage added for this rollout

The strongest end-to-end production matrix is now:

- [prod-device-live-matrix.spec.ts](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/apps/web/tests/e2e/prod-device-live-matrix.spec.ts)

It covers:

- device add/remove/delete convergence into broker ACL
- all 16 AI-HD camera subsets across 4 cameras
- all 16 viewer-HD camera subsets across 4 cameras

Supporting targeted unit coverage was also added across topology, API gateway, and live-transcoder.

## 7. Current GCP VM status

As of this report:

- the functional code changes were deployed to the GCP VM
- the production matrix was executed against `app.veyviz.com`
- targeted regression tests were re-run locally on the current tree

The live deployment/test details should be refreshed again whenever a new rollout is performed after this report.

## 8. Recommended migration checklist

1. Preserve `runtime-config-refresher` behavior, but replace Docker-socket restart logic with the target platform's native rollout/update mechanism.
2. Preserve the `hd_source -> live-transcoder -> hd_hevc` viewer-HD pipeline.
3. Size `live-transcoder` explicitly; do not inherit the old 512 MB assumption.
4. Preserve device identity vs mapping separation.
5. Preserve websocket-first forensics result delivery and callback client identity enforcement.
6. Keep the real deployment env file out of version control and source runtime secrets from the target platform's secret store.
