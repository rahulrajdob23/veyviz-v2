# VIP1 — Repo Reconciliation (written 2026-08-26, against trunk `9b4157cf`)

The two source documents in this directory —
`Veyviz_Intelligence_Architecture_and_Execution_Packs.md` (the architecture, packs, and
50-scenario matrix) and `Veyviz_Intelligence_Exact_Agent_Prompts.md` (the 16 lane prompts) —
are the owner-approved program plan. This file binds them to the repository as it actually
stands today. **Where this file and a source document disagree, this file wins. Where
`context/DECISIONS.md` or `AGENTS.md` disagree with anything, they win over everything.**

Every fact below marked _measured_ was derived from the repo on 2026-08-26, not assumed.
Re-derive anything that matters before acting on it — this file will go stale the way every
planning file here eventually has.

---

## 1. Baseline and branch strategy

- _Measured:_ local and `origin/integration/mtp` are both at `9b4157cf`, which is exactly the
  planning baseline SHA the source docs recorded. Still: `git fetch origin` and re-record the
  actual tip at execution start, per the source plan's own rule.
- Program integration branch: `mtp/vip1-integration`, created from the actual
  `origin/integration/mtp` tip. **All implementation lands there through the merge train.
  Never commit implementation directly to `integration/mtp`.**
- Lane branches and worktrees exactly as the source plan names them
  (`mtp/vip1-contracts` … `mtp/vip1-certification`). One worktree per lane, **short paths**
  — `E:\vw\<lane>` — because long paths have broken CMake, the scratchpad
  (`Filename too long` on a chart tarball), and tar operations here before.
- **Merging back to `integration/mtp`:** at phase boundaries, once the full integration gate
  battery is green on `mtp/vip1-integration`, with every new surface dark (flags off, no
  capability pack sells it) until Pack 11 certification. This keeps trunk releasable, keeps
  each trunk merge reviewable, and avoids a monster end-of-program merge. Program docs and
  `context/CURRENT_TASK.md` checkpoints MAY commit directly to `integration/mtp` (docs-only),
  which is this repo's standing practice.
- Trunk freeze still applies during any deploy (DEPLOY-002): a commit between Builds and
  Runtime phases forces a full rebuild.

## 2. Salvage inventory — the source plan names one branch; there are more

The source plan says to inspect `mtp/pack14-phase-d-rules` commit by commit. Correct but
incomplete. _Measured 2026-08-26_ (`git branch --no-merged integration/mtp`):

**Already MERGED to trunk (do not salvage, they are the baseline):**
`mtp/pack14-phase-b-topology` (drawings/projections/seeding), `mtp/d15-modules-schema`,
`mtp/console-plan-features`, `mtp/camera-status-threshold`, `mtp/incremental-builds`.

**NOT merged, directly in VIP1's blast radius — Pack 00 must salvage-map each:**

| branch                                                                                                                                      | what it holds                                                                                                                                                                                | VIP1 lane it feeds                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `mtp/pack14-phase-d-rules` (`71661f62`)                                                                                                     | rule-engine→notification wire, durable suppression windows (occurrence-time keyed), critical-cannot-be-suppressed, WhatsApp slot-language fixes. 232 tests, 10+ mutations RED.               | Analytics (Pack 03) + Alerts (02D)                       |
| `mtp/pack14-phase-c-ingest` (**diverged**: local `8722597f`, origin `ab0aa24a`, plus `backup/pack14-phase-c-wip`)                           | measurement ingest door; `isFrameNewerThanState` (counter-epoch/restart correctness, 44 mutations RED); the dual-boolean analytics-flags defect ADR                                          | Analytics (02C)                                          |
| `mtp/wi8-hub-side` (`bf3e8741`)                                                                                                             | connector modernization, provider-facing hub side                                                                                                                                            | Topology (02B provider outbox)                           |
| `mtp/razorpay-adapter` + `mtp/razorpay-adapter-r2`                                                                                          | payment adapters — **7 HIGH money defects open** (double mandate on raced retry, second charge discarded as duplicate, dunning tie). Owner put the provider paste ON HOLD until these close. | Commerce (02A/09) — the defect list IS the S30 test plan |
| `mtp/suspension-stops-outbound`, `mtp/delivery-diagnosability`, `mtp/delivery-provider-callbacks`, `backup/delivery-callbacks-wip`          | delivery/suspension odds and ends, possibly superseded by later merges                                                                                                                       | Alerts                                                   |
| `mtp/synthetic-camera`, `mtp/chain-proof-harness`, `mtp/salvage-zone-otherssession`, `mtp/trunk-red-gates`, `mtp/provisioned-tenant-access` | harnesses/fix scraps                                                                                                                                                                         | Certification / drop                                     |
| ~15 old `mtp/l*` lane branches                                                                                                              | superseded by squashed merges; expect verdict "drop", but say so per branch                                                                                                                  | —                                                        |

