# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Imported context (read these first)

@AGENTS.md
@context/PROJECT.md
@context/CURRENT_TASK.md
@context/RUNBOOK.md
@context/DECISIONS.md

`AGENTS.md` is the canonical shared rules file (deployment authority, guardrails, environments). Keep changing task state in `context/`, not in `AGENTS.md`. `context/CURRENT_TASK.md` is a long rolling log — the newest entry at the top is the current focus.

## Toolchain

- Node `>=20.10.0`, `pnpm@9.12.3` (pinned via `packageManager`). This is a pnpm workspace monorepo (`apps/*`, `services/*`, `libs/*`).
- The ambient shell may have a different pnpm version. If `pnpm ...` fails with a lockfile/version mismatch, use `npx pnpm@9.12.3 ...` instead — this pattern appears throughout the task log.
- Many repo scripts are PowerShell (`release:docker:verify`, `loadtest:*`, `backup:vm`, tenant checks). Tool-level checks and gates are plain Node scripts under `tools/`.

## Common commands

Work per-package when your change is scoped — it is much faster than the whole workspace:

```bash
# Build / test / lint a single package
pnpm --filter @veyviz/api-gateway build
pnpm --filter @veyviz/api-gateway test
pnpm --filter @veyviz/web lint

# Run a single NestJS service test file (services use jest + *.spec.ts under src/)
pnpm --filter @veyviz/topology test -- --runTestsByPath src/services/occupancy.service.spec.ts --runInBand

# Whole workspace (slow)
pnpm -r run build        # or: pnpm build
pnpm -r run test         # or: pnpm test
pnpm -r run lint         # or: pnpm lint

# Web app dev server (Next.js)
pnpm dev                 # = pnpm --filter @veyviz/web dev
pnpm --filter @veyviz/web test:e2e        # Playwright

# Tooling / gate tests use node:test, not jest
node --test tools/deploy/helm-runtime-chart.test.mjs
pnpm run deploy:config:test               # bundle of deploy/tool node:test suites

# Formatting & i18n (enforced by lint-staged / pre-commit)
pnpm run format:fix
pnpm run check:i18n                        # arabic locale + no hardcoded UI strings
```

Pre-commit (husky + lint-staged) runs `check-hardcoded-ui-strings`, `eslint --max-warnings=0`, and `prettier --write` on staged TS/JS; prettier on other files. Do not bypass hooks with `--no-verify` unless a gate is provably passing and the user asked.

### Mobile (`apps/mobile`, Expo / React Native — the mobile-v2 redesign is the product app)

The product mobile app is the v2 redesign at `apps/mobile/src/redesign-v2/`, and since
2026-07-31 it is the only mobile interface — the v1 shell and `apps/mobile-next` were
deleted (DECISIONS.md MOBILE-003). `apps/mobile/src/native/` survives as a small shared
layer, not as a shell: it holds the four native video surfaces (live picture, playback
pool, alert evidence, recording) that every v2 stream plays through. Deleting that folder
removes all video from the product.

```bash
pnpm --filter @veyviz/mobile test           # node:test contract suites + tsc --noEmit
pnpm --filter @veyviz/mobile test:render    # jest render tests (jest.config.cjs, --runInBand)
pnpm --filter @veyviz/mobile test:all       # both
```

Two more gates guard the v2 design system, run from `apps/mobile`:
`node tools/checkV2Tokens.mjs` (no raw hex outside the palette) and
`node tools/checkV2Contrast.mjs` (status colours clear the contrast floor).

## Architecture

Multi-tenant CCTV/analytics platform. Tenant identity is part of the application boundary: alert, watchlist, recording, analytics, and reporting flows must stay tenant-scoped end to end (see `check:tenant-isolation:*` gates).

**Clients**

- `apps/web` — Next.js 15 app that is also the **BFF**: `app/web-api/**` routes proxy the browser to backend services; the browser never talks to services directly. Auth is OIDC/Keycloak via next-auth.
- `apps/mobile` — the product mobile app: the mobile-v2 redesign at `src/redesign-v2/` (in-app credential sign-in brokered by the API Gateway per AUTH-001, fingerprint session unlock; typed Mobile BFF contracts).

**Backend (NestJS microservices under `services/*`)**

- `api-gateway` is the single HTTP entry point and service boundary. It validates auth/scopes and fans out to domain services; it must not forward raw JWTs to owners. Domain services (`alerts`, `watchlist`, `topology`, `recordings`, `reports`, `analytics`, `lpr`, `forensics`, `operations-ledger`, `iam`, `legal`, `device-identity`, `policy-audit`, `mobile-experience`, `signaling`, `mqtt-bridge`, `live-transcoder`, `cloud-processor`, `runtime-config-controller`, `redis-publisher-*`, `integration-dispatcher`) each own their data authority.
- Services communicate over **internal RPC** (Nest TCP), not HTTP-to-HTTP. The set of allowed cross-service commands is a governed contract: it is generated into `libs/contracts/src/generated/internal-command-catalog.ts` and enforced by `pnpm run contracts:check` / `contracts:guardrails`. When you add/rename a cross-service command, regenerate the catalog (`pnpm run contracts:catalog`) and keep the RPC adapter in sync. `libs/internal-rpc` provides the execute/circuit-breaker/error primitives.

