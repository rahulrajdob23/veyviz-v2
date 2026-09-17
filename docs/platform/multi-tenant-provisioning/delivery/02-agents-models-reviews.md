# 02 — Agent Roster: Models, Effort, and the Two-Reviewer Protocol

Two engines are available and both are used deliberately:

- **Claude** (haiku / sonnet / opus) via the repo's agent tooling and workflows.
- **Codex `gpt-5.6-sol`** ("Codex sol") via `codex exec` — connected and proven in this
  repo's history for both implementation and review (its reviews repeatedly caught what
  green gates missed; its read-only sandbox caveat is recorded below).

## Standing model rules (from the repo's own operating history)

- Bias to the smallest model that does the job; **set the model explicitly on every
  agent, always**. Cap concurrent fan-out at ~5 — six has hit rate limits here.
- **Sonnet gets one file (or one tightly scoped module) per agent.** A whole-area
  brief (20+ findings, 40 KB context) has blown Sonnet's window in this repo more than
  once; Opus is the fallback when an agent must hold cross-service context.
- Structured-output retries have killed Sonnet lanes before (`StructuredOutput retry
  cap`); anything requiring large structured returns runs on Opus.
- Reviews never run as an afterthought in the same session as the implementation —
  every unreviewed track in this repo's history shipped a defect the reviewer later
  caught. Reviews are separate agents with adversarial briefs.

## Codex sol — invocation patterns

```powershell
# REVIEW (read-only; the mode with the strongest track record here)
codex exec --sandbox read-only -m gpt-5.6-sol -c model_reasoning_effort=xhigh `
  "Review the diff between origin/integration/mtp and HEAD in this worktree against
   docs/platform/multi-tenant-provisioning/pack-<NN>*.md and
   delivery/03-working-rules-from-the-fights.md. Verdict: approve | changes-required,
   findings ranked, each with file:line and a concrete failure scenario."

# IMPLEMENTATION (only inside the lane's own worktree, workspace-write)
codex exec --sandbox workspace-write -m gpt-5.6-sol -c model_reasoning_effort=high `
  "Implement WI-<n> of pack-<NN> exactly as specified. Owned paths: <lane paths>.
   Do not touch any file outside them. Run <lane gate bundle> before finishing."
```

Caveats that are facts, not opinions: under `--sandbox read-only` Codex **cannot run
jest**, so its review findings are source-reasoning — the lane must confirm each
finding with a test before acting or rejecting. Codex implementation runs get the same
one-writer-per-worktree rule as everyone else.

## Per-lane roster (model + effort, implementers and reviewers)

Effort levels: high for real engineering, xhigh only where the history shows subtlety
kills (security boundaries, cross-service state, migrations). Mechanical work goes to
haiku at low/medium.

| Lane | Implementers | Claude reviewer | Codex sol reviewer |
| --- | --- | --- | --- |
| L0 Contracts steward | **opus high** (single agent, serialized; never parallel) | opus **xhigh** (contract changes are cross-service by definition) | sol xhigh, read-only |
| L1 Tenancy | opus high for aggregate/saga/state-machine; sonnet high (one module per agent) for CRUD, projections, tests; haiku medium for scaffolding/registration checklist mechanics | opus xhigh on saga + catalog switchovers; opus high elsewhere | sol xhigh |
| L2 Identity & IAM | **opus xhigh for the C7/C8 IAM write-path fixes and the Keycloak provisioner** (auth = security-sensitive by the repo's own model table); sonnet high for invitation CRUD/templates | opus xhigh | sol xhigh (this lane ships nothing on a single review) |
| L3 Web portal + checklist | sonnet high, one screen per agent; haiku medium for i18n key plumbing | opus high + a dedicated design-review pass against the v2 design gates | sol high |
| L4 AI enablement | opus high for the layer-4 ingest checkpoint + revocation push; sonnet high for aggregate CRUD/UI wiring | opus xhigh on the checkpoint and cache invalidation | sol xhigh |
| L5 Redis publisher | **sol high implementation is a good fit here** (self-contained, precisely specified WIs) with sonnet high for specs/tests; opus high for the consumer-group migration | opus xhigh on WI-1/WI-2 (data-loss surface) | sol xhigh |
| L6 Connector & intake | opus high (cross-repo, hardware realities); sonnet high for topology floor-map/intake endpoints | opus xhigh on the enrolment chain | sol xhigh |
| L7 Integration layer | sonnet high per adapter (payment, email, WhatsApp, webhook); opus high for the provider abstraction + webhook idempotency core | opus xhigh on payment webhook handling (money) | sol xhigh on payment paths |
| L8 Signup | sonnet high per screen/step; opus high for capacity+margin guards | opus high | sol high |
| L9 Mobile | sonnet high (three known defects are scoped and small); render/contract suites per the mobile how-to-run block | opus high | sol high |
| L10 Certification | opus high for gate retargeting (string-gates fail open — history); sonnet high for drill scripts | opus xhigh on every gate rule change ("a gate that cannot fail is worse than none") | sol xhigh |

## If the orchestrator session runs Fable 5

Running the driving session on Fable 5 (the tier above Opus) is a good fit: the
orchestrator's own work is exactly where the strongest model pays — gate audits, merge
decisions, cross-lane judgment, and the Claude side of the adversarial review. Two
adjustments when that is the case: (1) the **xhigh Claude-review slots** in the roster
(L0, L2, L4 checkpoint, L5 data-loss WIs, L7 money paths, L10 gate rules) run on the
session model itself instead of a spawned opus agent; (2) subagent assignments in the
table are unchanged — implementers stay on the listed models with the model set
explicitly, as always. The Codex sol review stays regardless: the pairing exists
because the two engines have different blind spots, and disagreements are settled by
evidence, not by which model is bigger. Practical note: a heavier session model burns
plan usage faster, so expect more checkpoint-and-resume cycles — the workflow is built
for that.

## The review protocol (every PR, no exceptions)

1. **Self-verification** by the implementer: lane gate bundle + the pack's own
   verification section, results pasted into the PR.
2. **Claude adversarial review** (model per table): brief is "refute, don't confirm" —
   named checks: diff confined to owned paths; every failure path distinguishable from
   an empty result (RCA class 2); no gate weakened without a same-PR rule update (class
   3); no new module-scope heavy client (class 1); no config surface that changes
   nothing (class 4); `notImplemented` list demanded from the implementer and verified.
3. **Codex sol review** (xhigh where the table says so). Disagreements between the two
   reviewers are resolved by **evidence** (a test or a measurement), never by rank —
   this repo's history includes both reviewers being right and both being stale.
4. Findings loop back to the implementer; both reviewers re-approve deltas. A finding
   "fixed" without a test pinning it is not fixed.
5. Reports are durable artifacts: reviewer output is saved under `logs/` (force-added)
   or in the PR body **before** the session ends. The task log records three separate
   occasions where review output died with a session.

## Workflow-run shape (for agent-orchestrated lanes)

Per lane, per pack work-item batch: `implement (N file-disjoint agents) -> verify
(gates) -> review (2, parallel) -> fix -> re-review deltas`, with per-agent reports
written to disk as they finish. Keep runs small (≤ 8–10 agents); the recorded failure
mode of big runs here is the session dying with 20 agents' work on disk and zero
reports. Every run ends with a commit and a `context/CURRENT_TASK.md` stage entry —
that is what makes a killed session a resumable one instead of a forensic one.
