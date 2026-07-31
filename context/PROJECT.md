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
  - Application: `https://hub.veyviz.com`
  - Ingest: `https://hubingest.veyviz.com`

## Repo Guidance

- Stable cross-agent rules live in the generated root `AGENTS.md`.
- Human edits to shared rules belong in `AGENTS.human.md`, then flow into `AGENTS.md`.
- Changing task state belongs in `context/`, with long logs stored in `logs/` or `artifacts/` and referenced from `context/CURRENT_TASK.md`.

## Architecture

- Mobile App: the mobile-v2 redesign at `apps/mobile/src/redesign-v2/` (merged from `codex/mobile-brainstorm-v1` on 2026-07-31) is the product mobile app; it signs in through the in-app credential form brokered by the BFF API Gateway, with fingerprint unlock resuming a held session. The older v1 shell coexists at `apps/mobile/src/native/` (unmaintained), and `apps/mobile-next/` remains from the earlier candidate plan — its retirement is an open Product Owner decision (see DECISIONS.md MOBILE-002).
- Backend BFF: Validates scopes, limits payload visibility.
- Services: Watchlist outbox projection, recording relationship owner.
- Web: Select corrections restricted to WEB-001 through WEB-010.

## Milestones

| #   | Name                   | Scope                                                                              | Dependencies | Status      |
| --- | ---------------------- | ---------------------------------------------------------------------------------- | ------------ | ----------- |
| 1   | M1_Backend_Corrections | Backend BFF, owner service routes, Watchlist projection, delivery truth states     | none         | DONE        |
| 2   | M2_Web_Corrections     | Apply WEB-001 through WEB-010 in apps/web/                                         | none         | DONE        |
| 3   | M3_Native_Shell        | Create apps/mobile-next/ shell, OIDC/PKCE auth, tabs, shared Live coordinator      | M1           | DONE        |
| 4   | M4_Native_Features     | Native Alerts, Recordings, LNPR, Analytics, Camera Detail, Settings, Notifications | M3           | DONE        |
| 5   | M5_Integration_Staging | Combine M1-M4, tests, Galaxy F22 tests, staging deployment, TF/Helm plan           | M1, M2, M4   | DONE        |
| 6   | M6_Release             | Production rollout, APK signing, rollback rehearsal, release record                | M5           | IN_PROGRESS |

## Interface Contracts

### apps/mobile-next/ <-> API Gateway

- `mobile.v1.p0` schemas must be strictly additive.
- No raw GCS/CDN/MediaMTX URLs leaked.
- In-app credential sign-in posted only to `POST /api/mobile/v1/auth/login`; no system-browser handoff and no embedded WebView (see AUTH-001 in `context/DECISIONS.md`).