**Shared libs**

- `libs/shared` — canonical alert types, enums, DTO schemas (Zod) used by every service. Changing a DTO is a cross-service contract change.
- `libs/contracts` — generated internal command catalog + architecture inventory.
- `libs/mobile-runtime` — mobile session/BFF client logic. **No package depends on it any more**: `mobile-next` was its only consumer and was deleted (MOBILE-003), and `apps/mobile` carries its own copies under `src/services/`. Its own tests still pass, so nothing is broken — but it ships nothing. Retiring or re-adopting it is an open decision.
- `libs/data-authority`, `libs/runtime-config` — DB authority catalog and runtime config schemas.

**Data plane invariants**

- MongoDB is the durable per-service authority (each owner uses a service-prefixed database; cross-database access is denied). Redis is transient cache/streams, never the source of truth. Raw RTSP/MQTT are never exposed publicly. External device/vendor ingress is mTLS-only through the ingest edge.

## Deployment (authority is AGENTS.md)

Production is greenfield GKE project `veyviz-product`, deployed **only** through Cloud Build → immutable Artifact Registry `@sha256` digests → Terraform → Helm (`deploy/helm/veyviz-hub`, namespace `veyviz-product`). Never deploy production via VM file transfer, Compose restart, local Docker push, or direct `kubectl` mutation. Docker Compose (`docker-compose.vm.yml`) and the historical VM are local/legacy mirrors only.

Deployment guardrail scripts live under `tools/deploy/`, `tools/k8s/`, `tools/architecture/`, and `tools/security/`, surfaced as `deploy:*`, `architecture:*`, `check:tenant-isolation:*`, and `contracts:*` package scripts. `pnpm run architecture:guardrails` and `pnpm run deploy:readiness:static` are the umbrella gates.

## Working style for this repo

- The current release verdict is `NOT_READY` (see `context/CURRENT_TASK.md`); no production deployment or customer signing is authorized. Do not run live deploys, enable mobile release flags, mutate cloud resources, or push images unless the user explicitly authorizes it for the current task.
- Prefer focused package-level tests/builds over the full workspace. Record substantive changes in `context/CURRENT_TASK.md`.

## Talking To This User

The user directs the product and knows how it should behave. They do not read code
and do not want technical jargon. Every orchestrator/main-agent reply must:

- Explain in ordinary words what changed **for the product**, not what changed in the code.
  Say "the camera list now shows the real camera name instead of an internal ID",
  not "resolved `registryCameraName` in the projection layer".
- Anchor to a screen, a user action, or an outcome they can picture: the Live wall,
  the Alerts list, a phone signing in, an email that does or does not arrive.
