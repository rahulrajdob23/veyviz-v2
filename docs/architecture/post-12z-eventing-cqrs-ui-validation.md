# Post-12Z Eventing/CQRS Product-Visible Validation

Status: `product-visible-validation-map`

This Stream 3 artifact maps the post-12Z saga/outbox/CQRS mechanisms to product-visible surfaces. It carries forward the canonical 12Z production gate and the upstream runtime proofs, then spells out how each path must be validated in UI/API terms without printing or committing secrets, cookies, storage state, private keys, or raw tenant payloads.

No new live mutation was performed for this mapping pass.

## Carried Evidence

- `artifacts/architecture/phase-12z-final-architecture-gate.json`: final architecture gate passed with `productionReady=true`.
- `artifacts/architecture/phase-12m-final-regression.json`: tenant/admin/external-AI/outbox regression passed.
- `artifacts/architecture/phase-12k-workflow-readmodel-eventing-execution.json`: alerts/LPR outbox replay and dashboard projection runtime proof passed.
- `artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json`: synthetic external AI ingest materialized LPR read model and UI visibility with tenant isolation.
- `artifacts/architecture/phase-12r-legal-opsledger-migration-rollback-proof.json`: legal and operations-ledger rollback/recovery proof passed.
- `artifacts/architecture/phase-12o-admin-superadmin-rbac-readiness.json`: admin audit trail proof passed through policy-audit.
- `artifacts/architecture/phase-11i-analytics-dashboard-read-model-ownership.json`: tenant A/B dashboard read APIs returned typed JSON.
- `artifacts/architecture/phase-12j-r2-runtime-config-active-consumer-proof.json`: runtime-config active consumer proof passed in a disposable namespace.

## Validation Matrix

| Path | Service owner | Trigger | Outbox / mechanism | Replay command | UI/API result | Tenant isolation |
|---|---|---|---|---|---|---|
| Alerts outbox/replay -> alert visible | `alerts-service` | Create an alert through `POST /web-api/alerts` or replay failed alert outbox rows. | DB-backed `alerts_workflow_outbox`, event `alerts.alert.created`. | `alerts.workflow.replay-failed` through a bounded in-cluster proof command. | `GET /web-api/alerts` returns the row; `/en/alerts` renders the alert row/details sheet. | Writes and reads carry tenant id and require `alerts.alerts.write` / `alerts.alerts.read`; Tenant B must not see Tenant A alert or aggregate id. |
| LPR outbox/replay -> LPR/read-model visible | `lpr-service` plus analytics read APIs | Post LPR recognition or replay failed LPR workflow rows, then rebuild the read model. | `lpr_workflow_outbox` plus `lpr_read_model_projections`. | `lpr.workflow.replay-failed` and `lpr.read-model.rebuild`. | LNPR APIs return projected recognition/visit; `/en/lnpr` renders ledger row and inspector. | Tenant-scoped service/client and read permissions; Tenant B must not see Tenant A plate token, visit, or projection id. |
| Dashboard CQRS projection -> dashboard visible | `analytics-core` | Rebuild dashboard projection after source data changes. | CQRS projection store `dashboard_read_model_projections`. | `analytics.dashboard-projection.rebuild`. | `GET /web-api/dashboard/snapshot`, `/history`, and `/events`; dashboard route renders current tenant snapshot/history. | Requires dashboard read permissions; Tenant B snapshot/history must not include Tenant A source cursor/counts. |
| Operations-ledger replay/recovery -> ledger visible | `operations-ledger-service` | Run approved non-destructive rollback/recovery or replay operations-ledger outbox rows. | Private owner DB with `operation_events`, `operation_audit_entries`, `operation_outbox`. | `node tools/architecture/check-phase-11h-q-operations-ledger-outbox-runtime-proof.mjs`. | `GET /web-api/operations-ledger/events` or `/exceptions`; `/en/operations-ledger` renders event/exception and evidence health. | Requires operations ledger permissions; cross-tenant users must not see recovered event/exception/evidence rows. |
| Legal/admin audit -> audit visible | `legal-service`, `policy-audit-service` | Accept legal docs or record/read admin audit action. | Direct owner persistence: `legal_acceptances` and `policy_audit_entries`; no saga outbox required. | Not applicable for legal acceptance; policy audit uses `policy-audit.record` then `policy-audit.list`. | `GET /web-api/legal/admin/acceptances`; `/en/legal/admin` renders acceptance audit rows. | Requires `legal.acceptances.read` / `iam.audit.read`; Tenant B must not see Tenant A acceptance or admin audit entry. |
| Runtime-config/device-identity events -> status visible | `runtime-config-controller`, `device-identity-service` | Enroll/map device, issue/revoke cert/bootstrap package, reconcile runtime config. | Device identity owner state plus runtime-config request/status ConfigMaps and generated target ConfigMaps. | Reconcile-driven: rerun runtime-config controller live validation or restart controller against same request ConfigMap. | `GET /web-api/device`, mappings, violations; `/en/devices` renders enrolled devices, mapping status, resolve status, and violation audit. | Requires device identity/certificate permissions; tenant admin must not list or resolve another tenant's devices/certs/mappings. |

## Product-Visible Proof Rules

- Use synthetic non-customer identifiers for fresh replay/projection runs.
- Record only status codes, row counts, hash fragments, sanitized ids, and screenshot/UI selector success.
- Do not commit Playwright storage state, cookies, tokens, private keys, certificate material, bootstrap tokens, raw tenant payloads, raw logs, or raw DB rows.
- Tenant A positive proof must be paired with Tenant B negative proof for every visible path.
- Internal health commands are not enough by themselves; each path must resolve to a tenant-facing API route or page.

## Fresh Run Checklist

1. Alerts: run `alerts.workflow.replay-failed`, then assert `GET /web-api/alerts` and `/en/alerts` show the synthetic alert for Tenant A and not Tenant B.
2. LPR: run `lpr.workflow.replay-failed` and `lpr.read-model.rebuild`, then assert LNPR APIs and `/en/lnpr` show the synthetic visit/projection for Tenant A and not Tenant B.
3. Dashboard: run `analytics.dashboard-projection.rebuild`, then assert `/web-api/dashboard/snapshot` and `/history` change only for the intended tenant.
4. Operations Ledger: run the approved outbox/recovery proof, then assert `/web-api/operations-ledger/events` or `/exceptions` and `/en/operations-ledger` show the recovered synthetic row.
5. Legal/Admin Audit: record/read a sanitized audit or acceptance event, then assert `/web-api/legal/admin/acceptances` and `/en/legal/admin` show tenant-scoped audit metadata only.
6. Runtime Config / Device Identity: enroll/map a synthetic device and reconcile runtime config, then assert `/web-api/device` and `/en/devices` show status/mapping/violation state only for the intended tenant.

## Residual Gap

This stream produced the requested mapping artifacts and did not execute a new live browser mutation pass. The carried 12Z evidence says the architecture gate passed; a fresh product-visible run should still capture sanitized UI/API evidence for the six paths above when operator credentials are available.
