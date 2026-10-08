# Final Veyviz team handover — 8 October 2026

The completed product fixes are consolidated on `codex/release-v2`. The verified
source checkpoint before this documentation update is
`e2e1b053e61e839f22c180da9da90ea1fac4afcf`. This handover is being committed to the
same branch. Use the published branch and verify its tip; do not start development
from the older, dirty primary checkout.

**The product is not finished. The retained ledger records 111 of 133 acceptance
families, with 22 open.** Those passes describe their original controlled runs,
revisions and environments. They are not a claim that every expanded variant or
the newly consolidated revision passed on staging. Completing this handover adds
zero acceptance passes and performs no deployment or external message send.

## Read this package in order

1. This document: current truth, operating constraints and the route to completion.
2. [Open 22 checks](handover-20261008/OPEN-22.md): exact required journeys, current
   failure/preparation state, dependencies and the next concrete action for every ID.
3. [Source, access and recovery](handover-20261008/SOURCE-ACCESS-RECOVERY.md): worktrees,
   external source, credentials by path, retained jobs, drafts and transfer boundaries.
4. [Implementation packet status](handover-20261008/IMPLEMENTATION-PACKET-STATUS.md):
   all original implementation packets and their remaining release/acceptance obligations.
5. [Source consolidation record](acceptance-source-consolidation-20261008.md) and
   [its machine-readable record](acceptance-source-consolidation-20261008.json).
6. [Approval and consumption accounting](handover-20261008/AUTHORIZATION-ACCOUNTING.md):
   exact grant/login/reset/message approvals, receipts and unknown remaining allowances.
7. [Transfer and verification](handover-20261008/TRANSFER-AND-VERIFICATION.md):
   archive custody, recovery steps and final authoritative receipt.
8. The original plans, ledger and full 133-criterion appendix listed below. Consult
   the original evidence for an assertion; a summary or model judgment is not proof.

The older `STOPPED-HANDOVER-20261008/START-HERE.md`, `HANDOVER.md`, branch maps and
task history are retained historical snapshots. Their statements that Alerts and
Reports remain unmerged, or that release-v2 is `0dd8124a`, are superseded by the
consolidation record. Their original failures, job receipts and scope limits remain valid.

## Authoritative requirements and files

Repository paths below are relative to the clean release checkout:

| Purpose                                                           | File                                                                                                |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Repo instructions                                                 | `AGENTS.md`; human-maintained source `AGENTS.human.md`                                              |
| Project/task/runbook/decisions                                    | `context/PROJECT.md`, `context/CURRENT_TASK.md`, `context/RUNBOOK.md`, `context/DECISIONS.md`       |
| Historical lane ownership/cursors                                 | `context/ACCEPTANCE_LANES.json` on the original host; see recovery inventory if absent in the clone |
| Implementation and recovery                                       | `artifacts/workflow-recovery-20261001/IMPLEMENTATION-AND-RECOVERY-PLAN.md`                          |
| Required dynamic journeys/oracles                                 | `artifacts/workflow-recovery-20261001/DYNAMIC-ACCEPTANCE-MATRIX.md`                                 |
| Earlier connected-workflow requirements, preserved in full        | `docs/operations/handover-20261008/governing-plans/VEYVIZ-CONNECTED-WORKFLOW-FIX-PLAN.md`           |
| Earlier continuing implementation requirements, preserved in full | `docs/operations/handover-20261008/governing-plans/VEYVIZ-CONTINUING-IMPLEMENTATION-PLAN.md`        |
| Jev/model/token workflow                                          | `artifacts/workflow-recovery-20261001/JEV-ORCHESTRATION-PLAN.md`                                    |
| Retained family ledger                                            | `artifacts/workflow-recovery-20261001/execution/coverage-ledger.json`                               |
| Every criterion, evidence, reason and qualification               | `artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/ACCEPTANCE-133-APPENDIX.md`         |
| Detailed historical implementation/failure history                | `artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/HANDOVER.md`                        |

Keep changing state in `context/`, not in generated `AGENTS.md`. Preserve frozen
receipts byte-for-byte. The consolidation added narrow `.prettierignore` entries
for the transferred historical ledger/LP09 receipt and handover snapshots so
automatic formatting cannot invalidate their hashes.

