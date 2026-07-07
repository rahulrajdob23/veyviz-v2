# Edge Case Bug Matrix

| Area                   | Edge case                                 | Expected behavior                                 | Priority |
| ---------------------- | ----------------------------------------- | ------------------------------------------------- | -------- |
| Auth                   | Token in query string (`access_token`)    | Reject with `400` and never process request       | P0       |
| Auth                   | Session revoked (`jti` revoked)           | Return `401` on next protected request            | P0       |
| Device CSR             | Malformed PEM request                     | Deterministic `400` with problem detail           | P0       |
| Device mTLS            | Missing tenant certificate header         | Reject request; no default tenant fallback        | P0       |
| Alerts ingest          | Duplicate event replay                    | No duplicate alert writes or notifications        | P0       |
| Alerts rollup          | Same camera ID across tenants             | Daily aggregates isolated by `tenantId`           | P0       |
| Topology upsert        | Same logical ID in two tenants            | Isolation by compound key `{tenantId, id}`        | P0       |
| Analytics ingest       | Camera identity collisions across tenants | Ignore ambiguous mappings; do not cross-write     | P0       |
| Gateway internal calls | Downstream timeout                        | Fail fast with 5xx gateway error, bounded retries | P0       |
| API abuse              | Burst traffic beyond threshold            | Return `429` while normal traffic remains healthy | P1       |
| Backup/restore         | Missing MQTT PKI on restore               | Restore fails verification; runbook halts         | P0       |
| Billing integration    | Export payload schema drift               | Release gate fails before deployment              | P1       |
