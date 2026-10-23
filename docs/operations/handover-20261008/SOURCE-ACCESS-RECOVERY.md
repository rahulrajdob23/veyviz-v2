# Source and access recovery — 8 October 2026

Use the published source record and retain the original local custody before moving or cleaning up this machine. This document is a location/access handover, not an instruction to resume tests, workers, deployment or sends. The current authorization covers source consolidation and handover only.

**Restricted custody:** the old source ZIP and any full raw-evidence archive are potentially sensitive. The ZIP contains historical authentication/bootstrap/state-named external-AI JSON entries. Keep both local pending review/sanitization and approved secure transfer; exclusion of `C:/secure` is not proof of a credential-free archive. ROOT's new documentation/recovery-metadata archive excludes the old ZIP, raw payloads and `C:/secure`.

The adjacent [machine inventory](./SOURCE-ACCESS-RECOVERY.json) records checked paths, hashes of selected non-secret metadata, current worktree heads, retained jobs and explicit gaps. Checks here examined file existence, metadata, saved receipts and Git reads; they did not open credential contents, decrypt state or run tests/runtime/deployment.

## 1. Current source versus historical evidence

Fresh read-only remote comparison found `codex/release-v2` at `e2e1b053e61e839f22c180da9da90ea1fac4afcf`. The [published consolidation record](../acceptance-source-consolidation-20261008.md) supersedes old branch-status statements in the stopped handover.

- Combined source: `65135418698efdb4524750318fea644fc8b5c210`.
- History preservation merge: `bb235e9e802ded9846215c516be05fd18198082a`; its tree retains the tested combined source.
- Original comparison release: `0dd8124a9500d7247e47feaff7797519b32fc5da`.
- Primary remains detached at `ca3e0df5d75328ddda6256c5b43eadce64235e09`. Its recorded index SHA-256 is `7edde046c5a4907714ecf47ada189d6c2ff9c3033ebbf92f3c3f47c1f3b71024`. Keep its dirty files and index untouched.
- Eight reviewed preservation tips and the original Alerts/Reports tips were retained in history; five cherry-picks applied source fixes. An ancestor/history-only merge does not mean its old tree should replace current source.
- Publication is confirmed source publication. This consolidation performed no staging rollout, signing job, native acceptance or sends and closed no acceptance criterion.

Historical acceptance remains 111/133, with 22 open. The old 100-commit log was capped; it is not the full history. The saved recovery audit found 7,148 historical commits, including rewritten/unreachable alternatives, and 618 in the inclusive 14-day window beginning 24 September 2026. It recorded 47 local branches and 11 worktrees. These are history counts, not counts of fixes or acceptance passes.

A clean clone contains the published reachable history and tracked files. It does not reproduce all local refs/reflogs/loose alternatives, dirty copies, ignored evidence, installed dependencies, external AI workspace, secure overlays or encrypted session state. The original complete bundle predates this consolidation; ROOT's later incremental bundle must supply the subsequent release commits.

## 2. All registered source checkouts

Every checkout below exists. The JSON binds full heads and saved dirty-file manifest paths; current branch names are taken from actual worktree metadata.

| Checkout                                                                              | Current branch/detached                  | HEAD prefix    |
| ------------------------------------------------------------------------------------- | ---------------------------------------- | -------------- |
| `E:/vw/veyviz-mobile-app-v2`                                                          | detached; original dirty primary         | `ca3e0df5d753` |
| `C:/Users/rahul/.codex/worktrees/acceptance-integration/veyviz-mobile-app-v2`         | `codex/release-v2`; handover integration | `e2e1b053e61e` |
| `C:/Users/rahul/.codex/worktrees/alerts-read-scope-review/veyviz-mobile-app-v2`       | `codex/alerts-read-scope-20261008`       | `72f0c5057ceb` |
| `C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2`         | `codex/acceptance-recording-identity`    | `c0724751e5d7` |
| `C:/Users/rahul/.codex/worktrees/iam-retained38-review-20261008/veyviz-mobile-app-v2` | `codex/iam-audit-hook-topology-20261008` | `18dad46fbfb1` |
| `C:/Users/rahul/.codex/worktrees/policy-audit-integrity-v2/veyviz-mobile-app-v2`      | `codex/runtime-late-observer-20261008`   | `09efa595d801` |
| `C:/Users/rahul/.codex/worktrees/proxy-addr-security/veyviz-mobile-app-v2`            | `codex/proxy-addr-security`              | `03cfad41eb14` |
| `C:/Users/rahul/.codex/worktrees/recordings-v05-review/veyviz-mobile-app-v2`          | `codex/recordings-v05-retry`             | `afeb7a117c09` |
| `C:/Users/rahul/.codex/worktrees/reports-glibc-review/veyviz-mobile-app-v2`           | `codex/reports-glibc-chromium-156`       | `00997ec8ec4a` |
| `E:/vw/veyviz-v2-ai-prep`                                                             | `codex/v2-ai-prep`                       | `9c486097c866` |
| `E:/vw/wf-r17`                                                                        | detached; saved untracked preparation    | `ccf311ddecaa` |

