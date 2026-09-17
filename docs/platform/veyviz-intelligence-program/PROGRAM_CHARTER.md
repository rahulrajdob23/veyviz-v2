# VIP1 — Program Charter

Written at Pack 00. Binding for the whole program. Where this disagrees with the two source
plan documents, `REPO_RECONCILIATION.md` wins; where it disagrees with `context/DECISIONS.md`
or `AGENTS.md`, those win over everything.

## 0. Required reading, in order

`PRODUCT_DEFINITION.md` is **required reading #1 for the orchestrator and for every lane** —
before the architecture document. It is the owner's own definition of the product, and its
closing instruction is this program's framing rule: **the packs are built against the complete
product definition, never a Drawing-only interpretation.**

| #   | Document                                                                                                                     | Authority over                                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `PRODUCT_DEFINITION.md`                                                                                                      | What the product IS. Customer-facing language, the five jobs, the permanent vocabulary, the nine experiences, the Veyviz vs AI-service ownership split, "Camera AI Setup" vs "calibration" |
| 2   | `Veyviz_Intelligence_Architecture_and_Execution_Packs.md`                                                                    | Storage, mechanics, the packs, the 50-scenario matrix                                                                                                                                      |
| 3   | `Veyviz_Intelligence_Exact_Agent_Prompts.md`                                                                                 | The 16 lane prompts, handed to lanes verbatim                                                                                                                                              |
| 4   | `REPO_RECONCILIATION.md`                                                                                                     | Binding deltas against this repo. **Wins over 1-3.** `context/DECISIONS.md` and `AGENTS.md` win over everything                                                                            |
| 5   | `pack-14-…md`, the three `research-2026-08-22-*` docs, `docs/adr/ADR-009-*`, `libs/data-authority/src/database-authority.ts` | Prior art and current shapes                                                                                                                                                               |

**The definition's own summary sentence, which every screen and every report must be true to:**

> Veyviz tells your existing cameras what to watch, converts what they see into business
> information, alerts the right people when action is needed, and explains what is changing in
> your operations over time.

**Two narrative-vs-architecture deltas, resolved in `REPO_RECONCILIATION.md` §9 and not
re-litigated by any lane:** the definition's "minute/hour summaries" and "Learn: Hourly"
describe capability the customer experiences, not storage. Minute and hour views are computed
**on demand** from recent warehouse data; the only stored rollups are daily by default plus the
optional entitled six-hour window. An hourly chart must exist; an hourly pre-aggregation job
must not.

## 1. What this program is

Execute the Veyviz Intelligence Platform v1 end to end — Packs 00 to 11, Phases 0 to 4 —
finishing at a staging certification verdict of `READY_FOR_STAGING_UAT`, `STAGING_CERTIFIED`
or `NOT_READY`. **There is no production-ready verdict in this program, and no production
deployment is authorised by it.** `veyviz-staging` is the only environment.

VIP1 **supersedes and absorbs** the paused `docs/platform/multi-tenant-provisioning` pack
sequence, pack-14 included. Live-cell defect fixes and the OWNER ACTIONS list continue as
normal sessions outside VIP1 lanes.

## 2. The product in one paragraph, and the five jobs

A customer buys AI capabilities and assigns them to cameras. Veyviz collects the setup the AI
service needs, receives a standard observation back, stores it with its quality, and lets rules
decide whether a business situation exists. One continuing situation is one incident, not one
alert per video frame. An Alert Type gives that incident the customer's own business name;
recipient groups and each person's own preference decide who hears about it and how. Separately
and off the hot path, history is explored on a schedule into facts, baselines and findings — and
only those prepared facts are ever handed to an LLM to explain.

**The five jobs (definition):** Configure · Observe · Understand · Act · Learn. Every pack
serves one of them; a lane that cannot say which job its work serves is building the wrong thing.

**The ownership split that lets us change AI vendors later:** the AI service owns reading the
stream, running the model, tracking, physical calibration, and reporting model version and
health. **Veyviz owns everything else** — what was purchased, which feature runs on which
camera, the setup workflow, the instructions sent to the provider, the exact format the provider
must return, history, rules, incidents, alert naming, recipients and delivery, dashboards,
analytics, reports, LLM summaries, search, billing and audit. As long as every provider returns
the Veyviz standard format, the rest of the product keeps working.

## 3. Base of record

