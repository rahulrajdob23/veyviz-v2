# Runbook

## Operator Journeys

- Stand up the product in a GCP project:
  `docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md`.
- Add a customer tenant to an existing cell:
  `docs/operations/hosted-tenant-provisioning-handbook.md`.
- Both are indexed from `docs/README.md`. A cell must exist and pass its proof
  gates before its first tenant is provisioned.

## Local Validation

- Preferred local VM verification path:
  - `pnpm run release:docker:verify`
- Primary local end-to-end guide:
  - `docs/local-end-to-end-product-test-runbook.md`

## Production Deployment

- Active greenfield target: `veyviz-product`; use
  `docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md` and
  `tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1`.
- Backend: `deploy/terraform/envs/prod/backend-veyviz-product.hcl`.
- Inputs: `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json`.
- Runtime values: `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml`.
- Build affected first-party images with Cloud Build and capture Artifact Registry digests.
- Validate/plan Terraform against the dedicated `veyviz-product` backend and tfvars.
- Deploy the digest-pinned chart to namespace `veyviz-product` with Helm.
- Do not use VM file transfer, Compose restart, local Docker push, or direct Kubernetes mutation for production.
- Live verification:
  - `node tools/quality/runtime-slo-security-check.mjs`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium`

## Shared Rules Maintenance

- Edit `AGENTS.human.md` for stable shared rules.
- Copy `AGENTS.human.md` to `AGENTS.md`.
- Ensure the generated-file banner remains at the top of `AGENTS.md`.
- Move aside any existing `AGENTS.original.md`.
- Run `caveman-compress` from an external Caveman checkout against the repo-root `AGENTS.md`.
- Review the generated file before committing.

## Repo Caveman Auto-Start

- This repo enables Caveman auto-start for Codex through committed `.codex/config.toml` and `.codex/hooks.json`.
- The default behavior in this repo is therefore more terse Codex responses on session start and resume.
- Remove the repo-local Caveman hook files if you need to revert to normal Codex behavior.
- Windows caveat: Caveman documents Codex hooks as currently disabled on Windows, so use `$caveman` manually there if auto-start does not fire.
