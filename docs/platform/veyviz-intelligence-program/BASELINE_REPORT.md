# VIP1 Baseline Report — the state of the repository BEFORE the program touched it

Measured at Pack 00 against trunk `71e59597`, on a clean working tree with zero source edits.

**Why this document exists:** so that no failure this program causes can later be mistaken
for one it inherited, and no failure it inherited can be quietly claimed as one it fixed.
Every RED below is pre-existing on trunk.

| Gate                                                                  | Result  | Counts                                                                                                                                | Pre-existing                                                 |
| --------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `pnpm run contracts:check`                                            | GREEN   | -                                                                                                                                     | N/A (green)                                                  |
| `pnpm run architecture:guardrails`                                    | **RED** | 185 passed / 186 tests in that node:test run (the rest of the guardrails chain's many individual node scripts all passed before this) | YES — git status is clean (no uncommitted changes anywhere i |
| `node --test tools/architecture/check-menu-module-agreement.test.mjs` | GREEN   | 3 passed / 3 tests, 0 failed                                                                                                          | N/A (green)                                                  |
| `pnpm run deploy:config:test`                                         | GREEN   | exit code 0 (large multi-file node:test suite, output tail captured)                                                                  | -                                                            |
| `node --test tools/deploy/helm-runtime-chart.test.mjs`                | GREEN   | 193 passed / 0 failed                                                                                                                 | NO                                                           |
| `pnpm run check:i18n`                                                 | GREEN   | -                                                                                                                                     | NO                                                           |
| `pnpm --filter @veyviz/analytics test`                                | GREEN   | 238 passed / 22 suites                                                                                                                | N/A - GREEN                                                  |
| `pnpm --filter @veyviz/alerts test`                                   | GREEN   | 193 passed / 33 suites                                                                                                                | N/A - GREEN                                                  |
| `pnpm --filter @veyviz/topology test`                                 | GREEN   | 187 passed / 29 suites                                                                                                                | N/A - GREEN                                                  |
| `pnpm --filter @veyviz/tenancy test`                                  | GREEN   | 637 passed                                                                                                                            | NO                                                           |
| `pnpm --filter @veyviz/reports test`                                  | GREEN   | 232 passed / 29 suites                                                                                                                | NO                                                           |
| `pnpm --filter @veyviz/iam test`                                      | GREEN   | 443 passed / 28 suites                                                                                                                | NO                                                           |
| `pnpm --filter @veyviz/api-gateway test -- --maxWorkers=2`            | **RED** | 1182 passed / 2 failed, 122 of 123 suites passed                                                                                      | YES — working tree is clean (git status --porcelain empty) a |
| `pnpm --filter @veyviz/web test`                                      | GREEN   | 1112 passed / 1112 total, 107 suites passed                                                                                           | N/A — GREEN                                                  |

**14 gates run: 12 green, 2 red.**

## The two red gates, in full

### `pnpm run architecture:guardrails`

```text
AssertionError: Phase 12M final regression check failed: - artifacts/architecture/phase-12k-workflow-readmodel-eventing-execution.json.statusClass must be "runtime-proof". - artifacts/architecture/phase-12k-workflow-readmodel-eventing-execution.json.liveProofPassed must be true. (in tools/architecture/check-phase-12m-final-regression.test.mjs:20, via gates:tools:test -> architecture:tools:test:b)
```

**Pre-existing:** YES — git status is clean (no uncommitted changes anywhere in the repo, verified with `git status --short`), and this session made zero source edits. The committed artifact artifacts/architecture/phase-12k-workflow-readmodel-eventing-execution.json already carries statusClass != "runtime-proof" / liveProofPassed != true on trunk as-is, so the failure reflects the repo's already-committed state, not anything changed here.

**Timing:** full guardrails chain (~100+ sequential checks) took several minutes, completed

### `pnpm --filter @veyviz/api-gateway test -- --maxWorkers=2`

```text
FAIL api/live/live-control.client.spec.ts: 'retries a transient owner failure...' threw 'Exceeded timeout of 5000 ms for a test' (217.5s suite runtime); and 'translates readiness owner unavailability' got TypeError{} instead of expect({status:503, message:'MediaMTX control API unavailable'})
```

**Pre-existing:** YES — working tree is clean (git status --porcelain empty) at commit f343464c, no source was edited before or during this run, so any failure is inherent to trunk as-is, not introduced here. Not the known tenant-isolation gate; this is a different, previously-unflagged flake/defect in LiveControlClient's retry/timeout handling.

**Timing:** 790.7s total; the failing suite alone ran 217.5s (looks like a real timing/retry-mock defect, not just slow CI, since the second failing assertion got a bare TypeError rather than the expected 503 shape)

## CORRECTION, 2026-08-26 — both red gates were re-measured and BOTH judgments below were wrong

The judgment section that follows was written before the Workstream A round re-measured these two
gates. It is kept verbatim rather than edited, because a corrected document that hides what it
first said teaches nobody. **Neither red gate is a defect. Both are flakes.**

- **`architecture:guardrails`** — the artifact does **not** record a live proof as never run. It
  carries `statusClass: 'runtime-proof'` and `liveProofPassed: true`. Running the checker directly
  exits 0; its own test passes 3/3. It fails **only** inside the parallel test bundle. A
  test-parallelism flake. VIP1 may inherit it labelled as such; a lane already touching
  `tools/architecture/` can close it in one line.
- **`api-gateway` live-control** — run in isolation **twice**, both **11/11 pass**, deterministic,
  4–6.5s against the 217.5s that same file took inside the full 1184-test run. The two flagged
  tests are precisely the only two exercising the real retry-then-wait branch. **No defect was
  found in `LiveControlClient`'s retry, timeout, or 503 translation.** A CI-resourcing flake under
  heavy parallel load. Re-flag only if it fails in isolation.

Full evidence: `WORKSTREAM_A_LEDGER.md`.

## Orchestrator judgment (as first written — see the correction above)

- The `architecture:guardrails` red is a **known-shape** failure for this repo: a committed
  evidence artifact that records a live proof as never run. It is being re-measured in the
  Workstream A round to decide whether VIP1 must close it or may inherit it as labelled
  known-red.
- The `api-gateway` red is **new information**. Two failures in `live-control.client.spec.ts`
  have not appeared in this repo's task log before. A `TypeError` where a `503` shape was
  expected suggests the error-translation path throws rather than translates, and
  `LiveControlClient` talks to MediaMTX — the live video control surface. Being re-measured.
- The tenant-isolation evidence gate remains red for its own recorded, honest reason
  (`vevyiz-tenants` digest drift, a cell that is not a deployment target). Unchanged by VIP1.

**Nothing in this baseline blocks Phase 0.** No gate that VIP1 will rely on as a
merge-train check is red.