## What is complete and what remains

| Discipline                       | Recorded pass | Open family IDs                                    |
| -------------------------------- | ------------- | -------------------------------------------------- |
| Release/authentication           | 1/5           | B01 B03 B04 B05                                    |
| Dashboard/Alerts                 | 8/8           | Cross-feature and permission variants remain below |
| Drawing                          | 21/21         | Cross-feature and permission variants remain below |
| Machine rules/replay             | 7/7           | Cross-feature and permission variants remain below |
| AI synchronization               | 11/11         | Cross-feature and permission variants remain below |
| LPR                              | 9/10          | LP10                                               |
| Notifications                    | 8/9           | N09                                                |
| Watchlist                        | 6/6           | Cross-feature and permission variants remain below |
| Recordings/playback              | 5/8           | V02 V05 V08                                        |
| Face Search                      | 6/6           | Integrated/native/permission variants remain below |
| Analytics                        | 10/10         | Integrated/permission variants remain below        |
| Reports                          | 17/18         | R18                                                |
| Shared permissions/accessibility | 1/6           | P01 P02 P03 P05 P06                                |
| Cross-feature workflows          | 1/8           | C01 C02 C03 C05 C06 C07 C08                        |
| **Total**                        | **111/133**   | **22 open**                                        |

This is not “only testing remains.” Unfinished work includes the partial same-origin
session runner, held-chart compatibility candidate, Reports principal/egress probe,
stale playback admissions, native sign-in proof and actual notification delivery.
Some need source/test-runner repair; others need real execution and verification.
Neither one release executor nor one local runner will close all 22 checks.

### Completed source and fresh consolidation checks

Older completed product changes were already present in the release source. The
consolidation explicitly applied the missing Alerts read-scope fix and four Reports
browser/PDF fixes. The exact original-to-release commit mapping is in the source record.

The Alerts defect was a real unauthorized mutation: read/list/count paths expired
tenant-wide incidents before scope checks. Reads now project expiry without writing;
the authorized incident writer remains. The maintained native regression is
`tools/quality/alerts-incident-read-scope-native.mjs`.

Reports source now includes the pinned glibc browser toolchain, install-before-prune
ordering, sandbox/environment restrictions and customer PDF layout/repetition fixes.
The permanent future-tenant native-client provisioning and bounded existing-tenant
repair are already included. The rejected one-tenant allowlist workaround is not the solution.

Fresh changed-area checks passed: 28 Reports renderer/PDF tests, 8 Alerts tests and
5 Docker structure checks. Twelve summary-fixture failures also reproduced on the
original published `0dd8124a` source. Its fixture omits the owner incident projection
dependency; fix that fixture separately when resuming testing. Do not weaken the
product's fail-closed owner selection to make tests green.

The local checks used installed Playwright 1.59.1 with mocked browser calls. They
do not prove the pinned 1.64.0/Chromium runtime, customer PDF appearance, containment
or staging behavior. External dependency-resolution configurations, actual result
files and the baseline failure receipt are included in the recovery inventory.

Eight alternative/evidence tips and the two original applied source tips were retained
through a history-only `ours` merge. Its active tree equalled the separately tested
source exactly. An `ours` merge preserves history, not the alternative tree. A future
discovered omitted patch needs an explicit reviewed cherry-pick/patch; blindly merging
those branches again will not surface it. All dirty-file dispositions are recorded.

## Starting point for the next team

This request authorizes the handover, not restarting stopped runtime work. A human
must hand execution ownership to the new team. Once asked to continue, retain the
already granted scoped approvals rather than requesting them again. New effects
outside their scope still need authorization.

1. Verify the published release tip and use a clean checkout. Preserve the original
   host's dirty primary tree, working index, raw evidence and secure files. Do not
   reset, clean, stash, overwrite or copy that old source wholesale onto the release.
2. Receive the local recovery material through a controlled transfer. A clean clone
   alone lacks original evidence, machine/runtime overlays and Windows-bound sessions.
   Verify archive hashes and content manifests before deleting any originals.
