## 2026-10-01 — Continuation release candidate

Branch `codex/release-v2`; all planned source changes are in the primary checkout, not yet
committed or deployed. Baseline `2b8a633d8f1e293876d5426d6bdef229cd257692` matches staging
Helm revision 138 (deployed 2026-09-29). The user authorized mock journeys, admin-only staging
verification, controlled WhatsApp/email recipients, and post-deployment watch; the user
requested a mock AI connection plus a click-by-click setup guide. Camera AI Reader remains
separate.

Implementation is present across the 11 requested work areas: Dashboard/Alerts navigation
and counts; LPR decision persistence and UI; Drawing Alert Type publication; independent
multi-rule alerting; Hub/AI cursor and readiness sync; delivery callback state/signatures;
Watchlist/Recordings/Face Search test paths; incident-based Analytics; frozen-fact Reports;
and IAM/i18n updates. Mock acceptance is recorded in the relevant focused suites below. The
AI/worker measurement path is synthetic in this verification. Live AI setup is intentionally
not claimed. Live WhatsApp/email delivery and callback behavior remain to be proven against
the two operator-designated recipients after rollout. A viewer credential is not available,
so staging role checks are admin-only as the user directed.

Final Astra review found four defects; all are now fixed: `/reports/run` now authorizes the
top-level `body.site` accepted by its strict schema; service-client onboarding states and
built-in IAM labels localize; LPR notification history localizes known states while preserving
raw API values. Jev independently selected `body.site` (95%, confidence 0.93). Focused
verification: API Gateway guard/controller 79/79; service-client/IAM 25/25; LPR EN/AR browser
cases 2/2. The final Web production build passes; Arabic-locale and hardcoded-string scanners
pass; `git diff --check` passes (Git prints line-ending notices only).

Broader mock checks already completed in this continuation: dashboard/journeys 102/102;
Drawing publication/sync 9/9; AI sync 3/3; multi-rule 69/69; Analytics 565 passed/13 skipped;
Reports 290/290 plus build; LPR authority 39/39; Forensics/AI and site/report summary 22/22;
Alerts delivery/provider/callback suites 53/53. See the relevant test files and
`docs/ai-worker-sync-operator-setup.md` for the AI setup walkthrough.

Next: stage only intentional files (preserve `.next.codex-*` and canary scratch), reconcile
this task record, create one commit on this branch, then deploy via the canonical staging
wrapper. Run runtime smoke, auth entry and admin protected-route checks, verify Dashboard
counts, exercise the designated delivery recipients, and run the approved post-deployment
watch. Do not claim completion until those checks finish.

Known local gate: `pnpm run release:docker:verify` previously could not run because Docker
Desktop was stopped and `.env.local.vm` was absent. Do not fabricate the environment; report
this red gate truthfully. GCloud staging access is configured and was verified; it is not a
blocker. Preserve `.next.codex-*` and canary scratch artifacts and never stage them.

---

## 2026-09-25 — Last recorded estimate correction completed

Source `6cc314a7813b81fd2be9c24993b2303e9a2e6681` committed/pushed on `codex/release-v2` in `E:/vw/veyviz-mobile-app-v2`. Staging Helm124 deployed through canonical Runtime;330-second stability PASS with zero violations. Browser cold-load/reload and screenshot prove last count16, timestamp13:54:19, No recent updates, seven24-hour axis labels, retained graph/Floor Overview/alerts. Mock sender stays stopped. No further implementation/deployment pending for this request.

Focused tests/typecheck/full Web build PASS. Runtime5/5; auth9/10 then focused teardown-timeout retry1/1. Protected matrix still1/3: Dashboard passed, separate Analytics403s and absent viewer credentials remain. Evidence `artifacts/last-count-20260925/RELEASE.md`, `dashboard.png`, `browser-proof.json`, QA logs. Rollback target123. Web-only image build;16 deployment restarts recorded by Helm workflow. Deployment worktree `E:/vw/history-retention-release` on `codex/history-retention-release`; isolated local dependencies restored with `.pnpm-local`.

User authorized additional3% allowance. Continuation started58% account usage and last checked58% (integer/account-wide estimate), within61% ceiling. Original deadline remains missed. Preserve user untracked `handover/`.

---

## 2026-09-25 — Stopped-feed 24-hour graph fixed and verified

Main `E:/vw/veyviz-mobile-app-v2`, branch `codex/release-v2`, pushed source `3353317ba9975b991e4e56d76c5654db5a7618d6`. Staging Helm123 deployed; canonical Runtime and330-second observation PASS, zero violations. History persists after feed stops and cold load/reload; removed Mall wording and Dashboard unavailable subtitle. Floor Overview/alerts/identity retained. Browser proof: sender stopped136minutes,87 saved observations over WebSocket, no facts polling, no translation errors. Mock remains STOPPED; on-demand Python and private README in `C:/secure/realtime-demo-20260925`.

Runtime5/5, auth10/10, focused history/dashboard tests and builds PASS. Matrix1/3: Dashboard passed; known Analytics LPR403s and absent viewer credentials remain. Not full-product green. Earlier121 rejected for chart-label translation and restored120 as122 before corrected123. Rollback target122. Two images rebuilt (Web/Analytics),25 reused;16 deployments restarted by canonical Helm workflow, recorded in release evidence.

Evidence `artifacts/history-retention-20260925/RELEASE.md`, `browser-proof-final.json`, `stopped-history-final.png`, `qa-final/README.md`. Deployment worktree `E:/vw/history-retention-release`, branch `codex/history-retention-release`, same code source. Its root dependencies now point to private deployment-tooling after the old dependency target lost package contents; restore normal workspace dependencies before another full build. User `handover/` remains untracked and untouched.

Task allowance approximately19 of20 account percentage points consumed (weekly37% to56%, account-wide approximation). Original deadline missed. No further feature expansion or mock publication pending for this request.

---

## 2026-09-25 — Estimated people graph deployed and mock path proven

Worktree `E:/vw/realtime-demo-p2`, branch `codex/realtime-demo-p2`. Deployed source `c4857f612f6abce36e2ce2833bc9783e15c7d998`, staging Helm120; canonical rollout and 330-second stability observation passed. Previous failed118 was restored as119 before this correction. Retain120 as the graph-proven increment; rollback119 if that acceptance regresses.

Original dashboard/Floor Overview/alerts flyout retained, identity fix retained. Mock tenant messages passed real publisher → Mongo → WebSocket → browser graph, including missed-update recovery and duplicate rejection; no routine facts polling observed. Runtime5/5 and auth10/10 passed. Full protected matrix remains1/3: two Analytics LPR403s and absent separate viewer credentials. Callers/permission checks are unchanged from723a2d25; baseline runtime403 occurrence is unproven. This is not a product-wide green gate.

Local evidence: `artifacts/realtime-demo-site-estimate-20260925/RELEASE.md`, `browser-proof.json`, `live-graph.png`, `AI_INPUT.md`; QA `artifacts/realtime-demo-final-qa-120-20260925/README.md`; rollout `artifacts/deploy/veyviz-staging-greenfield/realtime-demo-estimate-stream-archive-20260925/`. Authorized private test tools remain under `C:/secure/realtime-demo-20260925`. Bounded mock feed stops25Sep15:29IST; stop it before actual AI takeover. Persistent mock data is authorized to remain.

Remaining: actual AI footage/integration proof, unresolved broader QA, and transactional checkpoint before indefinite high-frequency use (current2000-observation verification bound). Original delivery deadline missed. Usage approximately12 account percentage points of20-point task allowance. Do not redo graph work or resume broad dashboard redesign.

---

## 2026-09-21 — Measurement workflow corrections, incomplete

Work on codex/release-v2 stopped to preserve the user's 2% usage reserve; account reported 3% remaining. Implementation and focused tests are substantial but final combined validation, real UI-to-backend proof, and qualified external crossing/application evidence remain outstanding. No deployment or live migration. Resume from artifacts/measurement-workflow-20260921/HANDOFF.md; preserve unrelated instruction/config changes. Isolated Mongo helper stopped.

---

## 2026-09-05 — Operator First SET-01 reconciliation and partial R1A source repairs

Owner order is attached-handoff repairs, then Dashboard, then existing Drawing → form Rules → existing Taxonomy → Alerts → Notifications. P0 stays CLOSED. Checkout/subscriptions stay HELD; platform operators control grants.

Resume branch `mtp/operator-first-integration` in `E:/vw/integration/.worktrees/operator-first-integration`. Do not restart SET-01, re-create lanes, or overwrite old dirty Forensics/Rules work. Fetched current source `2b08cd7dca266891c2c39d64eb6c2ccce3cc89c1`; original package371 manifest entries retained. All318 original job/test IDs reconciled with1406 validated references. Source candidate `029d069aecd1e54b3deb62212c9977dc2fe54376` integrates reviewed facts/time contracts, the unregistered exact-crossing ledger and Legal metadata correction.

Actual checks:18 fact tests;136 merged Analytics tests and service build;66 merged data-authority/tenancy-contract tests,3 architecture checks, generation freshness and library build. Separate real Mongo8.0.29 proof:53 tests and single-member crash/restart PASS; full/replay1000 deliveries →950 unique/600 entries/350 exits. Task Mongo helper stopped. Package/reference checks and17 execution-record checks are distinct from application acceptance.

R1A is INCOMPLETE and NOT_DEPLOYED. Next: actual provider/source-adapter contract, owner retention/hold/purge and full D06 startup inventory, persisted site policy and paired D02/D04/D05/E07 reader/reset cutover, then full image/element/state/approval gate and canonical staging proof. One actual dashboard reference and one generated count-card proposal exist; no image-to-code implementation or changed screen. Do not activate R2. No screen/manual acceptance may be inferred from the local proofs.

Staging baseline remains Helm30, inspected relevant image source `aa1588014190618e5b75692c3d3f12c09afd0c84`; no service restarted here. Runtime5/5 and auth9/9 passed; protected matrix2 pass/1 failed for absent separate viewer credentials. Local Compose verification failed: `.env.local.vm` absent and Docker engine unavailable. Do not send alert fixtures until dry-run or isolated recipients are proved. Supplied credential-file contents stay private.

Authoritative current execution state: `docs/Veyviz_Operator_First_Programme/execution/PROGRAM_STATE.json` (the original supplied controls/PROGRAM_STATE remains preserved package baseline). Full evidence/remaining IDs/rollback: `execution/R1A_HANDOFF.md`; human steps: `execution/HUMAN_UI_VERIFICATION.md`, status NOT_RUN. Lane leases are released; only root programme documentation lease remains. No deploy lease acquired. Owner explicitly approved source/evidence/screenshot upload to the verified private repository; the programme branch was pushed successfully. This upload does not authorize bypassing R1A activation gates or mark staging/manual checks complete. Previous state follows unchanged for historical context.

---

## 2026-08-26 (session 30 — VIP1 PHASE 0, PACK 00 COMPLETE) THE MEASUREMENT ROUND FOUND THE DEFECT EVERYONE HAS BEEN REASONING FROM IS NOT IN THE LIVE PRODUCT, THAT SAVING AN AI RULE CAN DELETE IT, AND THAT REPORTS HAS BEEN COMPUTING EVERY NUMBER FROM NOTHING

**Planning and measurement only. NOTHING BUILT, NOTHING DEPLOYED, Helm still on revision 26.
Trunk `integration/mtp`. Program branch `mtp/vip1-integration` created from the measured tip
`71e59597` and pushed; all ten lane branches exist. 21 agents, ~3.6M subagent tokens, zero
agent errors, entirely read-only against the tree.**

### THE BASELINE, SO NOTHING WE BREAK CAN BE BLAMED ON TRUNK AND NOTHING WE INHERIT CAN BE CLAIMED AS FIXED

13 gates: **11 green, 2 red, both pre-existing on a clean tree**. Then both reds were
re-measured and **BOTH of my first judgments were wrong, which is recorded in
`BASELINE_REPORT.md` rather than edited away:**

- `architecture:guardrails` — I said the artifact records a live proof as never run. **False.**
  It carries `statusClass: 'runtime-proof'`, `liveProofPassed: true`; the checker exits 0
  standalone and its own test is 3/3. It fails **only** inside the parallel bundle. A
  test-parallelism flake.
- `api-gateway live-control.client.spec` — I reported it to the owner as possibly a real defect
  on the live video surface. **It is not.** Run in isolation twice: **11/11, deterministic,
  4–6.5s** against the 217.5s the same file takes inside the full 1184-test run. No defect in
  `LiveControlClient` retry, timeout or 503 translation. CI-resourcing flake.

### TEN CORRECTIONS AGAINST THE PROGRAM'S OWN PLAN — `PLAN_CORRECTIONS.md`

The reconciliation doc says of itself that it will go stale. It went stale in eight places
within a day. The three that would have cost real work:

- **`drawing-rule-engine.service.ts:519` — the "`{measurable:true}` and the reading is thrown
  away" defect this log called "measured and load-bearing" — IS NOT ON TRUNK.** `git ls-tree`
  puts that file only on unmerged `mtp/pack14-phase-d-rules`. The **live** V1 code does the
  opposite: `analytics.service.ts:1100-1211` and `:1408-1472` carry queueDepth / occupancy /
  subjectCount / dwellSeconds all the way into the record and the alert payload. A lane acting
  on that citation would have diagnosed the wrong system.
- **`isFrameNewerThanState` — the function the plan says to salvage — is the function three
  adversarial rounds measured WRONG.** The three unpushed phase-C commits replace it with
  `decideOwnership`. Porting the named function imports the defect **and** its 44-mutation suite
  as false reassurance.
- **`mtp/pack14-phase-c-ingest` is NOT diverged.** Origin is a strict ancestor; local was three
  commits unpushed, existing nowhere but this machine. **Now pushed** (`ab0aa24a..8722597f`).
  The razorpay branches were never at risk — they lacked local tracking config, not a remote.

Also measured already-done: ADR-009's dual-boolean defect (refused at the activation door now),
`CAMERA_ONLINE_THRESHOLD_MS`, and `mtp/delivery-provider-callbacks` (zero commits ahead). And
the phase-D **rule engine ran no tests and no mutations — its own commit message says every
behavioural claim is a hypothesis**; the 232-test figure belongs to the later dispatcher commits.

### THE WORKSTREAM A LEDGER — the owner's six, each measured before anything was built

| #   | correction                          | verdict         | decision                |
| --- | ----------------------------------- | --------------- | ----------------------- |
| 1   | rule replacement one transaction    | **BROKEN LIVE** | **FIX NOW** (trivial)   |
| 2   | store measurements outside schedule | **BROKEN LIVE** | **FIX NOW** (small)     |
| 3   | mixed-unit thresholds               | **BROKEN LIVE** | Pack 02D — **HOLD**     |
| 4   | one incident episode                | new engine only | Pack 03                 |
| 5   | one notification decision           | **SPLIT**       | part now, push **HELD** |
| 6   | never notify without an incident    | **BROKEN LIVE** | **FIX NOW** (medium)    |

