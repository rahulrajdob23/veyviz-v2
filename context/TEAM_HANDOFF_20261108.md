# Current handoff: 13 November 2026 IST

Start with [the consolidated handoff](CONSOLIDATED_HANDOFF_20261113.md). Engineering and release execution remain stopped. The material below is historical; do not run old requests or use removed worktree paths.

> Git consolidation: use branch `codex/veyviz-handoff-20261108` and [the Git receiving-team entry point](../docs/handoff/20261108/README.md). It preserves the prior transfer, adds exact source reconciliation from all three requested chats, corrects the pack checksums, records the Ledger task-context integration gap and includes historical source/held drafts. The original documentation-only statements below refer to the earlier handoff stage; the Git source consolidation is a later distinct operation with no new deployment or application qualification.

# Veyviz — complete team handoff, 8 November 2026

## Start here

**The programme is unfinished. Preserve the existing work and finish the existing 28 packs. Do not restart the programme or repeat completed checks without an input change.**

This document is the receiving team's entry point. Read it together with [the release coordinator's detailed continuation](CONTINUE_HANDOFF_20261108.md), [the complete pack status and next-assertion inventory](../artifacts/veyviz-readiness-963d39125/team-handoff-20261108/PACK_STATUS.md), and the original work orders included in the transfer folder.

Handoff directory: `E:/vw/veyviz-mobile-app-v2/artifacts/veyviz-readiness-963d39125/team-handoff-20261108`.

The handoff preserves source references, uncommitted tracked changes, current instructions, the ledger and selected safe evidence. It is not an installation, a product acceptance receipt, a full repository export or a credential backup. The source repository and private evidence remain necessary.


A separate [delivery RCA and mistake register](DELIVERY_RCA_20261108.md) records 56 identified findings, an explicit audit limit, and the complete captured ledger failure index. It does not claim every historical chat was independently reviewed.

## Reconciliation updates included in the revised transfer

The current transfer archive is `E:/vw/veyviz-mobile-app-v2/artifacts/veyviz-readiness-963d39125/team-handoff-20261108.zip`, revision **R2 — reconciled**. The same revised package is tracked at `docs/handoff/20261108/transfer-archive.zip` on `codex/veyviz-handoff-20261108`. The original53-finding/1.76MB package remains in Git as `docs/handoff/20261108/original-transfer-20261108.zip` for history; it is superseded for continuation.

Updates found during reconciliation are included, not left only in this chat:

- The separate RCA now has **56 findings**, retaining all53 original findings and adding the stale internal pack checksums, missing Ledger task-context integration and evidence-custody limitation.
- All **73** declared current pack hashes are corrected and checked against the exact amended files. The earlier package copied the files faithfully but missed11 stale hashes in the bundle's own SHA256SUMS.
- The current application, Ledger controls and three qualified role files are combined in Git. All272 noncombined historical candidate heads are preserved in the verified1.22MB history bundle, including work not reachable through the remote at audit time. The archive includes that bundle, all three thread audits,109 file dispositions and20 held draft/review files. Held and superseded variants are not silently activated.
- The actual task-context source gap and original complete dd0 reference are documented below and in the full reconciliation review. Whole older-branch restoration is unsafe and remains an explicit integration task.
- Older compact retention/custody/cleanup metadata was recovered through the archive's hash-addressed index. Complete6589-file payload custody was not independently reverified; one indexed hash remains unlocated. The recovered metadata and limits are included.
- Original continuation, source patches,54 untracked files, original28 work orders, ledger, scoped app evidence and all earlier failure annexes remain included. Source-only and historical evidence retain their original limits.

The revised archive is a documented continuation packet, not a full repository clone. Fetch the Git handoff branch for active application source and bundle prerequisites. Private credentials/runtime captures remain in their authorized secured locations.

## Current position, with evidence limits

