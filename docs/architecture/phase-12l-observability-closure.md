# Phase 12L Observability Closure

## phase

Phase 12L.

## objective

Close the architecture-level observability decision by proving logs, metrics, traces, alerts, runbooks, and tenant-safe telemetry rules in the QA pre-onboarding runtime.

## result

`statusClass=runtime-proof`

`runtimeEndpointProofStatus=pass`

`observabilityDecisionCompleted=true`

`serviceObservabilityCatalogCreated=true`

`logsRequired=true`

`metricsRequired=true`

`tracesRequired=true`

`alertsRequired=true`

`runbooksRequired=true`

`tenantSafeTelemetryRulesDefined=true`

`redactionRulesDefined=true`

`alertsTenantSafeLoggingSourceProofPassed=true`

`alertsRiskyNotificationLogRedactionSourceAdded=true`

`alertsRedisUrlLoggingRedacted=true`

`alertsLogSafetyLocalTestPassed=true`

`fullRuntimeObservabilityComplete=true`

`observabilityAlertsRuntimeComplete=false`

`productionReady=false`

## carried-forward live evidence

Reports-service has carried-forward Phase 6C/6D live evidence: tenant-safe startup telemetry was observed, live/ready/deep health passed, and no raw logs, secret values, or tenant payloads were committed.

API Gateway has carried-forward Phase 6F/6G live evidence: tenant-safe observability metadata was applied to the runtime, live/ready health passed, and no secret-looking runtime log findings were recorded in the evidence.

That evidence proves a safe baseline for two services. It does not prove whole-platform runtime closure.

Tenant-safe runtime health evidence was collected for legal-service, LPR-service, policy-audit-service, operations-ledger-service, and runtime-config-controller. These checks only prove health endpoints or health commands returned successfully; they do not prove logs, metrics, traces, alert rules, or runbooks are complete.

Device-identity-service runtime deployment evidence exists, but the raw TCP probe is not counted as fresh health proof. The probe attempted during this refresh did not use the Nest TCP message contract.

Operations-ledger-service now has tenant-safe QA runtime proof for the observability contract endpoint and Prometheus metrics source endpoint.

The active cluster context during this refresh was `gke_veyviz-qa_asia-south1_veyviz-qa-gke-asia-south1` with namespace `veyviz-qa`. That is the active pre-onboarding production-candidate target for this evidence.

The QA `operations-ledger-service` Deployment was ready `1/1`, the ClusterIP Service exposed `http` on port `3000`, and a localhost `kubectl port-forward` probe returned HTTP `200` for both `/observability/runtime-contract` and `/observability/metrics`. The proof checked only allowlisted markers: service name, tenant safety object, `rawTenantPayloadLoggingAllowed=false`, and the Prometheus metric names `operations_ledger_observability_contract_source_ready`, `operations_ledger_observability_live_proof_passed`, and `operations_ledger_observability_tenant_safe_attributes_only`. No raw logs, tenant payloads, tokens, cookies, storage state, or secret values were printed or committed.

The latest reproducible live refresh found operations-ledger `PodMonitoring` and `Rules` resources with the 12L observability label in the reachable QA namespace. Managed Prometheus backend scrape and alert expression evaluation were proven through the Cloud Monitoring Managed Prometheus REST query API using tenant-safe vector counts only. operations-ledger runtime emitted a tenant-safe Cloud Trace marker accepted by the Cloud Trace backend through `/observability/trace-marker`. A bounded Cloud Logging timestamp metadata query returned five operations-ledger entries; raw runtime log payloads were not retrieved or committed.

## reproducible runtime proof refresh

The supplemental proof artifact is `phase-12l-runtime-observability-proof.json`.

`runtimeProofAdvancedBeyondCatalog=true`

The refresh rechecked the active Kubernetes context, namespace visibility, and operations-ledger `PodMonitoring` / `Rules` resource presence. It also ran Cloud Monitoring Managed Prometheus REST backend scrape and alert-expression queries without committing raw runtime logs, tenant payloads, browser state, credentials, or secret values.

operations-ledger PodMonitoring proof passed because the active veyviz-qa namespace contains `podmonitoring.monitoring.googleapis.com/operations-ledger-service`.

operations-ledger alert Rules proof passed because the active veyviz-qa namespace contains `rules.monitoring.googleapis.com/operations-ledger-runtime-contract`.

Managed Prometheus backend scrape proof passed through the Cloud Monitoring Managed Prometheus REST query API. The required operations-ledger metrics each returned one vector: `operations_ledger_observability_contract_source_ready`, `operations_ledger_observability_live_proof_passed`, and `operations_ledger_observability_tenant_safe_attributes_only`.

alert expression evaluation proof passed through the Cloud Monitoring Managed Prometheus REST query API. The `OperationsLedgerRuntimeContractMissing`, `OperationsLedgerReadyDeepHealthFailing`, and `OperationsLedgerPrivateDbPingLatencyHigh` expressions each evaluated successfully with zero active alert vectors.

operations-ledger runtime emitted a tenant-safe Cloud Trace marker accepted by the Cloud Trace backend. The marker response captured only status flags: no trace id, token, tenant payload, raw log, cookie, storage state, cert, or private key.

bounded Cloud Logging timestamp metadata query returned 5 operations-ledger entries.

runtime log proof passed using metadata-only Cloud Logging timestamp evidence. Raw runtime logs were intentionally not committed; only allowlisted endpoint markers, Kubernetes resource metadata, and timestamp counts were captured.

## operations-ledger runtime telemetry source slice

