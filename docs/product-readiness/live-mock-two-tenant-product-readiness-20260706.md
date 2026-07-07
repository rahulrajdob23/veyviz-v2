# Live Mock Two-Tenant Product Readiness Proof - 2026-07-06

## Result

PASS.

This proof exercised the live production web app at `https://app.veyviz.com` with real tenant admin authentication for:

- `kgf-studio`
- `pukalakkatt-builders`

The product data for queue breaches, LPR visit decisions, and Operations Ledger was mocked inside Playwright route handlers. That means the proof validates the live app shell, live auth/session, tenant cookie path, UI rendering, and client/API tenant isolation behavior without mutating the live database and without sending provider traffic.

## Command

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/live-mock-two-tenant-product-readiness.spec.ts --project=chromium --reporter=line
```

Result: `1 passed`.

## Tenant Proof

| Tenant                 | Live auth | Queue breach mock | LPR decision mock | Ledger mock | Cross-tenant leakage |
| ---------------------- | --------- | ----------------- | ----------------- | ----------- | -------------------- |
| `kgf-studio`           | PASS      | PASS              | PASS              | PASS        | Not observed         |
| `pukalakkatt-builders` | PASS      | PASS              | PASS              | PASS        | Not observed         |

## What Was Proven

- Each tenant could authenticate against the live app and return effective access from live `/web-api/iam/me`.
- The analytics page rendered tenant-specific mock queue-breach data after live session proof.
- The page did not show the other tenant's mocked rule or camera names.
- Tenant-scoped mock queue-breach fetches returned only the active tenant payload.
- Tenant-scoped mock LPR visit decision requests returned only the active tenant payload.
- Tenant-scoped mock Operations Ledger exception requests returned only the active tenant payload.

## What Was Not Mutated

- No live database rows were created, updated, or deleted.
- No provider sends were made.
- No deployment, restart, Terraform apply, Helm upgrade/install, Cloud Build, or Secret Manager mutation was performed.
- Secret values were not printed or committed.

## Artifact

- `artifacts/product-readiness/live-mock-two-tenant-product-readiness-20260706.json`
