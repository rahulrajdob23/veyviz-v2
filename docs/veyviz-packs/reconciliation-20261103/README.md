# Veyviz stopped programme: consolidated source and preservation

User stopped feature work and ordered Git consolidation, push, and removal of unnecessary agent-created worktrees and generated files. No new builds, tests, releases, fixtures or permissions were started for this task.

## Code and Git

Main retained checkout: E:/vw/veyviz-mobile-app-v2. Consolidation branch: codex/consolidated-stop-20261103, based on the existing all-pack integration 80fc34d2a. It includes every formerly uncommitted main-checkout source change, the R3 recovery bundle, and the exact secondary-checkout I4 notification owner, U5 playback, and I1 migration changes. The three secondary preservation commits were applied without conflicts. These combined sources have not been qualified together.

The latest D1 composition ff0d4ec2877be4a14e657f00453ef4f6aaa482b3 is now reconciled into this branch, along with the latest qualified I5 application/infrastructure source and E1 timestamp fix. Its old branch remains a historical reference only. The reconciliation combines intended feature changes with existing other-pack code; it does not replace the integration with a native subtree. See coordinator-source-reconciliation.md and d1-combined-source-accounting.json. The combined sources remain untested.

All 238 selected source refs were verified against GitHub after the first atomic push, including 24 otherwise-unreferenced commits recovered from artifact references. See remote-verification.json, additional-source-preservation.json, checkpoints.json and worktrees.before.json for exact commits and file hashes. No force push, main-branch merge or release was performed by Git consolidation. Private keys, credentials, saved Terraform plans/state and decrypted evidence were excluded from Git.

## Installed product

The already-running job a718f32e-c30e-4b2b-a355-1daabe9f870d completed SUCCESS, all 17 steps, at 03:03:51.228558 UTC on 3 November. Installed Helm revision 257; all 11 affected Deployments ready and old affected Pods absent. The approved I5 keys and scoped service connections are installed. See STOP-HANDOFF.actual.md and full-I5-install-closure.authenticated.actual.json for exact images and authenticated closure.

This closes installation only. I5 focused user tests, all original actor/race/restart variants and the final combined product campaign remain unfinished. C0/C1 are closed; no full execution pack acceptance was added. The ledger.snapshot.json is a Git preservation copy of the single operational ledger under artifacts/veyviz-readiness-963d39125/ledger.json, not a second active ledger.

## Disk cleanup

Seven redundant C checkouts were fully removed; a further mobile checkout was mostly removed but left residual files. C free space increased by 8,138,735,616 bytes at the recorded observation, after preserving unique ignored evidence and both mobile APKs in a verified private archive. Six managed checkouts were removed through the app's recoverable archive route. Stale worktree registrations were pruned after remote verification.

Cleanup is incomplete. The app refuses to archive this chat's primary C checkout. Automatic execution policy rejected removal of E generated folders, then rejected narrower obsolete-cache and file-only temporary-index deletion commands, each with only “blocked by policy”. No bypass was attempted. See cleanup-result.json, disk-inventory.before.json, artifact-disk-inventory.json and disposable-indexes.json for exact remaining locations. The largest E usage is older artifacts (about 36 GB), especially workflow recovery (12.1 GB), mobile release (6.2 GB), N100 release (3.7 GB), and operator-label work (2.6 GB); these include source copies, generated files and unique evidence, and were not blindly discarded.

Credentials and private runtime originals remain in C:/secure. The operator recovery bundle, older v1 repository, primary Git database, qualified images and unique evidence remain intact. No cloud images or deployment resources were deleted.

## Completed artifact compaction — supersedes the earlier artifact cleanup blocker

The 36.23 GB artifact tree is now 5.6 MB, with required historical material retained in a verified 4.87 GB private archive. Observed E: free-space gain was 36.34 GB. The original tracked workflow snapshot is removed from the working tree and retained in Git history. See docs/operations/artifact-retention-20261103.md for exact decisions and recovery. This completion covers artifacts, not unrelated remaining C/E worktrees or folders. App acceptance and staging remain unchanged.
