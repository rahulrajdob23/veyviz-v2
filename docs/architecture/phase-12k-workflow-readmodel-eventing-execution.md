# Phase 12K Workflow / Read-Model / Eventing Execution

## Result

12K is now `runtime-proof`.

The runtime proof is source-backed, image-backed, Helm-rendered, Helm-applied, and live-proven in `veyviz-qa`. It does not set production readiness; 12M and 12Z still own final regression and final gate truth.

Key state:

- `statusClass=runtime-proof`
- `liveProofPassed=true`
- `helmBacked=true`
- `helmRenderProofPassed=true`
- `helmAppliedProofPassed=true`
- `manualDriftRemaining=false`
- `durableBackportRequired=false`
- `productionReady=false`

## Architecture Decisions

- `sagaOutboxDecisionCompleted=true`
- `cqrsReadModelDecisionCompleted=true`
- `jetstreamDecisionCompleted=true`
- `alertsOutboxRequired=true`
- `lprOutboxRequired=true`
- `legalOutboxRequired=false`
- `dashboardReadModelRequired=true`
- `jetstreamRequiredNow=false`
- `jetstreamImplemented=false`

JetStream remains deferred because the bounded runtime proof shows DB-backed outbox/replay and tenant-scoped read-model rebuild are sufficient for this production-candidate slice.

## Runtime Proof

Helm release:

- `helmReleaseName=veyviz-qa`
- `helmReleaseNamespace=veyviz-qa`
- `helmReleaseRevision=77`
- `helmRuntimePatchRevision=12`

Images pinned through Helm values:

- `alerts-service=sha256:2f53e5700da69237d61796211f19fb4ff481fccb3be3ec6ccb1e82934368b288`
- `lpr-service=sha256:26dc70e9c1e0738d86674adb1c1238589d343e51b9ceb0505dea144024a1dc48`
- `analytics-service=sha256:1b8ed5309a05bed33617183ca96525e36d8997036f912381b265733b2fc93b50`

Live metadata-only proof passed:

- `alerts.workflow.dispatcher.synthetic-proof=pass`
- `alerts.workflow.dispatcher.run-once=pass`
- `alerts.workflow.replay-failed=pass`
- `lpr.workflow.dispatcher.synthetic-proof=pass`
- `lpr.workflow.dispatcher.run-once=pass`
- `lpr.workflow.replay-failed=pass`
- `lpr.read-model.rebuild.synthetic-proof=pass`
- `lpr.read-model.rebuild=pass`
- `analytics.dashboard-projection.rebuild=pass`

No tenant payloads, tokens, cookies, storage states, private keys, raw payloads, or secret values were printed or committed.

## Source Changes

Source-backed runtime adoption exists in:

- `services/alerts/src/workflow/alerts-outbox.store.ts`
- `services/lpr/src/workflow/lpr-workflow.store.ts`
- `services/analytics/src/services/dashboard-projection.store.ts`
- `services/analytics/src/modules/analytics-core.module.ts`
- `deploy/helm/veyviz-hub/values-qa-preonboarding.yaml`
- `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml`
- `deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml`
- `deploy/helm/veyviz-qa-runtime-patch/templates/lpr-service-deployment.yaml`

The analytics fix exports `AnalyticsRuntimeModule` through `AnalyticsCoreModule`, so the health controller receives `DashboardProjectionStore` and can execute the live dashboard projection rebuild proof.

## Mongo / Outbox

Production-candidate runtime uses transaction-capable Mongo replica set wiring for the outbox/read-model proof:

- `mongoTransactionCapableRuntime=true`
- `mongoReplicaSet=rs0`
- `standaloneMongoFallbackEnabled=false`

QA/pre-onboarding/prod final values must not enable `TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK=true`.

## Remaining Outside 12K

12K no longer blocks on dispatcher/replay/projection runtime proof.

Remaining final-gate work sits outside this phase:

1. 12M final regression.
2. 12Z final gate.
3. Any carried 12I/12L/12N evidence must remain true on canonical.

`productionReady=false` and `productArchitectureReworkFullyComplete=false` remain correct until 12Z passes.

## Validation

- `node --test tools/architecture/check-phase-12k-workflow-readmodel-eventing-execution.test.mjs`
- `node tools/architecture/check-phase-12k-workflow-readmodel-eventing-execution.mjs`
- `pnpm --filter @veyviz/alerts run test -- alerts-outbox.store.spec.ts --runInBand`
- `pnpm --filter @veyviz/lpr run test -- lpr-workflow.store.spec.ts --runInBand`
- `pnpm --filter @veyviz/analytics run test -- dashboard-projection.store.spec.ts analytics-health.controller.spec.ts --runInBand`
- `pnpm --filter @veyviz/alerts run build`
- `pnpm --filter @veyviz/lpr run build`
- `pnpm --filter @veyviz/analytics run build`
- `helm upgrade --install veyviz-qa deploy/helm/veyviz-hub -n veyviz-qa -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/values-qa-preonboarding.yaml --dry-run=server`
- `helm upgrade --install veyviz-qa deploy/helm/veyviz-hub -n veyviz-qa -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/values-qa-preonboarding.yaml`
- live TCP metadata-only proof commands for alerts, LPR, and analytics.
