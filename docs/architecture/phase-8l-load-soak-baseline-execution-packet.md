# Phase 8L Load And Soak Baseline Execution Packet

## phase

Phase 8L

## objective

Create the non-mutating load and soak baseline packet for product-wide read traffic.

## execution status

Execution is blocked. The blocker is `approved QA web/auth/load target unavailable`.

No production readiness is claimed from a blocked load/soak packet.

No load success is claimed unless approved QA target and read-only auth exist.

No write, fixture seeding, destructive test, or production traffic is allowed.

## load/soak target requirements

Execution requires `LOAD_BASELINE_RUN=1`, `E2E_PRODUCT_READINESS_RUN=1`, explicit non-mutating mode, an approved QA web/API base URL, approved read-only auth/session, approved tenant scope, and an operator-approved request-rate ceiling.

## feature coverage table

| feature                           | read-only route planned | read-only API planned | write path used | status  | blocker                                      |
| --------------------------------- | ----------------------- | --------------------- | --------------- | ------- | -------------------------------------------- |
| dashboard                         | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| alerts                            | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| recordings                        | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| analytics                         | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| lpr                               | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| drawing-calibration               | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| access-control                    | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| site-topology                     | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| settings                          | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| watchlist                         | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| forensics                         | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| reports                           | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| live-video                        | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |
| external-ai-service-client-ingest | true                    | true                  | false           | blocked | approved QA web/auth/load target unavailable |

## planned concurrency/duration

The planned upper bound is 5 concurrent read-only workers for up to 300 seconds. Execution must remain bounded and must not become a stress or destructive test. The soak loop uses the full bounded duration and the default 300-second run is not shortened by a default-duration break.

## planned metrics

The planned metrics are request count, success count, failure count, p50 latency, p95 latency, max latency, HTTP 5xx count, HTTP 4xx count, and timeout count. Only summary metrics are allowed in artifacts.

## acceptance thresholds

The planned thresholds are HTTP 5xx rate at or below 1 percent, timeout rate at or below 1 percent, p95 latency at or below 2000 ms, and duration of 300 seconds.

## blocked execution reason

Approved QA web/API base URL, read-only auth/session, tenant scope, non-mutating mode, and operator-approved request-rate ceiling are unavailable in this environment. The Playwright load/soak tooling exists, but execution is not run.

## what was not changed

No live mutation, production mutation, DB mutation, fixture seeding, write test, destructive test, public ingress creation, deployment patch, image build or push, service source change, app implementation source change outside product-readiness tests, library change, deploy manifest change, generated client change, auth middleware change, tenant middleware change, production config change, live secret access, Secret Manager change, IAM mutation, Kubernetes apply/patch/delete/restart, raw response body commit, raw log commit, tenant payload persistence, tenant semantic change, tenant authorization change, or external contract change occurred.

## required remediation to execute

Provide an approved QA web/API base URL, approved read-only test user/session, approved tenant scope, explicit non-mutating mode, and an operator-approved request-rate ceiling. Then run:

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/load-soak-baseline.spec.ts --project=chromium
```

## rollback note

No live rollback is required. Rollback is a git revert if the packet, checker, report, or spec is incorrect.

## audit criteria

Approve 8L only if all 14 feature areas are covered, execution is honestly blocked or safely executed, no execution is falsely claimed, no write/destructive path exists, no raw response bodies/logs/secrets are committed, thresholds and metrics are defined, `productionReady` remains false, contracts/security checks pass, and the commit is pushed.
