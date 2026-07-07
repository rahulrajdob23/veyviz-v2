Generated from AGENTS.human.md. Do not edit directly.

# AGENTS

## Shared Rules
- `AGENTS.md` is the canonical repo-root rules file that Codex reads automatically.
- `AGENTS.human.md` is the only human-edited source of truth for stable guidance.
- Keep changing task state out of `AGENTS.md`.

## Resume State
- Before work, read:
  - `context/PROJECT.md`
  - `context/CURRENT_TASK.md`
  - `context/RUNBOOK.md`
  - `context/DECISIONS.md`
- Use `context/CURRENT_TASK.md` as the source for the current next step, status, blockers, and links to long logs or artifacts.
- Store long logs in `logs/` or `artifacts/`, then reference them from `context/CURRENT_TASK.md`.

## Caveman Startup
- Global `AGENTS.md` can add instructions, but it cannot run commands or auto-start Caveman.
- If you want Caveman in every repo, use global Codex hook/config files under `~/.codex`, not global `AGENTS.md`.
- If you want Caveman only in this repo, use this repo's `.codex/config.toml` and `.codex/hooks.json`.
- The plugin is separate from instructions and hooks. The plugin gives you the manual `$caveman` command.
- Short rule:
  - `AGENTS.md` = instructions
  - `.codex/config.toml` + `.codex/hooks.json` = auto-start
  - plugin = manual `$caveman`
- Windows caveat: Caveman documents Codex hooks as currently disabled on Windows, so repo/global hook wiring may still require manual `$caveman`.

## File Map
- `E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\AGENTS.md`
  - Canonical repo instructions that Codex reads automatically in this repo.
- `E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\AGENTS.human.md`
  - Human-edited source used to regenerate `AGENTS.md`.
- `E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\.codex\config.toml`
  - Repo-level Codex config that enables hooks for this repo.
- `E:\Quadbridge\Veyviz\Veyviz_cctv_app\hub_dashboard\veyviz-hub\.codex\hooks.json`
  - Repo-level Caveman auto-start hook.
- `C:\Users\rahul\.codex\AGENTS.md`
  - Global instructions for all Codex sessions.
- `C:\Users\rahul\.codex\config.toml`
  - Global Codex config. Use this if you want global hooks/fallback filename behavior.
- `C:\Users\rahul\.codex\plugins\`
  - Good place for personal local plugins.
- `C:\Users\rahul\.agents\plugins\marketplace.json`
  - Personal plugin marketplace file if you install local plugins manually.

## Repo Defaults
- When the user says `deploy`, `release`, `ship`, `roll out`, `smoke test`, or `deploy and test`, use the `deploy-test` skill at [`.agents/skills/deploy-test/SKILL.md`](./.agents/skills/deploy-test/SKILL.md).
- Read this file first, then follow the repo's actual deployment docs and scripts instead of inventing commands.
- Prefer the narrowest safe rollout. Restart only the affected services when `TARGET_SERVICES` can be scoped.
- Prefer explicit project, zone, and VM flags in live deploy commands so the target is unambiguous in logs and handoff notes.

## Environments

### Local VM profile
- Purpose: local Docker Compose validation that mirrors the hardened VM runtime.
- Environment file: [`.env.local.vm`](./.env.local.vm)
- Compose file: [`docker-compose.vm.yml`](./docker-compose.vm.yml)
- Primary guide: [`docs/local-end-to-end-product-test-runbook.md`](./docs/local-end-to-end-product-test-runbook.md)
- One-command verification: `pnpm run release:docker:verify`

### GCP VM production profile
- Purpose: deploy to the shared GCP VM running the Compose stack.
- Deployment guide: [`deploy-vm.md`](./deploy-vm.md)
- Transfer script: [`vm-setup/deploy-code.ps1`](./vm-setup/deploy-code.ps1)
- Remote startup script: [`vm-setup/start-stack.sh`](./vm-setup/start-stack.sh)
- Default project: `veyviz-phase-3`
- Default zone: `asia-south1-b`
- Default VM: `veyviz-hub-vm-b`
- Remote repo path on the VM: `~/veyviz-hub`
- Do not push [`.env.vm`](./.env.vm) unless the user explicitly asks to change deployed runtime configuration.

## Canonical Commands

### Local verification
1. Run focused tests for the changed area.
2. Run `pnpm run release:docker:verify`.

### Production transfer
1. Copy the repo payload to the VM:
   - `powershell -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3 -ZONE asia-south1-b -VM_NAME veyviz-hub-vm-b`
2. Restart only the required services on the VM:
   - `cmd /c tmp\\ssh-vm.cmd "cd ~/veyviz-hub && TARGET_SERVICES='web' ./vm-setup/start-stack.sh"`
   - Replace `web` with the minimal affected service list such as `web analytics-service reports-service`.

### Production post-deploy verification
1. Runtime and edge smoke:
   - `node tools/quality/runtime-slo-security-check.mjs`
2. Live auth entry check:
   - `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium`
3. Live protected-route matrix:
   - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium`

Required environment for live verification:
- `E2E_WEB_NO_SERVER=1`
- `E2E_WEB_BASE_URL=https://app.veyviz.com`
- `E2E_IGNORE_HTTPS_ERRORS=1`
- `E2E_DEFAULT_TENANT=demo`
- `RUNTIME_BASE_URL=https://app.veyviz.com`
- `RUNTIME_GATEWAY_HEALTH_URL=https://app.veyviz.com/api/healthz`
- `RUNTIME_LOGIN_URL=https://app.veyviz.com/login`
- Admin and viewer test credentials must come from the operator environment, not from the repo.

## Guardrails
- Default to local verification when the user says `test`, `validate`, or `smoke` without explicitly asking for a live deployment.
- Treat production deployment as high impact. Do not change DNS, traffic, Secret Manager contents, VM provisioning, or `.env.vm` unless the user explicitly asks.
- Do not run destructive Docker cleanup, backup restore, or data backfill commands unless the user explicitly asks.
- Wait for service convergence after VM restarts. If auth checks fail immediately after restart, inspect for transient Keycloak/web startup races and rerun once the stack is healthy.
- Report the exact services restarted, the URLs checked, the verification commands run, and any residual gaps.

## Done Means
- The changed area passed relevant local tests.
- The intended target environment was deployed with the repo's canonical script path.
- Runtime smoke passed.
- For live rollouts, `auth-entry.spec.ts` and `prod-matrix.spec.ts` passed or any failure is explained as a known blocker.
- The reply includes what changed, where it was deployed, how it was verified, and how to roll it back or redeploy narrowly.