The original snapshot recorded 62 dirty primary entries and one R17 preparation file. Dirty status does not imply a unique missing fix: the consolidation record classifies equivalent source and skipped regressions. Preserve originals and the saved working patches; do not blanket-copy them over the release.

## 3. Original preservation and portable transfer

Original custody root:

`E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/`

Read [START-HERE.md](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/START-HERE.md), [HANDOVER.md](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/HANDOVER.md) and the [133-criterion appendix](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/ACCEPTANCE-133-APPENDIX.md) as stopped snapshots. Their old managed-branch/publication dispositions are superseded above; their unresolved runtime failures are not superseded by source publication.

| Preserved locally                                                         | Recorded custody                                                                                                                      | Transfer boundary                                                                           |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `complete-repository-history.bundle`                                      | 424,870,751 bytes; SHA-256 `33781f0c7d43dc4cdaa743308f77f32e22c80924bc49fd8a89e4f6c8b14c6fa7`; saved Git verification passed          | Full old recoverable history; requires later incremental release bundle                     |
| `uncommitted-drafts-and-native-source.zip`                                | 14,808,370 bytes; 426 entries; SHA-256 `7a831eec020c4f9b428248a8f01aaf43fbbc96e7a05d62e7cad6d5c35ebd478e`; saved ZIP integrity passed | Restricted custody; sensitive external-AI entry names below prevent a credential-free claim |
| `working-diffs/`                                                          | Four recorded staged/unstaged patches; primary unstaged patch 11,365,863 bytes                                                        | Saved dirty text only; originals remain authoritative                                       |
| `portable-backup.actual.json` and `portable-source-archive-manifest.json` | Archive receipt and exact entry/source mapping                                                                                        | Metadata/custody, not fresh runtime proof                                                   |

The original ZIP manifest includes all 61 indexed external AI entries, including 36 authentication/bootstrap/state/config-named JSON entries such as `admin-auth.json`, `sync-bootstrap-token.json`, `callback-bootstrap-token.json`, `bootstrap-result.json`, `vm-env-backup-*.json` and historical mock state. Their contents were not read. Excluding `C:/secure` does not establish absence of credentials elsewhere. Keep this original ZIP restricted; do not automatically include its payload in a team archive or describe it as credential-free. An independently reviewed sanitized export is a separate unfinished transfer step.

The original full bundle and ZIP are present locally; they are not embedded in this document or its JSON. Use [Transfer and verification](TRANSFER-AND-VERIFICATION.md) and its authoritative `FINAL-TRANSFER-RECEIPT.actual.json` in original `FINAL-TEAM-TRANSFER` custody for the actual new documents/recovery archive, evidence archive and incremental release bundle. The final receipt records creation/verification and final source publication; this document does not substitute a pointer for archive inclusion.

The JSON lists all original indices with `exists` and `presentInManagedCheckout`. Many are primary-only: refs/reflogs/full history, working statuses, source ZIP manifest, native/AI/chart source inventories, artifact catalog and publication receipt. Their links in tracked documentation do not cause a clone to contain them.

## 4. Ignored evidence and product-state exclusions

Full metadata catalog:

`E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/all-workflow-artifact-locations.json`

Catalog SHA-256: `ccdd4fd30d26cbba8098929108a8424ade328ddf27f0b2e3ad0091d8b5790950`. Catalog size: 38,865,269 bytes. Its 117,549 recorded paths total **4,978,769,066 payload bytes (4.63684 GiB)**, excluding the handover itself and known dependency/cache directories. The catalog contains paths, sizes and modification times; its per-file `contentHash` explicitly says hashes were not recalculated. It is not a payload archive or proof that all entries still match a custody seal.

`artifact-directory-summary.json` provides group counts. `execution/coverage-ledger.json` and `context/ACCEPTANCE_LANES.json` identify acceptance lanes; use original receipts/terminal results rather than treating every generated artifact as an accepted result.

