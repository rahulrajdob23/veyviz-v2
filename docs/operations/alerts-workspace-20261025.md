# Alerts workspace redesign — deployed, acceptance pending

User-authorized result: rebuild the Alerts tab to match the supplied 1707×880 screenshot and `veyviz_web_alerts_multi_dimensional_1_click_triage_ui.html`, with real Veyviz data and durable actions. Approved plan is the oracle; the attached agent confession is execution guidance, not permission to change scope.

This is a new Alerts redesign assignment. These work IDs do not replace or award any historical programme family.

## Ownership and current state

- Source: isolated `codex/alerts-workspace-20261025`, base `c372bc0bee639e6c302da2860683837aa07fdbd6`.
- Root: contracts, Gateway/BFF, model registration, migrations, integration and evidence. Workers: UI, Alerts reads, triage/preferences, Ledger projection and taxonomy, with disjoint file ownership.
- The existing held-five chat retains its primary checkout. Root took the exclusive Alerts release window only after fresh idle snapshots and actual baseline reconciliation; no cross-chat messages or primary-checkout edits were made.
- Actual deployed version is214: owners213 through canonical1639be8a, then Tenancy-only214 through canonical0dcef6a2. Both native jobs and their original runtime proofs passed. All36 controller UIDs, complete rendered resources and protected settings remain bound.
- No local server, compiler, database, dependency bridge or product-test harness. Server checks in Cloud Build; visible journeys directly in staging browser.
- Frozen implementation executor is76a1ba8b63fb81c0ae6f3d9bd4d5f27b30f7725d. Web image uses actual feature016f532; four backend images retain actual source374147555. Full consumed Docker inputs match the final feature/executor; no native receipt is relabeled.

## Current evidence and remaining work

The implementation includes the four facet bars, compact queue/inspector, account saved views and pins, shared-window keyset paging, owner-side five-second facet caching, durable triage with an immutable delivery record, Ledger projection and selected-incident audit view, secure evidence reuse, pivots and taxonomy metadata. Existing owners and UI components are reused. No new service or infrastructure was added.

Final feature qualification26459439 passed427 Jest,41 Tenancy and117 Node assertions, with no skips/todos or code-generation diff. The actual isolated100k-row fixture completed two pages plus facets in2895ms; the keyset query examined51 documents/51 keys. This is an isolated Cloud measurement, not staging user-path latency. All five selected native images succeeded. Actual owners capsule6405b1e0 and driver capsule2582aea6 each passed173 Python/783 CJS cases, including the real pinned Helm parser and exact native/source/proof joins. Original source-wide catalogue checks retain seven inherited failures; no repository-wide green claim is made.

The isolated migration Job completed at22:51:28UTC and all13 ordered index keys/options match. Owners213 passed full convergence and independent fresh capture54620f6b. Driver214 retained those owners and changed only Tenancy to digest92eba280. Originals are under `artifacts/alerts-workspace-20261025/release/owners-v2/`, `post-owners-capture/results-54620f6b/` and `driver/`.

Post214 runtime smoke6f788ef1 passed all five original checks: gateway health/deep health200, login200, browser BFF403 and query-token400, with TLS verification enabled. Public browser jobf46abad4 passed the unmodified10 auth-entry cases and one signed-out matrix case, with zero skips, retries, unexpected or flaky outcomes. Original raw reports and assessment are retained under `release/public-entry-checks/public-entry-results-f46abad4/`; smoke originals are under `release/post-owners-capture/runtime-slo-results-6f788ef1/`. Admin/viewer protected-route coverage is blocked by missing operator credentials. The browser handoff remains unsigned. All original Alerts families below still require their complete current actor/scope, visual, positive/negative, responsive and Arabic journeys.

Services rolled: Web, API Gateway (core and Alerts Deployments), Alerts, Operations Ledger and Tenancy. The canonical commands were `tools/deploy/invoke-veyviz-staging-deploy.ps1 -Phase Runtime -Execute` with the exact immutable owners/driver request, admission, generation and source arguments retained in `release/invoke-owners-v2.ps1` and `release/invoke-driver.ps1`. Server checks ran only in Cloud Build. Post214 commands were `node tools/quality/runtime-slo-security-check.mjs --json`, `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium --reporter=json --retries=0`, and the same Playwright invocation for `prod-matrix.spec.ts` restricted to its original signed-out case. The full authenticated matrix was not run.

