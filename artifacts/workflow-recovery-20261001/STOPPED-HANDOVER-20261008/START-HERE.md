# Complete transfer package for the next Veyviz team

8 October 2026, Asia/Calcutta. **Implementation, deployment, sends and acceptance execution remain stopped by the user.** This package expands and corrects the original handover; it does not resume the work.

## 1. The 100-commit misunderstanding and the actual inventory

`release-v2-last100-commits.txt` was only a truncated log. It was not the total work history. Limiting the original preservation description to it was a handover omission.

This expanded inventory has **no commit-count cap**:

- Final recoverable-object audit: **7,148 distinct historical commits, including618 in the14-day window**. This includes3,703commit objects not reachable through ordinary branch refs, found by the read-only object audit. Many are rewritten/alternative history; these are not7,148new fixes or618accepted checks. The verified portable bundle includes these recoverable objects too.
- 3,445 commits reachable through the repository's refs.
- 3,467 commits when recorded reflogs and all registered worktree heads are included.
- 371 commits in the inclusive window beginning **24 September 2026, 00:00 +05:30**, across refs, reflogs and worktree heads. The date filter examines the full traversal, rather than stopping early at an older-dated ancestor.
- All 47 local branches and all refs, including remote-only refs.
- All 11 registered worktrees, including detached checkouts.
- Current uncommitted non-ignored files: 62 in the primary checkout and one R17 preparation file in `E:/vw/wf-r17`.
- 117,549 workflow artifact file locations with sizes and modification times, excluding the handover itself and known dependency/cache directories. This includes generated bundles, reports, fixtures, receipts and preserved source copies; it is a location catalog, not 117,549 independent acceptance results.
- 271 native dependency-workspace files with hashes and maintained/published-source comparison.
- 18 original/patched chart candidate files with hashes, including the late ninth template outside the previous eight-file patch manifest.
- 61 known external AI mock source/documentation/configuration file locations under `E:/Quadbridge/Veyviz/AI_MOCKS/testing_v2`, with hashes and no credential contents printed.

These counts identify available history and files. They do not prove that every commit was authored by this chat, that a branch was deployed, or that a timestamp is an acceptance result. Nothing was discarded because it predates the 14-day window: the full historical log and older branch/worktree inventories are retained too.

### Portable local preservation, completed

- [Complete repository history bundle](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/complete-repository-history.bundle):405.2MiB; Git bundle verification passed. SHA256 `33781f0c7d43dc4cdaa743308f77f32e22c80924bc49fd8a89e4f6c8b14c6fa7`.
- [Uncommitted/draft/native/AI source archive](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/uncommitted-drafts-and-native-source.zip):14.1MiB,426entries; ZIP integrity passed. SHA256 `7a831eec020c4f9b428248a8f01aaf43fbbc96e7a05d62e7cad6d5c35ebd478e`.
- [Portable backup receipt](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/portable-backup.actual.json), [source archive manifest](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/portable-source-archive-manifest.json) and staged/unstaged binary patches under `working-diffs/`.
- [Full history including recoverable object commits](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/full-history-including-recoverable-objects.tsv), [complete14-day history](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/full-14-day-history-including-recoverable-objects.tsv), and [14-day changed-file history](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/full-14-day-file-history-including-recoverable-objects.txt).

The next team should receive this entire handover directory, the source archives, original referenced workflow evidence/media, and separately authorized secure access. The bundle preserves Git source/history; the ZIP preserves identified noncommitted/copied source and governing/current-context files. **Neither archive contains the complete117,549ignored evidence/runtime/media file contents or `C:/secure` credential/checkpoint/overlay contents.** Those originals remain in their recorded locations and must not be deleted. No archive was published externally, no refs were changed and no source was merged while creating this transfer.

The first archive export hit Windows' command-length limit when passing thousands of object IDs; the corrected export supplies revisions through stdin and succeeded. The original object audit's exit code was not retained before that failure, so its receipt saysnull rather than pretending an exit status. The separate bundle verification and ZIP integrity checks did pass. No Git cleanup/GC was performed; recovered alternatives must remain available until reviewed.

### Uncapped history and file-level recovery

All links below are absolute local file links:

- [Full history across refs, worktree heads and reflogs](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/full-history-all-refs-worktree-heads-reflogs.tsv)
- [All 14-day commits, uncapped](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/full-14-day-history-all-refs-worktree-heads-reflogs.tsv)
- [14-day history with changed file paths](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/full-14-day-file-history.txt)
- [All reflogs](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/all-reflogs.tsv)
- [All refs](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/all-refs.tsv)
- [Fresh remote branch readback](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/fresh-origin-heads.actual.json)

