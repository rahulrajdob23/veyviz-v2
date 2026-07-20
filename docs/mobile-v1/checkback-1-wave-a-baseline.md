# Checkback 1 - Wave A baseline

Date: 2026-07-20
Branch: `codex/mobile-customer-release-stabilization-v1`
Checkpoint commit: `cc2754d35a0392cf1e25a8a6e5929771370b4f85`
Release verdict: `NOT_READY`
Production mutation: none

## Dependency baseline

- `corepack enable`: `BASELINE-TOOLCHAIN-001`; `corepack` is not installed on this Windows host.
- `pnpm install --frozen-lockfile`: lockfile resolution and linking completed for 1,843 packages. The optional `cpu-features` native install script could not detect a compiler under Node 25.9.0. Package typechecks, tests, and builds below remained usable.
- Required workspace prerequisites were built before owner tests: `@veyviz/contracts`, `@veyviz/shared`, and `@veyviz/internal-rpc`.

## Prescribed package results

| Gate                      | Result                                                                                              |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| Mobile typecheck          | PASS                                                                                                |
| Mobile contract tests     | PASS, 319/319                                                                                       |
| Mobile render tests       | `BASELINE-MOBILE-RENDER-001`: FAIL because the configured render-test directory contains zero tests |
| Mobile Experience test    | PASS, 87/87                                                                                         |
| Mobile Experience build   | PASS                                                                                                |
| API Gateway test          | PASS, 616/616 after required workspace prerequisite builds                                          |
| API Gateway build         | PASS                                                                                                |
| Alerts test               | PASS, 164/164                                                                                       |
| Alerts build              | PASS                                                                                                |
| Watchlist test            | PASS, 32/32                                                                                         |
| Watchlist build           | PASS                                                                                                |
| Git whitespace validation | PASS                                                                                                |

Tests were not weakened and `--passWithNoTests` was not added.

## Prescribed static-gate results

| Baseline ID                     | Gate                                 | Evidence and disposition                                                                                                                                                                |
| ------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BASELINE-DOMAIN-BOUNDARY-001`  | `check:domain-boundaries`            | Cannot run because `.env.local.vm` is absent from this clean worktree. No secret/operator environment file was copied into source.                                                      |
| `BASELINE-CONTRACT-CATALOG-001` | `contracts:check`                    | CLOSED in Wave A: canonical regeneration added the existing `mobile.v1.analytics` handler to the inventory/catalogue; rerun passes with 273 commands.                                   |
| `BASELINE-TENANT-EVIDENCE-001`  | `check:tenant-isolation:static-gate` | Worklist closure passes, then evidence consistency fails because committed Helm and Cloud Build evidence digests disagree for nine existing services. No digest evidence was rewritten. |

The architecture inventory files generated as a side effect of the failed contract check were restored; they are not included as implementation changes.

## AUTH-001 and device baseline

- `AUTH-001` selects the Product Owner-approved transitional native credential broker as the stabilization architecture. It does not claim simultaneous system-browser PKCE or ASVS-L2 compliance.
- Authentication remains P0 proof work: tenant binding, MFA disposition, secure storage, refresh rotation/replay, restoration, logout purge/revocation, denied/offline/wrong-tenant behavior, no embedded secret, rate limits, tenant allowlist, and kill switch.
- Galaxy F22 is ADB-authorized: Samsung SM-E225F, Android 13/API 33.
- Installed package `ai.veyviz.mobile.v1` is version `0.1.0`/code `1`, but cannot be correlated to this source commit or an artifact hash and is not RC proof.
- No APK was built or installed during Wave A.

## Contract-lock status

- Camera Detail mapping is corrected to `apps/mobile/src/native/screens/details/CameraDetailScreen.tsx`.
- Fullscreen Live is split into unique acceptance IDs for Quality, Snapshot, Recordings, Audio, More, Status, Close, and Error.
- The element ledger now has 53 unique acceptance IDs and explicit owner, route, request field, response field, capability, permission, identity, failure state, test proof, and release decision columns.
- The twelve P0 Mobile DTOs and shared availability/freshness/identity primitives are source-frozen as strict additive Zod schemas under contract version `mobile.v1.p0`.
- Focused P0 fixture tests pass 4/4 for complete, partial, empty, denied, unavailable, tenant identity, media privacy, strict unknown rejection, and counter invariants.
- No public route was added or changed during the lock. Existing Web contracts remain frozen.

## Checkback 1 status

`NOT_READY`

Checkback 1 source/contract lock is complete with the explicitly recorded baseline defects above. Wave B may begin only through the assigned exclusive lanes with focused tests. No wider testing or deployment is authorized at this stage.
