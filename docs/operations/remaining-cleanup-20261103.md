# Remaining Veyviz filesystem cleanup — 3 November 2026

The app programme remains stopped. This operation removed redundant workspaces and generated files; it did not implement, test, install or accept a feature.

C: now has 30.49 GB free, an increase of 16.56 GB during this pass. E: now has 50.39 GB free, an increase of 10.00 GB during this pass. Combined observed recovery is 26.57 GB this pass and 63.88 GB since the first recorded cleanup snapshot. These measurements include OS background activity; the user's earlier 60 GB C: baseline was not available for measurement.

Eight retired workspace roots and all eight old C: wrapper folders are gone. The main checkout's disposable dependencies/build outputs and Terraform downloads were removed while retaining state, locks and tracked inputs. Old Android caches, 30 superseded installers and old native build files were removed; selected latest installers and signing records remain. Private originals and the existing source index were compressed losslessly, without rebuilding an index.

The full app is only at E:/vw/veyviz-mobile-app-v2. The open chat retains a 2.7 MB sparse C: checkout with its instructions, skills and context, because the app cannot remove this chat's primary. The original small E:/vw/veyviz-handoff-20261102 bundle remains. The original user-owned legacy V1 repository remains outside the retired scratch folders, with 30 detached heads and 30 staged snapshots preserved in local Git refs before stale worktree metadata was pruned.

The three verified private archives now live under E:/vw-reference-archive/20261103, with protected permissions copied from the original private directory. Their C: copies were removed only after destination SHA256 matched. This relocated 6.02 GB off C: and is not counted as an increase in combined free space. The retired-workspaces ZIP has an ordinary original-path index; the main reference-records ZIP uses reference-paths.jsonl and tools/operations/restore-artifact-reference.py. Recovery instructions in artifact-retention-20261103.md have been updated. Another small verified ZIP retains the 322 loose legacy logs removed from E:/vw.

C:/secure retains credentials, signing material, selected installers, private originals and compact preservation audit indexes. Codex chat history (about 11.3 GB including its history database), shared installed-tool/model caches (about 7.1 GB) and unrelated user files were preserved. No credentials or private archives were pushed to Git.

One residue remains: E:/vw/integration/.gstack. Windows denies access to both enumeration and nonrecursive removal (error 5). Its wrapper contains nothing else. No ownership or access restrictions were changed to bypass that denial. All other selected old roots are absent.

Exact sizes, archive checksums and final assertions: remaining-cleanup-20261103.result.json. App code under apps/services/libs/deploy is unchanged by this operation. Existing uncommitted operator edits to recovery-pack documents remain separate from the cleanup commit. No app tests, Cloud submissions or staging effects occurred.