| item                                                                     | value                                              |
| ------------------------------------------------------------------------ | -------------------------------------------------- |
| Baseline SHA (`origin/integration/mtp` tip, measured at execution start) | `71e595977acd255803245a1c53b2979d2896e979`         |
| Planning baseline named in the source plan                               | `9b4157cf` — one docs commit behind; the tree wins |
| Program integration branch                                               | `mtp/vip1-integration`, cut from the baseline SHA  |
| Trunk                                                                    | `integration/mtp`                                  |

## 4. Branch and merge law

- **All implementation reaches `mtp/vip1-integration` through the merge train, one lane at a
  time. Nothing implementation-shaped is ever committed directly to `integration/mtp`.**
  Program docs and `context/CURRENT_TASK.md` checkpoints may commit directly to trunk.
- `mtp/vip1-integration` merges into `integration/mtp` only at phase boundaries, only with the
  full integration gate battery green, and only with **every new surface dark** — flags off and
  sold by no capability pack — until Pack 11 certification.
- Merge train order per lane: rebase on integration tip, run owned gates, write the handoff,
  correctness/security review, product/data/UX review, ownership validation, merge, full
  integration gates, then the next lane. **A lane's own gate count is a claim; the orchestrator
  re-runs named gates on the merge result.**
- Trunk freezes for the duration of any deploy (DEPLOY-002): a commit between the Builds and
  Runtime phases forces a full rebuild under a new RunId.

## 5. Lane ownership matrix

Enforced mechanically by `tools/architecture/check-vip1-lane-ownership.mjs`. No lane edits
another lane's files; a required cross-lane change becomes a written contract request.

| Lane                               | Branch                       | Exclusive ownership                                                                                                                                               |
| ---------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract Steward                   | `mtp/vip1-contracts`         | `libs/contracts/**`, `libs/data-authority/**`, new observation/intelligence domain files under `libs/shared/**`, contract tests, `docs/adr/**`, root package/lock |
| Commerce                           | `mtp/vip1-commerce`          | `services/tenancy/**`, `services/integration-hub/**`, commerce gateway route dirs                                                                                 |
| Topology                           | `mtp/vip1-topology`          | `services/topology/**`, topology gateway route dir, runtime-config topology contracts                                                                             |
| Analytics                          | `mtp/vip1-analytics`         | `services/analytics/**`, analytics gateway route dir, warehouse writer                                                                                            |
| Alerts                             | `mtp/vip1-alerts`            | `services/alerts/**`, alert gateway route dir, notification mobile backend adapters                                                                               |
| Intelligence                       | `mtp/vip1-intelligence`      | `services/intelligence/**`, intelligence gateway route dir                                                                                                        |
| Web                                | `mtp/vip1-web`               | `apps/web/**`                                                                                                                                                     |
| Reports/Forensics                  | `mtp/vip1-reports-forensics` | `services/reports/**`, `services/forensics/**`, their route dirs                                                                                                  |
| Deploy                             | `mtp/vip1-deploy`            | `deploy/**`, `cloudbuild*`, infrastructure scripts, image registration, observability                                                                             |
| Certification                      | `mtp/vip1-certification`     | tests and certification artifacts only — implementation fixes return to the owning lane                                                                           |
| Orchestrator (integration steward) | `mtp/vip1-integration`       | shared module registration, gateway root bundle registration, conflict resolution, program docs                                                                   |

`docs/platform/veyviz-intelligence-program/**` and `context/**` are open to every lane.

## 6. Dependency graph

```text
PHASE 0  (SERIAL)
  Pack 00  Bootstrap and truth reconciliation
     |
  Pack 01  Architecture and contract lock          <-- everything below consumes this
     |
PHASE 1  (PARALLEL FOUNDATION)
  02A Commerce      02B Topology      02C Analytics ingest
  02D Alerts        02E Intelligence skeleton
  02F Web shell     02G Warehouse infrastructure
     |
PHASE 2  (PARALLEL DOMAIN COMPLETION)
  Pack 03 Rule and Incident Engine   (needs 01, 02B, 02C, 02D)
  Pack 04 Warehouse writer/rollups   (needs 02C, 02G)
  Pack 05 Business Meaning Layer     (needs 02E, 04)
  Pack 09 Paid activation journey    (needs 02A, 02B)
     |
PHASE 3
  Pack 06 EDA / baselines / findings (needs 05)
  Pack 10 Investigation story        (needs 03, 04)
     |
  Pack 07 LLM evidence and summary   (needs 06)
     |
  Pack 08 Reports and analytics UX   (needs 07, 02F)
     |
PHASE 4
  Pack 11 Staging certification      (needs everything)
```

