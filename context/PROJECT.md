# Project

## What This Repo Is
- `veyviz-hub` is a private monorepo for the Veyviz Hub product.
- The workspace uses `pnpm` and is organized under `apps/*`, `services/*`, and `libs/*`.
- The main local validation target is the hardened Docker Compose VM profile.
- The main live deployment target is the shared GCP VM running the Compose stack.

## Primary Operational Surfaces
- Local compose profile:
  - Env file: `.env.local.vm`
  - Compose file: `docker-compose.vm.yml`
  - Verification entry point: `pnpm run release:docker:verify`
- Live GCP VM profile:
  - Deployment guide: `deploy-vm.md`
  - Transfer script: `vm-setup/deploy-code.ps1`
  - Startup script: `vm-setup/start-stack.sh`
  - Default project: `veyviz-phase-3`
  - Default zone: `asia-south1-b`
  - Default VM: `veyviz-hub-vm-b`

## Repo Guidance
- Stable cross-agent rules live in the generated root `AGENTS.md`.
- Human edits to shared rules belong in `AGENTS.human.md`, then flow into `AGENTS.md`.
- Changing task state belongs in `context/`, with long logs stored in `logs/` or `artifacts/` and referenced from `context/CURRENT_TASK.md`.
