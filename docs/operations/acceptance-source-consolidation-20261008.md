# Acceptance source consolidation â€” 2026-10-08

This records the completed read-only consolidation review. Source comparison used the
published release `0dd8124a9500d7247e47feaff7797519b32fc5da` and preserved worktree inventories.
ROOT owns the integration checkout, Git transactions, validation, and publication.
This review did not run tests, deploy, send notifications, or mutate the primary checkout.

## Source and preservation boundaries

- Primary HEAD: `ca3e0df5d75328ddda6256c5b43eadce64235e09`.
- All committed primary history is an ancestor of the published release. A commit from that
  history does not need to be reapplied merely because the primary checkout is behind.
- The primary index SHA-256 is preserved as
  `7edde046c5a4907714ecf47ada189d6c2ff9c3033ebbf92f3c3f47c1f3b71024`.
- The primary inventory captured 62 modified/untracked entries. Dirty status alone is not
  evidence that a product change is absent from the release.
- History preservation and source integration are separate decisions. History-only
  merges retain reviewed branch commits while keeping current source. They deliberately do
  not copy older branch trees over later fixes. A future missing fix requires an explicit,
  reviewed cherry-pick or selective patch with its focused checks.

The preserved transfer package is
`artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/` in the primary checkout.
Its custody references are:

- `START-HERE.md`, `HANDOVER.md`, and `ACCEPTANCE-133-APPENDIX.md`.
- `branch-vs-published-release.json`, `worktree-inventory.json`, and
  `primary-working-tree-status.txt`.
- `complete-repository-history.bundle` and its `.verify.txt` receipt.
- `uncommitted-drafts-and-native-source.zip`,
  `portable-source-archive-manifest.json`, and `portable-backup.actual.json`.
- `final-transfer-validation.actual.json` and `published-reconciliation.actual.json`.

These are preservation references, not fresh runtime proof. Original ignored evidence,
runtime/media contents, and `C:/secure` remain separate custody and must be retained.

## Eight reviewed branch tips

| Branch                                              | Exact reviewed tip                         | Source disposition                                                                           |
| --------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `codex/acceptance-evidence-checkpoint-20261005`     | `5d4533816dfad5f6ace5db88b4b1ec16fa4529e1` | Preserve evidence/history; do not apply its tree wholesale.                                  |
| `codex/acceptance-recording-identity`               | `c0724751e5d71525a975236b94ef3068bd161ffc` | Completed deploy safeguards already represented in release.                                  |
| `codex/acceptance-selected-build-evidence`          | `e1dfbf58fea3304e121b981a241a2ba69d686427` | Completed signing/custody safeguards already represented.                                    |
| `codex/acceptance-tracked-checkpoint-20261005-1602` | `91884cc48df0897c672e12a93f75387b584a5531` | Preserve recovery snapshot; no missing product-source patch.                                 |
| `codex/meta-whatsapp`                               | `2f01f09f85093d345f48d6eaec8c181a0ea63e1c` | Skip old provider revert; retain later explicit Meta selection.                              |
| `codex/realtime-demo`                               | `a42a8ac7978b4c8ddae3fdd31ad73c9007955761` | Session-derived tenant chrome already represented and subsequently improved.                 |
| `codex/sidebar-staging-fix`                         | `264127fe90438612e11d09a37036f9e6bd4bdcd4` | Sidebar overlay fix already represented; retain later navigation fixes.                      |
| `codex/v2-ai-prep`                                  | `9c486097c866727dc9eaedcd7c8fc41a9f451737` | Durable AI/sync implementation already represented; retain later security and route changes. |

The unmatched counts in the saved comparison describe patch history, not missing behavior.
The evidence checkpoint's 34 unmatched commits touch artifacts/context except the two
Alerts source files in `72192ed009ae412ba77260b5fc1cd5ba7db659f4`.
That source patch changes out-of-scope detail refusals to `Alert not found`; later reviewed
Alerts source must be retained rather than overwritten by the checkpoint tree.

The recording/signing branches' unmatched commits are
`408a9e7e5438659ce523bf2bd36a9282a5ebc191`,
`e1dfbf58fea3304e121b981a241a2ba69d686427`,
`e4bde828fd107504c3e18cf5ece71a975c48da4b`, and
`d672935f68d316da7b6768b13d9df8c0c963926b`.
Release already has enforced/clients Mongo nonce preservation, exact retired FAILURE
custody without proof eligibility, selective retry budgets, and discovered-history binding.
Corresponding deploy test cases are present; their presence does not claim a new test run.

The tracked checkpoint is a stash-like recovery merge. Its unmatched index commit
`6c0767b5b6c6e4fca711d27da89212642192948b` adds no product-source patch.
The Meta revert would replace current `meta` with `aisensy`; later commits explicitly
retain/select Meta. The realtime layout matches release exactly. The sidebar regression
spec matches release, and the click-blocking desktop overlay remains absent.