Exact smoke URLs checked: `https://staging.veyviz.com/api/healthz`, `https://staging.veyviz.com/api/healthz/deep`, `https://staging.veyviz.com/login`, `https://staging.veyviz.com/api/cameras/registry` and `https://staging.veyviz.com/web-api/alerts?access_token=blocked`. Public browser checks additionally exercised the original localized signed-out/login/PWA paths from the unmodified specs. The protected Alerts screen still needs actual signed-in verification against the supplied oracle.

Rollout used the canonical staging script and Helm rollback-on-failure; all previous selected digests were checked available. Any later manual rollback or narrow redeployment needs a fresh current-baseline canonical packet, rather than replaying an expired one-shot admission. Prefer a Web-only rollback when appropriate; retain the additive indexes and cleanup-aware backend owners after durable workspace writes. A previous-image rollback does not undo database state.

Codex with Ponytail handled implementation, with bounded Sol6.1 worker/review assignments. Astra MEDIUM supplied consequential alternatives and evaluation advice only. Jev's actual OpenRouter call returned an expired-key401; no Jev approval or completion credit is claimed. Tool/index availability gaps and exact-search fallbacks were reported at startup.

## Acceptance ledger

All rows remain **PENDING** until all their original runtime variants are proved. Track source-fixed, Cloud-check-proven, deployed and actual-user-proven separately. No build/smoke/sample awards a row. Preserve failed evidence before any changed retry.

| ID | Required original result and variants | Evidence destination |
| --- | --- | --- |
| AR-VISUAL | Screenshot geometry/density/colours/typography, four facets, 50/50 queue-inspector, reference state at1707×880; dark/light;1024px breakpoint and smaller-screen Queue/Inspector | artifacts/alerts-workspace-20261025/ui/ |
| AR-READ | All filter intersections and self-excluding CHML counts; same queue/facet window; incident vs detection totals; explicit OlderC; zero/unassigned topology;500-type catalogue;100k+ history | artifacts/alerts-workspace-20261025/read/ |
| AR-CURSOR | Keyset ties, next-page/filter/scope binding, expiry/invalid errors, live refresh/selection/deduplication; legacy page callers retain behavior | artifacts/alerts-workspace-20261025/read/ |
| AR-PREFS | Same-account cross-device save/remove/restore and type/topology pins; other-account/tenant isolation; conflicting edits preserved; lost-response replay | artifacts/alerts-workspace-20261025/triage/ |
| AR-TRIAGE | One-click Ack/Resolve persists; actual continued detection preserves resolved state; real new episode unreviewed; competing actors, retries, transaction rollback; unauthorized camera/tenant refusals | artifacts/alerts-workspace-20261025/triage/ |
| AR-EVIDENCE | Real snapshot/clip/live, floating window lifecycle, pivot chips, actual grouped detections; unavailable states; capability/permission-gated PTZ; playback stops on scope loss | artifacts/alerts-workspace-20261025/ui/ |
| AR-AUDIT | One immutable transition received once by Ledger; out-of-order delivery preserves latest state; history remains Alerts-authorized; full Ledger/report gating preserved; projection freshness honest | artifacts/alerts-workspace-20261025/ledger/ |
| AR-TAXONOMY | Allowed administrator saves icon/short name and sees readback/reload; other users refused; existing policy/defaults/settings retained | artifacts/alerts-workspace-20261025/taxonomy/ |
| AR-RELEASE | Complete submitted source/tests/fixtures/config audited; affected Cloud checks and digest images; canonical staging rollout/convergence; actual browser journeys and auth/protected-route regressions; prior-digest rollback references; final Git reconciliation | artifacts/alerts-workspace-20261025/release/ |

## Decisions locked by the user and plan

