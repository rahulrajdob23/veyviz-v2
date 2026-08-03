===== a0bd613a0252cfa8f =====
# Track 7 — deprecated code + AI slop — bucket `alerting` (alerts / analytics / topology)

Report also written to `C:\Users\rahul\.claude\jobs\601c7091\tmp\track7-alerting.md`.

**Found: 2. Changed: 2** (one of them required edits in 2 spec files). No file deleted. Nothing staged.

## Changed

**1. `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1\services\topology\src\domains\topology\topology.service.ts` (−59 lines)**
`private async resolveAllowedCameraScope(...)` had zero callers anywhere. Superseded by `resolveScopedTopologyView`, which does the same registry read + `iam.resolveAllowedCameraIdsForPermission` inline. Deleting it stranded the module-scope helper `elapsedDurationMs()` (its only caller), so that went too.
Reachability proof: ripgrep over the whole repo — deploy/, docker/, .github/, tools/, every yaml/json — for `resolveAllowedCameraScope`, `registryReadMs`, `permissionResolveMs`. Only hits: the definition, the stale `services/topology/dist/` build output, and one line in `docs/handover/CURRENT_CHANGE_IMPACT.md` (a generated impact report, not a gate).

**2. `...\services\analytics\src\services\analytics.service.ts`**
`@InjectModel(LprPurposeEntity.name) private readonly lprPurposeModel` was injected and never read — `this.lprPurposeModel` appears nowhere in the file. The live owner is `analytics-queries.service.ts:159`, which uses it in three places. Removed the parameter and the now-unused import.
The specs construct this class **positionally**, so the 9th argument had to be dropped at 45 call sites in `analytics.service.spec.ts` and 1 in `analytics-redis-retry.spec.ts`. Verified afterwards by parsing every `new AnalyticsService(` call: 42 sites pass 9 args, 2 pass 10 (`operationsLedger`), 2 pass 11 (`alertModel`) — matching 9 required + 2 `@Optional()` params. No site left with a shifted argument.

## Deliberately skipped

1. `ALERT_WATCHLIST_MATCH_REQUESTED_V1` / `AlertWatchlistMatchRequestedV1Schema` — superseded by V2, but `alerts-watchlist-projection-dispatcher.ts:111-116` still parses stored V1 outbox rows and up-converts `similarity` → `matchScore`. Deprecated but load-bearing; deleting strands in-flight rows.
2. `LPR_COMPATIBILITY_COMMANDS` / `LprController.compatibilityCommands` — no runtime reader, but `tools/architecture/check-phase-11b-lpr-extraction-foundation.mjs:174` greps the source for that literal identifier. The mediamtx.yml trap exactly.
3. `PHASE12K_PROOF_TENANT_ID`, `DASHBOARD_MALL_NAME` — look like phase leftovers, both live wiring (`deploy/helm/veyviz-hub/templates/lpr-service.yaml:40`, `libs/shared/src/config/dashboard.ts:37`).
4. 34 "used to / no longer / previously" comments. They read as edit history, but each names a shipped defect and why the current shape exists (e.g. `camera-offline-watch.service.ts:96` explains why the outage threshold is deliberately NOT `CAMERA_ONLINE_THRESHOLD_MS`). Deleting them deletes the WHY.
5. Cross-service duplication — `common/internal-tcp-client.ts`, `domains/internal-auth.ts`, `http-rpc-exception.filter.ts`, `utils/normalize.ts`, `config/mongo.module.ts`, `modules/shared-domain-imports.ts` each exist in two or three of these services. Consolidating means moving to `libs/shared` — cross-package boundary change with contract/gate implications, out of T7 scope, and T1 already ran here and left them.

## Scans that came back empty

Unused exports: 0. Spec-only exports with no production consumer: 0. Unused module-scope declarations: 0. Unused imports: 0. `TODO`/`FIXME`/`XXX`/`HACK`/`@deprecated`: 0. Commented-out code: 0. Restating comments: 0 outside two legitimate uses. Uncalled private methods: 1 (fixed). Unused injected deps: 1 (fixed). Tracks 1–5 had already swept these directories hard.

Environment note for later agents: **heredocs in the Bash tool silently strip backslashes** — `'\\bFoo\\b'` in a `<<'EOF'` heredoc lands in the file as `\bFoo\b` interpreted as backspace, so any `new RegExp` built that way matches nothing and reports everything as dead. Write scan scripts with the Write tool.

## Verbatim check output

