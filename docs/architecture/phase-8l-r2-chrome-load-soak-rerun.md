# Phase 8L-R2 Chrome Load/Soak Rerun

## phase

8L-R2

## objective

Stabilize the browser harness that failed during Phase 8L and rerun the full 300-second non-mutating load/soak baseline against `https://app.veyviz.com`.

## execution status

The 300-second rerun executed and passed.

Phase 8J and 8K had already passed. Phase 8L-R2 specifically addresses the remaining 8L browser harness failure where Chromium closed during the previous soak loop.

## harness changes

The load/soak Playwright spec now reuses one authenticated browser context for the run instead of opening and closing a context for each feature check. It bounds page creation, closes pages safely, retries page creation once only for browser-context creation failures, and records browser crashes separately from app HTTP failures.

The harness supports:

- `E2E_CHROME_EXECUTABLE_PATH`
- `E2E_CHROME_EXTENSION_PATH`
- `E2E_LOAD_USE_PERSISTENT_CONTEXT`
- `E2E_HOST_RESOLVER_RULES`

The executed rerun used the local system Chrome executable metadata only. No Chrome extension contents were committed. The final validation did not use a DNS resolver override; `app.veyviz.com` resolved through DNS.

## load/soak result

| Metric | Result |
| --- | ---: |
| Duration | 300 seconds |
| Max concurrency | 5 |
| Request count | 1988 |
| Success count | 1988 |
| Failure count | 0 |
| HTTP 5xx count | 0 |
| HTTP 5xx rate | 0% |
| Write HTTP method count | 0 |
| Timeout count | 0 |
| Timeout rate | 0% |
| Browser crash count | 0 |
| P50 latency | 539 ms |
| P95 latency | 1078 ms |
| Max latency | 1906 ms |

The 142 HTTP 4xx responses were not counted as load failures because this non-mutating product-wide read suite checks protected and feature-dependent read surfaces where authorization or empty-feature responses can be expected. The pass thresholds are 5xx rate, timeout rate, browser stability, p95 latency, duration, and write-method absence.

## acceptance thresholds

| Threshold | Required | Observed |
| --- | ---: | ---: |
| Duration | >= 300 seconds | 300 seconds |
| Max concurrency | <= 5 | 5 |
| HTTP 5xx rate | <= 1% | 0% |
| Timeout rate | <= 1% | 0% |
| P95 latency | <= 2000 ms | 1078 ms |
| Browser crash | false | false |
| Write HTTP methods | false | false |

## safety boundary

No write HTTP methods were used. No fixture seeding was performed. No app implementation code or service source was changed. No auth bypass, tenant shortcut, storage-state commit, or raw token commit was performed. The final silent storage-state generation and load/soak run did not print secrets.

During validation, an existing auth bootstrap helper was invoked once and wrote browser cookie JSON to stdout. That output was not committed. The helper was not used again; a silent storage-state script was used for the final run, and the tenant A Keycloak sessions created during validation were invalidated after the run.

## what was not changed

- No production readiness claim was made.
- No business database data was seeded or mutated.
- No service implementation was changed.
- No auth or tenant middleware was changed.
- No public customer onboarding was performed.

## storage state handling

The run used an existing tenant A read-only storage state under the local `.tmp-phase-8jk-z-auth` directory. Storage-state files are local runtime artifacts only and are not committed.

## rollback note

No live runtime mutation was performed by 8L-R2. To revert the code harness change, revert the `load-soak-baseline.spec.ts` changes and remove this phase's artifact, report, and checker files.

## audit criteria

Approve Phase 8L-R2 if the 300-second rerun executes, the browser harness remains stable, no write path is used, no storage state or secret is committed, and the checker passes with `productionReady=false`.
