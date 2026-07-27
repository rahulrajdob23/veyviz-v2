# Veyviz Mobile v2 — Release Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Close the gaps that stop v2 being shown to a customer — wire the remaining Settings
actions, prove the layout survives every required screen size and font scale, prove accessibility and
hardware Back, capture screenshots, write the design documentation the brief requires, and put a
cutover proposal in front of the product owner.

**Architecture:** Mostly verification rather than new surface. The only new code is the three
Settings actions left inert by the More plan, a privacy screen, and a small responsive test harness
that renders every primary screen at each required width and font scale.

**Tech Stack:** React Native 0.81.5, Expo 54, `jest-expo`, `expo-clipboard`.

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`
**Depends on:** every preceding plan. This one runs last.

## Release posture

The repository release status is **`NO_GO`** for deployment and distribution. Nothing in this plan
changes that. The final task produces a **cutover proposal**, not a cutover: v1 is not deleted and
the flag default is not flipped without the product owner's explicit decision.

## Global Constraints

Every constraint in the foundation plan applies unchanged. In addition:

- **`clearLocalState()` is not a cache clear.** It deletes the stored session and signs the user out.
  "Clear saved data on this device" must call `clearCachedMetadata()`. Wiring the wrong one would
  silently sign people out of their own app.
- A destructive action needs confirmation before it runs.
- Every primary screen must work at 360×800 with font scale 2.0. That combination is the hardest
  case and is the one the Galaxy F22 will be tested at.
- No screen may scroll horizontally. Wide content scrolls inside its own container.
- Do not flip `EXPO_PUBLIC_MOBILE_DESIGN_VERSION`'s default and do not delete `src/native/`.

---

## Task 1: Wire the remaining Settings actions

The More plan deliberately left `onClearCache`, `onOpenPrivacy` and `onOpenSupport` inert and stated
that Settings must not ship until they work. This closes that.

**Files:**

- Create: `apps/mobile/src/redesign-v2/more/PrivacyScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/more/clearCache.ts`
- Modify: `apps/mobile/src/redesign-v2/more/MoreNavigator.tsx`
- Test: `apps/mobile/src/redesign-v2/more/clearCache.contract.test.mjs`

**Interfaces:**

- Produces:

```ts
export type ClearCacheOutcome = { status: 'cleared' | 'cancelled' | 'failed'; message: string };

export function clearCachedData(input: {
  sessions: { clearCachedMetadata: () => Promise<unknown> };
  confirm: () => Promise<boolean>;
}): Promise<ClearCacheOutcome>;
```

- [ ] **Step 1: Write failing test**

```js
// apps/mobile/src/redesign-v2/more/clearCache.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { clearCachedData } = loadServiceModule('../redesign-v2/more/clearCache.ts');

function createSessions() {
  const calls = [];
  return {
    calls,
    clearCachedMetadata: async () => {
      calls.push('clearCachedMetadata');
    },
    clearLocalState: async () => {
      calls.push('clearLocalState');
    },
  };
}

test('clearing saved data clears the cache and never the session', async () => {
  const sessions = createSessions();
  const outcome = await clearCachedData({ sessions, confirm: async () => true });
  assert.equal(outcome.status, 'cleared');
  assert.deepEqual(sessions.calls, ['clearCachedMetadata']);
  // Signing the user out here would be a data-loss bug, not a cache clear.
  assert.equal(sessions.calls.includes('clearLocalState'), false);
});

test('declining the confirmation clears nothing', async () => {
  const sessions = createSessions();
  const outcome = await clearCachedData({ sessions, confirm: async () => false });
  assert.equal(outcome.status, 'cancelled');
  assert.deepEqual(sessions.calls, []);
});

test('a failure is reported without leaking the underlying error', async () => {
  const outcome = await clearCachedData({
    sessions: {
      clearCachedMetadata: async () => {
        throw new Error('ENOENT: secure store path /data/user/0/veyviz missing');
      },
    },
    confirm: async () => true,
  });
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.message.includes('ENOENT'), false);
  assert.equal(outcome.message.includes('/data/'), false);
});

