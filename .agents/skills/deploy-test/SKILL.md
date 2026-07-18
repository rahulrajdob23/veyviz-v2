---
name: deploy-test
description: Deploy, release, roll out, smoke-test, or validate Veyviz on the local VM profile or the current approved GKE production environment, including native mobile artifact delivery. Use for any request to deploy, ship, release, smoke-test a rollout, or prove production behavior.
---

# Deploy And Prove Veyviz

Use the repository's current deployment authority and the Veyviz runtime-proof
skill. Do not rely on an environment remembered from an older task.

## Read First

1. Read root `AGENTS.md`, `context/PROJECT.md`, `context/CURRENT_TASK.md`,
   `context/RUNBOOK.md`, and `context/DECISIONS.md`.
2. Read and follow the installed
   `veyviz-product-integration:veyviz-product-runtime-proof` wrapper and its
   canonical repository skill. For multi-domain changes, also use the Veyviz
   integration orchestrator.
3. Read the current hard-gate artifact and applicable RCA. Treat old revisions
   and PASS records as historical only.
4. If stable instructions disagree, stop before mutation and resolve the
   target from the current project/runbook/decision sources. Update stale
   guidance in the same reviewed change.

## Classify The Delivery Surface

- Native-only mobile code does not deploy to GKE. Build and prove the Android
  or iOS artifact through the repository's signing/EAS/store workflow; never
  claim a Helm rollout delivered native UI bytes.
- Backend or web changes deploy as affected first-party images plus a
  digest-pinned Helm rollout.
- Cloud resources, IAM, networking, Secret Manager references, or Terraform
  inputs require a reviewed Terraform plan and an approved apply.
- Image-only rollouts still require Terraform init/validate/plan to prove that
  no infrastructure apply is needed.

## Current Production Target

- Project: `veyviz-product`
- Region: `asia-south1`
- Cluster: `veyviz-product-gke-asia-south1`
- Namespace and Helm release: `veyviz-product`
- Terraform backend: `deploy/terraform/envs/prod/backend-veyviz-product.hcl`
- Terraform inputs:
  `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json`
- Helm values:
  `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml`
- Registry: `asia-south1-docker.pkg.dev/veyviz-product/veyviz`

Reject `vevyiz-tenants`, `surveillance-demo-490508`, and `veyviz-phase-3` as
rollout targets unless the current project decision explicitly changes first.

## Production Workflow

1. Confirm the exact branch and pushed commit. Require no tracked or staged
   changes. Review unrelated untracked files and ensure `.gcloudignore`
   excludes them; never delete or silently include user assets.
2. Inventory changed paths since the deployed source and map them to the
   smallest complete service set. Record actor, expected outcome, wrong-tenant
   behavior, rollback condition, current Helm revision, and current digests.
3. Run focused tests/builds, configuration validation, `git diff --check`, and
   scoped secret/signed-URL scans.
4. Build only affected images with their repository
   `cloudbuild.<service>.yaml` files. Pass the production registry, immutable
   source tag, release service account, source revision, and configuration
   digest explicitly where supported. Record Cloud Build IDs and Artifact
   Registry digests. Never build or push production images locally.
5. Initialize and validate Terraform against the production backend and input
   file. Save and review the plan outside Git. Apply only when the reviewed
   plan contains an authorized infrastructure change.
6. Generate a values overlay containing only the new image digests and any
   reviewed runtime configuration. Run Helm lint, template, and server dry-run.
7. Run atomic, waited Helm upgrade/install with the explicit release,
   namespace, base values, production values, runtime overlays, and digest
   overlay. Do not use direct Kubernetes mutation.
8. Wait for convergence and verify the deployed digests, dependency contract,
   affected API/UI behavior, tenant-negative behavior, and cleanup/rollback
   behavior.
9. Run the required wider checks:
   - `node tools/quality/runtime-slo-security-check.mjs`
   - `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium`
   - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium`
10. Update the current hard-gate evidence with separate `source-fixed`,
    `test-proven`, `deployed`, `runtime-proven`, and `UI/API-proven` states.

Use `tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1` for full staged
environment work. For an established image-only release, keep the same Cloud
Build, Terraform validation, digest overlay, and Helm rules while limiting the
build set to affected services.

## Guardrails

- Production mutations use Cloud Build, Terraform, and Helm only.
- Never use VM transfer, Docker Compose, local image push, `kubectl apply`,
  `edit`, `patch`, or `delete` for production.
- Do not mutate DNS, traffic, Secret Manager payloads, databases, backups, or
  restore state unless the user explicitly authorizes that separate action.
- Do not print credentials, tokens, Redis URLs, signed URLs, private keys, or
  provider payloads. Use operator environment/private files outside Git.
- Helm success is deployment evidence, not business-function proof.
- If verification fails, preserve evidence, inspect convergence, and use the
  recorded prior revision/digests for rollback. Never conceal a partial
  rollout.

## Report

Report the target, source commit, services, build IDs/digests, Terraform plan
result, Helm revisions, URLs and tenant paths verified, test results, rollback
command, native artifact status, and residual blockers. Do not claim product
release `GO` while an applicable hard gate remains red.