- Full visual and functional redesign; no silent reduction to existing UI with connected buttons.
- Resolve stays resolved during continued detection and shows “Still being detected”; a new episode starts unreviewed. Machine state remains independent.
- Saved views follow authenticated tenant/account. One-click triage has no mandatory reason modal or added reopen feature.
- Preserve customer Ledger capability gate and discarded rule engine. New triage projection is separate from old required-topology event schema.
- Window is server-established and shared by queue/facets/cursor until refresh. Five-second cache freshness is not a frozen live-data guarantee or cached authorization.
- Tenant purge fences new triage and preference writes on a retained Alerts-local tenant generation record; Ledger retains its independent delivery fence. Only minimal tenant identity/counters/purge time remain. New incident triage fields are unset without deleting legacy incident authority; this does not establish complete legacy incident erasure. Actual concurrent-purge proof remains required.
- Tenancy is a fifth affected image because it enforces the expanded owner cleanup receipt inventory. Qualify its existing driver with the submitted contracts; let updated Alerts/Ledger owners converge before the stricter driver. The older driver accepts surplus counts but does not enforce the new inventory. After durable workspace writes exist, a backend rollback must preserve cleanup-aware owners; a previous-image rollback alone cannot establish removal of the new data.

## Advance gates

1. Source gate: inspect actual caller, contracts, transport, receiving owner, persistence, configuration and UI readback together. Review every submitted check input before spending on Cloud execution.
2. Check gate: actual Cloud result with exact source/fixture custody; missing/skipped prerequisites remain pending. Reuse qualified unchanged inputs.
3. Release gate: one effect owner; exact deployed baseline, previous digests and reviewed changes; canonical Cloud/Helm path with waited convergence. Reconcile actual effects after ambiguous responses before retrying.
4. Acceptance gate: current staging actor, resource and scope plus original positive/negative variants and independent saved-state evidence. Source/test/build/deployment are supporting evidence only.
5. Retry gate: after one failed correction, require discriminating evidence and bounded independent judgment before another paid retry. Keep product/test/tooling/missing-input failures distinct.

Budget checkpoint: reassess at the first integrated source/check slice. The36–84 elapsed-hour estimate is provisional, not a completion or spending guarantee. No fixed monetary/token allowance was supplied.

## Preserved chronological evidence — superseded by current state above

First Cloud qualification87a3c2f4-1762-438c-b65c-8dee13d04698 onfa321350 finished FAILURE. Exact type errors were subsequently corrected. Originals remain under artifacts/alerts-workspace-20261025/checks/results-87a3c2f4/results.

Final source review found an unassigned-pin identity collision and a late-write tenant-purge race. Both source repairs are written; targeted backend review found no further introduced defect. The UI also clears caches, stale actions and floating media on the purge refusal. The prepared focused package contains40 Jest suites and12 Node files; no tests, staging rollout or original acceptance variants had passed at that checkpoint.

Older C now excludes a previous severity selection; normal severity choices leave the older-only view. The second Cloud run2bdb7208 proves the updated Web94, Gateway113 and Ledger42 assertions and all12 Node files, but remains FAILURE because Alerts timer typing and Tenancy fixture inference blocked those lanes. Root corrected the actual callback type after inspecting declarations and obtaining Astra medium judgment; source0645a45cb3ef1c5a18cc144f99ee8767eedaf462 is in third Cloud qualificationce559e64. That job executes only Alerts/Tenancy and reuses unchanged passed evidence through full consumed-input hashes. No staging mutation or original acceptance credit.

The existing canonical image guard suppresses all historical hooks. Required indexes therefore need an isolated finite Helm prerequisite using the existing runner, only the two reviewed workspace authorities, create/exact-spec-skip behavior and actual index-spec readback. Application delivery then updates the four workspace images before the stricter Tenancy image, with real owner-convergence proof between phases. Helm rollback does not undo additive database indexes; retain partial migration evidence and cleanup-aware owners.

