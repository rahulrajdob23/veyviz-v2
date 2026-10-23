> CURRENT AUTHORITY (2026-10-14): Latest human AGENTS and execution handoff require tools/deploy/invoke-veyviz-staging-deploy.ps1 for live rollouts. Older prohibition on that script below is superseded. Cloud Build/Terraform/Helm only; reuse qualified evidence and affected images.

> AUTHORITY: Latest explicit user directions take precedence over this runbook, skills, old handoffs and archived task queues. Current priorities are the existing 17 implementation packets, all 133 actual staging acceptance families, and full application-path performance. Run independent acceptance during necessary builds/releases. Historical notes and expired windows are not executable instructions.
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

Use a real browser on staging for sign-in, navigation, forms, filters, playback and report/PDF journeys. Reuse existing controlled checks for requirements that need machine certificates, sustained concurrent traffic or independent private owner state. Do not introduce Cloud browser jobs or repair a retired test harness. A bounded sample of historical journeys is a regression signal, not completion of the historical111. Prioritize the 22 open families and freshly verify all111 without waiting for unrelated prerequisites. Only a new explicit user message can establish a new execution window; expired windows do not renew themselves.

## Deployment — `veyviz-staging`, the only environment

**Release 149 incident and next-release checks:**
[`docs/operations/handover-20261010-staging/RELEASE-149-INCIDENT-AND-NEXT-RELEASE-RULES.md`](../docs/operations/handover-20261010-staging/RELEASE-149-INCIDENT-AND-NEXT-RELEASE-RULES.md).

- Current release path: reuse the previously successful Cloud Build → digest-pinned Helm flow and its original scripts. Do not use, improve or replace the newly expanded deployment controller, including `tools/deploy/invoke-veyviz-staging-deploy.ps1`, for this programme. The script's existence is not an instruction to invoke it.
- Backend: `deploy/terraform/envs/prod/backend-veyviz-staging.hcl` (the `envs/prod` directory name
  is also historical; the backend bucket is `veyviz-tfstate-veyviz-staging`).
- Inputs: `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json`.
- Runtime values: `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml`.
- Reuse qualified images, source archives and valid evidence. Build only demonstrated changed first-party inputs in Cloud Build; bind source/configuration and successful qualification to actual Artifact Registry digests.
- Review the exact final submission command and configuration together before submitting. Preserve substitutions consumed through provider metadata as well as direct interpolation, including `_SOURCE_REVISION`; bind step environment values to the same settings. An explicit configuration storage source requires `gcloud builds submit --no-source`. Do not repair one error by deleting a later step's required input.
- Match the reused validator to the actual deployed baseline. The original revision148→149 validator requires first-time additions absent beforehand and cannot validate an image-only update from149 unchanged. For the current image-only update, retain the original flow and require the complete rendered manifest/hook document multiset, duplicate multiplicities, settings, secrets and inventory to equal the actual149 baseline after normalizing only the three reviewed image changes. Do not disable validation or repeat already installed changes.
- Use the original flow's pinned source archive or repository source with exact provenance. Do not impose the expanded controller's source-only, trunk-freeze, RunId or resume rules. A documentation change does not invalidate unchanged image inputs.
- Cloud Build location belongs to each actual build receipt. Current completion-release and focused build jobs use `--region=global`; historical jobs can use `asia-south1`. Describe the exact ID in its recorded location and use provider status, not a watcher log. The GKE cluster's region and the registry's region do not determine Cloud Build location.
- Preserve existing Terraform qualification/apply evidence when its inputs are unchanged. Run a new plan only for changed infrastructure inputs or a demonstrated required validation; apply only an explicitly authorized exact change. Do not introduce speculative infrastructure work.
- Deploy the digest-pinned chart with the original Helm flow to namespace/release `veyviz-staging`. Preserve its **30-minute Helm timeout**, waited convergence and rollback behavior; keep the Cloud job timeout long enough to contain it. Do not shorten or add conflicting deadlines.
- Preserve rollback source, image digests, chart, full settings, hooks and prior release revision. After convergence verify actual running image digests, including both Gateway aliases and the Reports printer where affected.
- Do not use VM file transfer, Compose restart, local Docker push, or direct Kubernetes mutation.
- Runtime and API verification:
  - `node tools/quality/runtime-slo-security-check.mjs`
- Browser journeys are performed directly against `https://staging.veyviz.com` in the real browser, not through Cloud Build. Keep server build/unit/contract checks in Cloud Build and use Cloud only for machine, load, or private checks required by the specific family.

## Current acceptance direction — 11 October 2026

- Root is the sole Cloud mutator, release operator, and coverage-ledger writer. Preserve immutable logs, source, receipts, and historical scopes.
- Use the direct staging browser for real sign-in, navigation, forms, filters, playback, and PDF checks.
- Prioritize the 22 open IDs (`B01 B03 B04 B05 LP10 N09 V02 V05 V08 R18 P01 P02 P03 P05 P06 C01 C02 C03 C05 C06 C07 C08`) and all17 implementation packets, then complete fresh verification of historical111. Every worker assignment must advance a named original family or evidenced product defect. Start independent actual checks immediately; only an affected check waits for its necessary fix/release. No new planning, deployment-tooling or test-setup project.
- B02 is not a global gate on the other 22 tasks. Preserve its own original ordering and prerequisites where that task requires them.
- Whole-family awards require all original assertions/variants, actual deployed identity, genuine user or machine identity, required negative cases and independent saved-state proof. Builds, smoke, prepared fixtures and partial browser checks never increase the count.
- Apply the selected site consistently across Dashboard, Drawings, Alerts, Live, Recordings, Watchlist matches, Forensics and Analytics. Verify navigation, reload/new-tab behavior and role/tenant denial; avoid duplicate contradictory site controls. Do not invent site ownership for tenant-wide Watchlist person metadata.
- Site deletion means archive: stop new camera/rule activity, handle in-flight requests and retain recordings, alerts, investigations and reports under existing retention. Permanent purge is a separate explicit action.
- External AI uses MQTT notice-and-fetch with authenticated service-client HTTPS intake/fetch. Keep callbacks/webhooks as a configuration-selected cloud fallback. Preserve machine/user identity separation and certificates.
- Generate reports from realistic controlled application inputs. Validate company/site/product identity, facts, headings, meaning, styling, fonts, legibility, repetition and every PDF page. The owner fetches information before printing; the printer receives prepared content and has only its required access. Required security checks complement the product PDF journey.
- Establish the generation-rate limit's actual source and purpose; measure the complete required ingestion-to-user path and choose standard query/index improvements from observed evidence. Do not bypass persistence, truncate required history or claim a partial query improvement as full performance completion.
- Match worker model/reasoning and context size to task complexity. Use Codex/Ponytail for implementation, Astra no higher than medium for guidance, and Jev for a bounded unbiased judgment. Reuse completed work rather than spawning duplicate workers. Mobile remains last; notify the user once all non-mobile work is complete.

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
