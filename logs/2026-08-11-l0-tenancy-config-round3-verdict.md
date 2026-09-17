# mtp/l0-tenancy-config - round-3 cross-engine re-review (codex sol, read-only, xhigh)

Run 2026-08-11 from E:/vw/l0-contracts against 77010331. Verdict: changes-required.
The rotation MEDIUM is NOT closed, and the reason is infrastructure rather than code.

# Verdict: `changes-required`

Round-2 MEDIUM: **not genuinely closed**. Ring ordering is corrected at [runbook:1029](E:/vw/l0-contracts/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1029), but step 3 still creates the approval outage.

### A. Four-step sequence

Fails at step 3. Step 1 publishes overlap, but tenancy’s mounted file does not update: cluster Terraform enables Secret Manager CSI only, without `rotation_config`, at [main.tf:564](E:/vw/l0-contracts/deploy/terraform/modules/gke-foundation/main.tf:564). Automatic updates are optional and require explicit rotation enablement. [Google’s GKE documentation](https://docs.cloud.google.com/secret-manager/docs/secret-manager-managed-csi-component) confirms this. Step 2 updates only gateway’s Kubernetes Secret; tenancy remains old-only. Step 3 rolls gateway, which signs `newkid`; tenancy still holds `primary` only and rejects every approval. New-first ordering alone therefore does not close the outage.

### B. Inline value

Inline behavior is correct. Read-only renders produced different pod-template hashes for `primary` and `newkid`, proving a Deployment rollout trigger. A values-driven `configMapKeyRef` would not be protected by this chart’s static ConfigMap checksum: checksum is calculated before Helm placeholder substitution at [renderer:454](E:/vw/l0-contracts/tools/deploy/render-helm-runtime-bundle.mjs:454). A literal source ConfigMap edit would roll after regeneration, so the implementer’s blanket wording is overstated; inline remains the correct mechanism here.

### C. Consumer status

Correctly sequenced deploy-side seam, not class 4, only if L1 is a hard merge/deploy dependency. The contract honestly declares the variable inert at [l1-5.md:53](E:/vw/l0-contracts/docs/platform/multi-tenant-provisioning/delivery/contract-requests/l1-5.md:53), while the inspected L1 branch passes `activeKidEnvKey`. This lane alone cannot claim signer control. New-first is not a sufficient interim safety net because A still fails.

### D. Mutation proofs

Proofs 1, 2, and 4 genuinely guard both rendered bundles. Deleting source is guarded by renderer failure plus parity, not by the chart test itself; that chain is fail-closed and artifact-derived. Proof 3 is wrong: [helm-runtime-chart.test.mjs:5331](E:/vw/l0-contracts/tools/deploy/helm-runtime-chart.test.mjs:5331) hardcodes `primary`, so the documented `newkid` rotation necessarily fails the gate. It also claims runtime ring membership from Terraform’s initial seed, not the current Secret Manager artifact: RCA class 3.

### E. Reverse-direction hazard

Documentation alone is insufficient long-term; gateway must refuse malformed tenancy rings before minting. Correct lane: API Gateway consumer. The inspected L1 branch already supplies `strictKeyRing: true`, matching tenancy’s grammar. That must merge with its tests before approval is claimed. No reason to globally tighten unrelated signer consumers without compatibility review.

### F. Terraform

Routine applies do not revert a rotation: the tracked random password and existing secret-version resource remain stable. State reconstruction, state loss, forced replacement, or resource recreation can publish a newer `primary=<original>` version and make it latest. That is real but not a routine apply. Acceptable as a declared recovery hazard; state-recovery procedure must import/preserve the rotated version before any real rotation.

### G. Generated files and scope

Both runtime bundles reproduced in memory exactly:

- default: byteDelta `0`, SHA-256 `f6a957cd…5434`
- cost-cell: byteDelta `0`, SHA-256 `281466df…5e19`

Generated `veyviz-staging` profile: `up to date`. `git diff --check`: clean. Scope stays inside `deploy/**`, `tools/deploy/**`, the runbook, and contract request.

`deploy:config:test` 567/567 was not independently rerun: the suite creates temporary files, conflicting with read-only instructions, and this sandbox refused nested Helm processes with `EPERM`. Implementer’s 567 claim remains execution evidence, not independently confirmed here.

## New findings

- **MEDIUM — stale tenancy CSI mount causes step-3 outage.** [tenancy deployment:70](E:/vw/l0-contracts/deploy/k8s/base/platform-core/tenancy/deployment.yaml:70), [GKE Terraform:564](E:/vw/l0-contracts/deploy/terraform/modules/gke-foundation/main.tf:564), [runbook:1033](E:/vw/l0-contracts/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1033). Fix: enable CSI auto-rotation and wait/prove convergence, or explicitly roll tenancy after publishing overlap and again after retirement.

- **MEDIUM — rotation gate blocks the rotation it documents; RCA class 3.** [chart test:5331](E:/vw/l0-contracts/tools/deploy/helm-runtime-chart.test.mjs:5331), [runbook:1038](E:/vw/l0-contracts/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1038). Replace hardcoded `primary` invariant with non-empty/inline checks plus an override test proving `newkid` changes the pod template. Generated target values also need a legitimate source-side rotation input.

## Execution still required

- Full `pnpm run deploy:config:test`; confirm 567/567.
- Read-only cluster inspection confirming actual CSI rotation configuration.
- Merge/build L1 consumer; prove active kid and strict parsing through Jest.
- Real rotation rehearsal: old-only → overlap → tenancy convergence → gateway switch → real approval → retirement → tenancy convergence.
- Terraform plan proving ordinary apply does not publish another assertion-ring version.
- Rollback rehearsal with approvals checked throughout.
