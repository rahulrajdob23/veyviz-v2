# Cross-engine reviews, 2026-08-11 (codex sol, gpt-5.6-sol, read-only, xhigh)

Two lanes reviewed. Both `changes-required`. Verbatim final reports below.

---

## mtp/l1-deploy-iam-wiring (ROUND 2, after five round-1 findings were closed)

## Verdict: `changes-required`

No CRITICAL findings. Two HIGH, one MEDIUM. No LOW findings.

## ROUND-1 finding not closed

1. HIGH — tenancy still cannot read IAM token

[deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json:417](/E:/vw/l0-contracts/deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json:417) grants the IAM token to five workloads; `tenancy-service` remains absent. Terraform creates access only for listed workload/secret pairs at [deploy/terraform/modules/tenant-cell/main.tf:438](/E:/vw/l0-contracts/deploy/terraform/modules/tenant-cell/main.tf:438).

Runtime failure: rendered SecretProviderClass requests the correct IAM token, but tenancy GSA lacks `roles/secretmanager.secretAccessor`. CSI volume gets `FailedMount`; tenancy container never starts.

Gate failure: [tools/deploy/owner-internal-token-boundaries.test.mjs:238](/E:/vw/l0-contracts/tools/deploy/owner-internal-token-boundaries.test.mjs:238) hardcodes the same obsolete five-reader list. It blesses broken wiring and would reject the correct sixth reader.

Minimal fix: L0 add `tenancy-service` to IAM-token readers in canonical profile source, rerun `pnpm run deploy:profile:render`, then add artifact-derived coverage joining rendered SecretProviderClass resource names to staging `secret_access_bindings`.

RCA: Class 3.

## NEW findings

2. HIGH — L1 lane modifies six L0-only files

Exact boundary violations:

- [deploy/k8s/base/platform-core/config-secret-bindings.yaml:542](/E:/vw/l0-contracts/deploy/k8s/base/platform-core/config-secret-bindings.yaml:542)
- [deploy/k8s/base/platform-core/tenancy/configmap.yaml:24](/E:/vw/l0-contracts/deploy/k8s/base/platform-core/tenancy/configmap.yaml:24)
- [deploy/k8s/base/platform-core/tenancy/deployment.yaml:68](/E:/vw/l0-contracts/deploy/k8s/base/platform-core/tenancy/deployment.yaml:68)
- [deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml:95](/E:/vw/l0-contracts/deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml:95)
- [deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:1765](/E:/vw/l0-contracts/deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:1765)
- [deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml:1808](/E:/vw/l0-contracts/deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml:1808)

Runtime/release consequence: lane is unmergeable under binding ownership. A later L0 render can overwrite or collide with these changes, dropping required config/mount wiring.

Minimal fix: remove these files from L1 ownership; have L0 apply source edits and regenerate both bundles.

3. MEDIUM — new ConfigMap keys lack behavior-flip proof

[IAM host/port keys](/E:/vw/l0-contracts/deploy/k8s/base/platform-core/tenancy/configmap.yaml:24) are read by [iam-identity-provisioner.ts:84](/E:/vw/l0-contracts/services/tenancy/src/iam-identity-provisioner.ts:84), but [helm-runtime-chart.test.mjs:5199](/E:/vw/l0-contracts/tools/deploy/helm-runtime-chart.test.mjs:5199) only checks fixed rendered literals. No test flips either value and proves client connection options change.

Failure permitted by current gate: consumer regresses to hardcoded address; alternate-cell IAM endpoint becomes ineffective while deployment tests remain green.

Minimal fix: set distinct host/port values before provisioner construction and assert `ClientProxyFactory` receives both. Restore environment afterward.

RCA: Class 4.

## ROUND-1 closures verified

- Finding 1 closed. Fresh staging render shows IAM pod label `app.kubernetes.io/name=iam-service`, tenancy pod label `app.kubernetes.io/name=tenancy-service`, matching target/from selectors. Added reach is same-namespace tenancy → IAM, TCP 7013 only. No new dormant over-reach.
- Finding 3 closed literally: `minimumAccess` now says `tenancy-mongo-uri-and-internal-tokens-only`. Finding 2 still makes that declaration unrealized.
- Finding 4 closed statically: assertion reads rendered CSI entry’s `resourceName` and requires `-iam-internal-service-token/versions/`; changing secret suffix turns it red.
- Finding 5 closed. No `deploy/config/**` file remains in scoped diff. `deploy:profile:check` reports staging up to date. Fresh write-free renders matched both committed runtime bundles byte-for-byte.

## Execution limits