3. Establish actual control-plane state. The app connector still returned `Transport
closed` during this handover. Reports/Recordings side-chat live status is unknown.
   Saved automation status is `PAUSED`; live scheduler acknowledgement is unknown.
   Restore monitoring and inspect retained jobs before any resume or replacement job.
4. Capture fresh runtime/access/resource state. Last retained audit sequence is 4531;
   4504/4529 are older snapshots. Neither this count nor old Helm revisions are a
   substitute for current owner preimages, genuine session state and live readback.
5. Assign the independent lanes below. Confirm the whole next workflow can reach
   its business assertions before consuming sign-ins, writes or another build.

### Work that can proceed in parallel after ownership resumes

| Lane            | Next concrete work                                                                                                                    | Execution dependency                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Release/auth    | Finish the nine-file held-chart compatibility review, nonce precedence and complete resource diff; reuse retained signed-image proofs | Canonical security/Terraform/custody/runtime gates; one release integrator                            |
| Permissions/LPR | Finish genuine refreshed-page same-origin bootstrap, preserve foreign-origin refusal, run full 31-route/93-request role matrix        | Fresh owners/preimages, real roles, one exclusive local lease                                         |
| Reports         | Implement the missing principal-boundary probe; prove corrected-image containment and inspect fresh customer English/Arabic PDFs      | Exact admitted image, fresh RAM and lease for native render; release separately gated                 |
| Playback/native | Refresh stale V05 admission and complete all entry points/access contracts; then real app lifecycle/accessibility                     | Fresh local lease for connected workflow; corrected healthy services and authorized device for native |
| Cross-feature   | Use maintained clone migrations before constructing machine owners; finish full main/cold/recovery/concurrency/soak sequences         | Fresh disjoint scope and exclusive lease; no product-response mocks                                   |
| Notifications   | Prepare exact approved policy/event/media and verify provider template/callback contracts                                             | Healthy corrected runtime; authorized actual sends and recipient confirmation                         |

Separate file ownership and fixture namespaces. Local owners, builds, renders,
formatting/Git hooks and other heavy work share `Local\VeyvizAcceptanceHostWork`.
Do not run two heavy local workflows at once or invalidate another lane's evidence.
Source review and remote work can proceed independently with their own recorded custody.

Reservations retained from measurements: V05 3830 MiB host/1536 MiB VM; C08 3072/1536;
Reports exact-image observer 3072 MiB host; consolidation hooks/source checks 1536 MiB.
These are packet-specific historical requirements. Recheck their actual admission
contracts and current capacity; do not lower gates or simply repeat floor checks.

## Release state and the application protection boundary

Only target: project `veyviz-staging`, cluster `veyviz-staging-gke-asia-south1`,
namespace and Helm release `veyviz-staging`. Public hosts are `staging.veyviz.com`
and `ingest-staging.veyviz.com`. Existing 2–3 users must remain protected.

The last retained observations are Hub revision 141 and Tailscale revision 99,
not a current live query. A Tailscale health check did not prove application rollout.

The approved exact Terraform plan `ccd80a95…` was applied: seven creates, one update,
zero deletions, covering dedicated Forensics validation secret/access, facade IAM
token access, Reports signing grant and Mongo backup monitoring. Do not repeat that
apply or mistake it for a completed application release.

Retained IAM build `f01d0efd-5d11-4854-80ec-ff26410d17dc` and signer
`02230c21-c636-404f-815c-4e9f6f2f9d61` succeeded. Corrected Reports build
`4d684e0d-c877-47cd-baa2-859c0e75872c` succeeded and its exact origin was qualified;
Reports signing, containment, fresh PDF proof and rollout remain incomplete. Exact
digests and proof locations are in the recovery inventory. Reuse the retained 38
qualification/85 history references when their actual contracts still qualify.

