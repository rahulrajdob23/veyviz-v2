# Project

## What This Repo Is

- `veyviz-hub` is a private monorepo for the Veyviz Hub product.
- The workspace uses `pnpm` and is organized under `apps/*`, `services/*`, and `libs/*`.
- Docker Compose is a local/legacy mirror for focused developer validation only.
- The active greenfield production deployment target is the `veyviz-product` GKE cluster, managed only through Cloud Build, Terraform, and Helm.

## Primary Operational Surfaces

- Local compose profile:
  - Env file: `.env.local.vm`
  - Compose file: `docker-compose.vm.yml`
  - Verification entry point: `pnpm run release:docker:verify`
- Production GKE profile:
  - Project: `veyviz-product`
  - Cluster: `veyviz-product-gke-asia-south1`
  - Namespace: `veyviz-product`
  - Terraform backend: `deploy/terraform/envs/prod/backend-veyviz-product.hcl`
  - Production values: `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml`
  - Application: `https://app.veyviz.com`
  - Ingest: `https://ingest.veyviz.com`

## Repo Guidance

- Stable cross-agent rules live in the generated root `AGENTS.md`.
- Human edits to shared rules belong in `AGENTS.human.md`, then flow into `AGENTS.md`.
- Changing task state belongs in `context/`, with long logs stored in `logs/` or `artifacts/` and referenced from `context/CURRENT_TASK.md`.
