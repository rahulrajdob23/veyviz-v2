# Veyviz workflow recovery: root causes, implementation and release plan

Date: 2026-10-01, Asia/Calcutta. Status: **reviewed repair plan; implementation and acceptance remain open**.

## 1. Decision and scope

Treat the product as an incomplete implementation with unproven connected workflows. Do not retain “all implementation complete; only testing remains” as the working premise. Preserve useful existing implementation and focused tests, then close the missing requirements through small, independently verifiable repair packets.

This document plans the work requested in this conversation. No application code, deployed configuration, customer data or delivery recipients are changed by this investigation. No new runtime test results are claimed. The accompanying [dynamic acceptance matrix](./DYNAMIC-ACCEPTANCE-MATRIX.md) specifies the actual journeys to implement and run.

Requirements remain the two original September 26 plans:

- [Connected workflow plan](C:/Users/rahul/.codex/visualizations/2026/09/26/01a0def6-b8a4-7713-8fcc-155b764d4c74/VEYVIZ-CONNECTED-WORKFLOW-FIX-PLAN.md).
- [Continuing implementation plan](C:/Users/rahul/.codex/visualizations/2026/09/26/01a0def6-b8a4-7713-8fcc-155b764d4c74/VEYVIZ-CONTINUING-IMPLEMENTATION-PLAN.md).

The original plans already require staging journeys, owner readback, independent rules, taxonomy failure states, real playable media, complete report facts, role isolation and frozen report values. This recovery plan adds explicit requirement ownership, executable evidence, dependency ordering and honest completion rules. It does not silently reduce those requirements.

All disciplines are covered: baseline/navigation, Dashboard/Alerts, Drawing/taxonomy, multiple-rule triggering, AI synchronization, LPR/policies, notifications, Watchlist, Recordings, Face Search, Analytics, Reports and permissions/usability. Phone-width web acceptance is distinct from native mobile acceptance; affected native consumers of changed APIs need contract and device regression checks, not a claim based on browser emulation.

## 2. Evidence boundary and baseline

- Current inspected HEAD: `b275164d7d41117ce8c6681eca31cb682ec16dee`, commit title `feat: complete continuation implementation plan`.
- Saved release artifacts confirm staging revision 139, run `20261001T115537Z`, source `b275164d7`, and a 330-second workload observation with `ok: true` and no violations. `release-run.json` also records `pushedReachable: false`; investigate that provenance discrepancy instead of inferring an unpushed deployment or ignoring it. Details in [evidence inventory](./evidence-inventory.md). Historical stability does not establish current feature acceptance.
- Working tree already contains uncommitted Dashboard, access-control, IAM, protected-route matrix and two Helm template edits, plus dashboard-stats trial-scope files. They are neither this investigation's changes nor evidence of a released fix. Record their ownership before any implementation starts; never reset, stage or mix them accidentally.
- At inspection, the `context/CURRENT_TASK.md` entry “Continuation release candidate” still described all work as uncommitted, while HEAD contained the release commit. Its broad implementation statement and listed mock counts need requirement-level reconciliation. This stale handoff is itself a recurrence risk; a new recovery pointer now supersedes it without deleting history.
- Missing proof is not automatically missing code. Each finding below distinguishes inspected code gaps, insufficient tests, source-backed risks awaiting reproduction, and unknown runtime behavior.

Detailed evidence: [Drawing/AI analysis](./drawing-ai-analysis.md), [Reports/Analytics analysis](./reports-analytics-analysis.md), [test/release inventory](./evidence-inventory.md).

## 3. Root causes: what failed and why it escaped