These new recovery files archive metadata by reference/hash/aggregate only. The full catalog remains separate and is intended for ROOT's metadata archive. This author did not recalculate every payload hash or reverify existence of all 117,549 entries.

The archive covers catalog evidence outside one identified live MongoDB engine-store root. Its 79,459 entries / 2,152,285,856 bytes are EXCLUDED and preserved unchanged in place; 38,090 catalog entries remain eligible. The locked `WiredTiger.lock` stopped the first attempt; `runtime-evidence-20261008.zip` is incomplete, not a backup. See the final receipt for verified eligible-entry count, every missing/unstable path and per-file SHA-256/CRC. A consistent authorized database export remains a separate transfer obligation. Such a raw archive is preservation against evidence loss, not authorization to send/publish it or proof that sensitive payloads have been sanitized. Record the actual completion/manifest separately; it must not enter the documentation/recovery-metadata archive.

Media, PDFs/page renders, recordings, browser traces, cloned/runtime data and encrypted checkpoints require separately authorized secure custody transfer. Neither a source clone nor the existing source archives supply installed dependencies, containers, database volumes, live provider state or the complete ignored payloads. Product/database/provider state is omitted from this document and JSON. Original Mongo/PostgreSQL/IAM/Audit preservation receipts remain evidence; they are not a database export for another team.

## 5. Copied native source, external AI and dependencies

Native installed-development source root:

`E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/native-device/dependency-workspace/apps/mobile`

The dependency workspace root also exists. All 271 paths in `native-dependency-workspace-files.json` exist. The saved `native-workspace-vs-maintained-source.json` explains that apparent 244 byte differences normalize to published equality after CRLF conversion; the recording retry file also matches published source. This is source comparison, not a new installed APK/device proof; exact execution hashes still govern retained runs.

Installed local dependency locations verified:

- `E:/vw/veyviz-mobile-app-v2/node_modules` and its `.pnpm`/`.pnpm/node_modules` directories.
- Root `jest/bin/jest.js`, `ts-jest/dist/index.js`, TypeScript, and `@types/jest`/`@types/node`.
- `E:/vw/veyviz-pnpm-store-release-20260930`.
- Fontkit's nested `node_modules/@swc/helpers` for its correct 0.3.17 helper API.

A worktree junction may refer back to these original locations. A copied junction does not transfer its target, and a clean clone does not install these dependencies. The JSON records location existence, not a package installation audit or a portable dependency package.

External AI mock root:

`E:/Quadbridge/Veyviz/AI_MOCKS/testing_v2`

All 61 indexed locations exist. Eleven source/documentation files include `mock_external_ai.py`, `run_full_e2e.py`, `sync_client.py`, `recording_ingest.py`, `service_client_bootstrap.py`, `service_client_issue_bootstrap_token.py`, `admin_auth.py`, `ui_e2e.py`, `common.py`, `gcs_seed.py` and `README.md`. The JSON lists their paths; the full historical manifest also locates restricted auth/config/state outputs. Existing files do not prove a current mock process, usable credentials or current service-client authorization. Mock output is not evidence of a real provider's behavior.

## 6. Exact source-check recovery and unresolved fixture

External configuration directory:

`C:/Users/rahul/.codex/tmp/consolidation-jest-20261008/`

Preserve six files separately if reproducible local source-check recovery is needed: `common.cjs`, `reports.jest.cjs`, `alerts.jest.cjs`, `reports.tsconfig.json`, `alerts.tsconfig.json`, `resolve-dependencies.cjs`. They are outside Git and use absolute local paths. The JSON records current hashes; a transfer to another path needs explicit path rebinding.

The configuration preserves inherited service compiler settings and full diagnostics. It uses explicit Jest/Node `typeRoots`, maps workspace libraries to the managed source, and resolves third-party types through existing primary dependencies. Jest uses `moduleDirectories: ['node_modules']` and absolute fallback `modulePaths`. Putting absolute fallback roots in `moduleDirectories` incorrectly shadowed Fontkit's nested helper with root 0.5.15. The corrected actual resolver found nested 0.3.17 and its `applyDecoratedDescriptor` function. Resolution checks found zero missing imports across 128 Reports and 79 Alerts source files.