Runtime03 stopped before Helm because its observer lacked private `KUBECONFIG`.
Runtime05 was prepared, not launched. Selecting only IAM/Audit images still produced
33 workload changes, 31 unselected: shared checksums/configuration and dependencies
could restart unrelated services. The unpublished compatibility candidate is nonfinal.
Its eight-file manifest missed the ninth taxonomy-owner-coordination template.
Preserved YAML Mongo/TURN nonces were overridden by CLI values. Finish the full-body
held-resource comparison, exact hook/removal effects and the ninth-file custody;
do not accept an image-only diff or broadly suppress checksums/security dependencies.

Use `.agents/skills/deploy-test/SKILL.md`, actual deployment docs and
`tools/deploy/invoke-veyviz-staging-deploy.ps1`. Runtime mutations go through Cloud
Build, Terraform and Helm. Do not use direct Kubernetes mutation, local Docker push,
VM hot patches, secret replacement or ad hoc live DDL. A fresh deployment must
contain maintained source/configuration/migrations, not test-only repairs.

Before rollout, validate affected source/build/contracts and canonical local
`pnpm run release:docker:verify`. Missing `.env.local.vm` is a recorded gap; locate
the actual secure overlay, do not invent it. Protect unrelated image digests and
record the previous compatible revision from the current live baseline.

After healthy convergence, run the existing runtime/security check, auth-entry and
protected-route matrix from the runbook, with explicit staging flags and credentials
from the operator environment. These are necessary release checks, not all acceptance:

```powershell
rtk proxy node tools/quality/runtime-slo-security-check.mjs
rtk proxy pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium
rtk proxy pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium
```

Canary and observe affected services after each release slice before admitting the next
slice. Close all P0/P1 and core-flow P2 findings; any accepted cosmetic issue needs a
named owner and backlog ID.

Record source SHA, image digests, chart/config hashes, exact restarted services,
actual Helm revision, test counts/results, compatible rollback and residual gaps.
B05 needs a real compatible rollback/read/redeploy exercise without duplicated effects.
Do not restore databases destructively or use an old historical revision as the
automatic rollback target. Existing grants/records/readers must survive.

## Architecture, access and customer contracts

- Human Keycloak sessions and registered machine mTLS/capability identities are
  separate. Machine identities never stand in for humans, and human tokens never
  stand in for service-client certificates.
- AI test mocks must follow the real service contract: registered client, MQTT wake,
  fetch snapshot/delta from Hub, apply the exact Drawing revision and callback. No
  nonexistent AI worker endpoint is required. Mock AI input is allowed; mocked owner
  success, direct fixture DB mutations or manual MQTT success substitutes are not proof.
- MQTT rollback disables wake publishing while retaining HTTPS polling. Configuration
  rollback publishes the last valid content as a new revision; never decrement sync
  cursors or rewrite revision history.
- Keep immutable Drawing geometry/rule identity, revision/hash correlation, compatibility
  projection and strict intake validation. Do not replace owner transactions with
  independently authoritative dual writes.
- Human Web/mobile recording players retain authenticated private proxies. Test their
  real session expiry/revocation. Backend SDK signed links still require signed expiry
  and owner refresh; do not retrofit human signed links just to satisfy obsolete wording.
- Report recipients are allowed only for explicitly assigned sites. Tenant allowlisting
  alone is insufficient. Report preview/HTML/PDF/download/attachment use one frozen
  run/fact snapshot, with consistent bytes and truthful scope, freshness and limitations.
- Inspect every newly generated English/Arabic PDF page for customer readability,
  complete site information, long names, tables, warnings, fonts, bidi order, orphans
  and repetitions. Old retained PDFs and mocked rendering do not close R18.
- Reports R08 covers rejection of an unknown metric and truthful unavailable historical
  LPR counts. Forecasts require complete history and chronological holdout validation.
  Unknown/unavailable is distinct from measured zero; occupancy/density is not invented.
- Genuine operator/viewer/foreign-user IAM grants must match the intended scope. Default
  Keycloak account roles are not product permissions. Gated Community viewer discovery
  and enabled user evidence exist; genuine staging viewer login/membership and complete
  operator-console future-customer onboarding remain uncertified.