| Cause | Evidence and certainty | How it creates user-visible failure | Required correction |
|---|---|---|---|
| Acceptance existed in prose but was not tied to completion | **Confirmed mismatch.** Original connected plan requires feature-specific staging acceptance; continuation sections 17–18 require per-release evidence. Commit title claims completion while identified requirements remain absent and handoff lists mock proof plus open live gates. This does not prove anyone's intent. | A feature can be counted complete after a passing local suite even when its normal entry path or saving workflow was never exercised. | Each requirement has ID, owner, source change, scenario, exact revision, proof type and result. No completion claim from aggregate test counts. |
| Tests observe narrower outcomes than their broader use in signoff | **Confirmed.** `product-wide-readiness.spec.ts:54,64` accepts any response below 500; it is explicitly a non-mutating availability suite. `recordings-deep-link.spec.ts:36` returns `test-media`. Existing report browser tests supply generation/delivery responses. | A forbidden request, mocked save, fake media body or simulated sent state can pass while the user's task fails. | Keep these tests as component/route tests. Add connected tests with real auth, owners, persistence, transport and media. Exact status, payload and durable outcome required. |
| UI states and identity were tested from convenient starting states | **Confirmed Drawing examples.** New-shape selection, hardcoded display fallback and conditional settings panel differ from opening an existing selected rule. Multi-rule browser test does not complete save/publish/reload. | User draws successfully but cannot find the next action; repeated displayed IDs erode trust; switch/reload can expose state lost between rules. | Test empty camera → creation → automatic selection → configuration → save → atomic publish → cold readback before polishing secondary entry paths. Model transitions and interrupted transitions, not just screen snapshots. |
| Legacy and intended owner paths coexist without completed write migration | **Confirmed Drawing path; transaction nuance matters.** UI Save Criteria calls legacy `activateAiRuleCriteria`; calibration publishing rebinds legacy criteria. There are transactions already, so “all publishing is non-atomic” is not supported. | New rule choices may never enter the canonical Drawing V2 rule set or its complete published projection; independently saved criteria do not establish one intended revision. | Trace and replace the actual adapter, retain legacy reads, enforce edited/new mapping rules, prove whole revision publication and old-worker compatibility. |
| Report coverage was mistaken for report completeness | **Confirmed scoped gaps.** Snapshot/frozen-run framework and incident summaries exist; policy inventory/decision outcomes, profile totals, recording coverage and complete per-fact audit/summary families do not. | Plausible-looking report cannot account for the whole site; absent data risks looking like zero or supported fact. | Define per-owner fact contracts, availability/freshness semantics, all required summaries and source transition before accepting full-site reports. |
| Connected ownership and time semantics were not reconciled end to end | **Source-backed risks, pending reproduction.** Separate report data/HTML requests can mint separate runs; delayed report retry can reuse a key with a moving interval; Analytics merge can substitute secondary data when owner returns a legitimate empty set. See Reports analysis. | Preview and generated figures may diverge; safe retries may conflict; valid zero can resurrect stale counts. | Freeze run identity/time once, replay durable receipts, make empty owner success distinct from owner failure, use independent fixture oracles. |
| Environment and proof prerequisites were treated as residual notes | **Confirmed handoff limits.** Viewer unavailable, admin-only verification, local Docker gate unavailable, live AI/provider proof not recorded; setup document says MQTT disabled. | Multi-role, broker, playback and delivery defects survive a healthy workload check. | Preflight before scheduling dependent acceptance. Mark blocked/not tested with owner; do not waive them through model review or health checks. |
| Release breadth and handoff drift obscured exact responsibility | **Confirmed record mismatch; causal contribution inferred.** Original plan called for separate slices; HEAD title combines continuation work, current handoff predates release status, and new dirty edits already exist. | Regression attribution and rollback become harder; a later agent can reuse stale pass counts against different bytes. | One integrator, explicit file ownership, compatible release slices, immutable evidence manifest and a small current-state handoff. |

The supplied evidence does **not** prove duplicate database rule IDs, loss of particular user drawings, every reported save error's cause, or failure of every non-Drawing discipline. Capture network/owner readback for those reproductions before fixing a guessed cause. Do not attribute this to a particular model's capability without measured evidence; task decomposition and acceptance enforcement failed regardless of model label.

## 4. Model roles and continuous guidance

Use the exact model/effort split requested. Astra is capped at medium for every role, including exceptional implementation. Do not raise Astra effort automatically; decompose difficult packets within this cap. Model choice does not replace a runnable check.

User-directed token policy: [JEV-ORCHESTRATION-PLAN.md](./JEV-ORCHESTRATION-PLAN.md) governs routine routing, bounded evidence judgments, escalation and usage measurement. Jev replaces suitable repeated full-model reviews; it is not an extra mandatory call after every tool result. Deterministic checks run first. Astra-medium remains responsible for new contracts, consequential/cross-owner decisions and release integration.

| Role | Model | Effort | Responsibility |
|---|---|---|---|
| Planning brain | `gpt-6-astra` | `medium` | Root-cause hypothesis, contract decisions, UX states, task decomposition, instructions, integration review and next-step guidance. No implementation in this role. |
| Default bounded judgment layer | Jev through configured OpenRouter route, `~typesafe/jev-latest` | Direct typed evaluate call | Route approved packets, select useful source excerpts, compare requirements/tests, triage failures, choose discriminating checks, screen claims and rank unresolved work. Batch independent questions over compact evidence; no code, prose generation or completion authority. |
| Low-effort executor | `gpt-6-luna` | `high` | Exact evidence collection; isolated labels/empty states; narrow test expansion against a frozen contract; documentation and evidence bookkeeping. |
| Medium/high-effort executor | `gpt-6.1-sol` | `high` | Stateful UI, backend integration, ordinary persistence/retry changes, connected tests and most implementation packets. |
| Exceptional executor | `gpt-6-astra` | `medium` maximum | Coupled migration/atomicity, snapshot consistency or recovery algorithms after Astra-medium planner documents why Sol-high is insufficient. Decompose work instead of increasing effort beyond medium. Separate executor role from planner. |