## 7. Non-negotiables

1. The 20 locked product decisions in the architecture doc, section 2.
2. Every entry in `context/DECISIONS.md`: LEDGER-001, NOTIFY-001, RETENTION-001, BILL-001, D3,
   PROV-001, GUARD-001, LEGAL-001, AUTH-001, TENANT-001, MEDIA-004, DEPLOY-002, COST-001.
   **A decided question is never re-asked of the owner.** New genuinely-owner questions append
   to the OWNER ACTIONS list in `context/CURRENT_TASK.md` and never block work.
3. **A notification can never exist without a persisted incident and alert record.**
4. **Geometry is only where.** It never owns thresholds, schedules, severity, recipients or
   notification behaviour.
5. **`measurable:false` is first-class and is never zero, never clear, never "fine".**
6. **The LLM is never the source of a measurement, an incident, a severity or a real-time
   alert**, and previous summaries are memory, never factual authority.
7. Tenant isolation is absolute. Server schema changes are additive-then-require. Services talk
   over the internal RPC catalog, never HTTP-to-HTTP, never a foreign database read.
8. Never weaken or delete a valid test to get green. Unrun evidence is labelled UNRUN.
9. **Never ask the owner to raise a cloud quota.** A quota wall means our number is wrong for
   this cell — measure the cell and size to the measurement.
10. Staging WhatsApp and email are **LIVE**. Any run that can produce an alert forces dry-run or
    dedicated test recipients first, and proves which before firing.
11. Standing holds: no customer signing, no mobile store release, plate masking default, match
    score withheld end to end, never restate a credential filename.

## 8. Definition of done

The 20 numbered conditions in section 19 of the architecture doc, plus all 50 scenario gates
passing in staging. Tracked in `SCENARIO_MATRIX.md` and closed out by Pack 11.

## 9. Workstream A — protect what already works, while the foundation is built

The definition splits the work in two. **Workstream B** is the new foundation, which is what
Packs 01–11 build. **Workstream A** is the repair of the chain that is live on the cell today,
and its Stage 1 instruction is _"protect what already works"_. The two run in parallel; a
customer using the product this month must not get worse while we build next month's product.

Pack 00 therefore owes `WORKSTREAM_A_LEDGER.md`, which **measures each of the six corrections
against trunk and the unmerged branches before anything is built** — several are partly done,
and a blanket "fix all six now" would rebuild work that already exists.

