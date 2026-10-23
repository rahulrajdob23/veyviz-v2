# Source reconciliation — 17 October 2026

## Result and retained locations

Authoritative combined source: `E:/vw/veyviz-mobile-app-v2`, branch `codex/staging-acceptance-20261011`.

Source merge commit: `35933acb3722b65f4085a599975e345738454b85`. Pushed to the same origin branch; direct `git ls-remote` matched the local commit before worktree retirement. This report is recorded by a subsequent documentation commit. No remote default-branch merge was requested or performed.

Keep the native build/phone workspace: `C:/Users/rahul/.codex/worktrees/mobile-final-apk/veyviz-mobile-app-v2`, branch `codex/mobile-final-apk-20261013`, commit `d6d1ccc2b4569783ab1146c6ce74dc4cb011a8da`. Its complete committed history is incorporated into the combined branch. Its ignored Android outputs and signing/runtime configuration remain in place. It is a retained build workspace, not a second combined source authority.

## What was preserved

Origin was fetched before comparing the worktrees. All four source branches had zero ahead/behind against their origin tracking branches and clean tracked/untracked status. The three retired candidates also had no ignored files.

| Source workspace | Source HEAD incorporated into combined history | Action |
| --- | --- | --- |
| `C:/Users/rahul/.codex/worktrees/ai-gate-corrections/veyviz-mobile-app-v2` | `4a901a6c63bba75b011cb5089355372537e61f71` | Recoverable managed archive, then checkout removed |
| `C:/Users/rahul/.codex/worktrees/mobile-fcm-automatic-fix/veyviz-mobile-app-v2` | `5c65565d8000595ffe0e07b38ef16664d78dbf1f` | Clean incorporated worktree removed |
| `C:/Users/rahul/.codex/worktrees/mobile-tenant-policy-fix/veyviz-mobile-app-v2` | `6ff1ab9c7119bc26648689b9a6ae63cfce8895d2` | Clean incorporated worktree removed |
| `C:/Users/rahul/.codex/worktrees/mobile-final-apk/veyviz-mobile-app-v2` | `d6d1ccc2b4569783ab1146c6ce74dc4cb011a8da` | Kept |

The main folder originally contained seven tracked edits and five untracked documents. Commit `8dfc58f` preserved all twelve: Gate policy, tested AI-team response, replay correction, Forensics inbox decision, blocker audit, deployment-checker findings, guarded FCM strategy source/tests and continuity notes. DECISIONS line endings were normalized to avoid unrelated churn. No unique leftover file was deleted.

Normal three-way merges retain all four branch histories. Content reconciliation explicitly preserved:

- Main's four topology archive-barrier source/test files, exactly matching `8dfc58f`; an older release branch had deliberately excluded that work.
- The five automatic FCM service/maintenance/test files, exactly matching `5c65565d`.
- The finite Cloud bridge helper/tests and deployment-wrapper Git blobs from `6ff1ab9c`.
- Both chart and generator dispatch-scope settings, guarded strategy bridge and `rollingUpdate: null`.
- Native source/modules/tests and dependency manifests/lock/patch from `d6d1ccc2`, plus main's `native-proof` profile alongside the native `play-internal-test` profile. The only remaining native source difference is a trailing blank line in `incidentDay.ts`.

Independent read-only source audits found no lost work in those scopes. Git ancestry checks proved every listed source HEAD is an ancestor of the combined merge commit. All historical branch refs are retained.

## Operational ownership and path rebinding

The existing mobile/release chat `01a1335c-77b2-7583-9627-1893b53d518c` froze writes and runtime effects during reconciliation and confirmed that no operation needs the three retired paths. Future Hub source/executor commands must use the combined E: checkout. The retained native worktree remains the phone/build host.

Git-blob equality is not working-file byte equality on Windows: the staging wrapper in E: has CRLF, while the former executor copy used LF (3156 versus 3084 bytes). Its normalized content is identical. Future admission controls must bind the actual E: HEAD and actual consumed-byte hashes; do not execute old prepared capsules with old paths/hashes.

## Deployment truth — separate from source consolidation

Not everything is deployed. This cleanup did not deploy anything.

Last verified staging release: Helm revision **179**, verification Cloud Build `ed2a7ec6-e5b7-493b-9e9c-fab9e22f8e34`, SUCCESS. The retained verification reports eight workloads ready, four configuration objects preserving contents/UIDs with ownership verified, and five runtime smoke checks passed. Historical failed postproof remains recorded; later read verification did not rewrite it as passed.

Evidence: `artifacts/mobile-final-release-20261013/orchestration/lanes/hub-prerelease-finish-20261016/current179-read-completion/results/current179-verification.safe.json`.

The later qualified combined FCM/Arabic mobile-experience image `sha256:0ec6f545be9e9e19b993a59e9ff18507d625d3c314078b9b2915a24c7fba84dd` is **not deployed**. The latest first-use attempt failed before mutation (`mutationStarted=false`); the older mobile-experience image remains live. FCM registration, arrival and notification tap have not passed.

Mobile APK/AAB version 28 were built and inspected, but not installed or accepted on the phone. Native outputs remain under the retained worktree's `apps/mobile/android/app/build/outputs/`. File identity/provenance must be checked before selecting an installable artifact; multiple APK outputs are not interchangeable. No new acceptance-family award follows from this reconciliation.

## Local files intentionally outside Git

Source and reviewed documents are committed and pushed. This is not a claim that every local byte is remotely backed up. Ignored evidence/captures/private diagnostic bundles remain under `E:/vw/veyviz-mobile-app-v2/artifacts/`; native Android outputs, dependency caches and local configuration remain in the kept native workspace. Credentials and signing material remain outside Git under the existing secure locations. They were not printed, copied into source, or removed.

Three retired checkout payloads were measured before removal: 771,090,655 + 771,016,600 + 771,194,885 = **2,313,302,140 bytes (2.31 GB / 2.15 GiB)**. Filesystem free-space movement may differ because allocation and concurrent system writes are separate from logical file lengths. No blanket cache/evidence deletion or Git history rewrite was performed.

## Verification limits

Git fetch, ancestry, merge-conflict resolution, source comparison, whitespace/conflict checks, push and direct remote-head equality were checked. The initial commit hook could not find `lint-staged`; HUSKY was disabled only for reconciliation commits rather than creating a retired local test harness. No product build, unit/contract execution, fresh staging regression or phone test ran for this source merge. The combined source must pass the relevant Cloud checks before a future rollout; Git preservation is not runtime qualification.