```
$ npx pnpm@9.12.3 --filter @veyviz/alerts test
Test Suites: 32 passed, 32 total
Tests:       187 passed, 187 total
Snapshots:   0 total
Time:        141.873 s
Ran all test suites.
```
baseline 32 / 186 → +1 test

```
$ npx pnpm@9.12.3 --filter @veyviz/analytics test
Test Suites: 22 passed, 22 total
Tests:       232 passed, 232 total
Snapshots:   0 total
Time:        96.412 s
Ran all test suites.
```
baseline 22 / 231 → +1 test

```
$ npx pnpm@9.12.3 --filter @veyviz/topology test
Test Suites: 27 passed, 27 total
Tests:       122 passed, 122 total
Snapshots:   0 total
Time:        53.647 s, estimated 64 s
Ran all test suites.
```
baseline 26 / 103 → +1 suite, +19 tests. The extra suite is the untracked `services/topology/src/services/forbidden-content.spec.ts` left by an earlier track, not mine.

No count went down. `npx prettier --write` on all four touched files: "All files formatted correctly". `git diff --cached --name-only` is empty.

## Files changed

- `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1\services\topology\src\domains\topology\topology.service.ts`
- `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1\services\analytics\src\services\analytics.service.ts`
- `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1\services\analytics\src\services\analytics.service.spec.ts`
- `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1\services\analytics\src\services\analytics-redis-retry.spec.ts`

===== ab778727c13d00e74 =====
# Final independent review — Codex (gpt-5.6-sol, xhigh) over the uncommitted tree

- Raw stdout: `C:/Users/rahul/.claude/jobs/601c7091/tmp/final-codex-raw.log` (2.87 MB, exit 0)
- Extracted review: `C:/Users/rahul/.claude/jobs/601c7091/tmp/final-codex-review.md`
- Prompt: `C:/Users/rahul/.claude/jobs/601c7091/tmp/final-codex-prompt.txt`
- My report: `C:/Users/rahul/.claude/jobs/601c7091/tmp/final-codex-review-agent.md`
- Codex ran read-only, ran no tests, and said so. Nothing was edited or staged.

## Codex verdict, verbatim headline per question

1. **YES — BLOCKER: malformed calibration-frame responses are converted into successful empty HTTP 200 images.**
2. `useNativeSdPreview.ts` — **SAFE for the current source and test graph; it does not break a current runtime import or render-test mock, but MOBILE-003 is stale.**
3. `expo51-glob-compat.cjs` — **SAFE — no package script, config, plugin, CI workflow, or documentation currently loads it.**
4. package.json — **NO — the premise is false: no root or workspace `package.json` is modified in this uncommitted tree.**
5. Watchlist face photo — **CORRECT — the `availability` marker survives to a visibly distinct rendered state.**
6. Staging notifications — **MIXED / NOT SAFE — attempted WhatsApp, SMTP, and dispatcher sends fail loudly, but staging mobile push and scheduled-report email still complete as no-send paths.**
7. Dispatcher probes — **CODE SPLIT CORRECT, HELM INTEGRATION BROKEN — the chart still uses `/` for both probes.**
8. Tests — **NO test-count fall and no loosened assertion found; 45 declarations added, 3 behaviour cases retargeted, net +42.**
9. **NOT-SAFE**, with 5 required fixes: calibration 200-empty; dispatcher Helm probe paths; staging push/report no-send; four root temp files excluded; MOBILE-003 corrected.

## Where I disagree with Codex

**#1, its only commit blocker — half right, framing wrong.** `services/api-gateway/src/api/topology/camera-calibration-frames.controller.ts:99-107`. The empty-image-with-200 (`data?.imageBase64 ?? ''`) is **pre-existing at HEAD** — `git diff` shows the identical `?? ''` on both sides, and the author's comment at `:35-39` says so. What the diff genuinely changed is narrower: a **non-string** `imageBase64` used to reach `Buffer.from(value, 'base64')` and throw a TypeError (500); it now becomes an empty 200. Newly introduced only on the malformed-payload path, which needs topology to return a non-string there. Fix it; do not hold the commit on it.

**#7 — Codex understates it; this is the more serious one.** At HEAD `/` answered `status.healthy`, initialised `true` (`main.mjs:98`). Now `/` answers `live && ready`, and `ready` is false until `configLoadedAt` **and** `firstPollCompletedAt` are set (`lib.mjs:58-78`). The chart (`runtime-bundle-cost-cell.yaml:8222-8237`) has `livenessProbe` on `/`, `initialDelaySeconds: 15`, `periodSeconds: 20`, default `failureThreshold: 3` — so a first poll taking longer than ~75 s after container start now **restarts the pod**, where at HEAD it did not. A change whose purpose was to stop a crash loop introduces a new startup crash-loop risk.

