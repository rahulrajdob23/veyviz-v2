# Phase 11H-K Operations-Ledger Public Smoke

Phase 11H-K proves authenticated public operations-ledger reads through `app.veyviz.com`.

The first smoke attempt reached API Gateway and returned a typed 403 for `/api/operations-ledger/rule-templates`. That was not DNS, TLS, ingress, OIDC, or legal acceptance. The tenant read-only users had legal acceptance satisfied through the real legal API path, but live IAM did not include the full operations-ledger read surface.

The QA read-only operations-ledger role was reconciled through the internal IAM bootstrap API, using deterministic role and binding IDs and without printing secret values. The role is `qa.operations-ledger.readonly` and includes:

- `operations.ledger.read`
- `operations.rules.read`
- `operations.context.read`
- `operations.camera_capability.read`

After that reconciliation, the Playwright smoke passed for tenant A and tenant B:

`pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/operations-ledger-public-smoke.spec.ts --project=chromium`

Required truth:

- `authenticatedOperationsLedgerPublicSmokeExecuted=true`
- `operationsLedgerPublicRouteSmokeStatus=pass`
- `tenantASmokeStatus=pass`
- `tenantBSmokeStatus=pass`
- `legalAcceptanceSatisfiedThroughRealApi=true`
- `iamReadOnlyRoleReconciled=true`
- `apiGatewayOperationsLedgerTargetLive=true`
- `operationsLedgerServiceTargetUsed=true`
- `webHtml404Observed=false`
- `oidcMismatchObserved=false`
- `legalPreconditionObserved=false`
- `writeMethodsUsedOutsideLegalAcceptance=false`
- `operationsLedgerPrivateDbRuntimeOwnership=metadata-only`
- `operationsLedgerDataMigrationPerformed=false`
- `operationsLedgerOutboxImplemented=false`
- `productionReady=false`

Remaining blockers:

- operations-ledger private DB ownership is metadata-only; no least-privilege DB read/write ownership check is proven.
- operations-ledger data migration proof is not complete.
- operations-ledger DB-backed outbox and rollback/data recovery evidence remain pending.
- QA read-only operations-ledger IAM reconciliation was applied live through the internal IAM bootstrap path and still needs durable Terraform/Helm/bootstrap reconciliation.

No secret values, tokens, cookies, raw tenant payloads, or storage-state files were printed or committed.