## 2. What is merged, what is separate, and a correction to the earlier handover

A fresh read-only `ls-remote` confirmed published `codex/release-v2` at **`0dd8124a9500d7247e47feaff7797519b32fc5da`**. No fetch or ref update was performed.

The managed integration checkout is actually on **`codex/acceptance-integration`**, clean at that same commit. The local **`codex/release-v2` ref is behind at `aa74300825e893a9f659ffea354c91db386b7c6a`**. Its two missing commits are `a0b589ff37339542f564b9196626a044cdb172b7` and `0dd8124a9500d7247e47feaff7797519b32fc5da`. The earlier description that the checkout itself was on `codex/release-v2` was wrong.

Compared with the published release:

- 18 local branch tips are exact ancestors already included in its history.
- 19 further branches have no unmatched non-merge patches in Git's cherry comparison; their changes are represented under other IDs or their unique history requires merge-level interpretation.
- 10 branches contain unmatched non-merge patches that need deliberate review. They must not be blindly merged: some are evidence checkpoints, historical alternatives or aggregate changes already covered by a later fix.

The complete per-branch map, full IDs, fresh publication status and unique-history/file-difference references are in [BRANCH-INTEGRATION-MAP.md](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/BRANCH-INTEGRATION-MAP.md). Machine-readable counterpart: [branch-vs-published-release.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/branch-vs-published-release.json).

Important concrete dispositions:

| Work | Integration disposition | Still needed |
|---|---|---|
| Native sign-in provisioning and safeguards, `codex/customer-native-signin` at `3193425e415ba03ce0e83fc8248ac70d9fac0e03` | Exact ancestor of published release. | Actual tenant/onboarding/native login acceptance and corrected rollout, not another blind merge. |
| Recording retry, `codex/recordings-v05-retry` at `afeb7a117c0912f21eeed542ef5582b194a789f2` | One patch-equivalent commit; already represented by the release's recording fix. | Real playback/access/native workflow; do not duplicate the cherry-pick. |
| Policy Audit append order, `53a72655beb41c7de64c52e8eaa9e12e93a9e23b` | Exact ancestor. | Complete crash/concurrency/cross-feature acceptance. |
| Proxy address security, `03cfad41eb146e669fb9c6aa25b88b3ea3579fd6` | Two patch-equivalent commits. | Retain security behavior; no duplicate blanket merge. |
| Alerts read-scope, `72f0c5057ceb4b5199da8463646b56cff251a259` | One unmatched patch on its published review branch. | Reviewed integration/build/release plus global denial/state workflows. |
| Reports supported Chromium/customer layout/sandbox/build ordering, `00997ec8ec4ae5d639bd1a8bab2ee27e5dbb6df9` | Four unmatched patches on its published review branch. | Reviewed integration, security/runtime and fresh PDF proof, then appropriate rollout. |
| Acceptance evidence checkpoint, `5d4533816dfad5f6ace5db88b4b1ec16fa4529e1` | 34 unmatched patches relative to release. | File-by-file comparison: it is not an automatic 34-fix product merge. Preserve its evidence and any unreconciled source. |
| Acceptance recording identity, `c0724751e5d71525a975236b94ef3068bd161ffc` | Seven equivalent and four unmatched patches. | Review actual unique paths/contracts; directory name `customer-native-signin` does not identify its current branch. |
| Selected build evidence, `e1dfbf58fea3304e121b981a241a2ba69d686427` | Four equivalent and two unmatched patches. | Reconcile evidence/source state deliberately. |
| Tracked checkpoint, `91884cc48df0897c672e12a93f75387b584a5531` | One unmatched patch. | Review retained primary changes against integrated code. |
| Meta WhatsApp, `2f01f09f85093d345f48d6eaec8c181a0ea63e1c` | Eight equivalent and one unmatched patch. | Review remaining template/provider change and actual N09 delivery contract. |
| Realtime demo, `a42a8ac7978b4c8ddae3fdd31ad73c9007955761` | One equivalent and one unmatched patch. | Determine whether historical demo work belongs in the accepted product; do not assume. |
| Sidebar staging fix, `264127fe90438612e11d09a37036f9e6bd4bdcd4` | One unmatched patch. | Check current access/navigation implementation before adding older behavior. |
| AI prep, `9c486097c866727dc9eaedcd7c8fc41a9f451737` | Two unmatched patches. | Review with the registered-client/input contract and newer integration. |