test('the confirmation says the user stays signed in', async () => {
  const sessions = createSessions();
  const outcome = await clearCachedData({ sessions, confirm: async () => true });
  assert.match(outcome.message, /signed in/i);
});
```

- [ ] **Step 2: Run test and verify it fails**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/clearCache.contract.test.mjs`
  Expected: FAIL — module does not exist.

- [ ] **Step 3: Write the implementation**

```ts
// apps/mobile/src/redesign-v2/more/clearCache.ts
export type ClearCacheOutcome = { status: 'cleared' | 'cancelled' | 'failed'; message: string };

// clearLocalState() deletes the stored session and signs the user out. That is not
// what "clear saved data" means to an owner, so only the metadata cache is cleared.
export async function clearCachedData(input: {
  sessions: { clearCachedMetadata: () => Promise<unknown> };
  confirm: () => Promise<boolean>;
}): Promise<ClearCacheOutcome> {
  if (!(await input.confirm())) {
    return { status: 'cancelled', message: 'Nothing was cleared.' };
  }

  try {
    await input.sessions.clearCachedMetadata();
    return {
      status: 'cleared',
      message: 'Saved information was cleared. You are still signed in.',
    };
  } catch {
    // The underlying error can name storage paths, so it is never surfaced.
    return { status: 'failed', message: 'We could not clear the saved information.' };
  }
}
```

- [ ] **Step 4: Write `PrivacyScreen.tsx`**

```tsx
// apps/mobile/src/redesign-v2/more/PrivacyScreen.tsx
import React from 'react';
import { ScrollView, Text } from 'react-native';

import { AppShell, SectionHeader } from '../design-system/components';
import { useTheme } from '../design-system/theme';

const PARAGRAPHS = [
  'Veyviz shows you live video, alerts and recordings from the places you are responsible for.',
  'Your password is never stored on this device. If you turn on fingerprint unlock, only the key needed to resume your session is kept, and your device protects it.',
  'Your fingerprint never leaves this device and is never sent to Veyviz.',
  'Video and pictures are fetched only when you open them, are kept privately on this device for a short time, and are removed when you leave the screen.',
];

// AppShell reads sites and the account action from useServices() after R6, and every
// pushed screen supplies onBack after R7.
export function PrivacyScreen({ onBack }: { onBack: () => void }) {
  const theme = useTheme();
  return (
    <AppShell title="Privacy" onBack={onBack}>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.sm }}>
        <SectionHeader title="How Veyviz handles your information" />
        {PARAGRAPHS.map((paragraph) => (
          <Text
            key={paragraph}
            style={{
              color: theme.color.text2,
              fontSize: theme.fontSize.body,
              lineHeight: theme.lineHeight.body,
            }}
          >
            {paragraph}
          </Text>
        ))}
      </ScrollView>
    </AppShell>
  );
}
```

- [ ] **Step 5: Wire all three into `MoreNavigator`**

  Add a `Privacy` screen to the stack rendering `PrivacyScreen`. Replace the three inert callbacks:

```tsx
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);

  // ...inside the Settings screen element:
  onClearCache={() => {
    void clearCachedData({
      sessions,
      confirm: () =>
        new Promise<boolean>((resolve) => {
          Alert.alert(
            'Clear saved information?',
            'This removes information saved on this device to make the app faster. You will stay signed in.',
            [
              { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Clear', style: 'destructive', onPress: () => resolve(true) },
            ],
          );
        }),
    }).then((outcome) => setCacheMessage(outcome.message));
  }}
  onOpenPrivacy={() => navigation.navigate('Privacy')}
  onOpenSupport={() => navigation.navigate('Help')}
```

`MoreNavigator` reads `sessions` from `useServices()` — it is already a member of `Services`
(R6 Step 1). **No prop is added**, and neither `AppTabs.tsx` nor `RedesignV2App.tsx` is touched;
both are off-limits after R6. Pass `cacheMessage` into `SettingsScreen` and render it beneath the
Clear row so the outcome is visible.

