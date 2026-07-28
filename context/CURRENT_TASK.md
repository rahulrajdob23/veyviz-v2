# Current Task

Updated 2026-07-27 evening. Full deployment history in
`context/CURRENT_TASK.archive.md` (355 entries, not auto-loaded — see the memory map
in `CLAUDE.md`).

## Where this stands in one paragraph

Veyviz Mobile V2 runs on the Galaxy F22 and signs in against live `app.veyviz.com`.
Home, Alerts and More work with real KGF Studio data; Live still shows a placeholder.
**The blocking navigation defect is fixed:** the tab bar is now Home, Live, Alerts,
Plates, More, and Insights is the top-bar overlay the design always had. Alerts no
longer leaks `cam-03` or `crowd_threshold_exceeded`. Settings has the Appearance
control and the app defaults to light instead of following the phone. Two departures
remain open: Portfolio Home's structure against its screenshot, and the icon set.
**Nothing since the last device session has been run on the phone** - all of it is
proven by tests only.

## Read these first

1. `docs/design/mobile-v2/CONFORMANCE-GAPS.md` — verified list of every departure from
   the design, with prototype line numbers and a fix order. **Start here.**
2. `docs/design/mobile-v2/` — the complete design package: `Veyviz Mobile v2.dc.html`,
   `support.js`, five design docs, and **ten screenshots**.
3. `docs/design/mobile-v2/docs/mobile-design-v2/DESIGN_SYSTEM.md` — tokens, type scale,
   language rules. 73 lines, read it whole.

**Build screens from the prototype markup and the screenshots.** Not from
`docs/superpowers/specs/2026-07-27-veyviz-mobile-v2-design-copy.md`, which is only the
strings. Building from that copy list is exactly how a whole tab bar went wrong while
every test stayed green — see the gap document's opening note.

## What is left

Two departures from `CONFORMANCE-GAPS.md`, in order:

1. **Portfolio Home does not match `screenshots/01-batch1.png` / `03-batch1.png`.**
   Missing: the "MG" avatar badge with "All businesses" + chevron as the scope
   control, the notification bell, the full summary line ("3 sites need your
   attention — everything else is running normally"), "2 urgent" in the danger
   colour in the section header, and attention cards with a coloured left bar,
   soft icon tile, uppercase severity label with a relative time, and an evidence
   footer. Home also greets with the raw email rather than a person's name.
2. **Icons are Material Icons, not the design's own SVG paths.** This one needs
   `react-native-svg` added and a native rebuild — it is not a rename.

Also open, found while fixing the Insights overlay: the design's Alerts screen has
a search field and a Filter icon beside the Insights button, the same row Plates
and Live have. Alerts still has a text "Filter" button in the body and no search.
Filter itself (screen D4) has never been built.

## What works, proven on the device

Sign-in end to end against live GCP: discovery ("1 tenant found for this login" ->
kgf-studio), password, fingerprint enrolment, fingerprint unlock with cancel falling
back to password, and a wrong password saying "That password did not match."
Home shows the real portfolio with human location chains and "Last seen — unknown"
rather than a fabricated zero. Alerts shows real rows with "— critical now" and
"Showing 50 · more not loaded". More shows the real account. Hardware Back returns to
Home without leaving the app.

**Font scale 2.0 is now verified — the earlier note was wrong.**
`adb shell settings put system font_scale 2.0` _does_ apply on this F22 (readback
confirms `2.0`, and the layout visibly reflows). On Account Discovery at 2.0 every
element stacks in order with no overlap and nothing clipped:

    Welcome back            227-338
    body copy               368-579
    field label             609-680
    input                   690-806
    Continue                841-924
    security note          1032-1089

Re-check the authenticated screens the same way; only A2 has been measured.

**Still not verified, do not claim:** TalkBack, and live video (needs a camera
actually streaming).

## Gates

`pnpm run typecheck` 0 errors. `pnpm test` 571/571. `pnpm run test:render` 247/247
across 48 suites, green both parallel and `--runInBand`. `pnpm run lint` clean.
`node tools/checkV2Tokens.mjs` and `tools/checkV2Contrast.mjs` pass.

**Fixed a pre-existing test-isolation bug** in `tests/render/v2/use-resource.render.test.tsx`:
its netinfo mock was registered `{ virtual: true }` from when the package was not
installed. It is installed now, so a virtual mock keyed to the test file's own
directory stopped applying as soon as another suite in the same worker resolved the
real module, and the offline case silently read as "unavailable". It passed alone and
failed in a full run. The mock is non-virtual now.

## Uncommitted, on disk, typechecking

Live is the remaining unwired tab: `LiveGridScreen`, `FullscreenLiveScreen`,
`CameraDetailScreen`, `CameraPreviewCard`, `useCameraDetail`,
`cameraDetailProjection` still have no `LiveNavigator`, so `LiveTab` is a
placeholder. `WorkspaceSwitcherSheet` (A6) and `BusinessOverviewScreen` (B2) are
also unmounted. `insights/` is now wired: `PlatesNavigator` mounts the plates
screens and `InsightsOverlay` mounts `InsightsHomeScreen`.

## How to run it

```bash
# tests
cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render

# build for the device - E:/vz is a short-path workspace; the repo path plus pnpm's
# virtual store produces CMake paths of ~390 chars against a Windows limit of 260
bash ~/.claude/jobs/<job>/tmp/sync-to-build.sh    # syncs source AND npm-installs if deps changed
cd E:/vz/android && ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk

# Metro MUST carry both env vars, and port 8081 must be free first -
# a stale bundler is why the phone showed v1 with no network twice this session
cd E:/vz && EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 EXPO_PUBLIC_API_BASE_URL=https://app.veyviz.com \
  npx expo start --dev-client --port 8081
```

## Working rules learned the hard way

- **Do not hand a whole tab to a Workflow agent.** One run returned nothing after
  3.2M tokens; agents die on `Prompt is too long`. Scope an agent to one screen, tell
  it to grep rather than read large files, and do not make it run full `typecheck` in
  a loop — that loop is what fills its context.
- `TaskList` does not show running workflows. Check
  `.../subagents/workflows/wf_*/journal.jsonl` for `started` vs `result` counts.
- `npx expo install` breaks in this pnpm workspace. Use pnpm at the version in
  `node_modules/expo/bundledNativeModules.json`, and always pass
  `--virtual-store-dir E:/tmp/veyviz-mobile-brainstorm-pnpm-vstore` — there is no
  `.npmrc` recording it, so a plain install relocates the store into the worktree and
  reintroduces the Windows path-length failure.
- An `eslint-disable` naming a rule this repo does not configure fails the lint gate.
- Never claim a device result from a screenshot. Read the screen text back with
  `uiautomator dump`; a screenshot can look right while the strings are wrong.

## Standing constraints

- Production changes go through Cloud Build, Terraform and Helm only.
- **Mobile store release: NO_GO.** No signing identity, no EAS project, no iOS proof.
  Push stays safe-default no-send until real FCM/APNs credentials are approved.
- Credentials were used on-device this session under explicit operator authorisation,
  overriding the standing no-ADB-credentials rule. **`kgf-studio-admin@veyviz.com`
  should be rotated.**
- `claude_design` MCP is configured and connects, but its tools only load at session
  start. A fresh session gets them.