The published consolidation record reports 28 Reports renderer/PDF passes, 8 Alerts passes and 5 Reports Docker checks. The same **12 summary-fixture failures reproduced on original release `0dd8124a`**. The fixture omits the incident owner projection constructor dependency while existing source defaults to owner mode and rejects fallback. Fixture blob `fdb449bb312fe48a713c7df863f682d246fed544` and service blob `0e1ea40091af9240b0c6f94ff56180d7d57a9997` are unchanged across the consolidation. Supply the fixture owner projection through a separately reviewed test fix; do not weaken product fail-closed behavior or select legacy mode to hide failure.

Exact prior invocations, from the managed checkout:

```powershell
node E:/vw/veyviz-mobile-app-v2/node_modules/jest/bin/jest.js --config C:/Users/rahul/.codex/tmp/consolidation-jest-20261008/reports.jest.cjs --runInBand --runTestsByPath services/reports/src/services/report-pdf.spec.ts services/reports/src/services/report-html.renderer.spec.ts services/reports/src/services/report-summary-facts.spec.ts
node E:/vw/veyviz-mobile-app-v2/node_modules/jest/bin/jest.js --config C:/Users/rahul/.codex/tmp/consolidation-jest-20261008/alerts.jest.cjs --runInBand --runTestsByPath services/alerts/src/app.service.alert-list.spec.ts
node --test tools/architecture/check-reports-docker-data-authority.test.mjs
```

These are recovery commands, not authorization to launch them now. Actual logs and JSON results are in the original custody directory under `consolidation-changed-area-tests-20261008.log*`; the older `consolidation-source-tests-20261008.log` records initial attempts. Root-tested browser calls were mocked using installed Playwright 1.59.1. They do not establish the pinned 1.64.0/Chromium156 image's sandbox, isolation or customer PDFs.

## 7. Unfinished candidate and retained runtime descriptors

Held chart draft root:

`E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/iam-successor-runtime-20261008/final-runtime-compatibility-source16/`

Both `original/` and `patched/` exist; all 18 indexed original/patched files exist. `handoff21.NONFINAL.actual.json` is explicitly nonfinal/unreviewed/unpublished with zero runtime launches. `review21.NONFINAL.patch` omits the late ninth `taxonomy-owner-coordination.yaml` change; the full 18-file inventory preserves it.

Saved comparison affected 33 existing workloads, including 31 unselected images. Held-resource comparison still failed because command-line Mongo/TURN nonce arguments overrode preserved values and another policy needed gating. `full-resource20.actual.json` and `held20-all-differences21.actual.json` preserve the failed comparison; there is no successful final comparison at stop. Source preservation does not admit this candidate for publication or launch.

Runtime descriptor root:

`E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/iam-successor-runtime-20261008/`

The JSON lists 16 existing request/source/prospective/preflight/qualified runtime files, including `final-runtime03-exact-request-index01.actual.json`, `final-runtime-continuation-PROSPECTIVE03.json` and `final-runtime-whole-preflight04.actual.json`. They are retained descriptions, not launch evidence. Runtime03 ended before Helm because the observer lacked private Kubernetes configuration. Runtime05 was prepared but not launched. Rebind exact source, principals, current baseline and original protections before a later authorized run; do not edit old seals/counts to pretend readiness.

Other retained successor locations include:

- `execution/reports-independent-20261007/reports-exact-image-native-pdf-20261008-r01/HANDOFF.json` and `ROOT-NEXT.md`: browser observer prepared; mounted-principal boundary probe not implemented/admitted; deployed credential isolation/egress/staging equivalence/native acceptance remain false.
- `execution/recordings/V05-successor-20261008-10.READY.json`: prepared main/cold playback packet; audit 4504 baseline stale against later 4531, plus IAM/clone/Legal recapture needed.
- Permissions/native `analytics02` partial runners: no sealed READY02 or successful full 31-route/93-request matrix; preceding refreshed page remained `about:blank` and failed the required app origin.
- Cross-feature C08: previous clone setup failed on historical identity schema; corrected preparation and cleanup receipts are not completed full workflow acceptance.

The full original handover and artifact catalog supply exact omitted attempt paths and original hash/custody references. Do not replace failed results with prepared successors.

## 8. Retained jobs, signing and deployed state