Also wire `onCopyReference` on `HelpScreen` to `expo-clipboard`'s `setStringAsync`. Add the
dependency with the Expo installer, per R8 Step 1:

```bash
cd apps/mobile && npx expo install expo-clipboard
```

Use `npx expo install`, not `pnpm add`. The Expo installer pins the `expo-clipboard` version
that matches the installed SDK 54; `pnpm add` resolves to latest and can pull a native module
built against a different SDK, which fails at runtime rather than at install time. This is the
only dependency this plan adds.

- [ ] **Step 6: Run tests and verify they pass**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/clearCache.contract.test.mjs && pnpm run test:all`
  Expected: PASS.

- [ ] **Step 7: Commit**

  `package.json` is staged here **only** because Step 5 added the `expo-clipboard` dependency.
  It is not test registration: contract tests are discovered by glob (R0 Step 3) and need no
  manifest entry. Stage the lockfile too if `npx expo install` changed it.

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/package.json
git commit -m "feat(mobile): wire clear saved data, privacy and support in v2 settings"
```

---

## Task 2: Responsive and font-scale harness

Proves the layout survives every required combination without a device.

**Files:**

- Create: `apps/mobile/tests/render/v2/responsive.render.test.tsx`

**Interfaces:**

- Consumes: every primary v2 screen.

- [ ] **Step 1: Write the harness**

```tsx
// apps/mobile/tests/render/v2/responsive.render.test.tsx
import React from 'react';
import { PixelRatio, useWindowDimensions } from 'react-native';
import { render } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { PortfolioHomeScreen } from '../../../src/redesign-v2/home/PortfolioHomeScreen';
import { AlertsListScreen } from '../../../src/redesign-v2/alerts/AlertsListScreen';
import { EMPTY_ALERT_FILTERS } from '../../../src/redesign-v2/alerts/alertFilters';
import { InsightsHomeScreen } from '../../../src/redesign-v2/insights/InsightsHomeScreen';
import { MoreHubScreen } from '../../../src/redesign-v2/more/MoreHubScreen';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions');

const SIZES = [
  { name: 'Galaxy F22 class', width: 360, height: 800 },
  { name: 'modern Android phone', width: 393, height: 873 },
  { name: 'tablet', width: 800, height: 1280 },
];

const FONT_SCALES = [1.0, 1.3, 1.5, 2.0];

const homeModel = {
  summary: '1 thing needs your attention.',
  attention: [
    {
      id: 'a1',
      kind: 'urgent-alert' as const,
      title: 'Perimeter breach',
      detail: 'Main Gate \u00B7 Warehouse',
      occurredAt: null,
      severityRank: 0,
      target: { screen: 'AlertDetail' as const, alertId: 'a1' },
    },
  ],
  camerasOnline: 18,
  camerasTotal: 21,
  openAlerts: 2,
  sitesNeedingAttention: 1,
  sites: [
    {
      id: 's1',
      name: 'Warehouse',
      camerasOnline: 12,
      camerasTotal: 14,
      openAlerts: 2,
      tone: 'danger' as const,
    },
  ],
  favourites: [],
};

const counts = { critical: 2, high: null, medium: 0, low: null, info: null, unknown: null };

// After R6 the shell reads sites and the account action from ServicesContext, and
// MoreHubScreen calls useServices() itself. Without this provider every one of the 48
// tests throws "useServices must be used within ServicesProvider".
const stubServices = {
  sites: [{ id: 'site-1', name: 'Warehouse' }],
  onOpenAccount: jest.fn(),
};

function wrap(node: React.ReactElement) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={stubServices as never}>
        <CapabilityProvider
          granted={[
            'live',
            'recordings',
            'analytics',
            'lnpr',
            'watchlist',
            'notifications',
            'reports',
          ]}
        >
          <ScopeProvider>
            <NavigationContainer>{node}</NavigationContainer>
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

// No entry passes sites or onOpenAccount: R6 Step 3 struck both props from every screen
// in all five plans. AppShell takes neither, and passing them would not compile.
const SCREENS: Array<{ name: string; render: () => React.ReactElement }> = [
  {
    name: 'Portfolio Home',
    render: () => (
      <PortfolioHomeScreen
        greeting="Good evening"
        onOpenAttention={jest.fn()}
        onOpenInsights={jest.fn()}
        onOpenSite={jest.fn()}
        onRetry={jest.fn()}
        state={{ status: 'ready', data: homeModel, error: null, truncated: null }}
      />
    ),
  },
  {
    name: 'Alerts',
    render: () => (
      <AlertsListScreen
        counts={counts}
        filters={EMPTY_ALERT_FILTERS}
        onChangeFilters={jest.fn()}
        onOpenAlert={jest.fn()}
        onRetry={jest.fn()}
        state={{ status: 'empty', data: [], error: null, truncated: null }}
      />
    ),
  },
  {
    name: 'Insights',
    render: () => (
      <InsightsHomeScreen
        onChangeWindow={jest.fn()}
        onOpenVehicles={jest.fn()}
        onOpenWatchlist={jest.fn()}
        onRetry={jest.fn()}
        state={{ status: 'empty', data: [], error: null, truncated: null }}
        window="7d"
      />
    ),
  },
  {
    name: 'More',
    render: () => <MoreHubScreen onOpen={jest.fn()} />,
  },
];

describe('v2 responsive and font scaling', () => {
  for (const size of SIZES) {
    for (const fontScale of FONT_SCALES) {
      for (const screen of SCREENS) {
        it(`renders ${screen.name} at ${size.width}x${size.height} scale ${fontScale}`, () => {
          (useWindowDimensions as jest.Mock).mockReturnValue({
            width: size.width,
            height: size.height,
            scale: 2,
            fontScale,
          });
          jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(fontScale);

          // The assertion is that rendering completes without throwing and produces
          // content. Overlap and clipping are judged on device in Task 3.
          const view = wrap(screen.render());
          expect(view.toJSON()).toBeTruthy();
        });
      }
    }
  }
});
```

