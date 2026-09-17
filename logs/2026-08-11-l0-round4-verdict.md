# mtp/l0-tenancy-config round-4 cross-engine verdict (codex sol, read-only, xhigh) - 2026-08-11

# Verdict: `changes-required`

Five-step state machine correct. Canonical rollout path cannot supply required nonce/kid changes. Rotation remains operationally unclosed.

## Round-3 findings

1. **Finding 1 — not closed.** Nonce reaches tenancy pod correctly: [values:105](E:/vw/l0-contracts/deploy/helm/veyviz-hub/values.yaml:105) → [renderer:108](E:/vw/l0-contracts/tools/deploy/render-helm-runtime-bundle.mjs:108) → [pod annotation:26](E:/vw/l0-contracts/deploy/k8s/base/platform-core/tenancy/deployment.yaml:26) → [generated template:9779](E:/vw/l0-contracts/deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:9779). But steps 2–5 require cell-specific values that canonical staging workflow cannot accept; details under NEW MEDIUM.

2. **Finding 2 — genuinely closed.** Hardcoded `primary` assertion removed. Kid-shape check lives at [helm-runtime-chart.test.mjs:5391](E:/vw/l0-contracts/tools/deploy/helm-runtime-chart.test.mjs:5391); fresh-cell default is pinned to Terraform seed at [helm-runtime-chart.test.mjs:5410](E:/vw/l0-contracts/tools/deploy/helm-runtime-chart.test.mjs:5410) and [tenant-cell/main.tf:338](E:/vw/l0-contracts/deploy/terraform/modules/tenant-cell/main.tf:338).

3. **Finding 3 — genuinely closed.** ConfigMap statement now distinguishes source regeneration from value overrides at [api-gateway deployment:133](E:/vw/l0-contracts/deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml:133). Terraform state hazard is explicit at [rotation runbook:1087](E:/vw/l0-contracts/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1087).

## A–G

**A.** State sequence safe if values reach Helm. Step 1 `{primary}/{primary}`. Step 2 gateway `{primary}`, tenancy `{newkid,primary}`; mixed tenancy pods all accept `primary`. Step 3 mixed gateways sign either key while tenancy accepts both. Step 4 gateway signs `newkid`; mixed tenancy pods accept it whether holding overlap or `{newkid}`. Step 5 mixed gateways still sign `newkid`; tenancy holds `{newkid}`. No disjoint state. Nonce really changes pod-template annotation, forcing replacement and CSI remount.

**B.** Rejecting `rotation_config` is reasonable: setting lives at cluster level and refreshes mounts periodically, creating broader behavior and a timing wait. Google documents automatic refresh as optional, interval-driven, cluster configuration. [Google Cloud documentation](https://docs.cloud.google.com/secret-manager/docs/secret-manager-managed-csi-component). Deterministic nonce rolls are safer in principle. Current deployment interface makes those rolls impractical, however.

**C.** `assertUsableOperatorAssertionKid` is a reimplementation, not reuse of tenancy parser. Authority remains [operator-assertion.ts:387](E:/vw/l0-contracts/services/tenancy/src/operator-assertion.ts:387); twin is [helm-runtime-chart.test.mjs:5391](E:/vw/l0-contracts/tools/deploy/helm-runtime-chart.test.mjs:5391). Twin is stricter: it rejects surrounding padding although tenancy parsing and routes-lane signer trim kids. Current effect safe—false rejection only—but comments overstate derivation and future drift remains possible.

**D.** Seed test uses regex over Terraform source, not plan or applied artifact: [helm-runtime-chart.test.mjs:5376](E:/vw/l0-contracts/tools/deploy/helm-runtime-chart.test.mjs:5376). No match fails loudly through `assert.ok`; it cannot silently stop matching. Current match is live seed expression merged into runtime secret values. Residual weakness: stale or unreachable matching source could satisfy regex without HCL evaluation.

**E.** Both old defects real. Old retirement changed Secret Manager but never restarted tenancy, so mounted old key remained accepted. Same-run gateway nonce also could not clear it: materializer is `post-upgrade` at [materializer:170](E:/vw/l0-contracts/deploy/helm/veyviz-hub/templates/gke-csi-runtime-secret-materializer.yaml:170), after Deployment rollout. Gateway therefore reread prior overlap ring. Separate step 5 is required.

**F.** Static counts support 162→163 and 567→568. Source contains 161→162 `test()` calls; one profile-loop test executes twice, producing 162→163 runtime cases. Aggregate script list unchanged, so total rises by one. Assertion calls rise 688→694: seven added, exactly one removed—the named hardcoded `primary` block. No test deletion found. LOW gap below: no committed positive override render.

**G.** Scope contains exactly six claimed files. `git diff --check` clean. Both generated runtime bundles reproduced exactly: 140 resources each, `byteDelta: 0`, byte-identical. `deploy:profile:check` reported staging up to date. Worktree remained clean. No files written.

## NEW findings

**MEDIUM — rotation values cannot flow through canonical deployment.** Runbook says edit cell values and run Runtime at [steps 2–5](E:/vw/l0-contracts/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1046). Staging values are generated; preflight explicitly rejects hand edits at [deploy orchestrator:1508](E:/vw/l0-contracts/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1508). Environment input schema exposes no nonce or active-kid fields at [profile renderer:698](E:/vw/l0-contracts/tools/deploy/render-greenfield-target-profile.mjs:698). Runtime Helm arguments expose only fixed values files plus Mongo-specific settings at [deploy orchestrator:1743](E:/vw/l0-contracts/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:1743). Guarded config-only resume also excludes Helm values at [deploy orchestrator:693](E:/vw/l0-contracts/tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1:693). Result: operator must bypass canonical path or perform repeated source changes and rebuild-bound runs. Add validated per-cell rotation inputs or explicit canonical Runtime overrides, then document exact invocations.

**LOW — rotated override lacks permanent behavior-flip test.** Both profile cases render default configuration at [helm-runtime-chart.test.mjs:5150](E:/vw/l0-contracts/tools/deploy/helm-runtime-chart.test.mjs:5150). Checker validates rendered kid grammar but never asserts that setting `tenancy.operatorAssertionActiveKid=newkid` produces `newkid`. Template hardcoded back to `primary` would keep committed suite green. Add explicit rotated render assertion.

## Real-cell proof still required

Only rehearsal can prove actual ring contents, CSI reprojection after tenancy roll, materializer timing, gateway environment uptake, approval continuity during mixed replicas, and rejection of old-key assertions after step 5. Successful new-key approval alone does not prove old key retired.
