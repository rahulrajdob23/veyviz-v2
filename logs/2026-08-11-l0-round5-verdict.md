lm-runtime-chart.test.mjs
tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1
tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs
tools/deploy/validate-helm-runtime-chart.mjs

Changes:


2026-08-11T12:55:41.823246Z ERROR codex_core::tools::router: error=Exit code: 1
Wall time: 0.6 seconds
Output:
fatal: options '--name-only', '--name-status', '--check', and '-s' cannot be used together


 exited 1 in 586ms:
fatal: options '--name-only', '--name-status', '--check', and '-s' cannot be used together


exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk git status --short --branch' in E:\vw\review-l0
 succeeded in 423ms:
## HEAD (no branch)


exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk git diff --check 44b712e7..79f0d1bc' in E:\vw\review-l0
 succeeded in 317ms:
exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk git diff --name-only 44b712e7..79f0d1bc' in E:\vw\review-l0
 succeeded in 337ms:
docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md
tools/deploy/helm-runtime-chart.test.mjs
tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1
tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs
tools/deploy/validate-helm-runtime-chart.mjs

Changes:


exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk git grep -E -c "''^[[:space:]]*test'"\\(\" 44b712e7 -- tools/deploy/helm-runtime-chart.test.mjs tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs" in E:\vw\review-l0
 succeeded in 438ms:
44b712e7:tools/deploy/helm-runtime-chart.test.mjs:162
44b712e7:tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:36

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk git grep -E -c "''^[[:space:]]*test'"\\(\" 79f0d1bc -- tools/deploy/helm-runtime-chart.test.mjs tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs" in E:\vw\review-l0
 succeeded in 393ms:
79f0d1bc:tools/deploy/helm-runtime-chart.test.mjs:163
79f0d1bc:tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:37

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk git grep -E -c "''^[[:space:]]*assert'"\\.\" 44b712e7 -- tools/deploy/helm-runtime-chart.test.mjs tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs" in E:\vw\review-l0
 succeeded in 433ms:
44b712e7:tools/deploy/helm-runtime-chart.test.mjs:694
44b712e7:tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:302

exec
"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk git grep -E -c "''^[[:space:]]*assert'"\\.\" 79f0d1bc -- tools/deploy/helm-runtime-chart.test.mjs tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs" in E:\vw\review-l0
 succeeded in 420ms:
79f0d1bc:tools/deploy/helm-runtime-chart.test.mjs:701
79f0d1bc:tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:319

2026-08-11T12:56:36.865486Z ERROR codex_models_manager::manager: failed to renew cache TTL: missing field `base_instructions` at line 94 column 5
codex
# Verdict: `changes-required`

Canonical rotation interface genuinely widened. Round-4 MEDIUM deployment-path defect closed. Merge still stopped by unsafe sticky-state recovery, dry-run divergence, and incomplete validation/test coverage.

## Round-4 findings

- **MEDIUM — genuinely closed.** Parameters exist at [deploy script:29](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:29), wrapper forwards them by name at [staging wrapper:42](/E:/vw/review-l0/tools/deploy/invoke-veyviz-staging-deploy.ps1:42), and Runtime passes them to validator and Helm at [deploy script:1864](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1864). Steps 2–5 now use exact commands at [runbook:1103](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1103), [1124](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1124), [1145](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1145), and [1162](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1162). No generated-file edit, source change, bypass, or rebuild.

- **LOW — not fully closed.** Rotated behavior now tested, but only for staging/cost-cell at [helm-runtime-chart.test.mjs:5450](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5450). Default bundle remains untested under rotation.

- **Carried parser issue — partly closed.** Node-test comments now admit independent, stricter restatement at [helm-runtime-chart.test.mjs:5384](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5384). New PowerShell comments contradict their implementation at [deploy script:336](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:336).

## A–G

**A.** Original MEDIUM closed. Step 1 remains an external Secret Manager version publication, not deploy-entry execution, but requires no source edit or rebuild. Steps 2–5 map exactly to the three accepted parameters and all reach Runtime’s validator and Helm argument sets. Strictly, not all five actions happen inside the script; all deployment actions do.

**B.** Early validation is real but incomplete. Empty input aborts at [line 356](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:356); comma/equal/whitespace abort at [line 361](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:361). Both precede Preflight at [line 1624](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1624) and all cluster mutation. But `<newkid>` and other Helm metacharacters pass; placeholder rejection occurs at [line 1892](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1892), after Tailscale’s Helm upgrade at [line 1856](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1856). Therefore broad “fail before any mutation” claim is false.

**C.** Core failed-step-3 counterexample confirmed; exact carried value depends on rollback outcome. `helm get values` without `--revision` selects Helm’s last revision, because Helm routes revision zero to `Releases.Last`, which returns highest revision—not last proven running deployment. Helm also records the failed revision before attempting rollback. [Helm lookup source](https://raw.githubusercontent.com/helm/helm/main/pkg/action/action.go), [storage source](https://raw.githubusercontent.com/helm/helm/main/pkg/storage/storage.go), [upgrade failure source](https://raw.githubusercontent.com/helm/helm/main/pkg/action/upgrade.go). With successful `--atomic` rollback, latest becomes a rollback revision carrying `primary`; with failed/incomplete rollback, latest may carry `newkid` while pods do not. Either state can make step 4 retire the key actually used by gateway pods. Approval success during overlap does not prove gateway used `newkid`. **HIGH, blocking.**

**D.** Material divergence. Dry-run returns before lookup at [line 899](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:899); Execute adds the sticky override at [line 1872](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1872). Preview therefore omits a precedence-changing value that Execute ships. Runbook says preview exists to review Helm value order. **MEDIUM, blocking**, specifically for steps 4–5 and unrelated Runtime runs after step 3.

**E.** Current dry-run cannot behavior-test sticky selection because of the unconditional return at line 899. Existing test only asserts function/source strings at [deploy test:1207](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1207); a function returning a constant wrong kid stays green. This is **not real-cell-only**: fake Helm history/status/value output or a factored release-selection helper can test it locally. Real cell needed only for integration proof.

**F.** Verifier’s absolute refutation is wrong. Bundles use two sources: default `overlays/env/prod` and cost-cell `overlays/env/cost-cell` at [package.json:170](/E:/vw/review-l0/package.json:170) and [parity audit:11](/E:/vw/review-l0/tools/deploy/audit-helm-runtime-bundle-parity.mjs:11). They share base input and renderer mapping, so shared-base/renderer hardcoding is caught by cost-cell test. A default-overlay-only defect is not. Existing test policy explicitly says every tenancy assertion must cover both profiles at [helm-runtime-chart.test.mjs:5140](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5140); new test violates it. **LOW repeat, blocking.**

**G.** Scope clean: five changed files, all permitted. Static declarations: chart suite 162→163 declarations, producing claimed 163→164 runtime cases through existing profile loop; PowerShell suite 36→37. Aggregate +2 matches 568→570. Assertion statements increased 694→701 and 302→319. Six chart-test deletions are old JSDoc only. No assertion deleted or weakened. Execution counts not rerun here because dependencies are absent.

## Five verifier-item rulings

| Item | Ruling |
|---|---|
| Sticky function returns wrong value invisibly | **Blocking — HIGH.** |
| Dry-run omits Execute-only sticky override | **Blocking — MEDIUM.** |
| Failed step 3 poisons later retirement | **Blocking — HIGH.** Same root as wrong sticky value. |
| Repeated nonce undetected | **Documented ceiling.** Runbook explicitly requires reading live annotation and choosing a different value at [runbook:1066](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1066). |
| Mongo overrides absent from specialized validator | **Documented ceiling.** Pre-existing fixed overrides; rotation overrides themselves have validator/Helm parity. Avoid claiming full argument parity. |

## New findings

- **MEDIUM — allowed Helm metacharacters change the kid.** Regex at [deploy script:361](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:361) allows braces, quotes, and backslashes. Read-only Helm render proved `{a}` becomes `[a]`; `a"b` becomes `ab`. Tenancy accepts `{a}` as a ring kid, so gateway can render another kid and every approval fails. Use a narrow kid grammar or literal-value mechanism, then mutation-test metacharacters.

- **LOW — parser commentary remains false.** [Line 336](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:336) says padding is not rejected; regex rejects all whitespace. [Line 364](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:364) and [test line 5417](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5417) call padding a different kid, while gateway and tenancy trim it.

## Execution needed

**Needs a real cell**

- Full five-step rotation after fixes.
- Forced step-3 failure with successful and failed rollback; compare Helm history, Deployment env, running pod env, and signed JWT `kid`.
- CSI remount/materializer ordering and approval success.
- Repeated-nonce negative proof.

**Could be tested here**

- Fake-Helm sticky selection across deployed, failed, and rollback revisions.
- Dry-run/Execute command-plan equivalence.
- Both runtime profiles with rotated kid.
- `{}`, quotes, backslashes, placeholder, empty, and repeated-value mutations.
- Full claimed Node gates once dependencies exist.

No files changed.
tokens used
261,930
# Verdict: `changes-required`

Canonical rotation interface genuinely widened. Round-4 MEDIUM deployment-path defect closed. Merge still stopped by unsafe sticky-state recovery, dry-run divergence, and incomplete validation/test coverage.

## Round-4 findings

- **MEDIUM — genuinely closed.** Parameters exist at [deploy script:29](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:29), wrapper forwards them by name at [staging wrapper:42](/E:/vw/review-l0/tools/deploy/invoke-veyviz-staging-deploy.ps1:42), and Runtime passes them to validator and Helm at [deploy script:1864](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1864). Steps 2–5 now use exact commands at [runbook:1103](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1103), [1124](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1124), [1145](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1145), and [1162](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1162). No generated-file edit, source change, bypass, or rebuild.

- **LOW — not fully closed.** Rotated behavior now tested, but only for staging/cost-cell at [helm-runtime-chart.test.mjs:5450](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5450). Default bundle remains untested under rotation.

- **Carried parser issue — partly closed.** Node-test comments now admit independent, stricter restatement at [helm-runtime-chart.test.mjs:5384](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5384). New PowerShell comments contradict their implementation at [deploy script:336](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:336).

## A–G

**A.** Original MEDIUM closed. Step 1 remains an external Secret Manager version publication, not deploy-entry execution, but requires no source edit or rebuild. Steps 2–5 map exactly to the three accepted parameters and all reach Runtime’s validator and Helm argument sets. Strictly, not all five actions happen inside the script; all deployment actions do.

**B.** Early validation is real but incomplete. Empty input aborts at [line 356](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:356); comma/equal/whitespace abort at [line 361](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:361). Both precede Preflight at [line 1624](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1624) and all cluster mutation. But `<newkid>` and other Helm metacharacters pass; placeholder rejection occurs at [line 1892](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1892), after Tailscale’s Helm upgrade at [line 1856](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1856). Therefore broad “fail before any mutation” claim is false.

**C.** Core failed-step-3 counterexample confirmed; exact carried value depends on rollback outcome. `helm get values` without `--revision` selects Helm’s last revision, because Helm routes revision zero to `Releases.Last`, which returns highest revision—not last proven running deployment. Helm also records the failed revision before attempting rollback. [Helm lookup source](https://raw.githubusercontent.com/helm/helm/main/pkg/action/action.go), [storage source](https://raw.githubusercontent.com/helm/helm/main/pkg/storage/storage.go), [upgrade failure source](https://raw.githubusercontent.com/helm/helm/main/pkg/action/upgrade.go). With successful `--atomic` rollback, latest becomes a rollback revision carrying `primary`; with failed/incomplete rollback, latest may carry `newkid` while pods do not. Either state can make step 4 retire the key actually used by gateway pods. Approval success during overlap does not prove gateway used `newkid`. **HIGH, blocking.**

**D.** Material divergence. Dry-run returns before lookup at [line 899](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:899); Execute adds the sticky override at [line 1872](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1872). Preview therefore omits a precedence-changing value that Execute ships. Runbook says preview exists to review Helm value order. **MEDIUM, blocking**, specifically for steps 4–5 and unrelated Runtime runs after step 3.

**E.** Current dry-run cannot behavior-test sticky selection because of the unconditional return at line 899. Existing test only asserts function/source strings at [deploy test:1207](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1207); a function returning a constant wrong kid stays green. This is **not real-cell-only**: fake Helm history/status/value output or a factored release-selection helper can test it locally. Real cell needed only for integration proof.

**F.** Verifier’s absolute refutation is wrong. Bundles use two sources: default `overlays/env/prod` and cost-cell `overlays/env/cost-cell` at [package.json:170](/E:/vw/review-l0/package.json:170) and [parity audit:11](/E:/vw/review-l0/tools/deploy/audit-helm-runtime-bundle-parity.mjs:11). They share base input and renderer mapping, so shared-base/renderer hardcoding is caught by cost-cell test. A default-overlay-only defect is not. Existing test policy explicitly says every tenancy assertion must cover both profiles at [helm-runtime-chart.test.mjs:5140](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5140); new test violates it. **LOW repeat, blocking.**

**G.** Scope clean: five changed files, all permitted. Static declarations: chart suite 162→163 declarations, producing claimed 163→164 runtime cases through existing profile loop; PowerShell suite 36→37. Aggregate +2 matches 568→570. Assertion statements increased 694→701 and 302→319. Six chart-test deletions are old JSDoc only. No assertion deleted or weakened. Execution counts not rerun here because dependencies are absent.

## Five verifier-item rulings

| Item | Ruling |
|---|---|
| Sticky function returns wrong value invisibly | **Blocking — HIGH.** |
| Dry-run omits Execute-only sticky override | **Blocking — MEDIUM.** |
| Failed step 3 poisons later retirement | **Blocking — HIGH.** Same root as wrong sticky value. |
| Repeated nonce undetected | **Documented ceiling.** Runbook explicitly requires reading live annotation and choosing a different value at [runbook:1066](/E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1066). |
| Mongo overrides absent from specialized validator | **Documented ceiling.** Pre-existing fixed overrides; rotation overrides themselves have validator/Helm parity. Avoid claiming full argument parity. |

## New findings

- **MEDIUM — allowed Helm metacharacters change the kid.** Regex at [deploy script:361](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:361) allows braces, quotes, and backslashes. Read-only Helm render proved `{a}` becomes `[a]`; `a"b` becomes `ab`. Tenancy accepts `{a}` as a ring kid, so gateway can render another kid and every approval fails. Use a narrow kid grammar or literal-value mechanism, then mutation-test metacharacters.

- **LOW — parser commentary remains false.** [Line 336](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:336) says padding is not rejected; regex rejects all whitespace. [Line 364](/E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:364) and [test line 5417](/E:/vw/review-l0/tools/deploy/helm-runtime-chart.test.mjs:5417) call padding a different kid, while gateway and tenancy trim it.

## Execution needed

**Needs a real cell**

- Full five-step rotation after fixes.
- Forced step-3 failure with successful and failed rollback; compare Helm history, Deployment env, running pod env, and signed JWT `kid`.
- CSI remount/materializer ordering and approval success.
- Repeated-nonce negative proof.

**Could be tested here**

- Fake-Helm sticky selection across deployed, failed, and rollback revisions.
- Dry-run/Execute command-plan equivalence.
- Both runtime profiles with rotated kid.
- `{}`, quotes, backslashes, placeholder, empty, and repeated-value mutations.
- Full claimed Node gates once dependencies exist.

No files changed.
