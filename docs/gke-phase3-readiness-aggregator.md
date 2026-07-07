# GKE Phase 3 Readiness Aggregator

This Lane 8 gate is non-mutating.

No image push, SBOM upload, provenance upload, signing action, digest capture, GKE cluster creation, Workload Identity binding, Secret Manager write, Cloud SQL action, MongoDB action, Redis action, GCS bucket action, DNS change, Terraform action, Kubernetes apply, platform-core deployment, media proof execution, backup restore, rollback, pilot deployment, or production cutover is performed by this lane.

The validator emits a single PASS/BLOCKED summary:

```powershell
node tools/gke/validate-phase3-readiness.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
```

`--mode execute` is refused in this lane.

## Purpose

Lane 8 aggregates the safe Phase 3 proof created so far and answers one question: are we ready to request a future real execute lane?

The expected answer with placeholder inputs is `BLOCKED`: the local non-mutating checks can pass, but real execution remains blocked until operator-owned inputs and evidence exist outside Git.

## Required Local Gates

The validator checks required documents and scripts, then runs these non-mutating commands:

- `node tools/k8s/validate-all-kustomize.mjs`
- `node tools/k8s/validate-service-pack-catalog.mjs`
- `node tools/k8s/validate-image-inventory.mjs`
- `node tools/k8s/validate-image-build-readiness.mjs`
- `node tools/k8s/validate-image-release-policy.mjs`
- `node tools/k8s/validate-external-image-policy.mjs`
- `node tools/k8s/validate-vm-helper-elimination.mjs`
- `node tools/gke/validate-operator-inputs.mjs <operator-inputs.yaml> --mode plan`
- `node tools/gke/generate-image-publish-commands.mjs <operator-inputs.yaml> --mode plan`
- `node tools/gke/generate-gke-bootstrap-commands.mjs <operator-inputs.yaml> --mode plan`
- `node tools/gke/generate-wif-secret-manager-commands.mjs <operator-inputs.yaml> --mode plan`
- `node tools/gke/generate-data-plane-commands.mjs <operator-inputs.yaml> --mode plan`

Any missing required document/script or failed non-mutating command makes the validator fail.

`validate-vm-helper-elimination` also verifies that `integration-dispatcher` is owned by a ServicePack. The current GKE owner is the optional `integrations` ServicePack, not `platform-core`, so tenants without integrations do not get webhook dispatch runtime by default.

## BLOCKED Execute-Lane Gates

The validator reports these as blocked until operator inputs and evidence exist:

- real image push
- real SBOM/provenance/signing
- immutable digest capture
- external image mirror/approval/digest evidence
- real GKE bootstrap
- real WIF/Secret Manager execution
- real data-plane provisioning
- platform-core live deployment
- live media proof execution
- backup/restore verification
- rollback rehearsal
- pilot deployment

## SKIPPED In Plan Mode

The validator marks these as skipped:

- execute mode
- cloud mutation commands
- real image push
- live deployment and media proof
- operator evidence attachment

## Output Contract

The first line is one of:

```text
PASS phase 3 readiness
BLOCKED phase 3 readiness
FAIL phase 3 readiness validation
```

`PASS` means every checked item passed and no blockers were present. The current placeholder profile should not produce this state.

`BLOCKED` means all local plan-mode checks passed, but real execute-lane evidence is still missing.

`FAIL` means a required document, required script, operator input file, or local non-mutating validation command failed.

Every result includes checked, skipped, and blocked counts.

## Guardrails

- Generated command-plan text is not authorization to execute.
- Real project IDs, registry hosts, credentials, service-account keys/emails, private keys, DNS names, bucket names, database URLs, Redis URLs, Mongo URLs, Secret Manager paths/values, and secret values must remain outside Git.
- Redis remains transient/cache/stream only.
- Mongo/Postgres/GCS and approved backup systems remain the durable authorities for restore evidence.
- Production, tenant cutover, and enterprise-ready claims remain blocked until later execute lanes produce live evidence.

## Validation

Run:

```powershell
node tools/gke/validate-phase3-readiness.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node --test tools/gke/validate-phase3-readiness.test.mjs
node tools/k8s/validate-all-kustomize.mjs
node tools/k8s/validate-service-pack-catalog.mjs
node tools/k8s/validate-image-inventory.mjs
node tools/k8s/validate-image-build-readiness.mjs
node tools/k8s/validate-image-release-policy.mjs
node tools/k8s/validate-external-image-policy.mjs
node tools/k8s/validate-vm-helper-elimination.mjs
node tools/gke/validate-operator-inputs.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
git diff --check
```

Then scan changed files for real project IDs, registry hosts, credentials, service-account keys/emails, private keys, DNS names, bucket names, database URLs, Redis URLs, Mongo URLs, Secret Manager paths/values, and secret values.
