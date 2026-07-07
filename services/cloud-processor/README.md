# Cloud Processor

Demand-driven SD fallback processor. It subscribes to
`agents/+/cameras/+/sd/fallback-demand`, decodes only actively demanded SD RTSP
streams from MediaMTX by default, publishes JPEG tiles to MQTT, and optionally
fans out JPEGs to an AI HTTP endpoint.

Demand payloads are JSON objects with `activeFallbackClients`, `priority`,
`targetFps`, and `expiresAt`. `tenantId` may be included in the payload or MQTT
user properties. A zero `activeFallbackClients` value removes the camera demand.
Accepted priority labels are `focused`, `visible`, `thumbnail`, and `background`;
`thumbnail` is lower than visible demand and outranks background demand.

Capture cadence uses the selected demand's `targetFps`, or the configured SD JPEG
FPS when no demand is selected; it does not scale by total configured camera
count. Without demand,
`PROCESSOR_BACKGROUND_REFRESH_ENABLED=false` keeps the worker idle and avoids
opening RTSP by default. Capacity pressure is reported as processor state
`status: "capacity_wait"` when a camera is waiting for decoder or active-camera
capacity.

`PROCESSOR_PERSISTENT_FALLBACK_ENABLED` is parsed and exposed in
`processorState.persistentFallbackEnabled`, but persistent decoder promotion is
not active in this single-frame fallback processor yet. With background refresh
disabled, idle cameras still do not open RTSP, and
`processorState.persistentDecoderPromoted` remains `false`.

## Env

- `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD`
- `MEDIA_MTX_RTSP_BASE` (e.g. `rtsp://viewer:viewer-pass@mediamtx:8554`)
- `RTSP_TRANSPORT` (default `tcp`)
- `PROCESSOR_SD_RTSP_PATH_TEMPLATE` (default `tenants/{tenantId}/agents/{agentId}/{cameraId}/sd`)
- `PROCESSOR_SD_FRAME_TOPIC_TEMPLATE` (default `agents/{agentId}/cameras/{cameraId}/sd/frame`)
- `PROCESSOR_STATE_TOPIC_TEMPLATE` (default `agents/{agentId}/cameras/{cameraId}/proc/state`)
- `PROCESSOR_SD_JPEG_FPS` (default `1`)
- `PROCESSOR_VISIBLE_FALLBACK_FPS` (default `1`)
- `PROCESSOR_MAX_DECODER_WORKERS` (default `2`)
- `PROCESSOR_MAX_ACTIVE_FALLBACK_CAMERAS` (default `6`)
- `PROCESSOR_BACKGROUND_REFRESH_ENABLED` (default `false`)
- `PROCESSOR_CAMERA_IDLE_CLOSE_SEC` (default `20`)
- `PROCESSOR_OFFLINE_BACKOFF_MIN_SEC` (default `10`)
- `PROCESSOR_OFFLINE_BACKOFF_MAX_SEC` (default `120`)
- `PROCESSOR_CACHE_MAX_AGE_SEC` (default `10`)
- `PROCESSOR_PERSISTENT_FALLBACK_ENABLED` (default `false`)
- `PROCESSOR_RTSP_OPEN_TIMEOUT_SEC` (default `5`)
- `PROCESSOR_CAPTURE_TIMEOUT_SEC` (default `10`)
- `PROCESSOR_RTSP_MAX_BACKOFF_SEC` (default `30`)
- `PROCESSOR_SD_JPEG_QUALITY` (default `80`)
- `PROCESSOR_SD_MAX_WIDTH` / `PROCESSOR_SD_MAX_HEIGHT` (default `426`/`240`)
- `PROCESSOR_STATE_INTERVAL_SEC` (default `5`)
- `PROCESSOR_RTSP_RETRY_BACKOFF` (default `3`)
- `PROCESSOR_CAMERAS_FILE` (preferred JSON file containing a list of `{agentId,cameraId,sdPath?}` objects)
- `PROCESSOR_CAMERAS_JSON` (fallback list of `{agentId,cameraId,sdPath?}` objects)
- `PROCESSOR_TENANT_ID` (single-camera/default tenant fallback; generated manifests carry `tenantId` per camera)
- `AGENT_ID`, `CAMERA_ID` (single-camera fallback when `PROCESSOR_CAMERAS_JSON` is empty)
- `PROCESSOR_AI_ENDPOINT` (optional HTTP endpoint)
- `PROCESSOR_AI_TIMEOUT_MS` (default `2000`)
- `PROCESSOR_AI_BEARER_TOKEN` (optional)
- `PROCESSOR_AI_FPS` (default `1`)
