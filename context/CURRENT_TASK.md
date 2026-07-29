# Current Task

Updated 2026-07-29, just after midnight IST. Full deployment history in
`context/CURRENT_TASK.archive.md` (355 entries, not auto-loaded — see the memory map in
`CLAUDE.md`).

## STANDING ORDER FROM THE PRODUCT OWNER — 2026-07-29 00:20 IST

**After 03:20 IST tonight, nothing resumes until the owner explicitly authorises it.**
Model policy until then: Fable 5 and Opus alternate on the hardest work (choose by remaining
quota), Sonnet for low/medium, and **every track is reviewed by Fable after it lands**. If
Opus/Sonnet quota runs out but Fable still has balance, continue on Fable until 03:20, then
full stop. If all quota runs out, pause immediately.

## READ FIRST

1. `docs/design/mobile-v2/AUDIT-2026-07-28.md` — the 617-agent feature audit (14 blockers,
   65 major; 92 refuted findings recorded with reasons).
2. `docs/design/mobile-v2/ux-audit/` — the 305-finding UX audit, split per area AND per source
   file (`by-file/`), each finding adversarially verified. `_refuted.md` holds the 57 knocked
   down.
3. `docs/design/mobile-v2/HELD-SERVER-WORK.md` — **every server/web change the owner held**,
   with root causes. The owner has read a summary of this. Server work stays held until they
   lift it.

## Where this stands in one paragraph

All 14 app-side blockers and effectively all majors from both audits are implemented and
committed (14 commits, `8b5a74ca..0d7da7ff`). Cross-tab navigation works, the session renews
itself, sign-out is confirmed, every dead end has a button, the alerts queue pages and
acknowledges, the evidence viewer is mounted, notification preferences exist, the EAS profiles
ship v2, the screenshot guard fails loudly, Live is wired to real WebRTC video, and the UX
pass (scrolling, Inter everywhere, card separation, safe-area sheets) is landed. **Live video
has never shown a frame — it needs a native rebuild of the dev client and must not be claimed
fixed until a frame is seen on the phone.** The fingerprint unlock default is now one minute.
Critical alerts are now visually marked (triangle + soft red fill) so 77 High can never be
mistaken for a Critical storm; the design's own High orange fails the repo's contrast floor,
so the palette entry is an open item for the token owner.

## Running right now

Nothing. All repair workflows are finished and committed through `6f9ae82d`.
A render-suite verification run was in flight at the last checkpoint; re-run it to confirm
(`pnpm run test:render`) — every one of the 19 previously-failing tests was reported green by
the agent that fixed it, each having run its own suite.

Runs completed this session: `wf_afa19ce5-3e4` (10 areas, 35 agents), `wf_e393ffc7-320`
(UX audit, 217 agents), `wf_ed16bd76-bca` (50-file resume, 63/64), `wf_f4f516a8-725`
(Inter sweep, 10/10), `wf_2ef2c0ec-89c` (nav + severity landed, 6 rate-limited),
`wf_8ce66585-d9d` (died on the Opus/Sonnet session limit, 0 results),
`wf_daad19b4-95c` (final render repair, 7/7 groups, all suites green).

## Gates — ALL GREEN at `419280e1`

Typecheck 0 errors · Contract **677/677** · Render **493/493 across 76 suites** ·
`checkV2Tokens.mjs` silent · `checkV2Contrast.mjs` silent.

This is the first time every gate has passed together in this session. Re-run before trusting
it after any further change:

```bash
cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render
node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs
```

## Uncommitted

- `services/mobile-experience/src/mobile-experience.service.ts` + `.spec.ts` — **the held
  plates scope fix.** Ready, lintable, uncommitted on purpose. This is the entire reason
  Plates is empty for the tenant. Nothing else is uncommitted.

## Owner decisions taken this session

- Fingerprint grace default: **one minute** (was "Immediately"; a glance at another app cost
  a fingerprint).
- High vs Critical: approved fixing; delivered as Critical-is-marked (glyph + soft fill),
  no invented colour. Palette entry for the design's High orange (darkened to clear 4.5:1)
  remains open for the token owner; `dangerHigh` tone key already exists as the hook.
  AlertCard rows still paint High/Critical identically — same defect, separate file, open.

## REMAINING WORK, in order

**1. Review pass over this session's tracks.** The owner asked for each track to be reviewed
after implementation. Not yet done for: the UX fix pass (63 files), the Inter sweep, the
render repairs. The phase-1 blocker work WAS reviewed (one reviewer per area). This is the
next thing to run, and it is cheap — read-only agents over committed diffs.

**3. Three known-open product defects, none of them started:**

- **Home hides everything when no site can be named.** `HomeNavigator`'s isEmpty rule is
  `sites.length === 0`, which blanks the numbers, the attention list and all three doors
  behind "Nothing to show yet". For a tenant with live cameras and 78 alerts that is a
  blank screen over a working estate. Found by an agent during the nav-test diagnosis,
  recorded, never fixed. **This is the most serious one left.**
