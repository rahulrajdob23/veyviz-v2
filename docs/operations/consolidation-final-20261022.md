# Source consolidation â€” 22 October 2026

HISTORICAL MERGE RECORD: the human later withdrew all thirteen peer-policy changes. They are reverted from current source in both local/pushed branches; unrelated fixes remain preserved. Use [the current restoration record](restore-streaming-197-20261022.md), not this historical merge, for release scope.

Authoritative folder: `E:/vw/veyviz-mobile-app-v2`.
Repository: `https://github.com/accumenbridge/veyviz-mobile-app-v2.git`.
Branch: `codex/staging-acceptance-20261011`.

## Preserved and merged

- Starting combined commit: `ad26a0f0bf0aafa8fcfb2866af485698844a5e12`.
- All15 previously uncommitted files checkpointed and pushed in `94bb5a5cb234e7375d4e5aecd20f15a8a2ff01a7`. This includes the two previously untracked notification-routing helper/test files. All12 original source/test files were byte-preserved before checkpoint; task/status documents were corrected without deleting their Git history.
- All13 commits from `codex/product-owned-peer-policy`, through `8a59d6218b82cb7e65088affd9548540f01b94bc`, merged in `57df26a544fdc0f34c3f66957048fb77ec4126ba`. Both the checkpoint and peer head are merge parents. No textual conflicts occurred.
- Verified all15 checkpointed Git blobs remain identical in the merged commit. All13 peer commits and mobile checkpoint `4881d69e8d0d34df572186e9a646686e38b43965` are ancestors of the merged commit.
-74 of the75 peer-changed paths remain byte-identical to peer HEAD. The sole integration correction is below; the original peer version also remains preserved in merge-parent history.

## Review correction and documentation

Peer preparation had changed the existing Windows wrapper normalization to `replace(b'\n', b'\n')`, a no-op. The authoritative staging wrapper contains72 CRLF lines while its committed representation uses LF. Restored the original CRLFâ†’LF comparison, limited to the two named PowerShell wrapper/dispatcher files; every other executor control still requires exact bytes. Actual read-only source-byte comparison confirms equality after only that normalization.

Reviewed Analytics stale-response handling, Settings confirmed-recipient/ambiguous-save handling and Watchlist clearing notes across editor, Gateway schema, owner schema and store. No additional confirmed introduced defect found in those12 files. Existing tests do not establish all rendered UI variants; no staging acceptance is awarded from source review.

Updated stale task/checklist state to the independently proved staging197 result. Preserved earlier checkpoints as historical records, qualified the old619 helper-byte statement with its historical scope, and repaired three BEL-corrupted artifact links in the sweep report.

## Verification

- Git object connectivity check passed: `git fsck --connectivity-only --no-dangling`.
- Exact file/ancestry proof: `artifacts/consolidation-20261022-final/preservation.actual.json`.
- Original working patch, untracked copies and SHA256 manifest retained privately under the same artifact directory. No raw credentials or enrollment tokens were added to Git.
- Consolidation checks satisfied across two builds at exact source57df26a5. Original af365465 passed all seven control/dependency/Gateway/signaling/Analytics/Web/render groups (Gateway163 tests and build); its aggregate remains FAILURE because the final gate omitted the added Watchlist dependency. Supplemental d507827a-254b-4141-b89f-a0ae64225967 SUCCESS: all four steps,48/48 Watchlist tests, build, direct original-provider/source/timing verification and evidence retention passed. The generator now explicitly waits for Watchlist. Earlier cancelled and SDK-without-Python packets never ran the Watchlist tests and remain preserved. Final verifier uses the existing Node image. Correlated originals are under artifacts/consolidation-20261022-final/. These results prove source integration only, not finite release admission or staging acceptance.

## Deployment boundary and retained folders

This task consolidates source only. Staging remains the separately verified revision197; the new Analytics, Settings, Watchlist and peer-policy changes are not claimed deployed or tested in staging. A future peer-policy release must retain and hash-bind the actual Cloud-rendered candidate with all five policy checksums; committed template bytes alone are not that candidate.

Retained worktrees:

- `C:/Users/rahul/.codex/worktrees/mobile-final-apk/veyviz-mobile-app-v2`, branch `codex/mobile-final-apk-20261013`, head4881d69e8; clean, remote head verified and included in combined history.
- `E:/vw/veyviz-peer-policy`, branch `codex/product-owned-peer-policy`, head8a59d6218; clean, remote head verified and now included in combined history.

No worktree, source branch, connector package or existing staging feed was deleted or changed by this reconciliation.