| Item | Verified position |
|---|---|
| Original scope | 28 packs: C0/C1 setup gates plus 26 feature/qualification/final packs |
| Completed setup gates | C0 CONTROL_PASS; C1 CONTRACT_PASS. Preserve both; qualify changed interfaces separately. |
| Fully accepted remaining packs | **0 of 26**. Considerable partial implementation and testing exists; do not erase it or report it as whole-pack acceptance. |
| Last authenticated staging | **Helm revision 269**, deployed; proof job OFF; 32/32 Deployments and 4/4 StatefulSets ready at the retained capture. This is not a fresh runtime observation. |
| Current Cloud job query | At **8 November 2026, 07:38:23 IST** / 02:08:23 UTC: **no WORKING or QUEUED builds** in either `asia-south1` or `global`. See `cloud-status.snapshot.json`. |
| Role-save defect | Installed at revision 267, actual admin create/edit/refresh/reopen passed; Web digest preserved by revision 269. Narrow defect closure, not a complete pack award. |
| Ledger | Backup/restore/index prerequisite passed. Current release qualification failed before application installation. Admin/staff task journeys remain unverified. |
| Larger application cohort | Not installed. Qualified images and source proofs exist but require exact input matching and the remaining prerequisite/release checks. |
| Final combined campaign | NOT RUN. Run once after required features are installed and individually accepted; retain deferred work as deferred. |
| Progress automation | `veyviz-progress-exchange` is PAUSED. No automation was resumed during handoff. |

These are independent timestamps. The latest Cloud metadata query does not establish that the retained runtime snapshot is still current. The receiving release owner must verify the current release and lock before any effect.

## Latest human instructions and authority

The human requested all 28 packs through implementation, installation on staging and actual user tests, including directly affected service connections, followed by one full combined test. The historical 133-item register is **not a gate**, not a completion denominator and not a reconciliation project.

The more recent immediate direction was to finish the prerequisite, deploy the role-save correction and Ledger changes, verify role saving and Ledger admin/staff workflows, and keep independent packs moving. The role-save part is now complete; Ledger is not.

Standing programme authority is recorded in `ledger.json`, ID `human-standing-full28-20261104T203816Z`. It permits the existing in-scope work and routine finite operations through the established route. It does not remove spending/resource/contact restrictions, security checks, admission reserves or recovery requirements. Do not ask again for routine authority already granted. Do not silently renew an expired simulator, certificate, permission grant or old release operation.

**Usage instruction reconciliation:** this chat earlier instructed a stop at 50% account usage. The direct human subsequently wrote in the existing programme chat:

> Resume despite the 50% limit. Have Astra fix the Ledger Cloud tooling, finish qualification, deploy it and verify the admin and staff workflows. Keep the remaining packs moving. Report completed results.

This was independently read from human message `01a1b8e6-a004-7f91-a6df-cc01cbb190c2`, turn `01a1b8e6-9d20-7573-9781-8e8ab44f4702`, in chat `01a19ffa-a87a-7321-b185-2d58b05e2616`. It supersedes that 50% stop; it does not erase other limits. Account usage during handoff was 51% consumed. No implementation or release was started by this handoff.

The old delivery deadline was missed; do not reset it or describe it as met. Expired finite release deadlines stay expired even though standing programme authority continues.

## Repository, instructions and source recovery

- Repository: `https://github.com/accumenbridge/veyviz-mobile-app-v2.git`.
- Full operational checkout: **`E:/vw/veyviz-mobile-app-v2`**.
- Main branch: `codex/consolidated-stop-20261103`, HEAD **`5224537e62c9f3606601797bbcc3e19bc14f86bb`** at handoff. This HEAD is older than active source candidates; it is not the complete latest feature version.
- Pack root: **`E:/vw/veyviz-mobile-app-v2/docs/veyviz-packs`**. Its BUNDLE-ID first line is **`U1-RECOVERY-20261102-R3`**, with later R3.1/R3.2/R3.3 amendments. Do not discard those amendments.
- Earlier handoff pack root `E:/vw/veyviz-handoff-20261102/veyviz-packs` has the same first-line bundle ID but lacks some current amendments. Use the current operational copy for current execution instructions.
- Read `AGENTS.md`, `context/PROJECT.md`, `context/CURRENT_TASK.md`, `context/RUNBOOK.md`, relevant decisions, `controls/manifest.json`, `controls/RUN.md`, `controls/ACCEPTANCE.md`, `prompts/RESUME.txt` and `prompts/RECOVER-NOW.txt`.
- Follow `$agent-orchestrator`; coding uses installed Ponytail full. Prefix shell commands with `rtk`. Check the instructed tools once and use existing indices; do not silently rebuild an index or restore a laptop test stack.

