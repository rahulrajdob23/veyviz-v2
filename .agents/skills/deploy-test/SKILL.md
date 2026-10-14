---
name: deploy-test
description: Release or verify Veyviz on the sole approved staging target using the authorized established Cloud Build and Helm flow; prove visible product behavior directly in the staging browser.
---

# Deploy And Prove Veyviz

## Authority and priority

Latest explicit user directions override this skill, old runbooks, handoffs and archived queues. The current programme is all17 implementation packets, all133 actual staging acceptance families and full application-path performance. Every worker assignment must advance a named original family or evidenced product defect. Independent acceptance runs during necessary builds/releases; only affected checks wait for their required fix. Do not start a new planning, deployment-tooling or test-setup project.

Use the previously successful Cloud Build → digest-pinned Helm flow and its original scripts. Do not use, improve or replace the newly expanded deployment controller, including `tools/deploy/invoke-veyviz-staging-deploy.ps1`, for this programme. Preserve the original **30-minute Helm timeout**, waited convergence, rollback behavior and sufficient Cloud job timeout. No instruction in this skill makes preparation a substitute for product acceptance.

## Execution location

Server builds and unit/contract checks run in Cloud Build. Perform visible sign-in, navigation, forms, filters, playback and report/PDF journeys directly in the real browser against veyviz-staging. Use Cloud Build only for required controlled machine, sustained/concurrent load or independent private-owner-state acceptance checks. Do not create or run Cloud browser jobs, a Windows product-test harness, local service/database stack, owner recovery or compiler/dependency bridge. The laptop hosts cloud commands, the direct staging browser and the connected phone. Historical local results prove only their original scope.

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

Reject other rollout targets. Cloud Build location belongs to the build receipt: current completion jobs are `global`, while historical jobs may be `asia-south1`. The cluster/registry region does not determine a build's location. Query the provider with the recorded location and ID; a failed local watcher does not prove a failed build.

## Classify the change

- Web/server changes need affected first-party images and an authorized digest-pinned Helm release.
- Reuse qualified unchanged images, existing source archives and valid source/configuration evidence. Build only newly changed application inputs. A docs-only change does not invalidate unchanged image inputs.
- Preserve architecture, premium shared infrastructure, working settings, certificate setup and machine/user identity boundaries.
- Infrastructure changes require the exact reviewed plan and explicit authorization. Reuse valid Terraform validation/plan/apply evidence when those inputs are unchanged; do not repeat infrastructure work or apply speculative changes for an image-only release.
- Native UI is delivered through the existing native artifact workflow, not Helm. Mobile remains lowest priority; notify the user only when all non-mobile work is complete and retain genuine device requirements.

## Established release workflow

Before submission, inspect the exact final command/configuration and every downstream consumed input together. Preserve substitutions consumed through Cloud metadata, including `_SOURCE_REVISION`, and bind matching step environment settings; a configuration storage source uses `--no-source`. Verify the actual baseline preconditions: the original148→149 first-install validator cannot run unchanged against installed149. For this image-only update, retain the original flow and require exact full manifest/hook document multiset, settings, secrets, inventory and duplicate preservation after normalizing only the three reviewed image changes. Keep the original failed scripts as historical evidence; do not disable validation or repeat installed additions.


1. Check actual existing agents/jobs and reuse completed work. Bind the changed source inputs, successful corresponding Cloud checks, configuration and final image digests. Preserve failed aggregates as failed; passed subchecks prove only their stated scope.
2. Map affected images and all runtime aliases, including Gateway core/alerts and the Reports owner/printer where applicable. Review the concrete product change with the requested bounded Jev/Astra guidance; no invented release-tooling project.
3. Preserve the previous release revision, source, image digests, full settings, chart, manifest and hooks. Reuse a valid baseline when unchanged; do not create repetitive capture jobs for an imaginary expiry.
4. Run appropriate focused server checks/builds in Cloud Build, plus source/configuration checks. Never build or push staging images locally. Use the established pinned source archive or repository source with exact provenance; do not impose expanded-controller source-only, trunk-freeze, RunId or resume rules.
5. Reuse the original Helm flow's reviewed digest overlay and required existing validation. Run the authorized waited Helm upgrade with explicit project, namespace/release and settings, preserving its30-minute timeout and rollback behavior. Do not directly mutate Kubernetes.
6. Wait for convergence, verify actual ready Pod image IDs against the expected digests and record the release revision. A successful image build or Helm job is not acceptance.
7. Continue independent actual acceptance during steps1–6. Once affected services converge, rerun the invalidated cases directly against staging with genuine identities, original negative cases and required independent owner readbacks.
8. Verify runtime API/security behavior with the existing necessary Cloud checks. Verify the complete `auth-entry.spec.ts` and `prod-matrix.spec.ts` sign-in/protected-route oracles directly in the staging browser and save actual observations; do not require a Cloud browser runner. These checks complement the original133 assertions.
9. Update existing evidence/ledger states separately: source-fixed, Cloud-test-proven, deployed, runtime-proven and actual product-acceptance-proven. Award a whole family only when every original assertion/variant is proved. Samples, smoke, fixtures and partial journeys never increase the acceptance count.

## Guardrails

- Staging deployment/runtime infrastructure mutations use the authorized Cloud Build, Terraform and Helm paths. Product journeys use their supported staging UI/API paths.
- Never use VM transfer, Compose restart, local image push or direct `kubectl apply`, `edit`, `patch` or `delete` for release.
- Do not change DNS, traffic, Secret Manager payloads, certificate architecture, restore state or purge retained data without explicit authorization for that exact action.
- Never print credentials, session tokens, private keys, Redis URLs or signed URLs. Keep secrets outside Git and use the existing secure credential channels.
- Keep the latest selected-site, archive/retention and MQTT notice-and-HTTPS-fetch product decisions intact. Do not bypass service-client authentication or substitute a human credential for a machine certificate.
- Fix actual product failures narrowly, rebuild/redeploy only affected inputs and rerun affected original checks. An authorized release may deliver a fix for a failing acceptance case; do not report that case as passed before actual verification.
- Keep historical original logs and evidence. Mark obsolete process notes as historical instead of treating their commands as current instructions. Do not silently renew an expired execution window.

## Report

Report actual whole-family counts and IDs, packet implementation/deployment/acceptance states, full-path performance results, target, changed services, source/build IDs, running digests, release revision and rollback references. Describe real remaining dependencies plainly. Do not claim133/133 from build, smoke, preparation or historical evidence.