For this planning run: two Astra-medium planners inspected Drawing/AI and Reports/Analytics in parallel; a Luna-high executor collected bounded test/release evidence; Jev was called directly. No feature implementation was delegated or begun. The parent coordinates evidence and authors this recovery pack.

### Packet instruction contract

Every executor receives: baseline SHA and dirty-file exclusions; requirement/scenario IDs; user-visible before/after behavior; exact files it owns; read-only dependencies; stable API/event contract; failure states and invariants; minimal proposed change; regression first; commands to run; evidence destination; what to return if blocked. Worker returns diff, root-cause evidence, first failing test, passing checks, remaining gaps and handoff. No executor can mark its own packet accepted.

If model unavailable, leave that slot pending and use independent work. Do not silently replace Luna/Sol/Astra or send implementation to Jev. All coding follows Ponytail: reuse existing owners, transaction/outbox helpers, Playwright, Jest and Node test tooling. No new orchestration framework or parallel taxonomy database.

### Evaluation loop

1. Astra-medium freezes each new or changed packet-family contract and expected results. Reuse approved contracts for routine packets. Tools resolve deterministic facts; Jev handles genuinely ambiguous routing/evidence selection before broad investigation.
2. Executor produces the smallest failing reproduction and repair within its file lease. Jev can select the next discriminating check from supplied candidates when observations leave competing causes.
3. Run required executable checks. Jev screens bounded requirement/diff/assertion evidence where semantic judgment is needed. Approved low-risk packets use this screen, exact source verification and integrator review instead of a duplicate full Astra pass. New contracts, security, persistence, coupled migrations, contradictory evidence and release decisions require Astra-medium review.
4. Execute focused owner integration and connected checks. Independent acceptance execution remains required where specified. Jev ranks missing optional coverage within fixed severity classes; it cannot remove mandatory tests, waive missing roles or turn confidence into a pass.
5. Integrator combines compatible changes, reruns affected cross-lane edges and updates the evidence ledger. Rerank only when evidence changes; reuse unchanged judgments with provenance/freshness checks. After two speculative fixes, collect new evidence. Record available tokens and escalation/rework; claim no savings percentage without comparable measurements.

Score implementation and testing separately, per requirement, on four explicit levels: **0** absent/unexamined; **1** code or mocked behavior only; **2** reproducible local owner integration and contract checks; **3** intended deployed revision, permitted and denied journey, restart/retry/readback and UX evidence. Report levels by name; do not turn Jev probabilities into a percentage of product completeness.

Packet priority: first security/data loss/false durable status; then core blocked journeys and wrong facts; then normal-flow usability; then cosmetic refinements. Within each class rank severity, number of dependent journeys and ability to unblock evidence. A high average cannot hide one hard failure. Model ranking is advisory; deterministic failures, missing roles or absent artifacts override it.

## 5. Parallel work without conflicts

Current harness has four active slots including coordinator. Maximize safe work, not simultaneous writers:

- Planning phase: coordinator + two Astra-medium planners + one Luna-high evidence executor (used here).
- Contract-definition or escalated implementation phase: coordinator + Astra-medium guide/reviewer + two executors. Direct Jev evaluations do not require an agent slot. Reuse idle agents only with the correct explicit model/effort; otherwise create a correctly configured replacement.
- Normal implementation after contracts stabilize: coordinator + three disjoint executors, with direct Jev judgments. Reserve a slot again for Astra-medium contract changes, escalations and integration/release review. Do not keep a resident planner rereading unchanged context or spare agents waiting on dependency work.
- One file has one writer at a time. Lease includes test files, locale files, generated schemas, snapshots and package scripts. Shared gateway/controller, contract barrel, translation catalog, Playwright config, root package.json and Helm values belong to integrator unless explicitly leased.
- Readers may inspect shared files; requested shared edits become a small integrator patch. No worker formats the repository, regenerates all contracts, updates lockfiles casually, resets other edits or commits another worker's changes.
- Each packet gets distinct test IDs/output directories and fixture namespace. Pure/mock tests can run concurrently. Tests touching one camera/revision or provider recipient serialize. No increase to global Playwright workers until data isolation is proven.
- Only integrator stages/commits and runs deployment. If worktrees are used, base them on the recorded intended commit, use `codex/` branches and do not copy unrelated dirty changes. Current checkout is adequate for disjoint document/evidence work.

