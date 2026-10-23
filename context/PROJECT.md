> EXECUTION RULE: Server builds, unit/contract checks and server product acceptance run in Cloud Build and against veyviz-staging. The laptop is only cloud-command control and the connected-phone host. Do not create, run, restore or expand a Windows product-test harness or service stack, local owner/database recovery, or compiler/dependency bridge. Generic test requirements in skills do not authorize local execution. Historical local evidence proves only its original scope and is never an instruction to resume local testing.

# Project

## What This Repo Is

- `veyviz-hub` is a private monorepo for the Veyviz Hub product.
- The workspace uses `pnpm` and is organized under `apps/*`, `services/*`, and `libs/*`.
- **THE ONLY DEPLOYMENT TARGET IS `veyviz-staging`. THERE IS NO PRODUCTION.** Corrected 2026-08-09
  on the owner's direct instruction, after the previous wording here repeatedly caused agents to
  frame work around production and waste the owner's time. The previous wording was: _"The active
  greenfield production deployment target is the `veyviz-product` GKE cluster."_
- `veyviz-product` is a **config file that has never been deployed to anything.** No cluster, no
  service, no data. The operator credential in use (`staging-admin-55@veyviz-staging`) cannot even
  list that project — `gcloud container clusters list --project veyviz-product` returns **403**.
  **Never call it live, production, or an environment.** It is an unbuilt configuration.
- Mention `veyviz-product` **only** when a change to a genuinely shared file
  (`deploy/terraform/modules/gke-foundation`, `deploy/helm/veyviz-hub/templates/**`) would alter its
  rendered output — and then say exactly that, not "production".
- The deploy script is called `invoke-veyviz-product-greenfield-deploy.ps1` for historical reasons.
  **The name is not the target.** It deploys whatever `-EnvironmentName` says, which is
  `veyviz-staging`.
- Deployment is through Cloud Build, Terraform and Helm only.

## Primary Operational Surfaces

- Staging GKE profile — **the only deployment target**:
  - Project: `veyviz-staging`
  - Cluster: `veyviz-staging-gke-asia-south1`
  - Namespace: `veyviz-staging`
  - Terraform inputs: `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json`
  - Helm values: `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml`
  - Application: `https://staging.veyviz.com`
  - Ingest: `https://ingest-staging.veyviz.com`
  - Deploy entry point: `tools/deploy/invoke-veyviz-staging-deploy.ps1`

## Repo Guidance

- Stable cross-agent rules live in the generated root `AGENTS.md`.
- Human edits to shared rules belong in `AGENTS.human.md`, then flow into `AGENTS.md`.
- Changing task state belongs in `context/`, with long logs stored in `logs/` or `artifacts/` and referenced from `context/CURRENT_TASK.md`.

## Architecture

- Mobile App: the mobile-v2 redesign at `apps/mobile/src/redesign-v2/` is the only mobile interface; it signs in through the in-app credential form brokered by the BFF API Gateway, with fingerprint unlock resuming a held session. The v1 shell and `apps/mobile-next/` were deleted on 2026-07-31 (DECISIONS.md MOBILE-003). `apps/mobile/src/native/` still holds the four native video surfaces v2 plays every stream through — do not delete that folder.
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
| 6   | M6_Release             | Staging rollout, APK signing, rollback rehearsal, release record                   | M5           | IN_PROGRESS |

## Interface Contracts

### apps/mobile/ <-> API Gateway

- `mobile.v1.p0` schemas must be strictly additive.
- No raw GCS/CDN/MediaMTX URLs leaked.
- In-app credential sign-in posted only to `POST /api/mobile/v1/auth/login`; no system-browser handoff and no embedded WebView (see AUTH-001 in `context/DECISIONS.md`).
