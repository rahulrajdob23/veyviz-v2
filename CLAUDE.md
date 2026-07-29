# Claude Context

@AGENTS.md
@context/PROJECT.md
@context/CURRENT_TASK.md
@context/RUNBOOK.md
@context/DECISIONS.md

`AGENTS.md` holds shared rules. Changing task state lives in `context/`, not `AGENTS.md`.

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

For architecture, ownership, dependency, or "where is X" questions, use the archex MCP tools before reading files by hand:

- `scout_repo` — compact structural map
- `query_repo` — ranked code context for a question
- `analyze_repo` — module/package architecture
- `search_symbols` / `get_symbol` — exact symbol lookup
Pass the repository path as `repo_url`. In harnesses with on-demand tool discovery, activate the archex tools first. Treat archex output as context selection, not proof — verify with reads/tests before editing.
<!-- archex:mcp-guidance end -->

**Required, not optional:** for any question about repository architecture, where a
feature is implemented, or where a bug lives, run `archex context "<query>"` or the
`archex_*` MCP tools (or `/archex`) to locate symbols and dependencies _before_ opening
files by hand. Manual grep/read is the fallback, not the first move.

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

Full history lives in `context/CURRENT_TASK.archive.md` — 355 dated entries,
2026-05-17 to 2026-07-19. It is **not** auto-loaded. Read only the slice that matches
the task, by line range:

| Lines       | Topic                                                                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 3–742       | Mobile V1/V2, HD_AI policy, greenfield `veyviz-product` deploy, Device Identity, Mongo authority, Operations Ledger (Jul 10–19)  |
| 743–828     | Report email scheduler, recording upload URL IAM (Jul 6–8)                                                                       |
| 829–2265    | Vendor readiness/evidence gates, SMTP preflight, provider canary, dashboard alert window (Jun 30)                                |
| 2266–2683   | MQTT ACL convergence, VerneMQ rollout wait, device bootstrap (Jun 30)                                                            |
| 2684–3520   | Two-tenant data-plane/visual proofs, recordings ingest+playback, topology occupancy, external Redis publisher (Jun 29–30)        |
| 3521–4175   | Dashboard/analytics drilldowns, alert stats, LPR outbox, analytics Redis stream hydration (Jun 29)                               |
| 4176–4600   | Alert media signed upload URL, external AI service-client proof, watchlist Mongo authority (Jun 28)                              |
| 4601–7872   | Redis publisher activation, Tailnet, PKI, and evidence-reference hardening (Jun 27) — largest block                              |
| 7873–9524   | Vendor evidence pack, return checklist, correction reports, mock canaries (Jun 26)                                               |
| 9525–9792   | Vendor strict gates, service-client settings, ingest mTLS edge proof (Jun 25)                                                    |
| 9793–10007  | `vevyiz-tenants` tenant-isolation gate and worklist (Jun 24)                                                                     |
| 10008–11174 | Older: GKE migration, connector mTLS/RTSP, AI rules & scene calibration, Keycloak/tenant discovery, cost-cell profile, UAT (May) |
| 11175–11183 | Runtime Config + Signaling deployment closure (Jul 10)                                                                           |

Read it with `Read` plus `offset`/`limit`. Do not load the whole file.