Read-only checks executed: Helm render, both kustomize/renderer parity comparisons, profile check, `git diff --check`.

No Jest/Node test suites, mutation runs, Terraform plan, or live CSI mount executed. Therefore reported suite counts and resource-name mutation proof were not independently rerun; live `FailedMount` remains structurally proven, not cluster-confirmed.

---

## mtp/l2-iam-bootstrap (round 1, first cross-engine pass on this lane)

Verdict: `changes-required`

No CRITICAL findings.

### HIGH

1. Entitlement revision is not verified — RCA Class 2  
   `services/iam/src/domain/tenant-role-bootstrap.service.ts:248,277-281`  
   Runtime: request for revision 8 accepts a revision-7 snapshot when tenant and plan match, then reports successful grants. Changed documentation admits this at `docs/.../l2-2.md:64-68`.  
   Minimal fix: add `entitlementRevision` to resolved snapshot contract, require exact equality, refuse missing/mismatched revisions.

2. Older revisions can overwrite newer grants  
   `services/iam/src/domain/tenant-role-bootstrap.service.ts:172-190`  
   Runtime: concurrent revisions update each role independently. Interleaving can leave `prod.admin` from revision 8 and `prod.viewer` from revision 7. Delayed pre-downgrade retries can restore removed permissions.  
   Minimal fix: persist applied revision; compare-and-set monotonically; update both roles and revision atomically. Add distinct-revision concurrency test.

3. L0 lane violation  
   `libs/contracts/src/iam-commands.ts:11`  
   Runtime/shared-contract effect: L2 changes global command ownership and public contract types. Constant/type also do not pin IAM and tenancy consumers; both still use independent literals.  
   Minimal fix: remove from L2 diff. Land through L0, then consume owned contract from both sides.

4. L0 lane violation  
   `libs/contracts/src/generated/internal-command-catalog.ts:124,914`  
   Runtime/shared-contract effect: global internal-command validation now recognizes this command through an unauthorized lane change.  
   Minimal fix: remove from L2 diff; have L0 regenerate catalog in coordinated contract change.

### MEDIUM

5. Absent, unreachable, and thrown refusal collapse into one outcome — RCA Class 2  
   `services/iam/src/domain/tenant-role-bootstrap.service.ts:243,248-255`  
   Runtime: missing reader and reader exception both return `entitlement_snapshot_unavailable`. A reader-thrown 4xx refusal also becomes retryable “unavailable.” Origin state is lost.  
   Minimal fix: separate absent/unreachable codes; preserve permanent reader refusals as terminal.

6. Request body is not strict — RCA Class 4  
   `services/iam/src/iam.controller.ts:91-98`  
   Runtime: only four extra fields are rejected. `body.tenantId`, `capabilities`, `roleIds`, or arbitrary fields are silently ignored. Envelope tenant A plus body tenant B mutates A and reports success, hiding routing mismatch.  
   Minimal fix: strict allowlist `{tenantAggregateId, planId, entitlementRevision}`; reject every unknown field.

7. `tenantAggregateId` is a decoy — RCA Class 4  
   `services/iam/src/domain/tenant-role-bootstrap.service.ts:81,152-161`  
   Runtime: any non-empty value is accepted, but never read, validated as UUID, logged, or audited. Writes and results are identical for unrelated aggregate IDs.  
   Minimal fix: remove field or validate it and include it in durable bootstrap audit/correlation state.

8. New gates lack mutation proof — RCA Class 3  
   `services/iam/src/domain/iam.service.ts:2755-2756`; `services/iam/src/domain/tenant-role-bootstrap.service.spec.ts:371-380,420-427`  
   Runtime risk: removing new reserved-key guard is not directly tested; catalog test only proves today’s catalog contains no `platform.*`. New source-string gate also has no mutation test.  
   Minimal fix: directly test the helper with a customer tenant plus `platform.*`, proving zero writes; extract source gate into a predicate and test a forbidden mutation.

No LOW findings.

### Confirmed safe by static review

- Missing, thrown, malformed, unresolved, unknown, and empty snapshots never produce successful empty roles.
- No role-binding write exists in new path.
- `platform.*` remains blocked by new helper guard and existing `upsertRole` guard.
- No broad delete/insert swallow-catch was added. Called `upsertRole` retains duplicate-only catch and existing rollback specifications.
- No Class 1 heavy-client construction found.
- Existing architecture catalog was updated with handler string.

### Execution limits

Jest and TypeScript checks not run: read-only review. Findings 1, 2, 5, 6, 7, and 8 need test confirmation. Lane violations verified statically. `git diff --check` passed.