| Retained job            | ID                                     | What it proves/does not prove                                                                                                                                |
| ----------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Reports initial build   | `c321d4a6-e7f1-4bc3-a4e1-d2795f791db8` | Failed because pruning preceded browser install; immutable failed attempt                                                                                    |
| Reports corrected build | `4d684e0d-c877-47cd-baa2-859c0e75872c` | Saved SUCCESS/origin proof, digest `sha256:8021d3b1523349eddb78e1637ce5f4a7465564984a857351cc45c6b88f7d2c67`; signing/security/runtime/new PDFs not complete |
| IAM build               | `f01d0efd-5d11-4854-80ec-ff26410d17dc` | Saved SUCCESS, digest `sha256:1fa2ad3d9a8793644aa431a7624ae962cd140487cec8b023310fcee9eaaac644`                                                              |
| IAM signer build        | `02230c21-c636-404f-815c-4e9f6f2f9d61` | Retained successful signing receipt; not proof of application rollout                                                                                        |

Web retained digest is `sha256:aaffe38ab078ac2fb335f035acaf4113abe024032892ee399052c0e967c2ae08`. Existing 38 native qualification/85 historical proof references are retained; this handover launches none. Last retained Helm observation is Hub141/Tailscale99, not a fresh live query. Earlier approved foundation Terraform apply was real; its saved receipt reports no accompanying application Helm/build/sign effect. Do not confuse source publication, built image, signature, deployment and complete workflow proof.

Only target: project `veyviz-staging`, cluster `veyviz-staging-gke-asia-south1`, namespace/release `veyviz-staging`, public hosts `staging.veyviz.com` and `ingest-staging.veyviz.com`. Canonical later rollout entry is `tools/deploy/invoke-veyviz-staging-deploy.ps1` with Cloud Build/Terraform/Helm. Regional retained build lookups use `asia-south1`; no lookups or rollout occurred here.

## 9. Secure access and known gaps

Path-only access pointers verified to exist:

- `C:/secure/staging-creds.txt`: human test credential custody.
- `C:/secure/veyviz-staging-terraform-sa.json`: existing cloud operator credential custody.
- `C:/secure/`: private Kubernetes/runtime overlays, extracted compiled leaves, plans and other secure custody directories; directory paths appear in JSON without contents.
- `C:/Users/rahul/.codex/automations/complete-veyviz-acceptance/automation.toml`: saved automation file location; historical saved status was PAUSED.

Existence does not establish credential validity, permissions, fresh Kubernetes access or usable session state. No credential payload, token, private key, private account value or signed URL was copied into these new documents. Use inherited credential environment through authorized tooling; keep private overlays and checkpoints under secure custody.

Human Keycloak sessions and machine mTLS/service-client certificates are distinct. A user credential cannot substitute for a device/client certificate; a machine identity cannot become a human user. The cloud operator credential also does not establish a device/client identity. External mock bootstrap artifacts require their actual authorized client lifecycle, not reuse as human sessions.

CurrentUser-DPAPI session checkpoints depend on the original Windows user's profile/key custody. Secure continuity on the original host/user is different from copying bytes to another machine/user: decryption and legitimate session reuse cannot be assumed after transfer. Do not decrypt checkpoints into logs or prompts or claim a fresh login from a recovered file. Media/runtime evidence and authorized encrypted archives must preserve custody seals; product-state export and another-host recovery remain separately unfinished.

Known access gaps: `codex_app` transport closed after earlier process cleanup, so Reports/Recordings side-chat live status and scheduler acknowledgement were unknown. The saved pause is historical evidence only. Runtime03 lacked its private Kubernetes configuration. This author did not verify current connector, scheduler, credential, device, cluster, container or database access. Restore the control channel and explicit access under a later authorized task before making activity/readiness claims.

Actual remaining transfer obligations are secure external receipt of restricted original/raw payloads, review of sensitive-named entries, consistent excluded-database export, same-user encrypted-state recovery, installed dependencies and external configuration rebinding. New archive/incremental bundle status is established only by the final transfer receipt. Actual source/runtime gaps remain the 12 baseline fixture failures, nonfinal chart compatibility, prepared successors and R18 sandbox/credential/egress/fresh English-Arabic PDF proof. Publication of this recovery map does not close them.

## 10. Governing requirements and approval accounting

Both external governing plans are preserved in full under `governing-plans/` with exact original paths and SHA-256 in `preservation.json`. Read them alongside the three original matrix/recovery/orchestration plans; their requirements were not replaced by a summary.

Use [AUTHORIZATION-ACCOUNTING.md](AUTHORIZATION-ACCOUNTING.md) for actual W06/A02 flow/reset consumption, checkpoint lifecycle, grants and N09 concrete approvals. Unknown remaining allowances require reconciliation, not a fresh invented budget. The [transfer guide](TRANSFER-AND-VERIFICATION.md) identifies the final actual archive/publication receipt and secure custody obligations.