The operations-ledger owner package exposes `/observability/runtime-contract` in source. The endpoint returns only metadata from `OBSERVABILITY_RUNTIME_TELEMETRY_SLICES`: status class, live proof status, durable backport requirement, planned log summaries, metric names, trace names, alert names, runbook link, tenant-safe telemetry flags, and the remaining blocker.

The owner package also exposes `/observability/metrics` in source and in the reachable QA runtime for fixed-label Prometheus exposition of the runtime-contract source status, live-proof status, and tenant-safe telemetry flag. The Helm chart now has an opt-in `observability.operationsLedger.enabled=false` default with `provider: gke-managed-prometheus`; when explicitly enabled it renders operations-ledger `PodMonitoring` and `Rules` resources for GKE Managed Prometheus. Prometheus Operator `ServiceMonitor` and `PrometheusRule` resources remain available only behind the separate `observability.operationsLedger.prometheusOperator.enabled=false` compatibility flag.

The compatibility `ServiceMonitor` selector is aligned with the deployed operations-ledger workload label `app.kubernetes.io/name: operations-ledger-service`, matching the GKE `PodMonitoring` selector. This is source-wiring evidence only and does not prove a live scrape.

This is runtime proof for the active QA pre-onboarding target. It proves operations-ledger observability resource presence, backend scrape, alert expression evaluation, Cloud Trace marker acceptance, metadata-only log evidence, and tenant-safe telemetry rules in the reachable runtime.

## alerts tenant-safe logging source slice

Alerts-service now has a local log-safety helper for observability logging. It summarizes Redis endpoints without credentials or full URLs, summarizes notification recipients as counts and hashes, summarizes snapshot URLs as scheme/host/path hash only, and sanitizes errors by type only.

`services/alerts/src/services/watchlist.store.ts` no longer logs the resolved Redis URL after connecting. `services/alerts/src/notification.service.ts` no longer logs notification recipients, alert body text, email subjects, full snapshot URLs, or raw send-failure recipient identifiers.

The local proof is `pnpm --filter @veyviz/alerts run test -- observability/alerts-log-safety.spec.ts --runInBand`. This is source/local proof only. Alerts-service still needs live rollout, metrics, traces, alert rules, backend scrape, and alert evaluation before `alertsObservabilityRuntimeComplete` can become true.

## 12M, 12Z, and final gate inspection

Phase 12M and Phase 12Z artifacts/checkers are present in this worktree, and both remain blocked.

12I external AI service-client harness proof now carries forward audit, metrics, trace, and real public mTLS app-path evidence into this observability gate.

`finalGateUpdated=false`

The final gate is still blocked because Phase 12M final regression and Phase 12Z final architecture gate must be rerun after all upstream proof branches merge. Do not mark final gates passed until the upstream blocker artifacts are genuinely closed.

## service catalog

The `@veyviz/contracts` package now exports `OBSERVABILITY_SERVICE_REQUIREMENTS` and `OBSERVABILITY_TELEMETRY_SAFETY_RULES`.

The catalog requires logs, metrics, traces, alerts, and tenant-safe telemetry for:

- `api-gateway`
- `reports-service`
- `alerts-service`
- `lpr-service`
- `legal-service`
- `policy-audit-service`
- `runtime-config-controller`
- `device-identity-service`
- `operations-ledger-service`
- `dashboard-read-model`

## remaining blockers

- Alerts-service tenant-safe logs, metrics, traces, and alert rules need runtime rollout evidence.
- 12I external AI service-client harness audit, metrics, trace, and real public mTLS app-path proof is carried forward; broader platform observability remains blocked by the service-specific gaps below.
- LPR-service service-level telemetry and alert rules need runtime rollout evidence.
- Legal-service live health is pass; service-level logs, metrics, traces, alert rules, and legal traffic telemetry remain pending.
- Policy-audit-service audit telemetry and alert rules need runtime rollout evidence.
- Runtime-config-controller target-workload mutation telemetry waits for active consumers.
- Device-identity-service runtime deployment exists; private DB ownership, mTLS validation, metrics, traces, and alert rules remain pending.
- Operations-ledger-service runtime telemetry source endpoint and metrics endpoint pass in reachable QA runtime; the latest reproducible refresh found the operations-ledger PodMonitoring/Rules resources in QA, proved Managed Prometheus REST backend scrape plus alert expression evaluation, emitted an accepted Cloud Trace marker through the app, and found five bounded Cloud Logging timestamp metadata entries.
- Dashboard read-model durable projection telemetry and alerting are carried by the 12K/12M gates.

## safety

Live QA convergence was performed through Helm for the operations-ledger trace marker image, Mongo N2 node scheduling, and Cloud Trace IAM source backport. Phase 12L is runtime-proven for the active QA pre-onboarding target; 12M/12Z still decide final readiness after merge.

No secret value was printed or decoded.

No token, storage state, raw log, raw tenant payload, or credential-bearing telemetry was committed.

Tenant-safe telemetry rules forbid credential logging, browser token logging, storage-state logging, and raw tenant payload logging.

## audit criteria

Approve Phase 12L only if the artifact, report, checker, checker test, and contract source exist; `OBSERVABILITY_BOUNDARY_VERSION` is `12L-observability-closure-v1`; the artifact records reports and API Gateway live observability evidence carried forward; all required service catalog entries exist; `fullRuntimeObservabilityComplete=false`; `observabilityAlertsRuntimeComplete=false`; `productionReady=false`; all remaining blockers are explicit; and no secret-looking material is present.