AI prep includes `f6da6594eebb41351c040c33483157740fd52aa6` and the reviewed tip.
Of their 74 touched paths, 25 match release exactly and 49 have subsequent revisions.
The retry-safe publisher controller matches release. The publisher now uses
`/bridge/ai-notices`, handled by the current MQTT bridge. Later source adds scope/media
validation and the topology-only gate. Copying the prep tree would undo those changes.

## Primary dirty source disposition

The following assigned groups already match release after CRLF normalization:

- Web analytics, forensics, and LNPR pages; dashboard/IAM components; hooks, messages,
  access-control source/spec, shared Playwright configuration/specs, and globals CSS.
- Gateway IAM controller, permissions guard, realtime socket service, and their specs.
- Forensics request facade/store and their specs.
- Recordings domain/service and their specs.
- `tools/deploy/merge-first-party-build-evidence.mjs` and its test.

`apps/web/app/[locale]/settings/page.tsx` differs only in formatting; its AST matches
after ignoring redundant parentheses and blank JSX whitespace. Report recipient site
behavior is already represented.

`services/lpr/src/domains/lpr-authority.service.ts`, `lpr-write.controller.ts`, and
`lpr-write.controller.spec.ts` are AST-identical to release. Their formatting differences
do not require application.

`apps/web/components/layout/top-bar.tsx` removes `[&>span]:truncate` from the current site
selector. Skip this regression and retain release truncation and accessible site naming.
No completed additional source patch in these assigned groups needs application.

## Separately reviewed source integration

ROOT integrated these completed source fixes:

| Original commit                            | Release commit                             | Change                                                |
| ------------------------------------------ | ------------------------------------------ | ----------------------------------------------------- |
| `72f0c5057ceb4b5199da8463646b56cff251a259` | `99a703bd7e7ee474a091b0297cbfb3d2e351a633` | Scoped incident reads cannot perform writes           |
| `e7796c82189234782902190ac7cbc4fcd9058aad` | `d97d180f123f31a5e99374e1cf43ffe22daebdec` | Pinned glibc Chromium/browser and restricted renderer |
| `9867006940d57db330effdd5f2dd1eddacbc2ebf` | `d7bf216e5d281ae178163661fdfaef58f6a5f8cc` | Customer PDF deduplication and pagination             |
| `b1b1480a4d16a723d3ce8f2df4a8afcec28e7cb6` | `dd2b3dccb022140731544d3eb6f22115241de2ea` | Sandbox/environment boundaries                        |
| `00997ec8ec4ae5d639bd1a8bab2ee27e5dbb6df9` | `65135418698efdb4524750318fea644fc8b5c210` | Chromium install ordering before dependency prune     |

The separately reviewed changes must not be replaced by any older preservation branch.

## Remaining work and verification limits

Completed source is distinct from unadmitted signing/controller candidates, prepared
runtime descriptors, evidence runners, and historical acceptance records. Preserving a
candidate or runner does not admit it for execution or establish completion.

Historical acceptance remains 111 of 133, with 22 open criteria. This consolidation makes
no deployment claim, no new runtime acceptance claim, and no claim that all 133 are done.
ROOT runs the focused source checks and records their actual results separately.
No new checks are needed for source deliberately skipped in this review. If a skipped
delta is later reintroduced, use the affected deploy, responsive-shell, or AI sync/MQTT
tests before accepting it; those local tests do not establish live acceptance.

The adjacent JSON record binds unmatched commits, affected source paths, historical
evidence hashes and the primary index. Preserved handover documents in the release
are snapshots; their older branch-status statements are superseded by this record.

## Actual consolidation result

History retained at `bb235e9e802ded9846215c516be05fd18198082a`. Its tree is exactly
`4193175bd3c0874fdcedf3df5bf93dfacdfd2ed1`, equal to the combined source commit's tree.
The eight reviewed tips and two original Alerts/Reports source tips are ancestors.
This merge retained history; the five separate cherry-picks applied source fixes.

Fresh checks: 28 Reports renderer/PDF tests, 8 Alerts tests and 5 Reports Docker
checks passed. The same 12 summary-fixture failures reproduced on the original
`0dd8124a` release. The fixture omits the required incident owner projection; source
remains fail-closed. These baseline failures remain explicitly unresolved.

External dependency resolution was corrected without changing product source.
Tests used installed Playwright1.59.1 and mocked browser calls; they do not prove
pinned1.64.0 runtime, containment or customer PDF appearance on that runtime.
No staging deployment, device workflow or notification send occurred.
Frozen evidence is excluded from formatting to retain exact receipt hashes.
No test, security or memory gate was reduced.

The initial handover commit ran formatting successfully, but lint-staged reported
ignored artifacts during its re-add step despite returning zero. All 17 explicitly
staged paths were committed. Independent verification confirmed exact frozen evidence
bytes, ten retained tips, unchanged tested product source and primary index/files.
The final documentation commit runs the normal hooks separately; no bypass is used.
