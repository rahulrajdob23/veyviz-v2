# Phase 8J/8K QA Web Auth Execution Unblocker

## Phase

Phase 8J/8K.

## Objective

Define the exact operator inputs and local storage-state steps required to execute the Phase 8J product-wide non-mutating readiness suite and the Phase 8K tenant-negative auth regression suite.

## Execution Prep Status

Blocked. The blocker is `operator QA base URL and tenant A/B read-only auth material unavailable`.

No live mutation was performed. No user was created. No Keycloak, secret, database, app source, deployment, or production runtime setting was changed.

## Required QA Base URL

Set `E2E_WEB_BASE_URL` to a single HTTPS web origin approved by the operator for Phase 8J/8K read-only QA execution.

Requirements:

- The URL must point to the same environment as the tenant A and tenant B read-only accounts.
- The URL must be reachable from the workstation running Playwright.
- Production must not be used unless the operator explicitly approves read-only production execution.
- The URL value is operator input; this packet does not commit an environment-specific value.

## Tenant A/B Read-Only Account Requirements

| principal               | tenant   | requirement                                                                |
| ----------------------- | -------- | -------------------------------------------------------------------------- |
| tenant-a-read-only-user | tenant A | Existing operator-provided read-only account scoped only to tenant A data. |
| tenant-b-read-only-user | tenant B | Existing operator-provided read-only account scoped only to tenant B data. |

Both accounts must already exist. Codex must not create users, change Keycloak, change secrets, decode secret values, print credentials, or alter tenant authorization.

Tenant A is the positive read principal. Tenant B is the cross-tenant negative principal for tenant A scoped checks. Both principals must be least-privilege and unable to perform administrative writes.

## Storage-State Generation Steps

Run these from PowerShell on the operator workstation after the approved URL and existing read-only credentials are available:

```powershell
New-Item -ItemType Directory -Force .tmp-phase-8jk-auth

$env:E2E_WEB_BASE_URL='<operator-approved-qa-web-origin>'

pnpm --filter @veyviz/web exec playwright codegen --save-storage=.tmp-phase-8jk-auth/tenant-a.storage-state.json $env:E2E_WEB_BASE_URL
pnpm --filter @veyviz/web exec playwright codegen --save-storage=.tmp-phase-8jk-auth/tenant-b.storage-state.json $env:E2E_WEB_BASE_URL

$env:E2E_PRODUCT_READINESS_RUN='1'
$env:E2E_PRODUCT_READINESS_AUTH_READY='1'
$env:E2E_NON_MUTATING_MODE='1'
$env:E2E_TENANT_A_STORAGE_STATE_READY='1'
$env:E2E_TENANT_B_STORAGE_STATE_READY='1'
$env:E2E_TENANT_A_STORAGE_STATE='.tmp-phase-8jk-auth/tenant-a.storage-state.json'
$env:E2E_TENANT_B_STORAGE_STATE='.tmp-phase-8jk-auth/tenant-b.storage-state.json'

pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/product-wide-readiness.spec.ts tests/e2e/product-readiness/tenant-negative-auth-regression.spec.ts --project=chromium
```

The operator signs in interactively during each `playwright codegen` run, then closes the browser after the authenticated session has reached the application shell.

## Operator Input Checklist

- Approved QA web base URL for `E2E_WEB_BASE_URL`.
- Existing tenant A read-only account or pre-generated tenant A storage state outside git.
- Existing tenant B read-only account or pre-generated tenant B storage state outside git.
- Explicit operator approval if the URL is production.

## Execution Readiness Criteria

- `E2E_WEB_BASE_URL` is set to the approved origin.
- Tenant A and tenant B storage states exist locally under `.tmp-phase-8jk-auth`.
- Storage-state files are not tracked or committed.
- `E2E_PRODUCT_READINESS_RUN=1`.
- `E2E_PRODUCT_READINESS_AUTH_READY=1`.
- `E2E_NON_MUTATING_MODE=1`.
- `E2E_TENANT_A_STORAGE_STATE_READY=1`.
- `E2E_TENANT_B_STORAGE_STATE_READY=1`.
- No user creation, Keycloak mutation, secret mutation, fixture seeding, or write-path test is performed.

## What Was Not Changed

No live mutation, production mutation, Keycloak mutation, user creation, secret mutation, database mutation, app source change, deployment manifest change, public ingress change, credential decoding, credential printing, or committed storage-state file.

## Rollback Note

No live rollback is required. Revert this commit if the packet, report, or checker is incorrect.

## Validation Commands

- `node --test tools/architecture/check-phase-8jk-qa-web-auth-execution-unblocker.test.mjs`
- `node tools/architecture/check-phase-8jk-qa-web-auth-execution-unblocker.mjs`
- `git diff --check`
