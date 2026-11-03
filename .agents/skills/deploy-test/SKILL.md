---
name: deploy-test
description: Release or verify Veyviz on the sole approved staging target using the authorized established Cloud Build and Helm flow; prove visible product behavior directly in the staging browser.
---

# Deploy And Prove Veyviz

## Authority and priority

Latest explicit user directions govern this skill. The Veyviz programme uses the 28 named packs and current controls in `docs/veyviz-packs/controls/RUN.md` and `ACCEPTANCE.md`. Assign a pack and actual product flow with an observable pass condition. Continue independent implementation and feature checks during release waits.

Use the authorized established Cloud Build and digest-pinned Helm path through `tools/deploy/invoke-veyviz-staging-deploy.ps1`, with the reviewed operation and documented flags. Preserve the **30-minute Helm timeout**, waited convergence, rollback behavior and sufficient Cloud job timeout. Finish the current bounded operation using its qualified inputs.

## Execution location

Server builds and unit/contract checks run in Cloud Build. Perform visible sign-in, navigation, forms, filters, playback and report/PDF journeys directly in the real browser against veyviz-staging. Use Cloud Build only for required controlled machine, sustained/concurrent load or independent private-owner-state acceptance checks. Do not create or run Cloud browser jobs, a Windows product-test harness, local service/database stack, owner recovery or compiler/dependency bridge. The controller hosts cloud commands, the direct staging browser and the connected phone. Pure preparation checks follow the explicit root AGENTS boundary. Historical local results retain their original scope.

## Read first

1. Read root `AGENTS.md`, `context/PROJECT.md`, `context/CURRENT_TASK.md`, `context/RUNBOOK.md` and relevant `context/DECISIONS.md` entries. Current user instructions are the authority when older text conflicts.
2. Use the relevant runtime-proof and product-boundary instructions for the changed application area. Do not turn an optional skill workflow into an unrelated prerequisite.
3. Read the original acceptance oracle and relevant existing release/incident evidence. Old PASS records, hard-gate artifacts, archived task queues, source snapshots and deadlines are historical unless independently verified as current. Do not load or resume old execution tasks merely because a file links them.
4. Resolve a conflict from the latest explicit user directions and actual evidence. Do not ask again for already granted release authorization. Escalate only a genuine unresolved permission or destructive action.

## Current staging target

- Project: `veyviz-staging`
- GKE cluster: `veyviz-staging-gke-asia-south1`; use its actual location for cluster commands.
- Namespace and Helm release: `veyviz-staging`
- Terraform backend: `deploy/terraform/envs/prod/backend-veyviz-staging.hcl`
- Terraform inputs: `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json`
- Helm values: `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml`
- Registry: `asia-south1-docker.pkg.dev/veyviz-staging/veyviz`
- Browser: `https://staging.veyviz.com`

Use the stated staging target. Cloud Build location belongs to each actual job receipt. Query the provider with that recorded location and ID to determine its status.

## Classify the change

- Web/server changes need affected first-party images and an authorized digest-pinned Helm release.
- Reuse qualified unchanged images, existing source archives and valid source/configuration evidence. Build only newly changed application inputs. A docs-only change does not invalidate unchanged image inputs.
- Preserve architecture, premium shared infrastructure, working settings, certificate setup and machine/user identity boundaries.
- Infrastructure changes require the exact reviewed plan and explicit authorization. Reuse valid Terraform validation/plan/apply evidence when those inputs are unchanged; do not repeat infrastructure work or apply speculative changes for an image-only release.
- Native UI is delivered through the existing native artifact workflow, not Helm. Mobile remains lowest priority; notify the user only when all non-mobile work is complete and retain genuine device requirements.

## Established release workflow

Before submission, inspect the exact final command/configuration and every downstream consumed input together. Preserve substitutions consumed through Cloud metadata, including `_SOURCE_REVISION`, and matching step environment settings. A configuration storage source uses `--no-source`. Compare the actual current baseline with the selected change, preserving manifest/hook multiplicities, settings, secrets and inventory outside that reviewed delta. Apply migration-specific guards only to the operation that needs them. Use the controller preparation checks in AGENTS before Cloud submission.


1. Check actual existing agents/jobs and reuse completed work. Bind the changed source inputs, successful corresponding Cloud checks, configuration and final image digests. Preserve failed aggregates as failed; passed subchecks prove only their stated scope.
2. Map affected images and all runtime aliases, including Gateway core/alerts and the Reports owner/printer where applicable. Review the concrete product change with the requested bounded Jev/Astra guidance; no invented release-tooling project.
3. Preserve the previous release revision, source, image digests, full settings, chart, manifest and hooks. Reuse a valid baseline when unchanged; do not create repetitive capture jobs for an imaginary expiry.
4. Run affected server checks/builds in Cloud Build. Keep the application source, release executor and final request identities explicit. Use a fixed executor checkout for an admitted operation while other workers continue committing. Reuse successful evidence for identical tested inputs through the existing admission rules. Requalify changed inputs and fresh runtime authority at their respective boundaries.
5. Reuse the original Helm flow's reviewed digest overlay and required existing validation. Run the authorized waited Helm upgrade with explicit project, namespace/release and settings, preserving its30-minute timeout and rollback behavior. Do not directly mutate Kubernetes.
6. Wait for convergence, verify actual ready Pod image IDs against the expected digests and record the release revision. A successful image build or Helm job is not acceptance.
7. Continue independent actual acceptance during steps1–6. Once affected services converge, rerun the invalidated cases directly against staging with genuine identities, original negative cases and required independent owner readbacks.
8. After each feature, verify the affected runtime/API behavior and its authorized and denied user flows. Run the complete auth-entry, protected-route and full-product campaign under final Z1 as specified in ACCEPTANCE.md. Retain infrastructure convergence and feature-specific safety checks at each rollout.
9. Record source, focused-test, deployment and actual product-flow results separately in the existing ledger. Award a whole pack when all its required flows and variants are proved. Keep unfinished subflows and external evidence visible under their owning packs.

## Guardrails

- Staging deployment/runtime infrastructure mutations use the authorized Cloud Build, Terraform and Helm paths. Product journeys use their supported staging UI/API paths.
- Never use VM transfer, Compose restart, local image push or direct `kubectl apply`, `edit`, `patch` or `delete` for release.
- Do not change DNS, traffic, Secret Manager payloads, certificate architecture, restore state or purge retained data without explicit authorization for that exact action.
- Never print credentials, session tokens, private keys, Redis URLs or signed URLs. Keep secrets outside Git and use the existing secure credential channels.
- Keep the latest selected-site, archive/retention and MQTT notice-and-HTTPS-fetch product decisions intact. Do not bypass service-client authentication or substitute a human credential for a machine certificate.
- Fix actual product failures narrowly, rebuild/redeploy only affected inputs and rerun affected original checks. An authorized release may deliver a fix for a failing acceptance case; do not report that case as passed before actual verification.
- Keep historical original logs and evidence. Mark obsolete process notes as historical instead of treating their commands as current instructions. Do not silently renew an expired execution window.

## Report

Report pack and actual flow outcomes, implementation/test/deployment states, measured full-path performance, target, changed services, source/build IDs, running digests, release revision and rollback references. State the next concrete action for each remaining dependency.
