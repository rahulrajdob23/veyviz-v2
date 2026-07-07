# Phase 11H-H Operations-Ledger Helm Runtime Wiring

Phase 11H-H reconciles the operations-ledger owner-service work into the durable deployment source of truth.

The platform-core Kustomize base now defines `operations-ledger-service` as a first-class `Deployment`, `Service`, `ConfigMap`, Workload Identity service account, and Secret Manager CSI `SecretProviderClass`. API Gateway runtime config now renders `OPERATIONS_LEDGER_SERVICE_HOST=operations-ledger-service` and `OPERATIONS_LEDGER_SERVICE_PORT=7001`, while the operations-ledger workload renders analytics compatibility discovery through `ANALYTICS_SERVICE_HOST=analytics-service` and `ANALYTICS_SERVICE_PORT=7001`.

This is the Terraform/Helm path, not a one-off live patch. The default and cost-cell Helm runtime bundles were regenerated from Kustomize. The chart image mapping and values now include `operations-ledger-service`, so future rollout should build/push an immutable service image and deploy it through Helm values/digests.

Required truth:

- `operationsLedgerKustomizeWorkloadDefined=true`
- `operationsLedgerHelmDeploymentRendered=true`
- `operationsLedgerHelmServiceRendered=true`
- `operationsLedgerHelmConfigRendered=true`
- `apiGatewayOperationsLedgerEnvRendered=true`
- `operationsLedgerImageValueDefined=true`
- `operationsLedgerImageRewriteDefined=true`
- `operationsLedgerWorkloadIdentitySourceDefined=true`
- `operationsLedgerSecretProviderSourceDefined=true`
- `operationsLedgerPrivateDbSecretMountDefined=true`
- `operationsLedgerAnalyticsCompatibilityEnvRendered=true`
- `defaultRuntimeBundleRegenerated=true`
- `costCellRuntimeBundleRegenerated=true`
- `terraformHelmSourceOfTruthPreserved=true`
- `manualKubectlDriftIntroduced=false`
- `operationsLedgerTrafficSwitchedLive=false`
- `operationsLedgerPrivateDbRuntimeOwnership=false`
- `operationsLedgerDataMigrationPerformed=false`
- `operationsLedgerOutboxImplemented=false`
- `productionReady=false`

Remaining blockers:

- operations-ledger image build, push, Helm upgrade, and live rollout are not performed in this phase.
- operations-ledger private DB runtime ownership and data migration proof are not complete.
- operations-ledger DB-backed outbox and rollback/data recovery evidence remain pending.

Validation:

- `node --test tools/deploy/helm-runtime-chart.test.mjs`
- `pnpm run deploy:helm:render`
- `node tools/deploy/render-helm-runtime-bundle.mjs --source deploy/k8s/overlays/env/cost-cell --out deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml --profile cost-cell`
- `node --test tools/architecture/check-phase-11h-h-operations-ledger-helm-runtime-wiring.test.mjs`
- `node tools/architecture/check-phase-11h-h-operations-ledger-helm-runtime-wiring.mjs`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`
