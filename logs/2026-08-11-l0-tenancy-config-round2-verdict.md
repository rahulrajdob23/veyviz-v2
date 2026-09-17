# mtp/l0-tenancy-config - round-2 cross-engine re-review (codex sol, read-only, xhigh)

Run 2026-08-11 from E:/vw/l0-contracts against 69be2822. Verdict: changes-required, ONE MEDIUM.
Two of three findings genuinely closed; the rotation runbook orders the keys wrong.

## Verdict: `changes-required`

One MEDIUM remains: rotation retirement procedure partitions signer and verifier.

### Findings

- Dangling dependency: genuinely closed. Matched gate added in [renderer](E:/vw/l0-contracts/tools/deploy/render-helm-runtime-bundle.mjs:1595); both rendered bundles behave correctly.
- Rotation partition: not closed. Runbook orders keys incorrectly at [runbook](E:/vw/l0-contracts/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1024).
- Class-3 bundle gate: genuinely closed. Both profiles independently exercised at [helm-runtime-chart.test.mjs](E:/vw/l0-contracts/tools/deploy/helm-runtime-chart.test.mjs:5145).

### A. Wider exposure

True. At `6f972365:deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:12320-12384`, gateway SPC contained resource plus `secretObjects`, with zero conditionals in entire document. Gateway mounts that SPC unconditionally at [deployment.yaml](E:/vw/l0-contracts/deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml:197). The `vevyiz-tenants` rendered-output profile selects `default` at [values](E:/vw/l0-contracts/deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml:23), while its tfvars contained zero matching entries. Pre-fix state would have failed gateway CSI mount and prevented gateway starting on that cell.

### B. Option C versus optional ref

Option C correct. Four direct Helm renders passed: both bundles with tenancy off produced valid YAML, 21 gateway env entries, zero ring references; both with tenancy on produced 22 env entries and required ring ref. No empty `env:`, dangling list item, or stray Helm conditional. `KEYCLOAK_ADMIN` precedent is real: gateway consumes `keycloak-runtime-secrets` at [deployment.yaml](E:/vw/l0-contracts/deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml:125), created by unconditional materializer definition at [materializer](E:/vw/l0-contracts/deploy/helm/veyviz-hub/templates/gke-csi-runtime-secret-materializer.yaml:16). Applicable to cross-workload ownership; tenancy’s matched enable gate remains separate.

Option B still correctly rejected: it permits a healthy keyless pod. One rationale is overstated, report-only: merged platform-route code maps mint failure to a distinguishable 502 at `mtp/l1-platform-routes:services/api-gateway/src/api/platform/platform-tenants.service.ts:333`.

### C. Enabled-cell fail-closed

Closed. With tenancy enabled, ref renders without `optional`; missing Secret/key prevents container start. Assertion at [helm-runtime-chart.test.mjs](E:/vw/l0-contracts/tools/deploy/helm-runtime-chart.test.mjs:5282) checks name, key, and `optional === undefined`. Adding `optional: true` tests exactly claimed mutation.

### D. Rotation

Checksum and ordering analysis correct. SPC checksum hashes only rendered provider/parameters/`secretObjects` at [renderer](E:/vw/l0-contracts/tools/deploy/render-helm-runtime-bundle.mjs:607); staging pins `versions/latest`, so payload rotation cannot change hash. Materializer is `post-upgrade` at [materializer](E:/vw/l0-contracts/deploy/helm/veyviz-hub/templates/gke-csi-runtime-secret-materializer.yaml:170). Established Runtime upgrade waits before post-upgrade hook, so same-upgrade nonce restart reads old Kubernetes Secret.

Procedure fails during retirement:

1. `oldkid=old,newkid=new`: both strict parsers accept.
2. Tenancy reads both; old gateway tokens verify.
3. Gateway restart loads both, but absent active-kid setting makes signer choose first key at [internal-service-jwt.ts](E:/vw/l0-contracts/services/api-gateway/src/common/internal-service-jwt.ts:169) (`:199` on platform-routes lane). It still signs `oldkid`.
4. Runbook removes old then repeats Runtime at [runbook](E:/vw/l0-contracts/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1034). Tenancy becomes new-only while gateway still signs old. Every approval fails until nonce restart.

Thus this is documented workaround wearing fix clothes—and inaccurate. Fix: publish overlap new-first (`newkid=new,oldkid=old`) before gateway restart, or explicitly control active kid. Add sequence proof covering retirement. Two chart assertions do not test key choice or overlap sequence.

### E. IAM grant removal

Safe. Terraform expands each secret/workload pair independently at [tenant-cell/main.tf](E:/vw/l0-contracts/deploy/terraform/modules/tenant-cell/main.tf:115) and grants access per pair at [main.tf](E:/vw/l0-contracts/deploy/terraform/modules/tenant-cell/main.tf:439). Only gateway’s assertion-ring pair was removed; its other 16 secret grants remain. Ring retains `tenancy-service` and materializer readers at [staging tfvars](E:/vw/l0-contracts/deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json:473). Artifact-derived mount-to-grant coverage remains at [owner-internal-token-boundaries.test.mjs](E:/vw/l0-contracts/tools/deploy/owner-internal-token-boundaries.test.mjs:408).

### F. Generated-file discipline

Clean. In-memory regeneration matched both committed runtime bundles exactly, byte delta zero. `render-greenfield-target-profile.mjs --environments --check` reported staging up to date. Renderer wrapper at [render-helm-runtime-bundle.mjs](E:/vw/l0-contracts/tools/deploy/render-helm-runtime-bundle.mjs:1595) is actual generated source.

Report-only count correction: literal staging Helm output has eight matching lines, not seven. Both off profiles and `vevyiz-tenants` rendered output have zero. Semantic claim stands.

### G. Formatting

Clean. Round-2 commit touches 11 relevant files; whole lane touches 18 relevant files. No unrelated formatting survived. Prettier check passed all non-generated touched files; generated Helm templates are intentionally ignored and reproduced exactly. `git diff --check` passed. Worktree remained clean.

### New finding

MEDIUM: rotation retirement outage at [runbook](E:/vw/l0-contracts/docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md:1024). Same underlying rotation finding; not double-counted. No other new severity finding.

### Execution still needed

After correction:

- Full `pnpm run deploy:config:test`.
- Focused gateway/tenancy rotation-sequence test on combined lanes.
- Mutation proof for first-key order/active-kid behavior.
- Runtime bundle parity and profile checks again.

No live rollout needed to settle source review.
