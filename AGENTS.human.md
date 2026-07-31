# AGENTS

This is the human-edited source for the generated root `AGENTS.md`.

Maintenance workflow:

- Edit this file for stable shared rules.
- Copy it to `AGENTS.md`.
- Add the banner `Generated from AGENTS.human.md. Do not edit directly.` at the top of `AGENTS.md`.
- Move aside any existing `AGENTS.original.md`.
- Run `caveman-compress` from an external Caveman checkout against the repo-root `AGENTS.md`.
- Review the generated file before committing.
- Commit the repo-local Caveman Codex hook files so Caveman auto-starts by default in this repo.

Repo-local Caveman auto-start:

- Committed `.codex/config.toml` and `.codex/hooks.json` turn on Caveman for Codex in this repo. Delete them to revert.
- Replies get terse; code, commits, and security-sensitive output stay normal.
- Windows caveat: Codex hooks are documented as disabled on Windows, so the wiring is in place but may need manual `$caveman`.

## Shared Rules

- `AGENTS.md` is the canonical repo-root rules file that Codex reads automatically.
- `AGENTS.human.md` is the only human-edited source of truth for stable shared guidance.
- `CLAUDE.md` and `GEMINI.md` must stay thin wrappers that import `AGENTS.md` and point agents to `context/`.
- Keep changing task state out of `AGENTS.md`.

## Resume State

- Before work, read:
  - `context/PROJECT.md`
  - `context/CURRENT_TASK.md`
  - `context/RUNBOOK.md`
  - `context/DECISIONS.md`
- Use `context/CURRENT_TASK.md` as the source for the active next step, current status, blockers, and links to logs or artifacts.
- Store long logs in `logs/` or `artifacts/`, then reference them from `context/CURRENT_TASK.md`.

## Caveman Startup

Three separate things, often confused:

- `AGENTS.md` = instructions. It cannot run commands or auto-start anything.
- `.codex/config.toml` + `.codex/hooks.json` = auto-start. Repo-local here; use `~/.codex` for every repo.
- Plugin = the manual `$caveman` command.

## File Map

Repo-relative, so these survive the repo being moved or worked on from a worktree.

- `AGENTS.md` — canonical repo instructions, read automatically by Codex. Generated; do not edit.
- `AGENTS.human.md` — human-edited source used to regenerate `AGENTS.md`.
- `CLAUDE.md`, `GEMINI.md` — thin wrappers that import `AGENTS.md` and `context/`.
- `context/` — changing task state: `PROJECT.md`, `CURRENT_TASK.md`, `RUNBOOK.md`, `DECISIONS.md`.
- `context/CURRENT_TASK.archive.md` — full deployment history, not auto-loaded; read by line range.
- `.codex/config.toml`, `.codex/hooks.json` — repo-level Codex config and Caveman auto-start.
- `.agents/skills/` — repo skills, including `deploy-test`.

Operator-global, outside this repo:

- `~/.codex/AGENTS.md`, `~/.codex/config.toml`, `~/.codex/plugins/` — global Codex instructions, config, plugins.
- `~/.agents/plugins/marketplace.json` — personal plugin marketplace for manual installs.

## Repo Defaults

- When the user says `deploy`, `release`, `ship`, `roll out`, `smoke test`, or `deploy and test`, use the `deploy-test` skill at [`.agents/skills/deploy-test/SKILL.md`](./.agents/skills/deploy-test/SKILL.md).
- Read this file first, then use the repo's real deployment docs and scripts instead of inventing commands.
- Prefer the narrowest safe rollout and build only affected first-party images.
- Production deployment and runtime mutation use Cloud Build, Terraform, and Helm only.
- Prefer explicit project, cluster, namespace, backend, and values flags so the target is unambiguous in logs and handoff notes.

## Environments

### 1. Local VM profile

- Purpose: local Docker Compose validation that mirrors the hardened VM runtime.
- Environment file: [`.env.local.vm`](./.env.local.vm)
- Compose file: [`docker-compose.vm.yml`](./docker-compose.vm.yml)
- Primary guide: [`docs/local-end-to-end-product-test-runbook.md`](./docs/local-end-to-end-product-test-runbook.md)
- One-command verification path:
  - `pnpm run release:docker:verify`

### 2. GKE production profile

- Project: `veyviz-product`
- Cluster: `veyviz-product-gke-asia-south1`
- Namespace and Helm release: `veyviz-product`
- Terraform backend: `deploy/terraform/envs/prod/backend-veyviz-product.hcl`
- Terraform inputs: `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json`
- Helm values: `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml`
- Docker Compose and the historical GCP VM are local/legacy mirrors, not production authority.
- `vevyiz-tenants`, `surveillance-demo-490508`, and `veyviz-phase-3` are not approved production targets.

## Canonical Commands

### Local verification

1. Run focused tests for the changed area.
2. Run the local release verification path:
   - `pnpm run release:docker:verify`

### Production rollout

1. Build affected images with Cloud Build and capture Artifact Registry digests.
2. Validate/plan Terraform against the approved `veyviz-product` backend and inputs.
3. Deploy the digest-pinned chart with Helm to namespace `veyviz-product`.
4. Do not use VM file transfer, Compose restart, local Docker push, or direct Kubernetes mutation for production.

### Production post-deploy verification

1. Runtime and edge smoke:
   - `node tools/quality/runtime-slo-security-check.mjs`
2. Live auth entry check:
   - `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium`
3. Live protected-route matrix:
   - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium`

Required environment for live verification:

- `E2E_WEB_NO_SERVER=1`
- `E2E_WEB_BASE_URL=https://hub.veyviz.com`
- `E2E_IGNORE_HTTPS_ERRORS=1`
- `E2E_DEFAULT_TENANT=demo`
- `RUNTIME_BASE_URL=https://hub.veyviz.com`
- `RUNTIME_GATEWAY_HEALTH_URL=https://hub.veyviz.com/api/healthz`
- `RUNTIME_LOGIN_URL=https://hub.veyviz.com/login`
- Admin and viewer test credentials must come from the operator's environment, not from the repo.

## Guardrails

- Human authentication (Keycloak sessions at `app.veyviz.com`) and machine authentication (mTLS certificates at `ingest.veyviz.com`) are separate systems. Never let a machine identity act as a user, or a user credential stand in for a device or service-client certificate.
- Default to local verification when the user says `test`, `validate`, or `smoke` without explicitly requesting a live deployment.
- Treat production deployment as high impact.
- Do not change DNS, traffic, Secret Manager payloads, or production provisioning unless the user explicitly asks.
- Do not run destructive Docker cleanup, backup restore, or data backfill commands unless the user explicitly asks.
- Wait for deployment convergence after Helm rollouts.
- If auth checks fail immediately after restart, inspect for transient Keycloak/web startup races and rerun once the stack is healthy.
- Report the exact services restarted, the URLs checked, the verification commands run, and any residual gaps.

## Done Means

- The changed area passed relevant local tests.
- The intended target environment was deployed with the repo's canonical script path.
- Runtime smoke passed.
- For live rollouts, `auth-entry.spec.ts` and `prod-matrix.spec.ts` passed or any failure is explained as a known blocker.
- The reply includes what changed, where it was deployed, how it was verified, and how to roll it back or redeploy narrowly.
