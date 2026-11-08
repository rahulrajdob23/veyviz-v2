# Start here — complete Recordings handoff, revision 3

This is the complete supplementary Recordings package for a separate Codex thread. It includes the full revised plan, full execution instructions and the two original user-supplied design files. Nothing has been shortened into a summary. It is distinct from the engineering ZIP already being executed by the other thread.

## Execute

1. Read `Veyviz_Recordings_Separate_Codex_Thread_20261108.txt` in full. It supplies both repository identities, reviewed commits, proposed isolated branches, scope, ownership and execution controls.
2. Read `Veyviz_Recordings_UI_Integration_Plan_20261108.md` in full. Revision 3 supplies the complete source-backed design, dependency-ordered tasks, IAM and retention behavior, storage/provider boundaries, historical playback and connector plan, cross-workflow cases and acceptance gates.
3. Inspect the original `veyviz_recordings_ui_nvr_timeline (2).tsx` for the intended UI and interactions. Read `veyviz_recordings_engineering_integration_reference.md` as supporting context. They are original design inputs; the full revision-3 plan governs corrections to their sample behavior.
4. Use the repository's `$agent-orchestrator` skill and proceed with eligible work as directed by the complete instructions. Reconcile available current repository/operational state yourself. If ownership/access is genuinely unavailable, report that exact blocker while preserving the active run; do not invent a lease or restart the old programme.

## Binding latest decisions

- No storage-consumption UI or display-only reporting work. REC-31 is retired.
- No required AI bounding-box overlay; use alert/type, event description, time and markers.
- Keep deletion and tenant purge functional through explicit IAM permissions with no automatic/default grants, including for admins. Authorized role assignment must enable a real scoped action, and revocation must deny subsequent action. Preserve actual holds, authority and recovery.
- Browse using metadata and existing still thumbnails only. Explicit Play starts video; a thumbnail request must not silently open a video reader.
- Ensure direct historical NVR/DVR playback capability with application contract/capability gating and separately coordinated connector updates. No whole-file download or cloud upload is required before playback.
- Preserve current HTTP consumers and the documented unresolved new-UI cloud transport choice; do not silently decide it or block unrelated preparation.
- Keep this work in isolated worktrees under the existing coordinator, global lane limit and sole release authority. Preserve the original ZIP run and previous alert-policy corrections.

## Package integrity and readiness

`SHA256SUMS.txt` lists the byte-level SHA-256 of these five content files. The two original design inputs and the two full revision-3 documents are included byte-for-byte from their current source files. This archive does not include or replace the original running programme ZIP.

This package is ready to hand to Codex for implementation. It does not claim that product changes, IAM grants, deployments or client connector upgrades have already been performed.
