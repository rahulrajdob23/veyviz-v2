# Phase 8K Tenant-Negative Auth Regression Packet

## phase

Phase 8K

## objective

Create the executable tenant-negative and auth/permission regression packet for the full product.

## execution status

Execution is blocked. The blocker is `approved QA web/auth tenant pair unavailable`.

No tenant-negative success is claimed until approved tenant A / tenant B auth material exists.

No mutation, fixture seeding, or destructive test is allowed.

## required tenant principals

- `tenant-a-read-only-user`
- `tenant-b-read-only-user`

## feature coverage table

| feature                           | tenant A positive read | tenant B negative read | permission denied | cross-tenant leak check | mutation performed | status  | blocker                                      |
| --------------------------------- | ---------------------- | ---------------------- | ----------------- | ----------------------- | ------------------ | ------- | -------------------------------------------- |
| dashboard                         | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| alerts                            | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| recordings                        | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| analytics                         | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| lpr                               | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| drawing-calibration               | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| access-control                    | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| site-topology                     | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| settings                          | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| watchlist                         | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| forensics                         | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| reports                           | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| live-video                        | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |
| external-ai-service-client-ingest | planned                | planned                | planned           | planned                 | false              | blocked | approved QA web/auth tenant pair unavailable |

## positive read cases

Each feature plans a tenant A read-only route and read API check. A valid tenant A principal must be able to view its own allowed read surface without creating, updating, deleting, seeding, or backfilling anything.

## negative cross-tenant cases

Each feature plans a tenant B negative read against tenant A scoped data or route context. Tenant B must not see tenant A data, identifiers, scoped counts, media references, report outputs, watchlist entries, forensic results, topology records, live-video camera references, service-client identities, or analytics/LPR outputs.

## permission-denied cases

Each feature plans a restricted permission case using a read-only principal. Administrative or privileged feature controls must be denied or absent while the read-only surfaces remain non-mutating.

## blocked execution reason

Approved QA web base URL and approved tenant A / tenant B read-only sessions are unavailable in this environment. The Playwright spec exists, but optional execution is not run.

## what was not changed

No live mutation, production mutation, DB mutation, fixture seeding, write test, destructive test, service source change, app implementation source change, library change, deploy manifest change, generated client change, auth middleware change, tenant middleware change, production config change, live secret access, Secret Manager change, IAM mutation, public ingress change, raw log commit, tenant semantic change, tenant authorization change, or external contract change occurred.

## required remediation to execute

Provide an approved QA web base URL, an approved tenant A read-only user/session, an approved tenant B read-only user/session, and explicit non-mutating mode. Then run:

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/tenant-negative-auth-regression.spec.ts --project=chromium
```

## rollback note

No live rollback is required. Rollback is a git revert if the packet, checker, report, or spec is incorrect.

## audit criteria

Approve 8K only if all 14 feature areas are covered, tenant-negative/auth regression cases are defined, no execution is falsely claimed, blocked status is honest when auth is unavailable, no mutation/write/destructive path exists, secret scans are clean, contracts/security checks pass, and the commit is pushed.
