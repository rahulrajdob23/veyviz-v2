# G0/G1 baseline handoff — 2026-10-01

Source revision: `b275164d7d41117ce8c6681eca31cb682ec16dee` (`codex/release-v2`). Baseline `git status`, HEAD, tracked diff, and SHA256 hashes for the 11 pre-existing changed tracked/untracked paths are in this directory. No application/config files were edited by this lane.

## Local prerequisites

- `.env.local.vm` is absent. Docker CLI is 29.3.1; Docker Desktop's Linux engine pipe is unavailable. `pnpm run release:docker:verify` exited 1 before Compose startup with `couldn't find env file: ...\.env.local.vm` and `docker compose up failed`. Original output: `release-docker-verify.log`.
- No `mongod`, `mongosh`, or `mongo` is on PATH; checked standard `C:\Program Files\MongoDB`, `C:\tools`, user-local and `E:\MongoDB` candidate paths are absent; no Mongo service is registered. The earlier isolated MongoDB 8.0.29 helper is documented in `artifacts/operator-first/local-mongo`, but its ZIP/package and the former `E:\vw\integration\.worktrees\operator-r1a-audit-data` checkout are absent here. No Mongo memory server dependency exists; a source comment names it as missing test infrastructure.
- Playwright 1.58.2 is installed under root and `apps/web`; its ordinary local browser launch fails with `spawn EPERM`. The authorized read-only staging sweep ran after sandbox escalation.
- No owned playable media files (`mp4`, `webm`, `mov`, `mkv`) were found. Existing `forensics-fixtures.ts` and `enterprise-report-fixture.ts` are synthetic; the Compose VM profile requires the missing env file and Docker engine.

## Narrow staging observations

- Root-reported runtime smoke: 5/5 baseline checks passed (health, deep, login, BFF forbidden response 403, query-token rejection 400). Local `hub.localtest.me` was 5/5 unreachable because the local web service was unavailable. See `staging-runtime-smoke-summary.json`.
- One authorized Gated Community principal passed the existing auth bootstrap; `/web-api/legal/me` returned `allowed`. Eleven localized route reads returned HTTP 200, with no visible error labels and no failed observed `/web-api` GETs. Nineteen non-read browser requests were blocked. Dashboard's `main` landmark was not visible; Face Search job submission was not attempted because its POST was blocked. This proves route-read availability only.
- B01 and P01 remain **Not run** as complete families. The ledger records route-read evidence and explicit limitations; no other scenario family was run. `coverage-ledger.json` has all 133 families and no promoted Pass.

## Tool/index status

RTK 0.43.0 is installed and callable. Ponytail and i-have-adhd skills are installed/read. Headroom and Jev tools are callable; Jev was not needed for deterministic baseline facts. QMD is indexed for 273 documents, but the repo context collection was last updated 2026-09-25. Archex is callable, but the existing index lacks SPLADE rows; no index rebuild was attempted.

## Artifacts

- `git-head.txt`, `git-status.txt`, `git-diff-head.patch`, `git-diff-cached.patch`, `sha256-manifest.json`
- `release-docker-verify.log`
- `staging-runtime-smoke-summary.json`, `staging-readonly-route-sweep.json`
- `readonly-staging-route-sweep.cjs`, `run-readonly-staging-route-sweep.ps1`
- `../coverage-ledger.json`
