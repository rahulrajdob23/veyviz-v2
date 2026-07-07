# Phase 12N Terraform And Helm Drift Reconciliation

Status: `production-gate-proof`

Terraform and Helm are the durable source of truth for the QA pre-onboarding production-candidate. This phase now records applied convergence, not temporary runtime repair.

## Current Proof

- Helm release: `veyviz-qa`
- Helm namespace: `veyviz-qa`
- Helm revision: `67`
- Helm status: `deployed`
- SecretSync runtime: reconciled
- Terraform backend: `gs://veyviz-tfstate-veyviz-qa/preonboarding/premium-cell`
- Terraform workspace: `default`
- Terraform state resource count: `415`
- Final plan: `No changes. Your infrastructure matches the configuration.`
- Terraform plan actions: `0` creates, `0` updates, `0` replacements, `0` destroys
- Terraform dangerous/source-bug classifications: `0`
- Remaining 12N blockers: none

## Durable Fixes

- QA Terraform now keeps `manage_secret_material=false` so Terraform does not regenerate or rotate live secret/certificate material during drift convergence.
- QA Terraform now keeps `create_sql_users_with_external_passwords=true` so the `device-identity` and `policy-audit` SQL users remain source-owned instead of being planned for deletion.
- The `device-identity` and `policy-audit` SQL users use Terraform provider write-only password fields. Secret values come from Secret Manager at execution time and are not committed.
- The Secret Manager-backed write-only DB-user runner is `tools/deploy/run-terraform-veyviz-qa-secret-env.ps1`.
- The final redacted plan summary is `artifacts/deploy/terraform-plan-summary-veyviz-qa-final.json`.
- The strict mTLS ingest TrustConfig uses the live public service-client CA certificate as source-backed public trust-anchor material. No private key is committed.
- The live GKE subnet secondary range and deletion protection are source-reconciled.
- The QA `n4-standard-4` node pool uses `hyperdisk-balanced`, which is valid for that machine family.
- The global ingest edge metadata is source-aligned to avoid destructive replacement of the working `veyviz-qa-*` public mTLS edge resources.

## Reproducible Commands

Initialize and validate the current QA backend:

```powershell
terraform -chdir=deploy/terraform/envs/prod fmt -check
cmd /c "cd /d deploy\terraform\envs\prod && terraform init -backend-config=backend-veyviz-qa.hcl -input=false -no-color"
cmd /c "cd /d deploy\terraform\envs\prod && terraform validate -no-color"
```

Run the final no-drift plan without printing or committing secret values:

```powershell
powershell -ExecutionPolicy Bypass -File tools/deploy/run-terraform-veyviz-qa-secret-env.ps1 --% plan -detailed-exitcode -var-file=../../../config/tenants/veyviz-qa.premium-cell.tfvars.json -no-color
```

Validate the redacted evidence:

```powershell
node tools/deploy/terraform-import-map-veyviz-qa.mjs
node tools/deploy/terraform-plan-classify-veyviz-qa.mjs artifacts/deploy/terraform-plan-summary-veyviz-qa-final.json
node --test tools/architecture/check-phase-12n-terraform-helm-drift-reconciliation.test.mjs
node tools/architecture/check-phase-12n-terraform-helm-drift-reconciliation.mjs
```

## Safety Notes

- Do not run `terraform show -json` on saved plans created with write-only password env vars; plan JSON can expose variable values. Use the no-saved-plan command above and the redacted summary artifact.
- Do not commit Terraform binary plans, raw plan JSON, cert private keys, tokens, cookies, storage states, or Secret Manager payloads.
- `productionReady=false` and `productArchitectureReworkFullyComplete=false` remain correct until 12M and 12Z pass.
