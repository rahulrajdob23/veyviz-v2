# Logging Inventory

## Purpose

This inventory documents the security-relevant logging performed by the Veyviz Hub stack, including where logs originate, their format, where they are stored, how they are accessed, and how retention is enforced.

## Logging Layers

| Layer | Source | Format | Storage / Transport | Access Control | Retention |
| --- | --- | --- | --- | --- | --- |
| Edge proxy | Caddy access/security logs | JSON to stdout | Docker `json-file`; Promtail forwards to Loki | Host/container access only; external Loki path is Basic Auth protected | Docker log rotation `10m x 3`; Loki 7 days |
| Web BFF | Next.js application logs | Process stdout/stderr | Docker `json-file`; Promtail forwards to Loki | Host/container access; same observability path as above | Docker log rotation `10m x 3`; Loki 7 days |
| API gateway request tracing | `request-tracing.interceptor.ts` | Structured JSON line with UTC timestamp | Process stdout/stderr and Docker logging driver; forwarded to Loki | Host/container access; forwarded through standard log pipeline | Docker log rotation `10m x 3`; Loki 7 days |
| API gateway error handling | `problem.filter.ts` server-side logs | Nest logger / server logs | Process stdout/stderr and Docker logging driver; forwarded to Loki | Host/container access; internal operators only | Docker log rotation `10m x 3`; Loki 7 days |
| Alert taxonomy audit trail | alert type create/update/delete, `load-defaults`, and backfill audit events | Structured audit event with UTC timestamp, tenant, actor, request id, category transition, and batch id | Security audit path plus existing Docker/Loki pipeline | Access requires IAM permissions and support policy constraints | Same retention as the security audit trail and log pipeline |
| Policy audit trail | `policy_audit` collection via `PolicyAuditService` | Structured audit document with hash chain and UTC timestamp | MongoDB collection plus API access path | Access requires IAM permissions and support policy constraints | TTL index on `expiresAt`; default 365 days |
| Signaling service | upgrade rejects, offer failures, runtime warnings | Structured JSON-like log lines | Process stdout/stderr and Docker logging driver; forwarded to Loki | Host/container access; forwarded through standard log pipeline | Docker log rotation `10m x 3`; Loki 7 days |

## Controls and Correlation

- Edge logs are emitted in JSON as configured in [docker/caddy/Caddyfile](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/docker/caddy/Caddyfile).
- Container log sinks are standardized through the Docker `json-file` driver in [docker-compose.vm.yml](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/docker-compose.vm.yml).
- Centralized collection uses Promtail and Loki with seven-day retention in [docker/loki/local-config.yaml](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/docker/loki/local-config.yaml).
- Loki and Promtail are isolated on the dedicated internal Docker network `obs_net` while product workloads stay on `hub_net`, reducing direct access from application containers to the log store.
- Request tracing and security event records use UTC timestamps so cross-service investigation can correlate events reliably.
- Support access to audit data is restricted by [docs/operations/support-access-policy.md](/D:/AcumenBridge/Repo/Veyviz-app/hub_dashboard/docs/operations/support-access-policy.md).

## Usage Rules

- Only the sinks listed in this document are approved for application and security logs.
- Sensitive data must be redacted before audit persistence per the audit redaction implementation and tests.
- Alert taxonomy mutations and backfill records should include only the minimum operational context needed for traceability: tenant, actor, request id, category transition, and batch metadata.
- Unexpected errors must be logged server-side while returning generic client responses.