“Included in history” does not mean a later commit could not change the same code. “Equivalent patch” is textual, not runtime equivalence. All integrated changes still need the intended revision's tests and deployment proof. The requested complete merge of all accumulated work has **not** been achieved.

## 3. Every checkout, uncommitted file, copied app and draft source

[WORKTREE-MAP.md](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/WORKTREE-MAP.md) lists every actual path, branch/HEAD, changed-file count, status and file-hash manifest. Do not archive or delete these locations during transfer.

- The primary detached checkout retains 62 changed files across Web, permissions, socket handling, Alerts, Forensics, LPR, Recordings, Reports, deployment tools, evidence and context. Its Git index remains exactly `7edde046c5a4907714ecf47ada189d6c2ff9c3033ebbf92f3c3f47c1f3b71024`.
- The detached R17 checkout retains `.r17-native-prep/canonical-build.json`, hashed in its manifest.
- The held chart compatibility source is **outside the clean managed checkout**, under `execution/baseline/iam-successor-runtime-20261008/final-runtime-compatibility-source16/original/` and `patched/`. Its clean checkout status does not mean these drafts were integrated. [Candidate file inventory](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/uncommitted-chart-candidate-files.json) covers both versions, including the ninth handwritten NetworkPolicy template omitted from the old eight-file patch.
- The native installed-development app uses `execution/native-device/dependency-workspace/apps/mobile`, not simply whichever branch an agent inspects. [Native comparison](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/native-workspace-vs-maintained-source.json) covers 271 files. Initially244 raw byte differences versus Git blobs were found; **all resolve to equality after CRLF→LF normalization**. Do not report those as244 missing product fixes. One file differs from the primary checkout: `RecordingPlayerScreen.tsx`, whose retry fix already matches published release. Normalized equality is explanatory, not permission to bypass exact execution hashes.
- Known external AI mock inputs/tools are indexed in [external-ai-mock-source-locations.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/external-ai-mock-source-locations.json). `E:/Quadbridge/Veyviz` itself is not a Git root. These source locations and their configuration dependencies must be preserved separately.

The inventories and verified archives preserve source, history and integrity references. They **do not physically back up every ignored runtime/evidence/media file, transfer private keys or make CurrentUser-DPAPI checkpoints portable to a different Windows user**. The next team needs access to original artifact storage and secure custody. Do not delete anything merely because it is absent from Git.

## 4. Acceptance and implementation continuation information

The full technical narrative is [HANDOVER.md](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/HANDOVER.md). It covers actual source fixes, all disciplines, build IDs/digests, approved Terraform effects, held Helm effects, the last failed real runs, cleanup/original-state proofs, approvals, credential paths, user instructions and the execution mistakes.

The [133-family appendix](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/ACCEPTANCE-133-APPENDIX.md) contains every required journey/result and recorded evidence/limits. **111 recorded Pass,22 open** remains unchanged. These are family counts, not all role/device/failure variants or completed staging deployment.

The original governing documents remain necessary:

- [Implementation and recovery plan](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/IMPLEMENTATION-AND-RECOVERY-PLAN.md)
- [Dynamic acceptance matrix](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/DYNAMIC-ACCEPTANCE-MATRIX.md)
- [Jev orchestration plan](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/JEV-ORCHESTRATION-PLAN.md)
- [Current task](E:/vw/veyviz-mobile-app-v2/context/CURRENT_TASK.md), [lane registry](E:/vw/veyviz-mobile-app-v2/context/ACCEPTANCE_LANES.json), [project](E:/vw/veyviz-mobile-app-v2/context/PROJECT.md), [runbook](E:/vw/veyviz-mobile-app-v2/context/RUNBOOK.md), [decisions](E:/vw/veyviz-mobile-app-v2/context/DECISIONS.md).

The old102/133execution-guide snapshot is stale. Use the coverage ledger for family status. Do not rerun accepted families without a named regression, and do not treat local acceptance as proof that all its source is in the deployed image.

### Required source and contract orientation