Proposed waves (dependencies, not wall-clock promises):

| Wave | Executor A | Executor B / optional C | Integration condition |
|---|---|---|---|
| 0: truth and prerequisites | G0 requirement/evidence inventory and failing reproductions | G1 real fixture/auth/media setup; current dashboard/IAM edits reconciled by their owner | Baseline, roles, required owners, safe recipients and local runtime status explicit |
| 1: independent repair | D0 planner freezes Drawing contract; D1 identity/selection subpatch follows | R1 report contract/freeze; L1 LPR acceptance can use third slot when planner idle | Separate paths and no shared translation/controller writes; full persisted editor acceptance waits for D2/D3 |
| 2: owner correctness | D2 Drawing V2 adapter/atomic revision + D3 multi-rule validation, sequential where files overlap | R2 complete owner facts + A1 Analytics authority; serialize same Analytics owner edits | Owner responses and compatibility tests pass |
| 3: downstream connection | I1 real mock-worker HTTPS sync/readiness, then MQTT | M1 Watchlist/Recording/Forensics owner journeys; N1 delivery state/provider sandbox | Stable rule/media/identity contracts from wave 2 |
| 4: reporting summaries | R3 summary families/source migration | G2 cross-role/UI variants, replay/crash harness; R4 forecast and R5 explanation validation use separately leased paths | Identical metric semantics reconcile; corrected semantics have independently verified divergence records. Existing frozen runs remain unchanged across source-mode changes. |
| 5: release acceptance | Integrator deploys smallest compatible completed slice | Independent executor validates exact revision; planners rank failures | Connected journeys, role matrix, UX and narrow rollback gates pass |

Do not defer all integration to wave 5. Each lane must cross its first real owner boundary as soon as its minimal slice works; wave 5 is final convergence.

## 6. Implementation packets and ownership

Paths below identify existing ownership, not permission for a broad rewrite. Before each lease, enumerate exact touched files and every caller.

Packet IDs in this master plan are canonical for future dispatch. The earlier specialist analysis files contain local packet labels for explanation; do not schedule those labels as separate or duplicate work.

