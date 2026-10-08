Fixed a concrete recording-consumer defect independently of runtime release. `RecordingPlayerScreen` retry cleared its error, discarded the real playback runtime's failure result and left an absent source on the loading screen. Retry now awaits the result and restores its error. Private authenticated proxy behavior is preserved.

Ready source: published commit `afeb7a117c0912f21eeed542ef5582b194a789f2`, branch `codex/recordings-v05-retry`, isolated checkout `C:/Users/rahul/.codex/worktrees/recordings-v05-review/veyviz-mobile-app-v2`, based on frozen integration `09efa595d80101aa2a90ea3be3b3f02696d3689c`. One changed source file: `apps/mobile/src/redesign-v2/more/RecordingPlayerScreen.tsx`. Astra source review GO; normal nonforce push passed and actual `git ls-remote` returned the exact commit. Review checkout clean before/after publication. See `publication.actual.json`. Not integrated, built or deployed.

Actual focused source/real-runtime check failed before and passed after; `git diff --check` passed. See `retry-before.actual.json` and `retry-after.actual.json`. Runtime source matches review checkout apart from CRLF/LF. Runnable check from the primary repository:

```powershell
rtk proxy node --max-old-space-size=96 artifacts/workflow-recovery-20261001/execution/recordings-independent-20261007/v05-consumer-20261008/retry-check.mjs C:/Users/rahul/.codex/worktrees/recordings-v05-review/veyviz-mobile-app-v2
```

This is component evidence, not an expiry/revocation acceptance test. No independent live V05 transition was permitted: no saved session exists, previous IAB session independence was unproven, and fresh authentication remains held by the Audit-release checkpoint gate. No anonymous request was substituted for a genuine consumer session. Backend recording SDK natural signed-expiry/owner-refresh and Web/mobile fresh-Range expiry/revocation remain incomplete; retained Alerts SDK mechanism evidence is partial only.

Exact hold: genuine expiry/refresh/revocation checks wait for both correctedAudit/runtimePASS and ROOT lease notification; retained-reader sequencing precedes session-consuming transitions. Runtime96791 untouched. Publication used Git remote transport only; no product network request, sign-in, grant, fixture, deployment or process mutation occurred. No checks were rerun during publication. Primary HEAD/index and integration09 unchanged. V05 remains open, acceptance 111/133.