The transfer includes `git-refs.txt` (997 local/tracking refs), `git-worktrees.txt`, `git-state.json`, `worktree-states.json`, and separate tracked-change patches for dirty worktrees. Remote-tracking refs are local observations; consult `remote-refs.verified.json` for any remote verification performed during handoff. Untracked files and private stores are not all recoverable from Git patches; follow the local/private preservation inventory.

**Do not reset, clean or bulk cherry-pick.** Reconcile component blob inputs and existing integration ancestry first. Do not apply historical patch seeds to a later tree merely because a pack mentions them. Preserve operator edits to CURRENT_TASK and pack controls. No application source was edited, staged, committed or pushed during this handoff.

### Most important source references

| Purpose | Exact source / branch |
|---|---|
| Installed role-save Web | `80a7b403631afefc5228b44f7779788afbedea17`, `codex/iam-role-save-installed264-20261107` |
| Larger Web candidate with same role correction | `5069c4ac9d76c84a0b0c50fabc0f28a9d1eac184`, `codex/iam-role-save-20261107`; not installed |
| Existing central application branch | `f5c09c9caccffd2b41b6d9446397ae9ff3bcbaf2`, `codex/connected-release-candidate-20261106`; has important later successors in separate branches |
| Latest connected Alerts receiver/network source | `8f92922ef93d9e474ffc345e202fb7cd28fc342e`, `codex/alerts-receiver-connected-role-20261107`; uninstalled |
| Current failed Ledger qualification / managed executor | `ca7ce12d38dca41ff0a47e85c14cfbd223d9a195`, `codex/i5-carrier-crlf-fixture-20261107`; detached clean executor at handoff |
| Successful Ledger producer prerequisite source | `c391a9c329a59e6aca7d2cb8d203f18723d864ff`; ancestor of current control branches |
| Prior qualified control executor | `17aa668adafad216e61b04bb0d37a39b7c4b5a60`, remote tracking `codex/runtime-owner-boundary-review-20261107`; later control successors exist |
| Qualified chunked transport source | `98029` prefix; exact ID and receipt in the release coordinator's handoff and original safe receipt; resolve full ID before use |
| Earlier qualified Ledger FLOOR/ACTIVE application image source | `1942194f19c3044774591ebec6b84627cb1154d8`; reuse only if current component inputs and compatibility still match |

There is **no single source SHA that can honestly be called the complete qualified product**. This is a material remaining integration task. The two explicit code candidates are preserved because one is installed on the current Web base and the other belongs to the uninstalled larger cohort. Do not overwrite the installed fix while integrating the latter.

## One target and one release owner

Only target: **`veyviz-staging`**.

| Setting | Value |
|---|---|
| GCP project | `veyviz-staging` |
| GKE cluster | `veyviz-staging-gke-asia-south1` |
| Namespace / Helm release | `veyviz-staging` |
| Web | `https://staging.veyviz.com` |
| Machine ingest | `https://ingest-staging.veyviz.com` |
| Terraform inputs | `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json` |
| Helm values | `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml` |
| Canonical entry | `tools/deploy/invoke-veyviz-staging-deploy.ps1`, following current documented native routes |

Server builds, unit/contract tests and private machine acceptance execute in Cloud Build. Visible user journeys execute in the real staging browser; native journeys use an actual connected handset. No Windows service/database/test/compiler bridge. Effects use Cloud Build, Terraform and Helm only; never direct Kubernetes mutation.

Keep **one coordinator, one release/effect/recovery owner, and up to two disjoint productive product lanes**. Root/coordinator must also advance an actual product assertion instead of only dispatching or preparing reports. Assigned, queued, waiting and completed are not running.