| Packet / default executor | Change and owned area | Dependencies / exit evidence |
|---|---|---|
| G0 / Luna-high | Requirement ledger and saved-evidence audit; add proposed scenario IDs to existing tests. Integrator owns any change in `tools/quality/ci-release-gates.mjs`, `apps/web/playwright*.ts`, root scripts and `.github/workflows/**`. | First packet. Every original requirement maps to implemented/missing/unverified with reason. Release evidence validator rejects skipped required cases, wrong SHA, mocked proof promoted to connected proof, missing role and missing artifact. Use one small manifest validator, not a new platform. |
| G1 / Sol-high | Reuse runbook, fixtures, auth helpers and owner clients for shared connected fixtures. Dedicated proposed `apps/web/tests/e2e/connected-workflows/` specs and helpers; test-owned artifacts. | G0; real service stack and separate principals. No read API success substitution. Manifest records created IDs and cleanup intent. |
| D0 / Astra-medium planner | Freeze the Drawing contract: geometry/rule identity, shared geometry, persisted rule draft schema, reviewed-draft token, legacy eligibility, worker projection and strict intake compatibility. No feature code in this role. | G0 source trace. This is the common predecessor of D1/D2/D3, not a dependency loop between their implementations. Decide editing-history scope explicitly: label correction alone cannot waive required undo/redo. |
| D1 / Sol-high; isolated identity/selection subpatch Luna-high | `VideoCanvasOverlay.tsx` and its Drawing-specific helpers/tests: stable actual identity display, selected new/duplicated shape, discoverable rule list, independent geometry/rule state, dirty/pending/failure UI, taxonomy loading/retry/empty/invalid options, category and severity/channel summary. Reuse bounded edit history for agreed undo/redo semantics. | D0 contract. Identity/selection subpatch can land early; full persisted editor acceptance requires D2 owner and D3 intake/evaluator. Overlay/client/mapper edits are sequential file leases. Exact new/edited/legacy behavior proven through save/reload; display fallback does not prove DB duplication. |
| D2 / Astra-medium executor if migration warrants; otherwise Sol-high | Own full compatibility chain: immutable geometry + measurement bindings + V2 rule records → published worker projection/snapshot/changes → existing strict measurement validation → evaluator. Route new/edited rules through one canonical writer with derived compatibility projection, never independently authoritative dual writes. Preserve exact event envelope and rule/revision/hash correlation. | D0 contract; coordinate D3 interface before consumers change. Reuse transactions; atomically compare the reviewed-draft token and publish the complete geometry/rule set plus withdrawals/outbox. Real Mongo proof covers any-rule failure, concurrent edit conflict, lost-response retry and old-worker compatibility. UI-only POST replacement is insufficient. |
| D3 / Sol-high | Alerts rule evaluation and taxonomy reference validation; strict AI measurement caller path and focused multi-rule tests. | D2. Queue-only/crowd-only/both/neither, schedules, same Alert Type, independent episodes, stable per-rule event IDs, replay and two-minute boundary. Do not add mandatory `observationId` or infer sibling rules from geometry. |
| I1 / Sol-high; exceptional consistency repair Astra-medium | Topology snapshot/change/readiness owner, runtime-config controller, existing wake contract/connector relay and setup guide. Implement missing pieces only after actual interface reproduction. | D2 contracts; machine credentials separate from humans. HTTPS bootstrap/cursor recovery/exact applied revision first; compatible broker/relay wake second; polling remains valid recovery. MQTT-disabled state cannot be called MQTT accepted. |
| L1 / Sol-high | Existing LPR owner, Web inspector and policy route; real Mongo upsert/replay/effects tests. Repair only reproduced residual failures. | G1. All six decisions, policy distinction, crash/timeout/retry, disabled Ledger everywhere, saved-but-readback-unavailable and real evidence availability. |
| N1 / Sol-high | Alerts notification outbox/provider callbacks/history and report notification adapter where leased; provider-sandbox tests. | G1 + D3 or controlled standalone owner fixture. Receipt correlation, durable retry, forward callback state, signature/tenant validation. Final controlled recipient proof requires explicit recipient authorization, not inferred from historical notes. |
| M1 / Sol-high | Watchlist owner and tests; Recording owner/media handoff tests; Forensics owner adapters/job tests split into separately leased files. | G1; D3/N1 for match-to-alert downstream. Real owned clip with decoded frames and position advancement; job cancellation, replay, partial/final and evidence scope proven. |
| A1 / Sol-high | Analytics aggregation plus relevant Gateway service and UI filters. Resolve owner-empty vs owner-failed behavior; use Alerts authority for incidents and Analytics for measurements. | G1, D3, L1, M1 as respective metric families become available. Independent values at each scope/time boundary; preserve no-permission empty results, no invented occupancy/density. |
| R1 / Sol-high | Reports Web preview plus Reports run/request/receipt path: one frozen run ID, fixed interval/timezone, shared fact snapshot across preview/HTML/PDF/download/email; retry existing receipt. Persist artifact object identity and digest. | Contract frozen first; source-backed retry/preview risks reproduced. Save crash/retry and preview-generation time drift tests before declaring repaired. Stored/downloaded/outbound-attached bytes for the same PDF artifact must have identical hashes. |
| R2 / Sol-high, owner API subpatches separately leased | `report-site-facts.ts`, owner fetch adapters, evidence claims and rendering. Add LPR policies/decisions, Watchlist profiles, recording coverage/availability and full source-backed audit fields. | R1; owners emit scoped checked facts. Distinguish observed zero, unsupported, unavailable, stale and partial. Source health/completeness matters beyond recordCount. Current camera status must not be labeled historical end-of-report status without temporal evidence. |
| R3 / Astra-medium for coupled summary/migration; Sol-high for bounded adapters | Existing Reports projections/buckets and fact-source selection. Extend hourly/daily summaries by metric semantics, owner dedupe/watermark, corrections and bounded repair. Implement `legacy → shadow → owner` transition with named divergence diagnostics and reversible selection. | R2, A1. Gauge/nonadditive metrics do not sum blindly. Reconcile semantically identical facts; expected legacy defects have explicit adjudicated differences, not a forced equality test. No destructive backfill or collection deletion. |
| R4 / Sol-high, Astra-medium methodology review | Deterministic forecast baseline and offline backtesting against golden complete histories; existing explanation path accepts verified computed values only. | R2/R3 history quality. Insufficient history stays Forecast unavailable. Include method, train/holdout range, horizon, error, interval and quality; no training/holdout leakage. Forecast implementation remains open until validated or explicitly removed from scope. |
| R5 / Sol-high, Astra-medium fact/claim contract review | Existing report-summary LLM adapter and evidence/rendering path: validate returned factual claims against frozen fact references and supported evidence, or reject to deterministic fallback. Source text is untrusted; locale validation and a system prompt alone are insufficient. Prefer existing structured contract and deterministic number rendering over a new AI framework. | R1/R2; serialize shared report files with R2/R4. R15/R16 cover injected instructions, unsupported numeric/causal claims, malformed responses, unavailable facts and timeout. Authoritative values never come from generated prose. |
| G2 / Sol-high for dynamic tests; Luna-high for frozen-contract variants | Connected suites, role matrix, RTL/keyboard/phone-width and affected native consumer regression. Independent acceptance executor writes assertions from oracle, not from feature outputs. | Incrementally all packets. Entry-path, interleaving, refresh/reopen, wrong-role and failure recovery cases in matrix; screenshot is supplemental, never save proof. |