- [ ] **Step 2: Run the harness and fix what it breaks**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/responsive.render.test.tsx`
  Expected: 48 tests pass (3 sizes × 4 scales × 4 screens).

  Any screen that throws at 360 width or scale 2.0 is a real layout defect. Fix it in the offending
  screen — typically by allowing text to wrap, replacing a fixed width with a flex, or moving a row
  to a column below a breakpoint. Do not fix it by shrinking the font, which would break the type
  scale, or by clipping with `numberOfLines` on content the user needs to read.

- [ ] **Step 3: Commit**

```bash
git add apps/mobile/tests/render/v2/ apps/mobile/src/redesign-v2/
git commit -m "test(mobile): render every v2 primary screen at each size and font scale"
```

---

## Task 3: On-device responsive and accessibility sweep

The harness proves nothing throws. Only a device proves nothing overlaps.

- [ ] **Step 1: Sweep each width**

```bash
cd apps/mobile
EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 pnpm run android
```

On the Galaxy F22 (360 dp class), walk every primary screen and every sheet. Confirm no text
overlaps, no action is clipped or pushed off screen, and nothing scrolls horizontally. Repeat on a
393 dp device or emulator, and on an 800 dp tablet emulator, confirming the Live grid moves from
two columns to three.

- [ ] **Step 2: Sweep each font scale**

  In Android Settings, set display size and font size to each of 1.0, 1.3, 1.5 and 2.0. At each,
  re-walk Portfolio Home, Alerts list, Alert detail, Live grid, Insights and Settings. Confirm no
  overlap and no clipped action. 360 dp at scale 2.0 is the hardest case; treat any failure there as
  a defect, not an acceptable limit.

- [ ] **Step 3: TalkBack sweep**

  Enable TalkBack. On every primary screen confirm: every icon announces a meaningful name; status
  is spoken as text and not conveyed only by colour; unread notifications announce as unread;
  switches announce their state; the reading order follows the visual order; and no control
  announces as an unlabelled button.

- [ ] **Step 4: Hardware Back sweep**

  On every stack, confirm hardware Back returns to the previous screen and never leaves the app
  unexpectedly. Confirm it closes each bottom sheet rather than navigating behind it. Confirm it
  exits fullscreen live and releases the session.

- [ ] **Step 5: Reduced-motion check**

  Enable Remove animations in Android accessibility settings and confirm the app remains usable, with
  transitions respecting the setting via `resolveDuration`.

- [ ] **Step 6: Light and dark contrast check**

  Switch the device between light and dark. Confirm both themes are legible, body text meets AA
  against its surface, and no text sits on live video without a contrast scrim.

- [ ] **Step 7: Record every defect found**

  Record each failure as a task in `context/CURRENT_TASK.md` with the screen, size, scale and what
  broke. Fix them before proceeding, then re-run the affected sweep.

- [ ] **Step 8: Commit**

```bash
git add apps/mobile/src/redesign-v2/ context/CURRENT_TASK.md
git commit -m "fix(mobile): resolve v2 responsive and accessibility defects found on device"
```

---

## Task 4: Screenshots

The brief requires screenshots at three widths for all primary screens.

- [ ] **Step 1: Capture at each width**

  With the app running against a tenant that has real data, capture every primary screen at
  360×800, 393×873 and 800×1280:

  Splash · Account discovery · Password login · Fingerprint enrollment · Fingerprint unlock ·
  Portfolio Home · Site overview · Attention centre · Live grid · Fullscreen live · Camera detail ·
  Alerts list · Alert detail · Evidence viewer · Insights home · Watchlist activity ·
  Vehicle activity · Vehicle visit detail · More hub · Recordings · Recording player ·
  Notifications · Reports · Settings · Help.

- [ ] **Step 2: Store them**

  Save under `docs/mobile-design-v2/screenshots/<width>/<screen>.png`.

  **Before committing, check every screenshot for real customer data.** These images will live in
  git history. Blur or re-capture against a demo tenant anything showing real plates, faces,
  personal names, or site addresses.

- [ ] **Step 3: Commit**

```bash
git add docs/mobile-design-v2/screenshots/
git commit -m "docs(mobile): add v2 screenshots at 360, 393 and 800 widths"
```

---

## Task 5: Design documentation

The brief requires seven documents. Five already exist in the Claude Design project and must be
brought into the repository; two do not exist anywhere yet.

- [ ] **Step 1: Import the five existing documents**

  Copy from the Claude Design project `Veyviz Mobile v2 Redesign` into `docs/mobile-design-v2/`:
  `PRODUCT_CONTEXT.md`, `INFORMATION_ARCHITECTURE.md`, `DESIGN_SYSTEM.md`, `SCREEN_INVENTORY.md`,
  `BIOMETRIC_FLOW.md`.

  Then correct them where the build deviated, so the documentation describes what was actually
  built rather than what was originally imagined:
  - `INFORMATION_ARCHITECTURE.md` — the scope hierarchy has no Region layer, and Portfolio Home is
    scoped to one tenant. Replace the business-cards description with site cards.
  - `SCREEN_INVENTORY.md` — mark recording export and send-a-report as not built, with reasons.
  - Both — state that watchlist activity is a people-match feed with no person registry.

- [ ] **Step 2: Write `ACCESSIBILITY_CHECKLIST.md`**

  Record, as a checklist with the result of each Task 3 sweep: tap target floor, icon labelling,
  status conveyed by icon and text as well as colour, font scale 1.0–2.0 results per screen,
  screen-reader order, reduced motion, contrast in both themes, and hardware Back behaviour.

- [ ] **Step 3: Write `DESIGN_REVIEW.md`**

  A frank assessment against the brief's quality gates in spec §12, stating for each gate whether it
  passed, and naming what did not. Include the three documented missing contracts, the two
  deliberate omissions from the More plan, and the H.265 verdict from the Live plan.

  Write what is actually true. A review that claims every gate passed is worth nothing.

- [ ] **Step 4: Commit**

```bash
git add docs/mobile-design-v2/
git commit -m "docs(mobile): add v2 design documentation and honest design review"
```

---

## Task 6: Full verification pass

- [ ] **Step 1: Run everything**

```bash
cd apps/mobile && pnpm run test:all
```

Expected: PASS, including every pre-existing v1 contract and render test.

- [ ] **Step 2: Confirm v1 is untouched**

  There is no `main` branch in this repository — the default is
  `origin/codex/product-readiness-integration`. Rather than depend on either, tag the point
  implementation began. If the tag was not created before the foundation plan's first commit, create
  it now against the last documentation-only commit:

```bash
git tag veyviz-v2-baseline <sha-of-last-docs-only-commit>   # only if the tag does not exist
git diff --stat veyviz-v2-baseline -- \
  apps/mobile/src/native apps/mobile/src/services apps/mobile/src/stitch
