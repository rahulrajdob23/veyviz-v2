# Post-12Z Load, Soak, And Resource Sizing

Status: partial pass with blockers.

Branch: `codex/post12z-stream4-load-sizing`
Base: `origin/codex/full-architecture-integration` at `4cd6a3e5a86134e15eecba55d22d771e2226d55c`
Target sampled: QA GKE, project `veyviz-qa`, namespace `veyviz-qa`, public URL `https://app.veyviz.com`

## What Passed

- Runtime smoke against `https://app.veyviz.com` passed:
  - `/api/healthz`: `200`, 229 ms
  - `/login`: `200`, 200 ms
  - direct BFF browser block: `403`, 45 ms
  - query-token rejection: `400`, 126 ms
- Bounded public bootstrap/health load sample passed:
  - 120 GET requests, concurrency 4
  - p50 50 ms, p95 138 ms, p99 197 ms, max 209 ms
  - 0 HTTP 5xx, 0 timeouts, 0 failures
  - routes sampled: `/api/healthz`, `/en/login`, `/api/auth/session`, `/api/auth/providers`, `/manifest.webmanifest`, `/offline.html`
- Kubernetes post-sample telemetry was stable:
  - nodes: CPU 3-12%, memory 23-33%
  - web NEG backend: `HEALTHY`
  - topology Redis: 1.44 MiB used, 1.70 MiB peak
  - NATS: 0 connections/messages, 0 slow consumers
  - VerneMQ: no sampled publish/auth/socket/queue-drop errors

## Not Passed

These were not run and must not be counted as pass:

- authenticated k6 contract smoke or API/page baselines
- expected onboarding load
- mTLS ingest load
- eventing producer load
- 60 minute / 2-4 hour soak

Reasons:

- Required operator environment values were unset: `LOADTEST_USERNAME`, `LOADTEST_PASSWORD`, `LOADTEST_TENANT`, `SESSION_EXPECTED_TENANT`, `SESSION_EXPECTED_ROLE`, `REDIS_URL`.
- mTLS service-client/device certs and private Redis/MQTT endpoint access were not provided.
- The k6 runner syntax blocker has been fixed. `tools/load-tests/run-k6.ps1` now defaults to `grafana/k6:0.55.0` and supports `-DockerImage` / `K6_DOCKER_IMAGE` override. `contract-smoke` archive validation passed without traffic execution.

## Resource Observations

- All user-facing `veyviz-qa` deployments were at 1 replica.
- No `veyviz-qa` workload HPA exists; the only HPA seen was for `gke-managed-cim/kube-state-metrics`.
- `runtime-config-controller` was Ready but had 35 restarts with last reason `Error`.
- `api-gateway` was Ready but had 2 restarts with last reason `Error`.
- No OOMKills were observed in sampled pod container status.
- Missing resource requests/limits were observed on `api-gateway`, `lpr-service`, `qa-smoke-jwks`, and `qa-reports-mongo`.
- Idle top memory users:
  - `clamav`: about 1031 MiB
  - `keycloak`: about 493 MiB
  - `mongodb`: about 275 MiB
  - `qa-reports-mongo`: about 176 MiB

## Must Fix

1. Run authenticated contract-smoke from a controlled runner.
   - The syntax/archive blocker is fixed.
   - Rerun `contract-smoke` with runtime-sourced credentials before any longer scenario.

2. Investigate `runtime-config-controller` restarts.
   - Require zero new restarts during a 60 minute soak before calling runtime-config stable under load.

3. Add HPAs for stateless app services.
   - Minimum 2 replicas for public/stateless services before production-scale onboarding or soak.

4. Add missing requests/limits.
   - At minimum cover `api-gateway`, `lpr-service`, `qa-smoke-jwks`, and `qa-reports-mongo`.

5. Run credentialed and mTLS scenarios from a controlled operator runner.
   - Do not synthesize or commit credentials, cookies, storage state, certs, tokens, or raw payloads.

## Sizing Recommendations

| Workload             |                                              Replicas | Request                | Limit                  | HPA                                    |
| -------------------- | ----------------------------------------------------: | ---------------------- | ---------------------- | -------------------------------------- |
| `web`                |                                         min 2 / max 6 | 150m CPU, 256Mi memory | 750m CPU, 768Mi memory | CPU 65%, memory 75%                    |
| `api-gateway-core`   |                                         min 2 / max 8 | 150m CPU, 256Mi memory | 750m CPU, 768Mi memory | CPU 65%, memory 75%                    |
| `api-gateway-alerts` |                                         min 2 / max 8 | 150m CPU, 256Mi memory | 750m CPU, 768Mi memory | CPU 65%, memory 75%                    |
| `analytics-service`  |                                         min 2 / max 6 | 150m CPU, 256Mi memory | 750m CPU, 768Mi memory | CPU 65%, memory 75%                    |
| `reports-service`    |                                         min 2 / max 5 | 150m CPU, 256Mi memory | 1 CPU, 1Gi memory      | CPU 65%, memory 75%; add queue metric  |
| `topology-service`   |                                         min 2 / max 6 | 150m CPU, 256Mi memory | 750m CPU, 768Mi memory | CPU 65%, memory 75%                    |
| `alerts-service`     |                                         min 2 / max 6 | 150m CPU, 256Mi memory | 750m CPU, 768Mi memory | CPU 65%, memory 75%; add lag metric    |
| `watchlist-service`  |                                         min 2 / max 5 | 100m CPU, 192Mi memory | 500m CPU, 512Mi memory | CPU 65%, memory 75%                    |
| `recordings-service` |                                         min 2 / max 5 | 100m CPU, 192Mi memory | 500m CPU, 512Mi memory | CPU 65%, memory 75%                    |
| `lpr-service`        |                                         min 2 / max 5 | 100m CPU, 192Mi memory | 500m CPU, 512Mi memory | CPU 65%, memory 75%                    |
| `legal-service`      |                                         min 2 / max 4 | 50m CPU, 128Mi memory  | 300m CPU, 384Mi memory | CPU 65%, memory 75%                    |
| `keycloak`           | QA min 1; prod min 2 if session/DB config supports it | 250m CPU, 512Mi memory | 1 CPU, 1Gi memory      | scale carefully after login-load proof |
| `clamav`             |                     1 unless scan queue requires more | 250m CPU, 1Gi memory   | 1 CPU, 2Gi memory      | no HPA until scan queue metric exists  |

## Later Optimize

- Move ClamAV toward on-demand scanning or queue-driven scaling if reports/upload load grows.
- Right-size `mongodb` after authenticated API baselines; QA may be able to test 512Mi request / 1Gi limit.
- Give `qa-reports-mongo` explicit resources or move reports metadata to managed MongoDB.
- Add saved Cloud Monitoring queries for backend 4xx/5xx and backend latency by service, then include them in soak artifacts.

## Scheduled Run Matrix

Run these only after the must-fix items are closed and operator credentials are supplied by environment:

1. `contract-smoke`
2. `pages-baseline`
3. `api-baseline`
4. `alerts-ws-handshake`
5. `live-signaling`
6. occupancy validation from a runner with private Redis access
7. controlled onboarding write cycle with explicit approval
8. 60 minute `core-ops-soak`
9. 2-4 hour soak with Cloud Monitoring export for LB, Cloud SQL, Redis, MQTT/NATS, restarts, OOMKills, and HPA behavior

The only load pass in this artifact is the bounded public bootstrap/health sample.