| #   | Correction                                                                                                                          | Known state — **verify, do not trust**                                                                                                                                             |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | V1 rule replacement must be one transaction (today the old active revision can be deactivated before the new one is safely created) | believed broken on the OLD live path; measure                                                                                                                                      |
| 2   | Store measurements even outside a rule's schedule                                                                                   | new-path behaviour by design; OLD live path believed to reject before Analytics stores; measure                                                                                    |
| 3   | Mixed-unit Alert Type thresholds                                                                                                    | **broken live**; includes a staging DATA migration, and camera-offline consumes thresholds as real trigger policy — that consumer must move to a severity profile, not be orphaned |
| 4   | One incident episode, not one alert per AI sample                                                                                   | built for the NEW engine on unmerged `mtp/pack14-phase-d-rules`; the OLD live chain still storms (NOTIFY-001's 400-messages-in-an-hour case)                                       |
| 5   | Email, WhatsApp and push follow ONE recipient+severity decision                                                                     | partially unified on trunk; push adapter unification is Pack 02D scope                                                                                                             |
| 6   | Never notify without a persisted incident and alert                                                                                 | the `alerts.notify` bypass is the path to close                                                                                                                                    |

**The scheduling rule, per item and on the ledger's evidence — never as a blanket:** the cheap,
genuinely-live fixes run as **early lanes** because they protect today's product; the expensive
ones ride the new path and land with their pack. The orchestrator decides per row, and records
the decision and its reason in the ledger.

### Stage → pack map

The definition's human build order, mapped onto the pack sequence:

| Stage | Definition's words                  | Packs                                 |
| ----- | ----------------------------------- | ------------------------------------- |
| 1     | Protect what already works          | Workstream A ledger + early fix lanes |
| 2     | One language for every AI feature   | Pack 01                               |
| 3     | Build the new Camera AI Setup       | Packs 02B + 02F                       |
| 4     | Measurement and incident foundation | Packs 02C, 03, 02D                    |
| 5     | Business analytics                  | Packs 04, 05, 06                      |
| 6     | The LLM intelligence layer          | Packs 07, 08, 10                      |
| 7     | Self-service commerce               | Packs 02A, 09                         |
| —     | Certification                       | Pack 11                               |

## 10. UI/UX is DESIGNED, not merely implemented (owner mandate)

Binding on every customer-facing surface — Pack 02F's nine experiences, Pack 08's analytics and
reports, and any lane that ships a screen. **The mandate is the PROCESS, not a tool name.** If a
named skill is unavailable where a lane runs, it performs the equivalent explicitly and records
the fallback in its handoff.

1. **Once, early in Phase 1, BEFORE any 02F screen is built:** run `design-consultation` against
   the nine experiences and the existing `apps/web` design system. The agreed direction —
   aesthetic, typography, colour, layout, spacing, motion — is recorded in the program docs as
   `DESIGN_DIRECTION.md`. The Web lane consumes it. **Screens do not each invent a look.**
2. **Per flagship flow, design BEFORE build** — Camera AI Setup wizard, Rules sentence builder,
   Alert/Recipient setup, Active Incidents, Analytics, Reports. The bar is this repo's own proven
   pattern from session 27's notification screen: **multiple independent variants, adversarial
   design judges, one synthesis**, using `design-shotgun`/`design` where available. The flow's
   implementation plan then passes `plan-design-review` before any code is written.
3. **After build:** `design-review` (hierarchy, spacing, consistency, AI-slop patterns) and `qa`
   **against the running app, never screenshots of intent.** Accessibility, keyboard, mobile
   responsiveness, and English + Arabic are exit criteria, not follow-ups.
4. **Charts and dashboards:** load `dataviz` before writing any chart code. Form, palette and
   dark/light behaviour come from it, not from improvisation.

### Language is part of design, and it is gated

The vocabulary table in `PRODUCT_DEFINITION.md` is the **permanent** product language: Package,
Feature, Camera assignment, Scope, Observation, Rule, Incident, Alert Type, Recipient Group,
Channel Preference, Finding, Report.

**Forbidden on any customer surface:** `measurementBindingId`, `geometryRevisionId`, `predicate`,
`payloadHash`, `ruleEpisode`, and raw-unit leaks such as "0.6 confidence". They may exist
internally; they must never become the customer's burden. **The Web lane ships a gate** that
sweeps `apps/web` UI strings and BOTH locale files for these terms — same shape as the existing
`check-hardcoded-ui-strings` — wired into a script CI runs.

**Standing checklist on every product/UX review:**

- "Data unavailable" must never render as zero, and `measurable:false` is never "clear".
- "Possible activity" for confidence-based activity models — never a bare assertion.
- "Not matched to enrolled identities", never "unknown person identified"; an unreadable plate is
  `could_not_read`, never `denied`.
- "Estimated" stays on estimates. Physical units — metres, km/h, people per m² — appear **only**
  when the provider has confirmed calibration, and are never derived from a count.
- Camera health and data coverage are part of every business result, never a footnote.
- No backend identifier is ever rendered; a business name absent beats a slug shown.

## 11. The standing lane header

Every lane prompt is prepended with the header in `REPO_RECONCILIATION.md` §7, **amended by this
program to carry the two additions above**:

```text
REPO STANDING RULES (Veyviz, binding — they override anything below that conflicts):
- READ FIRST: docs/platform/veyviz-intelligence-program/PRODUCT_DEFINITION.md. The packs are
  built against the complete product definition, never a Drawing-only reading. Its vocabulary
  table is the permanent customer language; measurementBindingId/geometryRevisionId/predicate/
  payloadHash/ruleEpisode and raw-unit leaks never reach a customer surface.
- Worktree: <E:/vw/LANE>, branch <mtp/vip1-LANE>. Edit ONLY files your prompt's OWNED FILES
  lists. Cross-lane needs become contract-request files, never edits.
- First: npx pnpm@9.12.3 install, then build libs/shared, libs/contracts, libs/internal-rpc,
  libs/data-authority, libs/runtime-config. Only then measure anything.
- If you ship a SCREEN: design before you build (variants, adversarial judge, synthesis),
  plan-design-review before coding, design-review and qa on the RUNNING app after, dataviz
  before any chart. English AND Arabic in the same change. Record any skill fallback.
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
