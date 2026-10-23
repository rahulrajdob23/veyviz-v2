# Repository consolidation — 22 October 2026

Authoritative checkout: `E:/vw/veyviz-mobile-app-v2`, branch
`codex/staging-acceptance-20261011`. The separately retained mobile checkout is
`C:/Users/rahul/.codex/worktrees/mobile-final-apk/veyviz-mobile-app-v2`.

## Preserved work

- `5147a86a0`: previously unpushed Reports source correction.
- `3fac30383`: all 14 modified and two untracked files found during this audit.
  This preserves mobile label/replay/name fixes, their test sources, phone helper,
  runtime records, checklist and the template-metadata read configuration.
  Preservation does not establish new test passes or deployment of these changes.
- `2765cbdd7`, `28c53b54b`, `d4ca3abbb`: qualification documentation and check
  definitions recovered from the isolated label branches.

All remaining mobile-branch commits are patch-equivalent to combined-branch work.
Both isolated label branches have exactly one non-equivalent application commit:
`e46d57273f4a517257f23f3e678348b81d9e78a4`. It deliberately excludes the held
Topology/Recordings archive barrier for a staging release. Applying that exclusion
to the combined working tree would remove retained implementation and tests.
The exclusion remains preserved as release history, not applied over the combined
implementation. Therefore the combined source must not be described as identical
to every deployed image, or automatically ready for a new full release.

The source owner confirmed the saved mobile patch has no exact-source Cloud
qualification and is not installed; no APK32 exists. Reports `5147a86a0` also has
no successful qualification: Cloud `65c14994` failed dependencies before its
render tests. Gateway `57bb10865` and Web `c86be8b56` have passed their recorded
checks and have images, but no 190/191 deployment was dispatched. The last known
Helm189 observation is from 20 October, not a fresh runtime verification today.
L01–L26 remain open for their full required acceptance variants.

The template-read configuration is an unexecuted, stale proposal. It is moved out
of its active-looking path to
`operator-label-fixes-20261020/history/cloudbuild.template-read.json.disabled`.
It must not be executed: human exclusions on Meta/WhatsApp administration/testing
and Arabic testing remain in force. Existing Admin phone sign-in is left intact.

## History and cleanup

Preserved immutable tags:

- `archive/consolidation-20261022/gateway-scoped-live`: `81f3469e39185c200a29484f2db57f8c75efc589`.
- `archive/consolidation-20261022/operator-label-qualified`: `7577eaada9b55f432e1fbe2114b4e67029611d03`.
- `archive/consolidation-20261022/operator-label-followup`: `d9d5ff5339687fa987d5e7b00c2f994fef069cec`.
- `archive/consolidation-20261022/mobile-final-apk`: `4881d69e8d0d34df572186e9a646686e38b43965`.

An explicit history-only merge records the isolated release and original mobile
ancestry while retaining the combined tree. Before that merge, patch comparison
confirmed that the sole unincorporated application delta was the deliberate held
feature exclusion described above; the qualification documents were incorporated
separately. Original branch references remain available.

Remote preservation was verified, and these clean worktrees were removed:

- `C:/Users/rahul/.codex/worktrees/gateway-scoped-live/veyviz-mobile-app-v2`
- `C:/Users/rahul/.codex/worktrees/operator-label-web-followup/veyviz-mobile-app-v2`
- `C:/Users/rahul/.codex/worktrees/web-scoped-live/veyviz-mobile-app-v2`

They contain no uncommitted/untracked work. Ignored contents are limited to
disposable Python bytecode caches in the first and third checkouts. Main-checkout
artifacts, private evidence and signed APK files remain untouched.

Cleanup completed on 22 October. Only the authoritative checkout and the original
mobile worktree remain registered. C: free space increased by 2,488,094,720 bytes
(approximately 2.49 GB) during cleanup; this is an observed disk-free delta.
The combined tree was unchanged by the history merge, and all preserved release
and mobile branch heads are reachable from its history. Four preservation tags
were pushed before any worktree removal.

## Verification scope

This is source reconciliation and preservation, with Git status, patch equivalence,
history, remote refs and worktree inventory checks. No application builds, product
tests, deployments, phone actions, acceptance awards or remote-main merge occur.
