# Alerts Microservice (`services/alerts`)

Everything you need to understand, run, and edit the alert-processing worker.

---

## 1. High-Level Primer (Plain-Language)

- **Purpose**: Listens for alert notifications (e.g., device anomalies) sent by the API gateway.
- **Role**: Acts behind the scenes—no HTTP server—just a TCP microservice that acknowledges alerts.
- **Outcome**: Confirms receipt so upstream systems know the alert pipeline is healthy.

---

## 2. Medium-Level Map (Architecture Overview)

- **Framework**: NestJS microservice configured with the TCP transport.
- **Important files**:
  - `src/main.ts`: Alerts-only microservice entrypoint.
  - `src/main.topology.ts`: Topology-only microservice entrypoint.
  - `src/main.recordings.ts`: Recordings-only microservice entrypoint.
  - `src/main.watchlist.ts`: Watchlist-only microservice entrypoint.
  - `src/main.reports.ts`: Reports-only microservice entrypoint.
  - `src/main.analytics.ts`: Analytics-only microservice entrypoint.
  - `src/app.module.ts`: Registers `AppController` and `AppService`, and enables configuration via `ConfigModule`.
  - `src/app.controller.ts`: Handles the `alerts.notify` message pattern via `@MessagePattern`.
  - `src/app.service.ts`: Logs and acknowledges the alert event (logic stub ready for extension).
  - `src/app.controller.spec.ts`: Example unit test ensuring alerts are acknowledged.
- **Data validation**: Uses `alertEventSchema` from `@veyviz/shared` to validate incoming payloads before handling them.
- **Docker**: The Dockerfile builds the Nest project and starts the microservice with runtime dependencies only.

---

## 3. Micro-Level How-To (Hands-On Tasks)

### 3.1 Run locally

```bash
pnpm --filter @veyviz/alerts start:dev   # Watches for code changes
pnpm --filter @veyviz/alerts build       # Compile to dist/
pnpm --filter @veyviz/alerts test        # Unit tests
```

The service listens on `ALERTS_PORT` (default `7001`). When running locally outside Docker, set `ALERTS_HOST=0.0.0.0` or `127.0.0.1` and ensure the API gateway connects to the right host.

### 3.2 Extend alert handling logic

1. Update `AppService.handleAlert` with your desired behavior (e.g., persist to DB, emit events).
2. Maintain or adjust the return shape `{ acknowledged: true, alertId: ... }` so callers get confirmation.
3. Augment unit tests (`app.controller.spec.ts`) to cover new logic.
4. If you introduce async work, remember to handle rejections and consider retries.

### 3.3 Add new message patterns

1. Decide on a new command (e.g., `{ cmd: 'alerts.snooze' }`).
2. Add a `@MessagePattern({ cmd: 'alerts.snooze' })` handler to `AppController`.
3. Implement logic in a dedicated service method.
4. Update gateway code to send the new command and tests accordingly.

### 3.4 Environment variables

| Variable      | Default (compose) | Purpose                                                 |
| ------------- | ----------------- | ------------------------------------------------------- |
| `ALERTS_HOST` | `0.0.0.0`         | Interface the TCP server binds to inside the container. |
| `ALERTS_PORT` | `7001`            | TCP port exposed to the API gateway.                    |

### 3.5 Docker image (optional)

```bash
docker build -t veyviz/alerts -f services/alerts/Dockerfile .
```

The Dockerfile accepts `HUSKY=0` and installs production dependencies only.

---

## 4. Troubleshooting

| Issue                                | Cause                                        | Fix                                                         |
| ------------------------------------ | -------------------------------------------- | ----------------------------------------------------------- |
| API gateway fails to connect         | Host/port mismatch                           | Align `ALERTS_HOST` and `ALERTS_PORT` across services.      |
| Validation errors thrown             | Payload not matching `alertEventSchema`      | Inspect API payload, update schema if requirements changed. |
| Service starts but exits immediately | Missing env variables or port already in use | Provide environment values or free the port.                |

---

## 5. References

- [NestJS Microservices](https://docs.nestjs.com/microservices/basics)
- [Zod validation](https://zod.dev/?id=basic-usage) for expanding schemas
- [pnpm filtering](https://pnpm.io/filtering) for workspace commands

After edits, run `docker compose -f docker-compose.dev.yml up --build alerts api-gateway` to verify end-to-end messaging.

# Frozen report runs

Reports saves the selected figures and the exact summary-model input in its owned
`reportRuns` collection before requesting an explanation. The unique
`(tenantId, reportRunId)` index and insert-only snapshot update make concurrent
retries use the same figures. Reusing a run key with a different site, window
length, absolute time interval, or locale returns a conflict. The explanation
is persisted once too.
The existing tenant-purge handler includes this collection.

Incident metrics consume `alerts.incidents.changes.page.v2`. Alerts appends each
create, correction, reassignment or deletion with full before/after detection facts
in the same Mongo transaction as the source mutation. Reports persists an owner
revision cursor, deduplication receipts and the current detection projection in its
own transaction. A cursor gap triggers a consistent owner snapshot; snapshot
recovery is bounded to 5,000 tenant alerts and fails closed above that limit.
Unlinked legacy alerts keep coverage partial. Hourly and daily UTC summaries are
cached by report scope and owner revision, and every incident mutation invalidates
the tenant's cached summaries. Each run freezes the derived counts, buckets,
watermark and coverage status in `reportRuns`. A spanning incident counts once in
each bucket, so bucket totals are not additive across the report window.

LPR, Watchlist, notification and historical system-health report facts still need
owner aggregation contracts. These sources appear as unavailable in report
coverage. Camera and recording data remain existing report snapshots. Camera
state is not represented as historical uptime. No forecasting is enabled.

### Additional site facts and coverage

Each immutable run captures its tenant, site, registered camera IDs, exact window and capture
time alongside source status, semantics and aggregate facts. `lpr.visit_summary` provides visit
counts for entries in the window. `recordings.list` provides the owner total of segments
overlapping the window for those cameras; this does not prove continuous media coverage.

Watchlist figures are a lower bound: the existing owner API returns at most 500 tenant
projection IDs, which Reports intersects with alert IDs in the selected scope and window.
Notification figures are current owner delivery states for at most 100 linked alert IDs,
read eight at a time. They are labelled partial, exclude report emails, and distinguish
provider submission, authenticated delivery/read, retries, failures and test-only jobs.
Recipients, plates and watchlist identities are never stored in these aggregate facts.
Missing or invalid owner answers remain unavailable, rather than becoming zero.

Site system health and historical uptime remain unavailable: existing global readiness
probes do not establish either. Complete Watchlist and notification totals require scoped
owner aggregate APIs. Additional facts and their caveats are frozen before any LLM summary;
retries reuse the saved facts and saved text. Forecasts remain disabled.