Previously assigned roles, to adopt or reassign explicitly:

- `/root/astra_takeover`: programme coordination and consequential integration/release decisions, Astra medium as human requested.
- `/root/release_owner_resume`: sole Cloud submission, staging effect and recovery owner.
- `/root/staff_response_resume`: current Ledger qualification/tooling and result review lane.
- `/root/health_fact_resume`: Alerts, source facts, media/lifecycle and network connection lane.
- Role-save chat: completed role defect; can provide the isolated admin browser lane for Ledger after a compatible cohort is installed.

The programme chat was idle after completing its handoff. Its latest inventory said prior workers were completed. Agent handles are not portable ownership locks. Do not assume an old agent remains active in a new chat.

## Ledger: exact first missing step

### Additional required source reconciliation: incident task context

The source audit found a mounted Alerts `IncidentTaskEntry` caller for `POST /web-api/operations-ledger/v1/incidents/task-context` whose matching Gateway/Ledger/Alerts opening resolver, routes and strict message contracts are absent from the latest application lineage. Therefore Ledger is **not waiting only on the Git-less Cloud worker**.

The complete existing candidate is `dd0a9fa9033d73d17310bca2427333815c6c66fd`, branch `codex/i5-j4-native-source-capture-20261104`, preserved in the history bundle. Its original record reports503 source checks, real Mongo and cleanup0; that historical receipt was not independently reauthenticated in this audit. It is not combined-version or staging acceptance.

A whole older-branch merge yields47 conflicts and would discard newer named workflows, camera scopes, deadlines, Visit follow-up and dispatcher-owner safeguards. Reconcile the bounded31-file existing delta and original tests deliberately while retaining the newer contracts. See [the exact source/dependency review](../docs/handoff/20261108/task-context-review.json). No missing source is discarded or falsely called integrated. This integration must be resolved before claiming that incident-to-staff task flow works.

### Preserve the passed prerequisite

Provider **`d261e4dd-f07e-453a-9381-a0f502b58c90`**, `asia-south1`, **SUCCESS**, finished 7 November 21:42:48 UTC. It performed the backup/restore/index prerequisite and authenticated a healthy OFF state at revision 269.

Safe receipt: `R/astra-runtime-owner-proof/d261-producer-verified-receipt.json`, SHA256 `ac6985f8240ec22f8567fd8ac72cdba2935d573db45f58069c6bb0165f04dc76`.

Binding SHA256 `d51526dfb04cdb3666b16ab4b933490fa6571d753ae7abb788e3e37f165dc369`. Nine authenticated capture members. This is a producer prerequisite pass, **not Ledger application acceptance**. Reuse it when its actual inputs and freshness requirements permit; do not reflexively rerun it.

### Fix the demonstrated Cloud tooling defect

Provider **`ed9abe48-87a4-4599-bf4c-689c02501916`**, `asia-south1`, **FAILURE**, finished 7 November 23:20:20 UTC.

- Exact source: `ca7ce12d38dca41ff0a47e85c14cfbd223d9a195`.
- Frozen request SHA256: `d142aebebace1abed3be35d9db55932edecd54c01436a40b7ee37b7ca20e799d`.
- Original carrier checks **18/18** and race checks **4/4** passed.
- Current bootstrap invokes `git rev-parse HEAD` in a pinned SDK worker without Git. Current carrier/phase proof therefore did not run. Keep the provider marked FAILURE.
- Affected steps include `current-native-derivation-and-request-validation`, `current-original-carrier` and `current-floor-drain-source-fixture`. Inspect the actual final generated commands before selecting the correction.
- Existing SDK image pin: `gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0`.
- Safe receipt: `R/astra-runtime-owner-proof/ed9-source-failure-receipt.json`.

**Exact historical submission command:**

```powershell
rtk proxy python -X utf8 C:/secure/veyviz-tool-958-private/representative259-current569-source-fixture/submit-d142-once.py
```