Shared ownership decisions to freeze first: rule identity/all-rule publication boundary; taxonomy validity rules for new/edited legacy records; owner-empty/failure distinction; fixed report run/fact audit contract; supported correction semantics; exact permission matrix from actual grants. Small contract patches land before parallel consumers; no agent invents a second protocol.

## 7. Testing design and evidence rules

### Proof layers

| Layer | Real components / permitted simulation | Claim allowed |
|---|---|---|
| Unit/contract | Parser, evaluator or UI isolated with mocks | This function/state transition matches its contract. |
| Owner integration | Real service persistence/transactions/outbox and auth boundary; downstream external failure controlled | Owner saves, rejects, retries and replays correctly. In-memory mock DB cannot prove Mongo uniqueness/transactions. |
| Local connected | Browser → actual Gateway → owners → real local databases/bus/storage → browser readback. Synthetic AI inputs through supported machine interfaces. | Controlled end-to-end local journey works. Recognition accuracy unproven. |
| Staging connected | Exact digest-pinned revision, genuine role accounts, actual owner APIs/media, authorized controlled worker and delivery destinations | Specified staging journey works for recorded roles/scopes/time/data. |
| Provider/device-specific | Real authorized recipient receipt or native-device playback/accessibility as applicable | Only that provider/device outcome, with its limits. |

Connected suites must not `route.fulfill` the product's save, publish, readback, generation, delivery-success or media-byte endpoints. Fault injection may abort/delay transport or make a real sandbox dependency fail, labeled in evidence; success still comes from real product handlers. Static UI tests may retain stubs in a separate named suite. Native HTML video must decode owned bytes; a correct `src` is insufficient.

Expected results originate from a versioned fixture manifest and independent truth table created before test execution. Never calculate expected counts using the same application aggregation function being tested. Compare semantic values and record IDs, not only HTTP success. HTML and PDF compare extracted metric values, scope and run ID. For the same saved PDF, storage, download and captured outbound attachment must share artifact identity and byte digest; metadata differences are acceptable only between explicitly distinct render artifacts, not excuses for delivering a different file.

### State and interaction coverage

Each write journey covers: absent → create/edit → dirty → confirm (where required) → pending → persisted → owner readback → downstream apply → visible state. Branch at cancel, validation failure, denied, offline, response lost after commit, refresh, back/navigation, repeated click, concurrent editor and stale version. Invariants hold at every transition; success in one path does not cover the others.

For every discipline run: first use/empty; existing data; several related records; edits and deletions; interruption before and after commit; delayed/out-of-order data; cross-site/cross-tenant direct access; fresh/stale/partial/unavailable; accessible navigation. Use a pairwise set for low-risk dimensions, plus full combinations for high-risk interactions (role × write, multi-rule × retry, tenant × media, time × scope × metric). Do not claim exhaustive coverage from one Cartesian sample.

Required display checks: 320/375/768/1280 CSS px, 1366/1536 sidebar cases, 200% zoom, English/Arabic RTL, long content, keyboard-only focus/confirmation/escape/return and one screen-reader spot check per changed interaction. Capture missing focus, clipped primary action, wrong reading order and undiscoverable next action as core-flow defects. Use existing design components; approve concrete before/after states with Astra-medium before polishing.

### Data pack and isolation

Use at least two tenants, two sites in the primary tenant, two floors, authorized and unauthorized cameras, enabled and disabled taxonomy, two geometries with independent queue/crowd rules, counting-only rule and a legacy rule. Include LPR visit/policy/actions, owned synthetic face profiles, playable clip, search job, scheduled and manual report, complete and partial owner facts. Each item carries a run namespace where supported and a manifest mapping where schemas forbid extra fields. Preserve strict AI request schema.

Manifest records source timestamps, timezone, immutable rule revisions/hashes, event IDs, expected incident membership, clip offset/range, source watermarks, evidence IDs and expected report values. IDs are unique per parallel lane. Reuse the same manifest across cross-product journeys, not separate convenient datasets. Freeze clock in unit tests; in staging choose recorded fixed windows and controlled offsets, do not change server clocks.

