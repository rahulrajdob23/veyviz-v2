# Veyviz receiving team handoff — 13 November 2026 IST

The user stopped the engineering and Recordings delivery runs, then requested source consolidation and cleanup. This checkpoint hands off both workstreams and the full 28-pack scope. It is not permission to restart a job or make a staging change. Start from `master` at `E:/vw/veyviz-mobile-app-v2`, not a former worktree or the November 8 reference. Last authenticated installed baseline: staging Helm revision 272 (historical; recheck before relying on it). No new installed version or whole-pack acceptance follows from this consolidation.

The source merge is `91f691537950a480b7d84c21e070c77b6ccbc1d4`: it retains latest generic/policy/visits/mobile work (`8fad8cd5`), original Recordings tip (`9f3161cbd`, already in that ancestry), and the resumed Recordings/release executor and patched image branches (`35109f802`, `6ffdf5e38`). The Alerts Dockerfile keeps the new clock helper and the patched builder, runner and zlib. Existing signing/origin validation and the pinned SDK bootstrap supersede the older release-admission branch versions. These composed bytes have no new Cloud compile, image, signing or runtime evidence.

## Where the work is

- [Central RCA](DELIVERY_RCA_20261108.md) preserves failure causes, prevention controls and exact evidence boundaries. [Prior programme handoff](TEAM_HANDOFF_20261108.md) preserves the scope and [pack work orders](../docs/veyviz-packs/packs) name each feature. [Acceptance controls](../docs/veyviz-packs/controls/ACCEPTANCE.md) govern the next run.
- Worktree heads and exact dirty snapshots are listed below. Local recovery refs and the verified Git bundle retain alternative implementations, earlier executors, test-only fixes and diagnostics without presenting them as current product source. In particular, the old mobile APK binding, camera/Alerts browser diagnostics and historical signing adapters remain recoverable.
- Local private archive: `.git/veyviz-private-handoff-20261113/` within the primary checkout. It contains separate engineering and Recordings ZIPs, the verified Git bundle, the earlier handoff and the archive manifest. Archive files are restricted to the local operator, administrators and SYSTEM. Do not commit them, upload them or put them into a shared test bundle. Use the manifest and extract selected inputs to a private workspace when authorised. Historical absolute paths in old notes refer to those archived directory layouts, not active locations. A fresh clone does not have the private archive or local recovery refs.
- Start with `recordings.zip:RESUME_RECORDINGS_20261111.md` and `FEATURE_DELIVERY_PREVENTION_20261111.md` for the two Recordings chats. Their original work and review trail remain in the archive. Use the dated conclusions here for status that supersedes those notes.
- The operational ledger remains under `artifacts/veyviz-readiness-963d39125/ledger.json`. Its historical rows and prior lease are evidence, not current authorization. Old queued/running entries can be stale; D2 retry `43c8bb61-df79-4654-ac25-ecfd4ceca848` is terminal **FAILURE** by provider readback; exact inner cause not authenticated here. Do not repeat any old request or renew the closed lease.

## What the receiving team still needs to do

1. Establish new owner/lease and fresh staging/job observations when instructed. Use the existing feature-by-feature release order, Cloud Build for source/contract checks, and staging actor proof. Run final composition checks only after feature gates. Do not run a laptop service stack.
2. Separate backend source, client readback and actual outcomes. Major signed simulated-source changes are integrated and held default OFF. Complete generated command/render outputs, Cloud compilation, real owner DB and permission/recovery checks, then prove the two configured mock pairs from accepted event to committed response, staff task, intended notification and authorized readback. Keep timing, ordering, absence/source availability, existing policy compatibility and simulation-versus-physical limits explicit.
3. Keep open source packets distinct: engineering archive `isolation-recovery-next/u2-continuity/u2-continuity-v2.patch` (subscriber reconnect/authorization); `m1-guest-readback/rebased-1a824/` (mobile guest readback); `forensics-reports-next/j3-lpr-observations/` and `j3-guest-indexes/` (scoped observations/index plan); `generic-issuer-8fad-cloud-fixture-fix/` (owned Cloud PostgreSQL fixture). These are not enabled product changes. Verify preimages, permission/camera authority, current schema and exact Cloud recipe before applying. Review the latest restricted source copies, not an older sibling draft.
4. Resolve actual release gates without treating preparation as deployment. The previous 23 patched images and 15 retained records are for their exact old origins. Prior qualifier produced an unsigned 38-record manifest but failed read authority before Admission. The existing observer account proposal was never submitted and was held because Windows receipt paths were parsed as Linux paths. Verify actual canonical route and account permissions; do not apply draft IAM grants or treat old image scans as covering this merge. Signing, proof, migration/index verification, waited Helm/recovery and customer proof remain separate.
5. Recordings: the old unsafe TTL index removal already succeeded in `2be75b3b-97bf-49d2-ab92-1925464d1956`; do not repeat it. Check index absence under the new owner after rollout and verify the separate Forensics schema. Existing private HTTP explicit Play remains the selected cloud playback route. Prove new UI playback/seek, export/download, permission negatives, provider/readback and recovery on matching versions. Native phone remains waived/not-pass; connector/NVR remains paused.

## 28-pack checkpoint