**#6 — facts right, attribution wrong.** No `deploy/**` file is modified in this tree, and `services/mobile-experience/src/services/mobile-push-delivery.service.ts` is **unmodified**. Push `no-send` and `report-email-enabled: false` are standing configuration. Nothing in this tree newly enabled a notification path that silently fails.

**#2 — SAFE, and I can be more definite.** `rg useNativeSdPreview apps/mobile` → **no matches at all**, including `jest.mock()` strings under `tests/render/`. Only `docs/` and `context/` reference it. DECISIONS.md MOBILE-003:43 is stale.

## What I measured (Codex could not)

Typecheck `tsc --noEmit`: `libs/shared` **exit 0** (the `z.any()`→`z.unknown()` change and the new compile-time guard `libs/shared/src/wire-payloads-are-unknown.ts` hold); `api-gateway` **exit 0**; alerts, analytics, recordings, mobile-experience, forensics, watchlist, topology, reports, iam, legal, runtime-config-controller, device-identity, lpr **all exit 0**. `operations-ledger` (exit 1) and `signaling` (exit 2) have **zero changed files** — absent-install failures, not this diff.

| Package | This tree | Baseline |
|---|---|---|
| apps/mobile contract | **597 / 0 fail** | 587 |
| apps/web jest | **423 / 0 fail** | 415 |
| watchlist | 8 suites / **70** | 8 / 68 |
| topology | 27 / **122** | 26 / 103 |
| analytics | 22 / **232** | 22 / 231 |
| alerts | 32 / **187** | 32 / 186 |
| mobile-experience | 11 / **135** | 11 / 135 |
| forensics | 17 pass + 1 env-fail / **80** | 18 / 84 |
| api-gateway | 108 pass + 2 env-fail / **768** | 109 / 762 |

The three failing suites are module resolution, each from an **unmodified** source file: forensics-dispatch.worker.spec.ts (`Cannot find module '@veyviz/shared/dist/domain/adaptive-poller'` — `services/forensics/node_modules/@veyviz/` does not exist here); api-gateway `main.spec.ts` and `mobile-recording-export-proxy.service.spec.ts` (`Cannot find module 'express'`). No assertion failed anywhere.

`tools/i18n/check-arabic-locales.mjs` **exit 0**; `check-hardcoded-ui-strings.mjs` **exit 0**; new `watchlist.workspace.people.photoAlt/photoMissing/photoUnavailable` present in both `en.json` and `ar.json`. **Git index is empty** — the staged deletions the resume note warned about are gone.

## Findings neither Codex nor the questions covered

- `services/api-gateway/src/ws/realtime-ws.service.ts` changed **live behaviour**, not types: a principal authorization **reduction** now closes that principal's websockets with `4003 session revoked`; at HEAD it left them open by design. Safer and well tested, but it is a product change riding inside a cleanup track, and it fires on the Access Control save path the owner reports returning 500.
- `services/forensics/tsconfig.json` and `services/reports/tsconfig.json` both dropped `noImplicitAny: false`, and `services/forensics/src/jest.d.ts` (a hand-rolled `declare const expect: any`) was deleted. Both packages still typecheck clean — genuine strengthening.
- `services/analytics/src/health/analytics-health.controller.ts` replaced `DASHBOARD_READ_MODEL_TRAFFIC_SWITCHED` (set by no values file, configmap or compose file anywhere, so the check warned permanently) with a real `@Optional()` store check.
- Four root temp artifacts must not be committed: `__render.yaml` (797 KB rendered Helm), `full.tmp.yaml` (774 KB), `idxjob.tmp.yaml`, `script.tmp.sh` — all scratch output of already-committed sources.
- `apps/mobile/eas.json` repointed `development-simulator` and `preview` at `https://staging.veyviz.com`, locked by a new profile contract test. Correct in shape, but `staging.veyviz.com` has no DNS record yet; `production` still points at `hub.veyviz.com`, which this log records as not answering.

## My verdict