**Do not run that command again.** Its once journal and terminal provider already exist, and its input is known to fail. It identifies the real submit boundary for review.

Its exact request is `C:/secure/veyviz-tool-958-private/representative259-current569-source-fixture/cloudbuild.d142aebebace1abed3be35d9db55932edecd54c01436a40b7ee37b7ca20e799d.current18-ca7.request.json`. Constructor inputs are beside it as `constructor-inputs-ca7.private.json`. Review these privately; they are deliberately excluded from the transfer archive.

The submitter hashes exact bytes, creates `submit-d142-current18-once.json` exclusively, obtains an inherited operator token, and performs one POST to `https://cloudbuild.googleapis.com/v1/projects/veyviz-staging/locations/asia-south1/builds?projectId=veyviz-staging`. Provider response is retained beside it. A new corrected request needs a distinct reviewed identity and once journal. Never delete a once journal to force a retry.

Choose an already approved pinned worker/toolchain containing actual Git and required Python. Verify both emitted bootstrap consumers, trust chain and actual consumed arguments. Do not fake Git output, bypass TLS or introduce a laptop bridge. Use a bounded Jev judgment and Astra alternative when the repeat-failure rule applies; then one distinguishing experiment, not another unbounded tooling project.

### Finish application installation and the actual workflow

After current qualification passes, verify fresh staging/lock and derive a fresh finite operation. The previous completion `2026-11-08T00:14:27Z` and admission `2026-11-07T22:59:12Z` are expired; no FLOOR/DRAIN/ACTIVE phase was admitted under them.

Follow the existing compatible phase route, preserving all guards and rollback reserves. Then install the qualified matching cohort and test:

1. Admin assigns a camera-scoped task with the configured owner, deadlines and follow-up.
2. Assigned staff sees it, accepts, attends and completes it; accepting alone must not close the incident.
3. Authorized reviewer verifies or reopens it; resulting state and history persist after reopening/reload.
4. Unauthorized camera/tenant/revoked actors produce zero writes; two simultaneous decisions have one valid winner and a conflict, with safe idempotent retry.
5. Check configured ordering, missed-attendance escalation, evidence references and the remaining original crash/recovery variants. Basic happy-path smoke is not the whole I5 award.

An existing Floor Entrance incident, `0cdad6e9-abf0-43c2-a8b4-f27a724e83d2`, camera `kgf-studio-cam-05`, site `aluva-ekm`, was visible in the admin UI. This is a possible test input, **not proof of current backend eligibility**. Confirm eligibility before using it; do not fabricate facts or renew an expired publisher unnecessarily.

## Parallel work that must not wait on every Ledger repair

The demonstrated independent failure is network qualification **`c0547863-b46f-4725-924c-8eed314ced2a`** on source `8f92922ef93d9e474ffc345e202fb7cd28fc342e`:

- Profile checks **61/61 passed**.
- Render checks **1/3 passed**. Both supported profiles fail the existing expectation for Analytics → `redis-publisher-lifecycle-service:7013` before the new DeviceIdentity edge assertions execute.
- Determine the actual caller, authentication and owner contract. Correct the policy or the obsolete expectation according to that evidence. Do not widen network access merely to turn a test green.
- New DeviceIdentity → Alerts TCP7001 receiver/peer work exists. Its exact image is already built; matching network qualification and an actual installed owner acknowledgement remain necessary.

The other productive lane can advance the closest disjoint saved-policy/UI/staff or source-owner seam. Inspect existing implementations before writing another adapter. Watchlist classification-purpose work is explicitly isolated, uncompiled and unintegrated; producer/frame binding, actual source capability and current-authority membership still need proof. Do not count a schema or source snippet as a working provider.

Every assignment must identify pack ID, original observable outcome and oracle, source version, owned files, runtime/browser ownership, evidence destination and the first missing assertion. Stop unchanged paid retries after repeated failure; retain the first error and one concrete distinguishing alternative. Keep unaffected owners moving.

## What is already delivered and must be preserved

### Role saving