The valuable part of the phase-C/D branches is often the **defect knowledge and mutation-proven
tests**, not the code — the new observation/rule contracts replace their shapes. "Keep test
idea only" is a first-class salvage verdict; use it.

## 3. Corrections and confirmations of the source plan against the tree

- _Measured:_ `services/tenancy/` and `services/integration-hub/` both exist — the Commerce
  lane's ownership list is valid as written. Gateway routes live at
  `services/api-gateway/src/api/<domain>/` — the per-lane route-directory ownership works.
  `docs/adr/ADR-009-drawing-measurement-v2-contract-lock.md`, the three
  `research-2026-08-22-*` docs, and `pack-14-…md` all exist at the paths the prompts name.
- **Two rule systems exist today and the OLD one is the live one.** The old `ai-rule-criteria`
  path has a working Experimental screen (`apps/web/components/drawing/VideoCanvasOverlay.tsx`
  ~line 3477) and is switched ON in deployed config; the pack-14 engine is dark three separate
  ways. The V1 deletion target (owner decisions 1–3) is the OLD system, and deletion happens
  only after the new path is proven on staging. Candidate old-surface gateway dirs to
  inventory: `api/features/`, `api/polygons/`, `api/alert-types/` (inventory, don't assume).
- **A live data defect is part of Pack 02D's scope, not just schema work:** the deployed
  alert-type seeds carry `ai_rule_dwell_threshold {low:0, medium:60, high:300}` — seconds, in
  a field whose own schema caps at 100 — and the same three-number field holds seconds, people,
  and percent across types; `alert-types.service.ts` multiplies any value ≤1 by 100, so an
  occupancy of 1 grades `high`. Removing mixed-unit thresholds therefore needs a **data
  migration for the staging cell**, and camera-offline currently uses those thresholds as its
  real trigger policy — that consumer must move to a severity profile, not be orphaned.
- **"The older production product is separate"** (source plan) refers to the legacy product
  outside this repo. Inside this repo the standing rule is absolute: `veyviz-staging` is the
  only environment, and the word "production" never describes anything here. Every "no
  production changes" clause in the 16 prompts is satisfied by construction; reports must not
  use the word.
- **Schema evolution during the merge train stays additive-then-require.** Adding required
  fields to a shared `.strict()` schema broke role bootstrap in BOTH directions across a
  rolling deploy once (session 24, F3). The owner's no-V1-compatibility ruling licenses
  deleting the old ai-rule-criteria surface **after** the replacement is proven — it does not
  license breaking shared schemas mid-train.
- `libs/mobile-runtime` has no consumers (MOBILE-003); it is not part of this program.

## 4. Owner decisions already on file that bind the program

The source plan's 20 locked decisions are consistent with these; where a lane needs the
detail, the detail is in `context/DECISIONS.md`:

- **LEDGER-001** — the Operations Ledger rule engine is DISCARDED and the feature is stale
  pending revamp. Pack 03's "Operations Ledger events" means _keep emitting the existing audit
  intake events_; **no lane may extend, fix, or build on the ledger's own rule engine**, and
  no capability pack may declare `operationsLedger`.
- **NOTIFY-001** — ONE WhatsApp template, five slots (site / alert type / camera / location /
  time). A digest or any message those five slots cannot carry needs a second owner-approved
  template (procurement, not code). Severity routes eligibility; the template never routes.
- **RETENTION-001 (scope-corrected)** — volume and retention numbers follow the CELL'S
  MEASURED usage, never a figure derived for a different load. **Never ask the owner to raise
  a cloud quota** — twice made, second time he was angry; a quota wall means our number is
  wrong. The MongoDB volume is HELD at 50Gi; StatefulSet `volumeClaimTemplates` are immutable
  (growth order documented in `docs/operations/mongodb-volume-growth.md`).
- **BILL-001 / D3** — yearly = 10 × the computed monthly bill (one payment, 12 months);
  lapsed customers keep PAY-ONLY sign-in; Razorpay + PhonePe (never Stripe); tier screen map
  settled; screens outside a tier are HIDDEN, never shown-then-refused.
- **PROV-001** — tenant activation is operator-approved only; the saga's refusal of non-human
  principals is correct behaviour. Pack 09's payment→activation applies to FEATURE
  entitlements inside an existing tenant; do not build machine auto-approval of tenant
  lifecycle.
- **GUARD-001** — the tenancy guard gate is CLOSED. Findings against
  `tools/security/tenancy-guard-provenance.mjs` are recorded known items, never new rounds.
- **LEGAL-001, AUTH-001, TENANT-001, MEDIA-004, DEPLOY-002, COST-001** — all stand; nothing
  in VIP1 may regress them. TENANT-001 (wildcard subdomains) is separate future work; do not
  entangle it.

## 5. Cell constraints the source plan could not know

- **Staging notification providers are LIVE** (`alerts-notification-provider-mode: live`,
  `alerts-aisensy-dry-run: 'false'`). **Any test alert on the cell sends real WhatsApp/email.**
  Every certification, chaos, or scale run that can produce alerts must force dry-run or
  dedicated test recipients first. Blasting the owner's contacts is a program failure.
- **Quota, _measured 2026-08-21_, re-measure before sizing anything:** `SSD_TOTAL_GB`
  asia-south1 limit 250 / usage 156 (≈94 free); `IN_USE_ADDRESSES` limit 4, all four used and
  deliberately fixed — ClickHouse gets NO public address (the plan already requires private;
  here it is also physically necessary). A dedicated node pool is a cost+quota question:
  measure CPU quota and size to the cell first. The source plan's §6.2 retention defaults are
  inputs, not entitlements — DDL and PVC sizes ship only after checking the measured disk.
- **Helm is at revision 26.** Secret Manager holds the machine-ingress certificate and the
  AiSensy credential at version 2; they reach pods on the next Helm run. The program's first
  deploy carries them — know it, nothing to do.
- Cloud Build is REGIONAL (`--region=asia-south1`); builds come from the connected GitHub
  repo by SHA (DEPLOY-002); deploys only via `tools/deploy/invoke-veyviz-staging-deploy.ps1`;
  owner's standing order: batch deploys, one per session. Certification owns deploys.
- Terraform: chain plan+apply in ONE process (a trunk commit between them trips the RunId
  resume refusal). PowerShell stream merges (`2>&1`, `*>&1`) on gcloud/native commands have
  killed runs three times — don't.

## 6. What a NEW service must satisfy here (services/intelligence, warehouse writer)

The source plan's quality gates are right; these are the repo-specific teeth that will
actually refuse the merge:

1. Mongo authority entry in `libs/data-authority` (`veyviz_intelligence`), cross-database
   reads denied by gate.
2. Tenant purge: every new collection declared and drained; `tenantPurgeDelegatedTo` exists
   for delegated stores; S23 extends purge to ClickHouse + object storage + summary memory.
   S50 (purge re-drive) already has live precedent — purge parks honestly at
   device-identity/forensics pending a credential lane.
3. Internal RPC commands regenerated into the catalog: `pnpm run contracts:catalog`, proven by
   `contracts:check` / `contracts:guardrails`. Services talk Nest TCP RPC, never HTTP-to-HTTP.
4. Docker: Dockerfile copying every lib it builds (a missing `COPY libs/contracts` has killed
   a Builds phase that local suites could not catch), plus an `image-input-manifest.json`
   entry — the manifest-derivation gate and the "libs/contracts builds every image that copies
   it" count both assert this.
5. Helm: Deployment/ConfigMap/NetworkPolicy in BOTH rendered bundles; NetworkPolicy admission
   asserted (pod-name matchers silently narrow when a Deployment splits — revision-26 lesson);
   `node tools/deploy/helm-runtime-chart.test.mjs` (~189 tests) and `deploy:config:test` must
   pass; **generated runtime bundles are renderer output — never hand-edit; regenerate with
   `--profile`.**
6. Every env var the service reads must exist in ITS OWN rendered ConfigMap — four drift
   instances known; the derive-and-assert gate named in session 24 is still unbuilt and the
   Deploy lane may build it, it protects this program's two new services.
7. Web surfaces: `tools/architecture/check-menu-module-agreement.test.mjs` asserts every menu
   is unlocked by its own module, every sellable module has a web entry (and the reverse), and
   every pack-granted permission is in the canonical catalog. New Intelligence screens ship
   capability pack + menu ids + routes + BOTH locales together, or the gate refuses.
8. `check:i18n` (Arabic + no hardcoded UI strings) is pre-commit-enforced — the plan's
   English+Arabic-same-PR rule is already a gate here.
9. `apps/web` jest cannot load `.tsx` (measured, longstanding): screen-level proof is
   Playwright or extracted pure functions, never a claimed render test.

## 7. How lanes actually run in this environment

- One orchestrator session; lanes are subagents (Claude `Agent` tool, `model` set explicitly
  per CLAUDE.md's table) or codex CLI lanes (`codex exec`, prompt on **stdin** — argv hangs;
  a killed codex still exits 0, so re-run named gates yourself). **Fan-out ≤ ~5 concurrent.**
- **Reviews:** two per lane per the source plan (correctness/security + product/data/UX),
  adversarial, briefed to refute. Run security-flavoured reviews on **Claude models** — the
  codex cyber classifier kills them silently. Each verify round gets its OWN detached
  worktree; restore mutations by NAMED file, never `git checkout -- .`; commit finished work
  BEFORE any sweep (both rules were paid for in lost work).
- Fresh worktree ritual: `npx pnpm@9.12.3 install`, then build the five untracked lib dists
  (`libs/shared`, `libs/contracts`, `libs/internal-rpc`, `libs/data-authority`,
  `libs/runtime-config`) **before any gate measurement** — skipping gives fake red AND fake
  green.
- Terminal commands through `rtk`; enumerations and diffs through `rtk proxy` (a trimmed
  result reads exactly like an absence — three proven incidents, one a zero-line diff).
- `--maxWorkers=2` for api-gateway jest (OOM otherwise). lint-staged eslint OOMs on big merge
  commits: `NODE_OPTIONS=--max-old-space-size=6144 git commit`. Never `--no-verify` unless a
  gate is provably passing and the owner asked.
- A lane's own gate count is a claim, not a measurement — verify on the MERGE RESULT.
  "Unmeasured" and "red" are different facts; say which. Never weaken or delete a valid test
  for green. UNRUN is labelled UNRUN.
- Stop-when-stuck: the same failure retried more than twice ⇒ stop, report plainly, move on.
- Checkpoint `context/CURRENT_TASK.md` + `PROGRAM_STATE.json` at every pack/phase boundary
  and commit — sessions die without warning; twelve agent kills in one night lost zero work
  only because everything was committed. If `CURRENT_TASK.md` exceeds ~120KB, trim to the
  archive BEFORE appending (measured in `wc -c` bytes, and the memory-map shift is measured,
  never assumed).
- Owner reporting: per phase, in plain product language (CLAUDE.md "Talking To This User") —
  what a customer can now do, what remains, tests actually run, exact branch/SHA. Never
  "deployed" when only built. New genuinely-owner questions append to the OWNER ACTIONS list
  in `CURRENT_TASK.md` and never block work.

### Standing header to prepend to every lane prompt (verbatim)

```text
REPO STANDING RULES (Veyviz, binding — they override anything below that conflicts):
- Worktree: <E:\vw\LANE — filled by orchestrator>, branch <mtp/vip1-LANE>. Edit ONLY files your
  prompt's OWNED FILES lists. Cross-lane needs become contract-request files, never edits.
- First: npx pnpm@9.12.3 install, then build libs/shared, libs/contracts, libs/internal-rpc,
  libs/data-authority, libs/runtime-config. Only then measure anything.
- veyviz-staging is the only environment. Never use the word "production" for it. Deploy nothing;
  the deploy/certification lanes own rollouts.
- Terminal commands via rtk; enumerations/diffs via rtk proxy. api-gateway jest: --maxWorkers=2.
- Never weaken/delete a valid test for green. Label unrun evidence UNRUN. Mutation-prove new
  gates where the repo pattern does. Restore mutations by named file. Commit before any sweep.
- Never ask for a cloud quota raise. Never restate a credential filename — refer by role.
- Server schema changes additive-then-require. Tenant isolation absolute. No cross-service
  model imports; no direct foreign-database reads; internal calls via the RPC catalog only.
- Commit small and often. Finish with the Lane Handoff Template filled truthfully, including
  git status --short.
```

## 8. What this program pauses and what it absorbs

- The `docs/platform/multi-tenant-provisioning` pack sequence is **paused as a programme**;
  VIP1 is the priority and absorbs pack-14's entire subject matter (the 2026-08-22 research
  docs are VIP1 required reading and their findings — the layer-model mix, the mute-geometry
  anchor/badge model, shape 6's dead-camera trap, the thrown-away `measurable` reading — are
  design inputs to Packs 01/02B/03).