**SAFE-WITH-FIXES**, not NOT-SAFE. Nothing here loses a test, weakens an assertion, breaks a typecheck, or deletes a reachable file. Before or with the commit: (1) point the dispatcher Helm probes at `/livez` and `/readyz`, or make `/` answer `live` only — highest risk in the tree; (2) reject a malformed calibration-frame payload instead of returning an empty 200; (3) do not commit the four root temp files; (4) correct DECISIONS.md MOBILE-003:43 alongside the `useNativeSdPreview.ts` deletion; (5) tell the owner the websocket-closes-on-permission-reduction behaviour change is in this commit.

===== af0fb97fe989852a3 =====
# Final independent verification — uncommitted tree, branch `codex/product-readiness-integration`

Verdict up front: **SAFE TO COMMIT.** Nothing needs reverting. Two files were reformatted by me (prettier only, no logic). Four untracked scratch files must be deleted or excluded before the commit, and one pre-existing lint warning will block the pre-commit hook on a file that is in this diff.

Report written to `C:/Users/rahul/.claude/jobs/601c7091/tmp/final-verification-3.md`.

---

## 1. Index state

**The index was already clean when I looked.** `git diff --cached` was empty before I touched anything, and every `git status --porcelain` entry carried a leading space in column 1 (working-tree change only). There were **no staged entries and no staged deletions** at the time of this run — a prior agent had evidently already reset, or it never happened in this checkout.

I ran `git reset` (no paths) anyway. Result:

```
reset exit=0
git diff --cached --name-status  ->  (empty)
git status --porcelain before vs after  ->  identical, 120 entries
```

Working tree file list unchanged. Confirmed again at the end of the run: `git diff --cached` still empty, file list still byte-identical to the start.

**Tree shape:** 105 tracked files changed, **+2067 / −1651**, 3 deletions, 15 untracked entries. Plausible for a dedup + type-strengthening + error-handling pass across gateway/services/web/mobile. `git diff --check` exits 0 — **no whitespace or line-ending damage anywhere**.

---

## 2. Gates — every number verbatim

| Gate | Baseline (84aec897) | Measured now | Delta |
| --- | --- | --- | --- |
| api-gateway (`npx jest`) | 109 suites / 762 tests | **110 suites / 772 tests** | +1 / +10 |
| apps/web (`cd apps/web && npx jest`) | 78 / 415 | **80 / 423** | +2 / +8 |
| alerts | 32 / 186 | **32 / 187** | +1 test |
| analytics | 22 / 231 | **22 / 232** | +1 test |
| topology | 26 / 103 | **27 / 122** | +1 / +19 |
| watchlist | 8 / 68 | **8 / 70** | +2 tests |
| forensics | 18 / 84 | **18 / 84** | 0 |
| mobile-experience | 11 / 135 | **11 / 135** | 0 |
| recordings | 17 / 105 | **17 / 105** | 0 |
| mobile contract (`node --test`) | 590 | **597 pass / 0 fail / 0 skip** | +7 |
| integration-dispatcher (`node --test src/lib.test.mjs`) | 32 | **35 pass / 0 fail** | +3 |
| reports (not in baseline, run because I edited its fixture) | — | 26 / 147 | — |

**No count went down anywhere. No deleted proof.** Every suite exited 0.

Other gates:

- `npx pnpm@9.12.3 run contracts:check` — **exit 0**. `Internal command catalog is current. commands: 285, with handlers: 282, with gateway senders: 60` (was 284/281/59 — three new commands, catalog regenerated and in sync).
- `npx pnpm@9.12.3 run check:i18n` — **exit 0** (arabic + hardcoded-UI both clean).
- `npx pnpm@9.12.3 run deploy:config:test` — **exit 0**, `tests 464, suites 3, pass 464, fail 0`.
- `apps/mobile: node tools/checkV2Tokens.mjs` — **exit 0**.
- `apps/mobile: node tools/checkV2Contrast.mjs` — **exit 0**.
- `npx prettier --check` on all 113 changed/untracked files — **2 failures, both fixed by me** (see §5). Re-check after: `All matched files use Prettier code style!`
- `eslint --max-warnings=0` on all **99** changed `.ts`/`.tsx` — clean except **one pre-existing warning**, see §5.

**Compile proof beyond jest** (jest only type-checks spec-reachable code):

- `libs/shared` `tsc -p tsconfig.build.json --noEmit` — **0 errors** (this is what proves the new `wire-payloads-are-unknown.ts` guard compiles).
- `nest build` clean: api-gateway, alerts, analytics, topology, watchlist, forensics, reports, mobile-experience, recordings, iam.
- `tsc --noEmit` clean: legal, runtime-config-controller (`nest` binary is not installed in those two packages locally — `npm error could not determine executable to run`; that is the host, not the code).

