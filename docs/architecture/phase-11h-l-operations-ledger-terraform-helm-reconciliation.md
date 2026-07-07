# Phase 11H-L Operations-Ledger Terraform/Helm Reconciliation

This phase reconciles the live operations-ledger proof back into durable source-of-truth surfaces.

Evidence:

- `terraformOperationsLedgerMongoSecretGenerated=true`
- `premiumCellTfvarsSecretDeclared=true`
- `sharedTfvarsSecretDeclared=true`
- `operationsLedgerWorkloadIdentityDeclared=true`
- `operationsLedgerMongoSecretLeastPrivilegeBound=true`
- `operationsLedgerApiInternalTokenAccessDeclared=true`
- `qaHelmOperationsLedgerDigestPinned=true`
- `viewerBootstrapOperationsLedgerReadPermissionsPresent=true`
- `durableIamBootstrapReconciled=true`
- `terraformHelmSourceOfTruthPreserved=true`
- `manualKubectlDriftIntroduced=false`
- `operationsLedgerPrivateDbRuntimeOwnership=metadata-only`
- `operationsLedgerDataMigrationPerformed=false`
- `operationsLedgerOutboxImplemented=false`
- `productionReady=false`

The Terraform tenant-cell module now generates an `operations-ledger-mongo-uri` Secret Manager value. Production shared and premium-cell tfvars declare that secret, bind it only to `operations-ledger-service`, and create the operations-ledger workload identity service account. The QA pre-onboarding Helm values pin the live-proven operations-ledger image digest.

This does not claim final operations-ledger ownership completion. Runtime private DB ownership, data migration, outbox adoption, and rollback/data recovery evidence remain blockers.