- Standing platform work is NOT paused: live-defect fixes on the deployed cell, owner requests,
  and the OWNER ACTIONS list continue as normal sessions outside VIP1 lanes.
- All standing holds remain: customer signing / store release unauthorized; match score
  withheld; plate masking default; credential-filename rule; kill switches stay.

## 9. The product definition is the north star (added 2026-08-26)

`PRODUCT_DEFINITION.md` in this directory is the owner's own definition of what the program
must produce, and its closing instruction is the framing rule: **the packs are built against
the complete product definition, not a Drawing-only interpretation.** Every lane reads it
FIRST. It is the authority on customer-facing language (the vocabulary table, the five jobs,
the nine experiences, "Camera AI Setup" vs "calibration", the Veyviz/AI-service ownership
split); the architecture document remains the authority on storage and mechanics.

**Two deltas between the narrative and the architecture doc, resolved here:**

1. **"Minute/hour/day/week/month summaries."** The architecture doc's storage rule stands: NO
   default minute or hourly summary TABLES. Minute/hour views are computed on demand from
   recent warehouse data; stored rollups are daily by default plus the optional entitled
   six-hour window. The definition describes capability levels the customer experiences, not
   a storage mandate — an hourly chart must exist; an hourly pre-aggregation job must not.
2. **"Learn: Hourly."** Analysis cadence per the architecture doc: daily default, optional
   six-hour by entitlement, weekly/monthly. Hourly learning is served by on-demand queries.