| Concern | Maintained source / rules to inspect | Existing proof and continuation context |
|---|---|---|
| Human login, roles, tenant onboarding | `services/iam/src/clients/keycloak-admin.service.ts`, `tenant-client-reconcile.main.ts`, `services/tenancy/src/tenant-operation.engine.ts`, API Gateway auth/IAM controllers | Future tenants must receive automatic native-client setup; default Keycloak account roles are not product grants. Existing admin and viewer are distinct. No machine-as-user substitution. |
| Drawing/rules and AI fetch/apply | `services/topology/src/services/drawing-revisions.service.ts`, `measurement-config-delivery.service.ts`, `topology-sync*.ts`, `ai-sync-report.service.ts`; `services/device-identity` | AI mock sends realistic registered-client input through MQTT notices and actual authenticated fetch/apply/callback contracts. A nonexistent AI-worker HTTP endpoint is not required. Preserved D/AI passes do not close C01/C02. |
| Alerts, Dashboard and policy audit | `services/alerts/src/app.service.ts`, `apps/web/components/dashboard/hub-dashboard.tsx`, `services/policy-audit`, Web alert stream/socket access | Alerts read-scope review branch is still separate; whole permission and cross-feature flows must verify unchanged denied owner state and audit truth. |
| LPR and notifications | `services/lpr/src/domains/lpr-authority.service.ts`, `lpr-read.service.ts`, `lpr-write.controller.ts`; `services/alerts`/integration services | LP10 and N09 open. Exactly approved recipients/messages/media/time. Provider acceptance uncertainty forbids blind repeated sending. |
| Watchlist/Face Search | `services/watchlist`, `services/forensics`, Gateway Forensics facade/controllers | W/F families recorded passed; C05/C06 require real media/search/report and allowed/denied/native integration. |
| Recordings/media | `services/recordings`, Gateway media routes, `apps/mobile/src/redesign-v2/more/RecordingPlayerScreen.tsx`, native video surfaces | Preserve human private proxies; separately test SDK signed expiry/refresh. V02/V05/V08 remain open. |
| Analytics/Reports | `services/analytics`, `services/reports/src/services/report-pdf.renderer.ts`, Web Analytics/Reports surfaces | All A and R01–R17 recorded passed, R18 open. Fresh actual PDF image/security/export/every-page visual/accessibility proof remains. No tenant-wide recipient bypass of site assignments; no repetition. |
| Release and rollback | `tools/deploy/invoke-veyviz-staging-deploy.ps1`, `assert-retained-runtime38.mjs`, Helm runtime generator/templates, exact retained native jobs | Only staging, canonical Cloud Build/Terraform/Helm. Two selected images were not two changed workloads. Hold broad effects until full compatibility proof. |

Source locations are orientation, not runtime proof. For unfamiliar implementation links use the existing Archex index if callable; for a known route/symbol use a bounded exact search; source and real execution establish behavior. Keep QMD to indexed documentation. Jev evaluates bounded uncertain choices, not code or completion. Models requested: Luna high for simple work, Sol6.1high for execution, Astra medium maximum for focused exceptional guidance. Preserve Ponytail and RTK, and do not rebuild indexes or invent a new orchestration framework.

## 5. Exact remaining execution state another team must not rediscover

| Lane / IDs | Last actual outcome | Retained concrete entry point / caveat |
|---|---|---|
| Release B01/B03/B04/B05 | Foundation saved-plan apply passed; corrected application Helm release did not complete. Last retained Hub141/Tailscale99 observation is historical, not fresh live health. | Runtime compatibility `handoff21.NONFINAL.actual.json`; original/patched sources and full-resource20 failure. Final held nonce/policy comparison not passed. Existing IAM build/signing IDs in main handover; no duplicate jobs. |
| Permissions P01/P02 and LP10 | Latest analytics01 genuine refresh succeeded but page origin was null (`about:blank`); failed before full93API matrix. Independent cleanup passed; Audit now4531. | `execution/permissions-p01-20261008/analytics01-independent-closure.actual.json`; `analytics02` is partial, not sealedREADY. Correct same-origin bootstrap without weakening guards. Alerts read mutation fix is a separate integration prerequisite. |
| P03/P05/P06 | Full expiry/revocation, accessibility and race/scope journeys not closed. | Recorded source fixes and accepted component evidence are insufficient; no claim that a prepared permission runner already covers every device/action. |
| Recordings V02/V05/V08 | Main/cold playback unfinished; successor10 prepared. | `execution/recordings/V05-successor-20261008-10.READY.json`; captured Audit4504 and owner/IAM/Legal preimages are stale. Fresh exact admission required; recorded3830MiB reservation/exclusive lease. |
| Reports R18 | Corrected native Reports build succeeded; exact origin qualified. Runtime sandbox/credentials/egress and new customer English/Arabic PDF proof remain. | `execution/reports-independent-20261007/reports-exact-image-native-pdf-20261008-r01/HANDOFF.json` and `ROOT-NEXT.md`; observer alone deliberately leaves staging/security acceptance false. Native principal boundary probe is unfinished. |
| N09 | Exact messages/time/footer/recipients approved; no real send or receipt recorded for this round. | Retained N09 approval/sender evidence in artifact catalog; actual corrected runtime, isolated policy/media/event/provider callbacks and recipient confirmation required. Stop currently forbids sends. |
| Native V08/C06/P05 | Real Veyviz app auth/playback/accessibility unfinished; known device/app and approved Metro setup retained. | Native app `ai.veyviz.mobile.v1`; dependency workspace and source hash comparison above. Fresh ADB/app/session state needed after an explicit resume; Chrome proof is not native proof. |
| C01/C02/C03/C05/C06/C07/C08 | Full integrated main/cold, recovery, role/native, concurrency/rollback/soak acceptance unfinished. C08parent10 failed before main/cold on historical clone's missing maintained schema. | `execution/cross-feature-c07-c08-20261008/parent11-ROOT-READY-handoff.json`; existing001+002migration is already in maintained product path. READY11 not run. No arbitrary live DDL fix or component pass promotion. |