Inject failures on both sides of commit: connection loss before request; response loss after durable save; owner readback unavailable; process crash after claim/before acknowledgement; duplicate callback/event; recovery after restart. Use bounded polling with diagnostic last state instead of arbitrary sleeps. Derive deadlines from configured retry/readiness contracts; record chosen test timeout and observed latency separately. Performance thresholds must come from approved SLOs or explicitly proposed baselines, never invented pass thresholds.

All fixture writes use approved owner APIs. Cleanup only run-owned records through supported delete paths after evidence capture and authorization; no blanket database purge. Preserve failing-run fixtures for diagnosis with a documented retention owner. External delivery tests start with sink/sandbox; real recipient tests are capped and separately authorized. No DNS, traffic, secrets payload change, bulk backfill or destructive cleanup implied by this plan.

### Connected journeys required

1. Drawing → real mock worker sync → strict measurement ingress → per-rule detections/incidents → evidence → notifications → Dashboard/Alerts/Analytics → frozen site report.
2. LPR visit → each operator decision/policy distinction → durable history and effects → evidence playback → Analytics → Reports, including response loss and restart.
3. Watchlist profile → AI sync → match/non-match → incident and delivery → evidence → Analytics/Reports, then profile edit/disable/delete.
4. Recording ingest/index → search/list → exact playback from every deep link → expiry refresh/denial → report availability; Face Search job → partial/final/cancel/retry → same owned recording.
5. Each permitted and forbidden journey under genuine roles and two tenants; simultaneous edits and late messages cannot cross users, cameras or revisions.

Full sequences and assertion oracles are in [DYNAMIC-ACCEPTANCE-MATRIX.md](./DYNAMIC-ACCEPTANCE-MATRIX.md). All rows start **Not run**; older fixture tests cannot mark them passed retroactively.

## 8. Gates, release and rollback

Separate code readiness from deployment and feature acceptance. State progression: **planned → reproduced → implemented → focused verified → owner integrated → local connected → staging verified → accepted**. Failure, blocked, not run and skipped remain distinct. An accepted row must identify all required proof; a missing account is Blocked, not Passed.

Before deployment, run focused service/UI checks, affected builds/contracts and canonical `pnpm run release:docker:verify`. Recorded Docker/env limitations must be rechecked before execution; do not fabricate credentials or a passing result. Missing local runtime blocks that gate while independent implementation proceeds.

During future authorized rollout use the repo `deploy-test` skill and `tools/deploy/invoke-veyviz-staging-deploy.ps1`: Cloud Build affected first-party images, capture digests, Terraform validate/plan with staging backend/inputs, digest-pinned Helm to project/namespace/release `veyviz-staging`. No direct Kubernetes mutations. Do not deploy from the currently dirty checkout. First reconcile source ownership, commit and push the intended clean source. Freeze source between build and runtime phases.

Post-deploy mandatory commands, in the repo's shell/RTK routing:

```powershell
rtk proxy node tools/quality/runtime-slo-security-check.mjs
rtk proxy pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium
rtk proxy pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium
```

Set `E2E_WEB_NO_SERVER=1`, `E2E_WEB_BASE_URL=https://staging.veyviz.com`, `E2E_IGNORE_HTTPS_ERRORS=1`, `E2E_DEFAULT_TENANT=demo`, `RUNTIME_BASE_URL=https://staging.veyviz.com`, `RUNTIME_GATEWAY_HEALTH_URL=https://staging.veyviz.com/api/healthz`, `RUNTIME_LOGIN_URL=https://staging.veyviz.com/login`. Credentials come from operator environment. Connected fixture tenant/scope is explicit and must match its credentials; do not let default `demo` silently select the wrong fixture.

These commands are necessary baseline checks, not the connected acceptance matrix. Run the new connected suite separately, with explicit expected test count, required roles and no silent skips. Wait for deployment convergence; inspect startup races before rerunning auth once. A retry that passes does not erase the first failure or excuse a functional flake.

Each compatible slice records SHA, dirty-diff absence, image digests, chart/config hashes, run ID, revision, exact services restarted, previous compatible revision, commands/results, scenario IDs, sanitized requests/owner readbacks, traces/screenshots, fixture oracle, remaining gaps and rollback procedure. Historical revision 138 is a baseline candidate only; determine the immediate compatible predecessor at rollout time, not from this document's age.