The actual defect was that the server required a 3–64 character lowercase identifier, while the UI did not explain/enforce that rule and hid the useful error. Exactly three Web files were changed: `apps/web/components/iam/iam-page.tsx`, its existing spec, and `apps/web/i18n/messages/iam.ts`. Naming guidance, validation, accessibility and useful error handling were added. No server permission contract changed.

- Installed source `80a7b403631afefc5228b44f7779788afbedea17`.
- Installed Web digest **`sha256:19cad5bf62876438b59edc8221377f2a29118dc17c4881c391523498fa2829dc`**.
- Cloud role/auth focused proof `3c8e13a5-9b26-4086-b27a-e9cb69bd86d7` passed; exact native recipe `a4cae7aa-c526-4d81-9c8b-726732d89fb3` passed 53/53 and Web typecheck; image build `307c6264-c85f-4624-b442-e23326314150` passed.
- Runtime deployment `5454d666-fa91-46f6-baa4-173bf52101b6`, **global**, succeeded at revision 267; only Deployment/web restarted.
- Actual admin test: seven invalid names generated **zero role write requests**; create and edit upsert POSTs returned 201 for the same role ID; refresh and reopen preserved name, description and exactly `camera.streams.read`. Zero binding writes.
- Retained unassigned QA role: `qa.role-save-20261108-01a19880.verified`, ID `b67c5984-2952-424c-9707-f9d1ea099d9d`. No users assigned. Do not delete it silently.
- Acceptance proof and screenshot: `P/role-save-acceptance.actual.json`, `P/role-save-verified.png`. Folder `installed264` is historical; the actual installed revision was 267.
- Cloud post-install smoke `dd617bb6-73b6-4c91-857b-73468f3eae36` passed five actual HTTP checks: gateway health/deep health/login 200, unauthenticated camera access 403, forbidden URL-token Alerts request 400.
- Broad route matrix and final full-product test were not run in this lane.

If the role correction must be reverted, use the same canonical narrow route and previous compatible Web digest `sha256:e9732d8346305d538c18025f709373f709ace4b6f7bab9de3e6feec14dd6948e`, after checking later dependencies. Do not blindly roll the whole release back to an old revision and discard other accepted changes.

### Other scoped results

- I1: authorized staff could open their own incident/history and private evidence; another camera's incident was concealed. Shared-rule camera clearing and original wrong-tenant/replay variants remain open.
- E1: selected actual recording/private playback cases passed. Broader evidence-job, physical-provider and DVR variants remain open.
- U1: partial live/retention evidence exists. Latest staff UI still showed camera count 1 with zero rows; later uninstalled Web contains an existing missing-parent correction. Do not implement it again without checking its exact qualification.
- U5: latest staff SD/HD view showed unavailable/offline with no first frame. Cause was not established; do not label this a failed physical camera without evidence.
- DeviceIdentity source provider `83c277de-d9c4-4a1c-a9ea-2b8349335641` passed all 280 tests including real PostgreSQL regressions. Source proof, not runtime assignment/ACK acceptance.
- Media source/lifecycle/privacy evidence is retained. Real storage deletion/late writes/rollback availability and whole media activation are not accepted.
- Original unknown-CLOSED/no-resend provider `2d888a69-bac1-4415-acf6-d21d7a161261` passed one selected assertion with 77 explicitly unselected and no live sends. Do not call it a 78-case pass.

## Qualified images: retain, match inputs, do not rebuild reflexively

| Image | Digest / qualification | Installation status |
|---|---|---|
| Web role-only | `sha256:19cad5bf62876438b59edc8221377f2a29118dc17c4881c391523498fa2829dc` | Installed, focused admin verification passed |
| Larger Web role candidate | `sha256:4bc5bdb0d9491f397fe328a48d10af498afb1bdfdeda2b89b98310f861a09990`, provider `d457e640-7bc0-4ecc-a8d5-09df1c852ef0` | Qualified for its own inputs; not installed |
| Alerts receiver | `sha256:f4d0eee14c7c1ad8340f92be02449850cfd4f142080db3a448e4299058bbb9ae`, provider `742f85f1-8d71-4c05-a8f0-4f9befd4068d` | Not installed; network/runtime ACK remains open |
| Ledger FLOOR | `sha256:091c878dbf43142c6a208a96f9caeb959a6a45320f6affd48e5b8654948918c8` | Earlier matching source qualification only; current compatibility required |
| Ledger ACTIVE | `sha256:199cca4ea03330d8ff4f2abccc04bc971505c622858c204f8f41239a554493fc` | Same limitation as FLOOR |

