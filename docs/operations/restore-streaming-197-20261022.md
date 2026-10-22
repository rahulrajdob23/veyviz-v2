# Restore revision197 streaming, 22 October2026

The human explicitly withdrew the peer-policy release and ordered restoration of197 streaming, removal of the thirteen peer-policy changes from local/remote source, and no connector-bundle operations. This supersedes the prior198 postproof continuation.

## Source restored and pushed

- Authoritative folder E:/vw/veyviz-mobile-app-v2, branch codex/staging-acceptance-20261011: revert f78a9b5ff3f033c4798398957313a2d393efaad8. All75 peer-change paths are blob-identical to pre-merge94bb5a5cb. The two later peer-checker code/test hunks were also removed. All12 unrelated pending repair code paths and three checkpoint documents were preserved.
- Peer folder E:/vw/veyviz-peer-policy, branch codex/product-owned-peer-policy: revert b9d61c58d14a63cc63092ae82f539e98bf0bac38. Entire tracked tree equals pre-peer ad26a0f0bf0aafa8fcfb2866af485698844a5e12, tree dabe0b949942e908af53b6ff26ff1b769ed3509c.
- Both are ordinary revert commits pushed normally. Historical commits remain in Git history; their code changes are removed from current source. No reset, force-push or connector-bundle operation.
- A separate Sol6.1 MEDIUM read-only explorer independently verified actual HEAD/remote equality, all75 net peer paths and the76-path union across all13 commits (one transient YAML file absent on both sides), all12 unrelated repair code blobs, removal of the later checker/test hunks, and exact peer-worktree pre-change tree equality. Zero source mismatches were found. Root-owned restoration/status documents are the only subsequent changes.

## Runtime restoration

- Original197 postproved release: global54720af5-36a8-48c5-9273-e546e1688b8c. Reuse its retained images/configuration without rebuilding.
- Astra reviewed native Cloud Build/Helm rollback. The canonical wrapper has no ready rollback operation; its obsolete rollback helper was not used. Run existing pinned toolchain with native helm rollback197, no hooks, waited readiness,30-minute timeout. No laptop Helm/Kubernetes effects and no new deployment controller.
- Initial asia-south1 API submission was rejected before job creation by regional E2_HIGHCPU_8 quota. Original rejection retained. Astra recommended unchanged packet in the previously successful global location.
- Global e80d1341-5811-4aed-80f3-85e0a05a7f07 executed exactly one rollback. Helm returned success; revision199 deployed and chart/config/manifest/hooks matched197. The job remains FAILURE because the immediate Gateway snapshot had one ready instance while two were desired. Original failure and effect records are preserved; no second rollback was dispatched.
- Read-only Cloud350b5b3c-547e-438e-a319-8000c250f4eb SUCCESS subsequently verified deployed199, exact197 content hashes, all35 controller UIDs, all seven affected workloads ready and their named container image digests. Health and login returned200. This verification made zero runtime mutations. Safe proof: artifacts/peer-policy-restore-197/readonly-outcome.safe.json.
- Before mutation: require actual198, compare retained197 chart/config/manifest/hooks hashes to original197 proof, verify six image digests exist and preserve35 controller UIDs. After one rollback: require exact197 content, restored named containers/digests and native ready Pods through matching ReplicaSets. Record original failures and effects; never repeat rollback solely for a postproof failure.
- Evidence: artifacts/peer-policy-restore-197/{rollback.request.json,expected197.safe.json,submission-rejected.native.json,global-create-operation.native.json,runtime/}. Immutable Cloud retention prefix gs://veyviz-staging-release-evidence/peer-policy-restore-197/e80d1341-5811-4aed-80f3-85e0a05a7f07/.
- Actual staging gated-community Admin browser: Aluva / pi-box-floor, all five real cameras played moving SD simultaneously. Two independent DOM media samples show increasing playback time, decoded960x576, readyState4 and unpaused playback for Gate Camera, Floor Entrance, Reception, Dubbing Studio and Refresh Area. Saved samples and screenshot: artifacts/peer-policy-restore-197/browser/.
- Gate HD was attempted but HD success was not established; observed playback stayed960x576 and the UI returned to SD. No HD pass is claimed. The final page was left in working SD with all five videos ready. No connector bundle, package, source or installation was inspected or changed.

## Subsequent HD completion

The previously unconfirmed HD result above is superseded by [the revision200 HD completion record](hd-restored197-20261022.md). The narrow Web startup correction preserves restored197 routes/configuration, adds no peer-policy code and leaves the connector bundle untouched. Actual Gate HD and five-camera SD recovery passed; an automatic reconnect remains documented.