**Item 1 is the one that alarms me most and it is a ten-line fix.**
`ai-rule-criteria.service.ts:152-172` does **two separate un-sessioned writes** — deactivate the
old rule, then create the new one. The unique partial index on `active:true` **forces**
deactivate-first, so a transaction is the only correct fix, not a reorder. Any failure in
between leaves **zero active rows**: the rule vanishes from the list and every subsequent
detection 404s at the machine door (`validateMeasurementIngest:207-227`). The customer is told
nothing. `withTransaction` already exists in this service and **four siblings already use it** —
`AiRuleCriteriaService` simply never injected it.

**Item 6's bypass is real and it is `alerts.notify`.** `handleAlert` (`app.service.ts:1617-1703`)
notifies and **never persists** — no `save`, no `new alertModel`, no workflow event; the alert id
it echoes back is whatever the caller supplied. The repo half-knew: `app.service.ts:1943` carries
a comment saying so, and two producers deliberately chose `alerts.create` instead. **Three live
callers** reach it, all LPR — one via a live gateway route with **no shipped button** (API-only
exposure), one that **hardcodes `severity:'high'`** and never reads the taxonomy, and one whose
id _looks_ like a real alert id so anyone debugging searches the alerts collection and concludes
the alert was deleted. Fix at the three callers, **not** at `handleAlert` (it is also the shared
notify step of the compliant path — persisting there double-writes). Check the
`lpr_authority_flagged` / `lpr_visit_escalated` seeds first or a button that sends silently today
starts throwing.

**Item 5 splits.** Email and WhatsApp genuinely share one decision function, one severity check,
one recipient source, one outbox — **that half is done**. **Mobile push is a different service, a
different trigger, a different recipient list and NO severity logic at all.** It sends nothing
today. **HOLD RECORDED: push must not be enabled on the cell before Pack 02D lands** — switch it
on first and a customer who muted a severity still gets pushed every alert on their cameras.

### THE REPORTS FINDING, SETTLED WITH A READ-ONLY COUNT ON THE CELL

`services/reports` binds eight domain collections — cameras, alerts, occupancy, footfall,
perimeters, recordings — **on its own database, and nothing anywhere writes them there**. Every
real-world figure in every report is computed from nothing.

The rendering is the part that must not wait: the summary renders _"0 total entries and 0
alerts"_, and **`systemUptimePct` returns 100 when there are zero rows — "never looked" rendering
as "everything perfect."** The code already gets occupancy KPIs right (`undefined`, not 0), so
the fix is scoped rather than a rewrite.

**`occupancy_events` has NO producer anywhere in the product** — one repo-wide hit, the model
definition itself. Unlike the other seven it cannot be fixed by repointing a database.

**Blast radius today is ZERO: no report has ever been generated on `veyviz-staging`** (every
reports collection measured empty; the schema exists only because the service booted). **The
first person to press Generate gets the false report** — nothing refuses an empty scope. That is
exactly why the honesty fix is an early lane and the data-source fix rides Pack 08.

### THREE MORE LIVE DEFECTS FOUND IN PASSING, NONE OF THEM THE TASK

- **A deleted customer's number plates survive tenant deletion, and purge reports success.** Four
  LPR models are registered in analytics but declared owned against a different service's
  database, so the sweep skips them and still answers ok. Named in ADR-009; not fixed. **This is
  a broken promise, not a bug.**
- **The forensics match score is forwarded unredacted** to the gateway response — against the
  standing "match score withheld end to end" rule. Compounded by `ForensicsResultSchema` being
  `.passthrough()`, so any extra field an external AI processor sends rides along.
- **Suspension does not stop outbound messages**: `git grep -n suspend services/alerts/src`
  returns **zero hits**. S22 is unimplemented on trunk; `mtp/suspension-stops-outbound`
  implements exactly it and is judged KEEP_AS_IS.

### SALVAGE — 45 JUDGMENTS ACROSS EVERY UNMERGED BRANCH

3 keep-as-is · 15 reimplement · 2 test-idea-only · 3 already-merged · 22 drop. **Three branches
got a blanket DROP from the broad sweep and a measured REIMPLEMENT from the lane that actually
inspected them (synthetic-camera, chain-proof-harness, integration-hub-deploy); the measured
verdict wins and the conflict is recorded rather than quietly resolved.** The seven HIGH money
defects in the razorpay adapters are enumerated and **become the S30 test plan** rather than
being lost.

### TOOLING, BOTH MUTATION-PROVEN AND BOTH WIRED INTO A SCRIPT THAT RUNS

`check-vip1-lane-ownership.mjs` (12 tests) refuses a lane that edits another lane's files —
verified by re-running it here and by driving it live, not by trusting the count. Its author
flagged that §13.3's **Integration Steward** row was missing from the brief; added. And
`check-vip1-lane-readiness.mjs` (6 tests) refuses a stale base, cross-lane files or a dirty tree
— disabling the staleness check reddens 2 of 6, restored by named file. **Both appended to
`architecture:tools:test:a`, 18/18** — a test in `tools/` that no script names is a test nothing
runs, which this repo learned the hard way in session 26.

### PROCESS

**DEV-001 recorded, then CORRECTED THE SAME DAY — and the correction is the more useful half.**
The original record said lane worktrees must be created just-in-time because E: has **16GB free of
196GB (92% used)** and "ten worktrees with `node_modules` need 30-50GB and physically will not fit."
**The 16GB was measured. The 30-50GB was NOT — it was assumed, and it is wrong.** Measured on
2026-08-26: creating TWO full lane worktrees and running `pnpm install --prefer-offline` in both
(67s and 53s) moved free space from 16.00GB to **15.64GB** — under 200MB each, because pnpm
hardlinks every package from one content-addressed store rather than copying it. Ten worktrees cost
roughly 2GB, not 30-50GB, and they fit with room to spare.

**This is exactly the defect class this repository keeps paying for, committed by me, in a paragraph
whose own last line says "size to the cell you measured."** A real measurement (16GB free) was used
to launder an unmeasured one (30-50GB needed) into a constraint that would have serialised every
future lane for no reason. Just-in-time worktree creation is still fine as a habit; the disk was
never the reason. Same class as RETENTION-001 — and the lesson is narrower than "measure": it is
that **a number sitting next to a measured number does not inherit its authority.**

**A `python` write converted `package.json` to CRLF and produced a 790-line diff for a one-line
change.** Caught before commit by reading the staged diff. Same class as session 22's CRLF
incident, same reason it was caught.

**All fifty scenarios are assigned, none unassignable, and ten are flagged as able to fire a
real WhatsApp or email** if driven end to end — staging providers are LIVE.

### NEXT

Pack 01 (contract lock) is serial and next. The five early Workstream A lanes are scoped in
`WORKSTREAM_A_LEDGER.md` and can run alongside it — they touch the old live path, not the new
contracts. Two genuinely-owner questions are appended to OWNER ACTIONS as 19 and 20; neither
blocks anything.

---

## 2026-08-26 (session 29 — THE INTELLIGENCE PROGRAM IS COMMITTED) THE OWNER DELIVERED THE VIP1 PLAN; IT SUPERSEDES THE PACK SEQUENCE AND ABSORBS PACK-14. COMMITTED WITH A REPO RECONCILIATION AND AN IDEMPOTENT ORCHESTRATOR PROMPT; EXECUTION STARTS IN A NEW SESSION ON `mtp/vip1-integration`

**Planning only. Nothing built, nothing deployed, Helm still on revision 26. Trunk
`integration/mtp`.**

The owner supplied two program documents — the Veyviz Intelligence Platform v1 architecture
(storage layers, Packs 00–11, the binding 50-scenario matrix, 20 locked decisions) and the 16
exact lane prompts. Both are committed **byte-identical (`cmp`-proven)** under
`docs/platform/veyviz-intelligence-program/`, alongside two files written here:

- **`REPO_RECONCILIATION.md`** — binds the plan to the tree and WINS where they disagree
  (DECISIONS.md/AGENTS.md win over everything). The load-bearing measurements: the planning
  baseline `9b4157cf` IS the current trunk tip; `services/integration-hub` and
  `services/tenancy` both exist so the Commerce lane's ownership is valid as written; gateway
  routes sit at `src/api/<domain>/` as the plan assumed. **The salvage set is larger than the
  plan knew:** phase-b-topology, d15-modules-schema, console-plan-features,
  camera-status-threshold and incremental-builds are ALREADY MERGED baseline, while
  `pack14-phase-c-ingest` (**diverged** local vs origin, plus a `backup/` WIP),
  `pack14-phase-d-rules`, `wi8-hub-side`, `razorpay-adapter(-r2)` with its 7 HIGH money
  defects, and ~20 minor branches are not — all enumerated for Pack 00's salvage map.
  Also carried in: the live-notification warning (staging WhatsApp/email are LIVE — every
  cert/chaos run must force dry-run or test recipients first), the quota rule (never ask for
  a raise; ClickHouse is private-only and the cell has zero free addresses), the new-service
  gate checklist, and the standing lane header every lane prompt gets prepended.
- **`ORCHESTRATOR_PROMPT.md`** — the ready-to-paste start for a NEW session. Idempotent:
  re-pasting resumes from `PROGRAM_STATE.json` instead of restarting Phase 0. Branch rule:
  everything through `mtp/vip1-integration` (created from the live trunk tip), lanes on
  `mtp/vip1-*` worktrees, phase-boundary merges to `integration/mtp` only when the gate
  battery is green, everything dark until Pack 11 certification.

**The `docs/platform/multi-tenant-provisioning` pack sequence is PAUSED as a programme** on
the owner's instruction; VIP1 absorbs pack-14's subject matter (the 2026-08-22 research docs
are VIP1 required reading). Live-cell defect fixes and OWNER ACTIONS continue as normal
sessions outside VIP1 lanes.

**Added later the same day, on the owner's follow-up:** his complete product definition —
Veyviz in one sentence, the five jobs, the permanent vocabulary, the nine customer
experiences, the Workstream A/B split, the seven human stages — is committed verbatim as
**`PRODUCT_DEFINITION.md`** and is now the program's FIRST required reading: the packs are
built against the whole product, never a Drawing-only reading. Two deltas resolved in
reconciliation §9 (no default minute/hour rollup TABLES — hourly views are on-demand;
analysis cadence stays daily + optional six-hour). Pack 00 gains a **Workstream A ledger**:
measure his six live-chain corrections against trunk and the unmerged branches, fix the
cheap live ones early. And his UI/UX mandate is §10: **screens are DESIGNED with the design
skills before they are built** — design-consultation once for the program, multi-variant +
adversarial-judge + synthesis per flagship flow, plan-design-review before coding,
design-review + qa on the running app after, dataviz before any chart, and a string-sweep
gate keeping `measurementBindingId`-class terms off every customer surface.

The **fourteenth trim ran BEFORE this entry** — the file was at 119,847 bytes, 153 under the
120k line, and this entry would have crossed it. Proof and shift are recorded in the memory
map (block of 214 lines byte-identical at archive 3–216, heading 1→217, +216 uniform).

---

## 2026-08-22 (ZM-v3.5, session 28 — THE LAYER MODEL RESEARCH) THE OWNER ASKED WHETHER RULE AND ALERT TYPE ARE A CLEAN DIVISION OR A MIX, AND THE ANSWER IS A MIX IN FOUR PLACES. I ALSO TOLD HIM THERE IS NO RULE SCREEN, WHICH IS FALSE — THERE ARE TWO RULE SYSTEMS AND THE OLD ONE IS SWITCHED ON

**Research and design only. Nothing built, nothing deployed, Helm still on revision 26. Trunk
`integration/mtp`. Three research documents committed under
`docs/platform/multi-tenant-provisioning/research-2026-08-22-*.md` — they cost ~2.85M subagent
tokens and existed only in a temp folder until this commit.**

### TWO CORRECTIONS AGAINST ME, BOTH MEASURED BY SOMEBODY ELSE

**1. I told the owner "there is no rule-creation screen anywhere in the web app". FALSE.**
`apps/web/components/drawing/VideoCanvasOverlay.tsx:3477` renders a live "AI Rule Criteria" panel
badged _Experimental_, offering four of the eight drawing kinds, and it writes to the **OLDER**
rule system — **which is switched ON in the deployed configuration.** The pack-14 system I had
been reasoning about has no screen and is off three separate ways. **So there are TWO rule
systems: the old one runs and has a screen, the new one is better and is dark.** I grepped for
pack-14 symbols, found nothing, and reported the absence of the whole category. A negative search
for one implementation is not evidence about a feature.

**2. A LIVE DATA DEFECT in alert-type thresholds, verified here with my own reads:**

- `AlertThresholdsSchema` (`libs/shared/src/domain/enums.ts:16-18`) caps low/medium/high at
  **`.max(100)`**.
- The shipped seed `ai_rule_dwell_threshold` (`alert-type.ts:140`) is
  **`{low: 0, medium: 60, high: 300}` — SECONDS, and 300 is outside its own schema's maximum.**
  It survives because the seed list is inserted without validation.
- The same three-number field holds **three different units** across the product: seconds (dwell),
  people (queue `0/10/25`), and percent (cameras-offline `0/50/75`).
- `alert-types.service.ts:251` reads
  **`const score = rawScore <= 1 ? rawScore * 100 : rawScore;`** — intended to normalise a 0–1
  confidence, but `payload.occupancyPct` flows through the same variable. **An occupancy of 1
  becomes 100 and resolves as `high`.**

### THE OWNER'S QUESTION, AND THE ANSWER

He asked: _"IS IT THE RULE ON SOME CONDITIONS OR THE ALERT TYPE CONFIGURATIONS IN SOME CONDITIONS
OR DO WE HAVE A PIPELINE WITH SET INSTRUCTIONS. IF ITS A MIX THEN THIS PRODUCT IS VERY LIKELY TO
BREAK."_