Last recorded installed Gateway digest is `sha256:aa4d3ed8660026c619a5170ac6b51541b1fbbaa812e86d491e647c14bc76a31a`; Alerts `sha256:84b12d019f4b42ff56a6e7e586fc3845a50d5a62e6d85d7ee5f4e68ee23de9d4`. Consult retained authenticated captures for their exact observation scope. A fresh full installed digest inventory was not generated for this handoff.

## Product decisions that remain binding

- Every camera belonging to a tenant whose plan includes AI is eligible for AI. This does not bypass camera/device/service-client authorization or runtime assignment fencing.
- Topology owns geometry, measurement configuration and capacity; Analytics owns measurements/calculations/rule evidence; Alerts owns incidents and notification decisions; Ledger owns staff task transitions; Gateway authorizes/routes. Do not read another service's database or add duplicate rule/state owners.
- Current counts must be real readings. Preserve zero, saved history and truthful stale/unknown states; never invent a baseline or density. Physical units require measured/calibrated inputs.
- Human login and machine ingest identity are separate. Do not use user credentials as a device certificate or machine credentials as a user.
- One configurable foundation must demonstrate all six amended flows: compatible independent AI readings combine; duration changes severity; later permitted evidence strengthens an incident; nested/ordered/time/recurrence conditions drive configured response; overlapping subscriptions produce the intended notification count with exact evidence; two saved customer configurations work on the same build with isolation.
- U4 must support actual save/reopen/edit/publish, effective response preview and exact committed trigger explanations. Preview sends nothing. I4 owns opt-in delivery per occurrence/recipient/channel; I5 owns configured staff ordering.
- J4 uses the common configurable workspace; a mandatory dedicated pool screen was superseded. Visitor/search/floor/analysis/native outcomes still remain in their respective packs.
- Archive and permanent purge are different. Preserve retained evidence, in-flight safety and cross-service deletion contracts. No destructive cleanup or data loss as a performance remedy.
- Common mobile flows can follow their own deployed server checkpoint; specialist flows require their matching features. A web viewport is not handset proof.

## Browser, accounts and external prerequisites

- Authorized credential file: **`C:/secure/Credentials/staging-creds.txt`**. Values are not in this handoff. Default tenant **Gated Community**, site **Aluva**.
- Human already authorized using the file and signing in. Do not repeatedly ask the human to sign in or disclose credentials. Load privately and keep secrets out of prompts, screenshots, logs and source.
- Staff A: `analyst1@gmail.com`, Floor Entrance `kgf-studio-cam-05`; Staff B: `analyst2@gmail.com`, Gate Camera `kgf-studio-cam-04`. Preserve those narrow camera scopes.
- Existing Chrome staff profiles are reserved; use isolated ownership. This chat's admin IAB session and another coordinator's later Analyst B IAB session are different histories; inspect actual current surface before acting. Ambient UI is signed out at a nested login callback, not proof of a valid session.
- Actual test credentials and server source are available. A browser sign-in being absent is not missing authorization. A real backend permission denial requires correct diagnosis, not broader grants.
- M1: last ADB query had zero attached/authorized devices. A connected authorized handset is a remaining resource requirement, not proof that no handset exists.
- J1: retained records do not establish an approved surveyed plan, at least three suitable independent control points and independent calibration tolerance. Do not fabricate a floor model/calibration pass.
- Licensed detector/provider/physical-camera and external delivery assertions remain distinct from simulator/mock/source evidence. Existing finite sender/permission approvals are historical and must not be silently renewed. Do not contact real customers.
- Private runtime captures, certificates, keys and encrypted original evidence remain in secured operator storage and the existing authorized evidence buckets. A different machine needs separately provisioned authorized access. Do not copy `C:/secure` into a portable archive.

