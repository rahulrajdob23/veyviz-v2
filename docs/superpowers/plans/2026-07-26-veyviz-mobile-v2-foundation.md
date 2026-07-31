# Veyviz Mobile v2 — Foundation Implementation Plan

> ## ⚠ PARTIALLY SUPERSEDED — read the revision first
>
> Four independent plan reviews found defects in this document. Several tasks below are **known
> wrong** and will produce a broken app if built as written.
>
> **Before implementing anything here, read, in order:**
>
> 1. `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-payload-ground-truth.md`
> 2. `docs/superpowers/plans/2026-07-26-veyviz-mobile-v2-foundation-revision.md`
>
> Where this document and the revision disagree, **the revision is correct.**
>
> | Task here                         | Status                                                                                                      | Superseded by |
> | --------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------- |
> | Task 1 — dependencies             | `pnpm add` is wrong for Expo native modules; `@gorhom/bottom-sheet` is unused and must be dropped           | R8            |
> | Task 4 — `resolveResourceState`   | 401 must not map to `denied`; needs a `reauthenticate` state                                                | R5 Step 4     |
> | Task 6 — `useResource`            | `offline`, `stale` and `partial` are unreachable as written; the `deps` option is removed                   | R5            |
> | Task 7 — `AppTabs`                | must be a registry importing per-tab entry files, not edited by feature plans                               | R6 Step 2     |
> | Task 8 — `RedesignV2App`          | `granted={NO_CAPABILITIES}` leaves every capability off, so the app boots empty                             | R3 + R6       |
> | Task 9 — token guard              | its own test cannot pass, and the CLI silently does nothing on Windows                                      | R8 Step 4     |
> | Task 13 — `BiometricSessionStore` | `createExpoSecureSessionStorage()` discards `requireAuthentication`, so the fingerprint gate does not exist | R4            |
> | Task 16 — auth controller         | the Unlock screen is unreachable, and the password fallback signs in with an empty tenant                   | R4 Steps 5–6  |
>
> **Task 2 — contrast — CORRECTED IN PLACE, TWICE.** All five light-theme status colours and
> `text3` failed WCAG AA on their own backgrounds. Measured, not estimated — worst was warning at
> 2.11:1, which is the "Camera unavailable" pill, effectively unreadable outdoors on the target
> phone. The palette below now carries AA-passing values at the same hues: `healthy #0B7B4C` 4.72:1 ·
> `warning #916307` 4.69:1 · `danger #CD1F24` 4.64:1 · `intel #6A47F7` 4.63:1 ·
> `primary #2856FF` 4.69:1.
>
> **Second correction, found while implementing Task 2 (2026-07-27).** That first pass measured the
> light theme only, and only against `bg`. Asserting every foreground against every backdrop
> (`bg`, `surface`, `surface2`) exposed three more failures — one of them not marginal:
>
> | Token          | Was       | Worst ratio              | Now       | Worst ratio |
> | -------------- | --------- | ------------------------ | --------- | ----------- |
> | `light.text3`  | `#666F80` | 4.46:1 on `surface2`     | `#656E7F` | 4.53:1      |
> | `dark.text3`   | `#6C7688` | **3.40:1** on `surface2` | `#818B9B` | 4.53:1      |
> | `dark.primary` | `#5B82FF` | 4.44:1 on `primarySoft`  | `#5D84FF` | 4.53:1      |
>
> Hue and saturation are unchanged in all three; only lightness moved, by the smallest step that
> clears 4.5:1. `dark.text3` is the one a user would have noticed: de-emphasised captions at 11 and
> 13px, well under AA, on the theme most likely to be used at night.
>
> **Task 2 Step 1 must add a contrast assertion over every foreground/background pair** — done, in
> `tokens.contract.test.mjs`, covering text tones on backdrops, status colours on backdrops, and
> each status pill against its own soft fill, for both themes. R8 adds `tools/checkV2Contrast.mjs`,
> so the spec's "light and dark themes pass contrast checks" gate is enforced rather than asserted.
> Colour was the one design rule with a working guard (the raw-hex lint); it needed the same
> mechanism.
>
> **Every `test`-script edit in this document is void.** Task 1 Step 4 (append
> `designVersion.contract.test.mjs`) and Task 9 Step 3 (prepend `node tools/checkV2Tokens.mjs &&`)
> are both superseded by R0, which discovers contract tests by glob. Re-enumerating a path partially
> undoes R0.
>
> Tasks 3, 5, 10, 11, 12, 14, 15 and 17 stand as written.