**Two gates genuinely cannot run here and were not faked:** `apps/mobile` typecheck (react-navigation / gesture-handler / expo-google-fonts absent) and the mobile **render** suite (same reason). Both are the documented environment limitation, unchanged from HEAD.

**`contracts:check` mutates the tree.** It regenerates `artifacts/architecture/latest/*`. My run dirtied both files; I restored them to HEAD and confirmed the file list is identical to the start. The *only* delta the regeneration produced was caused by the untracked scratch files (§5) — the committed inventory is otherwise correct for the current source and does **not** need regenerating.

---

## 3. Deletions — three, all proven unreachable

### `apps/mobile/src/native/hooks/useNativeSdPreview.ts` — SAFE TO DELETE

DECISIONS.md MOBILE-003 retains it "because a v2 render test still mocks its path". **That reason is now stale.** Ripgrep over the whole of `apps/mobile` (source, the 71 files in `tests/render/v2/`, `jest.setup.ts`, `jest.config.cjs`) for both `useNativeSdPreview` **and** `native/hooks` returns **zero matches**. The mock was removed at some earlier point; nothing references the module or its directory. `apps/mobile/src/native/` now holds exactly the eight files MOBILE-003 names as the video surfaces plus `App.contract.test.mjs` — the hooks folder is empty.

Repo-wide, the only remaining references are prose: `docs/handover/*` (generated inventories), `docs/mobile-v1/*`, `docs/superpowers/plans/2026-07-26-veyviz-mobile-v2-live.md`, and `context/DECISIONS.md:43`. None is executable.

Caveat I cannot close from here: the render suite cannot be executed in this checkout, so this rests on a static grep for the literal module path. A `jest.mock()` path is a string literal, so the grep is conclusive for any non-pathological mock.

**Follow-up for the orchestrator (doc, not code): DECISIONS.md MOBILE-003 now states a false reason for a file that no longer exists.**

### `apps/mobile/tools/expo51-glob-compat.cjs` — SAFE TO DELETE

It is a `Module._resolveFilename` shim that redirected `require('glob')` to `require.resolve('glob7')` for `@expo/config-plugins@8.0.11`. Two independent reasons it is dead:

1. **`glob7` appears nowhere in the repo** — not in any `package.json`, not as an alias. So `require.resolve('glob7')` at line 4 would **throw on load today**. The shim was already broken.
2. **Nothing loads it.** No `NODE_OPTIONS`, no `--require`, no `metro.config`, no `app.config`, no `package.json` script, no `.github/workflows/*`, no `.npmrc`. The only repo-wide hits are `docs/handover/GENERATED_ARCHITECTURE.md`, `docs/handover/CURRENT_CHANGE_IMPACT.md` and `context/CURRENT_TASK.md`.

The toolchain has moved on: the app is on `expo@54` / `@expo/cli@54`, not `config-plugins@8.0.11`.

### `services/forensics/src/jest.d.ts` — SAFE TO DELETE

Six `declare const … : any` lines for jest globals. Deleted together with `noImplicitAny: false` in `services/forensics/tsconfig.json` (and the same flag in `services/reports/tsconfig.json`). Proven, not assumed:

- `cd services/forensics && npx nest build` → **exit 0**
- forensics jest → **18 suites / 84 tests, all pass** (identical to baseline)
- `cd services/reports && npx nest build` → **exit 0**, reports jest 26/147 pass

`jest.d.ts` matches nothing anywhere else in the repo.

---

## 4. `package.json` — nothing changed, and no gate is invalidated

`git diff HEAD --name-only | grep package.json` → **NONE**. No `package.json` anywhere in the workspace is modified, staged or unstaged. No dependency moved. Every gate result above stands.

What *did* change and might have been mistaken for a dependency move:

- **`services/reports/src/types/vendor-modules.ts` (new).** Hand-written ambient `declare module` blocks for `nodemailer` and `pdfkit` — the two runtime deps that ship no types and whose `@types/*` are not installed here. Written as `.ts` rather than `.d.ts` on purpose (the root `.eslintrc.cjs` excludes `**/*.d.ts` from the TypeScript-parser override, so a `.d.ts` would fail lint on `declare module`). This is what let `noImplicitAny` be enabled for reports. It is not an install and not a version change. It builds clean and reports' 147 tests pass. Standing risk, correctly flagged in the file's own header: these ambient declarations **shadow** the real package types, so if `@types/nodemailer` is ever installed these win. Declared surface is minimal and matches the calls.
- `services/forensics/tsconfig.json` and `services/reports/tsconfig.json` each dropped `noImplicitAny: false`. Both build clean.