- Native proof uses installed Veyviz app `ai.veyviz.mobile.v1`. Retained test device:
  Samsung SM-E225F, Android 13, serial `RZ8RB02EZ6B`. Recheck ADB/device/app/session.
  The customer native app uses its own sign-in form and `POST /api/mobile/v1/auth/login`.
  Follow AUTH-001 in PROJECT: no system-browser/WebView customer sign-in handoff;
  retained PKCE code is unwired. Chrome playback is not native player proof.

The governing plans deliberately exclude Operations Ledger rollout, public Acknowledge/Resolve,
direct-alert validation of claimed Drawing rules, operator recommendations, real model
accuracy benchmarking beyond controlled workflow proof, and mandatory `observationId`.
The last requires a separately versioned compatibility change. Do not introduce these
as shortcuts or silently enlarge this acceptance scope.

## Approvals and sensitive transfer

Earlier scoped approvals cover isolated W06/A02 users/fixtures/grants/flows and exact
recoveries, narrow confirmed staging changes, the applied Terraform effects, reviewed
source publication, native Metro/USB setup, unused Docker build-cache cleanup only,
and exact N09 test messages. Preserve consumed-flow/reset accounting and actual
checkpoint lifecycles using [the exact accounting table](handover-20261008/AUTHORIZATION-ACCOUNTING.md); do not invent fresh allowances or request approved effects again.
New identities/grants, DNS/traffic, unrelated secret payloads, destructive restore/backfill
or different external messages are outside those authorizations.

N09 approved recipients are `oarlanzeraz@gmail.com` and WhatsApp `+917012136977`.
The exact synthetic camera/site/event, neutral JPEG, `Snapshot attached.` email footer
and actual creation-time substitution were approved. Events must satisfy the two-minute
freshness contract. The supplied System Notification template has five body parameters;
provider registration/header remained unverified after Meta error 200. Inspect exact
retained approval evidence before sending. No actual sends/receipts were proved in
this round. Stop retries after uncertain provider acceptance; require provider IDs,
authenticated callback where supported and recipient confirmation before acceptance.

Credentials stay outside Git: `C:/secure/staging-creds.txt` and existing
`C:/secure/veyviz-staging-terraform-sa.json`, plus inventoried private overlays and
CurrentUser-DPAPI checkpoints. Supply paths/environment through the secure operator
channel, never passwords, private keys, token values or signed URLs in documents/logs.
Windows-bound checkpoints generally need the original user/machine; on another
machine use authorized genuine sign-in rather than transplanting a fabricated session.

**The old 426-entry source ZIP is potentially sensitive.** Its manifest includes
historical AI bootstrap/auth/token and VM environment JSON filenames. C:/secure
exclusion does not prove the ZIP is credential-free. Raw runtime evidence may also
contain sensitive test identity/session material. Preserve it under restricted local
custody, review/sanitize before external sharing, and use an approved secure transfer.
The identified live MongoDB engine store has 79,459 catalog entries (2,152,285,856
bytes) and is excluded from the new recoverable-evidence archive. It remains unchanged
on the original host. Obtain a consistent, authorized database export before expecting
its clone/product state to work on another machine. The first failed archive is explicitly
incomplete and retained only as a failed preservation attempt.

These raw payloads are not published with this documentation. The new archive folder
is restricted to the current Windows user, SYSTEM and local administrators.

## Failures the team must not repeat

The delay was not solely access, RAM or approvals. Repeated harness preparation,
early failures and re-freezing consumed genuine flows without reaching full business
assertions. Actual mistakes and their prevention are retained in the historical handover:

| Failure                                                           | Required prevention                                                                            |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Absolute source path prepended to repo path                       | Exercise both real parent/child resolvers before launch                                        |
| Old Analytics heading consumed sign-ins                           | Read actual frozen bundle/localization and use the real oracle                                 |
| Valid request session returned a page on about:blank              | Bootstrap/assert real same-app page origin, retaining foreign-origin refusal                   |
| Historical clone omitted maintained assignment audit migration    | Apply existing clone migrations before machine owner construction; verify tables/triggers      |
| Cleanup reader assumed a phase that never happened                | Verify actual created owners and protected originals independently                             |
| Repeated low-RAM retries and process cleanup killed the connector | Measure total draw, serialize heavy work, understand process ownership/control dependencies    |
| Playwright prune removed installer inputs                         | Validate actual Docker install/prune order; corrected source is included                       |
| Two selected images still changed 33 workloads                    | Compare complete rendered resources, hooks, policy and CLI precedence                          |
| Ninth chart file omitted from manifest                            | Bind every changed maintained file and exact effects before publication                        |
| Builds/health/cleanup described as completion                     | Keep source, build, deployed, connected and accepted status separate                           |
| Completed agents/chats left without follow-up                     | Consume terminal results, dispatch real next work or record exact holds, verify running status |
| Large repeated evidence dumps and planner calls                   | Retrieve only changed decisive evidence; use focused judgment, then execute                    |