## Release preparation: one bounded pass, exact final payload

Before the next paid submission, identify the real submit command and validate the exact final bytes against the actual installed release. Collect all detectable failures in one pass:

1. Upgrade-hook eligibility; complete rendered manifest including hooks; backup pod's actual network-policy access.
2. Compare using the deployment route's own YAML parser; preserve protected resources, controller identities, aliases, sidecars, hooks, HPA and unrelated settings.
3. Provider size/shape limits for every generated request field, including final encoded values; preserve the 9000 entry bound where required and authenticated chunk reassembly.
4. Both final Mongo database names including generated suffixes, intended indexes and backward compatibility.
5. Exact source/tree/parent/blob pins, successful focused checks and image provenance/digests; distinguish prepared from admitted from executed.
6. Show a known-invalid final request invokes **zero provider submissions** with the provider/auth call stubbed. Submit those same verified bytes without regeneration, under an exclusive once journal.

If one fact genuinely requires live access, name that exact unknown and use the smallest existing-authority probe. Do not create a new broad preflight programme. Preserve Helm **30-minute** wait/atomic recovery behavior and full route-specific admission/rollback reserves. Never delete a guard, truncate an oracle or extend an old operation to obtain a green result.

Reuse passed preparation while all relevant inputs are unchanged. All application-image-only operations must not trigger speculative Terraform changes. For changed infrastructure, use the exact required Terraform plan and existing authorization scope.

## First receiving-team work sequence

1. Read this handoff and linked release continuation, verify current jobs/lock/revision, adopt one release owner and two productive lanes. Preserve C0/C1 and all valid matching evidence.
2. Release/tooling lane fixes the demonstrated Git-less worker and qualifies the exact current Ledger request. Other lane resolves the evidenced Analytics/lifecycle policy contract; coordinator advances a real saved-policy or installed user assertion.
3. Reuse matching qualified images and prerequisite results, assemble the compatible cohort with indexes/configuration/IAM/network/consumer versions, and use a fresh finite operation through the established path.
4. After convergence, prove actual admin and staff task workflows and affected connections. Record explicit failures and missing resources. Do not call a build, image or healthy stack a working Ledger feature.
5. Continue each pack from its first missing original assertion, following manifest dependencies and actual exclusive resources. Independent source work need not await unrelated runtime acceptance, but integrated feature proof needs matching deployed dependencies.
6. Close each whole pack only against its original applicable variants, actual version, actor and scope. Keep untested/deferred/blocked visible. When all required individual features are installed and accepted, freeze the combined version and run **one** complete product campaign. Rerun only failed/affected journeys after fixes; explain any broader requalification caused by a shared contract change.

Do not promise an unsupported completion date. Establish the actual remaining integration/resource work and report completed user actions, exact failures and next owners.

## Transfer contents and limits

The handoff archive contains this entry point, the coordinator's continuation, all current pack instructions, context snapshots, ledger and pack snapshots, Git refs/worktrees/patches, current Cloud metadata, selected sanitized acceptance/failure receipts and the role verification screenshot. `MANIFEST.sha256` authenticates the included files. `LOCAL_AND_PRIVATE_PRESERVATION.md` lists what must remain accessible outside the archive.

No runtime writes, source changes, deployment, test-account permission changes, cleanup or full-product tests were performed while preparing this handoff. No secret credential values, private runtime payloads, complete repository history, images, dependencies or database backups are included in the archive. Their existing locations and access requirements are retained so the next team can continue without rebuilding or losing them.

Definitions: `R = E:/vw/veyviz-mobile-app-v2/artifacts/veyviz-readiness-963d39125/resume-20261103-090312/resume-20261106-0015`; `P = E:/vw/veyviz-mobile-app-v2/artifacts/veyviz-readiness-963d39125/iam-role-save-diagnosis-20261103/installed264`.