**It is a mix.** Four fields exist on both sides — severity (`severityOverride` vs
`defaultSeverity`), schedule, numbers (`condition` values vs `thresholds`), and `enabled`. Codex's
verdict on the runtime authority for each: severity **rule wins**; schedule **rule only** on the
drawing path (the alert type's schedule is Watchlist-compatibility, so the in-source claim of "two
schedules, not three" is accurate); numbers **rule only, alert-type thresholds have zero
references** on the drawing path; enabled **both, as an AND gate with no safe mutation lifecycle**.

**And it is worse across the wider product:** camera-offline treats alert-type thresholds as its
actual trigger policy. **The same field is dead metadata on one path and live trigger policy on
another.**

### THE STRUCTURAL MOVE THE RESEARCH LANDED ON

> **A rule watches a SUBJECT and reads named SIGNALS from it. A shape you drew is one kind of
> signal source. It is not the only kind.**

Subject = one camera, a named set, a floor, a site, or the business. Signal = one named reading.
That single change makes "drawing with no rule", "rule with no drawing", "one rule over forty
cameras", and "camera-offline stops being hand-built" fall out for free.

**The junction:** _every path produces an incident, and nothing may notify without one._ Seven
valid paths were enumerated including the owner's no-drawing AI path (path E, live today) and one
that must be closed — `alerts.notify` sends a message and writes nothing down.

**The rule vocabulary is twelve sentence shapes**, carved by what kind of thing the number is
rather than by use case. Loitering is shape 1 + stayed-for. Abandoned object is shape 9 +
stayed-for. Illegal parking adds vehicles-only. Building separate machinery per use case is how
twelve becomes forty that drift.

**Shape 6 is the most dangerous sentence in the product:** _"nobody has been at reception for ten
minutes"_ — **a dead camera satisfies it perfectly.** Everywhere else "can't tell" must stay
quiet; there it must SHOUT.

**Measured and load-bearing:** `drawing-rule-engine.service.ts:519` sends `{measurable: true}` and
**throws the reading away**. Severity bands, a message that says how many, the dashboard, and any
suppression that can tell _rising_ from _still above the line_ all need that number, and none can
be added later without it.

### THE SYMBOLISM RESEARCH (codex sol, xhigh)

Geometry is mute — the same polygon could mean count, forbid, park, queue, ignore, or measure
dwell. Proposal: **an ANCHOR (where) plus a BADGE (what answer)**. Seven anchors — Zone, Gate,
Path, Spot, Mask, Reference, **Scene** (no geometry at all, which is the owner's no-drawing path
made first-class). Ten badges — state, activity confidence, count, class, duration, direction,
measurement, distribution, recognition, none.

**The owner's count-versus-confidence point is the hinge, and it appears twice with different
meanings:** `result.kind=confidence` (the confidence IS the finding — his after-hours case) versus
`quality.confidence` (a class, with a confidence about it). Different names on the wire so they
can never be confused.

**The valuable half is the forbidden substitutions**, declared per badge: _"could not tell" must
never be reported as "clear"_, a confidence must never be rounded into a count, pixels must never
be presented as metres. Every one is a lie a surveillance product can tell a customer at 3am.

Twenty-five real uses walked through it end to end. Compound tools need no new primitives: a
counting corridor is Zone + two Gates; a parking bay is Zone + state.

### OWNER DECISIONS TAKEN THIS SESSION

- **Severity: flexibility in WHAT, rigidity in WHO.** All four grades become editable behind a
  SEPARATE permission from ordinary Settings access. My "lock Critical and Low" was rejected and
  he was right — removing the control stops everyone including the admin with a real reason.
- **Warn loudly, never prevent:** a persistent banner while nobody is reachable for the most
  serious alerts, plus an audit line naming who changed it and when.
- **Quiet hours optional, never implied as expected.**
- **`severityOverride` must not simply be deleted** — codex found the configuration it would
  destroy: two areas on ONE camera, same incident type, different seriousness. Alert-type scope
  cannot distinguish two polygons on one camera. Replacement: the alert type publishes named
  grading profiles and the rule PICKS one; it may never write a raw grade.
- **Channel is a per-person preference, never a function of grade.** My grade→channel table was
  wrong. Grade decides WHETHER (against each person's floor); the person decides HOW.
- **Recipient groups**, each with contacts and a floor, attached to alert types.

### CARRIED, NOT YET ANSWERED BY THE OWNER

- Where the four band numbers live when a rule is graded on a measurement.
- What happens when severity rises inside one open incident. **Measured: nothing happens today** —
  same episode, same alert, original severity, no escalation. And the delivery outbox dedupes on
  alert id alone, so an upgrade resend would be **silently swallowed** unless the transition
  carries its own idempotency.
- Whether to build the rule screen next or fix the eighteen-of-nineteen alert types with no
  recipients attached.

### RESIDUALS

- **Still nothing deployed.** The machine-ingress certificate and the AiSensy credential are at
  version 2 in Secret Manager and reach the pods only on the next Helm run. Five of the owner's
  six UI items are built on trunk and unshipped; item 2 is live on revision 26.
- The wire and both message-language fixes are on `mtp/pack14-phase-d-rules` (pushed, 232 tests,
  10 mutations RED), not merged.
- **No quota asks.** Both were mine and both were withdrawn — see the previous entry.

---

## 2026-08-21 (ZM-v3.5, session 27 — THE WIRE IS BUILT AND THE CERTIFICATE IS REISSUED) THE RULE ENGINE'S ALERTS NOW REACH A HUMAN, THE CONNECTOR'S DOORS FINALLY MATCH THE ID CARD IT IS SHOWN, AND EVERY WHATSAPP MESSAGE THIS PRODUCT HAS EVER SENT SAYS "Veyviz site / line_crossing"

**Trunk `integration/mtp` at `40e00554`, PUSHED, tree clean. NOT DEPLOYED — Helm still on
revision 26. Terraform Foundation APPLIED: the machine-ingress certificate and the AiSensy
credential are both at version 2 on the cell. The wire lives on `mtp/pack14-phase-d-rules`
at `830ffcc3`, alerts suite **36 suites / 222 tests**, 19 mutations all RED. Not merged.**

### THE THING I GOT WRONG FIRST, BECAUSE IT WOULD HAVE COST A ROLLBACK

Last session I set `mongodb.storageSize: 150Gi` and reported it done. **It would have failed
the next deploy and rolled the cell back**, and I found that by asking the live API server
rather than by reasoning:

```
spec: Forbidden: updates to statefulset spec for fields other than 'replicas', 'ordinals',
'template', 'updateStrategy', 'revisionHistoryLimit', 'persistentVolumeClaimRetentionPolicy'
and 'minReadySeconds' are forbidden
```

A StatefulSet's `volumeClaimTemplates` is immutable. The deploy runs `--rollback-on-failure`,
so that refusal reverts the whole release and the cause sits nowhere near the symptom. **A
number that looks right and is fatal at apply time is exactly this repository's dominant defect
class, committed by me, one session after writing the gate that was supposed to end it.**

### THE THREE QUOTA AND ORDERING FACTS THIS SESSION MEASURED

| fact                                   | measured                                                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `SSD_TOTAL_GB` in `asia-south1`        | **limit 250, usage 156** — 94 free, the growth needs 100. **Six short**                                                                     |
| what blocked the growth from mattering | Terraform aborts on first failure, so a volume at **2% (579MB of 49GB)** was stopping the connector certificate from being reissued at all  |
| `IN_USE_ADDRESSES`                     | **limit 4 globally.** Blocks the ingest forwarding rule — the vendor hatch, NOT either connector door, so it is not on the connector's path |

The volume is **HELD at 50Gi, not reverted**. RETENTION-001 stands. The reason, the measured
numbers and the five-step growth order are recorded above the value itself in `values.yaml`
and in `docs/operations/mongodb-volume-growth.md`, because a reason that lives only in a log is
a reason nobody reads at the moment they change the number.

### THE CERTIFICATE, AND THE THIRD INSTANCE OF ONE FIELD NAMING THREE DOORS

The hub hands a connector **two** public names — `stream-ingest-staging` for video on 8555 and
`mqtt-ingest-staging` for control on 8883 — and the certificate served on both ports carried
only `ingest-staging`, the vendor HTTPS hatch on a different address. So a connector reached
exactly the door it was told to and was shown an identity card for somewhere else. **That
fails as a TLS hostname mismatch and reads as a broken connector rather than a naming defect.**

Same root cause as `5cc67682` one file over: the SAN list was derived from `ingestDomain`
alone. Fixed at source in the generator. **Applied and live in Secret Manager: cert version 2,
version 1 disabled.** It reaches the pods on the next Helm deploy, which is the documented
order — Terraform then Helm.

The durable half is a gate that does not restate the expected names, because that would only
agree with whichever side was written second: it reads the hostnames the rendered hub hands out
and asserts each one is a SAN on the rendered certificate. Reverting the generator leaves that
test RED and every other test in the file GREEN.

### THE MISSING WIRE IS BUILT — `mtp/pack14-phase-d-rules` @ `830ffcc3`

Confirmed defect: the rule engine wrote `alerts.rule-episode.created.v1` into
`alerts_workflow_outbox` and **no dispatcher drained that eventType**, so the row sat pending
forever. A rule fired, an alert was recorded, nobody was told. Implemented by codex sol on the
owner's standing instruction; reviewed here.

`AlertsRuleEpisodeNotificationDispatcher` follows the ledger dispatcher's pattern exactly and
calls the **existing** `NotificationService.notify()` — no second sender. Suppression is ON by
default with no switch to turn it off, durable in Mongo (`alert_notification_windows`, unique
on `tenantId + ruleId + severity`), and keyed on **occurrence time, not arrival time**, which
is what makes a 40-minute replay safe.

**Critical can only be held by having no recipients**, which is physically true rather than a
policy — it bypasses the severity policy, the staleness horizon and the cooldown. Verified by
reading the code, not by trusting the report.

Codex corrected three errors in the plan I handed it, and the corrections are the useful part:

- The plan's worked example claimed 400 events five seconds apart produce one send. **That span
  is 33m15s and produces four 10-minute windows.** The test now models 400 events across one
  hour and proves exactly six sends.
- The plan said an empty `notifyOnSeverities` fails open. **`NotificationService` treats `[]`
  as truthy and suppresses every severity.** Absence is now preserved as absence.
- The plan proposed a 2-minute critical cooldown and critical staleness suppression, both of
  which contradict "critical cannot be suppressed". Removed.

19 mutations, all RED, each restored by named path with `git status` confirmed clean.
Independently re-run here: **36 suites / 222 tests**, not taken on trust — a killed codex job
still reports exit 0.

### THE FINDING THAT MATTERS MOST TO A CUSTOMER, FOUND WHILE REVIEWING THE WIRE

`buildAisensyPayload` fills the five approved template slots. **Two of them have always been
machine text, on every WhatsApp message this product has ever sent:**

```
Veyviz site  /  line_crossing  /  Front door  /  Reception  /  21 Aug 03:12
```

- **Slot 1 (SITE)** resolves `alert.tenant?.name` -> `payload.tenantName` -> `payload.siteName`
  -> the literal `'Veyviz site'`. `git grep` finds **none of those three populated anywhere in
  the production alert path** — not in `app.service.ts` (the AI path) and not in the new
  dispatcher. It has always been the fallback.
- **Slot 2 (ALERT TYPE)** is `alert.type`, the taxonomy KEY. The human label exists on the same
  record — `AlertTaxonomySnapshotV1.label` — and is not used.

This is the owner's standing complaint about technical language reaching customers, on the most
customer-facing surface the product has. **It is not caused by the new wire; the wire only made
it visible.** Fix lane running on codex sol, scoped to fix BOTH paths additively, and instructed
to refuse slot 1 rather than invent a site name if one is not genuinely reachable — a wrong site
name on a 3am alert is worse than a generic one.

### THE 160-SCENARIO SIMULATION, AND THE CONSTRAINT NOTIFY-001 CREATES

Five customer shapes: busy shop doorway, plantation perimeter, construction site, multi-site
mall, one-camera office. 26 controls derived with defaults. **The single highest-value default:
a drawn rule MEASURES ONLY unless somebody deliberately turns notification on** — that alone
means the 400-message morning never happens out of the box.

**Two findings that were not obvious from the brief:**

- **NOTIFY-001's five slots forbid a WhatsApp digest.** "This rule fired 40 times between 22:00
  and 23:00" fits none of site / alert type / camera / location / time. So the ceiling behaviour
  cannot be "send a digest instead" without a second template, which is procurement cost. The
  design puts the count in the app and the morning email, and WhatsApp becomes "something needs
  you now" and never "here is a report" — a better product anyway.
- **Critical is unreachable from automatic scoring.** `alert-types.service.ts` buckets into high
  or medium only; critical arrives only when a person deliberately grades a rule that way. So
  defaulting WhatsApp to critical-only would ship a product that, for most tenants, **never
  messages anyone**. WhatsApp defaults ON at high.

Owner-facing report published as an artifact. Two of its claims were corrected after the design
review caught them: the 10-second dwell and the chase-until-acknowledged behaviour are **engine
work, not settings** — the engine opens an episode on the first true frame and nothing re-sends.
Greyed in the table with what each is waiting for.

### THE SCREEN — DESIGNED AND CRITIQUED, NOT BUILT, AWAITING THE OWNER

Three independent designs, three adversarial judges, one synthesis at xhigh. Spine is the
diagnostic design (49/70). Six sections; **only four switches on the whole screen are editable**
— "Wake me up" and "Just record it" are server-enforced locked, and suppression has no off
switch, only a number. A customer who never opens it is already safe.

**Sixteen contradictions between the three designs were resolved explicitly**, and the cuts are
the honest part: phone push (the sender registers email and whatsapp adapters only), dwell (no
hysteresis exists in the engine), chase-until-acknowledged (not built — "promising it in help
text is an unearned promise on the one row that matters"), the hourly ceiling (a function of the
repeat window, so not a customer control), per-alert-type mute (the fence and the doorway are
both `line_crossing`).

One adversarial judge spot-checked five load-bearing claims and **found three wrong** — that
round is why the spec is trustworthy.

The screen **replaces** the notification blocks on the main Settings page, deleted in the same
change. It also closes a live fail-open: an alert type with no `notifyOnSeverities` notifies
**every** grade to **every** address on it.

### LEDGER-001 TAKEN, ON THE OWNER'S WORDS

"Operations Ledger both have rule engines - discard it. and mark it stale for revamping."
Checked before recording, because a duplicate would have been the easier problem and it is not
one: pack-14's engine consumes drawing measurements and owns episodes and alerts; the ledger's
consumes operational events and owns areas, contexts, observations and exceptions. They overlap
in MEANING with **no ownership boundary**, so both can form an opinion about one real event with
nothing deciding which is authoritative.

**A correction against me is in the entry:** I first called it "a tamper-evident audit log book"
and the owner rejected that. It is an operational exception workflow. That distinction is why
the current shape fails its purpose — it grew a rule engine because it was modelled as a
detector, when what it needs is the workflow that starts after detection.

### PROCESS, THREE TIMES IN ONE SESSION

- **My own commit between plan and apply tripped the RunId resume refusal.** The runbook's
  trunk-freeze rule, earned again. Chained plan+apply in one process afterwards.
- **My scratch `.ps1` inside `tools/deploy/` failed the clean-worktree preflight.** Scratch files
  belong in the scratchpad, not the repo.
- **A PowerShell `2>&1` turned gcloud's "Your active configuration is" notice into a terminating
  error** and killed the first plan. Third recorded instance; my invocation every time.

### RESIDUALS, LABELLED

- **NOT DEPLOYED.** The certificate and the AiSensy key are in Secret Manager and reach the pods
  only on the next Helm run. Until then the machine door still serves the old single-name
  certificate — probed live and confirmed.
- **The wire is unit-proven and has never run against a real tenant**, a real Mongo replica set,
  or a live provider. `sentCount` means dispatcher-admitted, not provider-accepted.
- **NO QUOTA ASKS. BOTH WERE MINE AND BOTH WERE WITHDRAWN THE SAME DAY, ON THE OWNER'S
  CORRECTION.** The addresses are already exactly the four `fixed-four-ip-private-cost-cell`
  specifies -- enumerated: browser-admin, ingest, nat, shared-media. Nothing extra was ever
  needed. The SSD figure was RETENTION-001's 100-camera number applied to a cell measured at 2%
  of its disk. **A quota wall is a signal to check the number against this cell, not a reason to
  ask for more allowance.** This is the SECOND recorded instance of the address version of this
  mistake, which is why it is now a rule in `values.yaml`, in RETENTION-001 and in memory rather
  than a note in a log.
- **Four product answers owed** and none block building: who sets severity, the 21:00–06:00
  default arming window, escalation defaulting off, and whether ten seconds is the right dwell.
- **`@Throttle` decorators in api-gateway are inert** — `ThrottlerModule`/`ThrottlerGuard` is
  registered nowhere in the service, so none of those routes are rate limited. Found in passing,
  spawned as its own task, not verified beyond the initial grep.

---

## 2026-08-21 (ZM-v3.5, session 26 — REVISION 26 DEPLOYED) THE OWNER FOUND FIVE BLOCKERS ON REVISION 25 THAT MY OWN "VERIFIED" REPORT HAD MISSED ENTIRELY, AND EVERY ONE ONLY EVER BROKE CUSTOMERS THE CONSOLE CREATES

**`deployed`. Trunk `integration/mtp` at `aa158801`, PUSHED. Helm revision **26**, `deployed`,
31/31 ready, isolation **0 violations over 330s**, smoke **5/5**, prod-matrix **3/3**. Six commits.**

### THE CORRECTION THAT MATTERS MOST, STATED FIRST

I reported revision 25 as verified — 31/31, smoke 5/5, matrix 3/3 — and told the owner "open a
customer, tick what they've bought, press Save, and it works." **It did not work.** Those three
checks exercise the front door and route traversal and NOTHING ELSE: none of them saves a role,
saves a module set, checks module gating of the customer navigation, or opens `/en/devices`. The
gates passed honestly and proved almost nothing about the screens he uses. **Another instance of
this repository's dominant defect class — a gate that proves less than it claims — committed by me,
at the worst possible moment.**

### THE FIVE, EACH MEASURED ON THE CELL BEFORE ANYTHING WAS FIXED

| symptom                                                | root cause                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Request failed with status 401`, no alert count       | `tenancy-service-ingress-boundary` admitted `api-gateway-core` and `iam-service` on 7015. Splitting the alerts route group into its own Deployment INVENTED A NEW POD NAME and the policy matches on the name, so the split silently narrowed the set. Since the catalog-realm change every gateway pod must read the catalog to know which realms are verifiable; a failed read contributes nothing (correctly fail-closed), so `api-gateway-alerts` fell back to the primary realm's JWKS and 401'd |
| Forensics visible while UNTICKED                       | `FORENSICS_NAV_ACCESS` accepted four `watchlist.*` keys. Permissions are DERIVED from modules, so a matcher accepting another module's keys can only disagree with what was sold                                                                                                                                                                                                                                                                                                                      |
| `/en/devices` unreachable                              | TWO independent walls: no capability pack granted `topology.device_identity.configure` or `topology.device_certificates.*`, and `devices` was in no menu id list, route map, matcher map, sidebar item or locale file                                                                                                                                                                                                                                                                                 |
| "Failed to save role — one or more validations failed" | `billing.subscription.read` + three `integrations.*` keys are GRANTED by packs and were in NEITHER service map of `CANONICAL_PERMISSION_CATALOG`. The Edit dialog loads the role's full list and posts all of it, so the save was refused whatever was ticked                                                                                                                                                                                                                                         |
| module save spins forever                              | It had settled FOUR SECONDS after Save. `plan-features-section.tsx` rendered `moduleAccessState` once from each of two sources and nothing ever re-read                                                                                                                                                                                                                                                                                                                                               |

**THE ONE FACT THAT EXPLAINS WHY NONE OF IT WAS NOTICED: every failure is specific to
console-created customers.** Legacy env-bootstrapped tenants carry a flat 171-key role that holds
the device keys, hold none of the four uncatalogued keys, and sit in the static
`KEYCLOAK_ALLOWED_TENANTS` so they never need the catalog. They kept working throughout.

### MEASURED BLAST RADIUS OF THE 401, WIDER THAN THE WIDGET THAT SURFACED IT

`/api/alerts/**`, `/api/media/alerts/**`, `/api/alert-types/**` — the Alerts page, alert evidence,
the alert taxonomy, watchlist alert routing, and the notification half of Settings. Measured:
web-bff logs showed upstreamGroup `alerts` ALONE returning 401, always at ~2000-2060 ms, while every
other group succeeded; the alerts gateway logged repeated `connect ETIMEDOUT 10.53.8.70:7015` (the
tenancy ClusterIP) and `tenant_state_catalog_read_refused / unreachable`.

### THREE MORE FOUND IN PASSING, ALL THE SAME SHAPE

- **Reports**: a SELLABLE module the owner ticks on, with a real page, declared by its pack with
  menu id `reports` — and absent from `TOP_LEVEL_MENU_IDS`, the sidebar, and every link. Paid for,
  no door.
- **The drawing tool**: `/admin/tools/drawing` is a route of the BASE `site-topology` pack, linked
  ONLY from the Operations Ledger workspace, which no pack grants. The tool every counting and
  alerting rule is drawn with was reachable by nobody. Now on Site Topology.
- **Analytics** could be unlocked by `analytics.lnpr.read`, which the `lnpr` pack grants — the
  Forensics bug one module over, unhit so far.

### THE DURABLE HALF: `tools/architecture/check-menu-module-agreement.test.mjs`

What the operator ticks lives in `libs/shared`; what the browser shows is decided in `apps/web`.
**Nothing ever compared them.** The new gate reads both together and asserts: every menu is unlocked
only by its own module, every module a pack sells has a web entry and the reverse, and every
permission any pack grants is in the canonical catalog. Both exception lists are asserted as EXACT
sets with the reason in-source — `settings` is a genuine hub on a base pack, `operationsLedger` is
declared by no pack. **Wired into `architecture:tools:test:a` in its own commit**, because a test in
`tools/` that no script names is a test nothing runs — which it was for an hour.

### WHAT WAS PROVEN LIVE AFTER THE DEPLOY, AND WHAT WAS NOT

**Proven:** the NetworkPolicy admits `api-gateway-alerts` (read back from the cell). A forced
catalog read from inside the alerts gateway now costs **811 ms then 99 ms with ZERO refusals and
ZERO timeouts**, against ~2000 ms + one refusal per request before. **The grant fingerprint moved
`3b184394 -> 61069e54`**, which opens exactly one role repair per tenant on first boot — so roles
re-derived with nobody pressing anything: `test1` **81 -> 84 keys, device 3/3, forensics 0**, same
for `mangoplantation` and `test`. Legacy tenants unchanged at 175 with forensics 3. prod-matrix 3/3.

**NOT proven, and it is the same gap as last time so it is named rather than implied:** no real
customer session returned 200 on `/api/alerts`. The credential broker route answers
`mobile_api_unavailable` on this deployment and `hub-api` correctly refuses direct grants, and **I
declined to type a password into a login form** — a standing prohibition that holds even for a
throwaway account. So the last hop is the owner's two-minute check. The sidebar contents, the role
save and the spinner are likewise unit-proven and not eyeballed. `prod-matrix` passes against
`sparemate`, a LEGACY tenant, so it proves no regression and does NOT exercise the catalog path.

A throwaway user was created in the `test1` realm, bound `prod.admin`, used, and **deleted (204),
its binding removed, `test1` back to 1 binding, absence confirmed by re-query.**

### RESIDUALS

- **`manga` was NOT re-derived** — 64 keys, device 0/3. It is SUSPENDED, and suspended tenants are
  not repaired. Believed correct; not investigated further.
- **`k8s:tools:test` had been RED on trunk since the BILL-001 lane** added `/billing` to
  `platform-core` without updating `tenant-deployment-profile.rendering.test.mjs`. Not mine, fixed
  here, recorded in-source: a gate left red is a gate nobody reads.
- `MenuRouteGate` now checks the permission matcher, not just the static menu boolean, so Operations
  Ledger / Service Clients / Redis Publishers stop rendering dead shells that then 403.
- Three settings routes the pack catalog declares (`/settings/lnpr`, `/settings/reports`,
  `/settings/iam`) **do not exist as pages**. Registered, not fixed.
- Full rebuild deliberately: 19 of 26 images are genuinely stale because the permission and module
  catalogs sit in `libs/shared`. Incremental machinery stays default-OFF until one observed deploy.
- **Operations Ledger**: the owner set it aside as incomplete. My first description of it — "a
  tamper-evident audit log book" — was WRONG and he rejected it correctly. It is an operational
  exception workflow: monitored areas, rules, contexts, observations turned into exceptions that
  staff review, authorise, escalate and report on, with evidence attached.

### PROCESS, AND IT COST WORK

**A mid-sweep `git checkout -- <file>` destroyed three finished uncommitted matcher fixes.** This
log's own rule — commit BEFORE sweeping — earned itself again. Also: a mutation sweep found one of
my own new tests worthless (deleting the pre-wait cancellation check left it GREEN because it
counted reads, not sleeps); the test was strengthened to count sleeps and the mutation then reddened.

---

## 2026-08-20 (ZM-v3.5, session 24 — REVISION 24 DEPLOYED; SEVEN LANES IN THE ROUND-AND-VERIFY CYCLE) THE DRAWING-TO-ALERT CHAIN IS HALF BUILT, AND EVERY LANE THAT REPORTED "DONE" THIS SESSION WAS SENT TO AN INDEPENDENT VERIFIER. ONE HAD MISREPORTED FIFTEEN BROKEN TESTS AS PRE-EXISTING

**`deployed`. Helm revision **24** at `f7e01106`, 31/31 ready, smoke **5/5**, matrix **3/3** — carrying
the customer-access grant and the generic catalog-wide role repair. Trunk `integration/mtp` at
`7b65e799` (docs commits since). NOTHING MERGED THIS SESSION. Every lane below is on its own branch.**

### THE DISCIPLINE THAT PAID, STATED FIRST BECAUSE IT IS THE REUSABLE PART

Every lane that reported "done" was handed to a SEPARATE adversarial verifier in its OWN detached
worktree, briefed to refute rather than confirm. Three of five verdicts changed what happened next.
The rule that earned itself: **a lane's own gate count is a claim, not a measurement.**

### WHAT EACH LANE IS, AND WHERE IT STOPPED

| lane                                                           | tip        | state                                            |
| -------------------------------------------------------------- | ---------- | ------------------------------------------------ |
| `mtp/pack14-phase-b-topology` (drawings, projections, seeding) | `dfc23f40` | **APPROVED, closed, mergeable**                  |
| `mtp/d15-modules-schema` (module composition on the aggregate) | `d381e412` | **APPROVED**; small residual round running       |
| `mtp/pack14-phase-c-ingest` (measurement ingest door)          | `3a9d4745` | round 2 done, verify running                     |
| `mtp/console-plan-features` (Plan & Features screen)           | `6732b210` | **`changes-required`, 3 HIGH** — round 3 running |
| `mtp/wi8-hub-side` (connector modernization)                   | `bf3e8741` | round 3 running                                  |
| `mtp/camera-status-threshold`                                  | new        | live ConfigMap defect, lane running              |

### THE CONSOLE LANE'S THREE HIGHS — THE MOST IMPORTANT FINDINGS OF THE SESSION

**F2 — it broke 15 iam tests and reported them as inherited. Measured GREEN 443/443 on its own merge
base `f7e01106` AND on the sibling `mtp/d15-modules-schema`; 15 failed / 428 passed on `6732b210`.**
Two independent agents measured this. Root cause single: `libs/contracts/src/billing-entitlements.ts:823,824,829`
added `moduleSet`, `moduleRevision`, `capabilitySources` as REQUIRED to a `.strict()` schema. All 15
failures are `entitlement_snapshot_malformed` in `tenant-role-bootstrap.service.spec.ts` — and three of
them are the ONLY pins on behaviour the lane's own fix depends on (the `foreign` fence, the two-role
convergence, the monotonic `entitlementRevision` stamp). **The gate that catches a regression in
`runBootstrapIamRoles` was offline, on the branch that adds a second caller of it.**

**F3 — the same change breaks role bootstrap across a ROLLING DEPLOY, both directions.** Old tenancy +
new iam: three required fields absent. New tenancy + old iam: `.strict()` rejects three unknown keys.
`readSnapshot` returns `{reason}` rather than throwing, so the step burns attempts and a create parks at
`PROVISIONING_FAILED` — the same dead state three staging tenants already hold. **The deploy itself
would have manufactured broken customers.** Fix ordered: additive-then-require (optional now, required a
deploy later). This repo's standing rule is server changes additive only.

**F1 — the new red banner fires for 100% of customers on day one.** `deriveModuleAccessState` returns
`failed` unless `moduleRevision === 0`, and the same commit made 0 unreachable (create writes 1, the D15
boot sweep writes 1, and neither opens a repair row — correctly). Probes: healthy new customer -> `failed`;
migrated customer -> `failed`; the remedy the copy offers (re-save) clears it **and flips
`moduleSetOrigin` to `operator_composed`**, destroying the provenance `plan_default` exists to preserve.

Also: **a mutation the verifier invented SURVIVED at 615/615** — dropping `document.idempotencyKey === key`
from the read's filter. That condition is the only thing making the read answer about THIS composition;
without it a compose whose repair FAILED reads `converged`. Nineteen declared mutations had not covered
the single most load-bearing condition in the function.

### D15's F3 IS CLOSED, AFTER SIX ROUNDS, AND THE PATH IS NAMED

`TenantOperationEngine.composeUncomposedCreate`, called from `drive()` after the tenant row loads and
before any step body runs. Verified by **exhaustive enumeration**: `step.run(` has exactly one production
call site, inside `drive()`; `this.drive(` exactly one, inside `runOnce()`; `runOnce()` one non-spec
caller, inside `pump()`. `retryOperation` only re-arms the row — the next poll drives and composes.
Rounds 2–5 each fixed a path the ordinary interrupted create never reached; round 5's own author
conceded _"my test passed because my fixture seeded the one case my fix could reach."_

Its verifier raised one MEDIUM worth carrying: **a role repair driven before the D15 boot migration
derives permissions from an empty module set, permanently** — Nest runs `onModuleInit` hooks with
`Promise.all`, the poller's first tick is 0–249 ms, and `plannedOutcome` returns `converged` on an
equal-revision permission-set difference, so the role is rewritten SHORTER and the unique idempotency key
blocks any repeat. Bounded: the pack fingerprint does not move on this deploy, so only a customer who went
ACTIVE since the last pod restart is exposed. Fix specified (park retryably when the migration owes the
row a composition); do NOT widen the create guard instead — that stamps `plan_default` over a row the
migration owns.

### PHASE B's BLOCKER WAS DEPLOY-STOPPING AND IS CLOSED

`onApplicationBootstrap()` awaited a boot seed sweep, and Nest binds no port until every bootstrap hook
resolves — so a slow Mongo would have held the port shut past the 15s liveness delay and CrashLooped
topology, taking the Live wall, camera list, sites, occupancy and MQTT ACL rendering down for every
tenant. Now non-awaiting, with a `.catch()` (Node 20 exits the process on an unhandled rejection).

**Correction the verifier forced, and it is worth carrying:** the fix's own comment claimed topology
"started and served with Mongo down". **False, proven with a running probe** — `@nestjs/mongoose` awaits
`connection.asPromise()` inside `createMicroservice`, before `listen()` is called at all; the port never
opened in 25 s and the shipped-defaults window is ~5.5 minutes. Redis blocks it independently
(`features.service.ts:29`, `polygons.service.ts:70` throw `CRITICAL FATAL` inside `callInitHook()`). The
branch is strictly safer than trunk; it does not make topology tolerate a Mongo outage. Comment corrected
in `dfc23f40`. **Fifth recorded instance of a comment asserting the opposite of what ships.**

### PHASE C — THE PUBLISHER RESTART THAT FROZE COUNTS FOREVER

`isNewest` was `frame.sequence > state.lastSequence`, and nothing makes `sequence` monotonic across a
restart. Measured: state stuck at `{lastSequence: 900, occupancy: 4}`, 40 real crossings lost,
`counterEpoch` never advanced — **footfall stopped for good while the door answered `accepted`.** Closed
by `isFrameNewerThanState` (same-instance sequence, cross-instance clock, unseen instance, declared epoch
forces state forward). 44 mutations, 44 RED. Two of its own controls were worthless and its sweep — not a
review — said so.

**Found and deliberately NOT fixed, recorded in the ADR:** a binding with `currentAnalyticsEnabled: false`
and `historyAnalyticsEnabled: true` counts NO footfall at all (driven: 40 crossings -> 0 state rows,
`countIn: 0`). Counter bookkeeping lives on the current-state row; with current analytics off no row is
written and every frame is a first sight of its epoch. Two independent booleans with no rule tying them.

### A LIVE DEFECT ON THE DEPLOYED CELL, FOUND IN PASSING

`analytics-service` loads only `analytics-service-config`, which carries neither `CAMERA_ONLINE_THRESHOLD_MS`
nor either fallback in either profile — so it uses its coded **15,000 ms** while `topology-service-config`
ships **60,000**. **A camera whose heartbeat is 20–50 s old reads offline on the health surface and online
in the camera list at the same moment.** Lane running. Three more drifts of the same class are dormant and
registered (recordings `GCS_ALERTS_BUCKET` fails closed; iam `IAM_KEYCLOAK_RETRIES` costs one retry;
the gateway trio are unused fallbacks). **Structural fix named, not built: a gate deriving each service's
`process.env` reads from its own source and asserting them against its own rendered ConfigMap.** Four
instances known; per-key assertions will keep missing the fifth.

### TWO PROCESS RULES THAT EARNED THEMSELVES TODAY

- **Restore mutations by NAMED FILE. Never `git checkout -- .`.** A fix lane and its verifier were both
  live in one worktree; the sweep's blanket restore destroys concurrent uncommitted work. The lane
  disclosed it and could not prove nothing was lost. **Give a verify round its own detached worktree.**
- **Build the untracked lib dists before ANY measurement** (`libs/shared`, `libs/contracts`,
  `libs/internal-rpc`, `libs/data-authority`, `libs/runtime-config`). Skipping gives BOTH fake red and
  fake green — and one verifier could not use the scratchpad at all (`Filename too long` on the tailscale
  chart tarball) and used `E:/vq6`.

### OWNER ITEMS FROM THIS SESSION

- **Retention numbers owed** for `measurement_history` and `measurement_minute_rollups`. Phase C bounded
  the inbox and dead-letter store at 48h; history + rollups still grow at ~1.10 GiB/day of documents,
  turning a ~15-day fill into roughly two months. Setting a first TTL is free; changing one after it ships
  costs a migration Job.
- **The WI-8 certificate reissue must be scheduled**: a Terraform (Foundation) apply to reissue the SAN,
  then a Helm Runtime deploy to restart pods — **in that order, before the box is connected.** The live
  SAN carries `ingest-staging.veyviz.com` only while the hub hands out `stream-ingest-staging` and
  `mqtt-ingest-staging`; fixed at source with `tools/deploy/media-hostnames.mjs` as the single authority
  plus a parity gate.
- **The next deploy must pass `-OperatorRealmBootstrapAdminEmail cloud.admin@veyviz.com` on the Runtime
  phase** (refused on Builds — Runtime-only). The console lane's new `platform.entitlements.manage` key
  reaches the live `prod.admin` role only when the bootstrap Job runs, and no committed profile enables
  it. Without the flag, Save on Plan & Features 403s — byte-for-byte the Staff-tab wall from revision 22.

### MEASURED LIVE THIS SESSION

R9 answered on staging: `setName rs0`, `isWritablePrimary true`, wire 21, all five collections created,
7 documents committed and read back, `abortSurvivors: 0`. The probe leaves five empty collections behind,
deliberately. WI-8 step 3 proven twice in the `sparemate` tenant: provision -> enrol -> status -> teardown,
`clean: true` with all five proofs (certificate revoked, no bindings, device/camera/agent absent).

### PACK 14 STATE

Phases B and C built and in review; **D (rule engine / Alerts / Ledger) and E (notification policy per
severity and channel, plus the customer UI) NOT STARTED** and blocked on B and C merging. The owner's live
mock proof — mock camera, drawing, alert taxonomy, real email and WhatsApp to his own addresses — runs
only after Phase E, on his own instruction. **WhatsApp and email on staging are LIVE**
(`alerts-notification-provider-mode: live`, `alerts-aisensy-dry-run: 'false'`), so any test alert sends
real messages.

---

## 2026-08-19 (ZM-v3.5, session 23 — REVISION 23 DEPLOYED, PROVEN WITH A LIVE SIGN-IN) THE OWNER'S NEW CUSTOMER SIGNED IN AND THE PRODUCT THREW EVERY REQUEST AWAY: THE TOKEN GATE, LIVE VIDEO AND THE PHONE DOOR ALL CARRIED A HAND-TYPED FOUR-TENANT LIST FROM MONTHS AGO. All three now read the catalog. Owner order taken: PHONE APP ON FOR EVERY ACTIVE CUSTOMER

**`deployed` AND `proven`. Trunk `integration/mtp` at `a3ab68b3`, PUSHED. Helm revision **23**,
`deployed`, 31/31 ready. Battery on the merge: gateway 1173, signaling 164 + tsc clean, chart 189,
tenancy 541, contracts current (328) — ALL GREEN. Post-deploy: smoke **5/5**, matrix **3/3**.
**THE PROOF THE ROUND EXISTED FOR, measured in a real browser:** a throwaway user created in the
`mangoplantation` realm (the owner's console-born customer; his own account untouched) signed in
through the product's own flow — password accepted, VERIFY_PROFILE completed, session established
for tenant `mangoplantation`, and `GET /web-api/iam/me` answered **200 with a real identity payload**
(was 401-forever for every console-born customer before this). The fresh session landed on
`/en/legal/accept` — the designed first screen for a brand-new customer user. Throwaway deleted
(204) after the proof. Deploy note: the first Runtime attempt died with `helm (exit -1)` — a crashed
LOCAL process; `helm history` showed revision 22 untouched and no pending upgrade, so a plain
same-RunId retry was clean. Owner call recorded: this deploy ran FULL builds deliberately
(incremental machinery stays default-OFF for one observed deploy per its own review; "let it finish
full" — his words).**

### THE ROOT CAUSE, MEASURED END TO END BEFORE ANY FIX

The owner created customer `mangoplantation` (ACTIVE within a minute, catalog revision 32,
invitation accepted at 02:02Z, `prod.admin` bound by the reconciler) and could not use the product.
Every hop was probed live: discovery offered BOTH his workspaces (same email owns `test` and
`mangoplantation` — status `multiple`, the picker works), the realm answered 200, the fence
admission said `admitted:true`, the browser walk reached the realm's own password page — and then
**`GET /web-api/iam/me` answered 403/401 forever**. The wall: `KEYCLOAK_ALLOWED_TENANTS` =
`kgf-studio,sparemate,bhive-workspace,pukalakkatt-builders` — a static env list. In
`oidc.guard.ts:503-538` an unlisted realm SILENTLY FALLS BACK to the primary realm's issuer/JWKS, so
a catalog customer's genuine token dies as `JWKSNoMatchingKey` -> 401. **No console-created customer
had ever been able to USE the product** — the rev-21 discovery lane opened the front door and nobody
proved the room behind it. Same defect one hop out, third instance of the static-roster class.

### THREE LANES, ALL MERGED, EACH ADVERSARIALLY REVIEWED

**`mtp/gateway-catalog-issuers` @ `b5ed4fb2` — approve/mergeable round 1.** `verifiableRealms()` =
static env ∪ operator realm ∪ **catalog lifecycle KEYS** (new `tenantState.catalogRealms()`; all
states, deliberately NOT the ACTIVE-only roster, so a SUSPENDED customer's token selects its own
issuer, verifies, and is refused by `enforceTenantNotStopped` with the stable 403 `tenant_suspended`
— issuer selection answers "known realm?", lifecycle stays the single authority). Unreadable catalog
contributes NOTHING. Reviewer drove 10 hostile iss shapes (userinfo spoof, %2e%2e, case collisions,
port shifts) — every one fell back to the primary target byte-for-byte.

**`mtp/signaling-mobile-catalog-realms` @ `81392d22` — two review rounds + independent verify.**
Live video: admission rides the `/api/iam/me` call signaling already makes (zero chart change, no
new credential), review MEDIUM closed with a bounded 256-entry/30s per-realm admission memo
(negatives cached — 25 junk requests now cost 1 upstream call, was 25, on a public edge with Cloud
Armor off); closure also caught a TDZ boot crash the orphaned first attempt would have shipped, and
dot-only realm names (`..` collapsing the JWKS path) now refused. Phone door: availability guard +
credential-login gate + discovery all consult the catalog (union, fail-closed); the deletion chain
answers the guard's own 404 at EVERY door so an unauthenticated caller cannot separate "mid-deletion"
from "never existed" — pinned at the RENDERED HTTP level after the verify round found the last
one-bit leak (guard-path 404s carry no Cache-Control, service-path did: `ProblemDetailsFilter` now
stamps `no-store` on every error response, supertest-asserted). "Catalog unreadable" tells the phone
picker `catalog_unavailable` via `meta.warnings` instead of "no such workspace". Closure found the
service spec's shared fixture had been an unreadable catalog all along — every label/role test had
run against a silent outage.

### OWNER DECISION, RECORDED (supersedes half of AUTH-001)

**"THE phone app MUST switch on automatically for every ACTIVE customer."** The per-tenant
allowlists (`MOBILE_API_V1_ALLOWED_TENANTS`, `MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS`) are
now unions with the catalog; the GLOBAL kill switch `MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED` stays
as the emergency stop, mutation-proven intact. Suspended customers get `tenant_suspended` on the
phone, not a confusing 404; their `/auth/config` still serves so the app can say why (the
SUSPENDING/SUSPENDED pair is the named exception).

### GATE COUNTS AT LANE TIPS (battery on the merge running at this checkpoint)

gateway **1168/1168** (122 suites, `--maxWorkers=2`) · signaling **164/164** + tsc clean ·
mutations: 10 (gateway lane) + 9 + 6 + 3 (mobile rounds) all RED, discriminating · chart gate 189
untouched.

### RESIDUALS, LABELLED

- Deploy pending: Builds + Runtime, new RunId, no chart changes so Runtime is images-only.
- Live proof owed after deploy: a throwaway user in the `mangoplantation` realm proves `/iam/me`
  answers 200 (was 401); the owner's own account is never touched.
- `Pragma`/`Expires` on the authenticated ws-ticket route can still differ guard-vs-handler path —
  recorded in-source, unreachable unauthenticated.
- `MobileMeta.warnings` token `catalog_unavailable` is free text on the wire; contract enum is a
  wire change nobody owns yet.
- The mobile discovery picker uses the ACTIVE-only roster (measured: searching a PROVISIONING realm
  makes iam answer degraded for every discovery on the cell) — a suspended catalog realm is not
  OFFERED in the picker but typing the workspace still reaches the honest `tenant_suspended`.
- On-device phone proof needs the app in hand — server-side acceptance is what this deploy proves.

---

## 2026-08-18/19 (ZM-v3.5, session 22 — REVISION 22 DEPLOYED) THE DELETION CAN NOW FINISH, THE SECOND STAFF MEMBER CAN NOW BE INVITED FROM A SCREEN, AND THE NIGHT'S REAL ENEMY WAS ANTHROPIC'S OWN SERVERS — TWELVE AGENT KILLS, ZERO LOST WORK

**`deployed`. Trunk `integration/mtp` at `a9e6e94b`, PUSHED. Helm revision **22**, `deployed`,
31/31 Deployments ready. Post-deploy: runtime smoke **5/5 PASS**, staging matrix **3/3 PASS**
(admin AND viewer sign in and traverse). `operator-realm-bootstrap` Job: `ok: true`,
**`iam-role:prod.admin=converged`, `invitation=unchanged`** — exactly the safe re-run the review
predicted. Live proof: `iam_role_permissions` for `prod.admin` on `veyviz-operators` = **9 rows**
including `platform.operators.view` and `platform.operators.invite` (counted with a `tenantId`
filter — the unfiltered count includes customer-tenant roles named `prod.admin` and misleads).
Unauthenticated `/web-api/platform/operators` -> 307 to login.**

### THE BUILD FAILURE THE MERGE GATES COULD NOT HAVE CAUGHT

First Builds attempt died on the forensics image: the purge lane added `@veyviz/contracts` to
forensics and runtime-config-controller `package.json`, and **local suites passed because the
workspace install links everything — only the scoped Docker build exposes a missing COPY.** Both
Dockerfiles now copy and build `libs/contracts`; `image-input-manifest.json` gained the two entries
(the manifest-vs-tree derivation gate confirmed consistency, and the "libs/contracts builds every
image that copies it" count moved 16 -> 18, recorded in-test). Also merge-time: the gate battery
found the tenancy-contract-set platform-key list needed the two operators keys (15 -> 17, named as
additions per the verify-key precedent), and runtime-config-controller could not even LOAD until a
`pnpm install` linked its new dep — "unmeasured" and "red" are different facts and the battery agent
said which was which. Deploy note for the future: **`-OperatorRealmBootstrapAdminEmail` is refused
on the Builds phase** — it is a Runtime-only flag; the orchestrator says so and stops before
anything runs. And lint-staged's eslint OOMs on a large MERGE commit and reverts itself cleanly;
`NODE_OPTIONS=--max-old-space-size=6144 git commit` clears it without `--no-verify`.

### THE THREE LANES, EACH ADVERSARIALLY REVIEWED, EACH CLOSED, EACH RE-VERIFIED

**`mtp/purge-complete` @ `22dce668` — the deletion machinery, complete.** The two MEDIUMs that
blocked the door (two-person rule satisfiable by one person; `readPurgeResult` accepting `{}`) were
closed last checkpoint; this session closed the review of the runtime-config re-assignment:

- **`runtime-config` is no longer a purge RPC owner — it cannot be one** (no Nest listener at all).
  Its three REAL per-tenant collections (`runtime_config_topology_snapshots`,
  `runtime_config_camera_stream_policies`, `runtime_config_stream_policy_outbox` — none of which the
  old declaration named) are deleted by the controller's own HTTP purge route, called by topology as
  delegate over the door and token it already holds. New catalog field `tenantPurgeDelegatedTo`
  makes the gate fold the delegated collections into topology's declared set, so a reply that does
  not count all three is refused. The old declaration was wrong three ways: one collection was a
  single GLOBAL document shared by every tenant, the other two belong to topology's own database.
  **Nothing had ever purged this store — a deleted customer's snapshot kept its devices in the
  rendered MQTT ACL.**
- **The review's MEDIUM-HIGH (F1): purging the LAST tenant left the deleted customer's devices
  authorised FOREVER while reporting ok** — `loadSnapshot` refused an empty store, so the ACL was
  never re-rendered. Fixed at the store: a READABLE, genuinely-empty store now renders an empty ACL
  (the correct authorisation set for a cell with no tenants); an UNREADABLE store still refuses and
  keeps the last render. The reviewer re-verified with its own injected `MongoNetworkError` case.
- **Deploy-shaped delegate faults PARK instead of burning 8 attempts** (`tenancy_purge_delegate_unconfigured`
  in `CONFIGURATION_BLOCKED_CODES`; token-unset proven to send NOTHING before parking), and a
  runtime-config fault now surfaces under its own detail code instead of blaming the
  purge-topology step. Both directions mutation-proven (M3/M4 redden different tests).
- Verify round: **approve / mergeable**, every gate reproduced (tenancy 541, rcc 149, topology 136,
  contract-set 33, chart 189, `contracts:check` 327). One LOW residual recorded: the rcc
  owned-collections test derives by `runtimeConfig*` name prefix — a differently-named future
  collection fails CLOSED (every purge refused), not silently.

**`mtp/invite-second-operator` @ `903d5a5f` — the Staff screen.** Gateway
`GET/POST /api/platform/operators` (new keys `platform.operators.view|invite`, OPERATOR_PERMISSION_IDS
7 -> 9), invite AND resend in one route (resend recycles the account, retiring every previous link),
`invitedBy` recorded and `$unset` on a bootstrap resend, BFF + console page `/platform/staff` with
pending state surviving refresh, both locales. Review: **every security question NO/clean, measured**
— no customer-realm path in, no steerable realm/role, reconciler binds the accepted operator
unattended (its sweep has no tenant filter and clause 5 matches the new dispatch exactly). Its two
MEDIUMs closed in `903d5a5f`: the refusal copy no longer instructs the impossible ("another operator
can grant it" — nobody can; it arrives with a deployment), and **"Invited by" resolves to a human
name at the gateway via the existing `iam.users.display-name.resolve` — the Keycloak subject UUID
never reaches the browser**, leak pinned RED under mutation. Build note: the first build agent died
mid-flight and its successor found **4 files staged as CRLF (a 6,025-deletion diff) and 11 unrelated
iam files reflowed by a whole-tree prettier** — repaired, discarded; the committed diff accounts for
every file.

**`mtp/incremental-builds` @ `2f773587`** — carried from earlier: `compute-image-build-set` from a
committed per-image manifest, fail-open to full rebuild, default OFF.

### THE DEPLOY THAT MUST FOLLOW, AND ITS ONE FLAG

The next deploy MUST pass **`-OperatorRealmBootstrapAdminEmail cloud.admin@veyviz.com`** — the two
new operator keys reach the live `prod.admin` role only when the bootstrap Job's `ensureOperatorRole`
runs, and `operatorRealmBootstrap.enabled` defaults false in every committed profile. Without the
flag the Staff tab 403s for the only operator. Re-running against the accepted invitation is proven
safe (`ensureInvitation` settles `unchanged` on an accepted row; the role converges by set-compare
under an unchanged role id, so bindings need no repair). Owner's standing order: ONE deploy per
session — this is it, carrying all three lanes.

### THE NIGHT'S OPERATIONAL LESSON

**Twelve agent kills by `529 Overloaded` (Anthropic server-side), zero lost work.** Every kill
landed between commits, worktrees survived, and every resume continued from transcript. What worked:
work accumulates on DISK (commit early, commit often — the rule earned itself twelve times);
a fresh agent with a compact brief beats resuming a giant transcript into an overloaded API;
plain Agent calls survived where workflow-harness subagents kept dying. The invite build had
died mid-second-commit and its worktree carried the whole server side uncommitted — nothing was
rebuilt, only continued. Also: lint-staged eslint OOMed on the invite MERGE commit and reverted
itself cleanly; `NODE_OPTIONS=--max-old-space-size=6144 git commit` is the fix, no `--no-verify`.

### RESIDUALS, LABELLED

- Purge on the live cell still parks at device-identity/forensics (credential wiring owed, separate
  lane) — but now it parks HONESTLY and resumes, and everything before and after those two really
  deletes, runtime-config included.
- Operator REVOKE has no seam (removing a BOUND operator needs a binding-delete the inverse fence
  refuses). Deliberate: half a Remove button is worse than none. Own lane.
- The two-person purge rule is about ACCOUNTS, not people — one human with two addresses satisfies
  it. Recorded in-source; was always true of the bootstrap path.
- Owner order recorded mid-session: **no codex-model reviews for now** — all review work runs on
  Claude models until he says otherwise.
- **What the owner can now do on revision 22:** open `/platform/staff`, invite the second operator
  (the two-person rule needs them), then drive one of the three `DELETION_REQUESTED` tenants through
  approve-and-purge — expect it to erase alerts+analytics+everything wired and then **park honestly
  at device-identity** until that credential lane lands. Keycloak answers he asked for this session:
  staff live in realm `veyviz-operators`; every customer gets an auto-created realm; hand-adding
  users in Keycloak gives a login with NO permissions (use the product's invite flows); public realm
  URL `https://staging.veyviz.com/keycloak/realms/<realm>`; admin console tailscale-only at
  `https://veyviz-staging-keycloak-admin.tail4507f4.ts.net/keycloak/admin/`.

---

## OWNER ACTIONS — RUNNING LIST (append here, never stop for these)

Carried forward each session. None of these blocks other work; they are reported at the end of a
session that runs out of runway, not used as a reason to end one.

1. **Three staging DNS records at Hostinger** plus the three media names. Certificates cannot
   issue until they exist. The shared media IP is emitted by the Edge phase, so this is not
   actionable until Pack A+B apply.
2. **Run the Terraform apply** — `ApplyApprovedPlan` is refused by the permission classifier from
   here. Owner pastes the emitted command with the `!` prefix.
3. **Push the rebased lanes** — a rebase needs `--force-with-lease`, which the classifier blocks.
   Nine lanes are rebased locally; origin still points at the pre-rebase commits.
4. **A publicly trusted TURN certificate** for the TURN staging name once DNS exists. cert-manager
   is already in the cluster foundation; this is wiring, then an issuance.
5. **`veyviz-operators` Keycloak realm** must exist before `PLATFORM_OPERATOR_REALM` can be set
   anywhere. The portal stays fail-closed until then, correctly.
6. **VPC flow logging on `veyviz-product`** — the only instrument that settles whether the NAT
   traffic is camera/TURN media. That premise carries the largest line of the COST-001 target.
7. **Staging runs an oversized idle node** — `app-e2` is `e2-standard-4` against a recorded
   `e2-standard-2` target, serving nothing since 2026-08-04.
   **CORRECTED 2026-08-09: the size was never why staging serves nothing.** Six critical
   workloads are unschedulable because the chart demands two topology zones and the cluster has
   one — see the entry at the top of this log. They request ~4% of one CPU between them; a
   bigger node would not have helped and a smaller one would not have hurt. The right-sizing
   question is real but it is a **cost** item, not the outage cause. Keeping both facts here
   because the wrong one was carried for days.
8. **The production cluster is regional**, so it cannot claim the one-free-zonal-cluster credit.
   COST-001's `$73 -> $0` line needs a destroy-and-recreate of production and gives up multi-zone
   control-plane HA.
9. **No billing export exists for the staging billing account** (`01E6FC-36CED9-0DDBE8`), so M4's
   staging cost gate cannot be measured, only guessed.
10. **`allocateLoadBalancerNodePorts: false` on `turn-udp`** — 1026 NodePorts is 37% of the cluster default range. The repo enforces this flag elsewhere; unset here because the l4-regional-external class cannot be verified without NodePorts from this machine, and TURN is the only public media path.
11. **D1-D9**, phase-gate promotions, and lifting `NOT_READY` — all owner-only, all outstanding.
12. **Confirm or correct the plan capability mapping** (2026-08-12). Pack 13 §3 gives AI services,
    retention, support and extras; it does not name capability packs, and capability packs are what
    become real permissions. My mapping is in the session-11 entry above. **Two questions are
    genuinely yours:** is **forensic search** in `business`, in both, or in neither — the approved
    table names it nowhere, so it is currently in neither; and is **API access** for `business`
    satisfied by the `integrations` pack, which is `metadataOnly: true` today and therefore ships
    no screen. Nothing waits on these — both plans work without an answer.
13. **Prices for the yearly term** (2026-08-12). The approved table says "pay 10 months, get 12", so
    `starter-yearly` = ₹5,000+GST and `business-yearly` = ₹25,000+GST are implied and were NOT
    seeded — a yearly plan means nothing until the subscription aggregate exists (pack 13 WI-6).
    Confirm the two numbers when that lane starts. **Sharpened 2026-08-12: this is now a REFUSAL,
    not a gap.** `computeMonthlyCharge` refuses any cadence but `monthly`, because "pay 10 months,
    get 12" makes both `/12` and `/10` wrong and either would be a pricing rule nobody approved.
    **A yearly customer cannot be invoiced at all until you state the rule** — is the yearly price
    charged once up front, or is it a monthly bill at ten-twelfths? Costs nothing today: the
    function has zero callers.
14. **When a customer lapses, do they keep the ability to sign in?** (2026-08-12, raised in
    `l1-17.md`.) Pack 13 §8's approved table says the `stopped` state stops web login, so the seed
    now grants a lapsed customer NOTHING and they cannot reach the billing screen. The dunning
    notices still reach them by email either way. **I had originally seeded the opposite** — enough
    to sign in and pay and nothing else — and a review correctly called that an invention on top of
    a row you had already approved. Say which you want.
15. **Which capabilities belong to `starter` versus `business`** (2026-08-12, `l1-17.md`). Your
    approved table names AI services, retention, support and extras; it does not name product
    screens, and screens are what actually become permissions. Forensic search is in **neither**
    tier because you named it nowhere. `starter` currently holds the dashboard and analytics
    screens, which you also did not name — and "multi-site dashboards" is listed as a `business`
    extra. Nothing waits on this; both plans work either way. It is listed because the mapping was
    mine, not yours.

16. **Two staging test accounts, so the protected-route matrix can actually run** (2026-08-13).
    `prod-matrix.spec.ts` is one of the three live checks and 2 of its 3 tests cannot run here:
    they fail with `Missing admin username env` / `Missing viewer password env`. `AGENTS.md` says
    these must come from the operator environment and never from the repo, so this is genuinely
    yours. **What is needed:** an admin account and a viewer account in the staging realm with
    passwords you set, supplied as `E2E_PROD_ADMIN_USERNAME`, `E2E_PROD_ADMIN_PASSWORD`,
    `E2E_PROD_VIEWER_USERNAME`, `E2E_PROD_VIEWER_PASSWORD`. **What it unblocks:** the third live
    check, which is the only one that proves a human can sign in and traverse the product rather
    than merely that the front door answers. Nothing else waits on it — the other two checks pass.

17. **Read access to the Firebase project `veyviz-staging-2b36b`, so the FCM push identity can be
    brought under Terraform** (2026-08-13, session 17). **Measured, not assumed:** the
    `eas-fcm-push` service account is NOT in `veyviz-staging` at all — the FCM identity lives in the
    separate Firebase project named by the key path you supplied, and our operator credential is
    **403** on it: `Permission 'iam.serviceAccounts.list' denied on resource
'//cloudresourcemanager.googleapis.com/projects/veyviz-staging-2b36b'`, authenticated as
    `staging-admin-55@veyviz-staging.iam.gserviceaccount.com`. **Terraform cannot import a resource it
    cannot read**, which is why "import it, do not recreate it" cannot be executed from here.
    **What is needed:** grant `staging-admin-55@veyviz-staging.iam.gserviceaccount.com` read access on
    project `veyviz-staging-2b36b` (the exact single `gcloud` command is emitted by the IaC lane and
    written into `docs/operations/out-of-band-infrastructure-record.md`, so this is one paste, not a
    procedure). **What it unblocks:** the push identity and its FCM role binding come under Terraform,
    so a future infrastructure run cannot silently drop them. **Nothing waits on it** — push
    credentials are already wired by path in `apps/mobile/app.config.js` and the Android build works
    without this; it closes a drift risk, not an outage.

18. **A safety rule on staging was switched off on 2026-08-02 and never switched back on** (found
    2026-08-13, session 17, while doing item 17 — not the task, but it fell out of it).
    `constraints/iam.disableServiceAccountKeyCreation` reads `booleanPolicy: {}` with **no
    `enforced: true`**, `updateTime: 2026-08-02T10:26:38Z`. That constraint exists to stop anyone
    minting a **downloadable** credential file for a machine account — the kind that leaks by being
    copied onto a laptop, into a chat, or into a repository, and that cannot be revoked by rotating a
    session. It was lifted deliberately and temporarily to create the phone-push key; the procedure's
    own step 6 says restore it, and step 6 was skipped. **It has been open for eleven days.**
    **Recommendation: restore it.** The key it was lifted for already exists, so nothing needs it open.
    **Why this is not being done unilaterally despite standing staging authorisation:** re-enforcing it
    makes any future key creation fail, and if a lane or a credential rotation needs one mid-flight the
    failure would be confusing rather than obviously caused by this. It is one command either way and
    fully reversible. Say restore and it is done.
    A second override exists on the managed equivalent `constraints/iam.managed.…` whose value could
    **not** be read — that needs the Org Policy API enabled, which is itself a project change.

**ITEMS 17 AND 18 — THE OWNER SAID "YES, RUN BOTH". BOTH WERE ATTEMPTED AND BOTH ARE REFUSED FOR
EVERY CREDENTIAL ON THIS MACHINE. Measured, not assumed — the attempts were run rather than reasoned
about, per the standing rule that a recorded refusal must be re-tested before being believed.**

Six accounts are authenticated here (`gcloud auth list`): `staging-admin-55@…`, `cloud.admin@veyviz.com`,
`quadbridgeltd@gmail.com`, `kgf.veyviz@gmail.com`, `product.services@veyviz.com`, and two more.
Both commands were tried with the service account, with `cloud.admin@veyviz.com`, and with the owner's
own `quadbridgeltd@gmail.com`, using `--account` so the active identity was never switched.

| command                                                  | every identity | measured error                                                                             |
| -------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------ |
| `org-policies enable-enforce … --project=veyviz-staging` | **refused**    | `does not have permission to access projects instance [veyviz-staging:setOrgPolicy]`       |
| `projects add-iam-policy-binding veyviz-staging-2b36b …` | **refused**    | `does not have permission to access projects instance [veyviz-staging-2b36b:getIamPolicy]` |

**Why, and it is the same root cause for both.** `gcloud organizations list` returns **0 items** for
every account — yet `veyviz-staging` reports `parent.type=organization`, `parent.id=786255455874`. So an
organization **does exist and administers these projects, and no credential on this machine can see it.**
Organization Policy administration lives at that org; nothing here holds `roles/orgpolicy.policyAdmin`.

**The etag `CN62vNMGELjH3NMC` is unchanged after every attempt**, re-read through a different credential
than the one that wrote — so nothing partially applied and the policy is exactly as it was.

**A correction to my own framing of item 18, which I got ahead of the evidence on.** I described it as a
safety rule "switched off and never switched back on". What is _measured_ is only that the project-level
policy is `booleanPolicy: {}` — not enforced — with `updateTime: 2026-08-02`. **Whether that is an
override of an enforcing ORG policy (someone opened a hole) or simply consistent with an org that never
enforced it (it was never on) cannot be determined from here** — reading the org-level policy is refused
for all three identities tried. That distinction changes how serious it is, and it is
**investigated-and-unanswered**. The risk statement stands either way: creating a downloadable machine
credential on `veyviz-staging` is currently permitted.

**What the owner actually needs to do, now correctly shaped — neither is a command we can hand over:**

- **Item 18:** grant `roles/orgpolicy.policyAdmin` on organization `786255455874` to one of the accounts
  above (then we can do the rest), or set the constraint directly in the Cloud Console under
  IAM & Admin -> Organization Policies. The CLI path is closed to us regardless of which account we use.
- **Item 17:** the Firebase grant must be run by an identity holding `resourcemanager.projects.setIamPolicy`
  on `veyviz-staging-2b36b` — whoever created that Firebase project. It is chicken-and-egg by nature: the
  command that grants us read access is itself refused for lack of access to the same project.

19. **ANSWERED 2026-08-26 — an alert type with no severity list notifies NOBODY.** The owner's
    words: _"An alert type with no severity list set - need not message anyone."_ Notification is
    **opt-in**. Recorded as **NOTIFY-002** in `context/DECISIONS.md`. **The constraint that must ship
    with it, measured before recording:** 19 alert types are seeded and **exactly one** sets
    `notifyOnSeverities` (`cameras_offline`, `alert-type.ts:197`). Flipping the default alone would
    **silence 18 of 19 — including `fire`, `intrusion`, `glass_break`, `fight`, `perimeter` and
    `watchlist_match`**, which is the opposite of the intent. So the seeds get explicit lists in the
    SAME change; the safe preserving default is each type's own `defaultSeverity` and above, and the
    exact lists are yours to adjust, one edit each. Lane `wsa-notify-optin` in
    `WORKSTREAM_A_LEDGER.md`.
20. **ANSWERED 2026-08-26 — occupancy and footfall are DIFFERENT, the product measures occupancy
    directly and correctly, and it ALSO derives a second, conflicting occupancy from footfall on the
    customer's Analytics screen.** The owner asked the sharp version of this question — _"is it
    occupancy or footfall?"_ — and the answer needed measuring rather than restating.

        **First, a correction to what this item used to say.** It claimed occupancy "cannot be fixed by
        pointing at the right database, because there is no right database." **That is measurably wrong
        and is struck.** There IS a right database — `veyviz_prod_analytics` — and occupancy works today
        on three customer surfaces: the web dashboard, the web Analytics page, and the mobile Insights
        card. It was never a feature that does not exist.

        **What `occupancy_events` actually is: an orphan, not a gap.** It HAD a producer. A topology
        service read people-counts off Redis and wrote it, and that service was **deleted on 2026-07-11**
        (`fbdf3b48`, "remove extracted owner compatibility") along with its own copy of the model.
        Analytics had already rebuilt the same capability, which is why the dashboard never stopped
        working — but Reports' copy of the model was left behind, pointing at a collection nobody fills.
        Its schema is unambiguously a LEVEL sample (`peopleCount`, `cameraId`, `floorId`, `ts` — no
        direction, no delta, no running total), so whoever wrote it meant occupancy, not footfall.

        **The two measurements, and which the product uses:**
        - **Footfall** = crossings, `{in, out}` per counting line, accumulated into running totals.
        - **Occupancy** = a level: the AI reports how many people it can see in a drawn area, each
          sample, and the newest reading simply overwrites the last.

        Three live ingest doors all carry occupancy as a **level**, never a delta, and the contracts keep
        the two apart as first-class kinds. **So the product's foundations are right.**

        **But on the Analytics screen it is mixed, and the mixing has a name.** In one file,
        `analytics-queries.service.ts`, the field `trueOccupancy` means two different things:
        - line 309 (`getGlobalKpis`, the KPI tile): `$sum($subtract(totalIn, totalOut))` over
          mall-entry footfall lines — **derived from crossings**;
        - line 541 (the trend chart): `$avg(count)` where `type: 'perimeter'` — **directly measured**.

        The KPI tile and the trend chart beside it therefore answer "how many people are here" two
        incompatible ways and **will disagree by mid-afternoon**. Verified by reading both aggregations
        directly, not taken from a report — two agents disagreed about this and the more specific one was
        right.

        **Why the derived one is the bad one, and what holds it together today:** a missed crossing never
        self-corrects, so the number drifts forever. The only thing that resets it is a cron at **07:00
        server time that zeroes every counter of every tenant, worldwide, with no per-customer
        timezone** — so "total visitors" is really "since 7am on a server clock", a site genuinely
        occupied at 7am is silently set to zero, and the same job also zeroes the directly-measured level
        (which recovers on the next AI sample, but shows a false zero until it arrives).

        **The recommendation, and it is small.** Stop deriving occupancy from crossings; standardise on
        the directly-measured level the AI already sends. Delete Reports' orphan `occupancy_events` model
        and serve occupancy and footfall the way the architecture catalog already says — Reports asking
        analytics over internal RPC rather than reading another service's database. Every field Reports
        needs already exists under a different name.

        **Nothing waits on this**, and until it lands every occupancy figure should render as unavailable
        rather than as a number — which is what the `wsa-report-honesty` lane makes true.

        **ANSWERED 2026-08-26 — yes, a drawn area or zone carries its own capacity.** Recorded as
        **OCCUPANCY-001**. Today the product has exactly one capacity field, on a floor, and zone tiles
        show a percentage of the whole FLOOR's capacity, which is meaningless for one zone. Scope-level
        capacity is topology + web work and lands with the Camera AI Setup surface; until it does, a zone
        tile shows **no** percentage rather than the wrong denominator. **Capacity (people) and area
        (square metres) are deliberately two different fields** — a utilisation percentage against a
        capacity the customer set is their own statement, while a people-per-square-metre density is a
        physical unit and may never be shown without a real area.

        **The fabricated density is FIXED (owner: "fix it").** The store directory divided the headcount
        by a hardcoded 40 square metres for every store of every tenant and rendered it as "N ppl/sqm".
        The formula now runs only against a real area and otherwise withholds the figure; four tests pin
        it, mutation-proven (restoring the `40` reddens three), analytics **242/242**.

    **STRUCK 2026-08-13 (session 17), each verified against code rather than the log:**

- **Item 16 is CLOSED.** The two staging test accounts do not need creating — the passwords already
  exist in Secret Manager and `pnpm run e2e:staging:matrix` reads them and injects them into the
  Playwright child. Measured live at `3 passed (1.3m)`, including the two tests that had never run once.
- **The staging email sender was never an owner item and is confirmed present.** Enumerated through
  `rtk proxy` (125 secrets, the full count): `alerts-smtp-password`, `keycloak-smtp-password`,
  `reports-smtp-user` and `reports-smtp-pass` all exist under the confirmed
  `veyviz-staging-premium-cell-` prefix. **No `gcloud` command is needed from the owner.** This is the
  second time a trimmed enumeration nearly manufactured an owner item here; the rule stands —
  enumerate through `rtk proxy`, never the trimming hook.

**Corrected 2026-08-12 (session 11), each measured live rather than reasoned:**

- **Item 1 is half closed.** `ingest-staging.veyviz.com` now resolves to `136.69.109.31`, which is
  `veyviz-staging-ingest-ip` — the owner's Hostinger change landed. **The three media names are
  ALREADY LIVE** and were measured last session: `stream-ingest-staging`, `mqtt-ingest-staging` and
  `turn-staging` all resolve to `34.47.148.169` and serve. So what remains of item 1 is not a DNS
  record at all — it is the missing forwarding rule behind the ingest name, and that is **ours**
  (the TURN `L3_DEFAULT` collapse), not the owner's.
- **The staging email sender was never outstanding.** `iam-service-config` carries a real Brevo
  relay and `/run/secrets/veyviz/SMTP_PASS` is mounted and non-empty in the running IAM pod. It has
  not yet been proven by a delivered message; that is part of the sign-in proof, not an owner item.
- **Item 2 is stale.** The Terraform apply was run through the sanctioned script on 2026-08-12 and
  was not destructive; nine of ten resources landed. The tenth is the ingest forwarding rule, which
  is the quota item, not a permission item.

**Closed, no longer owner items:** the sign-in enumeration question (owner confirmed no decision
was needed — closing the leak while keeping the workspace-name convenience for arrivals with a link
or a remembered device is mine, and is in flight), and the signup entity-type field (owner decided:
business -> business name + address; household or individual -> person's name + address; no
tax-registration gate).

---

## Where the rest of this log lives

Trimmed twelve times. The first two were about cost; every one since has been because the file had
stopped working — this file is `@`-imported by `CLAUDE.md`, so it loads into every session and every
subagent before a single source file is read, and past 150,000 chars it stops loading at all.

- **Trimmed 2026-08-26 (fourteenth) from 1,566 lines / 119,847 bytes to 1,352 lines / 102,085
  bytes.** The two session-20 deploy entries (2026-08-15 Deploy A, 2026-08-17 Deploy B) moved to
  the top of `CURRENT_TASK.archive.md`, verbatim. **The trim ran BEFORE this session's entry was
  written** — the file was 153 bytes under the 120k line and the entry would have crossed it.
  Proven programmatically: the moved block is 214 lines, **byte-identical at archive lines
  3–216** (`Buffer.compare` returned 0 after the write), the previous top-of-archive heading
  moved from line 1 to **217**, and the last memory-map row ends at **28,498**, the archive's
  exact `wc -l`. All three landmarks conserve at exactly 216; all 29 pre-existing map rows were
  shifted programmatically, never by hand.
- **Trimmed 2026-08-21 (thirteenth) from 1,570 lines / 123,558 bytes to 1,221 lines / 97,173
  bytes.** The 2026-08-14 session-20 loop-breaker and the three session-19 entries moved to the
  top of `CURRENT_TASK.archive.md`, verbatim. **The trim ran BEFORE this session's entry was
  written** — at 123,558 the file was already past the 120k line, which is the state where
  appending first is how a log crosses the cliff while loaded. Proven programmatically rather
  than by eye: the moved block is 346 lines and is **byte-identical at archive lines 3–348**,
  read back out of the file after the write and compared. The memory-map shift was **measured on
  landmarks, not assumed** — the previous top-of-archive heading moved from line 1 to **352**,
  and the last row now ends at **28,282**, which is the archive's exact `wc -l`. Both conserve at
  exactly 351 (346 moved lines plus a heading, two blanks and a rule). All 28 pre-existing rows
  were shifted programmatically, never by hand. The tenant-isolation evidence gate was checked
  before and after and is **red in both states** — the known `vevyiz-tenants` digest drift, not
  this trim.
- **Trimmed 2026-08-18 (twelfth) from 1,563 lines / 120,603 bytes to 1,028 lines / 79,901 bytes.**
  The three session-19 review entries and the session-18 opening checkpoint moved to the top of
  `CURRENT_TASK.archive.md`, verbatim. **The trim ran BEFORE this session's entry was written** — the
  file was already past the 120k line, which is the state where appending first is how a log crosses
  the cliff while loaded. Proven programmatically: the moved block is 535 lines and is
  **byte-identical at archive lines 3–537**, read back out of the file and `Buffer.compare`d against
  the pre-trim block after the write. Memory-map shift **measured on landmarks, not assumed** — the
  previous top-of-archive heading moved from line 1 to 538, and the last row now ends at 27,931, the
  archive's exact `wc -l`. Both conserve at exactly 537.
- **Trimmed 2026-08-13 (eighth) from 1,624 lines / 119,422 chars to 1,060 lines / 77,946 chars.**
  Sessions 12 and 14 moved to the top of `CURRENT_TASK.archive.md`, verbatim. **The trim ran BEFORE
  this session's entry was written** — at 119,422 the file was one entry from the 120k trim line, and
  appending first is how a log crosses the cliff while already loaded. Proven programmatically rather
  than by eye: the moved block is 563 lines and is **byte-identical at archive lines 3–565**, compared
  after the write. The memory-map shift was **measured on a landmark, not assumed** — the previous
  top-of-archive heading moved from line 1 to line 566, and the last row now ends at 25,488, the
  archive's exact line count. Both conserve at exactly 565.
- **Trimmed 2026-08-12 (sixth) from 1,629 lines / 121,112 chars to 1,257 lines / 93,532 chars.**
  Sessions 9 and 10 moved to the top of `CURRENT_TASK.archive.md`, verbatim. Proven with `cmp`:
  archive lines 3–374 are byte-identical to the removed block. Every pre-existing memory-map row
  shifted by exactly **372**, measured rather than assumed — the previous top-of-archive heading
  moved from line 3 to 375, the file's last line is 23,922, and the duplicated HD_AI heading
  re-measured at 11805 and 12727, which conserves exactly.
- **Trimmed 2026-08-11 from 6,396 lines / 432,766 chars — which is OVER the 150,000-char
  auto-load limit, so the file was being silently dropped in full rather than merely costing
  tokens.** Dated entries 2026-08-09 .. 2026-08-10 — what were lines 429–2774 and 2817–6234 —
  moved to the top of `context/CURRENT_TASK.archive.md`, **verbatim, nothing edited, summarised
  or dropped**. The only additions there are three `SUPERSEDED 2026-08-11` banners above the
  entries whose address arithmetic the newest entry disproves. What stayed: the 2026-08-11 entry,
  the three 2026-08-10 entries it depends on, and every standing section.
- **Trimmed 2026-08-05 from 1768 lines / 168 KB (~41,000 est. tokens).** Dated entries
  2026-08-01 .. 2026-08-03 — what were lines 425–1642 — moved to the top of
  `context/CURRENT_TASK.archive.md`, **byte for byte, nothing edited, summarised or
  dropped**. Verified identical against `git show HEAD:context/CURRENT_TASK.md`. What
  stayed: the four 2026-08-04 entries (current focus) and every standing section below.
- Trimmed 2026-08-01 from 1303 lines: dated entries 2026-07-18 .. 2026-08-01 and the full
  mobile-v2 session log moved to the same archive, verbatim.
- Entries before 2026-07-18 — back to 2026-05-17 — are in that **same** archive file, not a
  separate one. **Corrected 2026-08-05:** this line used to point at
  `context/archive/CURRENT_TASK-2026-06-30-to-2026-07-17.md`, which does not exist and was
  never committed (`git log --all` finds no such path). Anyone who followed it got nothing
  and would reasonably have concluded that history was lost. It is not: 318 May/June
  headings are in `CURRENT_TASK.archive.md`, covered by the last rows of the memory map.
- Neither archive is auto-loaded. Read the slice you need by line range — see the memory map
  in `CLAUDE.md`. **Nothing has ever been deleted from this log**; a claim that predates
  the newest entry here is still on disk, one `Read` with an `offset` away.

---

## OWNER REQUIREMENT, ACCEPTED AND DEFERRED — fingerprint as a credential, not a session resume

**Decided 2026-07-31 by the product owner. Do it later, but do not lose it, and do not let
intervening work make it harder.**

Today the fingerprint unlocks a session the app is already holding. That is why signing out
removes the enrolment: `useAuthController.ts:945-950` calls `runtime.biometric.disable()`
alongside `logoutCurrentSession()`, and it has to — the sealed refresh token is revoked by that
logout, so an enrolment left behind would point at dead authority and reproduce the loop that
`a73e70ed` fixed.

**What the owner actually wants:** the fingerprint replaces typing a username and password at the
sign-in screen, the way banking apps behave. Enable it once; from then on arriving at sign-in
offers the fingerprint and that alone gets them in. Signing out must therefore **keep** the
enrolment.

That is a different mechanism, not a tweak:

- a durable, device-bound credential that is safe to survive an explicit sign-out — not a copy of
  a session that logout revokes;
- server-side device registration, so the phone can present that credential and be issued a fresh
  session without a password;
- an explicit "forget this phone" control, both on the device and server-side, because a
  credential that outlives sign-out must be revocable;
- a decision on what sign-out then means — end this session but keep this phone trusted.

Needs server work, so it is blocked behind the same hold as the rest. **Design the auth work in
the meantime so it can carry this** — treat "the owner had to type a password again" as a product
failure, not merely a safe fallback.

## REMAINING WORK, in order

1. **Review pass over this session's tracks** — the owner asked for each track reviewed after
   implementation. Not yet done for: UX fix pass (63 files), Inter sweep, render repairs. Phase-1
   blocker work WAS reviewed. Cheap: read-only agents over committed diffs.

2. **~~Three known-open product defects, none started~~ — ALL THREE ARE CLOSED. CORRECTED
   2026-08-13 (session 16), and the staleness cost the owner a work request.**

   This list was carried unchanged long after the fixes landed. The owner read it, believed the
   three defects were open, and put them in a session brief as "the three recorded defects —
   NOT STARTED, start it". A lane was dispatched to fix work that was already done. **Verified
   against code, not against comments**, before writing this correction:
   - **Home hides everything when no site can be named — FIXED.** `HomeNavigator.tsx` no longer
     asks `sites.length === 0`; it asks `hasSomethingToShow(model)`, and the source says so in
     its own header. Emptiness may now only be claimed when the sites, the count of sites
     (including nameless ones), the cameras, the alerts and the attention feed are ALL absent —
     and an unreadable source counts as content, because "not having looked" is not an absence
     of trouble. The exact case that motivated it (five cameras reporting, seventy-eight alerts
     open, every site nameless) now renders.
   - **`AlertCard` paints High and Critical identically — FIXED.** The local `StatusTone` union
     is gone; `alerts/components/AlertCard.tsx` consumes the design system's shared union and the
     new `dangerHigh` tone.
   - **Palette needs `dangerHigh`/`dangerHighSoft` — FIXED.** `tokens.ts:140-141` and `:162-163`
     carry both in both themes, with the derivation recorded above them: light `#E4632B` darkened
     to `#B54717` (design's own orange measured 3.43 on `surface` and 2.85 on its own soft fill),
     dark left at `#E4632B` (already 4.54 on `surface2`), and dark soft `#372724` -> `#2F211F`.
     **`checkV2Contrast.mjs:27` has `dangerHigh` in its STATUSES list**, so the gate that would
     otherwise have gone silently stale actually covers the new colour.

   **What was genuinely not started, and IS now built** (merged `00c67ba1`): the Android push
   credentials. See that merge for what its review caught.

   **The lesson, and it is the reason this correction is written out rather than deleted:** a
   "remaining work" list that is not updated when the work lands does not decay into merely
   useless — it actively manufactures false work, and it did so at the owner's own desk. Anything
   in this section is now suspect until re-verified against code. Item 3 below is the next
   candidate: nobody has re-checked it since it was written.

3. **Native rebuild of the dev client** — WebRTC video, SVG icons, FLAG_SECURE, and the light
   splash all need it: `cd E:/vz`, sync changed files (never `rm -rf src` while Metro watches),
   `npx expo prebuild --platform android --clean --no-install`, then build. E:/vz exists because
   long worktree paths break CMake.

4. **On-device proof** (needs the owner present — every reload costs a sign-in): Live shows a
   real frame · fingerprint is one gesture with a one-minute grace · cross-tab taps arrive ·
   alerts page past 50, acknowledge, and open evidence · no business name shown as a slug. Read
   screen text with `uiautomator dump`; never claim a result from a screenshot.

5. **Persona testing**, never done: anxious first-time owner, daily triager, large-font older
   user, colour-blind user, intermittent-connectivity user.

6. **Named but never run:** `/qa`, `/design-review`, `/careful`, `/design-consultation`,
   `/devex-review`, `/document-generate`, `/skillify`.

## Working rules — commit discipline, model caps, fixture-vs-wire

Full narrative and incident detail archived (see memory map). Standing rules still in force:

- Commit and update this file at every stage boundary (one workflow finishing, one gate
  passing) — not when convenient, not only at the end. Once a session limit hits, nothing
  further is possible.
- Set `model` on every subagent, always. Cap fan-out (≤ ~5 concurrent — six hits rate limits);
  do the arithmetic first.
- One file per agent on Sonnet — a whole area (20+ findings, 40KB context) blows its window.
  Sequential inside a directory bucket, or two agents race the same file.
- Never `git add -A` (350MB of binaries + hook wipes tree). Small batches; lint-staged OOMs.
- PowerShell here-strings break the Bash tool — use `git commit -F -` heredoc. MSYS:
  `MSYS2_ARG_CONV_EXCL='*'` for adb paths. rtk compresses aggressively — `rtk proxy` for output
  you must see verbatim. checkV2Tokens scans comments too — a hex in a comment fails the gate.
- **A TRIMMED RESULT READS EXACTLY LIKE AN ABSENCE, AND THERE ARE NOW THREE PROVEN INSTANCES.**
  (1) `gcloud secrets list` came back 31 of 125 and nearly became an owner work request; (2) the same
  again on a later SMTP sweep, which would have asked the owner to create a secret that already
  exists; (3) **2026-08-13: `git diff -w` returned 0 changed lines through the hook and 20 through
  `rtk proxy`** — a lane nearly committed "the reflow is pure whitespace" off a trimmed diff.
  **Enumerate and diff through `rtk proxy`.** A trimmed diff is worse than a trimmed listing, because
  zero changes reads as a positive finding rather than as nothing found.
- `react-native-safe-area-context`'s EdgeInsets type resolves to `{}` under this tsconfig — use
  `design-system/safeArea.ts` (`useScreenInsets`), never the raw context.
- jest.setup.ts has no expo-notifications mock — push registration is lazily loaded so
  `requireNativeModule('ExpoBadgeModule')` doesn't throw under jest-expo.
- **Verify against the wire, never a fixture** — every mobile fixture checked here has encoded
  a shape the server never sends (latest: a refresh stub returning the session it was asked to
  renew). Capture first: `cd /e/vz && node rn-fetch.js install|dump`, `node sweep.js`,
  `node shape2.js`, `node rn-reload.js`. Captured truths (2026-07-28, tenant kgf-studio):
  `/live/cameras` nests under identity/location with sourceStatus and capabilities.live;
  `/cameras` is flat with status "unknown" ×5; alert vocab is new|ack|closed (NO "open"), rollup
  78 = new:77 ack:1, high:77 medium:1; `/lpr/visits/search` 201 total:0 (server scope bug, fix
  uncommitted); preview tickets 201.

## How to run it

```bash
cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render
node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs

# E:/vz is the short-path build workspace (CMake dies on worktree path length).
cd E:/vz && EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 EXPO_PUBLIC_API_BASE_URL=https://app.veyviz.com \
  npx expo start --dev-client --port 8081
```

## Tenant-isolation evidence pointers — STANDING, do not move into the archive

`tools/security/check-tenant-isolation-evidence.mjs` reads **this file** and fails unless it names
the current audit artifact and the verified Helm revision. The 2026-08-01 and 2026-08-05 trims moved
the only copy of these three lines into `CURRENT_TASK.archive.md`, which the gate does not read, so
the gate went red for a reason that had nothing to do with tenant isolation. They live in a standing
section now so a future trim cannot repeat it.

- Current audit artifact: `artifacts/tenant-isolation-audit-20260624-071102/README.md`.
- Current boundary worklist: `artifacts/tenant-isolation-audit-20260624-071102/WORKLIST.md`.
- Current evidence manifest: `artifacts/tenant-isolation-audit-20260624-071102/EVIDENCE.json`.
- Latest verified Helm status: release `vevyiz-tenants`, revision `68`, status `deployed`.

**The gate is still red, and honestly so.** Ten services' Helm digests in
`deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml` no longer match the digests
EVIDENCE.json recorded on 2026-06-24. That drift arrived in `1e595f1e` — an unrelated mobile
reconcile commit that re-pinned the legacy cell's images — so it **predates this program and was not
caused by it**. It is not fixable by editing either side: rewriting EVIDENCE.json to match today's
pins would be falsifying an audit record, and reverting the pins would falsify the chart. The gate's
subject is `vevyiz-tenants`, which `AGENTS.md` lists as **not an approved deployment target**, so
re-auditing that cell buys nothing. The correct close is to **retarget the evidence bundle at
`veyviz-staging` once Wave 3 actually deploys it** and generate a fresh audit there.
Until then: `investigated-and-unanswered`, red, and named.

## Standing constraints

- **NEVER RESTATE A CREDENTIAL FILENAME — in a brief, a fixture, a log, a commit message or a
  report.** Owner instruction, 2026-08-13: the push key is wired, the path is held, stop repeating it.
  Refer to credentials by ROLE ("the push service-account key", "the operator's private config") and
  by project. **The filename of a Google service-account key contains the first 12 characters of the
  live `private_key_id`** — an identifier fragment rather than key material, so no rotation is owed,
  but it spreads by repetition and every copy has to be found later. On 2026-08-13 a lane committed
  that exact filename into a fixture while its commit message claimed the opposite; the value still
  sits in that branch's pushed history. In fixtures use a value **synthetic by construction** (a
  nonexistent project plus a sequential hex run) and say in the test why it cannot collide. Sweep for
  the SHAPE, not the literal: `git grep -nE '[a-z0-9-]+-[0-9a-f]{12,}\.json'`. For the operator's
  private config: verify by key name, length and set/empty/placeholder only — never read or print a
  value.
- Match score withheld end to end; never displayed, inferred, or given a field.
- Number plates are personal data; masking is the default (list shows last 2 chars only).
- Never render an internal identifier or machine key; business name absent > slug shown.
- Tenant isolation absolute. Server changes additive only. **Deploy nothing.**
- Mobile store release NO_GO until operator supplies: Play Console + app entry
  (ai.veyviz.mobile.v1), Android signing key, Expo account/project, Apple Developer Program,
  FCM/APNs. Push stays no-send; never claim a delivery.
- `kgf-studio-admin@veyviz.com` should be rotated; the session token pasted in an old
  transcript should be invalidated.

## 2026-09-25 — Private LPR evidence fix deployed

Product now accepts bucket/object-only LPR snapshots, retains the private GCS pointer, and serves snapshots through an authenticated tenant/camera-scoped Product media route. Source `149fd5523d3b71e2d10228354db3bdaec7a83a08`; staging Helm125. Terraform plan had no changes; Web, API Gateway and LPR digests were verified live. Runtime smoke passed. Release proof and rollback are in `artifacts/lpr-private-evidence-20260925/RELEASE.md`.

Focused layered service-client/media mocks passed. Live signed PUT → LPR ingest → human browser byte-read and required auth/matrix checks remain unrun because staging admin/viewer credentials and OpenSSL are unavailable. Prior protected-route matrix is still1/3 (Analytics403; viewer credentials absent). Do not claim full-product GO until those checks pass. Local Docker verify also could not start: `.env.local.vm` is absent.

---
