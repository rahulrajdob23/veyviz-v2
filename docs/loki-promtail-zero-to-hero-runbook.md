# Loki + Promtail Zero-to-Hero Runbook

> **Legacy/local validation only (not production).** This Compose/VM logging
> runbook is retained for historical reference and isolated validation.
> Production observability changes follow the `vevyiz-tenants` Cloud Build,
> Terraform, and Helm path documented in
> `docs/terraform-helm-product-deployment.md`.

Last validated: March 26, 2026
Applies to: `docker-compose.vm.yml` on the Hub VM

Scope note:

- This repo deploys `loki` and `promtail`.
- Grafana is not deployed by `docker-compose.vm.yml`.
- This runbook assumes Grafana already exists and either already has a Loki datasource for the Hub VM or needs one created against the Hub Loki endpoint described below.
- These services are primarily for operators, SREs, and auditors. End users do not normally interact with them directly.
- Replace `hub.veyviz.com` in the examples below with your active `APP_HOST`. In the current live deployment that host is `app.veyviz.com`.

## 0) Who Uses Loki And Promtail

- Operators use them to debug deployments, runtime failures, and service behavior.
- SRE or platform engineers use them for incident response and health verification.
- Auditors or security reviewers use them as a centralized evidence trail for request flow, service errors, and operational events.
- End users do not normally use Loki or Promtail directly.

Simple mental model:

- Promtail reads Docker container logs
- Loki stores and indexes those logs
- Grafana or raw API clients query Loki

## 1) What Runs Where

| Component | Repo location                                            | Purpose                                | Runtime endpoint / path                              |
| --------- | -------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------- |
| Caddy     | `docker/caddy/Caddyfile`                                 | External authenticated ingress to Loki | `https://hub.veyviz.com/logs`                        |
| Loki      | `docker-compose.vm.yml`, `docker/loki/local-config.yaml` | Central log store and index            | `https://loki:3100` internally, `/loki` data dir     |
| Promtail  | `docker-compose.vm.yml`, `docker/promtail/config.yml`    | Docker log discovery and shipping      | `/var/run/docker.sock`, `/var/lib/docker/containers` |
| Grafana   | not in this compose file                                 | Query and visualize Loki data          | existing external Grafana instance                   |

## 2) Basics: End-to-End Flow

1. A Hub container writes to `stdout` or `stderr`.
2. Docker stores the line with the `json-file` logging driver under `/var/lib/docker/containers/<container-id>/<container-id>-json.log`.
3. Promtail discovers containers from `unix:///var/run/docker.sock` every `5s`.
4. Promtail reads the Docker JSON log files from `/var/lib/docker/containers`, applies the `docker` pipeline stage, and adds stable labels:
   - `service`: Docker Compose service name
   - `container`: full Docker container name
   - `project`: Docker Compose project name
5. Promtail pushes the stream to `https://loki:3100/loki/api/v1/push`.
6. Loki stores and indexes the stream on `/loki` with TSDB schema `v13`.
7. Grafana queries Loki through a Loki datasource.

Runtime characteristics:

- Loki retention: `168h` (`7` days)
- Loki storage: local filesystem under `/loki`
- Loki network: `obs_net` only
- External Loki access: Caddy reverse-proxy at `https://hub.veyviz.com/logs`
- External Loki auth: Basic Auth enforced by Caddy
- Local Docker log rotation: `max-size=10m`, `max-file=3`

## 3) Which Labels And Services Matter

| Use case                                          | Preferred selector                                                                                                                                                                              |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All Hub logs from this stack                      | `{project="hub_dashboard"}`                                                                                                                                                                     |
| Edge routing, TLS, public ingress, Loki edge path | `{service="caddy"}`                                                                                                                                                                             |
| API request tracing, auth failures, API 5xx       | `{service="api-gateway-core"}`                                                                                                                                                                  |
| Domain service debugging                          | `{service="topology-service"}`, `{service="alerts-service"}`, `{service="recordings-service"}`, `{service="watchlist-service"}`, `{service="reports-service"}`, `{service="analytics-service"}` |
| MQTT and realtime transport                       | `{service="mqtt"}`, `{service="mqtt-bridge"}`, `{service="signaling"}`                                                                                                                          |
| Media pipeline                                    | `{service="mediamtx"}`, `{service="turn"}`                                                                                                                                                      |
| Exact container instance                          | `{container=~".*api-gateway-core.*"}`                                                                                                                                                           |

