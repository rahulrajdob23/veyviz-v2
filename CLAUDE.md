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

**`veyviz-staging` is the only environment. There is no production. Do not use the word.**

Deployed **only** through Cloud Build → immutable Artifact Registry `@sha256` digests → Terraform → Helm (`deploy/helm/veyviz-hub`, namespace `veyviz-staging`). Never deploy via VM file transfer, Compose restart, local Docker push, or direct `kubectl` mutation. Docker Compose (`docker-compose.vm.yml`) and the historical VM are local/legacy mirrors only.

`veyviz-product` is a config file that has never been deployed to anything — no cluster, no service, no data, and the operator credential cannot even list the project. Name it **only** when a change to a genuinely shared file alters its rendered output, and then call it a rendered-output diff, never an environment.

Deployment guardrail scripts live under `tools/deploy/`, `tools/k8s/`, `tools/architecture/`, and `tools/security/`, surfaced as `deploy:*`, `architecture:*`, `check:tenant-isolation:*`, and `contracts:*` package scripts. `pnpm run architecture:guardrails` and `pnpm run deploy:readiness:static` are the umbrella gates.

## Working style for this repo

- **The owner has standing authorisation for `veyviz-staging`: build it, tear it down, rebuild it, deploy to it. Do not ask again, do not re-request per task, do not treat a recorded past refusal as current state.** Test the thing before reporting it blocked — permissions are `bypassPermissions` globally, and "the classifier refused it" was carried in this log for days after it stopped being true.
- Customer signing and any mobile store release remain unauthorised. That is the only standing hold.
- Do not raise cost unless the owner asks about cost. It is not a reason to pause work.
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