> ## ✅ BUILT — and one structural correction (2026-07-27)
>
> **Tasks 1–16 are implemented and on disk.** `apps/mobile/src/redesign-v2/` holds the tokens,
> theme, state layer, component library, navigation shell and the whole auth flow. This document
> is now a record of how it was built plus the corrections below — not a to-do list. Task 17
> (device verification) ran: sign-in, discovery, fingerprint enrolment, fingerprint unlock and
> password fallback are all proven on the Galaxy F22. Font scale 2.0 and TalkBack are **not**
> verified; do not claim them.
>
> **The one thing this plan got structurally wrong: there is no Insights tab.**
> `docs/design/mobile-v2/Veyviz Mobile v2.dc.html` line 1315 defines the bottom navigation once —
> `home, live, alerts, plates, more`. Insights is a 42×42 top-bar button (`openAnalytics`,
> prototype line 217) that opens an app-wide overlay. This plan was written from an extracted list
> of copy strings rather than from the prototype markup, so every task below that names an
> `Insights` tab is wrong. **Already corrected in code** — `navigation/routes.ts`,
> `navigation/linking.ts`, `navigation/tabs/PlatesTab.tsx`, `insights/InsightsOverlay.tsx` — and
> corrected in place in Tasks 7, 8 and 16 below. Do not reintroduce it.
>
> Three further departures were found the same day and fixed: the theme now defaults to light and
> is owner-chosen in Settings (it followed the phone's `useColorScheme()`), Settings gained an
> Appearance control, and Alerts no longer renders camera identifiers or raw type keys.
> Full list and current state: `docs/design/mobile-v2/CONFORMANCE-GAPS.md`.
>
> **Still open against the design, and this plan owns them:** the bottom-nav icons are still
> Material glyphs, not the prototype's own SVG paths — but this is **no longer a dependency
> decision** (corrected 2026-07-28): `react-native-svg` is installed, `design-system/icons.ts`
> holds the design's geometry and `Icon.tsx` renders it; only `TAB_ICONS`/`AppTabs` and a native
> rebuild remain;
> **the design has no shared top bar at all** — each of the five tabs draws its own header, and the
> business switcher, the site card and the notifications bell are on Home and nowhere else
> (`openNotifications` and `openSitePick` each occur exactly once in the prototype, lines 218 and
> 225); and Home's own header is a business switcher where the build renders a title bar. See
> "Where the shell still departs from the design" below. Making `TopBar` a switcher-everywhere
> component would be a second wrong structure, not a fix.

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Build the v2 foundation — build flag, design tokens, themed navigation shell, truthful
resource-state layer, component library, and the full authentication and fingerprint-unlock flow —
so that `EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2` boots a themed, navigable app a user can genuinely
sign into on a Samsung Galaxy F22.

**Architecture:** A parallel UI tree at `apps/mobile/src/redesign-v2/` that consumes the existing
`apps/mobile/src/services/` runtime unchanged. `App.tsx` gains a single flag branch selecting v1 or
v2. Navigation is React Navigation. All rendering is driven by design tokens; all data passes
through one resource-state resolver that encodes the design's truthfulness rules.

**Tech Stack:** React Native 0.81.5, Expo 54, TypeScript 5.6, React Navigation 7,
`expo-local-authentication`, `expo-secure-store`. Tests: `node --test` contract tests plus
`jest-expo` render tests.

`@gorhom/bottom-sheet` was in an earlier draft of this line and is **not** a dependency of this work.
Nothing imports it; the banner above and R8 both drop it. Do not install it.

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`

## Global Constraints

- Scope is limited to `apps/mobile/src/redesign-v2/`, plus one flag branch in `apps/mobile/App.tsx`,
  dependency additions in `apps/mobile/package.json`, and env declarations in `apps/mobile/src/env.d.ts`.
- Never modify: `apps/web`, `services/`, `libs/`, `deploy/`, `apps/mobile/src/native/`,
  `apps/mobile/src/services/`, `apps/mobile/src/stitch/`.
- Use only public HTTPS mobile API routes through `VeyvizApiPorts`. Never reach databases, storage,
  internal services, camera transports, MediaMTX, RTSP, object refs, or signed URLs directly.
- Tokens live only in device SecureStore or in-memory state. The password is never stored, never
  logged, never placed in a URL.
- Fail closed when a capability or tenant is disabled.
- Preserve Product-owner authority, permission and resource checks, audit, legal acceptance, media
  privacy, and tenant isolation.
- The 2026-07-18 transitional native authentication decision is unchanged. Sign-in uses the existing
  `VeyvizApiPorts.signIn` path, retaining its tenant allowlist, rate limits, audit behaviour and both
  kill switches.
- Spacing values are only `4, 8, 12, 16, 24, 32, 48, 64`. Minimum tap target 44×44.
- At most four font sizes per screen and two weights. Values render heavier than their labels.
- No raw hex colour may appear in any file outside `design-system/tokens.ts`.
- Status is never communicated by colour alone; every state also carries an icon and text.
- Human language only. Never surface `WHEP`, `SDP`, `ICE`, `SMTP`, upstream service names, camera
  resource IDs, agent IDs, or raw exceptions.
- Logic lives in `.ts` modules with no JSX so it is contract-testable; JSX lives in `.tsx` and is
  render-tested.
- Default remains v1. `EXPO_PUBLIC_MOBILE_DESIGN_VERSION` must equal `v2` to boot the redesign.
- `pnpm --filter @veyviz/mobile run test:all` must pass before any task is considered complete.

## File Structure

```
apps/mobile/
  App.tsx                                     MODIFY: flag branch only
  package.json                                MODIFY: dependencies
  src/env.d.ts                                MODIFY: add EXPO_PUBLIC_MOBILE_DESIGN_VERSION
  src/redesign-v2/
    RedesignV2App.tsx                         root: providers + navigator
    designVersion.ts                          isRedesignV2Enabled() - the flag App.tsx branches on
    design-system/
      tokens.ts                               colour/spacing/radius/typography primitives
      theme.ts                                light + dark themes, ThemeProvider, useTheme,
                                              DEFAULT_SCHEME='light', useThemeControl
      motion.ts                               durations, easings, reduced-motion helper
      icons.ts                                the design's own SVG geometry, verbatim from the
                                              prototype - not an icon font
      brand.ts                                logo assets + aspect ratios per scheme
      brand/                                  the logo PNGs themselves
      components/
        index.ts
        StatusPill.tsx  MetricCard.tsx  SectionHeader.tsx  EmptyState.tsx
        ErrorState.tsx  LoadingSkeleton.tsx  ResourceBoundary.tsx
        PrimaryButton.tsx  SecondaryButton.tsx  IconButton.tsx  TextField.tsx
        HumanLocationLabel.tsx  FreshnessLabel.tsx
        AppShell.tsx  TopBar.tsx  ScopeSelector.tsx  Avatar.tsx
        Icon.tsx                              one icon component for the whole app: draws
                                              icons.ts through react-native-svg, falls back to
                                              MaterialIcons for names not yet migrated
    state/
      resourceState.ts                        pure resolver - the truthfulness rules
      useResource.ts                          React binding over resourceState
      freshness.ts                            pure relative-time formatting
      capability.ts                           pure capability resolution
      accessResolution.ts                     permission strings -> capabilities
      CapabilityContext.tsx                   provider
      ScopeContext.tsx                        provider
      ServicesContext.tsx                     ports, session, name maps, account actions
      useConnectivity.ts                      offline detection for resourceState
    navigation/
      RootNavigator.tsx                       Splash / Auth / Tabs
      AppTabs.tsx                             five bottom tabs
      tabs/                                   one entry file per tab, imported by AppTabs
      linking.ts                              deep-link config for notification taps
      routes.ts                               route name + param type unions
    insights/
      InsightsOverlay.tsx                     shell-level: one Modal above the tab
                                              navigator, plus <InsightsButton />.
                                              Shell scope, not a feature - the design's
                                              Insights is a top-bar button, not a tab.
    auth/
      biometricState.ts                       pure unlock state machine
      biometricStore.ts                       biometric-gated SecureStore wrapper
      protectedStorage.ts                     SecureStore wrapper that keeps requireAuthentication
      authFlow.ts                             pure launch-destination resolution
      authAccount.ts                          workspace/account selection
      useAuthController.ts                    binds session runtime + biometric
      AuthNavigator.tsx                       discovery/password/enrollment/unlock stack
      SplashScreen.tsx  AccountDiscoveryScreen.tsx  PasswordLoginScreen.tsx
      WorkspaceSwitcherSheet.tsx
      screens/BiometricEnrollmentScreen.tsx  screens/FingerprintUnlockScreen.tsx
  tests/render/v2/                            render tests for v2 screens/components
  tools/checkV2Tokens.mjs                     raw-hex guard
```

**Built since:** `AppShell`, `TopBar`, `ScopeSelector` and `Avatar` are in
`design-system/components/` and exported from `index.ts`. `WorkspaceSwitcherSheet` lives in
`auth/` and replaced the "sign out and back in" workaround — `Switch account` now switches
workspace in place.

**Still deferred** to the feature plans, because their shape depends on the screens that consume
them: `FilterSheet`, `ActionSheet`, `AttentionCard`, `SiteCard`, `CameraPreviewCard`, `AlertCard`,
`RecordingCard`, `VehicleVisitCard`, `EvidenceViewer`. `CameraPreviewCard` is on disk under
`live/components/` awaiting navigator wiring.

**Never built, and correctly so:** `BiometricPromptCard`. Task 15 Step 3 specifies it; nothing in
the tree imports it, and `auth/screens/BiometricEnrollmentScreen.tsx` renders the design's two
reassurance rows (prototype lines 143–150) inline. A one-use component is not worth the file.
Treat Task 15 Step 3 and the `components/index.ts` export in Task 15 Step 6 as void.

Contract tests live beside their module as `*.contract.test.mjs` and are loaded through the existing
`src/services/mobileMediaTestLoader.mjs` helper using a relative path, e.g.
`loadServiceModule('../redesign-v2/state/resourceState.ts')`.

---

## Task 1: Dependencies, build flag, and env declarations

**Files:**

- Modify: `apps/mobile/package.json`
- Modify: `apps/mobile/src/env.d.ts`
- Create: `apps/mobile/src/redesign-v2/designVersion.ts`
- Test: `apps/mobile/src/redesign-v2/designVersion.contract.test.mjs`

**Interfaces:**

- Consumes: nothing.
- Produces: `isRedesignV2Enabled(env?: { EXPO_PUBLIC_MOBILE_DESIGN_VERSION?: string }): boolean`.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/designVersion.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../services/mobileMediaTestLoader.mjs';

const module = loadServiceModule('../redesign-v2/designVersion.ts');

test('v2 is opt-in and defaults to the v1 experience', () => {
  assert.equal(module.isRedesignV2Enabled({}), false);
  assert.equal(module.isRedesignV2Enabled({ EXPO_PUBLIC_MOBILE_DESIGN_VERSION: undefined }), false);
  assert.equal(module.isRedesignV2Enabled({ EXPO_PUBLIC_MOBILE_DESIGN_VERSION: 'v1' }), false);
});

test('only the exact v2 token enables the redesign', () => {
  assert.equal(module.isRedesignV2Enabled({ EXPO_PUBLIC_MOBILE_DESIGN_VERSION: 'v2' }), true);
  assert.equal(module.isRedesignV2Enabled({ EXPO_PUBLIC_MOBILE_DESIGN_VERSION: ' V2 ' }), true);
  assert.equal(
    module.isRedesignV2Enabled({ EXPO_PUBLIC_MOBILE_DESIGN_VERSION: 'v2-preview' }),
    false,
  );
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/designVersion.contract.test.mjs`
  Expected: FAIL — module file does not exist.

- [ ] **Step 3: Write minimal implementation**

```ts
// apps/mobile/src/redesign-v2/designVersion.ts
export type DesignVersionEnv = {
  EXPO_PUBLIC_MOBILE_DESIGN_VERSION?: string;
};

export function isRedesignV2Enabled(env: DesignVersionEnv = process.env): boolean {
  return env.EXPO_PUBLIC_MOBILE_DESIGN_VERSION?.trim().toLowerCase() === 'v2';
}
```

- [ ] **Step 4: Add the env declaration**

  In `apps/mobile/src/env.d.ts`, add inside `interface ProcessEnv`:

```ts
    EXPO_PUBLIC_MOBILE_DESIGN_VERSION?: string;
```

- [ ] **Step 5: Add dependencies**

  Run from the repository root:

```bash
pnpm --filter @veyviz/mobile add @react-navigation/native@^7 @react-navigation/native-stack@^7 \
  @react-navigation/bottom-tabs@^7 react-native-screens react-native-gesture-handler \
  @gorhom/bottom-sheet expo-local-authentication
```

Expected: `package.json` gains exactly these seven entries and nothing else.

- [ ] **Step 6: Register the new contract test**

  In `apps/mobile/package.json`, append `src/redesign-v2/designVersion.contract.test.mjs` to the
  file list in the `test` script, before the trailing `&& tsc --noEmit`.

- [ ] **Step 7: Run tests and verify they pass**

  Run: `pnpm --filter @veyviz/mobile run test`
  Expected: PASS, including the new file.

- [ ] **Step 8: Commit**

```bash
git add apps/mobile/package.json apps/mobile/src/env.d.ts apps/mobile/src/redesign-v2/
git commit -m "feat(mobile): add v2 design version flag and navigation dependencies"
```

---

## Task 2: Design tokens

**Files:**

- Create: `apps/mobile/src/redesign-v2/design-system/tokens.ts`
- Test: `apps/mobile/src/redesign-v2/design-system/tokens.contract.test.mjs`

**Interfaces:**

- Consumes: nothing.
- Produces: `palette`, `spacing`, `radius`, `fontSize`, `fontWeight`, `lineHeight`, `touch`, and the
  types `SpacingToken`, `RadiusToken`.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/design-system/tokens.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const module = loadServiceModule('../redesign-v2/design-system/tokens.ts');

test('spacing is restricted to the eight-point scale', () => {
  assert.deepEqual(Object.values(module.spacing), [4, 8, 12, 16, 24, 32, 48, 64]);
});

test('tap targets never fall below the accessibility floor', () => {
  assert.equal(module.touch.minimum, 44);
});

test('every status colour exists in both themes', () => {
  for (const status of ['healthy', 'warning', 'danger', 'intel', 'primary']) {
    assert.equal(typeof module.palette.light[status], 'string', `light.${status}`);
    assert.equal(typeof module.palette.dark[status], 'string', `dark.${status}`);
    assert.equal(typeof module.palette.light[`${status}Soft`], 'string', `light.${status}Soft`);
    assert.equal(typeof module.palette.dark[`${status}Soft`], 'string', `dark.${status}Soft`);
  }
});

test('the light and dark palettes expose an identical token set', () => {
  assert.deepEqual(
    Object.keys(module.palette.light).sort(),
    Object.keys(module.palette.dark).sort(),
  );
});

test('type scale stays within four sizes plus display and caption', () => {
  assert.deepEqual(Object.keys(module.fontSize), [
    'caption',
    'label',
    'body',
    'section',
    'title',
    'display',
  ]);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/design-system/tokens.contract.test.mjs`
  Expected: FAIL — module file does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/design-system/tokens.ts
export const spacing = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
  xxxl: 64,
} as const;

export const radius = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 } as const;

export const touch = { minimum: 44 } as const;

export const fontSize = {
  caption: 11,
  label: 13,
  body: 15,
  section: 17,
  title: 22,
  display: 34,
} as const;

export const lineHeight = {
  caption: 16,
  label: 18,
  body: 22,
  section: 24,
  title: 28,
  display: 40,
} as const;

export const fontWeight = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
  heavy: '800',
} as const;

export const palette = {
  light: {
    bg: '#F3F5F9',
    surface: '#FFFFFF',
    surface2: '#EDF1F7',
    border: '#E4E8F0',
    text: '#151A23',
    text2: '#5A6472',
    text3: '#656E7F',
    primary: '#2856FF',
    primarySoft: '#E9EEFF',
    healthy: '#0B7B4C',
    healthySoft: '#E2F6ED',
    warning: '#916307',
    warningSoft: '#FCF1DA',
    danger: '#CD1F24',
    dangerSoft: '#FCE7E7',
    intel: '#6A47F7',
    intelSoft: '#EFEAFE',
    scrim: 'rgba(0,0,0,0.55)',
  },
  dark: {
    bg: '#0E1218',
    surface: '#161B23',
    surface2: '#1E242E',
    border: '#28303B',
    text: '#EEF2F8',
    text2: '#A4AEBE',
    text3: '#818B9B',
    primary: '#5D84FF',
    primarySoft: '#182347',
    healthy: '#2BC47E',
    healthySoft: '#10301F',
    warning: '#F0B23C',
    warningSoft: '#33280F',
    danger: '#FF5A61',
    dangerSoft: '#3A1618',
    intel: '#9E86FF',
    intelSoft: '#241C40',
    scrim: 'rgba(0,0,0,0.65)',
  },
} as const;

export type SpacingToken = keyof typeof spacing;
export type RadiusToken = keyof typeof radius;
export type PaletteToken = keyof typeof palette.light;
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/design-system/tokens.contract.test.mjs`
  Expected: PASS — all five tests.

- [ ] **Step 5: Register the test and commit**

  Append the test path to the `test` script in `apps/mobile/package.json`, then:

```bash
git add apps/mobile/src/redesign-v2/design-system/ apps/mobile/package.json
git commit -m "feat(mobile): add v2 design tokens for light and dark themes"
```

---

## Task 3: Theme provider and motion tokens

**Files:**

- Create: `apps/mobile/src/redesign-v2/design-system/theme.ts`
- Create: `apps/mobile/src/redesign-v2/design-system/motion.ts`
- Test: `apps/mobile/src/redesign-v2/design-system/theme.contract.test.mjs`

**Interfaces:**

- Consumes: `palette`, `spacing`, `radius`, `fontSize`, `lineHeight`, `fontWeight`, `touch` from `./tokens`.
- Produces:
  - `buildTheme(scheme: 'light' | 'dark'): Theme` where
    `Theme = { scheme; color: Record<PaletteToken, string>; spacing; radius; fontSize; lineHeight; fontWeight; fontFamily; touch }`
  - `ThemeProvider({ scheme?, children })` and `useTheme(): Theme` from the same module.
  - `DEFAULT_SCHEME: ThemeScheme = 'light'` and `useThemeControl(): { scheme, setScheme }`.
    **Added 2026-07-27.** The prototype's own brand prop declares `defaultTheme: 'light'`
    (`Veyviz Mobile v2.dc.html` line 1071) and the theme is changed in Settings, not by changing
    the phone. `scheme` on `ThemeProvider` is optional: the app passes the owner's stored choice
    once at boot, tests pass a fixed scheme, and omitting it falls back to `DEFAULT_SCHEME`.
    `useThemeControl` is read only by the Settings Appearance row (`toggleTheme`, prototype
    line 1375); every other consumer wants resolved tokens from `useTheme()`.
  - From `motion.ts`: `duration = { fast: 120, base: 200, slow: 320 }` and
    `resolveDuration(ms: number, reduceMotion: boolean): number`.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/design-system/theme.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const theme = loadServiceModule('../redesign-v2/design-system/theme.ts');
const motion = loadServiceModule('../redesign-v2/design-system/motion.ts');

test('both schemes resolve a complete colour set', () => {
  const light = theme.buildTheme('light');
  const dark = theme.buildTheme('dark');
  assert.equal(light.scheme, 'light');
  assert.equal(dark.scheme, 'dark');
  assert.deepEqual(Object.keys(light.color).sort(), Object.keys(dark.color).sort());
  assert.notEqual(light.color.bg, dark.color.bg);
});

test('reduced motion collapses every duration to zero', () => {
  assert.equal(motion.resolveDuration(motion.duration.base, false), motion.duration.base);
  assert.equal(motion.resolveDuration(motion.duration.base, true), 0);
  assert.equal(motion.resolveDuration(motion.duration.slow, true), 0);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/design-system/theme.contract.test.mjs`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `motion.ts`**

```ts
// apps/mobile/src/redesign-v2/design-system/motion.ts
export const duration = { fast: 120, base: 200, slow: 320 } as const;

export const easing = { standard: 'ease-out', emphasised: 'ease-in-out' } as const;

export function resolveDuration(ms: number, reduceMotion: boolean): number {
  return reduceMotion ? 0 : ms;
}
```

- [ ] **Step 4: Write `theme.ts`**

```ts
// apps/mobile/src/redesign-v2/design-system/theme.ts
import React, { createContext, useContext, useMemo } from 'react';

import {
  fontSize,
  fontWeight,
  lineHeight,
  palette,
  radius,
  spacing,
  touch,
  type PaletteToken,
} from './tokens';

export type ThemeScheme = 'light' | 'dark';

export type Theme = {
  scheme: ThemeScheme;
  color: Record<PaletteToken, string>;
  spacing: typeof spacing;
  radius: typeof radius;
  fontSize: typeof fontSize;
  lineHeight: typeof lineHeight;
  fontWeight: typeof fontWeight;
  touch: typeof touch;
};

export function buildTheme(scheme: ThemeScheme): Theme {
  return {
    scheme,
    color: { ...palette[scheme] },
    spacing,
    radius,
    fontSize,
    lineHeight,
    fontWeight,
    touch,
  };
}

const ThemeContext = createContext<Theme>(buildTheme('dark'));

export function ThemeProvider({
  scheme,
  children,
}: {
  scheme: ThemeScheme;
  children: React.ReactNode;
}) {
  const value = useMemo(() => buildTheme(scheme), [scheme]);
  return React.createElement(ThemeContext.Provider, { value }, children);
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}
```

- [ ] **Step 5: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/design-system/theme.contract.test.mjs`
  Expected: PASS — both tests.

- [ ] **Step 6: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/design-system/ apps/mobile/package.json
git commit -m "feat(mobile): add v2 theme provider and motion tokens"
```

---

## Task 4: Truthful resource state resolver

This is the module that encodes the spec's honesty rules. Every screen in v2 renders from it.

**Files:**

- Create: `apps/mobile/src/redesign-v2/state/resourceState.ts`
- Test: `apps/mobile/src/redesign-v2/state/resourceState.contract.test.mjs`

**Interfaces:**

- Consumes: `MobileApiResult`, `MobileApiError` shapes from `../../services/mobileApiClient`
  (structural only — import the types, do not modify that file).
- Produces:

```ts
export type ResourceStatus =
  | 'loading'
  | 'ready'
  | 'empty'
  | 'partial'
  | 'stale'
  | 'offline'
  | 'denied'
  | 'unavailable'
  | 'error';

export type ResourceState<T> = {
  status: ResourceStatus;
  data: T | null;
  error: { code: string; message: string; retryable: boolean } | null;
  truncated: { shown: number } | null;
};

export type ResolveResourceInput<T> = {
  result: { ok: true; data: T } | { ok: false; error: MobileApiError } | null;
  isOffline?: boolean;
  isStale?: boolean;
  isEmpty?: (data: T) => boolean;
  truncation?: { shown: number; capped: boolean };
};

export function resolveResourceState<T>(input: ResolveResourceInput<T>): ResourceState<T>;
export function formatCountLabel(value: number | null | undefined): string;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/state/resourceState.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveResourceState, formatCountLabel } = loadServiceModule(
  '../redesign-v2/state/resourceState.ts',
);

const failure = (code, status, retryable = false) => ({
  ok: false,
  error: { code, message: 'failed', retryable, status },
});

test('a pending request is loading and never renders as empty', () => {
  const state = resolveResourceState({ result: null });
  assert.equal(state.status, 'loading');
  assert.equal(state.data, null);
});

test('offline outranks any error so the user is told the real reason', () => {
  const state = resolveResourceState({ result: failure('network', undefined), isOffline: true });
  assert.equal(state.status, 'offline');
});

test('permission failures are denied, not generic errors', () => {
  assert.equal(resolveResourceState({ result: failure('forbidden', 403) }).status, 'denied');
});

test('absent capabilities are unavailable, not empty and not degraded', () => {
  assert.equal(resolveResourceState({ result: failure('not_found', 404) }).status, 'unavailable');
  assert.equal(resolveResourceState({ result: failure('unsupported', 501) }).status, 'unavailable');
});

test('a service failure is an error and is never presented as no data', () => {
  const state = resolveResourceState({ result: failure('upstream', 500, true) });
  assert.equal(state.status, 'error');
  assert.equal(state.data, null);
  assert.equal(state.error.retryable, true);
});

test('emptiness is only claimed when the caller proves the payload is empty', () => {
  const empty = resolveResourceState({
    result: { ok: true, data: [] },
    isEmpty: (d) => d.length === 0,
  });
  assert.equal(empty.status, 'empty');
  const ready = resolveResourceState({
    result: { ok: true, data: [1] },
    isEmpty: (d) => d.length === 0,
  });
  assert.equal(ready.status, 'ready');
});

test('a capped list reports as partial and carries what it actually showed', () => {
  const state = resolveResourceState({
    result: { ok: true, data: [1, 2, 3] },
    truncation: { shown: 3, capped: true },
  });
  assert.equal(state.status, 'partial');
  assert.deepEqual(state.truncated, { shown: 3 });
});

test('stale data still renders but says so', () => {
  const state = resolveResourceState({ result: { ok: true, data: [1] }, isStale: true });
  assert.equal(state.status, 'stale');
  assert.deepEqual(state.data, [1]);
});

test('unknown never renders as zero', () => {
  assert.equal(formatCountLabel(null), '\u2014');
  assert.equal(formatCountLabel(undefined), '\u2014');
  assert.equal(formatCountLabel(0), '0');
  assert.equal(formatCountLabel(12), '12');
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/resourceState.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/state/resourceState.ts
import type { MobileApiError } from '../../services/mobileApiClient';

export type ResourceStatus =
  | 'loading'
  | 'ready'
  | 'empty'
  | 'partial'
  | 'stale'
  | 'offline'
  | 'denied'
  | 'unavailable'
  | 'error';

export type ResourceState<T> = {
  status: ResourceStatus;
  data: T | null;
  error: { code: string; message: string; retryable: boolean } | null;
  truncated: { shown: number } | null;
};

export type ResolveResourceInput<T> = {
  result: { ok: true; data: T } | { ok: false; error: MobileApiError } | null;
  isOffline?: boolean;
  isStale?: boolean;
  isEmpty?: (data: T) => boolean;
  truncation?: { shown: number; capped: boolean };
};

const DENIED_CODES = new Set(['forbidden', 'denied', 'permission_denied']);
const UNAVAILABLE_CODES = new Set(['not_found', 'unsupported', 'unavailable']);

function statusForError(error: MobileApiError): ResourceStatus {
  if (error.status === 403 || error.status === 401 || DENIED_CODES.has(error.code)) return 'denied';
  if (error.status === 404 || error.status === 501 || UNAVAILABLE_CODES.has(error.code)) {
    return 'unavailable';
  }
  return 'error';
}

export function resolveResourceState<T>(input: ResolveResourceInput<T>): ResourceState<T> {
  const base: ResourceState<T> = { status: 'loading', data: null, error: null, truncated: null };

  if (input.result === null) return base;

  if (!input.result.ok) {
    const error = input.result.error;
    // Offline is the honest reason and outranks whatever the transport reported.
    const status = input.isOffline ? 'offline' : statusForError(error);
    return {
      ...base,
      status,
      error: { code: error.code, message: error.message, retryable: error.retryable },
    };
  }

  const data = input.result.data;

  if (input.isEmpty?.(data)) return { ...base, status: 'empty', data };
  if (input.truncation?.capped) {
    return { ...base, status: 'partial', data, truncated: { shown: input.truncation.shown } };
  }
  if (input.isStale) return { ...base, status: 'stale', data };

  return { ...base, status: 'ready', data };
}

export function formatCountLabel(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '\u2014';
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/resourceState.contract.test.mjs`
  Expected: PASS — all nine tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/state/ apps/mobile/package.json
git commit -m "feat(mobile): add v2 truthful resource state resolver"
```

---

## Task 5: Freshness and capability resolution

**Files:**

- Create: `apps/mobile/src/redesign-v2/state/freshness.ts`
- Create: `apps/mobile/src/redesign-v2/state/capability.ts`
- Test: `apps/mobile/src/redesign-v2/state/freshness.contract.test.mjs`
- Test: `apps/mobile/src/redesign-v2/state/capability.contract.test.mjs`

**Interfaces:**

- Consumes: `ResourceStatus` from `./resourceState`.
- Produces:
  - `formatFreshness(observedAt: string | null | undefined, now: Date): string`
  - `type CapabilityName = 'live' | 'recordings' | 'analytics' | 'lnpr' | 'watchlist' | 'notifications' | 'reports'`
  - `resolveCapabilities(input: { granted: readonly string[]; failed?: Partial<Record<CapabilityName, ResourceStatus>> }): Record<CapabilityName, boolean>`

- [ ] **Step 1: Write failing tests**

```js
// apps/mobile/src/redesign-v2/state/freshness.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { formatFreshness } = loadServiceModule('../redesign-v2/state/freshness.ts');

const now = new Date('2026-07-26T12:00:00.000Z');

test('freshness reads in owner language, never as a timestamp', () => {
  assert.equal(formatFreshness('2026-07-26T11:59:30.000Z', now), 'Just now');
  assert.equal(formatFreshness('2026-07-26T11:56:00.000Z', now), 'Last seen 4 minutes ago');
  assert.equal(formatFreshness('2026-07-26T11:00:00.000Z', now), 'Last seen 1 hour ago');
  assert.equal(formatFreshness('2026-07-24T12:00:00.000Z', now), 'Last seen 2 days ago');
});

test('an unknown observation time is never rendered as now', () => {
  assert.equal(formatFreshness(null, now), 'Last seen \u2014 unknown');
  assert.equal(formatFreshness(undefined, now), 'Last seen \u2014 unknown');
  assert.equal(formatFreshness('not-a-date', now), 'Last seen \u2014 unknown');
});
```

```js
// apps/mobile/src/redesign-v2/state/capability.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveCapabilities } = loadServiceModule('../redesign-v2/state/capability.ts');

test('capabilities are off unless explicitly granted, so the UI fails closed', () => {
  const caps = resolveCapabilities({ granted: [] });
  assert.equal(caps.live, false);
  assert.equal(caps.lnpr, false);
  assert.equal(caps.reports, false);
});

test('granted capabilities switch on', () => {
  const caps = resolveCapabilities({ granted: ['live', 'recordings'] });
  assert.equal(caps.live, true);
  assert.equal(caps.recordings, true);
  assert.equal(caps.analytics, false);
});

test('a denied or unavailable route removes the capability even when granted', () => {
  assert.equal(resolveCapabilities({ granted: ['live'], failed: { live: 'denied' } }).live, false);
  assert.equal(
    resolveCapabilities({ granted: ['lnpr'], failed: { lnpr: 'unavailable' } }).lnpr,
    false,
  );
});

test('a transient error does not hide a capability the user really has', () => {
  assert.equal(resolveCapabilities({ granted: ['live'], failed: { live: 'error' } }).live, true);
});
```

- [ ] **Step 2: Run tests and verify they fail**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/freshness.contract.test.mjs src/redesign-v2/state/capability.contract.test.mjs`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `freshness.ts`**

```ts
// apps/mobile/src/redesign-v2/state/freshness.ts
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(value: number, unit: string): string {
  return `${value} ${unit}${value === 1 ? '' : 's'}`;
}

export function formatFreshness(
  observedAt: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!observedAt) return 'Last seen \u2014 unknown';
  const observed = Date.parse(observedAt);
  if (Number.isNaN(observed)) return 'Last seen \u2014 unknown';

  const elapsed = now.getTime() - observed;
  if (elapsed < MINUTE) return 'Just now';
  if (elapsed < HOUR) return `Last seen ${plural(Math.floor(elapsed / MINUTE), 'minute')} ago`;
  if (elapsed < DAY) return `Last seen ${plural(Math.floor(elapsed / HOUR), 'hour')} ago`;
  return `Last seen ${plural(Math.floor(elapsed / DAY), 'day')} ago`;
}
```

- [ ] **Step 4: Write `capability.ts`**

```ts
// apps/mobile/src/redesign-v2/state/capability.ts
import type { ResourceStatus } from './resourceState';

export type CapabilityName =
  | 'live'
  | 'recordings'
  | 'analytics'
  | 'lnpr'
  | 'watchlist'
  | 'notifications'
  | 'reports';

export const CAPABILITY_NAMES: readonly CapabilityName[] = [
  'live',
  'recordings',
  'analytics',
  'lnpr',
  'watchlist',
  'notifications',
  'reports',
];

// A route that answers denied or unavailable proves the capability is not really there,
// so the section is removed from the layout rather than shown as a dead control.
const REMOVING_STATUSES: ReadonlySet<ResourceStatus> = new Set(['denied', 'unavailable']);

export function resolveCapabilities(input: {
  granted: readonly string[];
  failed?: Partial<Record<CapabilityName, ResourceStatus>>;
}): Record<CapabilityName, boolean> {
  const granted = new Set(input.granted);
  const resolved = {} as Record<CapabilityName, boolean>;
  for (const name of CAPABILITY_NAMES) {
    const failure = input.failed?.[name];
    resolved[name] = granted.has(name) && !(failure && REMOVING_STATUSES.has(failure));
  }
  return resolved;
}
```

- [ ] **Step 5: Run tests and verify they pass**

  Run: `cd apps/mobile && node --test src/redesign-v2/state/freshness.contract.test.mjs src/redesign-v2/state/capability.contract.test.mjs`
  Expected: PASS — six tests.

- [ ] **Step 6: Register both tests and commit**

```bash
git add apps/mobile/src/redesign-v2/state/ apps/mobile/package.json
git commit -m "feat(mobile): add v2 freshness formatting and fail-closed capability resolution"
```

---

## Task 6: React bindings — useResource, ScopeContext, CapabilityContext

**Files:**

- Create: `apps/mobile/src/redesign-v2/state/useResource.ts`
- Create: `apps/mobile/src/redesign-v2/state/ScopeContext.tsx`
- Create: `apps/mobile/src/redesign-v2/state/CapabilityContext.tsx`
- Test: `apps/mobile/tests/render/v2/state.render.test.tsx`

**Interfaces:**

- Consumes: `resolveResourceState`, `ResourceState` from `./resourceState`; `resolveCapabilities`,
  `CapabilityName` from `./capability`.
- Produces:
  - `useResource<T>(loader: (signal: AbortSignal) => Promise<{ ok: true; data: T } | { ok: false; error: MobileApiError }>, options?: { deps?: unknown[]; isEmpty?: (data: T) => boolean; isOffline?: boolean }): ResourceState<T> & { reload: () => void }`
  - `ScopeProvider`, `useScope(): { scope: Scope; setScope: (next: Scope) => void }` where
    `Scope = { kind: 'all-sites' } | { kind: 'site'; siteId: string; siteName: string }`
  - `CapabilityProvider`, `useCapability(name: CapabilityName): boolean`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/state.render.test.tsx
import React from 'react';
import { Text } from 'react-native';
import { render, waitFor } from '@testing-library/react-native';

import { useResource } from '../../../src/redesign-v2/state/useResource';
import {
  CapabilityProvider,
  useCapability,
} from '../../../src/redesign-v2/state/CapabilityContext';

function Probe() {
  const state = useResource(async () => ({ ok: true as const, data: ['a'] }), {
    isEmpty: (rows: string[]) => rows.length === 0,
  });
  return <Text>{state.status}</Text>;
}

function CapabilityProbe() {
  return <Text>{useCapability('live') ? 'live-on' : 'live-off'}</Text>;
}

describe('v2 state bindings', () => {
  it('moves from loading to ready without ever claiming empty', async () => {
    const view = render(<Probe />);
    expect(view.getByText('loading')).toBeTruthy();
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
  });

  it('hides a capability the tenant was not granted', () => {
    const view = render(
      <CapabilityProvider granted={[]}>
        <CapabilityProbe />
      </CapabilityProvider>,
    );
    expect(view.getByText('live-off')).toBeTruthy();
  });

  it('shows a capability the tenant was granted', () => {
    const view = render(
      <CapabilityProvider granted={['live']}>
        <CapabilityProbe />
      </CapabilityProvider>,
    );
    expect(view.getByText('live-on')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/state.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `useResource.ts`**

```ts
// apps/mobile/src/redesign-v2/state/useResource.ts
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { MobileApiError } from '../../services/mobileApiClient';
import { resolveResourceState, type ResourceState } from './resourceState';

type LoaderResult<T> = { ok: true; data: T } | { ok: false; error: MobileApiError };

export function useResource<T>(
  loader: (signal: AbortSignal) => Promise<LoaderResult<T>>,
  options: { deps?: unknown[]; isEmpty?: (data: T) => boolean; isOffline?: boolean } = {},
): ResourceState<T> & { reload: () => void } {
  const [result, setResult] = useState<LoaderResult<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const deps = options.deps ?? [];

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setResult(null);
    loader(controller.signal)
      .then((next) => {
        if (!cancelled) setResult(next);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setResult({
          ok: false,
          error: {
            code: 'request_failed',
            message: cause instanceof Error ? cause.message : 'Request failed',
            retryable: true,
          },
        });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, ...deps]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  const state = useMemo(
    () =>
      resolveResourceState<T>({
        result,
        isEmpty: options.isEmpty,
        isOffline: options.isOffline,
      }),
    [result, options.isEmpty, options.isOffline],
  );

  return { ...state, reload };
}
```

- [ ] **Step 4: Write `CapabilityContext.tsx`**

```tsx
// apps/mobile/src/redesign-v2/state/CapabilityContext.tsx
import React, { createContext, useContext, useMemo } from 'react';

import { CAPABILITY_NAMES, resolveCapabilities, type CapabilityName } from './capability';
import type { ResourceStatus } from './resourceState';

const EMPTY = Object.fromEntries(CAPABILITY_NAMES.map((name) => [name, false])) as Record<
  CapabilityName,
  boolean
>;

const CapabilityContext = createContext<Record<CapabilityName, boolean>>(EMPTY);

export function CapabilityProvider({
  granted,
  failed,
  children,
}: {
  granted: readonly string[];
  failed?: Partial<Record<CapabilityName, ResourceStatus>>;
  children: React.ReactNode;
}) {
  const value = useMemo(() => resolveCapabilities({ granted, failed }), [granted, failed]);
  return <CapabilityContext.Provider value={value}>{children}</CapabilityContext.Provider>;
}

export function useCapability(name: CapabilityName): boolean {
  return useContext(CapabilityContext)[name];
}
```

- [ ] **Step 5: Write `ScopeContext.tsx`**

```tsx
// apps/mobile/src/redesign-v2/state/ScopeContext.tsx
import React, { createContext, useContext, useMemo, useState } from 'react';

export type Scope = { kind: 'all-sites' } | { kind: 'site'; siteId: string; siteName: string };

export const ALL_SITES: Scope = { kind: 'all-sites' };

const ScopeContext = createContext<{ scope: Scope; setScope: (next: Scope) => void }>({
  scope: ALL_SITES,
  setScope: () => undefined,
});

export function ScopeProvider({ children }: { children: React.ReactNode }) {
  const [scope, setScope] = useState<Scope>(ALL_SITES);
  const value = useMemo(() => ({ scope, setScope }), [scope]);
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

export function useScope() {
  return useContext(ScopeContext);
}

// Scope labels are always human names. Never render a tenant or site identifier.
export function scopeLabel(scope: Scope, allSitesLabel = 'All sites'): string {
  return scope.kind === 'all-sites' ? allSitesLabel : scope.siteName;
}
```

- [ ] **Step 6: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/state.render.test.tsx`
  Expected: PASS — three tests.

- [ ] **Step 7: Commit**

```bash
git add apps/mobile/src/redesign-v2/state/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 resource, scope and capability React bindings"
```

---

## Task 7: Route definitions and navigation skeleton

**Files:**

- Create: `apps/mobile/src/redesign-v2/navigation/routes.ts`
- Create: `apps/mobile/src/redesign-v2/navigation/AppTabs.tsx`
- Create: `apps/mobile/src/redesign-v2/navigation/RootNavigator.tsx`
- Create: `apps/mobile/src/redesign-v2/navigation/linking.ts`
- Test: `apps/mobile/src/redesign-v2/navigation/linking.contract.test.mjs`

**Interfaces:**

- Consumes: `useTheme` from `../design-system/theme`.
- Produces:
  - `type RootStackParamList = { Splash: undefined; Auth: undefined; Tabs: NavigatorScreenParams<TabParamList> | undefined }`
    — `Tabs` carries the nested tab/screen so a cross-tab `navigate('Tabs', { screen, params })`
    type-checks without an `as never` cast.
  - `type TabParamList = { Home: undefined; Live: undefined; Alerts: undefined; Plates: undefined; More: undefined }`
    — **corrected 2026-07-27.** This said `Insights`. The design has no Insights tab; the fourth
    slot is Plates (`Veyviz Mobile v2.dc.html` line 1315, `tabPlates` line 1410, `goPlates`
    line 1431). Insights is a top-bar button opening an overlay.
  - `REGISTERED_ROUTES` — the screens each tab's stack really mounts. `linking.ts` may only point
    at a name in this table, so a notification can never resolve to a screen nothing renders.
  - `type AuthStackParamList = { Discovery: undefined; Password: { tenantId: string; tenantLabel: string; email: string }; Enrollment: undefined; Unlock: undefined }`
  - `buildLinkingConfig(): { prefixes: string[]; config: object }`
  - `resolveNotificationRoute(target: { type: string; id?: string }): NotificationDestination | null`,
    where `NotificationDestination = { tab: keyof typeof REGISTERED_ROUTES; screen: string; params: Record<string, string> }`
    — **corrected 2026-07-28 by adversarial review.** This line still published the pre-correction
    signature with no `tab` and an optional `params`, contradicting Step 1 and Step 4 in the same
    task. A builder reading only the Interfaces list would rebuild the tabless destination, and
    a notification tap that crosses tabs (recording → More, vehicle visit → Plates) would land
    on whatever tab happened to be showing.
  - `RootNavigator` and `AppTabs` components.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/navigation/linking.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveNotificationRoute } = loadServiceModule('../redesign-v2/navigation/linking.ts');

// Corrected 2026-07-27: a notification tap almost always crosses tabs, so the
// destination names the owning tab as well as the screen. 'RecordingDetail' was a
// screen nothing registers - the registered route is 'RecordingPlayer', in More.
test('a notification tap resolves to the screen that shows the evidence', () => {
  assert.deepEqual(resolveNotificationRoute({ type: 'alert', id: 'alert-1' }), {
    tab: 'Alerts',
    screen: 'AlertDetail',
    params: { alertId: 'alert-1' },
  });
  assert.deepEqual(resolveNotificationRoute({ type: 'recording', id: 'rec-1' }), {
    tab: 'More',
    screen: 'RecordingPlayer',
    params: { recordingId: 'rec-1' },
  });
  assert.deepEqual(resolveNotificationRoute({ type: 'lnpr', id: 'visit-1' }), {
    tab: 'Plates',
    screen: 'VehicleVisitDetail',
    params: { visitId: 'visit-1' },
  });
});

test('an unroutable or identifier-less notification lands nowhere rather than guessing', () => {
  assert.equal(resolveNotificationRoute({ type: 'alert' }), null);
  assert.equal(resolveNotificationRoute({ type: 'unknown', id: 'x' }), null);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/navigation/linking.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write `routes.ts`**

```ts
// apps/mobile/src/redesign-v2/navigation/routes.ts
import type { NavigatorScreenParams } from '@react-navigation/native';

// `Tabs` must carry the nested tab/screen, or a cross-tab notification tap needs
// an `as never` cast to compile - the Interfaces list above already says so and
// this block used to contradict it with `Tabs: undefined`.
export type RootStackParamList = {
  Splash: undefined;
  Auth: undefined;
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
};

export type AuthStackParamList = {
  Discovery: undefined;
  Password: { tenantId: string; tenantLabel: string; email: string };
  Enrollment: undefined;
  Unlock: undefined;
};

export type TabParamList = {
  Home: undefined;
  Live: undefined;
  Alerts: undefined;
  Plates: undefined;
  More: undefined;
};

export const TAB_ORDER: readonly (keyof TabParamList)[] = [
  'Home',
  'Live',
  'Alerts',
  'Plates',
  'More',
];

export const TAB_ICONS: Record<keyof TabParamList, string> = {
  Home: 'home',
  Live: 'videocam',
  Alerts: 'notifications-active',
  Plates: 'directions-car',
  More: 'more-horiz',
};

// Placeholders, not a decision. The design draws every tab icon as its own SVG
// path - the plate is a rect with three vertical strokes, More is three filled
// circles, Alerts is a bell (`M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z`).
//
// Corrected 2026-07-28 by adversarial review: this said the paths "need
// react-native-svg, which this app does not depend on yet". They do not need
// anything added. `react-native-svg@15.12.1` is already a dependency
// (apps/mobile/package.json:49, installed in node_modules), all five design
// shapes are already transcribed verbatim in `design-system/icons.ts`, and
// `design-system/components/Icon.tsx` already renders them through `SvgXml`
// with a Material fallback for names it does not know. What is left is a
// rename, not a dependency decision: point these five values at the design
// names ('home', 'live', 'alerts', 'plates', 'more') and have AppTabs draw them
// with `<Icon />` instead of importing MaterialIcons directly. A native rebuild
// is still required before the next device run, because react-native-svg has
// native code and the installed APK predates it.
// CONFORMANCE-GAPS.md item 3 - that document is stale on the same point.

// REGISTERED_ROUTES is the other half of routes.ts: the screens each tab's stack
// actually mounts. A feature plan adds its tab's entry in the same task that
// replaces the tab's placeholder. linking.ts may only name a screen listed here.
export const REGISTERED_ROUTES = {
  Alerts: ['AlertsList', 'AlertDetail'],
  Live: ['LiveGrid', 'CameraDetail'],
  Plates: ['PlatesList', 'VehicleVisitDetail'],
  More: [
    'MoreHub',
    'Recordings',
    'RecordingPlayer',
    'Notifications',
    'Reports',
    'Settings',
    'Help',
  ],
} as const;
```

- [ ] **Step 4: Write `linking.ts`**

```ts
// apps/mobile/src/redesign-v2/navigation/linking.ts
import { REGISTERED_ROUTES } from './routes';

export type NotificationDestination = {
  tab: keyof typeof REGISTERED_ROUTES;
  screen: string;
  params: Record<string, string>;
};

// Each entry names the owning tab, because a notification tap almost always
// crosses tabs: a recording opens in More, a vehicle visit in Plates. Two
// corrections, 2026-07-27: 'RecordingDetail' is a screen nothing registers (the
// route is 'RecordingPlayer'), and the vehicle visit used to resolve to an
// 'Insights' tab the design never had.
const NOTIFICATION_ROUTES: Record<
  string,
  { tab: keyof typeof REGISTERED_ROUTES; screen: string; paramName: string }
> = {
  alert: { tab: 'Alerts', screen: 'AlertDetail', paramName: 'alertId' },
  recording: { tab: 'More', screen: 'RecordingPlayer', paramName: 'recordingId' },
  camera: { tab: 'Live', screen: 'CameraDetail', paramName: 'cameraId' },
  lnpr: { tab: 'Plates', screen: 'VehicleVisitDetail', paramName: 'visitId' },
};

export function resolveNotificationRoute(target: {
  type: string;
  id?: string;
}): NotificationDestination | null {
  const route = NOTIFICATION_ROUTES[target.type];
  // Without a target identifier there is no honest destination, so route nowhere.
  if (!route || !target.id) return null;
  // The tab must be in the return value, not only in the table. The correction pass
  // added `tab` to the type and to Step 1's assertions but left this line returning
  // only { screen, params}, which fails the very test above.
  return { tab: route.tab, screen: route.screen, params: { [route.paramName]: target.id } };
}

export function buildLinkingConfig() {
  return {
    // Both prefixes: the custom scheme for push taps, and the https origin so a
    // link in an email or the website opens the app rather than a browser tab.
    prefixes: ['veyviz://', 'https://app.veyviz.com'],
    config: {
      screens: {
        Tabs: {
          screens: {
            Home: 'home',
            Live: 'live',
            Alerts: { screens: { AlertsList: 'alerts', AlertDetail: 'alerts/:alertId' } },
            Plates: { screens: { PlatesList: 'plates', VehicleVisitDetail: 'plates/:visitId' } },
            More: { screens: { MoreHub: 'more', RecordingPlayer: 'recordings/:recordingId' } },
          },
        },
      },
    },
  };
}
```

- [ ] **Step 5: Write `AppTabs.tsx`**

  Each tab renders a placeholder that later batches replace. The placeholder must state plainly that
  the section is not built yet — it must never imitate empty data.

  **Superseded by R6 Step 2, and this is how it is built.** `AppTabs.tsx` is a registry: it
  imports one entry file per tab from `navigation/tabs/` (`HomeTab`, `LiveTab`, `AlertsTab`,
  `PlatesTab`, `MoreTab`), so a feature plan replaces its own file and never edits `AppTabs`.
  `TabPlaceholder.tsx` is the shared not-built-yet screen.

  **Also built here, and not in this plan originally:** `AppTabs` wraps the navigator in
  `<InsightsOverlayProvider>` (`insights/InsightsOverlay.tsx`). One `Modal` is mounted once,
  above the tab navigator, and `useInsightsOverlay().open()` is what the `<InsightsButton />` in
  the top bar of Home, Alerts, Live and Plates calls. That is the design's `openAnalytics`
  (prototype line 217) — an overlay, not a tab.

```tsx
// apps/mobile/src/redesign-v2/navigation/AppTabs.tsx
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../design-system/theme';
import { TAB_ICONS, TAB_ORDER, type TabParamList } from './routes';

const Tab = createBottomTabNavigator<TabParamList>();

function Placeholder({ name }: { name: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.placeholder, { backgroundColor: theme.color.bg }]}>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
        {name} is not built yet
      </Text>
    </View>
  );
}

export function AppTabs() {
  const theme = useTheme();
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: theme.color.primary,
        tabBarInactiveTintColor: theme.color.text3,
        tabBarStyle: {
          backgroundColor: theme.color.surface,
          borderTopColor: theme.color.border,
          minHeight: theme.touch.minimum + theme.spacing.md,
        },
        tabBarIcon: ({ color, size }) => (
          <MaterialIcons
            name={TAB_ICONS[route.name as keyof TabParamList] as never}
            color={color}
            size={size}
          />
        ),
      })}
    >
      {TAB_ORDER.map((name) => (
        <Tab.Screen key={name} name={name}>
          {() => <Placeholder name={name} />}
        </Tab.Screen>
      ))}
    </Tab.Navigator>
  );
}

const styles = StyleSheet.create({
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
```

- [ ] **Step 6: Write `RootNavigator.tsx`**

  The auth screens are added in Tasks 12–16; until then `Auth` renders the discovery placeholder.

```tsx
// apps/mobile/src/redesign-v2/navigation/RootNavigator.tsx
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { AppTabs } from './AppTabs';
import { buildLinkingConfig } from './linking';
import type { RootStackParamList } from './routes';

const Stack = createNativeStackNavigator<RootStackParamList>();

export function RootNavigator({
  initialRouteName = 'Tabs',
}: {
  initialRouteName?: keyof RootStackParamList;
}) {
  return (
    <NavigationContainer linking={buildLinkingConfig()}>
      <Stack.Navigator initialRouteName={initialRouteName} screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Tabs" component={AppTabs} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
```

- [ ] **Step 7: Run tests and verify they pass**

  Run: `cd apps/mobile && node --test src/redesign-v2/navigation/linking.contract.test.mjs && pnpm run typecheck`
  Expected: PASS, and typecheck clean.

- [ ] **Step 8: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/navigation/ apps/mobile/package.json
git commit -m "feat(mobile): add v2 navigation skeleton and notification route resolution"
```

---

## Task 8: Root component and App.tsx flag branch

**Files:**

- Create: `apps/mobile/src/redesign-v2/RedesignV2App.tsx`
- Modify: `apps/mobile/App.tsx`
- Test: `apps/mobile/tests/render/v2/redesign-v2-app.render.test.tsx`

**Interfaces:**

- Consumes: `ThemeProvider` from `./design-system/theme`, `ScopeProvider`, `CapabilityProvider`,
  `RootNavigator`, `isRedesignV2Enabled`.
- Produces: `RedesignV2App` component, default-exported and named-exported.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/redesign-v2-app.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';

describe('RedesignV2App', () => {
  it('boots the five-tab shell', () => {
    const view = render(<RedesignV2App />);
    for (const tab of ['Home', 'Live', 'Alerts', 'Plates', 'More']) {
      expect(view.getAllByText(tab).length).toBeGreaterThan(0);
    }
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/redesign-v2-app.render.test.tsx`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write `RedesignV2App.tsx`**

**This code block is void — two defects, both fixed in the built file.** Kept only so the
mistakes are legible.

1. `granted={NO_CAPABILITIES}` never becomes anything else, so every capability stays off and the
   app boots with each tab reporting the feature unavailable (R3 + R6). The built file calls
   `GET /api/mobile/v1/me` once after sign-in and passes `resolveAccess(access.data).granted`.
2. `useColorScheme()` makes the app dark whenever the phone is. The design's own brand prop
   declares `defaultTheme: 'light'` and the owner changes it in Settings
   (CONFORMANCE-GAPS.md item 5). `useColorScheme` is gone from the tree.

The shape actually built, in `RedesignV2App.tsx`:

```tsx
export function RedesignV2App({ auth, scheme }: RedesignV2AppProps = {}) {
  const storedScheme = useStoredScheme(); // owner's saved choice, DEFAULT_SCHEME='light'
  const activeScheme = scheme ?? storedScheme; // prop only for tests
  return (
    <ThemeProvider scheme={activeScheme}>
      {/* ... splash / auth / ready branch ... */}
    </ThemeProvider>
  );
}

// once the session is ready:
<ServicesProvider value={services}>
  <CapabilityProvider granted={services.access.granted}>
    <ScopeProvider>
      <RootNavigator />
    </ScopeProvider>
  </CapabilityProvider>
</ServicesProvider>;
```

`ServicesProvider` is not in this plan's original file list and carries what every screen needs
without prop-drilling: `api`, `session`, the media/session runtimes, `access`, the camera/site/zone
name maps, `sites`, `workspaces`, `activeWorkspaceId`, `accountLabel`, and the account actions
(`onOpenAccount`, `onSelectWorkspace`, `onRequestReauth`, `onSignOut`).

If `resolveAccess` returns an empty `granted` the app must say so rather than render five dead
tabs — that branch exists at `RedesignV2App.tsx:135-138` (`resolved.granted.length === 0` →
`setLoaded({ status: 'denied' })`).

- [ ] **Step 4: Add the flag branch to `App.tsx`**

  In `apps/mobile/App.tsx`, add the import beside the existing `NativeApp` import:

```tsx
import { isRedesignV2Enabled } from './src/redesign-v2/designVersion';
```

Then replace the single expression `<NativeApp />` inside the existing conditional with:

```tsx
          ) : isRedesignV2Enabled() ? (
            <RedesignV2App />
          ) : (
            <NativeApp />
          )}
```

and add the lazy require above the return, mirroring the existing `ProofHarness` pattern so v2 is
not bundled into the v1 path:

```tsx
const RedesignV2App = isRedesignV2Enabled()
  ? (require('./src/redesign-v2/RedesignV2App') as typeof import('./src/redesign-v2/RedesignV2App'))
      .RedesignV2App
  : undefined;
```

- [ ] **Step 5: Run tests and verify they pass**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS. The existing `App.contract.test.mjs` must still pass — v1 remains the default.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/App.tsx apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): boot the v2 shell behind the design version flag"
```

---

## Task 9: Raw-hex lint guard

Prevents the design system drifting during the parallel feature batches.

**Files:**

- Create: `apps/mobile/tools/checkV2Tokens.mjs`
- Modify: `apps/mobile/package.json`
- Test: `apps/mobile/tools/checkV2Tokens.contract.test.mjs`

**Interfaces:**

- Produces: `findRawColours(source: string, relativePath: string): Array<{ line: number; value: string }>`
  and a CLI entry that exits non-zero when any file under `src/redesign-v2/` other than
  `design-system/tokens.ts` contains a hex literal.

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/tools/checkV2Tokens.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { findRawColours } from './checkV2Tokens.mjs';

test('flags hex colours in screen files', () => {
  const found = findRawColours("const s = { color: '#FF0000' };\n", 'home/HomeScreen.tsx');
  assert.equal(found.length, 1);
  assert.equal(found[0].value, '#FF0000');
  assert.equal(found[0].line, 1);
});

test('allows the token file itself to define colours', () => {
  assert.deepEqual(findRawColours("bg: '#F3F5F9',\n", 'design-system/tokens.ts'), []);
});

test('does not flag ordinary code that merely contains a hash', () => {
  assert.deepEqual(findRawColours('// see issue #123\nconst a = 1;\n', 'home/HomeScreen.tsx'), []);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test tools/checkV2Tokens.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```js
// apps/mobile/tools/checkV2Tokens.mjs
import fs from 'node:fs';
import path from 'node:path';

const HEX = /#[0-9a-fA-F]{3,8}\b/g;
const ALLOWED = new Set(['design-system/tokens.ts']);

export function findRawColours(source, relativePath) {
  if (ALLOWED.has(relativePath.split(path.sep).join('/'))) return [];
  const found = [];
  source.split('\n').forEach((text, index) => {
    for (const match of text.matchAll(HEX)) {
      // A hex colour is 3, 4, 6 or 8 digits; anything else is not a colour literal.
      if ([4, 5, 7, 9].includes(match[0].length)) {
        found.push({ line: index + 1, value: match[0] });
      }
    }
  });
  return found;
}

function walk(dir, root, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, root, results);
    else if (/\.tsx?$/.test(entry.name)) results.push([full, path.relative(root, full)]);
  }
  return results;
}

function main() {
  const root = path.resolve(process.cwd(), 'src/redesign-v2');
  if (!fs.existsSync(root)) return;
  let failed = false;
  for (const [full, relative] of walk(root, root)) {
    for (const hit of findRawColours(fs.readFileSync(full, 'utf8'), relative)) {
      console.error(`${relative}:${hit.line} raw colour ${hit.value} - use a design token`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test tools/checkV2Tokens.contract.test.mjs && node tools/checkV2Tokens.mjs`
  Expected: PASS, and the CLI exits zero against the current tree.

- [ ] **Step 5: Wire into the test script and commit**

  In `apps/mobile/package.json`, prepend `node tools/checkV2Tokens.mjs && ` to the `test` script.

```bash
git add apps/mobile/tools/ apps/mobile/package.json
git commit -m "chore(mobile): fail the build on raw colours outside v2 design tokens"
```

---

## Task 10: Core display components

**Files:**

- Create: `apps/mobile/src/redesign-v2/design-system/components/StatusPill.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/SectionHeader.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/FreshnessLabel.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/HumanLocationLabel.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/index.ts`
- Test: `apps/mobile/tests/render/v2/display-components.render.test.tsx`

**Interfaces:**

- Consumes: `useTheme`, `formatCountLabel`, `formatFreshness`.
- Produces:
  - `StatusPill({ tone: 'healthy' | 'warning' | 'danger' | 'intel' | 'neutral'; icon: string; label: string })`
  - `MetricCard({ label: string; value: number | null; caption?: string })`
  - `SectionHeader({ title: string; actionLabel?: string; onAction?: () => void })`
  - `FreshnessLabel({ observedAt: string | null; now?: Date })`
  - `HumanLocationLabel({ site: string; floor?: string; zone?: string })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/display-components.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  FreshnessLabel,
  HumanLocationLabel,
  MetricCard,
  StatusPill,
} from '../../../src/redesign-v2/design-system/components';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('v2 display components', () => {
  it('states status with text and an icon, never colour alone', () => {
    const view = wrap(<StatusPill tone="danger" icon="error" label="Camera unavailable" />);
    expect(view.getByText('Camera unavailable')).toBeTruthy();
    expect(view.getByLabelText('Camera unavailable')).toBeTruthy();
  });

  it('renders an unknown metric as a dash rather than zero', () => {
    const view = wrap(<MetricCard label="Cameras online" value={null} />);
    expect(view.getByText('\u2014')).toBeTruthy();
    expect(view.queryByText('0')).toBeNull();
  });

  it('renders a known metric value', () => {
    const view = wrap(<MetricCard label="Cameras online" value={18} />);
    expect(view.getByText('18')).toBeTruthy();
  });

  it('never invents a last-seen time', () => {
    const view = wrap(<FreshnessLabel observedAt={null} />);
    expect(view.getByText('Last seen \u2014 unknown')).toBeTruthy();
  });

  it('builds a human location chain and omits absent levels', () => {
    const view = wrap(<HumanLocationLabel site="Warehouse" zone="Loading Bay" />);
    expect(view.getByText('Warehouse \u00B7 Loading Bay')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/display-components.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `StatusPill.tsx`**

```tsx
// apps/mobile/src/redesign-v2/design-system/components/StatusPill.tsx
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../theme';

export type StatusTone = 'healthy' | 'warning' | 'danger' | 'intel' | 'neutral';

export function StatusPill({
  tone,
  icon,
  label,
}: {
  tone: StatusTone;
  icon: string;
  label: string;
}) {
  const theme = useTheme();
  // Explicit maps rather than a template-literal lookup, so `neutral` stays type-safe.
  const foreground = {
    healthy: theme.color.healthy,
    warning: theme.color.warning,
    danger: theme.color.danger,
    intel: theme.color.intel,
    neutral: theme.color.text2,
  }[tone];
  const background = {
    healthy: theme.color.healthySoft,
    warning: theme.color.warningSoft,
    danger: theme.color.dangerSoft,
    intel: theme.color.intelSoft,
    neutral: theme.color.surface2,
  }[tone];

  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityRole="text"
      style={[styles.pill, { backgroundColor: background, borderRadius: theme.radius.pill }]}
    >
      <MaterialIcons name={icon as never} size={14} color={foreground} />
      <Text
        style={{
          color: foreground,
          fontSize: theme.fontSize.label,
          fontWeight: theme.fontWeight.medium,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
});
```

- [ ] **Step 4: Write `MetricCard.tsx`**

```tsx
// apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { formatCountLabel } from '../../state/resourceState';
import { useTheme } from '../theme';

export function MetricCard({
  label,
  value,
  caption,
}: {
  label: string;
  value: number | null;
  caption?: string;
}) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${formatCountLabel(value)}`}
      style={[
        styles.card,
        {
          backgroundColor: theme.color.surface,
          borderColor: theme.color.border,
          borderRadius: theme.radius.lg,
          padding: theme.spacing.md,
        },
      ]}
    >
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.display,
          lineHeight: theme.lineHeight.display,
          fontWeight: theme.fontWeight.heavy,
          fontVariant: ['tabular-nums'],
        }}
      >
        {formatCountLabel(value)}
      </Text>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{label}</Text>
      {caption ? (
        <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
          {caption}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ card: { borderWidth: 1, flex: 1, gap: 4 } });
```

- [ ] **Step 5: Write `SectionHeader.tsx`, `FreshnessLabel.tsx`, `HumanLocationLabel.tsx`**

```tsx
// apps/mobile/src/redesign-v2/design-system/components/SectionHeader.tsx
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '../theme';

export function SectionHeader({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { paddingVertical: theme.spacing.sm }]}>
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        {title}
      </Text>
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          hitSlop={theme.touch.minimum / 2}
          onPress={onAction}
        >
          <Text style={{ color: theme.color.primary, fontSize: theme.fontSize.label }}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
```

```tsx
// apps/mobile/src/redesign-v2/design-system/components/FreshnessLabel.tsx
import React from 'react';
import { Text } from 'react-native';

import { formatFreshness } from '../../state/freshness';
import { useTheme } from '../theme';

export function FreshnessLabel({ observedAt, now }: { observedAt: string | null; now?: Date }) {
  const theme = useTheme();
  return (
    <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
      {formatFreshness(observedAt, now)}
    </Text>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/design-system/components/HumanLocationLabel.tsx
import React from 'react';
import { Text } from 'react-native';

import { useTheme } from '../theme';

// Renders only the human names supplied. Never falls back to an identifier.
export function HumanLocationLabel({
  site,
  floor,
  zone,
}: {
  site: string;
  floor?: string;
  zone?: string;
}) {
  const theme = useTheme();
  const chain = [site, floor, zone].filter((part): part is string => Boolean(part && part.trim()));
  return (
    <Text numberOfLines={2} style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
      {chain.join(' \u00B7 ')}
    </Text>
  );
}
```

```ts
// apps/mobile/src/redesign-v2/design-system/components/index.ts
export { StatusPill, type StatusTone } from './StatusPill';
export { MetricCard } from './MetricCard';
export { SectionHeader } from './SectionHeader';
export { FreshnessLabel } from './FreshnessLabel';
export { HumanLocationLabel } from './HumanLocationLabel';
```

- [ ] **Step 6: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/display-components.render.test.tsx`
  Expected: PASS — five tests.

- [ ] **Step 7: Commit**

```bash
git add apps/mobile/src/redesign-v2/design-system/components/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 status, metric, section and location components"
```

---

## Task 11: Interaction and state components

**Files:**

- Create: `apps/mobile/src/redesign-v2/design-system/components/PrimaryButton.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/SecondaryButton.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/IconButton.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/TextField.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/EmptyState.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/ErrorState.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/LoadingSkeleton.tsx`
- Create: `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx`
- Modify: `apps/mobile/src/redesign-v2/design-system/components/index.ts`
- Test: `apps/mobile/tests/render/v2/interaction-components.render.test.tsx`

**Interfaces:**

- Consumes: `useTheme`, `ResourceState` from `../../state/resourceState`.
- Produces:
  - `PrimaryButton({ label, onPress, disabled?, busy? })`, `SecondaryButton({ label, onPress })`
  - `IconButton({ icon, accessibilityLabel, onPress })`
  - `TextField({ label, value, onChangeText, secureTextEntry?, onToggleSecure?, error?, keyboardType?, autoComplete? })`
  - `EmptyState({ icon, title, body })`, `ErrorState({ title, body, onRetry? })`
  - `LoadingSkeleton({ lines? })`
  - `ResourceBoundary<T>({ state, children, emptyTitle, emptyBody, onRetry })` — renders the correct
    surface for every non-ready status and calls `children(data)` only when data exists.

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/interaction-components.render.test.tsx
import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  PrimaryButton,
  ResourceBoundary,
  TextField,
} from '../../../src/redesign-v2/design-system/components';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('v2 interaction components', () => {
  it('meets the tap target floor', () => {
    const view = wrap(<PrimaryButton label="Sign in" onPress={() => undefined} />);
    const style = view.getByRole('button').props.style;
    const flat = Array.isArray(style) ? Object.assign({}, ...style) : style;
    expect(flat.minHeight).toBeGreaterThanOrEqual(44);
  });

  it('does not fire while busy', () => {
    const onPress = jest.fn();
    const view = wrap(<PrimaryButton label="Sign in" busy onPress={onPress} />);
    fireEvent.press(view.getByRole('button'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('exposes a labelled secure entry toggle', () => {
    const onToggle = jest.fn();
    const view = wrap(
      <TextField
        label="Password"
        value="hunter2"
        secureTextEntry
        onToggleSecure={onToggle}
        onChangeText={() => undefined}
      />,
    );
    fireEvent.press(view.getByLabelText('Show password'));
    expect(onToggle).toHaveBeenCalled();
  });

  it('shows offline honestly rather than as empty', () => {
    const view = wrap(
      <ResourceBoundary
        state={{ status: 'offline', data: null, error: null, truncated: null }}
        emptyTitle="No incidents"
        emptyBody="Nothing to review."
      >
        {() => <Text>never</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByText("You're offline")).toBeTruthy();
    expect(view.queryByText('No incidents')).toBeNull();
  });

  it('says a partial list is partial and never presents it as the total', () => {
    const view = wrap(
      <ResourceBoundary
        state={{ status: 'partial', data: ['a'], error: null, truncated: { shown: 1 } }}
        emptyTitle="No incidents"
        emptyBody="Nothing to review."
      >
        {(rows: string[]) => <Text>{`rows:${rows.length}`}</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByText('rows:1')).toBeTruthy();
    expect(view.getByText('Showing 1 \u00B7 more not loaded')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/interaction-components.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write the buttons**

```tsx
// apps/mobile/src/redesign-v2/design-system/components/PrimaryButton.tsx
import React from 'react';
import { ActivityIndicator, Pressable, Text } from 'react-native';

import { useTheme } from '../theme';

export function PrimaryButton({
  label,
  onPress,
  disabled = false,
  busy = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  const theme = useTheme();
  const inert = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inert, busy }}
      disabled={inert}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: theme.touch.minimum + 4,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: theme.spacing.lg,
        borderRadius: theme.radius.md,
        backgroundColor: theme.color.primary,
        opacity: inert ? 0.5 : pressed ? 0.9 : 1,
        transform: [{ scale: pressed && !inert ? 0.98 : 1 }],
      })}
    >
      {busy ? (
        <ActivityIndicator color={theme.color.surface} />
      ) : (
        <Text
          style={{
            color: theme.color.surface,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.semibold,
          }}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/design-system/components/SecondaryButton.tsx
import React from 'react';
import { Pressable, Text } from 'react-native';

import { useTheme } from '../theme';

export function SecondaryButton({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: theme.touch.minimum + 4,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: theme.spacing.lg,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: 'transparent',
        opacity: disabled ? 0.5 : pressed ? 0.9 : 1,
        transform: [{ scale: pressed && !disabled ? 0.98 : 1 }],
      })}
    >
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.body,
          fontWeight: theme.fontWeight.medium,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/design-system/components/IconButton.tsx
import React from 'react';
import { Pressable } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../theme';

// accessibilityLabel is required, never optional - every icon must announce a name.
export function IconButton({
  icon,
  accessibilityLabel,
  onPress,
}: {
  icon: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => ({
        width: theme.touch.minimum,
        height: theme.touch.minimum,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: theme.radius.pill,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <MaterialIcons name={icon as never} size={22} color={theme.color.text2} />
    </Pressable>
  );
}
```

- [ ] **Step 4: Write `TextField.tsx`**

```tsx
// apps/mobile/src/redesign-v2/design-system/components/TextField.tsx
import React from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../theme';

export function TextField({
  label,
  value,
  onChangeText,
  secureTextEntry = false,
  onToggleSecure,
  error,
  keyboardType,
  autoComplete,
}: {
  label: string;
  value: string;
  onChangeText: (next: string) => void;
  secureTextEntry?: boolean;
  onToggleSecure?: () => void;
  error?: string;
  keyboardType?: 'default' | 'email-address';
  autoComplete?: 'email' | 'password' | 'off';
}) {
  const theme = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{label}</Text>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: theme.touch.minimum,
          borderWidth: 1,
          borderColor: error ? theme.color.danger : theme.color.border,
          borderRadius: theme.radius.md,
          backgroundColor: theme.color.surface,
          paddingHorizontal: theme.spacing.sm,
        }}
      >
        <TextInput
          accessibilityLabel={label}
          autoCapitalize="none"
          autoComplete={autoComplete}
          keyboardType={keyboardType}
          onChangeText={onChangeText}
          secureTextEntry={secureTextEntry}
          style={{ flex: 1, color: theme.color.text, fontSize: theme.fontSize.body }}
          value={value}
        />
        {onToggleSecure ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={secureTextEntry ? 'Show password' : 'Hide password'}
            hitSlop={12}
            onPress={onToggleSecure}
          >
            <MaterialIcons
              name={(secureTextEntry ? 'visibility' : 'visibility-off') as never}
              size={20}
              color={theme.color.text3}
            />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text style={{ color: theme.color.danger, fontSize: theme.fontSize.label }}>{error}</Text>
      ) : null}
    </View>
  );
}
```

- [ ] **Step 5: Write `EmptyState.tsx`, `ErrorState.tsx`, `LoadingSkeleton.tsx`**

```tsx
// apps/mobile/src/redesign-v2/design-system/components/EmptyState.tsx
import React from 'react';
import { Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../theme';

export function EmptyState({ icon, title, body }: { icon: string; title: string; body: string }) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: theme.spacing.xs, padding: theme.spacing.lg }}>
      <MaterialIcons name={icon as never} size={32} color={theme.color.healthy} />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
          textAlign: 'center',
        }}
      >
        {title}
      </Text>
      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.body,
          textAlign: 'center',
        }}
      >
        {body}
      </Text>
    </View>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/design-system/components/ErrorState.tsx
import React from 'react';
import { Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../theme';
import { SecondaryButton } from './SecondaryButton';

export function ErrorState({
  title,
  body,
  onRetry,
}: {
  title: string;
  body: string;
  onRetry?: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: theme.spacing.xs, padding: theme.spacing.lg }}>
      <MaterialIcons name={'error-outline' as never} size={32} color={theme.color.warning} />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
          textAlign: 'center',
        }}
      >
        {title}
      </Text>
      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.body,
          textAlign: 'center',
        }}
      >
        {body}
      </Text>
      {/* Retry is offered only when retrying could actually help. */}
      {onRetry ? <SecondaryButton label="Try again" onPress={onRetry} /> : null}
    </View>
  );
}
```

```tsx
// apps/mobile/src/redesign-v2/design-system/components/LoadingSkeleton.tsx
import React from 'react';
import { View } from 'react-native';

import { useTheme } from '../theme';

export function LoadingSkeleton({ lines = 3 }: { lines?: number }) {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityLabel="Loading"
      accessibilityRole="progressbar"
      style={{ gap: theme.spacing.xs, padding: theme.spacing.md }}
    >
      {Array.from({ length: lines }, (_, index) => (
        <View
          key={index}
          style={{
            height: 16,
            borderRadius: theme.radius.sm,
            backgroundColor: theme.color.surface2,
          }}
        />
      ))}
    </View>
  );
}
```

- [ ] **Step 6: Write `ResourceBoundary.tsx`**

```tsx
// apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx
import React from 'react';
import { Text, View } from 'react-native';

import type { ResourceState } from '../../state/resourceState';
import { useTheme } from '../theme';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { LoadingSkeleton } from './LoadingSkeleton';

export function ResourceBoundary<T>({
  state,
  children,
  emptyTitle,
  emptyBody,
  onRetry,
}: {
  state: ResourceState<T>;
  children: (data: T) => React.ReactNode;
  emptyTitle: string;
  emptyBody: string;
  onRetry?: () => void;
}) {
  const theme = useTheme();

  switch (state.status) {
    case 'loading':
      return <LoadingSkeleton />;
    case 'empty':
      return <EmptyState icon="check-circle" title={emptyTitle} body={emptyBody} />;
    case 'offline':
      return (
        <ErrorState
          title="You're offline"
          body="Showing nothing rather than something out of date. Reconnect to continue."
          onRetry={onRetry}
        />
      );
    case 'denied':
      return <ErrorState title="Not available to you" body="Your account cannot view this." />;
    case 'unavailable':
      return (
        <ErrorState title="Not available here" body="This is not switched on for this site." />
      );
    case 'error':
      return (
        <ErrorState
          title="Could not load"
          body="Something went wrong on our side. This is not an empty result."
          onRetry={state.error?.retryable ? onRetry : undefined}
        />
      );
    default:
      break;
  }

  if (state.data === null) return <LoadingSkeleton />;

  return (
    <View style={{ gap: theme.spacing.xs }}>
      {state.status === 'stale' ? (
        <Text style={{ color: theme.color.warning, fontSize: theme.fontSize.caption }}>
          Showing saved information {'\u00B7'} may be out of date
        </Text>
      ) : null}
      {state.status === 'partial' && state.truncated ? (
        <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
          {`Showing ${state.truncated.shown} \u00B7 more not loaded`}
        </Text>
      ) : null}
      {children(state.data)}
    </View>
  );
}
```

- [ ] **Step 7: Export everything and run tests**

  Add all seven components to `components/index.ts`.

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/interaction-components.render.test.tsx`
  Expected: PASS — five tests.

- [ ] **Step 8: Commit**

```bash
git add apps/mobile/src/redesign-v2/design-system/components/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 interaction components and truthful resource boundary"
```

---

## Task 12: Biometric unlock state machine

Pure logic, no React and no Expo import, so every failure branch is contract-testable.

**Files:**

- Create: `apps/mobile/src/redesign-v2/auth/biometricState.ts`
- Test: `apps/mobile/src/redesign-v2/auth/biometricState.contract.test.mjs`

**Interfaces:**

- Produces:

```ts
export type BiometricCapability = {
  hasHardware: boolean;
  isEnrolled: boolean;
};

export type BiometricAvailability = 'available' | 'no-hardware' | 'not-enrolled';

export type UnlockOutcome = 'success' | 'cancelled' | 'lockout' | 'enrollment-changed' | 'failed';

export type UnlockState =
  | { phase: 'prompting' }
  | { phase: 'unlocked' }
  | { phase: 'password-fallback'; reason: UnlockOutcome }
  | { phase: 'reauthenticate-required'; reason: 'enrollment-changed' };

export function resolveAvailability(capability: BiometricCapability): BiometricAvailability;
export function canOfferEnrollment(capability: BiometricCapability): boolean;
export function nextUnlockState(outcome: UnlockOutcome): UnlockState;
export function shouldRequireUnlock(input: {
  enabled: boolean;
  backgroundedAt: number | null;
  now: number;
  gracePeriodMs: number;
}): boolean;
export const GRACE_PERIODS: {
  immediately: 0;
  oneMinute: 60000;
  fiveMinutes: 300000;
  fifteenMinutes: 900000;
};
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/auth/biometricState.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/auth/biometricState.ts');

test('availability reflects the device honestly', () => {
  assert.equal(m.resolveAvailability({ hasHardware: true, isEnrolled: true }), 'available');
  assert.equal(m.resolveAvailability({ hasHardware: false, isEnrolled: false }), 'no-hardware');
  assert.equal(m.resolveAvailability({ hasHardware: true, isEnrolled: false }), 'not-enrolled');
});

test('enrollment is only offered when the device can actually do it', () => {
  assert.equal(m.canOfferEnrollment({ hasHardware: true, isEnrolled: true }), true);
  assert.equal(m.canOfferEnrollment({ hasHardware: true, isEnrolled: false }), false);
  assert.equal(m.canOfferEnrollment({ hasHardware: false, isEnrolled: false }), false);
});

test('every failure leaves the user a way in', () => {
  assert.deepEqual(m.nextUnlockState('success'), { phase: 'unlocked' });
  assert.deepEqual(m.nextUnlockState('cancelled'), {
    phase: 'password-fallback',
    reason: 'cancelled',
  });
  assert.deepEqual(m.nextUnlockState('lockout'), { phase: 'password-fallback', reason: 'lockout' });
  assert.deepEqual(m.nextUnlockState('failed'), { phase: 'password-fallback', reason: 'failed' });
});

test('changed enrollment forces a full re-authentication, not a fallback', () => {
  assert.deepEqual(m.nextUnlockState('enrollment-changed'), {
    phase: 'reauthenticate-required',
    reason: 'enrollment-changed',
  });
});

test('unlock is never required when the feature is off', () => {
  assert.equal(
    m.shouldRequireUnlock({ enabled: false, backgroundedAt: 0, now: 10_000_000, gracePeriodMs: 0 }),
    false,
  );
});

test('the grace period is honoured and expires', () => {
  const base = {
    enabled: true,
    backgroundedAt: 1_000_000,
    gracePeriodMs: m.GRACE_PERIODS.fiveMinutes,
  };
  assert.equal(m.shouldRequireUnlock({ ...base, now: 1_060_000 }), false);
  assert.equal(m.shouldRequireUnlock({ ...base, now: 1_400_000 }), true);
});

test('immediately means immediately, and an unknown background time locks', () => {
  assert.equal(
    m.shouldRequireUnlock({
      enabled: true,
      backgroundedAt: 999_999,
      now: 1_000_000,
      gracePeriodMs: 0,
    }),
    true,
  );
  assert.equal(
    m.shouldRequireUnlock({
      enabled: true,
      backgroundedAt: null,
      now: 1_000_000,
      gracePeriodMs: 900_000,
    }),
    true,
  );
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/auth/biometricState.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/auth/biometricState.ts
export type BiometricCapability = { hasHardware: boolean; isEnrolled: boolean };
export type BiometricAvailability = 'available' | 'no-hardware' | 'not-enrolled';
export type UnlockOutcome = 'success' | 'cancelled' | 'lockout' | 'enrollment-changed' | 'failed';

export type UnlockState =
  | { phase: 'prompting' }
  | { phase: 'unlocked' }
  | { phase: 'password-fallback'; reason: UnlockOutcome }
  | { phase: 'reauthenticate-required'; reason: 'enrollment-changed' };

export const GRACE_PERIODS = {
  immediately: 0,
  oneMinute: 60_000,
  fiveMinutes: 300_000,
  fifteenMinutes: 900_000,
} as const;

export function resolveAvailability(capability: BiometricCapability): BiometricAvailability {
  if (!capability.hasHardware) return 'no-hardware';
  if (!capability.isEnrolled) return 'not-enrolled';
  return 'available';
}

export function canOfferEnrollment(capability: BiometricCapability): boolean {
  return resolveAvailability(capability) === 'available';
}

export function nextUnlockState(outcome: UnlockOutcome): UnlockState {
  if (outcome === 'success') return { phase: 'unlocked' };
  // Changed enrollment means the protected key is untrustworthy, so a local fallback is not enough.
  if (outcome === 'enrollment-changed') {
    return { phase: 'reauthenticate-required', reason: 'enrollment-changed' };
  }
  return { phase: 'password-fallback', reason: outcome };
}

export function shouldRequireUnlock(input: {
  enabled: boolean;
  backgroundedAt: number | null;
  now: number;
  gracePeriodMs: number;
}): boolean {
  if (!input.enabled) return false;
  // An unknown background time cannot prove the grace period held, so fail closed.
  if (input.backgroundedAt === null) return true;
  return input.now - input.backgroundedAt > input.gracePeriodMs;
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/auth/biometricState.contract.test.mjs`
  Expected: PASS — seven tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/auth/ apps/mobile/package.json
git commit -m "feat(mobile): add v2 biometric unlock state machine"
```

---

## Task 13: Biometric-gated session store

**Files:**

- Create: `apps/mobile/src/redesign-v2/auth/biometricStore.ts`
- Test: `apps/mobile/src/redesign-v2/auth/biometricStore.contract.test.mjs`

**Interfaces:**

- Consumes: `NativeSecureStorage`, `NativeSecureStorageOptions` types from
  `../../services/mobileSessionRuntime`; `AuthSession` from `../../services/veyvizPorts`.
- Produces:

```ts
export const BIOMETRIC_SESSION_KEY = 'veyviz.mobile.v2.biometric-session';
export const BIOMETRIC_ENABLED_KEY = 'veyviz.mobile.v2.biometric-enabled';

export class BiometricSessionStore {
  constructor(options: { secureStorage: NativeSecureStorage });
  enable(session: AuthSession): Promise<void>;
  read(): Promise<
    { status: 'ok'; session: AuthSession } | { status: 'absent' } | { status: 'unreadable' }
  >;
  disable(): Promise<void>;
  isEnabled(): Promise<boolean>;
}
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/auth/biometricStore.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { BiometricSessionStore, BIOMETRIC_SESSION_KEY } = loadServiceModule(
  '../redesign-v2/auth/biometricStore.ts',
);

function createStorage() {
  const values = new Map();
  const calls = [];
  return {
    calls,
    values,
    async getItemAsync(key, options) {
      calls.push(['get', key, options]);
      if (values.get(key) === Symbol.for('throw')) throw new Error('keystore refused');
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value, options) {
      calls.push(['set', key, options]);
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      calls.push(['delete', key]);
      values.delete(key);
    },
  };
}

const session = {
  accessToken: 'a',
  refreshToken: 'r',
  tenantId: 't',
  sessionId: 's',
  deviceId: 'd',
};

test('the stored session is written behind a biometric requirement', async () => {
  const storage = createStorage();
  await new BiometricSessionStore({ secureStorage: storage }).enable(session);
  const write = storage.calls.find(
    ([kind, key]) => kind === 'set' && key === BIOMETRIC_SESSION_KEY,
  );
  assert.ok(write, 'session was written');
  assert.equal(write[2].requireAuthentication, true);
});

test('the password is never part of what is stored', async () => {
  const storage = createStorage();
  await new BiometricSessionStore({ secureStorage: storage }).enable({
    ...session,
    password: 'hunter2',
  });
  const stored = storage.values.get(BIOMETRIC_SESSION_KEY);
  assert.equal(stored.includes('hunter2'), false);
  assert.equal(stored.includes('password'), false);
});

test('an unreadable key reports unreadable so the caller forces a full login', async () => {
  const storage = createStorage();
  storage.values.set(BIOMETRIC_SESSION_KEY, Symbol.for('throw'));
  const result = await new BiometricSessionStore({ secureStorage: storage }).read();
  assert.equal(result.status, 'unreadable');
});

test('corrupt stored material is unreadable, never partially trusted', async () => {
  const storage = createStorage();
  storage.values.set(BIOMETRIC_SESSION_KEY, '{not json');
  const result = await new BiometricSessionStore({ secureStorage: storage }).read();
  assert.equal(result.status, 'unreadable');
});

test('a session missing its tenant binding is rejected', async () => {
  const storage = createStorage();
  storage.values.set(BIOMETRIC_SESSION_KEY, JSON.stringify({ accessToken: 'a' }));
  const result = await new BiometricSessionStore({ secureStorage: storage }).read();
  assert.equal(result.status, 'unreadable');
});

test('a valid session round-trips', async () => {
  const storage = createStorage();
  const store = new BiometricSessionStore({ secureStorage: storage });
  await store.enable(session);
  const result = await store.read();
  assert.equal(result.status, 'ok');
  assert.equal(result.session.tenantId, 't');
  assert.equal(await store.isEnabled(), true);
});

test('disabling removes both the session and the flag', async () => {
  const storage = createStorage();
  const store = new BiometricSessionStore({ secureStorage: storage });
  await store.enable(session);
  await store.disable();
  assert.equal((await store.read()).status, 'absent');
  assert.equal(await store.isEnabled(), false);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/auth/biometricStore.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/auth/biometricStore.ts
import type {
  NativeSecureStorage,
  NativeSecureStorageOptions,
} from '../../services/mobileSessionRuntime';
import type { AuthSession } from '../../services/veyvizPorts';

export const BIOMETRIC_SESSION_KEY = 'veyviz.mobile.v2.biometric-session';
export const BIOMETRIC_ENABLED_KEY = 'veyviz.mobile.v2.biometric-enabled';

// The Android keystore itself gates release of this entry on biometric presentation.
const PROTECTED: NativeSecureStorageOptions = { requireAuthentication: true };

export type BiometricReadResult =
  | { status: 'ok'; session: AuthSession }
  | { status: 'absent' }
  | { status: 'unreadable' };

// Only the fields needed to resume a session are persisted. The password is never among them.
function toStoredSession(session: AuthSession): AuthSession {
  return {
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt,
    sessionId: session.sessionId,
    deviceId: session.deviceId,
    tenantId: session.tenantId,
    principalId: session.principalId,
    authMode: session.authMode,
  };
}

function isResumable(value: unknown): value is AuthSession {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<AuthSession>;
  return Boolean(
    candidate.accessToken && candidate.tenantId && candidate.sessionId && candidate.deviceId,
  );
}

export class BiometricSessionStore {
  private readonly secureStorage: NativeSecureStorage;

  constructor(options: { secureStorage: NativeSecureStorage }) {
    this.secureStorage = options.secureStorage;
  }

  async enable(session: AuthSession): Promise<void> {
    await this.secureStorage.setItemAsync(
      BIOMETRIC_SESSION_KEY,
      JSON.stringify(toStoredSession(session)),
      PROTECTED,
    );
    await this.secureStorage.setItemAsync(BIOMETRIC_ENABLED_KEY, 'true');
  }

  async read(): Promise<BiometricReadResult> {
    let raw: string | null;
    try {
      raw = await this.secureStorage.getItemAsync(BIOMETRIC_SESSION_KEY, PROTECTED);
    } catch {
      // Enrollment changed, or the key is otherwise unreadable. Force a full login.
      return { status: 'unreadable' };
    }
    if (!raw) return { status: 'absent' };

    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isResumable(parsed)) return { status: 'unreadable' };
      return { status: 'ok', session: parsed };
    } catch {
      return { status: 'unreadable' };
    }
  }

  async disable(): Promise<void> {
    await this.secureStorage.deleteItemAsync(BIOMETRIC_SESSION_KEY, PROTECTED);
    await this.secureStorage.deleteItemAsync(BIOMETRIC_ENABLED_KEY);
  }

  async isEnabled(): Promise<boolean> {
    try {
      return (await this.secureStorage.getItemAsync(BIOMETRIC_ENABLED_KEY)) === 'true';
    } catch {
      return false;
    }
  }
}
```

- [ ] **Step 4: Run test and verify it passes**

  Run: `cd apps/mobile && node --test src/redesign-v2/auth/biometricStore.contract.test.mjs`
  Expected: PASS — seven tests.

- [ ] **Step 5: Register the test and commit**

```bash
git add apps/mobile/src/redesign-v2/auth/ apps/mobile/package.json
git commit -m "feat(mobile): store the v2 resume session behind a biometric keystore gate"
```

---

## Task 14: Account discovery and password login screens

**Files:**

- Create: `apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx`
- Test: `apps/mobile/tests/render/v2/auth-screens.render.test.tsx`

**Interfaces:**

- Consumes: `TextField`, `PrimaryButton`, `SecondaryButton`, `ErrorState` from the component index;
  `MobileTenantDiscovery` from `../../services/veyvizPorts`; `MobileApiResult` from
  `../../services/mobileApiClient` (`veyvizPorts` does not re-export it).
- Produces:
  - `AccountDiscoveryScreen({ onDiscover, onSelectTenant })` where
    `onDiscover: (email: string) => Promise<MobileApiResult<MobileTenantDiscovery>>` and
    `onSelectTenant: (input: { tenantId: string; tenantLabel: string; email: string }) => void`
  - `PasswordLoginScreen({ tenantLabel, email, onSubmit, onSwitchAccount })` where
    `onSubmit: (password: string) => Promise<{ ok: boolean; message?: string }>`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/auth-screens.render.test.tsx
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AccountDiscoveryScreen } from '../../../src/redesign-v2/auth/AccountDiscoveryScreen';
import { PasswordLoginScreen } from '../../../src/redesign-v2/auth/PasswordLoginScreen';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('v2 auth screens', () => {
  it('shows discovered workspaces by human name, never by identifier', async () => {
    const onSelectTenant = jest.fn();
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({
          ok: true,
          data: { tenants: [{ tenantId: 'tenant-uuid-1', displayLabel: 'KGF Studio' }] },
          meta: {},
        })}
        onSelectTenant={onSelectTenant}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Email or username'), 'owner@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(view.getByText('KGF Studio')).toBeTruthy());
    expect(view.queryByText('tenant-uuid-1')).toBeNull();
  });

  it('reports a human error when discovery fails', async () => {
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({
          ok: false,
          error: { code: 'not_found', message: 'no match', retryable: false },
          meta: {},
        })}
        onSelectTenant={jest.fn()}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Email or username'), 'nobody@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(view.getByText('We could not find an account for that address.')).toBeTruthy(),
    );
  });

  it('submits the password and surfaces a human failure message', async () => {
    const onSubmit = jest.fn(async () => ({ ok: false, message: 'That password did not match.' }));
    const view = wrap(
      <PasswordLoginScreen
        tenantLabel="KGF Studio"
        email="owner@example.com"
        onSubmit={onSubmit}
        onSwitchAccount={jest.fn()}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Password'), 'wrong-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(view.getByText('That password did not match.')).toBeTruthy());
    expect(onSubmit).toHaveBeenCalledWith('wrong-password');
  });

  it('names the workspace being signed into', () => {
    const view = wrap(
      <PasswordLoginScreen
        tenantLabel="KGF Studio"
        email="owner@example.com"
        onSubmit={jest.fn(async () => ({ ok: true }))}
        onSwitchAccount={jest.fn()}
      />,
    );
    expect(view.getByText('KGF Studio')).toBeTruthy();
    expect(view.getByText('owner@example.com')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/auth-screens.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `AccountDiscoveryScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx
import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

// MobileApiResult lives in mobileApiClient; veyvizPorts consumes it but does not re-export it.
import type { MobileApiResult } from '../../services/mobileApiClient';
import type { MobileTenantDiscovery } from '../../services/veyvizPorts';
import { PrimaryButton, TextField } from '../design-system/components';
import { useTheme } from '../design-system/theme';

const DISCOVERY_FAILURE = 'We could not find an account for that address.';

export function AccountDiscoveryScreen({
  onDiscover,
  onSelectTenant,
}: {
  onDiscover: (email: string) => Promise<MobileApiResult<MobileTenantDiscovery>>;
  onSelectTenant: (input: { tenantId: string; tenantLabel: string; email: string }) => void;
}) {
  const theme = useTheme();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [tenants, setTenants] = useState<MobileTenantDiscovery['tenants']>([]);

  async function discover() {
    setBusy(true);
    setError(undefined);
    const result = await onDiscover(email.trim());
    setBusy(false);
    if (!result.ok || result.data.tenants.length === 0) {
      setTenants([]);
      setError(DISCOVERY_FAILURE);
      return;
    }
    setTenants(result.data.tenants);
  }

  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
      style={{ backgroundColor: theme.color.bg }}
    >
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.title,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        Sign in to Veyviz
      </Text>

      <TextField
        autoComplete="email"
        error={error}
        keyboardType="email-address"
        label="Email or username"
        onChangeText={setEmail}
        value={email}
      />

      <PrimaryButton busy={busy} label="Continue" onPress={discover} />

      {tenants.map((tenant) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tenant.displayLabel}
          key={tenant.tenantId}
          onPress={() =>
            onSelectTenant({
              tenantId: tenant.tenantId,
              tenantLabel: tenant.displayLabel,
              email: email.trim(),
            })
          }
          style={{
            minHeight: theme.touch.minimum,
            justifyContent: 'center',
            padding: theme.spacing.md,
            borderRadius: theme.radius.lg,
            borderWidth: 1,
            borderColor: theme.color.border,
            backgroundColor: theme.color.surface,
          }}
        >
          {/* Human workspace name only. The tenant identifier is never rendered. */}
          <Text style={{ color: theme.color.text, fontSize: theme.fontSize.body }}>
            {tenant.displayLabel}
          </Text>
        </Pressable>
      ))}

      <View style={{ height: theme.spacing.lg }} />
    </ScrollView>
  );
}
```

- [ ] **Step 4: Write `PasswordLoginScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx
import React, { useState } from 'react';
import { ScrollView, Text } from 'react-native';

import { PrimaryButton, SecondaryButton, TextField } from '../design-system/components';
import { useTheme } from '../design-system/theme';

export function PasswordLoginScreen({
  tenantLabel,
  email,
  onSubmit,
  onSwitchAccount,
}: {
  tenantLabel: string;
  email: string;
  onSubmit: (password: string) => Promise<{ ok: boolean; message?: string }>;
  onSwitchAccount: () => void;
}) {
  const theme = useTheme();
  const [password, setPassword] = useState('');
  const [secure, setSecure] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  async function submit() {
    setBusy(true);
    setError(undefined);
    const result = await onSubmit(password);
    setBusy(false);
    // The password is cleared from state whatever the outcome; it is never retained or logged.
    setPassword('');
    if (!result.ok) setError(result.message ?? 'We could not sign you in. Please try again.');
  }

  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
      style={{ backgroundColor: theme.color.bg }}
    >
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.title,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        {tenantLabel}
      </Text>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>{email}</Text>

      <TextField
        autoComplete="password"
        error={error}
        label="Password"
        onChangeText={setPassword}
        onToggleSecure={() => setSecure((value) => !value)}
        secureTextEntry={secure}
        value={password}
      />

      <PrimaryButton busy={busy} label="Sign in" onPress={submit} />
      <SecondaryButton label="Switch account" onPress={onSwitchAccount} />

      <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
        Your password is sent securely and is never stored on this device.
      </Text>
    </ScrollView>
  );
}
```

- [ ] **Step 5: Run test and verify it passes**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/auth-screens.render.test.tsx`
  Expected: PASS — four tests.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/auth/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 account discovery and password login screens"
```

---

## Task 15: Fingerprint enrollment and unlock screens

**Files:**

- Create: `apps/mobile/src/redesign-v2/design-system/components/BiometricPromptCard.tsx`
- Create: `apps/mobile/src/redesign-v2/auth/BiometricEnrollmentScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/auth/FingerprintUnlockScreen.tsx`
- Modify: `apps/mobile/src/redesign-v2/design-system/components/index.ts`
- Test: `apps/mobile/tests/render/v2/biometric-screens.render.test.tsx`

**Interfaces:**

- Consumes: `UnlockState`, `BiometricAvailability` from `./biometricState`; buttons and `TextField`.
- Produces:
  - `BiometricPromptCard({ onEnable, onSkip, busy? })`
  - `BiometricEnrollmentScreen({ availability, onEnable, onSkip })` — renders nothing and calls
    `onSkip` immediately when `availability !== 'available'`.
  - `FingerprintUnlockScreen({ accountName, workspaceName, state, onRetry, onUsePassword, onSwitchAccount, onSubmitPassword })`

- [ ] **Step 1: Write failing render test**

```tsx
// apps/mobile/tests/render/v2/biometric-screens.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { BiometricEnrollmentScreen } from '../../../src/redesign-v2/auth/BiometricEnrollmentScreen';
import { FingerprintUnlockScreen } from '../../../src/redesign-v2/auth/FingerprintUnlockScreen';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

const unlockProps = {
  accountName: 'owner@example.com',
  workspaceName: 'KGF Studio',
  onRetry: jest.fn(),
  onUsePassword: jest.fn(),
  onSwitchAccount: jest.fn(),
  onSubmitPassword: jest.fn(async () => ({ ok: true })),
};

describe('v2 biometric screens', () => {
  it('offers enrollment only when the device can do it', () => {
    const view = wrap(
      <BiometricEnrollmentScreen
        availability="available"
        onEnable={jest.fn()}
        onSkip={jest.fn()}
      />,
    );
    expect(view.getByText('Your password is not stored.')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Enable fingerprint' })).toBeTruthy();
  });

  it('skips itself entirely when there is no hardware, rather than showing a dead control', () => {
    const onSkip = jest.fn();
    const view = wrap(
      <BiometricEnrollmentScreen availability="no-hardware" onEnable={jest.fn()} onSkip={onSkip} />,
    );
    expect(onSkip).toHaveBeenCalled();
    expect(view.queryByRole('button', { name: 'Enable fingerprint' })).toBeNull();
  });

  it('always offers a password way in after a cancellation', () => {
    const view = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        state={{ phase: 'password-fallback', reason: 'cancelled' }}
      />,
    );
    expect(view.getByLabelText('Password')).toBeTruthy();
  });

  it('explains a lockout in human terms', () => {
    const view = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        state={{ phase: 'password-fallback', reason: 'lockout' }}
      />,
    );
    expect(
      view.getByText('Too many fingerprint attempts. Use your password to continue.'),
    ).toBeTruthy();
  });

  it('demands a full sign-in when enrollment changed', () => {
    const view = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        state={{ phase: 'reauthenticate-required', reason: 'enrollment-changed' }}
      />,
    );
    expect(
      view.getByText('Your device fingerprints changed. Sign in with your password to continue.'),
    ).toBeTruthy();
  });

  it('shows the account and workspace being unlocked', () => {
    const view = wrap(<FingerprintUnlockScreen {...unlockProps} state={{ phase: 'prompting' }} />);
    expect(view.getByText('KGF Studio')).toBeTruthy();
    expect(view.getByText('owner@example.com')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Unlock Veyviz' }));
    expect(unlockProps.onRetry).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/biometric-screens.render.test.tsx`
  Expected: FAIL — modules do not exist.

- [ ] **Step 3: Write `BiometricPromptCard.tsx`**

```tsx
// apps/mobile/src/redesign-v2/design-system/components/BiometricPromptCard.tsx
import React from 'react';
import { Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../theme';
import { PrimaryButton } from './PrimaryButton';
import { SecondaryButton } from './SecondaryButton';

export function BiometricPromptCard({
  onEnable,
  onSkip,
  busy = false,
}: {
  onEnable: () => void;
  onSkip: () => void;
  busy?: boolean;
}) {
  const theme = useTheme();
  return (
    <View
      style={{
        gap: theme.spacing.sm,
        padding: theme.spacing.lg,
        borderRadius: theme.radius.xl,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
      }}
    >
      <MaterialIcons name={'fingerprint' as never} size={40} color={theme.color.primary} />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        Use fingerprint next time?
      </Text>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
        Unlock Veyviz faster on this device.
      </Text>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
        Your password is not stored.
      </Text>
      <PrimaryButton busy={busy} label="Enable fingerprint" onPress={onEnable} />
      <SecondaryButton label="Not now" onPress={onSkip} />
    </View>
  );
}
```

- [ ] **Step 4: Write `BiometricEnrollmentScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/auth/BiometricEnrollmentScreen.tsx
import React, { useEffect } from 'react';
import { View } from 'react-native';

import { BiometricPromptCard } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { BiometricAvailability } from './biometricState';

export function BiometricEnrollmentScreen({
  availability,
  onEnable,
  onSkip,
}: {
  availability: BiometricAvailability;
  onEnable: () => void;
  onSkip: () => void;
}) {
  const theme = useTheme();
  const offerable = availability === 'available';

  useEffect(() => {
    // No hardware or no enrolled fingerprint means the feature does not exist for this user.
    // Skip past it rather than presenting a control that cannot work.
    if (!offerable) onSkip();
  }, [offerable, onSkip]);

  if (!offerable) return null;

  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        padding: theme.spacing.md,
        backgroundColor: theme.color.bg,
      }}
    >
      <BiometricPromptCard onEnable={onEnable} onSkip={onSkip} />
    </View>
  );
}
```

- [ ] **Step 5: Write `FingerprintUnlockScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/auth/FingerprintUnlockScreen.tsx
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { PrimaryButton, SecondaryButton, TextField } from '../design-system/components';
import { useTheme } from '../design-system/theme';
import type { UnlockState } from './biometricState';

const FALLBACK_COPY: Record<string, string> = {
  cancelled: 'Use your password to continue.',
  lockout: 'Too many fingerprint attempts. Use your password to continue.',
  failed: 'We could not read your fingerprint. Use your password to continue.',
};

const REAUTH_COPY = 'Your device fingerprints changed. Sign in with your password to continue.';

export function FingerprintUnlockScreen({
  accountName,
  workspaceName,
  state,
  onRetry,
  onUsePassword,
  onSwitchAccount,
  onSubmitPassword,
}: {
  accountName: string;
  workspaceName: string;
  state: UnlockState;
  onRetry: () => void;
  onUsePassword: () => void;
  onSwitchAccount: () => void;
  onSubmitPassword: (password: string) => Promise<{ ok: boolean; message?: string }>;
}) {
  const theme = useTheme();
  const [password, setPassword] = useState('');
  const [secure, setSecure] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const needsPassword =
    state.phase === 'password-fallback' || state.phase === 'reauthenticate-required';

  async function submit() {
    setBusy(true);
    setError(undefined);
    const result = await onSubmitPassword(password);
    setBusy(false);
    setPassword('');
    if (!result.ok) setError(result.message ?? 'We could not sign you in. Please try again.');
  }

  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        gap: theme.spacing.md,
        padding: theme.spacing.md,
        backgroundColor: theme.color.bg,
      }}
    >
      <MaterialIcons name={'fingerprint' as never} size={56} color={theme.color.primary} />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.title,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        {workspaceName}
      </Text>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>{accountName}</Text>

      {state.phase === 'reauthenticate-required' ? (
        <Text style={{ color: theme.color.warning, fontSize: theme.fontSize.body }}>
          {REAUTH_COPY}
        </Text>
      ) : null}

      {state.phase === 'password-fallback' ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
          {FALLBACK_COPY[state.reason] ?? FALLBACK_COPY.failed}
        </Text>
      ) : null}

      {needsPassword ? (
        <>
          <TextField
            autoComplete="password"
            error={error}
            label="Password"
            onChangeText={setPassword}
            onToggleSecure={() => setSecure((value) => !value)}
            secureTextEntry={secure}
            value={password}
          />
          <PrimaryButton busy={busy} label="Sign in" onPress={submit} />
        </>
      ) : (
        <>
          <PrimaryButton label="Unlock Veyviz" onPress={onRetry} />
          <SecondaryButton label="Use password instead" onPress={onUsePassword} />
        </>
      )}

      <SecondaryButton label="Switch account" onPress={onSwitchAccount} />

      <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
        Your fingerprint stays on this device and is never sent to Veyviz.
      </Text>
    </View>
  );
}
```

- [ ] **Step 6: Export the card, run tests and verify they pass**

  Add `BiometricPromptCard` to `components/index.ts`.

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/biometric-screens.render.test.tsx`
  Expected: PASS — six tests.

- [ ] **Step 7: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/tests/render/v2/
git commit -m "feat(mobile): add v2 fingerprint enrollment and unlock screens"
```

---

## Task 16: Auth controller and splash bootstrap

Wires the screens to the existing session runtime and completes the launch flow.

**Files:**

- Create: `apps/mobile/src/redesign-v2/auth/authFlow.ts`
- Create: `apps/mobile/src/redesign-v2/auth/useAuthController.ts`
- Create: `apps/mobile/src/redesign-v2/auth/SplashScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/auth/AuthNavigator.tsx`
- Modify: `apps/mobile/src/redesign-v2/navigation/RootNavigator.tsx`
- Modify: `apps/mobile/src/redesign-v2/RedesignV2App.tsx`
- Test: `apps/mobile/src/redesign-v2/auth/authFlow.contract.test.mjs`

**Interfaces:**

- Consumes: `NativeMobileSessionRuntime` and `createExpoSecureSessionStorage` from
  `../../services/mobileSessionRuntime`; `createVeyvizApiFromEnv` from `../../services/veyvizPorts`;
  `getOrCreateMobileDeviceInfo` from `../../services/mobileDeviceIdentity`;
  `BiometricSessionStore`; `resolveAvailability`, `nextUnlockState`, `shouldRequireUnlock`.
- Produces:

```ts
export type LaunchDestination = { route: 'Unlock' } | { route: 'Discovery' } | { route: 'Tabs' };

export function resolveLaunchDestination(input: {
  bootstrapStatus: 'signed-out' | 'authenticated' | 'error';
  biometricEnabled: boolean;
  biometricReadable: boolean;
}): LaunchDestination;

export function useAuthController(): {
  destination: LaunchDestination | null;
  discover: (email: string) => Promise<MobileApiResult<MobileTenantDiscovery>>;
  signIn: (input: {
    tenantId: string;
    email: string;
    password: string;
  }) => Promise<{ ok: boolean; message?: string }>;
  enableBiometric: () => Promise<void>;
  unlock: () => Promise<void>;
  unlockState: UnlockState;
  availability: BiometricAvailability;
  signOut: () => Promise<void>;
};
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/auth/authFlow.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveLaunchDestination } = loadServiceModule('../redesign-v2/auth/authFlow.ts');

test('a signed-out launch goes to discovery, never to a locked screen', () => {
  assert.deepEqual(
    resolveLaunchDestination({
      bootstrapStatus: 'signed-out',
      biometricEnabled: false,
      biometricReadable: false,
    }),
    { route: 'Discovery' },
  );
});

test('an authenticated launch with biometric off enters the app directly', () => {
  assert.deepEqual(
    resolveLaunchDestination({
      bootstrapStatus: 'authenticated',
      biometricEnabled: false,
      biometricReadable: false,
    }),
    { route: 'Tabs' },
  );
});

test('an authenticated launch with biometric on demands unlock first', () => {
  assert.deepEqual(
    resolveLaunchDestination({
      bootstrapStatus: 'authenticated',
      biometricEnabled: true,
      biometricReadable: true,
    }),
    { route: 'Unlock' },
  );
});

test('an unreadable protected key forces a full sign-in', () => {
  assert.deepEqual(
    resolveLaunchDestination({
      bootstrapStatus: 'authenticated',
      biometricEnabled: true,
      biometricReadable: false,
    }),
    { route: 'Discovery' },
  );
});

test('a bootstrap error never silently enters the app', () => {
  assert.deepEqual(
    resolveLaunchDestination({
      bootstrapStatus: 'error',
      biometricEnabled: false,
      biometricReadable: false,
    }),
    { route: 'Discovery' },
  );
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/auth/authFlow.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write `authFlow.ts`**

```ts
// apps/mobile/src/redesign-v2/auth/authFlow.ts
export type LaunchDestination = { route: 'Unlock' } | { route: 'Discovery' } | { route: 'Tabs' };

export function resolveLaunchDestination(input: {
  bootstrapStatus: 'signed-out' | 'authenticated' | 'error';
  biometricEnabled: boolean;
  biometricReadable: boolean;
}): LaunchDestination {
  // Anything short of a proven authenticated session starts a fresh sign-in.
  if (input.bootstrapStatus !== 'authenticated') return { route: 'Discovery' };
  if (!input.biometricEnabled) return { route: 'Tabs' };
  // Biometric is on but the protected key cannot be read, so the stored authority is untrustworthy.
  if (!input.biometricReadable) return { route: 'Discovery' };
  return { route: 'Unlock' };
}
```

- [ ] **Step 4: Write `useAuthController.ts`**

```ts
// apps/mobile/src/redesign-v2/auth/useAuthController.ts
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';

import { getOrCreateMobileDeviceInfo } from '../../services/mobileDeviceIdentity';
import {
  NativeMobileSessionRuntime,
  createExpoSecureSessionStorage,
} from '../../services/mobileSessionRuntime';
import { createVeyvizApiFromEnv, type AuthSession } from '../../services/veyvizPorts';
import { BiometricSessionStore } from './biometricStore';
import {
  nextUnlockState,
  resolveAvailability,
  type BiometricAvailability,
  type UnlockOutcome,
  type UnlockState,
} from './biometricState';
import { resolveLaunchDestination, type LaunchDestination } from './authFlow';

const SIGN_IN_FAILURE = 'We could not sign you in. Check your password and try again.';
const APP_VERSION = process.env.EXPO_PUBLIC_MOBILE_APP_VERSION ?? '0.0.0';

// Maps the Expo result onto our outcome union. Expo reports a changed enrollment
// through the `error` string rather than a dedicated field.
function toOutcome(result: LocalAuthentication.LocalAuthenticationResult): UnlockOutcome {
  if (result.success) return 'success';
  const reason = 'error' in result ? result.error : '';
  if (reason === 'user_cancel' || reason === 'system_cancel' || reason === 'app_cancel') {
    return 'cancelled';
  }
  if (reason === 'lockout' || reason === 'lockout_permanent') return 'lockout';
  if (reason === 'invalid_context' || reason === 'not_enrolled') return 'enrollment-changed';
  return 'failed';
}

export function useAuthController() {
  const runtime = useMemo(() => {
    const secureStorage = createExpoSecureSessionStorage();
    const api = createVeyvizApiFromEnv();
    return {
      api,
      secureStorage,
      session: new NativeMobileSessionRuntime({ api, secureStorage }),
      biometric: new BiometricSessionStore({ secureStorage }),
    };
  }, []);

  const [destination, setDestination] = useState<LaunchDestination | null>(null);
  const [unlockState, setUnlockState] = useState<UnlockState>({ phase: 'prompting' });
  const [availability, setAvailability] = useState<BiometricAvailability>('no-hardware');
  const [session, setSession] = useState<AuthSession | null>(null);

  const deviceInfo = useCallback(
    () =>
      getOrCreateMobileDeviceInfo({
        secureStorage: runtime.secureStorage,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        appVersion: APP_VERSION,
        osVersion: String(Platform.Version),
      }),
    [runtime],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [bootstrap, enabled, stored, hasHardware, isEnrolled] = await Promise.all([
        runtime.session.bootstrapForLaunch(),
        runtime.biometric.isEnabled(),
        runtime.biometric.read(),
        LocalAuthentication.hasHardwareAsync(),
        LocalAuthentication.isEnrolledAsync(),
      ]);
      if (cancelled) return;
      setAvailability(resolveAvailability({ hasHardware, isEnrolled }));
      setSession(bootstrap.session);
      setDestination(
        resolveLaunchDestination({
          bootstrapStatus: bootstrap.status,
          biometricEnabled: enabled,
          biometricReadable: stored.status === 'ok',
        }),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [runtime]);

  const discover = useCallback(
    (email: string) => runtime.api.discoverTenants({ email }),
    [runtime],
  );

  const signIn = useCallback(
    async (input: { tenantId: string; email: string; password: string }) => {
      const result = await runtime.api.signIn({
        tenantId: input.tenantId,
        email: input.email,
        password: input.password,
        device: await deviceInfo(),
      });
      // The server error is never echoed verbatim; the user sees human copy only.
      if (!result.ok) return { ok: false as const, message: SIGN_IN_FAILURE };
      await runtime.session.saveSession(result.data);
      setSession(result.data);
      return { ok: true as const };
    },
    [runtime, deviceInfo],
  );

  const enableBiometric = useCallback(async () => {
    if (!session) return;
    await runtime.biometric.enable(session);
  }, [runtime, session]);

  const unlock = useCallback(async () => {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock Veyviz',
      disableDeviceFallback: false,
    });
    const next = nextUnlockState(toOutcome(result));
    setUnlockState(next);
    if (next.phase === 'unlocked') {
      setDestination({ route: 'Tabs' });
      return;
    }
    // A changed enrollment invalidates the protected key, so the stored authority is discarded.
    if (next.phase === 'reauthenticate-required') {
      await runtime.biometric.disable();
      await runtime.session.clearLocalState();
    }
  }, [runtime]);

  const signOut = useCallback(async () => {
    await runtime.session.logoutCurrentSession();
    await runtime.biometric.disable();
    setSession(null);
    setDestination({ route: 'Discovery' });
  }, [runtime]);

  return {
    destination,
    discover,
    signIn,
    enableBiometric,
    unlock,
    unlockState,
    availability,
    signOut,
    session,
  };
}
```

- [ ] **Step 5: Write `SplashScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/auth/SplashScreen.tsx
import React from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { useTheme } from '../design-system/theme';

// Deliberately shows no sign-in affordance, so no login screen flashes before
// the real destination is known.
export function SplashScreen() {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing.md,
        backgroundColor: theme.color.bg,
      }}
    >
      <Text
        style={{
          color: theme.color.primary,
          fontSize: theme.fontSize.title,
          fontWeight: theme.fontWeight.heavy,
          letterSpacing: 4,
        }}
      >
        VEYVIZ
      </Text>
      <ActivityIndicator accessibilityLabel="Starting Veyviz" color={theme.color.primary} />
    </View>
  );
}
```

- [ ] **Step 6: Write `AuthNavigator.tsx`**

```tsx
// apps/mobile/src/redesign-v2/auth/AuthNavigator.tsx
import React, { useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type { AuthStackParamList } from '../navigation/routes';
import { AccountDiscoveryScreen } from './AccountDiscoveryScreen';
import { BiometricEnrollmentScreen } from './BiometricEnrollmentScreen';
import { FingerprintUnlockScreen } from './FingerprintUnlockScreen';
import { PasswordLoginScreen } from './PasswordLoginScreen';
import { useAuthController } from './useAuthController';

const Stack = createNativeStackNavigator<AuthStackParamList>();

export function AuthNavigator({
  controller,
  onAuthenticated,
}: {
  controller: ReturnType<typeof useAuthController>;
  onAuthenticated: () => void;
}) {
  const [account, setAccount] = useState({ tenantId: '', tenantLabel: '', email: '' });

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Discovery">
        {({ navigation }) => (
          <AccountDiscoveryScreen
            onDiscover={controller.discover}
            onSelectTenant={(selected) => {
              setAccount(selected);
              navigation.navigate('Password', selected);
            }}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="Password">
        {({ navigation }) => (
          <PasswordLoginScreen
            email={account.email}
            tenantLabel={account.tenantLabel}
            onSwitchAccount={() => navigation.navigate('Discovery')}
            onSubmit={async (password) => {
              const result = await controller.signIn({
                tenantId: account.tenantId,
                email: account.email,
                password,
              });
              if (result.ok) navigation.navigate('Enrollment');
              return result;
            }}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="Enrollment">
        {() => (
          <BiometricEnrollmentScreen
            availability={controller.availability}
            onEnable={async () => {
              await controller.enableBiometric();
              onAuthenticated();
            }}
            onSkip={onAuthenticated}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name="Unlock">
        {({ navigation }) => (
          <FingerprintUnlockScreen
            accountName={controller.session?.principalId ?? account.email}
            workspaceName={account.tenantLabel}
            state={controller.unlockState}
            onRetry={controller.unlock}
            onUsePassword={() => navigation.navigate('Password', account)}
            onSwitchAccount={async () => {
              await controller.signOut();
              navigation.navigate('Discovery');
            }}
            onSubmitPassword={async (password) => {
              const result = await controller.signIn({
                tenantId: account.tenantId,
                email: account.email,
                password,
              });
              if (result.ok) onAuthenticated();
              return result;
            }}
          />
        )}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
```

- [ ] **Step 7: Wire into `RootNavigator` and `RedesignV2App`**

  Replace `RootNavigator.tsx` with a version that renders by destination rather than by stack route,
  so the splash cannot be navigated back into:

```tsx
// apps/mobile/src/redesign-v2/navigation/RootNavigator.tsx
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';

import { AuthNavigator } from '../auth/AuthNavigator';
import { SplashScreen } from '../auth/SplashScreen';
import type { useAuthController } from '../auth/useAuthController';
import { AppTabs } from './AppTabs';
import { buildLinkingConfig } from './linking';

export function RootNavigator({
  controller,
  onAuthenticated,
}: {
  controller: ReturnType<typeof useAuthController>;
  onAuthenticated: () => void;
}) {
  return (
    <NavigationContainer linking={buildLinkingConfig()}>
      {controller.destination === null ? (
        <SplashScreen />
      ) : controller.destination.route === 'Tabs' ? (
        <AppTabs />
      ) : (
        <AuthNavigator controller={controller} onAuthenticated={onAuthenticated} />
      )}
    </NavigationContainer>
  );
}
```

Then update `RedesignV2App.tsx` to own the controller:

```tsx
// apps/mobile/src/redesign-v2/RedesignV2App.tsx
import React, { useCallback, useState } from 'react';
// Corrected 2026-07-27: no `useColorScheme`. The scheme comes from the owner's
// stored choice (design-system/theme.ts DEFAULT_SCHEME = 'light'), not the phone.

import { useAuthController } from './auth/useAuthController';
import { ThemeProvider, type ThemeScheme } from './design-system/theme';
import { RootNavigator } from './navigation/RootNavigator';
import { resolveAccess } from './state/accessResolution';
import { CapabilityProvider } from './state/CapabilityContext';
import { ScopeProvider } from './state/ScopeContext';
import { ServicesProvider } from './state/ServicesContext';

export function RedesignV2App({ scheme }: { scheme?: ThemeScheme } = {}) {
  // Owner's stored choice, defaulting to light. Never the phone's scheme.
  const activeScheme = scheme ?? useStoredScheme();
  const controller = useAuthController();
  const [entered, setEntered] = useState(false);
  const onAuthenticated = useCallback(() => setEntered(true), []);

  const resolved = entered
    ? { ...controller, destination: { route: 'Tabs' as const } }
    : controller;

  return (
    <ThemeProvider scheme={activeScheme}>
      {/* Once /me answers, granted comes from resolveAccess(access.data).granted.
          An empty result must say so, not render five dead tabs. */}
      <CapabilityProvider granted={access.granted}>
        <ScopeProvider>
          <RootNavigator controller={resolved} onAuthenticated={onAuthenticated} />
        </ScopeProvider>
      </CapabilityProvider>
    </ThemeProvider>
  );
}

export default RedesignV2App;
```

Update `tests/render/v2/redesign-v2-app.render.test.tsx` from Task 8 to mock
`expo-local-authentication` and the session runtime so the shell test still asserts the five tabs
— Home, Live, Alerts, **Plates**, More — once the controller resolves to `Tabs`.

- [ ] **Step 8: Run the full suite and verify it passes**

  Run: `cd apps/mobile && pnpm run test:all`
  Expected: PASS, including every pre-existing v1 test.

- [ ] **Step 9: Commit**

```bash
git add apps/mobile/src/redesign-v2/ apps/mobile/package.json
git commit -m "feat(mobile): wire the v2 auth controller, splash bootstrap and auth navigator"
```

---

## Task 17: Device verification on the Galaxy F22 — DONE, with two gaps

**Ran 2026-07-27 against live `app.veyviz.com`, tenant `kgf-studio`.** Passed: discovery
("1 tenant found for this login" → kgf-studio), password sign-in, fingerprint enrolment,
fingerprint unlock, cancelling the system prompt falling back to password, a wrong password
reading "That password did not match.", hardware Back returning to Home without leaving the app.

**Step 3 did NOT run and must not be claimed.** Font scale 2.0 is unverified — Samsung ignores
`adb shell settings put system font_scale`, so it has to be set by hand in
Settings → Display → Font size. TalkBack is unverified. Live video is unverified; it needs a
camera actually streaming.

Never claim a device result from a screenshot. Read the screen text back with `uiautomator dump`;
a screenshot can look right while the strings are wrong.

**Files:**

- Create: `apps/mobile/src/redesign-v2/README.md`

- [ ] **Step 1: Build and install the v2 preview**

```bash
cd apps/mobile
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 pnpm run android
```

Expected: the app launches into the v2 splash and resolves to account discovery.

- [ ] **Step 2: Verify the authentication path on device**

  Confirm each of: discovery lists workspaces by human name; password sign-in succeeds; the
  fingerprint prompt appears only when the device has an enrolled fingerprint; enabling fingerprint
  then relaunching lands on the unlock screen; cancelling the system prompt reveals the password
  fallback; and `Switch account` returns to discovery.

- [ ] **Step 3: Verify accessibility and layout**

  With the device at font scale 2.0 and TalkBack on, confirm no text overlaps or clips on any auth
  screen, every icon announces a name, and hardware Back behaves correctly on each screen.

- [ ] **Step 4: Verify v1 is untouched**

```bash
cd apps/mobile && pnpm run android
```

Expected: the v1 application launches exactly as before, proving the flag defaults correctly.

- [ ] **Step 5: Record the results**

  Write `apps/mobile/src/redesign-v2/README.md` documenting the flag, how to run each version, what
  Batch 1 delivered, the three documented missing contracts from the spec, and the device
  verification results from Steps 2–4.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/redesign-v2/README.md
git commit -m "docs(mobile): record v2 foundation scope and device verification"
```

---

## Follow-on plans

Batch 2 (Home, Live, Alerts, **Plates**, More, plus the Insights **overlay**) and Batch 3
(responsive, accessibility, screenshots) are planned separately once the interfaces above exist, so
their tasks can reference real component signatures rather than predicted ones.

Corrected 2026-07-27: this line said "Insights" where the design's fourth tab is Plates. Insights
is not a batch-2 tab; it is one overlay reachable from four top bars.

---

## Where the shell still departs from the design

Three open items this plan owns. All structural, not cosmetic — see
`docs/design/mobile-v2/CONFORMANCE-GAPS.md`.

### There is no shared top bar in the design — found 2026-07-27 by adversarial review

**Read this before the next item, which is otherwise misleading.** The build mounts one
`TopBar` on every screen. The design does not have a shared top bar at all. Each tab draws
its own header, and they are not variants of one component:

| Tab    | Header the design draws                                                                                                                                                                                                                       | Prototype        |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Home   | avatar + business name + "Business · switch" button, then Insights **and** a notifications bell, then a separate "VIEWING SITE" card. No screen title.                                                                                        | 211–228          |
| Live   | title "Live" 700/22 with "Mehta Group · All businesses · 198 of 210 online" beneath, then a search field, an Insights button (42×42) and a filter button                                                                                      | 319–322          |
| Alerts | title "Alerts" with "Operational · 2 now" beneath, then a **38×38** Insights button and a "Filter" pill with a label                                                                                                                          | 381–383          |
| Plates | title "Number plates" 700/22 with "LNPR · Mehta Group · {{ currentSite }}" beneath, then a "7 days" range pill on the same row; a search field with a 42×42 Insights button and a 42×42 filter button sit in a later row, below the day strip | 421–422, 435–437 |
| More   | title "More" alone, then the account card (`openSwitcher`, 460)                                                                                                                                                                               | 459–460          |

Verified by locating every handler: `openNotifications` occurs **once**, at line 218 —
the bell is Home-only. `openSwitcher` is Home's top bar (212), More's account card (460)
and the lock screen (199) — never on Live, Alerts or Plates. `openSitePick` occurs once,
at 225. `openAnalytics` is on Home (217), Live (322), Alerts (383), Plates (437) and — a
fifth occurrence this table missed until 2026-07-28 — the LNPR plates-list overlay (1006),
which carries the same 42×42 Insights + filter pair as the Plates tab. Not on More, and at
two different sizes (42×42 everywhere except Alerts, which is 38×38).

**Why this matters.** A screen title is what answers "where am I" on Live, Alerts, Plates
and More; the business switcher is not on those screens because the question there is
"which cameras / which alerts", not "which business". Rebuilding `TopBar` as a
switcher-everywhere component — the shape the next item's table implies — would put an
"MG · Mehta Group · Business · switch" row on four screens that the design deliberately
gives a large screen title instead. The correct shape is a **per-tab header**, with a
shared `<InsightsButton />` and a shared filter button as the only reused pieces.
`TopBar` as a single component is itself the departure.

### Home's header specifically: `TopBar` is a title bar; the design's is a business switcher

Scoped to **Home only**, per the item above.
`design-system/components/TopBar.tsx` renders `<ScopeSelector />` on the left, an optional back
arrow and a title below it, and an `account-circle` `IconButton` on the right. The prototype's
Home top bar (lines 211–222) is a different thing entirely:

| Slot  | Design, Home only (`Veyviz Mobile v2.dc.html` 211–222)                                                                                                                                                        | Built today                       |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Left  | 34×34 avatar tile, radius 10, `--primary` fill, white 700/13 initials ("MG"), then the business name 700/15 and "Business · switch" 500/12 with a chevron — the whole thing one button calling `openSwitcher` | `<ScopeSelector />` text row      |
| Right | Insights button (42×42, radius 12, `--surface`, 1px `--border`) then a notifications bell of the same size, carrying an 8px `--danger` unread dot                                                             | `account-circle` icon button      |
| Title | none — the screen's heading is the greeting in the body                                                                                                                                                       | `accessibilityRole="header"` text |
| Below | separate "VIEWING SITE" card button (`openSitePick`), pin icon in `--primary`, uppercase 600/11 `--text3` label over the site name 700/15                                                                     | folded into `ScopeSelector`       |

**What each element is for.** The avatar-plus-name button answers "whose cameras am I looking at,
and how do I change that" in one tap — it is the only way to reach the workspace switcher, so
hiding it behind a generic account icon costs an owner with several businesses a tap on every
screen. The bell answers "has anything happened while I was away" and its dot is the only
unread-count surface in the app — and it is on Home and nowhere else, because Home is the screen
an owner opens to catch up. The separate site card answers "am I looking at everything or one
site", which is a different question from "which business" and is why the design gives it its own
row rather than nesting it in the switcher. The built `TopBar` collapses three distinct questions
into one control and drops the bell entirely.

### Icons: the machinery is built, the bottom nav still draws Material glyphs

**Rewritten 2026-07-28 by adversarial review.** This section said "fixing it means adding
`react-native-svg` … a dependency decision, not a rename". That is no longer true and reading it
would send someone to re-do work already on disk:

- `react-native-svg@15.12.1` is a declared dependency (`apps/mobile/package.json:49`) and is
  installed in `apps/mobile/node_modules/`.
- `design-system/icons.ts` transcribes the design's geometry verbatim — the five bottom-nav
  shapes from prototype 1316–1320, plus `insights` (`M4 20V10M10 20V4M16 20v-7M22 20H2`) and
  `filter` (`M3 5h18M6 12h12M10 19h4`).
- `design-system/components/Icon.tsx` renders them with `SvgXml` and falls back to
  `@expo/vector-icons/MaterialIcons` for any name it does not recognise, deliberately, so screens
  can migrate one at a time instead of in one repo-wide edit. `IconButton` already routes through
  it, so an `IconButton` given a design name already draws the design's shape.

What actually remains is a rename plus a rebuild:

1. `TAB_ICONS` (`navigation/routes.ts`) still maps to Material names (`home`, `videocam`,
   `notifications-active`, `directions-car`, `more-horiz`), and `AppTabs.tsx` still imports
   `MaterialIcons` directly rather than using `<Icon />`. So the bottom nav — the one icon row an
   owner sees on every screen — is the last surface still on the wrong set. Point `TAB_ICONS` at
   `home` / `live` / `alerts` / `plates` / `more` from `icons.ts` and swap the `tabBarIcon`
   renderer to `<Icon />`.
2. Audit the remaining callers still passing Material names and switch them; the fallback in
   `Icon.tsx` is migration scaffolding and should be deleted (narrowing `name` to `IconName`)
   once nothing passes a Material name.
3. A native rebuild is still required before the next device session — react-native-svg ships
   native code and the APK on the phone predates the dependency. `npx expo install` is broken in
   this pnpm workspace; use pnpm at the version in `node_modules/expo/bundledNativeModules.json`
   and pass `--virtual-store-dir E:/tmp/veyviz-mobile-brainstorm-pnpm-vstore`.

`docs/design/mobile-v2/CONFORMANCE-GAPS.md` item 5 still describes this as blocked on the
dependency. It is stale in the same way and should be corrected when that document is next
touched.

---

## Backend wiring

Every route below is under `services/api-gateway/src/api/mobile/`. Auth routes are on
`MobileAuthController` (`@Controller('api/mobile/v1/auth')`, `mobile-auth.controller.ts:54`);
live-video routes are on `MobileLiveController` (`@Controller('api/mobile/v1/live')`,
`mobile-live.controller.ts:80`); everything else is on `MobileReadController`
(`@Controller('api/mobile/v1')`, `mobile-read.controller.ts:67`). There is also
`MobileMediaController` for media bytes. The phone never calls any of them directly — it goes through
`VeyvizApiPorts` (`apps/mobile/src/services/veyvizPorts.ts:271`), which is the only network
surface `redesign-v2/` is allowed to touch.

### Splash (prototype 64–77)

**No network call.** `auth/authFlow.ts` reads the biometric-gated session store and resolves a
destination: `Unlock` if a session is stored and fingerprint is enrolled, `Discovery` otherwise,
`Tabs` if already entered. "Securing your session…" is honest only because there is genuinely
nothing to fetch — do not add a call here to make the spinner feel earned.

### Account discovery (prototype 78–111)

|            |                                                                                                                                                                                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Port       | `discoverTenants({ email })` — `veyvizPorts.ts:490`                                                                                                                                                                                                  |
| Route      | `POST /api/mobile/v1/auth/config` — `mobile-auth.controller.ts:69-78`                                                                                                                                                                                |
| Permission | **none.** Unauthenticated by necessity. Gated by `mobileDiscoveryAvailabilityGuard` (`mobile-auth.controller.ts:35-51`), which 404s unless `MOBILE_API_V1_ENABLED=true` and `MOBILE_API_V1_ALLOWED_TENANTS` is non-empty. `Cache-Control: no-store`. |
| Sends      | `{ email }`, lower-cased and trimmed client-side (`veyvizPorts.ts:493`)                                                                                                                                                                              |
| Receives   | `{ tenants: Array<{ tenantId, displayLabel }> }` — `MobileTenantDiscovery`, `veyvizPorts.ts:64`. Built at `mobile-auth.service.ts:80-87` from realms the IAM service matched.                                                                        |
| Projection | `auth/authAccount.ts`. `displayLabel` is the row title; initials come from `initialsFromName()` in `design-system/components/Avatar.tsx` — the design's "MG" tile is derived on device, not sent.                                                    |

The header counts what came back: "1 tenant found for this login". This is the screen that answers
"which of my businesses does this login open", so an empty `tenants` array must say the login has
no workspace here, never an empty list.

### Password sign-in (prototype 112–134)

|            |                                                                                                                                                                                                                |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Port       | `signIn({ tenantId, email?, operatorId?, password, device })` — `veyvizPorts.ts:503`                                                                                                                           |
| Route      | `POST /api/mobile/v1/auth/login` — `mobile-auth.controller.ts:80-89`, guarded by `MobileAvailabilityGuard`                                                                                                     |
| Permission | **none** — this is where the principal is established. Tenant allowlist, rate limits and audit live in `mobile-auth.service.ts` under the 2026-07-18 transitional decision.                                    |
| Receives   | `AuthSession` = `{ accessToken, refreshToken?, expiresAt?, sessionId?, deviceId?, tenantId?, principalId?, authMode? }` — `veyvizPorts.ts:29-38`                                                               |
| Projection | `auth/useAuthController.ts:275`. The session goes straight into `auth/biometricStore.ts`. The password exists only in the `TextField` state and this one request — never stored, never logged, never in a URL. |

The business name and email on this screen come from the discovery selection already in memory.
No second call.

### Fingerprint enrolment (prototype 135–158) and unlock (159–206)

**No network call on either screen.** Enrolment is `expo-local-authentication` plus
`auth/protectedStorage.ts`, which re-persists the stored session with
`requireAuthentication: true` — that flag is the fingerprint gate, and dropping it (the original
Task 13 defect) removes the gate silently while every test still passes. Unlock runs the local
prompt, then `auth/biometricState.ts` decides `pending → ok` or falls back to password.

Session renewal after a successful unlock is `refreshSession({ tenantId, refreshToken, sessionId,
deviceId, authMode })` → `POST /api/mobile/v1/auth/refresh` (`veyvizPorts.ts:521`,
`mobile-auth.controller.ts:91-100`). Sign-out is `logout(session)` →
`POST /api/mobile/v1/auth/logout` with `{ mode: 'session' }` (`veyvizPorts.ts:527`); "sign out
everywhere" is the same route with `{ mode: 'all' }`.

### Capability resolution — what every tab is allowed to render

|            |                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Port       | `me(session)` — `veyvizPorts.ts:539`                                                                                                                               |
| Route      | `GET /api/mobile/v1/me` — `mobile-read.controller.ts:75`. **No `@RequirePermission`** — it is the endpoint that reports what the principal holds.                  |
| Receives   | `CanonicalAccess` = `{ principalType, principalIds, roles, permissions, scopedPermissions, accessRevision? }` — `apps/mobile/src/services/canonicalModels.ts:3-10` |
| Projection | `state/accessResolution.ts` → `{ granted, canAcknowledge, canTriage }`, then `state/capability.ts` `resolveCapabilities()`                                         |

The permission catalogue is thirteen literal strings. Never pattern-match on words like `live` or
`acknowledge` — none of them appear in a real permission, so a word matcher grants nothing and the
app boots with every tab saying the feature is unavailable.

| Capability      | Permission(s) required, all of them             | Enforced at                                                                                 |
| --------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `live`          | `camera.streams.read`                           | `mobile-live.controller.ts:91,112,133`                                                      |
| `recordings`    | `recording.files.read`                          | `mobile-read.controller.ts:447,467`                                                         |
| `analytics`     | `analytics.kpis.read`                           | `mobile-read.controller.ts:321`                                                             |
| `lnpr`          | `analytics.lnpr.read`                           | `mobile-read.controller.ts:573,593,618,637,679`                                             |
| `watchlist`     | `watchlist.matches.read` + `alerts.alerts.read` | no mobile route enforces `watchlist.matches.read`; the feed is `getAlerts` filtered by type |
| `notifications` | `alerts.alerts.read`                            | `mobile-read.controller.ts:148,170,192,214`                                                 |
| `reports`       | `alerts.alerts.read`                            | there is no reports port; report delivery is a notification `type` (`veyvizPorts.ts:251`)   |

`camera.registry.read` (`mobile-read.controller.ts:343`) opens `GET /api/mobile/v1/cameras` and is
**not** the live permission — they are separate canonical permissions. Granting `live` on it hands
the owner a tab that 403s on every call. Write permissions are separate again:
`alerts.alerts.write` → `canAcknowledge` (`mobile-read.controller.ts:426`), `lpr.visits.annotate` →
`canTriage` (`mobile-read.controller.ts:656`). A `*` wildcard satisfies any of them.

A route answering `denied` or `unavailable` removes the section from the layout rather than
leaving a dead control (`state/capability.ts:22-27`). That is the truthfulness rule: an owner must
never tap something that cannot work.

### `ScopeSelector` / `TopBar` — which business, which site

| Question               | Port                                                           | Route                                  | Permission                                              |
| ---------------------- | -------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------- |
| Which sites can I see? | `listSites(session)` — `veyvizPorts.ts:299`                    | `GET /api/mobile/v1/sites`             | `topology.sites.read` (`mobile-read.controller.ts:137`) |
| Which site am I on?    | `getPreferences(session)` — `veyvizPorts.ts:540`               | `GET /api/mobile/v1/preferences`       | none                                                    |
| Change site            | `selectSite(session, siteId)` — `veyvizPorts.ts:301`           | `POST /api/mobile/v1/preferences/site` | `topology.sites.read` (`mobile-read.controller.ts:115`) |
| Which businesses?      | `discoverTenants` result, held in `ServicesContext.workspaces` | —                                      | —                                                       |

Site choice is server-side preference, so it survives a reinstall and matches what the website
shows the same owner. `ServicesContext.sites` is `{ id, name }[]`; the name map in
`ServicesContext.names` is what keeps identifiers off the screen.

**Where these are actually rendered.** In the design, the business switcher and the "VIEWING SITE"
card are on **Home only** (`openSwitcher` line 212, `openSitePick` line 225 — each once), plus the
account card in More (line 460) and "Switch account" on the lock screen (line 199). Live, Alerts
and Plates state the scope as read-only text in their own subtitle ("Mehta Group · All businesses ·
198 of 210 online", line 319) rather than offering a control. So `listSites` and `selectSite` are
called from Home; the other tabs only need the resolved names. Fetching them per screen is work
nothing asks for.

---

## Missing contracts

Values the design renders that no endpoint sends today. Each names the endpoint and field that
would have to carry it. **Additive-safe** means a new optional field on an existing response that
no current consumer reads.

### 1. The person's name — Unlock screen, and Home's greeting

The design shows an "RM" tile (prototype line 165), "Rajan Mehta" (line 166), and on Home
"Good evening, Rajan" (line 232). `CanonicalAccess` has `principalIds`, `roles` and permissions —
no display name, no email. The app therefore renders the raw sign-in email as `accountLabel`
(`state/ServicesContext.tsx:34`), which breaks the design system's own "human, owner-first"
language rule.

- **Add:** `displayName?: string` and `email?: string` to `GET /api/mobile/v1/me`.
- **Source:** Keycloak already holds both; `mobile-experience.client.ts:103` builds the principal
  and could carry them through.
- **Additive-safe:** yes. Nothing reads these fields today.
- **Fallback until then:** keep showing the email. Do not invent a name from the local part of the
  address — "Good evening, kgf-studio-admin" is worse than no greeting.

### 2. Business count — Unlock screen

"Mehta Group · 5 businesses" (prototype line 167). The device is locked, so there is no session to
call with; the count would have to be cached from the last discovery.

- **Add:** nothing server-side. Persist `tenants.length` from the last successful
  `POST /auth/config` alongside the stored session.
- **Additive-safe:** yes — device-local only.
- **Open question for a human:** is a possibly-stale count better than no count? A stale "5
  businesses" on a lock screen is a small lie. Recommend showing the workspace name only until
  someone decides.

### 3. Role per workspace — discovery list

Each workspace row shows a role under the name (`w.role`, prototype line 98).
`MobileTenantDiscovery` is `{ tenantId, displayLabel }` only (`veyvizPorts.ts:64`,
`mobile-auth.service.ts:83-86`).

- **Add:** `role?: string` to each tenant in `POST /api/mobile/v1/auth/config`.
- **Additive-safe:** **no — treat as sensitive.** This route is unauthenticated. Returning a role
  per tenant for an arbitrary email tells an unauthenticated caller what a person can do inside a
  business. The existing response already leaks tenant membership, which is why the route is
  allowlist- and rate-limited; roles widen that materially.
- **Recommendation:** do not add it. Render the workspace name alone, and show the role after
  sign-in where `/me` already carries `roles`. Needs a Product Security decision, not a code change.

### 4. Unread notification count — the top-bar bell dot

The design's bell (prototype line 218) carries an 8px `--danger` dot (line 220). `GET /api/mobile/v1/notifications`
(`mobile-read.controller.ts:146`, `alerts.alerts.read`) returns rows each with `read: boolean`
(`veyvizPorts.ts:267`), so the count is derivable by fetching a page of notifications.

**Corrected 2026-07-27 by adversarial review:** this said the count was needed "from every screen
that shows a top bar". It is not. `openNotifications` appears exactly once in the prototype, at
line 218 — the bell is on **Home only**. Live, Alerts, Plates and More have no bell.

- **Add:** nothing. One fetch on Home covers it.
- **Only if that proves costly:** an unread count in the existing notifications envelope's `meta`
  (additive-safe), never in the `data` array. A dedicated
  `GET /api/mobile/v1/notifications/count` is a new route for one integer and is not warranted.

### 5. Nothing is missing for capabilities, sites, or sign-in

Stated explicitly so no one re-opens it: discovery, login, refresh, logout, `/me`, `/sites` and
`/preferences` all carry every field the auth flow and the shell render today.

---

## Web application impact

`api-gateway` serves both this phone app and `app.veyviz.com`. Everything in "Missing contracts"
is a change to a shared service, so each one is assessed here.

**Standing decision: build and prove locally only.** Nothing here is deployed. Production changes
go through Cloud Build, Terraform and Helm, and only on a separate explicit instruction. Local
proof is `pnpm run release:docker:verify` plus the focused tests for the changed area.

| Change                                             | What could break on the website                                                                                                                                                                           | How to avoid it                                                                                                                                                        |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `displayName` / `email` on `GET /api/mobile/v1/me` | Nothing. The route is mobile-only (`api/mobile/v1`); the web app has its own session endpoint. Risk is confined to the Zod response schema in `@veyviz/contracts` — a strict schema rejects unknown keys. | Add the fields as `.optional()` on the mobile `/me` response schema in the same commit. Run `pnpm --filter @veyviz/api-gateway test` and the `mobile-read` spec files. |
| Unread count in the notifications envelope `meta`  | Nothing, if it goes in `meta`. Adding it to the row array would change list length semantics for any consumer paginating on it.                                                                           | Put it in `meta`, never in `data`. `mobile-read.controller.spec.ts` asserts the envelope shape — extend that test rather than relaxing it.                             |
| `role` on `POST /api/mobile/v1/auth/config`        | Not a web-app break — a security widening on an unauthenticated route the website does not use.                                                                                                           | Do not build it. Escalate to Product Security.                                                                                                                         |
| Cached business count                              | None — device-local.                                                                                                                                                                                      | —                                                                                                                                                                      |
| `react-native-svg` (for the design's icons)        | None. Mobile-only dependency, no gateway involvement. **Already installed** (`apps/mobile/package.json:49`, `15.12.1`) — this row is retained only so nobody re-opens it as a decision.                   | Nothing to install. The outstanding work is a native rebuild before the next device run, since the APK on the phone predates the dependency.                           |

The general rule this plan already carries and should not be traded away: `redesign-v2/` may not
modify `apps/web`, `services/`, `libs/` or `deploy/`. A missing contract is therefore always a
separate, reviewed change to the gateway — never a mobile-side workaround that reaches past
`VeyvizApiPorts`.