---

## 5. Line endings, formatting, and the two edits I made

`git diff --check` — **exit 0**, no CRLF and no trailing-whitespace damage in any of the 105 files.

**My only edits — `prettier --write` on two files, no logic touched:**

1. `services/reports/src/services/__fixtures__/reports-service.fixture.ts` — four `cloneDocs(...)` calls exceeded the print width. Pure re-wrapping. Verified: 0 CR bytes after, reports jest still 26/147 green.
2. `services/integration-dispatcher/README.md` (untracked, new) — one paragraph re-wrapped.

**COMMIT BLOCKER you need to know about — `apps/web/lib/lnpr.ts`.**

```
apps/web/lib/lnpr.ts
  789:9  warning  'relationRefs' is assigned a value but never used  @typescript-eslint/no-unused-vars
✖ 1 problem (0 errors, 1 warning)
ESLint found too many warnings (maximum: 0).
```

This is **pre-existing and byte-identical at HEAD** (`git show HEAD:apps/web/lib/lnpr.ts` has the same declaration at line 791 with no later use; the current tree just shifted it to 789). It is not from this work. But `lnpr.ts` **is** in this diff, so lint-staged will run `eslint --max-warnings=0` on it and the pre-commit hook will fail. Two options, your call:

- delete the four dead lines (`const relationRefs = …` at 789–792 — the sibling at 426 is genuinely used and must stay), or
- `--no-verify`, having proven the gate result above.

I did not edit it: it is pre-existing, not an outright break, and it widens a diff you are about to commit.

**Four untracked scratch files at the repo root must NOT be committed:** `__render.yaml` (797 KB), `full.tmp.yaml` (774 KB), `idxjob.tmp.yaml` (20 KB), `script.tmp.sh` (13 KB). They are raw `helm template` dumps and an extracted mongo index-migration script from an earlier lane. They are not merely noise: **`contracts:check` scans them and files them as Kubernetes manifests** — the regenerated inventory gained `| __render.yaml | yes | no |` and `| full.tmp.yaml | yes | no |` rows and pushed "TCP-only health check findings" from 26 to 28.

---

## 6. The four read-by-eye checks

### 6a. Watchlist face photo — **the fix is real, not cosmetic**

`availability` survives every layer end to end. I traced it, I did not take it on report:

- **Owner** — `services/watchlist/src/services/watchlist.service.ts:389` returns `{ ...safeAttachment, url: '', availability: 'unavailable' }` from `unavailable()`, reached on every can't-sign path (storage off, missing key, wrong bucket, tenant key check failed, sign threw).
- **Type** — `libs/shared/src/types.ts:256` `availability?: 'unavailable'` on `WatchlistAttachment`, optional so it stays additive.
- **Gateway** — `services/api-gateway/src/api/watchlist/watchlist.service.ts` is a pure RPC pass-through. Zero occurrences of `attachments` in that whole directory: nothing reshapes, whitelists or re-serialises the person object.
- **Web BFF/hook** — `apps/web/hooks/use-mock-data.ts:895 useWatchlist` does `normalizeArray<WatchlistPerson>(payload.data ?? payload.items)`. No field projection, no Zod strip.
- **Component** — `apps/web/components/watchlist/person-face-photo.tsx:43` calls `resolveFacePhotoState(firstFace, loadFailed)`; `face-photo-state.ts:27` returns `'unavailable'` for `availability === 'unavailable'` **or** a blank url **or** a browser load failure (expired signed URL). `'unavailable'` renders a destructive-toned `ImageOff` box with its own label; `'none'` renders initials. The two can no longer collapse.

Both call sites now share the one component: `watchlist-workspace.tsx:192` and `forensics-workspace.tsx:230`. `getInitials` is imported by exactly one file now, down from three.

**One surface was NOT converted and I am naming it rather than smoothing it over.** `apps/web/components/watchlist/watchlist-person-editor-sheet.tsx:162` builds `existingFaces` from `person.attachments` and copies only `{id, url, label, uploadedAt}` — **it drops `availability`** — then renders `<img src={face.url}>` at line ~695. For an unavailable face that is `<img src="">`: a broken-image box with no explanation, and the switch beside it still offers to remove it. Not a regression (identical at HEAD, and it does not read as "no photo" the way the fixed surfaces did), but it is the third face-rendering surface and it is still wrong.