Superseding Cloud evidence: ce559e64-48a1-494b-b989-e33a59426436 SUCCESS at0645a45 proves Alerts150/15suites and Tenancy41, with source-hash-bound reuse of Gateway113/Ledger42/Web94 and117Node assertions. Zero skips/todos. The actual isolated100k fixture measured two queue pages plus facets2895ms, with51documents/51keys examined for the keyset query. No staging/full-user latency or family acceptance follows from this fixture.

The selected-incident Ledger route now carries the incident ID, reads the existing authorized triage endpoint and preserves menu/read gates. Additional scope/403 and route cases compiled in v6 job10bea1b3;121/122Web assertions passed. The sole failure was a mocked menu grant changed without a new React element/context update. The fixture-only rerender correction is374147555dcf1d8a284eba8ca239a26739ac8ed8; actual v7 job0c5fa6b6 is pending. Five native image jobs use that exact source; no staging release has occurred. All original acceptance rows remain pending.

Actual v7 job0c5fa6b6-1a7d-4c40-bcbe-cf3a6a9e7de4 finished SUCCESS. The downloaded original qualification receipt passed:true proves all122Web assertions/12suites and retains hash-bound427Jest,41Tenancy and117Node assertions overall, with zero skips/todos. Normal code generation produced no diff. This clears the feature check gate only. The later controls pin the exact final feature and native seven-step qualification recipe; five image outcomes, control qualification, canonical release and actual staging acceptance remain separate gates.

The full native Web build0cd022c3 then failed a genuine Next generated PageProps check: a default outer page argument introduced undefined into the inferred props. The two-file correction has isolated feature source016f532e4bba533577ff7d0f818be21696019f58. Actual v8 qualification26459439 succeeded with all original427Jest/41Tenancy/117Node assertions, no skips or codegen diff. Corrected native Web71358e85 is pending; Gatewayfb26c6f2, Alerts7610afb6, Ledgercf93c955 and Tenancyaf83b341 are SUCCESS at their unchanged original source374147555. The closed release profile binds each service to its real source and checks complete Docker input equality; image receipts are never relabeled.

Control qualification336fd15 failed because its standalone check package omitted the existing private legacy fixture closure needed by nine of171Python tests. Its762CJS fixtures and22actual Helm tests passed without skips. All originals are retained. Root verified all23original legacy members against the pinned manifest; the actual capsule assembler already includes them. Final qualification will audit and run the complete assembled capsule, including173Python/766CJS cases and real image/check joins, before any staging effect. No original acceptance row is awarded from these intermediate checks.

Corrected Web71358e85 finished native SUCCESS at016f with digestea4269b5. All five selected native originals now succeed; Root compared every native step's consumed arguments/environment/source/substitutions and resulting image to the original reviewed request. The selection metadata retains each original path/hash/source/digest. Independent source review found no introduced mixed-source guard defect. Deployment, complete capsule qualification and actual-user acceptance remain pending.

Actual full owners capsule41db0b76 SUCCESS at executor10173b8: all173Python/766CJS cases, exact source/runtime copies and actual native image/feature check joins passed. Canonical owners e36f75fd then FAILED at its first migration precheck: pinned Helm4.1.4 rejects the obsolete list --all flag. No migration or application upgrade command was dispatched. Original mutationStarted is intent and remains unchanged; originals are retained. The narrow correction checks strict empty default-list output, retained Helm records and exact Job absence before dispatch, preserving failed Job/log retention. Seventeen added Cloud cases include the real pinned CLI parser; expected updated CJS count783.

Read-only reconciliation0ac2be1f retained actual main212/deployed/historymax212 and empty exact migration release, retained record and Job results. Its aggregate remains FAILED: a diagnostic predicate expected JobList while kubectl validly returned generic List with items empty. The earlier5e70402b capture failed retention due missing explicit BUILD_ID environment and establishes no reusable output. Root and independent reviewers inspect/hash-bind the retained second originals; no third paid read is needed solely to correct that envelope predicate. These observations establish point-in-time state only. The corrected fresh canonical packet must still pass current admission, absence guards, lease and convergence. Original user-facing acceptance remains pending; intended-account browser sign-in remains pending.
