# API Gateway (`services/api-gateway`)

Guidance for understanding and editing the NestJS API that fronts every other service.

---

## 1. High-Level Primer (Plain-Language)

- **Purpose**: The public HTTP doorway into Veyviz.
- **Responsibility**: Receives REST requests, returns device data, and forwards alert notifications to backend microservices.
- **Audience**: Frontend clients, external systems, and operators.

---

## 2. Medium-Level Map (Architecture Overview)

- **Framework**: NestJS 10 with the standard layered structure (modules, controllers, providers).
- **Key files**:
  - `src/app.module.ts`: Wires up controllers/services and configures the TCP microservice client for alerts.
  - `src/main.ts`: Bootstraps Nest, sets global prefix `/api`, enables CORS, and logs the listening port.
  - `src/health.controller.ts`: Lightweight health endpoint.
  - `src/devices/`: Sample controller + service returning mocked device data.
  - `src/alerts/`: Controller that accepts HTTP POSTs and proxies them to the alerts microservice via Nest’s microservice client.
  - `test/app.e2e-spec.ts`: Example e2e test hitting `/api/healthz`.
- **Shared Contracts**: Uses `@veyviz/shared` for type-safe device models and `alertEventSchema` to validate incoming payloads.
- **Runtime Settings**: Reads `PORT`, `ALERTS_HOST`, and `ALERTS_PORT` from environment variables (see docker-compose for defaults).
- **Docker Image**: Multi-stage build compiling with `nest build`, then running `node dist/main.js`.

---

## 3. Micro-Level How-To (Hands-On Tasks)

### 3.1 Run locally

```bash
pnpm --filter @veyviz/api-gateway start:dev   # Watches for code changes
pnpm --filter @veyviz/api-gateway lint        # ESLint across src/test
pnpm --filter @veyviz/api-gateway test        # Jest unit tests
pnpm --filter @veyviz/api-gateway test:e2e    # Supertest e2e suite
pnpm --filter @veyviz/api-gateway build       # Production compile to dist/
```

Default dev port is `3000`. Calls to `/api/...` will be available at `http://localhost:3000/api/...`.

### 3.2 Add a new HTTP endpoint

1. Create a controller class (or extend `DevicesController`).
2. Import DTO/types from `@veyviz/shared` where possible; add `zod` validation as needed.
3. Register the controller/provider inside `app.module.ts`.
4. Add unit tests in `src/<feature>/<feature>.controller.spec.ts` and extend the e2e suite if you expose new routes.
5. Run `pnpm --filter @veyviz/api-gateway lint test` before committing.

### 3.3 Call the Alerts microservice from a new route

1. Inject `AlertsService` (see `src/alerts/alerts.service.ts`).
2. Validate the payload with `alertEventSchema.parse(...)` to avoid runtime surprises.
3. The alerts client sends a TCP message `{ cmd: 'alerts.notify' }`; reuse that pattern so the microservice keeps accepting it.

### 3.4 Environment variables

| Variable      | Default (docker-compose) | Purpose                                  |
| ------------- | ------------------------ | ---------------------------------------- |
| `PORT`        | `3000`                   | HTTP port for the Nest app.              |
| `ALERTS_HOST` | `alerts`                 | Hostname of the TCP alerts microservice. |
| `ALERTS_PORT` | `7001`                   | TCP port for the microservice.           |

When running locally without Docker, set `ALERTS_HOST=127.0.0.1` and start the alerts service separately (see its README).

### 3.5 Docker build (optional)

```bash
docker build -t veyviz/api-gateway -f services/api-gateway/Dockerfile .
```

The Dockerfile already skips Husky hooks and installs runtime dependencies only in the final stage.

---

## 4. Troubleshooting

| Issue                                         | Explanation                                            | Fix                                                                                                     |
| --------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| 500 errors from `/api/alerts`                 | Validation failed or alerts service unreachable        | Check logs; ensure the alerts container is running and the payload matches `alertEventSchema`.          |
| TCP microservice connection refused           | Wrong host/port                                        | Update `ALERTS_HOST` / `ALERTS_PORT` or bind the alerts service to the right interface.                 |
| `TS2307: Cannot find module '@veyviz/shared'` | pnpm workspace not installed or TS paths misconfigured | Run `pnpm install`. Ensure the repo is opened from the monorepo root so TypeScript finds `libs/shared`. |

---

## 5. Useful references

- [NestJS Controllers](https://docs.nestjs.com/controllers)
- [NestJS Microservices](https://docs.nestjs.com/microservices/basics)
- [pnpm filtering docs](https://pnpm.io/filtering) for workspace scoped commands.

Once your changes pass tests locally, rebuild the stack via `docker compose -f docker-compose.dev.yml up --build` to confirm they operate correctly with the other services.
