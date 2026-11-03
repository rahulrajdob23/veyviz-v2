# Veyviz artifact retention — 3 November 2026

The operator authorized the coordinator to decide what to preserve, consolidate historical artifacts into less space, and remove unnecessary copies. This is filesystem maintenance only; it authorizes no app test, deployment, Cloud submission, database recovery or credential change.

## Retained references

- Combined app source is on `codex/consolidated-stop-20261103`; source checkpoint before cleanup is `5a5e38e49ecb7945533a6d25af5b4df1ace7dad3`. Qualified source refs and images remain preserved. No Git object cleanup or cloud image deletion is performed.
- Small tracked reference records, the active `artifacts/veyviz-readiness-963d39125/ledger.json`, and `artifacts/architecture/latest/` remain in place. The obsolete tracked workflow-recovery source snapshot is removed from the working tree and remains recoverable from the pushed pre-cleanup commit. Git-tracked reports, original oracles and the revision257 closure under `docs/veyviz-packs/reconciliation-20261103/` remain usable.
- Private historical records and unique source are consolidated in `C:/secure/veyviz-consolidation-20261103/reference-records-20261103.zip`. Its `reference-paths.jsonl` maps original artifact paths and container members to SHA256-verified content, or to recoverable Git blobs. Byte-identical records are stored once.
- The latest labelled Android release v32 and latest Play internal installer v28 are retained in that archive. The previously verified debug/release APK baseline remains in `secondary-worktree-evidence.zip` beside it. Older APKs retain their checksums, release metadata and test records instead of every installable binary.
- Original credentials, signing material and private runtime originals elsewhere under `C:/secure` remain untouched. The reference archive can contain private records and must never be committed to Git or uploaded publicly.

## Removed copies

After archive verification, untracked historical source/build copies and records under the checkout's `artifacts` folder may be removed. Dependency links are excluded so cleanup cannot traverse into another checkout. Git history bundles are discarded only when every bundled tip is recoverable from the preserved Git source refs; unknown bundles are retained byte-for-byte in the archive. Temporary Git indexes and downloaded dependency/build caches are reproducible and discarded. Retired expanded monorepo build-source copies are also discarded: the inventory identifies 120 older copy roots by their workspace/package/TypeScript root files, outside the current programme. Their transient working trees are not retained in addition to the frozen source packages and preserved app/Git history.

Older source/evidence ZIP and tar containers are unpacked into the reference index rather than retained as repeated large packages. Their original checksums remain recorded and their non-cache member bytes remain recoverable. Recreating an old package is not guaranteed to reproduce its original compression bytes; its original remote source generation and checksum records retain their original evidentiary scope. Current-programme immutable source archives are retained byte-for-byte. No earlier check is promoted to acceptance of the newly combined source tree.

## Recover a referenced file

Inspect `reference-paths.jsonl` inside the ZIP for the original relative path. Container members use `original-archive-path::member-path`. Restore a retained file into a new destination using the standard-library utility:

```powershell
rtk proxy python tools/operations/restore-artifact-reference.py --archive C:/secure/veyviz-consolidation-20261103/reference-records-20261103.zip --path "ORIGINAL_RELATIVE_PATH" --output C:/secure/restored-reference.json
```

The utility refuses existing output files and verifies the restored bytes. Git-backed entries require the preserved repository objects. An original source-package container entry refers to its preserved members; select the relevant member rather than expecting byte-identical reconstruction of the whole old archive.

Historical local test/recovery scripts in the archive are evidence, not instructions to run a retired Windows service stack. Current app tests and server checks retain the Cloud/staging execution rules.

Final byte counts, archive checksum, verification outcome and actual cleanup result are recorded in the accompanying `artifact-retention-20261103.result.json` after completion.