### 6b. Staging notification switches — **no path reports success while sending nothing**

Checked against `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml` (committed, not part of this diff) and the code it drives:

- **WhatsApp / AiSensy is LIVE.** `alerts-aisensy-dry-run: 'false'`, `alerts-notification-provider-mode: live`. The dangerous branch is `notification.service.ts:712` — under dry-run it returns `{ providerMessageId: undefined, submission: 'simulated' }`, i.e. **a success the outbox records for a message nobody sent**. With `dry-run: 'false'` that branch is unreachable. Config parsing is fail-safe in the right direction: `dryRun: !/^false$/i.test(AISENSY_DRY_RUN ?? 'true')` — anything other than the literal `false` means dry-run, so an accidental blank stays silent rather than silently claiming delivery. A missing campaign key throws a **non-retryable** `DeliveryProviderError('AiSensy API campaign key unavailable')` before any send — fails loudly, as the values-file comment claims.
- **Alert email OFF** (`alerts-email-enabled: 'false'`). `notification.service.ts:614` `if (!this.mailer || !this.emailConfig.from) return;` — returns without marking anything sent; the adapter path at `:896` throws non-retryable `'SMTP alert provider unavailable'`. No false success.
- **Report email OFF** (`report-email-enabled: 'false'`), and the value is genuinely absent (`smtp-from-address: ''`, `alerts-smtp-user: ''`). **Caveat worth knowing:** `reports.service.ts:541 resolveEmailEnabled` is request-first — `payload.delivery?.email?.enabled ?? payload.email ?? env` — so a scheduled report carrying `delivery.email.enabled: true` **overrides** the deployment default. It still fails closed: `createReportEmailAdapter` (`:2065`) throws non-retryable `'SMTP report provider unavailable'` when host/user/pass/from are missing. So the outcome on staging is *failed delivery rows*, never a false "sent". The env flag is a default, not a kill switch.
- **Push OFF** — no Expo project, no FCM/APNs identity for this environment.

**The one gap, and it points the other way (under-reporting, not over-reporting).** `services/alerts/src/health/alerts-health.controller.ts:315` computes `notificationConfigured = twilioConfigured || emailConfigured || noSendNotificationConfigured`. **AiSensy appears nowhere in that controller.** With staging's config the `alerts.notification-provider.deep` entry will report `status: 'warn', reasonCode: 'alerts-notification-provider-proof-missing'` **while WhatsApp is actually working**. It is `criticality: 'optional'` and gates nothing, so it will not block the rollout — but the first person to read staging's health report will conclude notifications are unconfigured. Pre-existing.

### 6c. Dispatcher probe split — **the code change is NOT orphaned, but the split itself is aspirational**

- **Chart is unchanged.** `runtime-bundle-cost-cell.yaml` still points **both** probes at `path: /` (liveness `initialDelaySeconds: 15, periodSeconds: 20`; readiness `initialDelaySeconds: 5, periodSeconds: 10`). `/livez` and `/readyz` are currently unrouted.
- **But `/` changed meaning, and that is the actual fix.** `main.mjs` now answers `/` with `probe.live && probe.ready` and **never with `status.healthy`**. Previously one customer's webhook timing out set `healthy = false`, `/` returned 503, and since `/` is also the *liveness* probe, Kubernetes restarted our pod for a failure on someone else's server — every ~75 s, forever. That crash loop is closed by this change alone, with no chart edit.
- **New, narrow failure mode.** `/` is now 503 for the duration of the **first poll** (ready requires `configLoadedAt` *and* `firstPollCompletedAt`). `startHealthServer()` runs after Mongo and Redis connect, so the liveness budget is `15 + 3×20 = 75 s` from first listen. A first poll longer than 75 s would restart the pod. Unlikely at `pollMs = 1000`, and it is exactly what splitting the probes fixes — but until the chart lands it is a real, if narrow, boot-time risk that did not exist before.
- **`services/integration-dispatcher/README.md` documents the pending chart change — and its instruction is wrong in a way that would break a gate.** It says to edit `deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml` directly. That file's own header reads `Generated by tools/deploy/render-helm-runtime-bundle.mjs. Source: deploy/k8s/overlays/env/cost-cell. Regenerate instead of editing by hand.` A hand edit fails the helm runtime-bundle parity test. The real edit belongs in `deploy/k8s/base/integrations/integration-dispatcher/deployment.yaml`, then re-render. Two-line README fix; left for you rather than widening the diff.
- 35 dispatcher tests pass, including three new ones that pin exactly this.

