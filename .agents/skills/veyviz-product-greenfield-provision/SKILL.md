---
name: veyviz-product-greenfield-provision
description: Provision, resume, validate, or troubleshoot a clean Veyviz production cell in a new GCP project using only Terraform, Cloud Build, and Helm. Use for greenfield GCP setup, project migration, reproducible environment creation, operator secret intake, right-sizing, image build/sign/attest, staged Mongo and Runtime Config bootstrap, DNS handoff, deployment proof, rollback, or recurrence prevention.
---

## Required execution location

Server builds, unit/contract checks and server product acceptance run in Cloud Build and against veyviz-staging. The laptop is only cloud-command control and the connected-phone host. Do not create, run, restore or expand a Windows product-test harness or service stack, local owner/database recovery, or compiler/dependency bridge. Generic test requirements in skills do not authorize local execution. Historical local evidence proves only its original scope and is never an instruction to resume local testing.


# Veyviz Product Greenfield Provision

Provision from repository source of truth. Treat an existing healthy environment as comparison evidence, never as an installation prerequisite.

## Start Here

1. Resolve the current Git root and read:
   - `docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md`
   - `tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1`
   - `tools/deploy/validate-veyviz-product-greenfield-config.mjs`
   - `docs/product-readiness/rca-current-product-recurrence-audit.md`
2. Confirm the requested project has a committed deployment profile. For the current lane, the fixed target is:
   - project `veyviz-product`
   - region `asia-south1`
   - cluster `veyviz-product-gke-asia-south1`
   - namespace/release `veyviz-product`
   - backend `deploy/terraform/envs/prod/backend-veyviz-product.hcl`
   - tfvars `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json`
   - Helm profile `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml`
3. If the target differs, first add and test a committed backend, tfvars, Helm profile, validator, and orchestrator target. Do not override fixed identifiers at the command line or patch live resources.
4. Check branch cleanliness, pushed source ancestry, active `gcloud` account/project, required tools, billing, quota, organization policy, and private input presence. Never print private input.
5. Run focused static gates before cloud mutation:

```powershell
node tools/deploy/validate-veyviz-product-greenfield-config.mjs
node tools/deploy/check-greenfield-node-capacity.mjs --summary
node --test tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs `
  tools/deploy/validate-veyviz-product-greenfield-config.test.mjs `
  tools/deploy/check-greenfield-node-capacity.test.mjs
```

Stop if any gate fails. Fix repository source and rerun; do not compensate with `kubectl`, console edits, ad hoc `gcloud` mutations, local image builds, or manual Secret Manager changes.

## Enforce Mutation Ownership

- Terraform owns GCP APIs, IAM, networking, GKE, Artifact Registry, buckets, databases, Redis, Secret Manager metadata/versions, KMS, edge addresses, and managed certificates.
- Cloud Build owns all first-party builds, approved support-image mirrors, SBOMs, signatures, attestations, and verification evidence.
- Helm owns all Kubernetes runtime objects, staged bootstrap jobs, releases, upgrades, and rollbacks.
- `gcloud` may authenticate, submit Cloud Build, obtain credentials, and perform read-only inspection as driven by the orchestrator. It must not become an alternate provisioning path.
- `kubectl` is read-only proof only. Never use `apply`, `edit`, `patch`, `delete`, `scale`, or direct Secret/ConfigMap mutation.

Read [operator-contract.md](references/operator-contract.md) before collecting secrets or handing off DNS.

## Use One Run Identity

Create one safe `RunId` and one plan store outside Git. Reuse both for every phase and resume.

```powershell
$runId = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$privateConfig = 'C:\Users\rahul\.codex\secrets\veyviz-product-runtime-secret-overrides.json'
$planStore = Join-Path $env:LOCALAPPDATA "Veyviz\release-plans\$runId"
$runner = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'

powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase All -RunId $runId -PlanStorePath $planStore `
  -PrivateConfigPath $privateConfig -DryRun
```

Do not use `-Execute -Phase All`. Terraform phases require exact saved-plan approval.

## Execute The Phase Train

### 1. Bootstrap State

Plan first:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase BootstrapState -TerraformAction Plan -RunId $runId `
  -PlanStorePath $planStore -Execute
```

Review the redacted plan and approval digest. Apply only that saved plan:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase BootstrapState -TerraformAction ApplyApprovedPlan `
  -ApprovedPlanDigest 'sha256:<reviewed-digest>' -RunId $runId `
  -PlanStorePath $planStore -Execute
```

Preserve the local bootstrap state and remote state bucket. Never use deletion as rollback.

### 2. Foundation

Run the same plan/review/apply sequence with `-Phase Foundation` and always pass `-PrivateConfigPath $privateConfig`. The apply must use the identical source commit, config digest, saved plan, and plan digest.

Reject plans that replace operator-owned provider versions unexpectedly, weaken IAM, expose databases, remove deletion protection, create unmanaged resources, or diverge from the committed profile.