W06 had an earlier premature completion claim and was reopened; its later qualified
pass remains bounded by its actual receipt. Preserve failures even after cleanup or a
successful later retry. Source consolidation also exposed test-dependency resolution
and ignored-artifact lint-staged re-add problems; those observations and final successful
documentation hooks are recorded. Do not silently turn them into a clean full-suite claim.

## Coordination, models and cost control

Use Ponytail full for implementation, RTK-supported commands, original source for
execution proof, Archex's existing index for unfamiliar structural locations and QMD
for indexed documentation. QMD was four days stale at handover, with two pending
embeddings; originals were used. Headroom is selective, not automatic compression.
The ADHD output preference means short action-first English, not a medical inference.

Use Luna high for simple execution; Sol 6.1 high for medium/high execution; Astra
medium at most for focused planning/exceptional execution. Jev is the named OpenRouter
evaluator, not a coder and not acceptance evidence. Reuse established contracts;
consult Astra/Jev when changed evidence makes a decision consequential, not on a timer.

The user's request was more than five/up to ten safe parallel agents when possible.
Do not reinstate an artificial three-worker cap from an older plan. Actual available
tool capacity and shared runtime constraints still apply; this session provided four
simultaneous collaboration slots including the coordinator. Separate chats require
actual monitoring and human authorization, not ghost delegation.

For active work, record file ownership, namespace, current result, next action and
specific dependencies. Check actual subagent status after dispatch and every terminal;
restart a completed subagent with `followup_task`, not `send_message`. Poll every live
side chat with compact retained cursors; inspect all returned targets. No activity claim
from dispatch alone. A finished/idle lane needs concrete next work or a recorded hold.

The user requested compaction around 60–70% and very low total token usage. Do not
promise that a percentage or aggregate cost saving was enforced without telemetry.
Use small briefs, durable state, no full-history forks, no repeated unchanged indexes
or proofs, and report actual family closure deltas. Retire preparation once the entire
workflow is executable; a successful preparation check is never the finish line.

## Completion and transfer sign-off

For each open family, prove the exact sequence/oracle plus its applicable role,
scope, language, device and failure/recovery variants. Use approved synthetic data
through real owners, persistence/readback and independent cold/session checks. Include
denied writes unchanged, event/retry dedupe, revision propagation, playable decoded media,
frozen report facts/bytes and bounded asynchronous effects where required.

The original matrix includes responsive widths, 200% zoom, English/Arabic RTL,
keyboard/focus/confirmation and screen-reader checks. High-risk role×write,
tenant×media and time×scope×metric combinations cannot be waived by one sample.
Preparation, mocked responses, healthy infrastructure, dispatch, image builds, screenshots
or cleanup alone cannot change the family count. Global expanded-variant totals were
not independently certified; the 133 family count is not that total.

Update one factual ledger only after qualifying the full proof, environment/revision
and remaining limits. Reopen an accepted case only for a named regression, changed
contract or newly disproved assertion. Preserve every failed receipt and the source
that produced it. Whole-product status remains incomplete while required checks,
core-flow defects, security gaps or compatible rollback are unfinished.

The final handover validation checks all 133 IDs, all 22 open entries, all original
implementation packets, source mappings, referenced critical artifacts and portable
archive integrity. It also records explicit missing/unverified inputs. Product success
cannot be guaranteed by a document; the team must execute the remaining work and
demonstrate the required results. This handover states those obligations rather than
hiding missing proof.