### 6d. Type assertions added at wire boundaries by track 5

**Sound — assertion guarded by a real runtime check:**

- `services/topology/src/services/polygons.service.ts:220` `points: (payloadObj.points as RoiPoint[]).map(...)` — preceded at `:209` by `findRoiShapeProblem(roiId, payloadObj.points)`, which throws `BadRequestException` unless `points` is a non-empty array where every entry passes `isRoiPoint` (`Number.isFinite(x) && Number.isFinite(y)`, deliberately not `typeof number`, so Infinity and NaN are refused). The same rule now applies on the read path (`parseRoi:233`), which previously cast any array `as Roi` and reported corrupt zones as valid — destructive on the next save because the canvas re-saves through a delete-first `replace`. Genuine fix, and the new dedicated spec proves the guard.
- `services/api-gateway/src/common/internal-payload.ts` new `asRpcBody<T extends object>(body)` — replaces scattered `dto as unknown as Record<string, unknown>`. The `object` constraint rejects a string/number/wrong variable that a double assertion accepted. Outbound only, after ZodValidationPipe.
- `services/{reports,mobile-experience}/src/services/delivery-outbox.service.ts` — `exec<T>` gained an explicit `Promise<T>` return type so callers stop erasing a union with `as unknown as`. No delivery semantics touched.
- `apps/mobile/src/redesign-v2/state/accessResolution.ts` — narrows the session payload with a **predicate**, explicitly not an assertion. Right direction on the one file where it matters most.
- `libs/shared/src/wire-payloads-are-unknown.ts` (new) — compile-time-only guard that eight caller-supplied-JSON schema fields infer `unknown`, not `any`. The `0 extends 1 & T` trick is correct, and the `false`-not-`never` failing branch is the right choice. `libs/shared` `tsc --noEmit` exits 0, so the guard compiles as claimed.

**One residual, not a break, not fixed by me:**

- `services/analytics/src/services/camera-offline-watch.service.ts:778` — `withInternalToken({ tenantId, body: {...} }) as OfflineAlertCreateMessage`. A type **assertion** on a constructed outbound RPC body: TypeScript only requires the two types to overlap, so **dropping a required field still compiles** and analytics would ship an incomplete payload to `alerts.create`. This is precisely the pattern the new `services/api-gateway/src/common/internal-message-typing.spec.ts` forbids — but that spec only walks `services/api-gateway/src`, so this analytics site was missed. Correct today (analytics 232 green); the right form is `satisfies OfflineAlertCreateMessage`.

**Also worth noting, outside track 5:** `apps/mobile/eas.json` repoints **only** `development-simulator` and `preview` at `https://staging.veyviz.com`; **`production` correctly stays on `hub.veyviz.com`**. `app.json` adds `staging.veyviz.com` to both the iOS `associatedDomains` and the Android intent filters, and `linking.ts` exports `DEEP_LINK_HOSTS` with a new contract test asserting all three registrations agree. Right shape for a staging target. Standing external blockers unchanged: `staging.veyviz.com` has no DNS yet, and `hub.veyviz.com` still does not answer.

---

## 7. Verdict

**Safe to commit. Nothing to revert.**

Do these three things first:

1. **Delete or gitignore the four root scratch files** — `__render.yaml`, `full.tmp.yaml`, `idxjob.tmp.yaml`, `script.tmp.sh`. ~1.6 MB, and `contracts:check` files two of them as Kubernetes manifests.
2. **Decide `apps/web/lib/lnpr.ts`** — the pre-existing unused `relationRefs` at 789–792 will fail the pre-commit `eslint --max-warnings=0`. Delete the four lines, or `--no-verify` on the evidence above.
3. **Do not stage `artifacts/architecture/latest/*`** — I already restored them; `contracts:check` regenerates them as a side effect and the committed copies are correct.

Three doc-level follow-ups that are not commit blockers: `DECISIONS.md` MOBILE-003 still claims `useNativeSdPreview.ts` is retained; `services/integration-dispatcher/README.md` tells the next person to hand-edit a generated Helm file; `watchlist-person-editor-sheet.tsx` is the one face surface that still drops `availability`.

