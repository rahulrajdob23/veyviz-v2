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

- Veyviz uses one configurable event-and-response foundation across customer alert types, drawings and supported AI capabilities. Apply the six product flows in [Configurable foundation acceptance](docs/veyviz-packs/controls/ACCEPTANCE.md#configurable-foundation-acceptance). Reuse the existing data, policy, notification and staff-action owners.
- J4 delivers the shared configurable live response workspace. Pool supervision is an optional saved configuration with capability-specific qualification when enabled. Schedule common mobile subflows from their actual server dependencies, and require all agreed feature flows for final Z1 acceptance.

- The active programme policy in [Feature deployment and final acceptance](docs/veyviz-packs/controls/ACCEPTANCE.md) controls dispatch, feature/final test ordering and release-route precedence over older skill, family-register and generic test instructions. Read it with the current operational state before applying historical checklists. Preserve authorization, security, migration, recovery and feature-specific proof requirements.
- Before a feature deployment, run only its source/contract/migration checks in Cloud Build. After deployment, prove its actual scenario, negative/authorization cases and directly changed interfaces. Run the broad product/route matrix once at the final gate after all required features are deployed. Preserve mandatory release guards and infrastructure convergence/health checks. If an indivisible wider check conflicts, use an already-approved narrow path or stop that release with the exact conflict.

- Preserve the full user-authorized programme across partial handoffs and chat splits. Read current scope, owners, pack IDs and evidence from the operational `context/CURRENT_TASK.md`. For the Veyviz packs, apply `docs/veyviz-packs/controls/RUN.md` and `ACCEPTANCE.md`, which contain the current owner direction and override historical acceptance registers.
- Each assignment names its pack, actual product flow, observable pass condition, evidence destination and exclusive file, runtime-effect and browser ownership. Keep one release owner and reuse valid checks and Cloud jobs.
- The coordinator advances an actual product assertion while independent workers run. Dispatch isolated implementation once the required interface is frozen. Require matching deployed dependencies for the integration test and activation that consume them. Evaluate these dependencies for the assigned subflow.
- Award a whole pack only when its required flows and variants have current runtime, actor and scope evidence. Record implementation, focused tests, deployment and user-flow verification separately. Continue the remaining work after a partial return.
- Track each known implementation gap by pack and customer flow. Record the missing behavior, current source evidence, named coding owner and next source action, or the exact dependency blocking assignment. Before prioritizing, reassigning work or reporting progress, check this record against the source and live workers. Assign ready unowned coding within the current authorized lane limit, including while another feature waits for testing or deployment.
- Mark implementation complete only after the intended frontend and backend behavior, where applicable, is present in reviewed source and the exact revision is recorded. Report Cloud checks, installed revision and signed-in customer-flow proof in their own fields. A review, simulated fixture, passing build, deployment, or repeated check cannot fill an implementation field. Leave any partial source outcome and remaining variants visible.
- When a failure repeats without new evidence, use the bounded Astra low/medium alternative review in RUN.md and continue unaffected work. Reuse its decision until new evidence changes the problem.
- Match actual model, reasoning and context to the assignment using RUN.md. Keep optional evaluation bounded and within the existing coordination tree.

### Decision review

- Use `google/gemini-decision-1` through OpenRouter's Decisions API for engineering decisions, including planning with Astra, work order, dependencies, model and lane selection, implementation choices, retries, release choices and evidence classification. Batch related choices in one call. Ask for a specific choice with an insufficient-evidence option and describe each alternative. Use the returned probabilities to challenge the decision against verified source and staging evidence. Record the decision, model, response ID and reason in the existing handoff or ledger when it affects the programme.
- Read `OPENROUTER_API_KEY` from the inherited environment. Send only the minimum sanitized facts and options. Keep credentials, customer evidence, personal data, and private source out of the request. A decision response is advisory. Astra can still develop a plan, and verified repo evidence and the current authorization, tests, release guards and usage floor govern execution. If the requested model cannot answer, record the exact result and continue independent authorized work with verified evidence.

## Recurring failure prevention

- Before implementation or a new Root submission, read the current summary and relevant findings in `context/DELIVERY_RCA_20261108.md`. Record the selected failure boundary, accountable outcome owner, first incomplete connection and next distinguishing check in the existing operational flow row. Preserve source, Cloud qualification, built/installed identity and actual actor/scope proof as separate states.
- New Root controller JSON replacements use `tools/quality/controller-state.py:replace_json` with the observed preimage hash. Cooperating writers must use its exclusive lock, exact backup and readback; never reopen an operational file for truncating text output. Existing locks or conflicting preimages require reconciliation, not automatic retries. This is a controller file helper, not a product service or a multi-file transaction.
- New generic per-file Mongo qualification constructors and submission continuations use `tools/deploy/validate-qualification-request.py` on the final serialized bytes, before reserving the once journal and posting those same bytes. Retain the recipe's source, counts, dependency, security and custody guards. Other recipes keep their own explicit validators; this guard does not interpret arbitrary shell or prove runtime results. Never rerun an already-submitted historical script to claim adoption.
- Guidance is manual routing, not automatic execution. Record actual helper adoption and uncovered legacy writers. A passing preparation check cannot award a pack, renew a release lease or replace Cloud/staging proof.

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

Server builds and application unit/contract/integration checks run in Cloud Build. Verify visible product journeys directly in the authorized browser against veyviz-staging and native delivery on the connected allowed phone. Controlled machine, load and private-owner-state checks use the established Cloud path. Historical local results retain their original scope.

The controller may parse JSON/YAML and scripts, check formatting and source diffs, validate names, types, substitutions and request sizes, and run offline Helm lint/template against frozen inputs. Use existing validators on the exact final consumed arguments. These preparation checks read files and produce preparation output. Application services, databases, containers, dependency installation, compilation, application unit/contract/integration tests, owner recovery and staging mutations remain outside this controller-only preparation. Record preparation separately from Cloud qualification and deployed feature proof.

### Staging rollout

1. Build affected images with Cloud Build and capture Artifact Registry digests.
2. Reuse qualified Terraform evidence for unchanged infrastructure inputs. Validate and plan against the `veyviz-staging` backend when those inputs change or an identified infrastructure check requires it. Apply only the exact authorized infrastructure change.
3. Deploy the digest-pinned chart with Helm to namespace `veyviz-staging`.
4. Do not use VM file transfer, Compose restart, local Docker push, or direct Kubernetes mutation.

### Staging verification scope

Apply the feature/final ordering above. The following broad browser checks belong to the final gate. Feature releases retain necessary infrastructure convergence, health and scoped runtime/security checks.

### Final staging verification

After each feature rollout, verify convergence and relevant runtime health, then its actual user flow, authorization failures and directly affected interfaces. Select checks using `docs/veyviz-packs/controls/ACCEPTANCE.md` and `TEST-SELECTORS.md`.

Run the full-product campaign once under Z1 after the required features are deployed. Include the existing auth-entry and protected-route oracles in that final campaign.

- `node tools/quality/runtime-slo-security-check.mjs`
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium`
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
- Apply the execution locations above. Controller preparation, Cloud application checks and deployed user-flow evidence are separate stages.
- Do not change DNS, traffic, or Secret Manager payloads unless the user explicitly asks.
- Do not run destructive Docker cleanup, backup restore, or data backfill commands unless the user explicitly asks.
- Wait for deployment convergence after Helm rollouts. If auth checks fail immediately after restart, inspect for transient Keycloak/web startup races and rerun once the stack is healthy.
- Report the exact services restarted, the URLs checked, the verification commands run, and any residual gaps.

## Done Means

- The changed feature passed its relevant Cloud Build checks and actual staging scenarios, negatives and changed interfaces.
- The intended target environment was deployed with the repo's canonical script path.
- Runtime smoke passed.
- Feature acceptance includes its scoped flow, negative cases and affected interfaces. Final Z1 acceptance includes the full auth-entry and protected-route oracles.
- Record final direct-browser failures and untested scope explicitly; historical broad tests do not replace current feature proof.
- The reply includes what changed, where it was deployed, how it was verified, and how to roll it back or redeploy narrowly.