Rollback rehearsal: preserve stored decisions/rules/report runs; retain old readers and provider adapters while persisted work needs them; prove rollback does not duplicate effects or mark newer AI state applied. Drawing migration uses additive compatibility, Reports returns source mode to legacy without deleting facts, MQTT can disable wake while HTTPS recovery continues. Broken rollback blocks acceptance. No destructive restore is authorized here.

Hard fail: tenant/site leak, forbidden write, lost or falsely failed durable action, duplicated effect, wrong incident/detection membership, unacknowledged AI revision labeled applied, unplayable media labeled available, unreproducible report value, incompatible existing AI payload, or broken rollback. Close all P0/P1 and core-flow P2 defects; cosmetic exceptions need owner and backlog ID. Whole-product status stays incomplete while any mandatory requirement is missing or blocked.

## 9. First executable tranche

Requirement routing back to the continuation plan (detailed original clauses remain binding):

| Original section / work area | Repair owners | Acceptance families |
|---|---|---|
| §5 baseline/sidebar | G0/G1/G2 + current change owner | B01–B05 |
| §6 Dashboard/Alerts UX | G2 + Dashboard/IAM owner; A1 for authority | DA01–DA08, P01–P06 |
| §7 LPR | L1, N1, R2 | LP01–LP10, C03 |
| §8 Drawing/taxonomy | D0–D2 | D01–D21 |
| §9 independent rules | D2/D3 | MR01–MR07, O1 |
| §10 AI sync/readiness/MQTT | I1, D2, G2 | AI01–AI11, D21 |
| §11 delivery truth | N1, R1/R5 where report delivery applies | N01–N09 |
| §12 Watchlist | M1, D3/N1, R2 | W01–W06, C04 |
| §12 Recordings | M1, R2 | V01–V08, O2 |
| §12 Face Search | M1, R2 | F01–F06, C05 |
| §13 Analytics | A1 + relevant fact owners | A01–A10, O1/O3 |
| §14 Reports, summaries, explanation/forecast | R1–R5 + owner API leases | R01–R18 |
| §15 roles/tenant | G1/G2 + actual IAM owner | P01–P06 across all writes/reads |
| §16–18 connected acceptance/gates/evidence | Integrator, G0/G2, Astra-medium reviewer | C01–C08, B04/B05, all required families |

The connected plan's ten sections map to these same packets, including snapshot consistency, independent per-rule events, persistent UI states and compatibility boundaries. G0 expands this section map into a clause-level ledger before implementation; this table is not a claim of clause-level closure.

Start G0 and G1. Record exact current Drawing reproduction from empty camera and existing multi-drawing camera, including request/response, local draft state and owner readback. Astra-medium freezes D0 before D1/D2/D3 execution. In parallel reproduce report preview/run identity and empty-owner Analytics behavior using existing helpers. These observations determine the smallest repair and prevent another cosmetic-only fix.

Do not give a calendar estimate before G1 establishes runtime, role, media and provider prerequisites. At the end of wave 0 estimate each packet from observed failing journeys and measured build/test duration; publish critical path and blockers. Parallelism cannot remove shared schema, deployed revision or provider dependencies.

## 10. Investigation execution record and review addendum

Intent: evidence-backed root-cause diagnosis and extensive implementation/testing plan. Scope: the two supplied plans and current relevant source/saved release evidence. Coordinator decision: recover requirement-by-requirement; keep useful implementations; no live mutation in this planning turn. Worker sequence: two Astra-medium planning lanes plus Luna-high evidence executor; direct Jev judgment. Files changed: this recovery documentation pack and a short current-task pointer; existing application/config edits preserved. Confidence: high for quoted source/test gaps; conditional for causal process interpretation; runtime defect claims remain unproven until reproduced. Risks: dirty concurrent edits, stale index, missing real accounts/runtime/provider evidence. Next action: G0/G1 and Drawing empty-camera reproduction.

Tool availability: Ponytail and i-have-adhd guidance installed/read; RTK 0.43.0 callable. Headroom stats called successfully; compression/retrieval tools exposed but compression not required for this bounded final pack; automatic proxy unavailable. QMD callable/indexed but repository context last indexed September 25; current source documents used. Archex repository index exists; retrieval returned missing SPLADE rows; exact searches/source reads used without rebuilding. Jev callable through configured OpenRouter route. Optional `query-scope-router`/`context-minimizer` helper skills were not found in bounded skill search; explicit scope and read bounds used instead.

Jev initial judgment selected acceptance-to-evidence mapping as the next useful investigation and enforcement of existing requirements as the supported gap. That advisory was verified against original plan acceptance language and current test assertions, not treated as proof of runtime defects. Final review details are recorded in [REVIEW-RECORD.md](./REVIEW-RECORD.md).
