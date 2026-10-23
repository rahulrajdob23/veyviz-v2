# Human-edited canonical source

Regenerate AGENTS.md from the rules below with its generated-file banner. Keep this source and the generated file synchronized.

# AGENTS

## Shared Rules

- `AGENTS.md` is the canonical repo-root rules file that Codex reads automatically.
- `AGENTS.human.md` is the only human-edited source of truth for stable guidance.
- `CLAUDE.md` and `GEMINI.md` stay thin wrappers that import `AGENTS.md` and `context/`.
- Keep changing task state out of `AGENTS.md`.

## Resume State

- Before work, read:
  - `context/PROJECT.md`
  - `context/CURRENT_TASK.md`
  - `context/RUNBOOK.md`
  - `context/DECISIONS.md`
- Use `context/CURRENT_TASK.md` for the current next step, status, blockers, and links to long logs or artifacts.
- Store long logs in `logs/` or `artifacts/`, then reference them from `context/CURRENT_TASK.md`.

## Programme continuity and acceptance

- The full human-authorized programme survives sampled checks, partial handoffs, and chat splits. Read live scope, owners, status, original family IDs and evidence links from the operational [CURRENT_TASK.md](E:/vw/veyviz-mobile-app-v2/context/CURRENT_TASK.md); this checkout's older context cannot narrow that scope.
- Every assignment names the exact original family ID, next actual product assertion, original oracle, evidence destination, and disjoint file, runtime-effect and browser ownership. Keep one source owner and one release/effect owner across human-authorized cross-chat coordination; reuse valid evidence and avoid duplicate checks or Cloud Build jobs.
- The root personally advances a named actual assertion or defect while productive independent workers run. Assigned, queued and completed are not running. A partial worker final does not complete its assignment or family: continue missing original assertions or immediately reassign them.
- Award acceptance only for all original variants with current runtime, actor and scope proof against the original oracle. Builds, smoke, setup, preparation and sampled passes cannot establish family completion.
- When repeated failure adds no evidence, stop unchanged retries; obtain bounded, unbiased Jev judgment and Astra LOW/MEDIUM alternatives, preserve the oracle, and continue unaffected families. Do not replace acceptance with another tooling, diagnostic or cleanup project.
- Match model, reasoning and context to necessity: Sol 6.1 for suitable lighter/simple work, Astra LOW/MEDIUM for alternatives, Jev through OpenRouter for evaluation only, and Codex with Ponytail full for implementation. Instructions cannot guarantee zero tool failures or automatic model compliance.

## Caveman Startup

Three separate things, often confused:

- `AGENTS.md` = instructions. It cannot run commands or auto-start anything.
- `.codex/config.toml` + `.codex/hooks.json` = auto-start. Repo-local here; use `~/.codex` for every repo.
- Plugin = the manual `$caveman` command.

Windows caveat: Codex hooks are documented as disabled on Windows, so repo/global hook wiring may still require manual `$caveman`.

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
- Read this file first, then follow the repo's actual deployment docs and scripts instead of inventing commands.
- Prefer the narrowest safe rollout and build only affected first-party images.
- Staging deployment and runtime mutation use Cloud Build, Terraform, and Helm only.
- Prefer explicit project, cluster, namespace, backend, and values flags so the target is unambiguous in logs and handoff notes.

## Environments

### THE ONLY DEPLOYMENT TARGET: `veyviz-staging`

**There is no production. Do not use the word.**

- Project: `veyviz-staging`
- Cluster: `veyviz-staging-gke-asia-south1`
- Namespace and Helm release: `veyviz-staging`
- Terraform inputs: `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json`
- Helm values: `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml`
- Hostnames: `staging.veyviz.com`, `ingest-staging.veyviz.com`
- Deploy entry point: [`tools/deploy/invoke-veyviz-staging-deploy.ps1`](./tools/deploy/invoke-veyviz-staging-deploy.ps1)
- Windows/Compose/VM product-test instructions and execution paths are retired.
- `vevyiz-tenants`, `surveillance-demo-490508`, `veyviz-phase-3` and `veyviz-product` are **not**
  deploy targets and must not appear in a report. `veyviz-product` in particular is an unbuilt
  config file — no cluster, no service, no data, and the operator credential cannot even list it.
  Name it only if a change to a genuinely shared file
  (`deploy/terraform/modules/gke-foundation`, `deploy/helm/veyviz-hub/templates/**`) alters its
  rendered output, and then describe it as a rendered-output diff, never as an environment.

## Canonical Commands

### Cloud and staging verification

Server builds, unit/contract checks and server product acceptance run in Cloud Build and against veyviz-staging. The laptop is only cloud-command control and the connected-phone host. Do not create, run, restore or expand a Windows product-test harness or service stack, local owner/database recovery, or compiler/dependency bridge. Generic test requirements in skills do not authorize local execution. Historical local evidence proves only its original scope and is never an instruction to resume local testing.

### Staging rollout

1. Build affected images with Cloud Build and capture Artifact Registry digests.
2. Validate/plan Terraform against the `veyviz-staging` backend and inputs.
3. Deploy the digest-pinned chart with Helm to namespace `veyviz-staging`.
4. Do not use VM file transfer, Compose restart, local Docker push, or direct Kubernetes mutation.

### Staging post-deploy verification

1. Runtime and edge smoke:
   - `node tools/quality/runtime-slo-security-check.mjs`
2. Auth entry check:
   - `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium`
3. Protected-route matrix:
   - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium`

Required environment for staging verification:

- `E2E_WEB_NO_SERVER=1`
- `E2E_WEB_BASE_URL=https://staging.veyviz.com`
- `E2E_IGNORE_HTTPS_ERRORS=1`
- `E2E_DEFAULT_TENANT=demo`
- `RUNTIME_BASE_URL=https://staging.veyviz.com`
- `RUNTIME_GATEWAY_HEALTH_URL=https://staging.veyviz.com/api/healthz`
- `RUNTIME_LOGIN_URL=https://staging.veyviz.com/login`
- Admin and viewer test credentials must come from the operator environment, not from the repo.

## Guardrails

- Human authentication (Keycloak sessions) and machine authentication (mTLS certificates at the ingest host) are separate systems. Never let a machine identity act as a user, or a user credential stand in for a device or service-client certificate.
- Run verification in Cloud Build and against deployed staging services, including requests to test, validate or smoke.
- Do not change DNS, traffic, or Secret Manager payloads unless the user explicitly asks.
- Do not run destructive Docker cleanup, backup restore, or data backfill commands unless the user explicitly asks.
- Wait for deployment convergence after Helm rollouts. If auth checks fail immediately after restart, inspect for transient Keycloak/web startup races and rerun once the stack is healthy.
- Report the exact services restarted, the URLs checked, the verification commands run, and any residual gaps.

## Done Means

- The changed area passed relevant Cloud Build checks and actual staging product tests.
- The intended target environment was deployed with the repo's canonical script path.
- Runtime smoke passed.
- For live rollouts, `auth-entry.spec.ts` and `prod-matrix.spec.ts` passed or any failure is explained as a known blocker.
- The reply includes what changed, where it was deployed, how it was verified, and how to roll it back or redeploy narrowly.
