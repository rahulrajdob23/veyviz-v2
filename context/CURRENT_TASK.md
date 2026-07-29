# Current Task

Updated 2026-07-29, just after midnight IST. Full deployment history in
`context/CURRENT_TASK.archive.md` (356 entries, not auto-loaded — see the memory map in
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
3. `docs/design/mobile-v2/HELD-SERVER-WORK.md` — every server/web change the owner held, with
   root causes. Server work stays held until they lift it.

## Where this stands

All 14 app-side blockers and effectively all majors from both audits are implemented and
committed (14 commits, `8b5a74ca..0d7da7ff`). Cross-tab navigation, session renewal, sign-out,
paged/acknowledging alerts, the evidence viewer, notification preferences, v2 EAS profiles, the
loud screenshot guard, and the UX pass (scrolling, Inter, card separation, safe-area sheets) are
all landed. **Live video has never shown a frame — needs a native dev-client rebuild, don't
claim it fixed until a frame is seen on the phone.** Fingerprint unlock default is one minute.
Critical alerts are now visually marked (triangle + soft red fill); the design's own High
orange still fails the contrast floor — open item for the token owner.

## Running right now

Nothing. All repair workflows finished and committed through `6f9ae82d`. A render-suite
verification run was in flight at the last checkpoint — re-run to confirm
(`pnpm run test:render`); every one of the 19 previously-failing tests was reported green by
the agent that fixed it. Run log for this session's 7 workflows archived — see memory map.

## Gates — ALL GREEN at `419280e1`

Typecheck 0 errors · Contract **677/677** · Render **493/493 across 76 suites** ·
`checkV2Tokens.mjs` silent · `checkV2Contrast.mjs` silent. First time every gate passed
together this session — re-run before trusting it after any further change:

```bash
cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render
node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs
```

## Uncommitted

- `services/mobile-experience/src/mobile-experience.service.ts` + `.spec.ts` — the held plates
  scope fix. Ready, lintable, uncommitted on purpose (server work). This is the entire reason
  Plates is empty for the tenant. Nothing else is uncommitted.

## Owner decisions taken this session

- Fingerprint grace default: **one minute** (was "Immediately" — a glance at another app cost a
  fingerprint).
- High vs Critical: approved fixing; delivered as Critical-is-marked (glyph + soft fill), no
  invented colour. Palette entry for High orange (darkened to clear 4.5:1) remains open for the
  token owner; `dangerHigh` tone key already exists as the hook. `AlertCard` rows still paint
  High/Critical identically — same defect, separate file, open.

## REMAINING WORK, in order

1. **Review pass over this session's tracks** — the owner asked for each track reviewed after
   implementation. Not yet done for: UX fix pass (63 files), Inter sweep, render repairs. Phase-1
   blocker work WAS reviewed. Cheap: read-only agents over committed diffs.

2. **Three known-open product defects, none started:**
   - **Home hides everything when no site can be named** — `HomeNavigator`'s isEmpty rule is
     `sites.length === 0`, blanking numbers, attention list, and all three doors for a tenant
     with live cameras and 78 alerts. **Most serious one left.**
   - **`AlertCard` still paints High and Critical identically** via its own `StatusTone` union.
     Chip rail fixed; alert rows below it were not.
   - **Palette needs `dangerHigh`/`dangerHighSoft`** — design's own High orange
     (`Veyviz Mobile v2.dc.html` line 1245) darkened to clear 4.5:1 against `surface` and its own
     soft fill, same recipe tokens.ts already uses for six other accents.
     `checkV2Contrast.mjs`'s hardcoded STATUSES list must gain the new name. `dangerHigh` tone
     key already exists as the hook.

3. **Native rebuild of the dev client** — WebRTC video, SVG icons, FLAG_SECURE, and the light
   splash all need it: `cd E:/vz`, sync changed files (never `rm -rf src` while Metro watches),
   `npx expo prebuild --platform android --clean --no-install`, then build. E:/vz exists because
   long worktree paths break CMake.

4. **On-device proof** (needs the owner present — every reload costs a sign-in): Live shows a
   real frame · fingerprint is one gesture with a one-minute grace · cross-tab taps arrive ·
   alerts page past 50, acknowledge, and open evidence · no business name shown as a slug. Read
   screen text with `uiautomator dump`; never claim a result from a screenshot.

5. **Persona testing**, never done: anxious first-time owner, daily triager, large-font older
   user, colour-blind user, intermittent-connectivity user.

6. **Named but never run:** `/qa`, `/design-review`, `/careful`, `/design-consultation`,
   `/devex-review`, `/document-generate`, `/skillify`.

## Working rules — commit discipline, model caps, fixture-vs-wire

Full narrative and incident detail archived (see memory map). Standing rules still in force:

- Commit and update this file at every stage boundary (one workflow finishing, one gate
  passing) — not when convenient, not only at the end. Once a session limit hits, nothing
  further is possible.
- Set `model` on every subagent, always. Cap fan-out (≤ ~5 concurrent — six hits rate limits);
  do the arithmetic first.
- One file per agent on Sonnet — a whole area (20+ findings, 40KB context) blows its window.
  Sequential inside a directory bucket, or two agents race the same file.
- Never `git add -A` (350MB of binaries + hook wipes tree). Small batches; lint-staged OOMs.
- PowerShell here-strings break the Bash tool — use `git commit -F -` heredoc. MSYS:
  `MSYS2_ARG_CONV_EXCL='*'` for adb paths. rtk compresses aggressively — `rtk proxy` for output
  you must see verbatim. checkV2Tokens scans comments too — a hex in a comment fails the gate.
- `react-native-safe-area-context`'s EdgeInsets type resolves to `{}` under this tsconfig — use
  `design-system/safeArea.ts` (`useScreenInsets`), never the raw context.
- jest.setup.ts has no expo-notifications mock — push registration is lazily loaded so
  `requireNativeModule('ExpoBadgeModule')` doesn't throw under jest-expo.
- **Verify against the wire, never a fixture** — every mobile fixture checked here has encoded
  a shape the server never sends (latest: a refresh stub returning the session it was asked to
  renew). Capture first: `cd /e/vz && node rn-fetch.js install|dump`, `node sweep.js`,
  `node shape2.js`, `node rn-reload.js`. Captured truths (2026-07-28, tenant kgf-studio):
  `/live/cameras` nests under identity/location with sourceStatus and capabilities.live;
  `/cameras` is flat with status "unknown" ×5; alert vocab is new|ack|closed (NO "open"), rollup
  78 = new:77 ack:1, high:77 medium:1; `/lpr/visits/search` 201 total:0 (server scope bug, fix
  uncommitted); preview tickets 201.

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
