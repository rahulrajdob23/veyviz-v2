# Runbook

## Operator Journeys

- Stand up the product in a GCP project:
  `docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md`.
- Add a customer tenant to an existing cell:
  `docs/operations/hosted-tenant-provisioning-handbook.md`.
- Both are indexed from `docs/README.md`. A cell must exist and pass its proof
  gates before its first tenant is provisioned.
- Find out what a rebuild would NOT recreate: `pnpm run gcp:drift:check` lists the
  APIs, project IAM bindings and service accounts that are live in
  `veyviz-staging` and declared by no Terraform resource. It reports, it never
  fails. What it finds, and what was fixed by hand, is written up in
  `docs/operations/out-of-band-infrastructure-record.md`.
  **It needs deploy access.** By default it reads the Terraform state with
  `terraform show -json` in `deploy/terraform/envs/prod`, so that root must already
  be initialised against the staging backend and the credential must be able to
  read `gs://veyviz-tfstate-veyviz-staging`. Without that, hand it snapshots —
  `--state state.json`, and `--live live.json` — which is also how it runs anywhere
  CI can reach.

## Local Validation

- Preferred local VM verification path:
  - `pnpm run release:docker:verify`
- Primary local end-to-end guide:
  - `docs/local-end-to-end-product-test-runbook.md`

## Deployment — `veyviz-staging`, the only environment

- Entry point: `tools/deploy/invoke-veyviz-staging-deploy.ps1` (pins the target; refuses
  `-EnvironmentName`). It wraps `invoke-veyviz-product-greenfield-deploy.ps1`, which is named that
  way for historical reasons only — **the name is not the target**.
- Backend: `deploy/terraform/envs/prod/backend-veyviz-staging.hcl` (the `envs/prod` directory name
  is also historical; the backend bucket is `veyviz-tfstate-veyviz-staging`).
- Inputs: `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json`.
- Runtime values: `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml`.
- Build affected first-party images with Cloud Build and capture Artifact Registry digests.
- **Source comes from the connected GitHub repository, not from this machine.** The wrapper
  defaults `-SourceRepositoryResource` to
  `projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2`
  and submits the provenance commit by SHA, so Google fetches the source itself and nothing is
  uploaded from the operator's network. `-UseGitArchiveSource` is the old local-tarball path and is
  now REFUSED alongside it - passing both throws rather than silently picking one.
- **Freeze the trunk for the duration of a deploy.** Any commit between the Builds and Runtime
  phases - a docs-only commit included - makes the RunId resume refuse, and the only ways out are a
  full rebuild under a new RunId or one of the two narrow `-Allow*OnlyResume` modes.
- **Cloud Build here is REGIONAL.** `gcloud builds describe <id>` without `--region=asia-south1`
  returns `NOT_FOUND` for a build that exists and succeeded. Ask the API, never the local log: a
  dead watcher and a dead build look identical in the log and are opposite facts.
- Validate/plan Terraform against the `veyviz-staging` backend and tfvars.
- Deploy the digest-pinned chart to namespace `veyviz-staging` with Helm.
- Do not use VM file transfer, Compose restart, local Docker push, or direct Kubernetes mutation.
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