The complete22 IDs and exact oracles are in the main handover and appendix. They are not all blocked by one local harness or one cloud release. Heavy local workflows share one exclusive lease and measured memory; independent source/remote work can be coordinated without overlapping files or invalidating evidence. This was not done reliably enough during the original work.

## 6. Artifact navigation without dumping everything into context

Use [artifact-directory-summary.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/artifact-directory-summary.json) first, then [all-workflow-artifact-locations.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/all-workflow-artifact-locations.json) to locate exact saved inputs, runners, output prefixes, source freezes, PDFs and independent receipts. It is intentionally a machine-readable catalog, not a request to read117,549files.

Key directories include `execution/baseline`, `permissions-p01-20261008`, `cross-feature-c07-c08-20261008`, `recordings`, `reports-independent-20261007`, `reports`, `analytics`, `lpr-watchlist`, `applying-human` and `native-device`. Historical failures remain failed; later qualified cleanup does not erase them.

For each attempted successor the next owner needs the exact source/hash manifest, actual owner originals, role/capability scope, already consumed authentication effects, retained terminal result, fresh process/memory admission and independent reader. Do not repair a stale READYpacket by editing a count. Genuine CurrentUser-DPAPI checkpoints must be consumed through their existing authorized lifecycle, not decrypted into prompts or transplanted as fake sessions.

## 7. Secure and operational transfer boundaries

- Approved admin/viewer credentials remain in `C:/secure/staging-creds.txt`; viewer username `rahulrajdob1994@gmail.com`. Credentials were not read or copied for this expanded inventory.
- Existing staging credential file: `C:/secure/veyviz-staging-terraform-sa.json`; runtime overlays and DPAPI checkpoints stay under secure custody. Do not create replacement keys or globally change auth to make a test run.
- Only deployment target: `veyviz-staging`, GKE cluster `veyviz-staging-gke-asia-south1`, namespace/release `veyviz-staging`, public hosts `staging.veyviz.com` and `ingest-staging.veyviz.com`.
- Canonical post-rollout checks, after healthy convergence and only on explicit resume, are the existing runtime SLO/security check, `auth-entry.spec.ts` and `prod-matrix.spec.ts`, with the approved environment/credential inputs from the runbook. Health alone cannot accept the remaining families.
- User approvals exist for specific local grants/fixtures/flows, confirmed narrow release, exact Terraform effects and reviewed N09 messages. They do not authorize arbitrary new grants, DNS/traffic/secret changes or unrelated external sends. The current stop overrides continuation.
- Local workers were interrupted; saved automation status isPAUSED. Side-chat live status isunknown because my cleanup broke the connector. Restore/verify the control channel before making any activity claim; do not silently restart execution.

## 8. What this package corrects and what remains incomplete

This package corrects the100-entry history cap, the mistaken managed-branch description, the local/remote release-ref distinction, the lack of a full per-branch/worktree map, draft source outside clean checkouts and apparent native byte differences caused by Windows line endings. It preserves older history rather than ignoring it.

It does not claim that all work is merged, that all files are physically backed up, that all111passes were reaudited, that all role/device variants are enumerated by133, or that the remaining22are only tests with no implementation left. Maintained chart compatibility, Reports native security proof and some execution harness/UI work remain incomplete alongside real workflow testing.

The next team's detailed instructions, factual failures, approvals and continuation pointers are now in the linked documents and inventories. A short chat reply is not the sole handoff. No implementation, merge, deployment or product test was performed while producing this expanded package.