Full history lives in `context/CURRENT_TASK.archive.md` — 2026-05-17 to 2026-08-12. It is **not** auto-loaded. Read only the slice that matches
the task, by line range. **Every number below was re-derived from the file on 2026-08-12 (fifth
trim).** That trim prepended 1,475 lines, so every pre-existing row shifted by exactly that much; the
shift was **measured, not assumed** — the previous top-of-archive heading moved from line 3 to line
1478, and the last row now ends at 23,550, which is the file's last line. The move itself was proven
with `cmp`: archive lines 3–1477 are byte-identical to the block removed from `CURRENT_TASK.md`,
which went from 2,061 lines / 151,180 chars (**over** the 150,000-char auto-load limit, so the file
was being silently dropped from every session's context) to 586 lines / 41,901 chars.

**Seventh trim, 2026-08-13 (session 14).** Session 11 moved to the top of the archive. Every
pre-existing row therefore shifted by exactly **1001**, and the shift was **measured, not assumed**,
on three independent landmarks that all conserve: the previous top-of-archive heading moved from
line 3 to line **1004**; the last row now ends at **24,923**, which is the file's last line
(23,922 + 1001); and the duplicated `## 2026-07-19 HD_AI production closure` heading re-measured at
**12806 and 13728** — the previous 11805 and 12727 plus exactly 1001. The move itself was proven
with `cmp`: archive lines 3–1001 are byte-identical to the block removed from `CURRENT_TASK.md`,
which went from 1,816 lines / 133,599 chars to 817 lines / 58,186 chars. If a range still looks
wrong, re-derive rather than trust it: `grep -n "^## " context/CURRENT_TASK.archive.md`. The row
boundary is the **second** HD_AI heading.

The sixth trim (2026-08-12, session 12) moved sessions 9 and 10 and shifted every then-existing row
by 372, taking the log from 1,629 lines / 121,112 chars to 1,257 lines / 93,532 chars.

**Ninth trim, 2026-08-13 (session 17, mid-session).** Sessions 15 and 16 moved to the top of the
archive. Every pre-existing row therefore shifted by exactly **768**, and the shift was **measured, not
assumed**: the moved block is 766 lines, it is byte-identical at archive lines **3–768** (compared
programmatically after the write, not trusted), and the previous top-of-archive heading moved from line
**1 to line 769**. The last row now ends at **26,256**, which is the archive's last line — the file has
26,257 newline-split elements because of its trailing newline, and that off-by-one held before this trim
too (25,488 against 25,489), so it is the file's shape rather than an error. `CURRENT_TASK.md` went from
1,802 lines / **132,729 chars — already past the 120k trim line** — to 1,036 lines / 76,270 chars. The
trim ran mid-session, immediately after the checkpoint that crossed the line, rather than being deferred
to the end.

**Eighth trim, 2026-08-13 (session 17).** Sessions 12 and 14 moved to the top of the archive. Every
pre-existing row therefore shifted by exactly **565**, and the shift was **measured, not assumed**: the
moved block is 563 lines, it is byte-identical at archive lines **3–565** (compared programmatically
after the write, not trusted), the previous top-of-archive heading moved from line **1 to line 566**,
and the last row now ends at **25,488**, which is the archive's exact line count (24,923 + 565). All
three landmarks conserve. `CURRENT_TASK.md` went from 1,624 lines / 119,422 chars to 1,060 lines /
77,946 chars — the trim ran BEFORE this session's entry was written, because appending first would
have crossed the 120k line with the file already loaded.

**Twelfth trim, 2026-08-18 (session 21).** The four oldest entries — the three session-19 review
entries and the session-18 opening checkpoint — moved to the top of the archive. Every pre-existing row
shifted by exactly **537**, and the shift was **measured, not assumed**: the moved block is 535 lines, it
is **byte-identical at archive lines 3–537** (compared programmatically after the write — the placed
lines were read back out of the file and `Buffer.compare`d against the pre-trim block, returning 0), the
previous top-of-archive heading moved from line **1 to 538** (read back with `sed -n '538p'`, not
computed), and the last row now ends at **27,931**, which is the archive's exact `wc -l`. All three
landmarks conserve, and a blanket shift is correct here — nothing was inserted into the archive body this
session. `CURRENT_TASK.md` went from 1,563 lines / **120,603 bytes — already past the 120k trim line** —
to 1,028 lines / **79,901 bytes**, and the trim ran BEFORE this session's entry was written.
**Counting note worth carrying:** `wc -c` and a JS string length disagree on this file by ~400 (em-dashes
and arrows are multi-byte in UTF-8). Every figure in this paragraph is `wc -c` bytes. A trim measured in
one unit and reported in the other is how a file crosses the limit while looking safe.

**Eleventh trim, 2026-08-14 (session 20).** The three session-17 entries — the DEPLOYED entry, the
suspension-merged entry and the two-merges/Firebase/reproducibility-audit entry — moved to the top of
the archive. Every pre-existing row shifted by exactly **468**, and the shift was **measured, not
assumed**: the moved block is 466 lines, it is **byte-identical at archive lines 3–468** (compared
programmatically after the write, with the trailing newline normalised — `cmp` reported EOF on the
466-line block after byte 33,250 with no differing byte before it), the previous top-of-archive heading
moved from line **1 to 469**, the previous first content heading from **3 to 471**, and the last row now
ends at **27,394**, which is the archive's exact `wc -l`. All four landmarks conserve. Unlike the tenth
trim, a blanket shift IS correct here — nothing was inserted into the archive body this session.
`CURRENT_TASK.md` went from 1,636 lines / **121,798 chars — already past the 120k trim line** — to
1,171 lines / **88,056 chars**, and the trim ran BEFORE this session's entry was written.

**Tenth trim, 2026-08-14 (session 18).** The three oldest session-17 entries moved to the top of the
archive. **This trim is the first where a blanket shift would have been WRONG, and the map says so
rather than hiding it.** The same session's stale-note purge had already inserted `SUPERSEDED` banners
_into the archive itself_, so the rows below those insertion points moved further than the rows above
them. The shift is therefore **piecewise, derived from the actual diff hunks** rather than assumed:
**+632** for archive lines up to 12,809, **+640** for 12,810–13,254, **+662** for 13,255–13,334, and
**+670** from 13,335 on. 632 of that is the relocated block (630 lines plus a 2-line heading); the
remaining 38 are the purge's own banners.

Every landmark conserves and each was read back out of the file, not computed and trusted: the previous
top-of-archive heading moved from line **1 to 633**; the previous first content heading from **3 to
635**; the session-11 heading from 1,336 to **1,968**; and the last row now ends at **26,926**, against
a file of 26,927 newline-split elements — the same trailing-newline off-by-one this table has carried
through the last three trims, so it is the file's shape rather than an error. The moved block was proven
**byte-identical at archive lines 3–632** by comparing it against the pre-trim file after the write.
`CURRENT_TASK.md` went from 1,501 lines / **112,354 chars** to 871 lines / **63,897 chars**, and the trim
ran BEFORE this session's entry was written — at 112k, appending first would have crossed the 120k line
with the file already loaded.

**Fifteenth trim, 2026-08-26 (session 30).** The two session-21 entries moved to the top of the
archive. Every pre-existing row therefore shifted by exactly **131**, and the shift was **measured, not
assumed**: the moved block is 129 lines, it is **byte-identical at archive lines 3–131** (read back out
of the file after the write and compared element by element, not trusted), the previous top-of-archive
heading moved from line **1 to 132** (read back with an index, not computed), and the archive's line
count moved 28,498 → **28,629**, which is exactly the shift. All three landmarks conserve, and a blanket
shift is correct — nothing was inserted into the archive body this session. `CURRENT_TASK.md` went from
1,591 lines / **119,151 bytes — 849 bytes under the 120k line, which the next entry would have crossed** —
to 1,462 lines / **109,963 bytes**. The trim ran immediately after this session's entry was committed
rather than being deferred, because 849 bytes of headroom is no headroom. All figures are `wc -c` bytes;
`wc -c` and a JS string length still disagree on this file by ~400 (multi-byte em-dashes and arrows).

**Fourteenth trim, 2026-08-26 (session 29).** The two session-20 deploy entries (Deploy A and
Deploy B) moved to the top of the archive. Every pre-existing row therefore shifted by exactly
**216**, and the shift was **measured, not assumed**: the moved block is 214 lines, it is
**byte-identical at archive lines 3–216** (read back out of the file after the write and
`Buffer.compare`d against the pre-trim block, returning 0), the previous top-of-archive heading
moved from line **1 to 217**, and the last row now ends at **28,498**, which is the archive's exact
`wc -l`. All three landmarks conserve, and a blanket shift is correct — nothing was inserted into
the archive body this session. `CURRENT_TASK.md` went from 1,566 lines / **119,847 bytes — 153
bytes under the 120k trim line, which one entry would have crossed** — to 1,352 lines / 102,085
bytes, and the trim ran BEFORE this session's entry was written. All figures are `wc -c` bytes.

| Lines       | Topic                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3–131       | ZM-v3.5 session 21 (2026-08-18), relocated 2026-08-26 (fifteenth trim): the revision-20/21 landing entry (a customer's own email finding their workspace, the suspended one correctly not offered, and the deep-purge machinery deliberately unreachable because its two-person rule could be satisfied by one person) and the first-customer-ever-to-finish entry (manga ACTIVE, the verifier that had been wired to nothing, and the parity refusal that ate three deploy attempts).                                                                                                                                                                                                                                    |
| 134–347     | ZM-v3.5 session 20 both deploy entries (2026-08-15 and 2026-08-17), relocated 2026-08-26 (fourteenth trim): Deploy A (the operator realm created and invitation mailed, the mail gate refusing a genuinely broken credential, the write-only secret-version footgun) and Deploy B (the three staff-path walls the owner hit — operator discovery, the inverse-fence 403 that was not the legal gate, and the legal-exemption's second-order effect — plus LEGAL-001 and the case-fold trapdoor).                                                                                                                                                                                                                          |
| 350–695     | ZM-v3.5 session 19 and 20 (2026-08-14), relocated 2026-08-21 (thirteenth trim): the owner loop-breaker that measured four independent reasons the staff-realm job could not run against revision 14 (live relay answering 235 to one username and 535 to the other on the same password), and the three session-19 entries — the operator-grant round that asked the running module the same three questions a real request asks, the SMTP re-review that found the gate proving _a_ credential authenticates rather than _the_ credential the pod will use, and the round-2 landing on the mail gate and the payment adapter.                                                                                            |
| 701–1235    | ZM-v3.5 sessions 18 and 19 (2026-08-14), relocated 2026-08-18 (twelfth trim): the correction-and-hub-verdict entry (trunk's deploy gate read RED through a pipe when it was GREEN, and the three independent reasons the billing workload would have rolled the cell back), the round-1-continued entry (the payment adapter whose cryptography is sound and whose business wiring could not price a single plan), the round-1 review entry (the mail gate that would itself have passed on a broken credential), and the session-18 opening checkpoint (two of three mail senders signing in to the relay with the sending address, the first operator unable to suspend anyone, and no customer on staging to suspend). |
| 1238–1703   | ZM-v3.5 session 17 (2026-08-13/14), relocated 2026-08-14 (eleventh trim): the DEPLOYED entry (revision 14, three deploy attempts, the `IN_USE_ADDRESSES` limit=4 Foundation failure the audit predicted that morning, 31/31 Deployments ready, all three post-deploy checks passing), the suspension-merged entry (the wire defect where the gateway built `tenant_suspended` and its own problem filter dropped it, and the machine-exemption ordering proof), and the two-merges/Firebase-consolidation/reproducibility-audit entry.                                                                                                                                                                                    |
| 1706–2335   | ZM-v3.5 session 17 (2026-08-13), relocated 2026-08-14 (tenth trim): the three oldest session-17 entries — the round-results entry where the operator-realm lane overrode my fix and was right and the billing service was found colliding with a service that already existed, the lanes-landing entry where suspension's live-video fix never reached the wire, and the opening checkpoint where four of the owner's six briefed items were measured already closed on trunk.                                                                                                                                                                                                                                            |
| 2338–3103   | ZM-v3.5 sessions 15 and 16 (2026-08-13), relocated 2026-08-13 (ninth trim): the deploy that opened the Keycloak admin door and proved the workload-liveness gate in both directions on real workloads, the tailscale chart/image drift nothing in the repo ever compared, the seven-lane merge train, and the merge that found the console had no sentence for 14 of the 86 reasons a customer can be stuck.                                                                                                                                                                                                                                                                                                              |
| 3106–3668   | ZM-v3.5 sessions 12 and 14 (2026-08-12 / 2026-08-13), relocated 2026-08-13 (eighth trim): the GitHub-source build that ended the 15 MB upload (T4-6), the Artifact Registry cleanup policy that was deleting the deploy's own images (T4-7), the hardcoded `14` in the Mongo authority proof that took the cell down and the rollback that buried it under deleted images, `-DisableAtomicRollback`, and the three `changes-required` reviews.                                                                                                                                                                                                                                                                            |
| 3671–4671   | ZM-v3.5 session 11 (2026-08-12), relocated 2026-08-13 (seventh trim): the owner approving the pricing rate card and pointing the ingest DNS, the entitlement lane through four rounds to merge, the plan catalogue and invoice arithmetic merges, the operator-realm bootstrap from `block` to merged, and the fifty-minute deploy attempts that measured this host cannot upload 15 MB to GCS.                                                                                                                                                                                                                                                                                                                           |
| 4672–5043   | ZM-v3.4 sessions 9 and 10 (2026-08-12), relocated 2026-08-12 (sixth trim): the guard-lane closure under GUARD-001, the four merges that made a customer creatable and emailable, the entitlement lane's cross-tenant read and its capability-secret closure, the finding that there is no per-service identity on the internal seam anywhere, and the first proof that the machine ingress door is live and enforcing mTLS.                                                                                                                                                                                                                                                                                               |
| 5044–6518   | ZM-v3.4 sessions 6, 7 and 8 (2026-08-12), relocated 2026-08-12 (fifth trim): the invitation-lane merge, the first non-destructive Terraform apply and the `IN_USE_ADDRESSES` quota of four, catalog gate rounds 7–10, the five killed reviews traced to our own foreground launcher timeout, the materializer hook-ordering fix, and the session-6 measurement that the 34-destroy plan was an artifact of the phase that produced it.                                                                                                                                                                                                                                                                                    |
| 6519–7437   | ZM-v3.3 sessions 4 and 5 (2026-08-11), relocated 2026-08-12 (fourth trim): the finished P0 merge train and all four slot merges, the catalog lane's rebase regression, the P2 premise measured false, the owner-actions objection and the five-item re-test, and the live measurement that staging is up and serving.                                                                                                                                                                                                                                                                                                                                                                                                     |
| 7438–8135   | ZM-v3.1 sessions 2 and 3 (2026-08-11), relocated 2026-08-12 (third trim): the four lane verdicts and the round-by-round severity fall, both P1 designs, the three fixes proven by tests that could not fail, the review that reported success and did nothing, and the l1-deploy-iam-wiring merge.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 8136–9207   | Dated entries Aug 10–Aug 11, relocated 2026-08-11 (second trim): the first P0 merge train (slots 1–2), the ZM-v3.1 startup + docs merge, the forwarding-rule counting proof, and the five Aug-10 entries (826e37cb verification, the delivery-docs correction, the teardown directive, the three `changes-required` lanes, operator console).                                                                                                                                                                                                                                                                                                                                                                             |
| 9208–15022  | Dated entries Aug 9–Aug 10, relocated 2026-08-11 (the address/quota hunt, five lane reviews, merge train, billing measurement, packs A–G, staging teardown+rebuild). **Three entries here carry a `SUPERSEDED 2026-08-11` banner** — their address arithmetic is disproven; the bodies are kept verbatim as the record of the investigation.                                                                                                                                                                                                                                                                                                                                                                              |
| 15023–16294 | Dated entries Aug 1–Aug 3, relocated 2026-08-05 (staging provisioning + first apply, track-6 sweep + review, cost measurement, connector DNS, two-shapes decision)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 16295–17435 | Dated entries Jul 18–Aug 1 + full mobile-v2 session log, relocated 2026-08-01 (web simplification, cost & fit, mobile-v2 redesign)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 17436–18175 | Mobile V1/V2, HD_AI policy, greenfield `veyviz-product` deploy, Device Identity, Mongo authority, Operations Ledger (Jul 10–19)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 18176–18261 | Report email scheduler, recording upload URL IAM (Jul 6–8)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 18262–19698 | Vendor readiness/evidence gates, SMTP preflight, provider canary, dashboard alert window (Jun 30)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 19699–20116 | MQTT ACL convergence, VerneMQ rollout wait, device bootstrap (Jun 30)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 20117–20969 | Two-tenant data-plane/visual proofs, recordings ingest+playback, topology occupancy, external Redis publisher (Jun 29–30)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 20970–21608 | Dashboard/analytics drilldowns, alert stats, LPR outbox, analytics Redis stream hydration (Jun 29)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 21609–22033 | Alert media signed upload URL, external AI service-client proof, watchlist Mongo authority (Jun 28)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 22034–25305 | Redis publisher activation, Tailnet, PKI, and evidence-reference hardening (Jun 27) — largest block                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 25306–26957 | Vendor evidence pack, return checklist, correction reports, mock canaries (Jun 26)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 26958–27225 | Vendor strict gates, service-client settings, ingest mTLS edge proof (Jun 25)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 27226–27440 | `vevyiz-tenants` tenant-isolation gate and worklist (Jun 24)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 27441–28607 | Older: GKE migration, connector mTLS/RTSP, AI rules & scene calibration, Keycloak/tenant discovery, cost-cell profile, UAT (May)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 28608–28617 | Runtime Config + Signaling deployment closure (Jul 10)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 28618–28629 | Mobile v2 session — workflow run log and checkpoint-discipline incident (Jul 29). Ends at the last line of the file (27,931).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Read it with `Read` plus `offset`/`limit`. Do not load the whole file.