- **`AlertCard` still paints High and Critical identically** through its own `StatusTone`
  union. The chip rail was fixed; the alert rows below it were not. Same defect, one file
  over.
- **Palette needs `dangerHigh`/`dangerHighSoft`** — the design's own High orange
  (`Veyviz Mobile v2.dc.html` line 1245) darkened by the smallest step clearing 4.5:1
  against `surface` and against its own soft fill, the exact recipe tokens.ts already
  records for six other accents. `checkV2Contrast.mjs` has a hardcoded STATUSES list that
  must gain the new name or the pair is never checked. The `dangerHigh` tone key already
  exists as the hook.

**4. Native rebuild of the dev client** — WebRTC video, the SVG icons, FLAG_SECURE and the
light splash ALL need it and none of them can be judged before it:
`cd E:/vz`, sync changed files from the worktree (never `rm -rf src` while Metro watches),
`npx expo prebuild --platform android --clean --no-install`, then build. Long paths break
CMake in the worktree; E:/vz exists precisely for this.

**5. On-device proof** (needs the owner present — every reload costs a sign-in):
Live shows a real frame · fingerprint is one gesture with a one-minute grace · cross-tab taps
arrive · alerts page past 50, acknowledge, and open evidence · no business name shown as a
slug. Read screen text back with `uiautomator dump`; never claim a result from a screenshot.

**6. Persona testing**, which the owner asked for explicitly and has never been done: the
anxious first-time owner, the daily triager, the large-font older user, the colour-blind user,
the intermittent-connectivity user.

**7. Named but never run:** `/qa`, `/design-review`, `/careful`, `/design-consultation`,
`/devex-review`, `/document-generate`, `/skillify`.

## Checkpoint discipline — learned the hard way, 2026-07-29

Once `You've hit your session limit` lands, NOTHING further is possible — not a commit, not a
handoff edit, not a note. Two runs died mid-flight before this was understood, and one left
the tree with broken typecheck that had to be repaired by hand next session.

**So: commit and update this file at every stage boundary, before starting the next stage.**
Not when convenient. Not at the end. A stage is one workflow completing, or one gate passing.

## Read the wire, never a fixture

Every mobile fixture ever checked here has encoded a shape the server never sends; the latest
was a refresh stub returning the same session it was asked to renew. Capture first:
`cd /e/vz && node rn-fetch.js install|dump`, `node sweep.js`, `node shape2.js`,
`node rn-reload.js`. Captured truths (2026-07-28, tenant kgf-studio): /live/cameras nests
under identity/location with sourceStatus and capabilities.live; /cameras is flat with status
"unknown" ×5; alert vocab is new|ack|closed (NO "open"), rollup 78 = new:77 ack:1, high:77
medium:1; /lpr/visits/search 201 total:0 (server scope bug, fix uncommitted); preview tickets 201.

## Working rules learned the hard way

- **Set `model` on every subagent, always.** 613 Opus agents happened.
- **Cap fan-out; do the arithmetic first.** And ≤ ~5 concurrent agents — six hit rate limits.
- **One file per agent** on Sonnet: a whole area (20+ findings + 40KB of context) blows its
  window; six died with "Prompt is too long" and retries burned 17 more.
- Sequential inside a directory bucket, or two agents race on the same render-test file.
- Commit between waves. The session limit killed 113 agents mid-run once; committed work
  survived, uncommitted mid-edits left typecheck broken (2 files, repaired by hand).
- Never `git add -A` (350MB of binaries + hook wipes tree). Small batches; lint-staged OOMs.
- PowerShell here-strings break the Bash tool; use `git commit -F -` heredoc.
- MSYS: `MSYS2_ARG_CONV_EXCL='*'` for adb paths.
- rtk compresses aggressively; use `rtk proxy` for output you must see verbatim.
- checkV2Tokens scans comments too — a hex in a comment fails the gate.
- react-native-safe-area-context's EdgeInsets type resolves to `{}` under this tsconfig;
  use `design-system/safeArea.ts` (useScreenInsets), never the raw context.
- jest.setup.ts has no expo-notifications mock; requireNativeModule('ExpoBadgeModule') throws
  under jest-expo — push registration is lazily loaded for this reason.

## How to run it

```bash
cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render
node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs

# E:/vz is the short-path build workspace (CMake dies on worktree path length).
cd E:/vz && EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 EXPO_PUBLIC_API_BASE_URL=https://app.veyviz.com \
  npx expo start --dev-client --port 8081
```

## Standing constraints

- Match score withheld end to end; never displayed, inferred, or given a field.
- Number plates are personal data; masking is the default (list shows last 2 chars only).
- Never render an internal identifier or machine key; business name absent > slug shown.
- Tenant isolation absolute. Server changes additive only. **Deploy nothing.**
- Mobile store release NO_GO until operator supplies: Play Console + app entry
  (ai.veyviz.mobile.v1), Android signing key, Expo account/project, Apple Developer Program,
  FCM/APNs. Push stays no-send; never claim a delivery.
- `kgf-studio-admin@veyviz.com` should be rotated; the session token pasted in an old
  transcript should be invalidated.
