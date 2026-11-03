> CURRENT AUTHORITY. Use the authorized staging operation through `tools/deploy/invoke-veyviz-staging-deploy.ps1`. Apply the current programme direction in `docs/veyviz-packs/controls/RUN.md` and `ACCEPTANCE.md`. Reuse qualified inputs and affected images.

> AUTHORITY. Latest explicit user directions govern this runbook, skills, handoffs and archived queues. Complete the 28 named packs and their required product flows. Run independent implementation and feature checks during release waits. Keep historical acceptance registers as reference.
>
> EXECUTION LOCATION: Server builds and unit/contract checks run in Cloud Build. Perform visible product journeys directly in a real browser against veyviz-staging. Use Cloud Build only for required controlled machine, load or private-state checks. The laptop is cloud-command control, the direct staging browser and the connected-phone host; never a local product/service/database test stack.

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

## Cloud and staging validation

Use a real browser on staging for sign-in, navigation, forms, filters, playback and report/PDF journeys. Reuse existing controlled checks for requirements that need machine certificates, sustained concurrent traffic or independent private owner state. Apply root AGENTS for controller preparation and Cloud application checks. Each rollout runs focused feature and affected-interface checks. Final Z1 runs the full-product campaign after the required features deploy. An execution window must be currently authorized.

## Deployment — `veyviz-staging`, the only environment

**Historical release 149 incident and baseline-specific checks:**
[`docs/operations/handover-20261010-staging/RELEASE-149-INCIDENT-AND-NEXT-RELEASE-RULES.md`](../docs/operations/handover-20261010-staging/RELEASE-149-INCIDENT-AND-NEXT-RELEASE-RULES.md).

- Current release path uses the authorized operation through `tools/deploy/invoke-veyviz-staging-deploy.ps1`, with its qualified Cloud Build and digest-pinned Helm inputs. Use the documented flags for the selected operation.
- Backend: `deploy/terraform/envs/prod/backend-veyviz-staging.hcl` (the `envs/prod` directory name
  is also historical; the backend bucket is `veyviz-tfstate-veyviz-staging`).
- Inputs: `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json`.
- Runtime values: `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml`.
- Reuse qualified images, source archives and valid evidence. Build only demonstrated changed first-party inputs in Cloud Build; bind source/configuration and successful qualification to actual Artifact Registry digests.
- Review the exact final submission command and configuration together before submitting. Preserve substitutions consumed through provider metadata as well as direct interpolation, including `_SOURCE_REVISION`; bind step environment values to the same settings. An explicit configuration storage source requires `gcloud builds submit --no-source`. Do not repair one error by deleting a later step's required input.
- Match the validator to the actual deployed baseline and selected image/schema delta. Preserve the complete rendered manifest/hook multiset, multiplicities, settings, secrets and inventory outside that reviewed change. Qualify the precise guard change needed when the operation differs from a historical first installation.
- Pin the application's source/archive and release executor separately. Keep the admitted executor checkout fixed during its operation. Other workers may continue in disjoint source worktrees. Reuse identical tested inputs through the existing admission rules and validate fresh runtime authority separately.
- Cloud Build location belongs to each actual job receipt. Use its recorded ID/location and provider status. Select the configured location for a new operation explicitly.
- Preserve existing Terraform qualification/apply evidence when its inputs are unchanged. Run a new plan only for changed infrastructure inputs or a demonstrated required validation; apply only an explicitly authorized exact change. Do not introduce speculative infrastructure work.
- Deploy the digest-pinned chart with the original Helm flow to namespace/release `veyviz-staging`. Preserve its **30-minute Helm timeout**, waited convergence and rollback behavior; keep the Cloud job timeout long enough to contain it. Do not shorten or add conflicting deadlines.
- Preserve rollback source, image digests, chart, full settings, hooks and prior release revision. After convergence verify actual running image digests, including both Gateway aliases and the Reports printer where affected.
- Do not use VM file transfer, Compose restart, local Docker push, or direct Kubernetes mutation.
- Runtime and API verification:
  - `node tools/quality/runtime-slo-security-check.mjs`
- Browser journeys are performed directly against `https://staging.veyviz.com` in the real browser, not through Cloud Build. Keep server build/unit/contract checks in Cloud Build and use Cloud only for machine, load, or private checks required by the specific feature.

## Product behavior and current acceptance

- The coordinator records the sole release/effect owner and any bounded source-check submission lease in CURRENT_TASK.md. Root owns the coverage ledger. Preserve immutable logs, source, receipts and historical scopes; never duplicate a submission or overlap runtime operations.
- Use the direct staging browser for real sign-in, navigation, forms, filters, playback, and PDF checks.
- Assign work by pack and bounded product flow under RUN.md. Begin isolated implementation against a frozen interface and require matching deployed dependencies for its integration proof. Reserve exact source/effect/browser resources and continue independent work during waits.
- Whole-pack acceptance requires the specified flows and variants, actual deployed version, authorized user or machine identity, negative cases and independent saved-state proof. Track intermediate source/test/deployment results separately.
- Apply the selected site consistently across Dashboard, Drawings, Alerts, Live, Recordings, Watchlist matches, Forensics and Analytics. Verify navigation, reload/new-tab behavior and role/tenant denial; avoid duplicate contradictory site controls. Do not invent site ownership for tenant-wide Watchlist person metadata.
- Site deletion means archive: stop new camera/rule activity, handle in-flight requests and retain recordings, alerts, investigations and reports under existing retention. Permanent purge is a separate explicit action.
- External AI uses MQTT notice-and-fetch with authenticated service-client HTTPS intake/fetch. Keep callbacks/webhooks as a configuration-selected cloud fallback. Preserve machine/user identity separation and certificates.
- Generate reports from realistic controlled application inputs. Validate company/site/product identity, facts, headings, meaning, styling, fonts, legibility, repetition and every PDF page. The owner fetches information before printing; the printer receives prepared content and has only its required access. Required security checks complement the product PDF journey.
- Establish the generation-rate limit's actual source and purpose; measure the complete required ingestion-to-user path and choose standard query/index improvements from observed evidence. Do not bypass persistence, truncate required history or claim a partial query improvement as full performance completion.
- Use model, reasoning and loop-breaker routing from `docs/veyviz-packs/controls/RUN.md`. Reuse completed work and apply the configurable-foundation correction in `docs/veyviz-packs/controls/ACCEPTANCE.md`. Common mobile work follows its actual server checkpoint, specialist native flows follow their feature, and final Z1 covers all required packs.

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
