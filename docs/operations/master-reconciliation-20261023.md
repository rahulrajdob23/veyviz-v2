# Master reconciliation — 23 October 2026

## Authorized scope

Merge consolidated source into remote `master`, preserve the thirteen peer-policy reverts and the narrow HD correction. No staging deployment, device operation or connector-bundle operation is authorized by this reconciliation.

Inputs:

- Remote master: `5e146dd6274f4ee7a1513274cced1c0b2844d7b1`.
- Consolidated branch: `codex/staging-acceptance-20261011`, `14666ca14b6a65d2bd2f3b79a40d2431a40c7d48`.
- Common ancestor: `723a2d2559a4a72bd5bef28b5e07285431258d98`.
- Peer-policy removal: `f78a9b5ff3f033c4798398957313a2d393efaad8`.
- HD correction: `dc5a3b7a5d038fe8e9ca3eb165c4979489ee5f2c`.

## Four master commits reconciled

| Commit | Intent | Resolution |
|---|---|---|
| `30648203e50e37c4722ff0dce5d4a21a0e4a9712` | Group repeated detections into incidents | Already retained and subsequently corrected in consolidated Alerts, Gateway and Web. Keep newer consolidated implementations. |
| `da0d0ff23aec8637df6460913326afd7c91fbe71` | Align incident summaries across views | Summary selection, history, realtime incident fields and media handling remain, with newer labels, authorization and projection corrections. Keep consolidated implementations. |
| `f7069b76770e982a18a6ad2f909fb6bebaf09932` | Match counts using external camera ID | Consolidated Gateway already prefers `camera.cameraId` over registry `id` for request and response mapping. Original strengthened fixture and assertions remain. |
| `5e146dd6274f4ee7a1513274cced1c0b2844d7b1` | Merge the camera-count work into master | Preserve ancestry in the new two-parent merge; no additional application change required. |

Two bounded independent source reviews covered all 12 master-touched Alerts paths and all 24 master-touched Web/Gateway paths. Root reviewed the remaining two signing-policy paths. Normal merge preview reported 20 conflicts; blindly preferring old master content would regress newer code.

Alerts evidence includes incident identity and severity, deduplication, redrive, notification suppression, scoped list/detail/count/backfill and all original grouping assertions. Newer corrections include long-running incidents, write-free scoped reads and transactional projections. Gateway retains the external-ID fix at `live.service.ts` request/projection mappings and the differing-registry-ID fixtures in `live.service.spec.ts`. Web retains incident summaries, event history, realtime aggregation, incident counts and the HD timeout guard.

The old master signing change adds a Keycloak vulnerability exception expiring on 5 October. Consolidated source deliberately removes it after vendor remediation (`be7bb2631`, `3fea6d382`) and retains stricter policy tests. Reconciliation does not revive that expired exception.

## Merge result and verification

The reviewed merge has remote master as first parent and consolidated source as second parent. Its application, test, configuration, workflow and tool blobs are byte-for-byte identical to consolidated `14666ca14`; only this record and the current-task handoff are added/updated. This is a source-preserving merge, not a new application implementation.

Before push, verify both parents are ancestors, all four master commits are reachable, the peer-policy revert and HD fix remain ancestors, and every non-documentation blob equals the consolidated input. Recheck all 75 net peer-policy paths against the pre-merge checkpoint: 72 remain identical; the only three differences are the separately reviewed HD regression test and Web-check dependency-closure correction. CameraCard itself must remain identical to the verified consolidated HD implementation. The original thirteen commits remain in history, but their withdrawn changes stay absent from the selected source tree.

The authoritative working folder remains `E:\vw\veyviz-mobile-app-v2`, now on `master`. The mobile worktree remains untouched. The consolidated topic branch is retained as an archival input; it does not need a second merge or a history rewrite.

GitHub workflows were inspected for deployment commands. Cloud Build trigger inventories in configured `asia-south1` and `global` locations were empty. No release command or runtime mutation is part of this operation. Pushing master does not itself establish deployment or product acceptance.

No application tests or builds were rerun: application source is unchanged from the reviewed consolidated tree. Existing acceptance evidence keeps its recorded scope; no additional family completion or runtime readiness is claimed. Exact Git reconciliation receipts remain locally under `artifacts/master-reconciliation-20261023/`.