**Workstream A — the live-chain protection the packs did not name.** The definition splits the
work into Workstream A (repair the current live chain) and B (the new foundation), with
Stage 1 = protect what already works. Pack 00 must therefore produce a
`WORKSTREAM_A_LEDGER.md` that MEASURES each of the six corrections against trunk and the
unmerged branches before anyone builds anything, because several are partially done:

| #   | correction                                          | known state (verify, don't trust)                                                                                                                       |
| --- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | V1 rule replacement must be one transaction         | believed broken live on the OLD path; measure                                                                                                           |
| 2   | store measurements even outside rule schedule       | new-path behaviour by design; OLD live path believed to reject; measure                                                                                 |
| 3   | mixed-unit Alert Type thresholds                    | broken live (see §3 — includes a staging DATA migration, and camera-offline consumes thresholds as trigger policy)                                      |
| 4   | one incident episode, not one alert per sample      | built for the NEW engine on unmerged `mtp/pack14-phase-d-rules` (suppression windows); the OLD live chain still storms (NOTIFY-001's 400-messages case) |
| 5   | email/WhatsApp/push one recipient+severity decision | partially unified on trunk; push adapter unification is Pack 02D scope                                                                                  |
| 6   | never notify without a persisted incident+alert     | the `alerts.notify` bypass is named in the 2026-08-22 research as the path to close                                                                     |

The orchestrator schedules the cheap, genuinely-live fixes as early lanes (they protect
today's product while the foundation builds) and lets the expensive ones ride the new path —
per item, with the ledger's evidence, not as a blanket rule.

**Stage → pack map** (the definition's human build order onto the pack sequence):
Stage 1 → Workstream A ledger + early fix lanes · Stage 2 → Pack 01 · Stage 3 → Packs
02B + 02F · Stage 4 → Packs 02C, 03, 02D · Stage 5 → Packs 04, 05, 06 · Stage 6 → Packs 07,
08, 10 · Stage 7 → Packs 02A, 09 · then Pack 11.

## 10. UI/UX is DESIGNED with the design skills, not just implemented (owner mandate 2026-08-26)

The owner's instruction: the UI and UX must be designed using the design skills. Binding for
every customer-facing surface (Pack 02F's nine experiences, Pack 08's analytics/reports UI,
and any lane that ships a screen):

- **Program-level, once, early in Phase 1 and BEFORE any 02F screen is built:** run the
  `design-consultation` skill against `PRODUCT_DEFINITION.md`'s nine experiences and the
  existing `apps/web` design system — producing an agreed design direction (aesthetic,
  typography, color, layout, spacing, motion) recorded in the program docs. The Web lane
  consumes it; screens do not each invent a look.
- **Per major flow, design BEFORE build.** For the flagship flows — the Camera AI Setup
  wizard, the Rules sentence builder, Alert/Recipient setup, Active Incidents, Analytics,
  Reports — the bar is this repo's proven pattern (session 27's notification screen):
  **multiple independent design variants, adversarial design judges, one synthesis**, using
  `design-shotgun`/`design` for variants and mockups where available. The implementation plan
  for each flow then passes `plan-design-review` before coding starts.
- **After build:** `design-review` (designer's-eye QA: hierarchy, spacing, consistency, slop
  patterns) and `qa` against the RUNNING app, not screenshots of intent. Accessibility,
  keyboard, mobile-responsive, English+Arabic are exit criteria per the source plan.
- **Charts and dashboards:** load the `dataviz` skill before writing any chart code
  (Packs 02F/08) — form, palette, and dark/light behaviour come from it, not improvised.
- **The mandate is the PROCESS, not the tool name.** If a named skill is unavailable in the
  executing environment, do the equivalent explicitly (multi-variant + adversarial judge +
  synthesis; designer's-eye review pass) and record in the handoff that the fallback ran.
- **Language is part of design and it is gated.** The vocabulary table in
  `PRODUCT_DEFINITION.md` is the permanent product language; the forbidden internal terms
  (`measurementBindingId`, `geometryRevisionId`, `predicate`, `payloadHash`, `ruleEpisode`,
  raw-unit leaks like "0.6 confidence") must never reach a customer surface. The Web lane
  adds a gate that sweeps `apps/web` UI strings and BOTH locale files for the forbidden
  terms — the same shape as `check-hardcoded-ui-strings`, wired into a script that CI runs.
  The definition's language rules ("Data unavailable is not zero", "Not matched to enrolled
  identities", "estimated" on estimates, physical units only when provider-calibrated) are
  standing checklist items on every product/UX review.