Operational rule:

- Prefer `service` first. It is stable across container restarts.
- Use `container` only when you need exact instance matching or regex.
- Keep `project="hub_dashboard"` in broad searches to exclude unrelated Docker noise.

## 4) Grafana User Guide

### 4.1 Where To Go In Grafana

1. Open Grafana.
2. In the left navigation, open `Explore`.
3. In the datasource dropdown, select the Loki datasource that points at the Hub VM.
4. Set the time range to `Last 15 minutes` for active debugging.
5. Start with a stream selector using `project`, then narrow by `service` or `container`.

Use `Explore` for ad hoc debugging.
Use dashboards only after you know the exact query you want to keep.

### 4.2 If The Loki Datasource Must Be Created

External Grafana:

- Base URL: `https://hub.veyviz.com/logs`
- Query path resolved by Grafana: `/logs/loki/api/v1/...`
- Auth: Basic Auth
- Username: deployed `LOKI_BASIC_AUTH_USER`
- Password: the deployed plaintext password paired with the bcrypt hash in `LOKI_BASIC_AUTH_HASH`
- Preferred retrieval path for production:

```bash
gcloud secrets versions access latest \
  --secret=veyviz-prod-loki-basic-auth-password \
  --project=veyviz-phase-3
```

Internal Grafana on the same Docker observability network:

- URL: `https://loki:3100`
- Trust requirement: internal HTTP CA used by the Hub stack

Do not point an external Grafana directly at `https://loki:3100`. That service is isolated on `obs_net`.

## 5) LogQL Crash Course

### 5.1 Core Concepts

- Stream selector chooses log streams by label: `{service="api-gateway-core"}`
- Exact text filter matches raw log content: `|= "error"`
- Regex filter matches raw log content: `|~ "(?i)timeout|exception"`
- Parser extracts structured fields from JSON logs: `| json`
- Field filters run after parsing: `| statusCode >= 500`
- Metric functions convert logs into counts or rates: `count_over_time(...)`, `sum by (...) (...)`

### 5.2 Practical Patterns

- Start broad with labels only.
- Add raw text filters next.
- Add `| json` only when the service emits structured JSON and you want field-level filtering.
- Use `service="caddy"` for edge failures and `service="api-gateway-core"` for application request tracing.

## 6) Copy-Paste LogQL Queries

### 6.1 All Logs From The API Gateway

```logql
{project="hub_dashboard", service="api-gateway-core"}
```

Use when: you want the full request and error stream for the Hub API gateway.

### 6.2 API Gateway 5xx Completions

```logql
{project="hub_dashboard", service="api-gateway-core"} | json | event="http_request_complete" | statusCode >= 500
```

Use when: you want requests that finished with `5xx`.

### 6.3 API Gateway Exception Path

```logql
{project="hub_dashboard", service="api-gateway-core"} | json | event="http_request_error"
```

Use when: you want exception-driven failures specifically.

### 6.4 Filter By Full Container Name

```logql
{project="hub_dashboard", container=~".*topology-service.*"}
```

Use when: you want a specific container instance pattern rather than the compose service label.

### 6.5 Edge 404s Through Caddy

```logql
{project="hub_dashboard", service="caddy"} |= "\"status\":404"
```

Use when: you want public-edge routing failures.

### 6.6 Recent Error Volume By Service

```logql
sum by (service) (count_over_time({project="hub_dashboard"} |~ "(?i)error|exception|failed" [15m]))
```

Use when: you want to see which service is noisy right now.

### 6.7 Health Probe Trace With Request IDs

```logql
{project="hub_dashboard", service="api-gateway-core"} | json | route="/api/healthz" | line_format "{{.ts}} requestId={{.requestId}} status={{.statusCode}} durationMs={{.durationMs}}"
```

Use when: you want fresh, deterministic application logs that are easy to verify.

## 7) QA Testing Strategy

Target proof:

1. A source container emits a new line.
2. Promtail ingests it.
3. Loki stores it.
4. Grafana can search it.

Expected end-to-end delay:

- Normal: `1s` to `10s`
- Investigate: more than `60s`

### 7.1 Baseline VM Health Checks

Run on the Hub VM:

```bash
docker compose -f docker-compose.vm.yml ps loki promtail caddy api-gateway-core
```

Expected:

- `loki` is `Up`
- `promtail` is `Up`
- `caddy` is `Up`
- `api-gateway-core` is `Up`
- no restart loop

