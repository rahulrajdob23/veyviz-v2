# Env/ConfigMap Drift Register

Config keys a service's own source code expects that its rendered ConfigMap does not (or vice
versa: keys a ConfigMap ships that no source reads) — found by hand while chasing the
`CAMERA_ONLINE_THRESHOLD_MS` defect below. Each entry states what makes it live, so it is not
rediscovered by a future sweep. All four entries were dormant/live as of 2026-08-20.

## Fixed: analytics camera online threshold (this defect)

`analytics-service-config` never carried `CAMERA_ONLINE_THRESHOLD_MS` (or either fallback,
`CAMERA_STALE_MS` / `CAMERA_STALE_TIMEOUT_MS`), so
`services/analytics/src/services/operational-telemetry.service.ts:94-99` silently fell back to its
coded default of `15000`. `topology-service-config` already declared
`CAMERA_ONLINE_THRESHOLD_MS: '60000'` (`deploy/k8s/base/platform-core/topology-service/configmap.yaml:29`)
— for a concern topology's own source code does not read (confirmed by full-repo search: only
`operational-telemetry.service.ts` and a comment in `camera-offline-watch.service.ts` reference the
key name). `docs/team-development-handoff-2026-05-21.md:382-390` records `60000` as the deliberate
fix for the "Dashboard camera online logic" bug (`4/11 online count came from stale streamRuntime`),
so `60000` is the documented product intent, not the coded `15000` fallback. Fixed by adding the key
to `deploy/k8s/base/analytics/analytics-service/configmap.yaml`. See the fix commit for detail.

## Dormant: `recordings` / `GCS_ALERTS_BUCKET`

Absent from `recordings-service-config` in both rendered profiles, along with both allowlist env
vars. `services/recordings/src/services/media-owner.service.ts:71-98` therefore builds a
one-entry allowlist (recordings bucket only), so any call naming the alerts bucket is refused (404
on read, 400 on ingest). Call sites that pass recording buckets today: `recordings.service.ts:62,274,311`,
`recording-export.worker.ts:261`. **Becomes live the day alert evidence is served through
recordings media.** Do not invent a bucket name to close this — the bucket is infrastructure, not a
code fix.

## Dormant: `iam` / `IAM_KEYCLOAK_RETRIES`

Not present on `iam-service-config` (`extracted-owner-services.yaml:63`); the `'2'` value lives on
`api-gateway-core-config`, which iam-service does not load. `keycloak-admin.service.ts:1114`
defaults to `1`. Effect: one fewer Keycloak retry than intended. Low severity, resilience-only.

## Dormant: `api-gateway` fallback trio

`NEXT_PUBLIC_API_BASE`, `APP_HOST`, `TURN_USER` are dormant fallbacks behind primaries that all
render today: `TURN_EXTERNAL_IP`, `CONNECTOR_API_BASE`, `CONNECTOR_BOOTSTRAP_BASE`,
`CONNECTOR_MQTT_PUBLIC_URL`, `DEVICE_BOOTSTRAP_CERT_ENDPOINT`. So
`mobile-live.service.ts:804`'s `APP_HOST` fallback and `:813`'s `TURN_USER` path (behind the
static-auth secret) are never reached today. Becomes live only if one of the primaries stops being
supplied.

## The structural fix, named but not built here

Every entry above is the same defect class: a service reads `process.env.X` that its rendered
ConfigMap does not supply (or supplies a stale/orphaned value nothing reads). Four instances found
by hand across four different services in one sweep — a per-key assertion (like the one added to
`tools/deploy/helm-runtime-chart.test.mjs` for `CAMERA_ONLINE_THRESHOLD_MS`) only ever catches the
keys someone thought to name. The generalisation: a gate that derives each service's
`process.env.*` reads from its own source (static analysis over the service's `src/`) and asserts
that set against its own rendered ConfigMap keys, for both profiles. Not built in this lane —
scope was one live defect. Owed as its own tool under `tools/deploy/`.