| Packs | Remaining outcome |
|---|---|
| C0, C1 | Preserve baseline, shared contracts and existing acceptance. No new pack award. |
| D1, E3, I2, I3, I4, I5 | AI onboarding/readiness, single catalog, timing/absence, actual notification and staff-task results remain partial. Earlier Ledger Mongo 10/10 is fixture evidence. |
| D2, D3, D4, D5 | Durable writer/replay/current updates/retention require complete Cloud and installed proof. D2 retry failed; do not label zero executed cases a pass. |
| E1 | Recordings evidence/export/playback/recovery incomplete; earlier playback proof is limited. |
| E2, J2, J3, J5 | Reports download proof and earlier checks retain limited scope; photo, guest/vehicle/contractor and spatial/business variants remain open. |
| I1, U2, U5, K1 | Camera isolation, live permission loss, scale/first frame, capacity/recovery remain open. |
| U1, U3, U4, J1, J4, M1 | Current/history, Home/Analytics, policy editor, floor model, live response and native variants remain open. J4 previously passed 16 source cases; M1 prior run failed and its repair request was held. |
| Z1 | Final combined release not reached. |

## Source preservation inventory

Cleanup readback: `E:/vw/veyviz-mobile-app-v2` is the only registered worktree. All 18 linked worktrees were deregistered, and the two loose programme roots and old extracted handoff were removed after archive verification. The archive contains 16,658 verified files and a Git bundle with 1,095 refs, including all original worktree heads and the three dirty snapshots (33 files). Two former Codex checkout directories are empty but still held open by processes: `handoff-r3-executor-nov12` and `handoff-r3-release-admission`. `E:/vw/integration` remains because access to its `.gstack` directory was denied; it is not a registered checkout and its contents were not verified. See `artifacts/handoff-consolidation-20261113/cleanup-verified.json` for local cleanup evidence; fresh clones do not contain ignored artifacts.

Ancestry and comparison are against the source merge above. “Recovery” means the exact branch or experiment remains in Git and the private bundle, not that its code or evidence is current.

| Former checkout | Exact head | Disposition | Exact local edits |
|---|---|---|---|
| `primary` | `5224537e62c9f3606601797bbcc3e19bc14f86bb` | Ancestor; keep newer policy docs; preserve local history and HTTP decision | `572f1a3666a6704b431cca165b05c75d4e4e1a50` (26 files) |
| `handoff-r3-executor-nov12` | `35109f8022896c3445864d8ffdbb1b126d1aa1cd` | Merged strict signing successor via security source | — |
| `handoff-r3-feature-nov12` | `8fad8cd59cd13ef38626e16cd94e8bf419186a93` | Merged latest implementation | — |
| `handoff-r3-m1-recovery` | `00aedd475061d1746a2c7e47d51470ba5d5a2c38` | Current mobile recovery script byte-identical; historical executor preserved | — |
| `handoff-r3-owner-fixture` | `224e68e65705fd78d71e9331ba9be44e4957f52a` | Patch-equivalent fixture lineage; retain exact historical source identity | — |
| `handoff-r3-preview-diagnostic` | `ddfa116a92a2b1c09f2750a97a33789a6caaf004` | Recovery only: isolated preview diagnosis and older presentation | — |
| `handoff-r3-release-admission` | `c14733779bb8f4999adb0665a263b8571757340e` | Newer executor retains pinned SDK, D03 identity and stricter signing; older alternative preserved | `4341cada721228574a0a3f2dc2c4adcbbae483b0` (5 files) |
| `handoff-r3-surface` | `d28a4413d3e312cc5426bd4ac66dcaed66028eb0` | Discarded instrumentation net change is empty; exact diagnostic history retained | — |
| `handoff-r3-surface-config` | `ef1508a5d883fd1c2d111dd185cda4ffcafebf4d` | Current-first source already composed; older installed Home snapshot kept for its evidence | — |
| `handoff-r3-u1-gateway-isolated` | `b88939efaeb71033917d0fb1726e419ed35f4927` | Both feature fixes verified present in newer source; isolated test history retained | — |
| `handoff-r3-u1-history-producer` | `ce5dc714e25b38dc707d44370a6f2cfafae397a8` | Patch-equivalent history; exact source retained | — |
| `handoff-r3-u1-isolated` | `e69b310b4f4fdc4611769603ae92a511b254eade` | Current inventory/Alerts implementation takes precedence; older branch retained | — |
| `handoff-r3-u4-client-join` | `41a423f0966348217b7d15bd90bb7ba209f612c9` | Patch-equivalent client work; exact source retained | — |
| `handoff-r3-u4-v2-editor` | `7b0d57b98d5b5e4ecab7888e2ba1a271a4bb64ef` | Patch-equivalent editor work; exact source retained | — |
| `handoff-r3-v2-owner` | `29464a5b4e89c81df2a236ec8f37c10d8fedce81` | Patch-equivalent owner work; exact source retained | — |
| `handoff-r3-web-admission` | `f56e1f9dc50360f6fc5458328d991395759eb70e` | Patch-equivalent admission work; exact source retained | — |
| `i2-event-catalog-binding` | `76c30f0ae93e8c933393bc069caa5f04f43425a3` | Patch-equivalent catalog binding; exact source retained | — |
| `i4-publisher-mapping` | `3e2a593f1384791119f7e92728141b427b632477` | Superseded by composed current-owner changes; older compiler/catalog experiment retained | — |
| `recordings-r3-20261108` | `9f3161cbddc0bcf8c59e4b67c1b8c16cbe708322` | Ancestor; both loose TTL specs already exact on merged source | `d64c611a4077e633a77c5e0173f379170c8ff09a` (2 files) |

Every original worktree head has a `recovery/veyviz-20261113/<checkout>` ref. Exact dirty snapshots use the `-local-edits` suffix. The Git bundle also contains the isolated J3, D2 and M1 qualification commits. Where a branch differs, retain its actual evidence and compare individual changes rather than merging an older deploy script, catalog or fixture over newer source.