- State plainly when something is not done, not proven, or blocked — and what it means
  in practice ("the vendor's system is sending the wrong site name, so alerts get
  rejected before they ever reach the app").
- Keep code, file paths, and command output out of the summary. Put them below, only
  if needed.

## Terminal Commands

Route every terminal/PowerShell command through `rtk` (Rust Token Killer) — it is a
token-optimised proxy that trims 60–90% of command output. Prefix commands with `rtk`
(`rtk git status`, `rtk ls`, …). A hook rewrites most commands automatically; when
writing one by hand, write the `rtk` form. Use `rtk proxy <cmd>` only when raw,
unfiltered output is genuinely needed for debugging.

## Context Budget

Watch context usage. At **60%** stop and compact before continuing — do not push a long
task deeper on a nearly-full window. If compaction cannot be triggered from here, say so
plainly and ask the user to run `/compact`, rather than continuing and losing detail.

## Response Style And Skills

`/caveman:caveman` (full) is the default response style: terse, no filler, no
pleasantries, fragments fine. Technical terms, code, commands, and error strings stay
verbatim. Drop caveman for security warnings, destructive-action confirmations, and any
place compression would create ambiguity.

Check the available skills before answering, not after. If a skill covers the task,
invoke it and follow it. Process skills (brainstorming, systematic-debugging) run before
implementation skills.

## Stop When Stuck

If the same problem is retried more than twice with no real progress — same error, same
failing test, same blocked deploy — stop. Do not keep looping. Report back in plain
words: what was tried, what keeps failing, what is needed to unblock it (a credential,
a decision, a vendor fix, a device in hand). Waiting for the user is cheaper than
burning turns.

## Which Model To Use

Bias to the smallest model that can do the job. When spawning subagents, always set
`model` explicitly.

| Model    | Use for                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `haiku`  | Small and medium tasks: file lookups, greps, renames, formatting, single-function edits, reading logs, mechanical checks              |
| `sonnet` | Default for normal coding: feature work, bug fixes, refactors, test writing, reviews                                                  |
| `opus`   | Only genuinely hard work: cross-service architecture, subtle multi-system bugs, security-sensitive design, ambiguous root-cause hunts |

Do not use `opus` because a task sounds important. Use it when the task is actually hard.

<!-- archex:mcp-guidance start -->

## Repository context via archex (MCP)

**Required, not optional:** for any question about repository architecture, where a
feature is implemented, or where a bug lives, use archex before reading files by hand.

- `scout_repo` — compact structural map
- `query_repo` — ranked code context for a question
- `analyze_repo` — module/package architecture
- `search_symbols` / `get_symbol` — exact symbol lookup
- CLI/slash form: `archex context "<query>"` or `/archex`

Pass the repository path as `repo_url`. In harnesses with on-demand tool discovery, activate the archex tools first. Treat archex output as context selection, not proof — verify with reads/tests before editing. Manual grep/read is the fallback, not the first move.

<!-- archex:mcp-guidance end -->

## Wrap Up — "wrap up", "end session", "checkpoint"

Those words mean: update `context/CURRENT_TASK.md` in place — what landed, what is still
pending, open defects and concerns, decisions the owner took — and commit it. There is no
second summary file: `CURRENT_TASK.md` is `@`-imported at the top of this file, so it is
already loaded at the start of every session. A separate `context/session-summary.md`
would not be, and would need an explicit "read this first" instruction to earn its keep.

**Never overwrite history.** When `CURRENT_TASK.md` grows past what is useful as current
state, move the settled part to the top of `context/CURRENT_TASK.archive.md` as a dated
`## YYYY-MM-DD <title>` section and update the line-range table below.

Checkpoint at every stage boundary — one workflow finishing, one gate passing — not only
when asked. A session can end without warning, and an uncommitted handoff is a lost one.

## Memory Map — Deployment History

`context/CURRENT_TASK.md` is the compressed current state and is always loaded.

Full history lives in `context/CURRENT_TASK.archive.md` — 2026-05-17 to 2026-08-03. It is **not** auto-loaded. Read only the slice that matches
the task, by line range. **Every number below was re-derived from the file on 2026-08-05**, not
shifted by arithmetic — the Aug 1–3 relocation moved them, and the pre-commit formatter then
moved them again. If a range still looks wrong, re-derive rather than trust it:
`grep -n "^## " context/CURRENT_TASK.archive.md`. Note `## 2026-07-19 HD_AI production closure`
appears **twice** (lines 1456 and 2378); the row boundary is the second one.

| Lines       | Topic                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 3–1236      | Dated entries Aug 1–Aug 3, relocated 2026-08-05 (staging provisioning + first apply, track-6 sweep + review, cost measurement, connector DNS, two-shapes decision) |
| 1237–2377   | Dated entries Jul 18–Aug 1 + full mobile-v2 session log, relocated 2026-08-01 (web simplification, cost & fit, mobile-v2 redesign)                                 |
| 2378–3117   | Mobile V1/V2, HD_AI policy, greenfield `veyviz-product` deploy, Device Identity, Mongo authority, Operations Ledger (Jul 10–19)                                    |
| 3118–3203   | Report email scheduler, recording upload URL IAM (Jul 6–8)                                                                                                         |
| 3204–4640   | Vendor readiness/evidence gates, SMTP preflight, provider canary, dashboard alert window (Jun 30)                                                                  |
| 4641–5058   | MQTT ACL convergence, VerneMQ rollout wait, device bootstrap (Jun 30)                                                                                              |
| 5059–5911   | Two-tenant data-plane/visual proofs, recordings ingest+playback, topology occupancy, external Redis publisher (Jun 29–30)                                          |
| 5912–6550   | Dashboard/analytics drilldowns, alert stats, LPR outbox, analytics Redis stream hydration (Jun 29)                                                                 |
| 6551–6975   | Alert media signed upload URL, external AI service-client proof, watchlist Mongo authority (Jun 28)                                                                |
| 6976–10247  | Redis publisher activation, Tailnet, PKI, and evidence-reference hardening (Jun 27) — largest block                                                                |
| 10248–11899 | Vendor evidence pack, return checklist, correction reports, mock canaries (Jun 26)                                                                                 |
| 11900–12167 | Vendor strict gates, service-client settings, ingest mTLS edge proof (Jun 25)                                                                                      |
| 12168–12382 | `vevyiz-tenants` tenant-isolation gate and worklist (Jun 24)                                                                                                       |
| 12383–13549 | Older: GKE migration, connector mTLS/RTSP, AI rules & scene calibration, Keycloak/tenant discovery, cost-cell profile, UAT (May)                                   |
| 13550–13559 | Runtime Config + Signaling deployment closure (Jul 10)                                                                                                             |
| 13560–13574 | Mobile v2 session — workflow run log and checkpoint-discipline incident (Jul 29). Was uncovered by this table before 2026-08-05.                                   |

Read it with `Read` plus `offset`/`limit`. Do not load the whole file.
