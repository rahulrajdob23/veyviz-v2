# Phase 11H-I Operations-Ledger Image Build Source

Phase 11H-I closes the operations-ledger source-image gap without introducing live cluster drift.

The `operations-ledger-service` Kubernetes workload already exists in the Helm/Kustomize source of truth. This phase adds the missing `services/operations-ledger/Dockerfile`, maps `operations-ledger-service` into the Kubernetes image inventory, and updates the GKE image build-readiness plan so the workload is now buildable from the repo.

Required truth:

- `operationsLedgerDockerfileCreated=true`
- `operationsLedgerImageInventoryMapped=true`
- `operationsLedgerImageBuildReadinessMapped=true`
- `operationsLedgerPackageBuildPassed=true`
- `operationsLedgerLocalImageBuildExecuted=true`
- `operationsLedgerLocalImageBuildResult=pass`
- `operationsLedgerImagePushed=false`
- `operationsLedgerHelmLiveRolloutPerformed=false`
- `operationsLedgerTrafficSwitchedLive=false`
- `operationsLedgerPrivateDbRuntimeOwnership=false`
- `operationsLedgerDataMigrationPerformed=false`
- `operationsLedgerOutboxImplemented=false`
- `terraformHelmSourceOfTruthPreserved=true`
- `manualKubectlDriftIntroduced=false`
- `productionReady=false`

Remaining blockers:

- operations-ledger image has not been pushed to the approved registry or pinned by immutable digest.
- operations-ledger Helm live rollout is not performed in this phase.
- operations-ledger private DB runtime ownership and data migration proof are not complete.
- operations-ledger DB-backed outbox and rollback/data recovery evidence remain pending.

Validation:

- `node --test tools/k8s/validate-image-inventory.test.mjs`
- `node tools/k8s/validate-image-inventory.mjs`
- `node --test tools/k8s/validate-image-build-readiness.test.mjs`
- `node tools/k8s/validate-image-build-readiness.mjs`
- `pnpm --filter @veyviz/operations-ledger run build`
- `docker build -f services/operations-ledger/Dockerfile -t veyviz-local/operations-ledger-service:codex-source-check .`
- `node --test tools/architecture/check-phase-11h-i-operations-ledger-image-build-source.test.mjs`
- `node tools/architecture/check-phase-11h-i-operations-ledger-image-build-source.mjs`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`