### 3. Builds And Supply Chain

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase Builds -RunId $runId -PlanStorePath $planStore -Execute
```

Require all of the following before Runtime:

- source commit is pushed and matches the run manifest;
- dedicated Terraform output supplies the release service account;
- source staging is exactly the Terraform-owned Cloud Build bucket, never an ambient default bucket;
- first-party and approved support builds succeed;
- support images are mirrored or pinned by upstream digest;
- every release image resolves to `repository@sha256:digest`;
- KMS signature, CycloneDX SBOM, provenance attestation, and verification evidence succeed.

Do not hand-edit the digest overlay. Regenerate it from Cloud Build evidence.

### 4. Runtime

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase Runtime -RunId $runId -PlanStorePath $planStore `
  -PrivateConfigPath $privateConfig -Execute
```

Runtime must follow this sequence:

1. Read only non-sensitive Terraform runtime outputs.
2. Generate Terraform, digest, and Tailscale Helm overlays.
3. Install/upgrade the vendored Tailscale operator with digest pins.
4. Lint and render the product chart without retaining generated PKI manifests.
5. On a clean release, install Mongo in `auth.phase=bootstrap` and NetworkPolicy `closed`.
6. Allow only Mongo bootstrap/reconciliation jobs and the exact IAM bootstrap dependency.
7. Create users, databases, indexes, and service-owned URIs idempotently.
8. Upgrade to `auth.phase=enforced` and NetworkPolicy `clients`.
9. Run authority proof and wait for all Helm jobs and workloads.
10. Bootstrap Runtime Config generation zero with ACL, processor-camera, and transcoder-camera targets; migrate legacy ACL-only generation one idempotently.

Never return an enforced release to unauthenticated bootstrap. Never make missing clean collections fatal. Never let retained ConfigMaps or historical topology hide an empty-state defect.

Read [clean-install-gates.md](references/clean-install-gates.md) and run every applicable empty-state gate before accepting Runtime.

### 5. Edge

Plan/review/apply `-Phase Edge` exactly like Foundation, with the same private config. Require Helm-owned standalone NEGs to exist first. Keep DNS unchanged if Edge fails.

### 6. DNS And Certificates

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase Dns -RunId $runId -Execute
```

Give the generated `dns-handoff.json` to the DNS operator. The expected records are `A` records for `hub.veyviz.com` and `hubingest.veyviz.com`, TTL 300, using Terraform outputs. Do not infer or reuse old IPs.

After the operator confirms DNS:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase Certificates -RunId $runId -Execute
```

Do not route production traffic until both managed certificates are `ACTIVE` and hostname health checks pass.

## Prove Empty-State Product Truth

Deployment success is not product acceptance. Prove from fresh state:

- Mongo services start when collections/databases do not yet exist, create required indexes, and reject cross-service authority.
- Runtime Config creates all expected ConfigMaps/keys without retained prior state; generation/status records success or sanitized failure and retries.
- MQTT bridge receives exact tenant-scoped read ACLs and no unintended writes.
- Keycloak bootstraps intended tenants/users and workspace discovery without historical realms.
- GCS media buckets are private; browser reads use authenticated Product proxy routes.
- provider delivery, ingest, recording, watchlist, analytics, Ledger, reports, and tenant-negative paths use current data.
- Tailscale tags, machine ingress, and service-client identities are scoped and active.
- one-node capacity fits the rendered minimum with system and rollout headroom; HPA grows progressively up to the configured maximum.
- backup/readback, rollback, observability, and secret-redaction gates pass.

Use mock data only where explicitly allowed. Label mock proof; never promote it to live provider, restore, or customer-data proof.

## Recover Safely

- Resume only the failed phase with the same `RunId` when its source/config artifacts remain valid.
- Use a new `RunId` after source or configuration changes, or after a failed build that requires code changes.
- Never overwrite an approval candidate plan.
- For Helm failure, rely on atomic rollback. If manual Helm rollback is required, validate the target revision, use Helm only, wait for convergence, and rerun product proof.
- For Edge failure, leave DNS unchanged and rerun reviewed Terraform phases.
- For DNS/certificate failure, reconcile outputs and external records; do not patch certificates or ingress.

Read [proof-and-recovery.md](references/proof-and-recovery.md) for required evidence and stop conditions.

## Prevent Recurrence

For every defect found during provisioning:

1. Explain why a populated prior environment masked it.
2. Add a focused clean-state regression before changing deployment source.
3. Fix the owning Terraform, Cloud Build, Helm, or application source.
4. Prove install, upgrade, and rollback ownership where relevant.
5. Update the canonical RCA with symptom, root cause, impact, repair, prevention, and deployed proof.
6. Re-run only affected focused gates, then the final wide release gates once all lanes converge.

Never close a recurrence from source tests or healthy pods alone. Require the deployed digest, owner API, human UI readback where applicable, and tenant isolation.
