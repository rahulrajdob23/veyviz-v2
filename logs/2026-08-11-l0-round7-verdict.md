t show it in the plan',
 1240:   );
 1241: 
 1242:   // The runbook must name the exact invocations. "Edit the values file" is the instruction
 1243:   // that could not be carried out, so its absence is part of the fix.
 1244:   for (const parameter of [
 1245:     '-TenancyRolloutNonce',
 1246:     '-OperatorAssertionActiveKid',
 1247:     '-ApiGatewayRolloutNonce',
 1248:   ]) {
 1249:     assert.ok(
 1250:       runbook.includes(`${parameter} '`),
 1251:       `the rotation procedure must show the exact ${parameter} invocation, not describe a values edit`,
 1252:     );
 1253:   }
 1254: });
 1255: 

[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "rtk proxy rg -n 'deploy:config:test|helm-runtime-chart.test|invoke-veyviz-product-greenfield-deploy.test' package.json"[0m in E:\vw\review-l0
[32m succeeded in 269ms:[0m
161:    "deploy:config:test": "node --test tools/deploy/validate-product-deployment-config.test.mjs tools/deploy/helm-runtime-chart.test.mjs tools/deploy/owner-internal-token-boundaries.test.mjs tools/deploy/machine-ingress-mode.test.mjs tools/deploy/machine-ingress-profile.test.mjs tools/deploy/mongodb-index-migrations.test.mjs tools/deploy/runtime-install-convergence.test.mjs tools/deploy/live-transcoder-ownership-fence.test.mjs tools/deploy/live-transcoder-cloudbuild-production.test.mjs tools/deploy/redis-publisher-runtime-helm.test.mjs tools/deploy/redis-publisher-gateway-pki-helper.test.mjs tools/deploy/redis-publisher-tailnet-tag-helper.test.mjs tools/deploy/validate-cloudbuild-images.test.mjs tools/deploy/validate-supply-chain-signing-config.test.mjs tools/deploy/generate-release-provenance-predicate.test.mjs tools/deploy/generate-helm-image-values.test.mjs tools/deploy/generate-tailscale-runtime-values.test.mjs tools/deploy/product-proof-runner.test.mjs tools/deploy/verify-greenfield-dns-tls.test.mjs tools/deploy/terraform-global-edge.test.mjs tools/deploy/terraform-runtime-secret-overrides.test.mjs tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs tools/deploy/render-greenfield-target-profile.test.mjs tools/deploy/validate-topology-domain-capacity.test.mjs tools/deploy/bootstrap-project-terraform.test.mjs tools/quality/live-war-room-access-preflight.test.mjs tools/quality/live-war-room-orchestrator.test.mjs tools/quality/product-visual-live-proof.test.mjs tools/quality/product-data-plane-dependency-proof.test.mjs tools/quality/service-client-recording-visibility-proof.test.mjs tools/quality/watchlist-subscriber-live-proof.test.mjs tools/quality/mqtt-machine-ingress-live-proof.test.mjs tools/quality/mqtt-machine-ingress-device-bootstrap-live-proof.test.mjs tools/quality/redis-publisher-activation-preflight.test.mjs tools/quality/redis-publisher-contract.test.mjs tools/quality/redis-publisher-external-connectivity-proof.test.mjs tools/quality/redis-publisher-external-acl-proof.test.mjs tools/quality/redis-publisher-single-tenant-external-proof.test.mjs tools/quality/redis-publisher-live-canary.test.mjs tools/quality/redis-publisher-load-proof.test.mjs tools/quality/redis-publisher-dashboard-visibility-proof.test.mjs tools/quality/redis-publisher-evidence-finalize.test.mjs tools/quality/redis-publisher-evidence-workflow.test.mjs",

[2m2026-08-11T14:17:50.777012Z[0m [31mERROR[0m [2mcodex_models_manager::manager[0m[2m:[0m failed to renew cache TTL: missing field `base_instructions` at line 94 column 5
[35m[3mcodex[0m[0m
Helm transition check found real hole: failed manual rollback can leave `[superseded, failed]` with no `deployed` revision. Current selector returns `0`, so unsettled state passes silently. This is merge-blocking for sticky-kid safety. Finishing syntax/static checks and exact citations.
[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk git diff --check 5165e28e''^ 5165e28e'[0m in E:\vw\review-l0
[32m succeeded in 461ms:[0m
[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk proxy powershell -NoProfile -Command "& { `$tokens=`$null; `$errors=`$null; [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path '"'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'), [ref]"'`$tokens, [ref]`$errors) | Out-Null; if (`$errors.Count -eq 0) { '"'parse-ok' } else { "'`$errors | ForEach-Object { `$_.Message }; exit 1 } }"'[0m in E:\vw\review-l0
[32m succeeded in 831ms:[0m
parse-ok
Cannot create type. Only core types are supported in this language mode.
At line:1 char:35
+ ... rors=$null; [System.Management.Automation.Language.Parser]::ParseFile ...
+                 ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    + CategoryInfo          : InvalidOperation: (:) [], RuntimeException
    + FullyQualifiedErrorId : CannotCreateTypeConstrainedLanguage
 

[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk proxy powershell -NoProfile -Command "& { `$tokens=`$null; `$errors=`$null; [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path '"'tools/deploy/operator-assertion-rotation.ps1'), [ref]"'`$tokens, [ref]`$errors) | Out-Null; if (`$errors.Count -eq 0) { '"'parse-ok' } else { "'`$errors | ForEach-Object { `$_.Message }; exit 1 } }"'[0m in E:\vw\review-l0
[32m succeeded in 809ms:[0m
parse-ok
Cannot create type. Only core types are supported in this language mode.
At line:1 char:35
+ ... rors=$null; [System.Management.Automation.Language.Parser]::ParseFile ...
+                 ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    + CategoryInfo          : InvalidOperation: (:) [], RuntimeException
    + FullyQualifiedErrorId : CannotCreateTypeConstrainedLanguage
 

[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk git status --short'[0m in E:\vw\review-l0
[32m succeeded in 465ms:[0m
[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk proxy powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy/operator-assertion-rotation.ps1'[0m in E:\vw\review-l0
[32m succeeded in 843ms:[0m
[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk proxy rg -n "5165e28e|80d9dd8c|round 7|sticky-kid|sticky kid|operator-assertion-rotation" context/CURRENT_TASK.md context/RUNBOOK.md context/DECISIONS.md'[0m in E:\vw\review-l0
[2m2026-08-11T14:19:30.327375Z[0m [31mERROR[0m [2mcodex_core::tools::router[0m[2m:[0m [3merror[0m[2m=[0mExit code: 1
Wall time: 1.6 seconds
Output:

[31m exited 1 in 1621ms:[0m
[35m[3mexec[0m[0m
[1m"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command 'rtk proxy rg -n "history is not settled|Converge or roll|no revision ever reached|All three values must match" docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md'[0m in E:\vw\review-l0
[2m2026-08-11T14:19:46.711765Z[0m [31mERROR[0m [2mcodex_core::tools::router[0m[2m:[0m [3merror[0m[2m=[0mExit code: 124
Wall time: 11.7 seconds
Output:
command timed out after 11683 milliseconds

[31m exited 124 in 11683ms:[0m
[1mweb search:[0m 
[1mweb search:[0m https://raw.githubusercontent.com/helm/helm/v4.0.5/pkg/action/rollback.go
[2m2026-08-11T14:20:26.249014Z[0m [31mERROR[0m [2mcodex_models_manager::manager[0m[2m:[0m failed to renew cache TTL: missing field `base_instructions` at line 94 column 5
[1mweb search:[0m 
[1mweb search:[0m site:github.com/helm/helm/blob/v4.0.5 rollback.go "currentRelease.Info.Status" "StatusSuperseded" ...
[2m2026-08-11T14:20:34.317125Z[0m [31mERROR[0m [2mcodex_models_manager::manager[0m[2m:[0m failed to renew cache TTL: missing field `base_instructions` at line 94 column 5
[1mweb search:[0m 
[1mweb search:[0m https://github.com/helm/helm/blob/v4.0.5/pkg/action/rollback.go
[2m2026-08-11T14:20:41.629432Z[0m [31mERROR[0m [2mcodex_models_manager::manager[0m[2m:[0m failed to renew cache TTL: missing field `base_instructions` at line 94 column 5
[35m[3mcodex[0m[0m
## Verdict

`changes-required`

Read-only review complete. Worktree remains clean.

## Items 1–3

1. **Item 1 — not closed.** New test invokes extracted `Resolve-DeployedOperatorAssertionKid`, not `Get-DeployedOperatorAssertionKid` or Runtime `-Execute`: [test:1421](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1421), [actual wrapper:929](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:929). Mutating actual adapter at [line 934](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:934) to ignore/pass wrong arguments stays green. Shared-plan equivalence itself is asserted at [test:1510](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1510).

2. **Item 2 — not closed.** Requested newer `failed`/`pending-upgrade` refusal works at [helper:98](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:98). Successful rollback’s newest `deployed` revision remains accepted. But [line 96](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:96) returns `0` before checking unsettled states whenever no deployed revision remains. Failed manual rollback can produce `superseded, superseded, failed`: Helm marks current release superseded and rollback revision failed on update failure. That unsafe history proceeds silently. [Helm rollback source](https://github.com/helm/helm/blob/v3.20.2/pkg/action/rollback.go#L176-L184).

3. **Item 3 — not closed.** Direct grammar uses `\z` at [helper:45](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:45), and terminal LF exists at [test:1581](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1581). Read-back still trims before validation at [helper:125](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:125), then validates the normalized value at [helper:185](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:185). Thus release value `"a\n"` becomes `"a"` and passes; wrapper test omits this case. Runbook’s second pattern copy also remains `$` at [runbook:1059](E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1059). Low operational risk because consumers trim, but requested grammar/read-back closure is incomplete.

## A–G

**A.** Only extracted resolver receives behavioral coverage. It catches wrong selected revision and asserts DryRun/fake-resolver plan equality. Actual Execute adapter remains untested. PowerShell output-capture trap is not reintroduced: planned output stays outside captured function at [orchestrator:1895](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1895), while native stdout is captured into `$raw`.

**B.** Normal upgrade: `superseded → deployed`, newest selected. Failed/pending upgrade above deployed: refused. Pending rollback above deployed: refused. Successful rollback: newest revision becomes `deployed`, selected correctly. Helm has no `rolled-back` status; successful rollback uses `deployed`. [Helm status definitions](https://github.com/helm/helm/blob/v3.20.2/pkg/release/status.go), [successful rollback path](https://github.com/helm/helm/blob/v3.20.2/pkg/action/rollback.go#L231-L243). Failed manual rollback with no remaining deployed revision is accepted incorrectly.

**C.** Direct explicit-parameter grammar fixed and mutation-covered. Release read-back and runbook copy remain inconsistent, as above.

**D.** For histories with a chosen deployed revision, refusal names chosen/offending revisions and gives actionable options: converge, rollback, or pass `-OperatorAssertionActiveKid` at [helper:104](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:104). True first install proceeds: history failure returns empty; failed first install with no deployed revision returns `0`. Clean never-rotated cell proceeds. Failed manual rollback gets no refusal or message—the HIGH defect.

**E.** No unrelated assertion or guard removed. Exact numstat: orchestrator `+35/-34`, test `+207/-10`, helper `+109/-5`, runbook `+14/-0`. Test deletions replace old “select revision 2 after failure” expectation with refusal assertions. Orchestrator deletions move composition into helper; no safety guard disappears.

**F.** Expected counts: `helm-runtime-chart` **164**, PowerShell suite **40**, `deploy:config:test` **573**. Static delta supports this: Helm suite unchanged; PowerShell suite gains exactly one top-level test, `39 → 40`; aggregate therefore `572 → 573`. Not executed because checkout has no `node_modules`.

**G.** Scope clean: exact four modified files, all allowed. No rename or generated-file move. Both runtime bundles, prod/cost-cell source-overlay trees, runtime renderer, parity auditor, staging environment input, backend, tfvars, Helm output, and profile renderer have identical parent/tip object IDs.

## New findings

- **HIGH — failed manual rollback bypasses unsettled-history refusal.** [operator-assertion-rotation.ps1:96](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:96). No deployed revision causes silent `0`; sticky kid disappears and the next upgrade can restore a retired values-file default.
- **LOW — terminal-LF read-back still normalizes before grammar; runbook still specifies `$`.** [helper:125](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:125), [runbook:1059](E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1059).

## Test boundary

No finding needs a real cell. Full-wrapper fake-Helm execution, failed-rollback history matrix, terminal-LF read-back, and runbook assertion are locally testable.

Real staging cell needed only for installed-Helm transition evidence, actual `history/get values` output, pod convergence, signer/tenancy kid agreement, and end-to-end rotation/retirement proof.
[2mtokens used[0m
150,867
## Verdict

`changes-required`

Read-only review complete. Worktree remains clean.

## Items 1–3

1. **Item 1 — not closed.** New test invokes extracted `Resolve-DeployedOperatorAssertionKid`, not `Get-DeployedOperatorAssertionKid` or Runtime `-Execute`: [test:1421](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1421), [actual wrapper:929](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:929). Mutating actual adapter at [line 934](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:934) to ignore/pass wrong arguments stays green. Shared-plan equivalence itself is asserted at [test:1510](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1510).

2. **Item 2 — not closed.** Requested newer `failed`/`pending-upgrade` refusal works at [helper:98](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:98). Successful rollback’s newest `deployed` revision remains accepted. But [line 96](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:96) returns `0` before checking unsettled states whenever no deployed revision remains. Failed manual rollback can produce `superseded, superseded, failed`: Helm marks current release superseded and rollback revision failed on update failure. That unsafe history proceeds silently. [Helm rollback source](https://github.com/helm/helm/blob/v3.20.2/pkg/action/rollback.go#L176-L184).

3. **Item 3 — not closed.** Direct grammar uses `\z` at [helper:45](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:45), and terminal LF exists at [test:1581](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs:1581). Read-back still trims before validation at [helper:125](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:125), then validates the normalized value at [helper:185](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:185). Thus release value `"a\n"` becomes `"a"` and passes; wrapper test omits this case. Runbook’s second pattern copy also remains `$` at [runbook:1059](E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1059). Low operational risk because consumers trim, but requested grammar/read-back closure is incomplete.

## A–G

**A.** Only extracted resolver receives behavioral coverage. It catches wrong selected revision and asserts DryRun/fake-resolver plan equality. Actual Execute adapter remains untested. PowerShell output-capture trap is not reintroduced: planned output stays outside captured function at [orchestrator:1895](E:/vw/review-l0/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1895), while native stdout is captured into `$raw`.

**B.** Normal upgrade: `superseded → deployed`, newest selected. Failed/pending upgrade above deployed: refused. Pending rollback above deployed: refused. Successful rollback: newest revision becomes `deployed`, selected correctly. Helm has no `rolled-back` status; successful rollback uses `deployed`. [Helm status definitions](https://github.com/helm/helm/blob/v3.20.2/pkg/release/status.go), [successful rollback path](https://github.com/helm/helm/blob/v3.20.2/pkg/action/rollback.go#L231-L243). Failed manual rollback with no remaining deployed revision is accepted incorrectly.

**C.** Direct explicit-parameter grammar fixed and mutation-covered. Release read-back and runbook copy remain inconsistent, as above.

**D.** For histories with a chosen deployed revision, refusal names chosen/offending revisions and gives actionable options: converge, rollback, or pass `-OperatorAssertionActiveKid` at [helper:104](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:104). True first install proceeds: history failure returns empty; failed first install with no deployed revision returns `0`. Clean never-rotated cell proceeds. Failed manual rollback gets no refusal or message—the HIGH defect.

**E.** No unrelated assertion or guard removed. Exact numstat: orchestrator `+35/-34`, test `+207/-10`, helper `+109/-5`, runbook `+14/-0`. Test deletions replace old “select revision 2 after failure” expectation with refusal assertions. Orchestrator deletions move composition into helper; no safety guard disappears.

**F.** Expected counts: `helm-runtime-chart` **164**, PowerShell suite **40**, `deploy:config:test` **573**. Static delta supports this: Helm suite unchanged; PowerShell suite gains exactly one top-level test, `39 → 40`; aggregate therefore `572 → 573`. Not executed because checkout has no `node_modules`.

**G.** Scope clean: exact four modified files, all allowed. No rename or generated-file move. Both runtime bundles, prod/cost-cell source-overlay trees, runtime renderer, parity auditor, staging environment input, backend, tfvars, Helm output, and profile renderer have identical parent/tip object IDs.

## New findings

- **HIGH — failed manual rollback bypasses unsettled-history refusal.** [operator-assertion-rotation.ps1:96](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:96). No deployed revision causes silent `0`; sticky kid disappears and the next upgrade can restore a retired values-file default.
- **LOW — terminal-LF read-back still normalizes before grammar; runbook still specifies `$`.** [helper:125](E:/vw/review-l0/tools/deploy/operator-assertion-rotation.ps1:125), [runbook:1059](E:/vw/review-l0/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1059).

## Test boundary

No finding needs a real cell. Full-wrapper fake-Helm execution, failed-rollback history matrix, terminal-LF read-back, and runbook assertion are locally testable.

Real staging cell needed only for installed-Helm transition evidence, actual `history/get values` output, pod convergence, signer/tenancy kid agreement, and end-to-end rotation/retirement proof.
