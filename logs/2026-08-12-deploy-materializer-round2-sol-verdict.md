# deploy materializer hook ordering round 2 (e5884a9b) — codex gpt-5.6-sol verdict (read-only, xhigh)

Reviewed from E:/vw/review-deploy pinned at trunk f610f720 · 2026-08-12 · verdict: changes-required
Raw run: E:/vw/.review-scratch/deploy-materializer-round2-verdict.txt (777902 bytes)

## Verdict

changes-required

## Findings

1. **MEDIUM — failed pre-upgrade materialization can delete a working Secret permanently.** Init container deletes current Secret first at [gke-csi-runtime-secret-materializer.yaml:236](</E:/vw/review-deploy/deploy/helm/veyviz-hub/templates/gke-csi-runtime-secret-materializer.yaml:236>); separate container recreates it at [gke-csi-runtime-secret-materializer.yaml:269](</E:/vw/review-deploy/deploy/helm/veyviz-hub/templates/gke-csi-runtime-secret-materializer.yaml:269>). Missing mounted file, API failure, or create failure leaves Secret absent. Hook fails and `--atomic` cannot restore this non-manifest side effect. Existing pods retain injected values, but replacements cannot start. Pre-upgrade now exposes all six Secrets to this window.

2. **MEDIUM — test does not prove every required Secret has a writer.** Staging accepts only `jobs.length >= 5` at [secret-security-boundaries.test.mjs:433](</E:/vw/review-deploy/tools/deploy/secret-security-boundaries.test.mjs:433>) and then iterates existing Jobs only at [secret-security-boundaries.test.mjs:451](</E:/vw/review-deploy/tools/deploy/secret-security-boundaries.test.mjs:451>). Removing tenancy Job and class leaves five Jobs and the required gateway reference at [deployment.yaml:115](</E:/vw/review-deploy/deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml:115>); test passes while upgrade hangs. Required Secrets need an asserted one-to-one mapping to pre-hook writers; staging count must be six.

3. **MEDIUM — service/materializer parity guard can silently skip or miss drift.** Comparison extracts only Secret names at [secret-security-boundaries.test.mjs:412](</E:/vw/review-deploy/tools/deploy/secret-security-boundaries.test.mjs:412>), ignoring project, version, and mounted path. Worse, missing or renamed service class skips comparison through `if (serviceClass)` at [secret-security-boundaries.test.mjs:543](</E:/vw/review-deploy/tools/deploy/secret-security-boundaries.test.mjs:543>). Removing `keycloak-runtime-secret-provider` while Deployment still mounts it at [runtime-bundle.yaml:8488](</E:/vw/review-deploy/deploy/helm/veyviz-hub/templates/runtime-bundle.yaml:8488>) passes this guard and makes main-phase readiness fail. Require service-class presence and compare full `{resourceName, path}` entries.

Ordering itself is correct. First upgrade runs classes at `-13`, ServiceAccounts at `-12`, RBAC at `-11`, then all Jobs at `-10` ([provider classes:88](</E:/vw/review-deploy/deploy/helm/veyviz-hub/templates/gke-csi-runtime-secret-materializer-provider-classes.yaml:88>), [Jobs:210](</E:/vw/review-deploy/deploy/helm/veyviz-hub/templates/gke-csi-runtime-secret-materializer.yaml:210>)). Old ordinary prerequisites are deleted/recreated by `before-hook-creation`; successful event then removes hooks in reverse order. Main phase encounters those old resources already absent, keeps ordinary service classes, and sees all six Job-created Secrets. No workload waits on an unrun writer.

`hook-succeeded` is safe for the `-13` class: cleanup begins only after every pre-hook finishes, with Jobs removed before prerequisites. Current one-class-per-Job definitions also match the three service-class Secret names and paths by inspection.

Tests/rendering run: none. `node_modules` absent. Claimed `583/583` and declared static RED remain unverified here.
tokens used
205,566
## Verdict

changes-required
