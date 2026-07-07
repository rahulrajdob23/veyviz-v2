# Phase 11H-T Operations-Ledger Rollback Rehearsal

`statusClass=runtime-proof`

Phase 11H-T proves a live deployment rollback rehearsal for `operations-ledger-service` in the pre-onboarding QA runtime. It does not perform data recovery, mutate business data, or reconcile the direct image restoration into Helm/Terraform applied state.

## Runtime Evidence

- `operationsLedgerRollbackRehearsed=true`
- Rollback command: `kubectl -n veyviz-qa rollout undo deployment/operations-ledger-service --to-revision=6`
- Rollback target image: `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/operations-ledger-service@sha256:f644bea1b55adda3834ec382edf0618e2265a792732ee5b750cb43f3f1ce5601`
- `operationsLedgerRollbackRolloutReady=true`
- Restore command: `kubectl -n veyviz-qa set image deployment/operations-ledger-service operations-ledger-service=asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/operations-ledger-service@sha256:ac01710ffbabd79bc8e2db7ef60acd6a8016820252275b3fe38b9ebac97f8365`
- `operationsLedgerForwardRestoreRolloutReady=true`
- `operationsLedgerFinalReadyReplicas=1/1`
- `operationsLedgerHealthLive=pass`
- `operationsLedgerHealthReady=pass`
- `operationsLedgerHealthDeep=pass`

The environment was restored to the Phase 11H-Q outbox runtime proof digest after the rollback rehearsal.

## Safety

- `dbMutationPerformed=false`
- `operationsLedgerDataRecoveryRehearsed=false`
- `operationsLedgerDataMigrationPerformed=false`
- `operationsLedgerTrafficSwitchChanged=false`
- `secretValuesPrinted=false`
- `tokensPrinted=false`
- `storageStatesCommitted=false`
- `rawTenantPayloadsCommitted=false`
- `dbConnectionStringPrinted=false`

## Durability Classification

- `manualDriftRemaining=true`
- `durableBackportRequired=true`
- `helmAppliedStateReconciled=false`
- `terraformAppliedStateReconciled=false`

The rollback and forward restore were direct runtime operations. The durable source of truth still needs applied-state reconciliation before the final production gate can treat this as upgrade-safe.

## Still Blocked

- Operations-ledger data recovery rehearsal has not been executed.
- Operations-ledger Helm/Terraform applied-state reconciliation remains pending because the live image digest was restored directly.
- Operations-ledger traffic switch/data migration closure remains outside this rollback rehearsal proof.

`productionReady=false`
