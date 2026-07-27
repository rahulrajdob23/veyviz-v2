# Current Task

Compressed 2026-07-27. Full history preserved in `context/CURRENT_TASK.archive.md`
(355 dated entries, 2026-05-17 to 2026-07-19). That archive is **not** auto-loaded.
Read the relevant slice on demand — see the memory map in `CLAUDE.md`.

## Active Work

- Branch: `codex/mobile-brainstorm-v1`, worktree `worktrees/mobile-brainstorm-v1`.
- Authoritative mobile checkout for deployment history:
  `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1` on `codex/mobile-execution-packs-v1`.
- Focus: Veyviz Mobile V2 redesign. Eight plan documents under
  `docs/superpowers/plans/2026-07-26-veyviz-mobile-v2-*.md` plus
  `2026-07-27-veyviz-mobile-v2-watchlist-contract.md`, and the ground-truth spec
  `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md`.
- New unmerged UI surface: `apps/mobile/src/redesign-v2/` (untracked).
- Recent commits fixed camera-health/capability/keystore tasks, exposed alert type
  and watchlist person name through mobile-experience, and used the registry camera
  name that already reaches mobile.

## Production State (as of 2026-07-19)

- Live target: GKE project `veyviz-product`, cluster
  `veyviz-product-gke-asia-south1`, namespace and Helm release `veyviz-product`.
- App: `https://app.veyviz.com`. Ingest: `https://ingest.veyviz.com`.
- Helm revision `95` deployed. Only the signed MQTT Bridge digest changed at 95;
  hooks disabled, deployment 1/1 ready.
- HD_AI toggle works end to end through the normal Web/API path. Policy version 13
  set HD_AI false, version 14 restored true, both published to MQTT with zero retries.
- Runtime gates green: edge/security 4/4; Pukalakkatt signed-out/admin/viewer
  production matrix passed.

## Open Blockers

- **External alert payload identity.** `pukalakkatt-ai-runtime-prod-v2` sends site
  `pukalakkatt-edappally`; it must send `pukalakkatt-builders-edappally` or omit the
  optional site metadata, then retry the same alert ID and object key. mTLS, IAM, and
  the upload URL all succeed — only final ingest is rejected. This is the vendor's fix,
  not ours.
- **Terraform deliberately unapplied.** The reviewed plan is 0 add, 0 change,
  7 destroy — all operator-managed secret versions. Do not apply it.
- **Pukalakkatt device proof.** Galaxy F22 is authenticated to KGF only. Dashboard
  renders Corridor and Dubbing Suite; Live renders Main Entrance and Dubbing Suite.
  Corridor signals but receives zero frames. Testing Pukalakkatt needs an interactive
  sign-in on the device — never inject credentials through ADB.
- **Mobile store release: NO_GO.** No production signing identity, no EAS project,
  no iOS proof. Push stays safe-default no-send until real FCM/APNs credentials are
  approved. Never fabricate provider delivery.

## Standing Rules Learned The Hard Way

- Helm upgrades must re-supply the exported live values first. Omitting them
  re-renders stale defaults (this broke the forensics migration hook twice).
- Production changes go through Cloud Build, Terraform, and Helm only. No
  `kubectl patch`, no direct DB edit, no Secret Manager payload mutation, no local
  Docker push.
- Never claim a live proof that was not run. Say what was skipped and why.
- Vendor/provider delivery evidence must come from provider logs, not from our
  mock canaries.
