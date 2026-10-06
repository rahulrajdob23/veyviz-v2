# Actual read-only release baseline

Observed 2026-10-05T17:35Z. Local source HEAD `ca3e0df5d75328ddda6256c5b43eadce64235e09`; target `https://staging.veyviz.com`. No deployed revision or image digest was read: these responses do not establish that staging runs the local source/build.

Executed `rtk proxy powershell -NoProfile -File artifacts/workflow-recovery-20261001/execution/baseline/release-readonly-20261005-run.ps1`, exit 0:

- `rtk proxy node tools/quality/runtime-slo-security-check.mjs --json`: 5/5 pass; health 200, deep health 200, login 200, anonymous BFF block 403, query-token rejection 400. Output `release-readonly-20261005-runtime.json`; exit/source receipt `release-readonly-20261005-runtime-receipt.json`.
- `rtk proxy pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium --grep "protected routes redirect fresh browsers|login without tenant" --workers=1 --retries=0 --max-failures=1 --reporter=json --output <absolute-baseline>/release-readonly-20261005-auth-output`: 2 expected, 0 skipped/unexpected/flaky, 8.184 seconds. Actual protected anonymous redirects and tenant discovery UI; output `release-readonly-20261005-auth.json`; exit/source receipt `release-readonly-20261005-auth-receipt.json`. No mocked request fixtures were selected and no sign-in was submitted.

Read-only inventory `rtk proxy docker ps --format '{{.Names}}|{{.Image}}|{{.Status}}'` observed existing Redis, Postgres and RTSP containers. No container/process/database/runtime changes made. No credentials, secure env values, tokens, new signers, grants, external messaging, builds or deployments used. No repeat/retry commands run.

## Remaining exact acceptance clauses

- B01: clean source/deployed digest manifest correspondence, sign-in, affected-route cold-open/reload remain unproved.
- B04: this is one fresh runtime/auth-entry baseline only. Full before/after auth/matrix and affected-service restart comparison remain unproved; health cannot accept features.
- B05: compatible rollback, old/new persisted records and correction redeployment remain unexecuted.
- P01: each genuine role/sidebar/direct URL/read/write API and IAM-grant/schema matrix remain unexecuted. Anonymous denial is not the role matrix.
- P02: assigned-site cross-site/tenant ID probes and owner-state invariance after forbidden writes remain unexecuted.

No family promoted and no ledger/context/source files edited. Canonical `release:docker:verify` remains unpassed because it starts Compose and requires a root runtime lease; not invoked in this read-only scope. Concrete next input: root exclusive runtime lease for the existing canonical local verifier. Authenticated acceptance also remains under the original no-new-sign-in limit.

Existing canonical admission command, documented by `local-compose-recovery-handoff.md` and `local-compose-recovery-verify.ps1`, after root resource/runtime admission and only with the original retained recovery environment:

```powershell
rtk proxy pnpm run release:docker:verify -- -EnvFile 'E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/.env.local.vm' -ComposeFiles 'docker-compose.vm.yml,docker-compose.vm.local-override.yml,artifacts/workflow-recovery-20261001/execution/baseline/compose.safe.override.yml,artifacts/workflow-recovery-20261001/execution/baseline/compose.current.override.yml' -BaseUrl https://hub.localtest.me -DefaultTenant demo -NoBuild
```

The absent root `.env.local.vm` is not the input blocker: `-EnvFile` supports the original secure path without copying. Preserve original `COMPOSE_PROJECT_NAME=workflow-recovery-local`, `COMPOSE_PARALLEL_LIMIT=1` and retained credential environment. Do not dot-source the generating recovery helper to recreate lost keys/passwords. Retained credential availability and current image readiness are not established by this lane; command is documented, not executed.

Receipt SHA256: runtime receipt `e3add9dda5d9e805ed99762d045514b5e03ae14ba83243a83aaca16cdd96c06f`; auth receipt `bf919b61a7ba3bb00f7247b3a23252972a644341b0988696301d76cf3547887f`. `Get-FileHash` was unavailable in the child PowerShell; one `certutil -hashfile <receipt> SHA256` fallback per receipt succeeded. No runtime tests were repeated.

Tool routing: Ponytail full skill read; RTK installed/used. Archex/QMD/Jev/Headroom callable metadata found; existing root index/config assessment retained without respawning low-RAM index services. Headroom automatic proxy unavailable per current task; no compression claimed. i-have-adhd skill not found in the installed cache search; outcome-first short prose used as fallback.
