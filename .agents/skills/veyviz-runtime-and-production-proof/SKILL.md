---
name: veyviz-runtime-and-production-proof
description: Build, deploy, validate, or close a Veyviz production change through Cloud Build, Terraform, Helm, Kubernetes, browser/API proof, backup/restore, rollback, and current GO or NO_GO evidence. Use for any change that must reach or be verified in the Veyviz runtime.
---

## Required execution location

Server builds, unit/contract checks and server product acceptance run in Cloud Build and against veyviz-staging. The laptop is only cloud-command control and the connected-phone host. Do not create, run, restore or expand a Windows product-test harness or service stack, local owner/database recovery, or compiler/dependency bridge. Generic test requirements in skills do not authorize local execution. Historical local evidence proves only its original scope and is never an instruction to resume local testing.


# Veyviz Runtime And Production Proof

Deploy reproducible changes and prove the product behavior they intend to change.

## Deployment Rules

- Build application images through Cloud Build only.
- Pin deployed Helm images by digest.
- Use Terraform for cloud resources and permissions; use Helm for runtime manifests.
- Do not use `kubectl apply`, `edit`, `patch`, `delete`, direct database mutation, local production image push, or manual Secret Manager mutation.
- Treat a Helm success as rollout evidence, not business-function proof.

## Workflow

1. Run focused tests, configuration validation, JSON parse, diff check, and scoped secret/signed-URL scan.
2. Build images, record Cloud Build IDs/digests, update approved values, then render/lint Helm.
3. Run Terraform validate/plan. Apply only the approved clean plan.
4. Run digest-pinned Helm rollout with rollback-on-failure and wait for convergence.
5. Verify affected image, secret mount/identity contract, dependency connectivity, API response, and browser flow.
6. Run wider regression only after focused lanes have merged and deployed.
7. Record rollback command, current revision, evidence, and unresolved blockers.

## Proof Standard

Use `source-fixed`, `test-proven`, `deployed`, `runtime-proven`, and `UI/API-proven` as separate states. Final claims require all applicable states plus tenant-negative, security, provider, backup/restore, and rollback evidence. Update the current hard-gate artifact; keep older artifacts historical.