Check Promtail:

```bash
docker compose -f docker-compose.vm.yml logs --tail=50 promtail
```

Reject if you see repeated:

- push failures
- TLS errors
- auth errors
- retry storms
- Docker discovery failures

Check Loki:

```bash
docker compose -f docker-compose.vm.yml logs --tail=50 loki
```

Reject if you see repeated:

- ingest failures
- query failures
- filesystem/storage errors
- panics

Optional raw Loki API reachability check if you have the Basic Auth password:

```bash
curl -sku "$LOKI_USER:$LOKI_PASSWORD" https://hub.veyviz.com/logs/loki/api/v1/labels
```

Expected:

- HTTP `200`
- JSON response containing labels such as `service`, `container`, and `project`

### 7.2 Proof A: Deterministic Application Log Through `api-gateway-core`

This is the cleanest strict proof because the API gateway injects an `x-request-id` header and logs the same request ID to `stdout`.

1. Trigger a safe request:

```bash
curl -sk -D - https://hub.veyviz.com/api/healthz -o /dev/null
```

2. Record:

- the current time
- the `x-request-id` response header value

3. Optional source-of-truth check on the Hub VM:

```bash
docker compose -f docker-compose.vm.yml logs --since=2m api-gateway-core
```

Expected source line:

- contains the same `requestId`
- contains `route="/api/healthz"`
- contains `statusCode=200`

4. Open Grafana `Explore`.

5. Set time range to `Last 5 minutes`.

6. Run:

```logql
{project="hub_dashboard", service="api-gateway-core"} | json | requestId="<captured-x-request-id>"
```

7. Expected Grafana result:

- exactly one fresh `http_request_complete` log line
- `route="/api/healthz"`
- `statusCode=200`
- timestamp at or after your trigger time

Pass criteria:

- same `requestId` visible in Grafana within `60s`
- labels show `project="hub_dashboard"` and `service="api-gateway-core"`

This proves:

- container stdout emission
- Promtail collection
- Loki indexing
- Grafana searchability

### 7.3 Proof B: Deliberate Edge Error Through `caddy`

This validates the edge proxy log path independently of the app-layer request tracing.

1. Trigger a deliberate edge 404:

```bash
curl -sk -i https://hub.veyviz.com/api/not-a-route
```

Expected HTTP response:

- status `404`
- body contains `Unrouted API path`

2. Open Grafana `Explore`.

3. Set time range to `Last 5 minutes`.

4. Run:

```logql
{project="hub_dashboard", service="caddy"} |= "/api/not-a-route" |= "\"status\":404"
```

5. Expected Grafana result:

- one fresh Caddy access log line
- request URI includes `/api/not-a-route`
- JSON payload includes `"status":404`

Pass criteria:

- deliberate `404` is searchable in Grafana within `60s`
- line comes from `service="caddy"`

### 7.4 Proof C: Container-Name Filtering Works

Use the request from Proof A and confirm the `container` label is usable:

```logql
{project="hub_dashboard", container=~".*api-gateway-core.*"} | json | requestId="<captured-x-request-id>"
```

Expected:

- the same line returned in Proof A

Pass criteria:

- both `service` and `container` based queries find the same event

## 8) Strict Verification Checklist

A QA run is valid only if all of the following are true:

- the trigger produced the expected HTTP result
- the source service was healthy before the test
- the exact event is visible in Grafana within `60s`
- the event timestamp is after the trigger time
- the event labels identify the expected `service`
- Proof A includes a matching `x-request-id`

## 9) Failure Triage

If Proof A fails:

1. Confirm the response actually returned an `x-request-id`.
2. Check source logs on the VM for `api-gateway-core`.
3. Check `promtail` logs for push or discovery errors.
4. Check `loki` logs for ingest or query errors.
5. Widen Grafana to `Last 15 minutes`.
6. Start broad with:

```logql
{project="hub_dashboard", service="api-gateway-core"}
```

7. Then narrow by:

```logql
| json | requestId="<captured-x-request-id>"
```

If Proof B fails:

1. Confirm the HTTP response was really `404`.
2. Start broad with:

```logql
{project="hub_dashboard", service="caddy"}
```

3. Then narrow by URI substring before filtering by status.

## 10) Default Operating Rule

After QA has proven the path once, developers should use Grafana `Explore` as the primary log interface.

Do not make `docker logs` the normal debugging path for Hub services unless Grafana/Loki is degraded.
