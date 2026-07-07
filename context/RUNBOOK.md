# Runbook

## Local Validation
- Preferred local VM verification path:
  - `pnpm run release:docker:verify`
- Primary local end-to-end guide:
  - `docs/local-end-to-end-product-test-runbook.md`

## Live Deployment
- Transfer code to the VM:
  - `powershell -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3 -ZONE asia-south1-b -VM_NAME veyviz-hub-vm-b`
- Restart only the affected services:
  - `cmd /c tmp\\ssh-vm.cmd "cd ~/veyviz-hub && TARGET_SERVICES='web' ./vm-setup/start-stack.sh"`
- Live verification:
  - `node tools/quality/runtime-slo-security-check.mjs`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium`

## Shared Rules Maintenance
- Edit `AGENTS.human.md` for stable shared rules.
- Copy `AGENTS.human.md` to `AGENTS.md`.
- Ensure the generated-file banner remains at the top of `AGENTS.md`.
- Move aside any existing `AGENTS.original.md`.
- Run `caveman-compress` from an external Caveman checkout against the repo-root `AGENTS.md`.
- Review the generated file before committing.

## Repo Caveman Auto-Start
- This repo enables Caveman auto-start for Codex through committed `.codex/config.toml` and `.codex/hooks.json`.
- The default behavior in this repo is therefore more terse Codex responses on session start and resume.
- Remove the repo-local Caveman hook files if you need to revert to normal Codex behavior.
- Windows caveat: Caveman documents Codex hooks as currently disabled on Windows, so use `$caveman` manually there if auto-start does not fire.