```

Expected: no changes. `App.tsx`, `package.json`, `src/env.d.ts`, `tools/`, `jest.config.cjs`, `jest.setup.ts`,
`index.js` and `babel.config.js` are the only files outside `redesign-v2/` that this work was
allowed to modify. The last four are required by R8 Steps 3, 5 and 6 — the `@react-navigation`
transform whitelist and the gesture-handler wiring. Do **not** revert them as boundary
violations; five render suites depend on them.

The repo-root **`pnpm-lock.yaml` is also expected to have changed**, and is not a violation. Every
dependency this programme adds goes in through `npx expo install`, which writes the lockfile by
design; reverting it would leave the manifest and the installed tree disagreeing. Confirm the
change is confined to the packages the plans actually add — `@react-navigation/native`,
`@react-navigation/bottom-tabs`, `@react-navigation/native-stack`, `react-native-screens`,
`react-native-gesture-handler`, `expo-local-authentication` and `expo-clipboard`, plus their
transitive dependencies — and nothing else:

```bash
git diff veyviz-v2-baseline -- pnpm-lock.yaml | grep '^-' | grep -v '^---'
```

Expected: no removals. A lockfile that only grows has added packages without changing any existing
resolution, which is what we want. Removals mean an install re-resolved something the rest of the
monorepo depends on, and that must be investigated before release.

- [ ] **Step 3: Confirm nothing outside the boundary moved**

  `services/mobile-experience/src/` is an **authorised exception** and must not be reverted. The
  watchlist alert contract plan (`docs/superpowers/plans/2026-07-27-veyviz-mobile-v2-watchlist-contract.md`,
  lines 9-12) was signed off by the product owner on 2026-07-27, after the alternative was cutting
  the Watchlist Activity screen entirely, and landed as commit `a6403641`. Everything built on top
  of it depends on those two fields. Exclude it from the sweep:

```bash
git diff --stat veyviz-v2-baseline -- apps/web libs deploy $(ls -d services/* | grep -v mobile-experience)
```

Expected: empty. Any output here is a boundary violation and must be reverted before proceeding.

Then confirm the exception itself is exactly what was authorised, and nothing more:

```bash
git diff --stat veyviz-v2-baseline -- services/mobile-experience
```

Expected: changes only under `services/mobile-experience/src/` in `contracts.ts`, `projection.ts`
and `contracts.spec.ts`. Anything else under `services/mobile-experience/` is a violation.

**Known issue, do not fix here.** Those three files are committed with `--no-verify`, because
`services/mobile-experience/tsconfig.json` is absent from the eslint project list in
`.eslintrc.cjs`. Every file in that package therefore fails `parserOptions.project` parsing
regardless of its content. The gap predates this work. Do **not** close it by editing
`.eslintrc.cjs`: widening lint coverage to a package that has never been linted is out of scope
and would fail CI on pre-existing violations elsewhere in the package. Record it as a known issue
in `DESIGN_REVIEW.md` (Task 5 Step 3) instead.

- [ ] **Step 4: Confirm the flag still defaults to v1**

```bash
cd apps/mobile && pnpm run android
```

Expected: the v1 application launches, unchanged.

- [ ] **Step 5: Confirm the token guard passes**

```bash
cd apps/mobile && node tools/checkV2Tokens.mjs
```

Expected: exit 0, proving no raw colour crept into any v2 screen.

- [ ] **Step 6: Commit any fixes**

```bash
git add -A apps/mobile
git commit -m "chore(mobile): complete v2 verification pass"
```

---

## Task 7: Cutover proposal

v1 is not deleted here and the flag default is not flipped. Both are the product owner's call.

- [ ] **Step 1: Write the proposal**

  Create `docs/mobile-design-v2/CUTOVER_PROPOSAL.md` stating:
  - **What v2 does that v1 does not** — the five-tab portfolio IA, light theme, fingerprint unlock,
    and substream-only grid that removes up to six WebRTC peers and six transcode leases per viewer.
  - **What v1 does that v2 does not** — recording export, and anything else the parity check in
    Step 2 finds.
  - **What is not built at all**, with reasons: Region layer, send-a-report, watchlist person
    registry.
  - **Evidence**: the device verification results from every plan, the accessibility checklist, and
    the design review.
  - **Recommended sequence**: keep the default at v1; enable v2 for named internal testers by
    flag; run two-tenant live UAT on `kgf-studio` and `pukalakkatt-builders`; only then propose
    flipping the default; delete `src/native/` only after the default has held.
  - **Explicitly**: this does not change the `NO_GO` release status, and deployment and distribution
    remain blocked by the existing gates — immutable production images, default-off rollout proof,
    two-tenant live UAT, credentialed Galaxy F22 workflows, iOS and store readiness, push, canary and
    rollback.

- [ ] **Step 2: Run the parity check**

  Walk v1 and v2 side by side on the same tenant. List every v1 capability with no v2 equivalent.
  Add each to the proposal. Do not omit anything because it seems minor — the product owner decides
  what matters, not the implementer.

- [ ] **Step 3: Commit**

```bash
git add docs/mobile-design-v2/CUTOVER_PROPOSAL.md
git commit -m "docs(mobile): propose v2 cutover sequence for product owner decision"
```

- [ ] **Step 4: Hand over**

  Report to the product owner: what was built, what was verified on device, what is missing and why,
  and the recommended sequence. Ask for a decision on enabling v2 for internal testers. Do not
  proceed past that point without it.

---

## Definition of done

- Every task in every v2 plan is complete and its tests pass.
- `pnpm --filter @veyviz/mobile run test:all` passes, including all pre-existing v1 tests.
- No file outside `apps/mobile/src/redesign-v2/`, `apps/mobile/App.tsx`,
  `apps/mobile/package.json`, `apps/mobile/src/env.d.ts`, `apps/mobile/tools/`,
  `apps/mobile/tests/render/v2/`, `apps/mobile/jest.config.cjs`, `apps/mobile/jest.setup.ts`,
  `apps/mobile/index.js`, `apps/mobile/babel.config.js`, the repo-root `pnpm-lock.yaml` and
  `services/mobile-experience/src/` has been modified. The four `apps/mobile` config files are
  required by R8 — the `@react-navigation` transform whitelist and gesture-handler wiring — the
  lockfile is written by `npx expo install` and contains additions only, and
  `services/mobile-experience/src/` is the watchlist alert contract exception authorised on
  2026-07-27 and landed as `a6403641`. None of them are boundary violations.
- The eslint gap on `services/mobile-experience` (no `tsconfig.json` in the `.eslintrc.cjs` project
  list, so its files are committed with `--no-verify`) is recorded as a known issue in
  `DESIGN_REVIEW.md` and left unfixed.
- Every primary screen works at 360×800 and font scale 2.0.
- The accessibility checklist and design review are written and honest.
- The cutover proposal is with the product owner, and v1 still runs by default.
