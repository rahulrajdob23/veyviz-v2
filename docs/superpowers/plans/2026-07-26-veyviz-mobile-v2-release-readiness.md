# Veyviz Mobile v2 — Release Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development` (recommended)
> or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`)
> syntax for tracking.

**Goal:** Close the gaps that stop v2 being shown to a customer — wire the remaining Settings
actions, prove the layout survives every required screen size and font scale, prove accessibility and
hardware Back, capture screenshots, write the design documentation the brief requires, and put a
cutover proposal in front of the product owner.

**Architecture:** Mostly verification rather than new surface. The only new code is the Settings
**General** group the design has and the build does not, a privacy screen, and a small responsive
test harness that renders every primary screen at each required width and font scale.

**Tech Stack:** React Native 0.81.5, Expo 54, `jest-expo`, `expo-clipboard`.

**Design source of truth:** `docs/design/mobile-v2/Veyviz Mobile v2.dc.html` (Settings overlay,
lines 954-996; More tab, 457-494; tab bar, 1315) and the ten screenshots in
`docs/design/mobile-v2/screenshots/`. Build and verify from the markup and the screenshots.
**Do not** build from `docs/superpowers/specs/2026-07-27-veyviz-mobile-v2-design-copy.md` — it is
strings only, and every plan in this set was written from it. That is exactly how a whole wrong tab
bar shipped with every test green (`docs/design/mobile-v2/CONFORMANCE-GAPS.md`, opening note).

**Source spec:** `docs/superpowers/specs/2026-07-26-veyviz-mobile-v2-native-design.md`
**Depends on:** every preceding plan. This one runs last.

## Release posture

The repository release status is **`NO_GO`** for deployment and distribution. Nothing in this plan
changes that. The final task produces a **cutover proposal**, not a cutover: v1 is not deleted and
the flag default is not flipped without the product owner's explicit decision.

## Global Constraints

Every constraint in the foundation plan applies unchanged. In addition:

- **`clearLocalState()` is not a cache clear.** It deletes the stored session and signs the user out
  (`apps/mobile/src/services/mobileSessionRuntime.ts`, used at
  `apps/mobile/src/redesign-v2/auth/useAuthController.ts:134`). "Clear private cache" must never
  reach it. Wiring the wrong one would silently sign people out of their own app.
- **The tab bar is Home, Live, Alerts, Plates, More — fixed.** Defined once at
  `Veyviz Mobile v2.dc.html:1315`; implemented at
  `apps/mobile/src/redesign-v2/navigation/routes.ts:38-44`. Insights is **not** a tab: it is a
  top-bar button opening one app-wide overlay
  (`apps/mobile/src/redesign-v2/insights/InsightsOverlay.tsx`, mounted once in
  `navigation/AppTabs.tsx:35`). No verification step, screenshot list or document in this plan may
  name an "Insights tab".
- A destructive action needs confirmation before it runs.
- Every primary screen must work at 360×800 with font scale 2.0. That combination is the hardest
  case and is the one the Galaxy F22 will be tested at.
- No screen may scroll horizontally. Wide content scrolls inside its own container.
- Do not flip `EXPO_PUBLIC_MOBILE_DESIGN_VERSION`'s default and do not delete `src/native/`.

---

## Task 1: Build the Settings **General** group the design has

**Corrected 2026-07-27.** The original premise — "the More plan left `onClearCache`,
`onOpenPrivacy` and `onOpenSupport` inert" — is false. Those props do not exist anywhere in
`apps/mobile/src/redesign-v2/`. `SettingsScreen.tsx` takes **no props at all**; it reads
`useServices()` itself. What is actually missing is larger: the design's Settings overlay
(`Veyviz Mobile v2.dc.html:954-996`) has three groups and the build has two.

| Design (lines 961-992)                                  | Build (`more/SettingsScreen.tsx`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Appearance → Theme, "{{themeLabel}} mode" (line 965)    | Present (106-112) — the row exists and `themeToggleLabel` matches the prototype's own `themeLabel` (both name the mode you switch **to**, `dc.html:1374`), but the design right-aligns the value in the accent colour while `SettingRow`'s `detail` renders it as a grey caption _under_ the label (`more/components/SettingRow.tsx:51-58`). Cosmetic; record it, do not block on it.                                                                                                                                                                                               |
| Security → Fingerprint unlock (971)                     | Present (117-124) — **matches, including the subtitle.** `detail="Password stays your backup"` is already there (`SettingsScreen.tsx:118`). _(An earlier draft of this plan called it missing. It is not. Do not "fix" it.)_                                                                                                                                                                                                                                                                                                                                                        |
| Security → Require unlock after (977-983)               | Present (125-174) — **matches.** The chips are drawn _unconditionally_ whether or not fingerprint unlock is on (see the comment at `SettingsScreen.tsx:125-128`, citing prototype 977-982), as one `flexDirection: 'row'` strip of `UNLOCK_DELAY_OPTIONS` Pressables (138-172), not stacked radio rows. _(An earlier draft claimed two departures here. Both were fiction.)_ The only live risk is Task 3's: four chips in one row at font scale 2.0 on a 360 dp screen — `numberOfLines={1}` at line 160 means they truncate rather than wrap, so verify the labels stay readable. |
| General → Notification preferences (987)                | **Missing** — no row, and no screen behind it (see Open decisions)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| General → Clear private cache · `48 MB` (988)           | **Missing** — row and behaviour both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| General → Privacy & data (989)                          | **Missing** — row and screen both                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| General → Help & support (990)                          | **Row missing; the screen already exists.** `more/HelpScreen.tsx` is built and registered as `Help` (`MoreNavigator.tsx:75`, `routes.ts:76`). Task 1 adds the Settings row and points it at that route. **Do not create a second help screen.**                                                                                                                                                                                                                                                                                                                                     |
| Footer "Veyviz Mobile v2 · 2.0.0 (preview build)" (992) | **Present but versionless.** `APP_BUILD_LABEL` renders at `SettingsScreen.tsx:187`. Its value is `'Veyviz Mobile v2 · preview'` (`settingsModel.ts:19`) — the `2.0.0` is what is actually missing.                                                                                                                                                                                                                                                                                                                                                                                  |
| _(no Sign out — it lives on the More hub, line 475)_    | **Matches.** Sign out is on the More hub (`MoreHubScreen.tsx:152-171`) and deliberately absent from Settings (`SettingsScreen.tsx:177-179`). _(An earlier draft claimed it was in Settings. It is not.)_                                                                                                                                                                                                                                                                                                                                                                            |

**What each General row is for.** An owner asks four questions of a settings screen, and each row
answers exactly one: _"which of these will buzz my phone at 2am?"_ (Notification preferences),
_"how much of my property's footage is sitting on this handset?"_ and _"get it off"_ (Clear private
cache — the size is the whole point of the row; without it the row answers nothing and is a button
with no question behind it), _"what does Veyviz keep about me?"_ (Privacy & data), _"who do I call
and what do I quote?"_ (Help & support). The version footer answers a support agent's first
question, not the owner's.

**There is no Sign out departure — verified 2026-07-28.** The design puts a full-width danger
button on the More hub (`dc.html:475`) and keeps Settings non-destructive, and that is exactly what
the build does: `MoreHubScreen.tsx:152-171`, with `SettingsScreen.tsx:177-179` carrying an explicit
comment saying a second copy in Settings is a second way to lose your session by accident. **Do not
move it, do not add one.**

**The two footers already share one string, and that string has no version in it.** The design
draws two: `Veyviz Mobile v2 · 2.0.0 (preview)` on the More hub (`dc.html:476`) and
`Veyviz Mobile v2 · 2.0.0 (preview build)` in Settings (`:992`). The build renders one constant,
`APP_BUILD_LABEL = 'Veyviz Mobile v2 · preview'` (`settingsModel.ts:19`), in both places
(`SettingsScreen.tsx:187`, `MoreHubScreen.tsx:182`). So drift is already prevented; the gap is that
the constant carries no version number. Task 1's footer work is one edit to `settingsModel.ts` —
interpolate `expo-constants` `expoConfig.version` into `APP_BUILD_LABEL` — and nothing in either
screen changes. The design's two different suffixes are a one-word inconsistency in the prototype,
not two contracts; keep the single constant.

**Files:**

- Create: `apps/mobile/src/redesign-v2/more/PrivacyScreen.tsx`
- Create: `apps/mobile/src/redesign-v2/more/clearCache.ts`
- Modify: `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx` (add the General group only — the
  footer already renders at line 187, and Appearance, Security and the absence of Sign out are
  already correct; do not touch them)
- Modify: `apps/mobile/src/redesign-v2/more/settingsModel.ts` (put the version into
  `APP_BUILD_LABEL`, line 19)
- Modify: `apps/mobile/src/redesign-v2/more/MoreNavigator.tsx` (register `Privacy`)
- Modify: `apps/mobile/src/redesign-v2/navigation/routes.ts` (`REGISTERED_ROUTES.More` += `Privacy`)
- Test: `apps/mobile/src/redesign-v2/more/clearCache.contract.test.mjs`

**Interfaces:**

- Produces:

```ts
export type ClearCacheOutcome = { status: 'cleared' | 'cancelled' | 'failed'; message: string };

// All three caches, not just the metadata one. See Step 3.
export function clearCachedData(input: {
  sessions: { clearCachedMetadata: () => Promise<unknown> };
  evidenceRuntime: { clear: () => Promise<unknown> | unknown };
  playbackRuntime: { clear: () => void };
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

function createRuntimes() {
  const calls = [];
  return {
    calls,
    sessions: {
      clearCachedMetadata: async () => void calls.push('clearCachedMetadata'),
      clearLocalState: async () => void calls.push('clearLocalState'),
    },
    evidenceRuntime: { clear: async () => void calls.push('evidence.clear') },
    playbackRuntime: { clear: () => void calls.push('playback.clear') },
  };
}

test('clearing the private cache clears video, stills and metadata - never the session', async () => {
  const r = createRuntimes();
  const outcome = await clearCachedData({ ...r, confirm: async () => true });
  assert.equal(outcome.status, 'cleared');
  // The row says "private cache". Video and stills ARE the private cache - they are
  // what the design's "48 MB" counts. Clearing only metadata would leave the footage
  // on the handset while telling the owner it was gone.
  assert.deepEqual(r.calls.sort(), ['clearCachedMetadata', 'evidence.clear', 'playback.clear']);
  assert.equal(r.calls.includes('clearLocalState'), false);
});

test('declining the confirmation clears nothing', async () => {
  const r = createRuntimes();
  const outcome = await clearCachedData({ ...r, confirm: async () => false });
  assert.equal(outcome.status, 'cancelled');
  assert.deepEqual(r.calls, []);
});

test('one runtime failing still clears the others, and reports failure', async () => {
  const r = createRuntimes();
  const outcome = await clearCachedData({
    ...r,
    sessions: {
      clearCachedMetadata: async () => {
        throw new Error('ENOENT: secure store path /data/user/0/veyviz missing');
      },
    },
    confirm: async () => true,
  });
  assert.equal(outcome.status, 'failed');
  // Footage still had to go, even though metadata failed.
  assert.deepEqual(r.calls.sort(), ['evidence.clear', 'playback.clear']);
  assert.equal(outcome.message.includes('ENOENT'), false);
  assert.equal(outcome.message.includes('/data/'), false);
});

test('the confirmation says the user stays signed in', async () => {
  const r = createRuntimes();
  const outcome = await clearCachedData({ ...r, confirm: async () => true });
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

// clearLocalState() deletes the stored session and signs the user out. That is not what
// "Clear private cache" means to an owner, so it is not called here.
//
// Three runtimes hold the private cache, all already on Services (state/ServicesContext.tsx
// lines 22-24 - line 25 is livePool, which holds no cache):
//   sessions.clearCachedMetadata()  - metadata cache + media handoffs (mobileSessionRuntime.ts:296)
//   evidenceRuntime.clear()         - deletes the private evidence directory under
//                                     FileSystem.cacheDirectory (mobileAlertEvidenceRuntime.ts:298)
//   playbackRuntime.clear()         - drops recording playback state (mobileRecordingPlaybackRuntime.ts:59)
// allSettled, not sequential await: footage must be deleted even if metadata errors.
export async function clearCachedData(input: {
  sessions: { clearCachedMetadata: () => Promise<unknown> };
  evidenceRuntime: { clear: () => Promise<unknown> | unknown };
  playbackRuntime: { clear: () => void };
  confirm: () => Promise<boolean>;
}): Promise<ClearCacheOutcome> {
  if (!(await input.confirm())) {
    return { status: 'cancelled', message: 'Nothing was cleared.' };
  }

  const results = await Promise.allSettled([
    input.sessions.clearCachedMetadata(),
    Promise.resolve(input.evidenceRuntime.clear()),
    Promise.resolve(input.playbackRuntime.clear()),
  ]);

  // The underlying errors name storage paths, so they are never surfaced.
  return results.some((r) => r.status === 'rejected')
    ? { status: 'failed', message: 'Some saved information could not be cleared.' }
    : {
        status: 'cleared',
        message: 'Saved video and information were cleared. You are still signed in.',
      };
}
```

- [ ] **Step 4: Write `PrivacyScreen.tsx`**

**Do not wrap it in `AppShell`.** `MoreNavigator` is a `createNativeStackNavigator` that already
draws a header for every screen (`MoreNavigator.tsx:42-48`, `options={{ title }}`). `HelpScreen`
and `SettingsScreen` are both bare `ScrollView`s for exactly that reason; an `AppShell` here would
render a second title bar under the first. No `onBack` prop either — the stack header supplies it.

```tsx
// apps/mobile/src/redesign-v2/more/PrivacyScreen.tsx
import React from 'react';
import { ScrollView, Text } from 'react-native';

import { SectionHeader } from '../design-system/components/SectionHeader';
import { useTheme } from '../design-system/theme';

const PARAGRAPHS = [
  'Veyviz shows you live video, alerts and recordings from the places you are responsible for.',
  'Your password is never stored on this device. If you turn on fingerprint unlock, only the key needed to resume your session is kept, and your device protects it.',
  'Your fingerprint never leaves this device and is never sent to Veyviz.',
  'Video and pictures are fetched only when you open them, are kept privately on this device for a short time, and are removed when you leave the screen.',
];

export function PrivacyScreen() {
  const theme = useTheme();
  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.sm }}
      style={{ backgroundColor: theme.color.bg }}
    >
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
  );
}
```

- [ ] **Step 5: Add the General group to `SettingsScreen` and register `Privacy`**

**`SettingsScreen` takes no props and must keep taking none.** It reads `useServices()` directly
(`SettingsScreen.tsx:26`), which already carries `sessions`, `evidenceRuntime` and
`playbackRuntime` (`state/ServicesContext.tsx:22-24`). Adding `onClearCache` / `onOpenPrivacy` /
`onOpenSupport` props would reverse a decision already taken in the code. Navigation comes from
the stack: type the screen `NativeStackScreenProps<MoreStackParamList, 'Settings'>` the way
`MoreHubScreen.tsx:23-27` already does, or call `useNavigation()`.

Insert the General group **after the Security group's closing `</View>` (`SettingsScreen.tsx:175`)
and before the footer `<Text>` (180-188)** — the design's order is Appearance, Security, General,
footer (`dc.html:960`, `966`, `985`, `992`). There is no Account group and no Sign out in this
screen to work around; an earlier draft of this plan invented both. The only thing below the new
group is the version footer.

```tsx
const services = useServices();
const [cacheMessage, setCacheMessage] = useState<string | null>(null);

const clear = () =>
  void clearCachedData({
    sessions: services.sessions,
    evidenceRuntime: services.evidenceRuntime,
    playbackRuntime: services.playbackRuntime,
    confirm: () =>
      new Promise<boolean>((resolve) => {
        Alert.alert(
          'Clear private cache?',
          'This removes video and information saved on this device to make the app faster. You will stay signed in.',
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Clear', style: 'destructive', onPress: () => resolve(true) },
          ],
        );
      }),
  }).then((outcome) => setCacheMessage(outcome.message));

// <SectionHeader title="General" /> then four SettingRows, in the design's order
// (Veyviz Mobile v2.dc.html lines 987-990 - Notification preferences 987, Clear
// private cache 988, Privacy & data 989, Help & support 990):
//   Notification preferences -> NOT navigate('Notifications'). That route is the
//                               received-notifications FEED, a different question.
//                               Blocked on Open decision 1 - see gap 2 below.
//   Clear private cache      -> clear()      detail={cacheMessage ?? cacheSizeLabel}
//   Privacy & data           -> navigation.navigate('Privacy')
//   Help & support           -> navigation.navigate('Help')    // route already exists
// Footer: already rendered at line 187 from APP_BUILD_LABEL. Do not add a second one.
// The version goes into that constant in settingsModel.ts:19, read from expo-constants'
// expoConfig.version - never hard-code "2.0.0". A version string that lies is worse
// than no version string, because support quotes it.
```

**Two honest gaps, both to be shipped visible rather than faked:**

1. **`cacheSizeLabel` has no source.** The design shows `48 MB`. Nothing in the app measures it:
   `ExpoAlertEvidenceRuntime` tracks `bytesWritten` per in-flight file
   (`mobileAlertEvidenceRuntime.ts:26-34`) but exposes no total, and the metadata cache exposes
   none either. Until a `bytesOnDisk()` accessor is added to the evidence runtime, render the row
   **without** a size rather than with a guessed one. See "Missing contracts".
2. **"Notification preferences" is not the Notifications screen.** `more/NotificationsScreen.tsx`
   is a _feed_ of received notifications (`useNotifications.ts` → `GET /api/mobile/v1/notifications`).
   The design's row is a _preferences editor_ over `notificationPrefs`. Point the row at a new
   `NotificationPreferencesScreen`, or leave the row out of this plan and hand it to the More plan.
   Do not point it at the feed — that would answer a different question from the one the row asks.

Then in `MoreNavigator.tsx`, register `Privacy: undefined` on `MoreStackParamList` and add
`<Stack.Screen component={PrivacyScreen} name="Privacy" options={{ title: 'Privacy & data' }} />`
unconditionally (no capability gate — every account has privacy). Add `'Privacy'` to
`REGISTERED_ROUTES.More` in `navigation/routes.ts:69-77`; that table is what `linking.ts` is
allowed to point at, so a screen absent from it can never be a notification destination.

Neither `AppTabs.tsx` nor `RedesignV2App.tsx` is touched.

**Optional, and only if a copy affordance is wanted on Help.** `HelpScreen` today takes no props
and renders the reference as text (`more/HelpScreen.tsx:8`, `more/supportReference.ts`). There is
no `onCopyReference` and `expo-clipboard` is **not** in `apps/mobile/package.json`. If it is added:

```bash
# NOT `npx expo install` - it breaks in this pnpm workspace (context/CURRENT_TASK.md).
# Use pnpm at the version bundledNativeModules.json records, and always pass the
# virtual store dir: there is no .npmrc recording it, and a plain install relocates
# the store into the worktree and reintroduces the Windows path-length failure.
cd apps/mobile
grep expo-clipboard node_modules/expo/bundledNativeModules.json   # take the pinned range
pnpm add expo-clipboard@<pinned> --virtual-store-dir E:/tmp/veyviz-mobile-brainstorm-pnpm-vstore
```

A new native module means a native rebuild and a fresh APK, not a Metro reload. Given that cost
against one copy button, the lazy call is to skip it: the reference is already selectable text.

- [ ] **Step 6: Run tests and verify they pass**

  Run: `cd apps/mobile && node --test src/redesign-v2/more/clearCache.contract.test.mjs && pnpm run test:all`
  Expected: PASS.

- [ ] **Step 7: Commit**

  `navigation/routes.ts` is staged because `REGISTERED_ROUTES.More` gained `Privacy`.
  `apps/mobile/package.json` is staged **only if** the optional `expo-clipboard` step was taken —
  it is not test registration, since contract tests are discovered by glob (R0 Step 3).

```bash
git add apps/mobile/src/redesign-v2/more/ apps/mobile/src/redesign-v2/navigation/routes.ts
git commit -m "feat(mobile): add the Settings General group the design specifies"
```

---

## Task 2: Responsive and font-scale harness

Proves the layout survives every required combination without a device. The three widths are the
design's own preview widths — `360`, `393`, `Tablet` — visible in the prototype chrome of every
screenshot in `docs/design/mobile-v2/screenshots/`.

**Files:**

- Create: `apps/mobile/tests/render/v2/responsive.render.test.tsx`

**Interfaces:**

- Consumes: every primary v2 screen.

> **Re-verified 2026-07-28. DO NOT copy props from the existing render tests — two of them are
> stale against the screens they mount.** The 2026-07-27 correction told workers the five suites
> in `apps/mobile/tests/render/v2/` were "green today, so their props are the real signatures".
> That is false, and it is where that correction's own two wrong signatures came from:
>
> - `alerts-list.render.test.tsx:55` passes `severityCounts={{...}}`. `AlertsListScreen` has no
>   such prop and requires six the fixture never supplies (`categoryChips`, `severityChips`,
>   `criticalCount`, `filterActive`, `onSelectCategory`, `onSelectSeverity`).
> - `portfolio-home.render.test.tsx:45` passes `onOpenAttentionCentre` and asserts on it at
>   `:173`. `PortfolioHomeScreen` destructures `onOpenAttention` and additionally requires
>   `hasUnreadNotifications`, `onOpenBusiness` and `onOpenNotifications`.
>
> Several `redesign-v2` screens are modified-uncommitted and have outrun their suites. **Read the
> screen's own destructured parameter list — that is the only authority.** Fixture _data_ may be
> copied; prop _names_ may not. Note also that every existing suite pins `ThemeProvider
scheme="dark"`, which this task explicitly must not do (see below).
>
> **The More hub has no fixture at all:**
> `more-components.render.test.tsx` renders only `NotificationRow`, `RecordingCard` and
> `SettingRow` (its imports, lines 5-7) — nothing in `apps/mobile/tests/` mounts `MoreHubScreen`
> or `MoreNavigator` at all. Build that entry by mounting `MoreNavigator` inside a
> `NavigationContainer`, which supplies the `navigation` prop and exercises the stack header the
> new `Privacy` screen depends on. What the original block got wrong, all of which would fail
> `tsc`:
>
> - `InsightsHomeScreen` takes `{ siteId, state, onRetry, onClose?, onReauthenticate? }` where
>   `state` is `ResourceState<MobileAnalyticsResponse>` — **not** `onChangeWindow` /
>   `onOpenVehicles` / `onOpenWatchlist` / `window` (`insights/InsightsHomeScreen.tsx:170-182`).
>   It is an overlay body, not a tab screen.
> - `AlertsListScreen` takes ten props — `{ state, categoryChips, severityChips, criticalCount,
filterActive, onSelectCategory, onSelectSeverity, onOpenAlert, onOpenFilter, onRetry }`
>   (`alerts/AlertsListScreen.tsx:33-58`) — **not** `counts` / `filters` / `onChangeFilters`, and
>   **not** `severityCounts` either, which an earlier correction of this plan invented. `state` is
>   `ResourceState<ProjectedAlert[]>`; `criticalCount` is `number | null`. Copy the object from
>   `tests/render/v2/alerts-list.render.test.tsx`.
> - `alerts/alertFilters` and `EMPTY_ALERT_FILTERS` **do not exist**. The alert filter sheet (D4)
>   is unbuilt; see `CONFORMANCE-GAPS.md`.
> - `PortfolioHomeScreen` takes `{ state, greeting, hasUnreadNotifications, onOpenAttention,
onOpenBusiness, onOpenNotifications, onOpenSite, onRetry }`
>   (`home/PortfolioHomeScreen.tsx:22-42`). The attention handler is `onOpenAttention`, taking an
>   `AttentionItem` — **not** `onOpenInsights`, and **not** `onOpenAttentionCentre`, which an
>   earlier correction of this plan invented. `HomeModel` fields are `summary`, `attention`,
>   `urgentCount`, `camerasOnline`, `camerasTotal`, `camerasPartial`, `openAlerts`,
>   `sitesNeedingAttention`, `sites`, `unavailable` (`home/homeProjection.ts:31-47`) — there is no
>   `favourites`.
> - `MoreHubScreen` takes `{ navigation }` typed
>   `NativeStackNavigationProp<MoreStackParamList, 'MoreHub'>` — **not** `onOpen`
>   (`more/MoreHubScreen.tsx:23-27`). Mount `MoreNavigator` inside a `NavigationContainer`
>   instead of the bare screen, or pass a stub navigation object.
> - The stub `stubServices` is too thin. `MoreHubScreen` reads `services.accountLabel` and
>   `services.workspaces`; `SettingsScreen` reads `services.biometric`. `Services` has 19 members
>   (`state/ServicesContext.tsx:19-39`) — cast a fuller stub `as never` as the existing suites do.
> - `ThemeProvider scheme="dark"` pins dark. The app now **defaults to light**
>   (`design-system/theme.ts`, `DEFAULT_SCHEME`); run each screen in **both** schemes, since the
>   light theme is what a customer actually sees.
> - The screen list omits **Live grid** and **Plates**, two of the five tabs. Add
>   `live/LiveGridScreen` and `insights/LnprListScreen`. 4 screens × 3 sizes × 4 scales = 48 was
>   the old arithmetic; 6 screens × 3 sizes × 4 scales × 2 schemes = 144.

- [ ] **Step 1: Write the harness**

```tsx
// apps/mobile/tests/render/v2/responsive.render.test.tsx
//
// SKELETON. Prop NAMES come from the screen's own destructured parameter list, NOT from
// the render tests in this folder - alerts-list and portfolio-home are stale and pass
// props their screens do not accept. Fixture DATA may be copied from those tests. See the
// note above Step 1. Do not invent props here, and do not trust a green-looking suite.
import React from 'react';
import { PixelRatio, useWindowDimensions } from 'react-native';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

jest.mock('react-native/Libraries/Utilities/useWindowDimensions');

// The design's own preview widths - the Light/Dark and 360/393/Tablet switches visible
// in every screenshot in docs/design/mobile-v2/screenshots/.
const SIZES = [
  { name: 'Galaxy F22 class', width: 360, height: 800 },
  { name: 'modern Android phone', width: 393, height: 873 },
  { name: 'tablet', width: 800, height: 1280 },
];
const FONT_SCALES = [1.0, 1.3, 1.5, 2.0];
const SCHEMES = ['light', 'dark'] as const; // light is the app default

const GRANTED = [
  'live',
  'recordings',
  'analytics',
  'lnpr',
  'watchlist',
  'notifications',
  'reports',
];

// Services has 20 members (state/ServicesContext.tsx:19-39). The screens here read
// accountLabel, workspaces, sites, biometric and onOpenAccount. Cast as never, exactly
// as the existing suites do, rather than constructing the whole runtime.
const services = {
  sites: [{ id: 'site-1', name: 'Warehouse' }],
  workspaces: [{ tenantId: 't1', displayLabel: 'Mehta Group' }],
  accountLabel: 'Mehta Group',
  biometric: { isEnabled: async () => false },
  onOpenAccount: jest.fn(),
  onSignOut: jest.fn(),
};

const wrap = (node: React.ReactElement, scheme: (typeof SCHEMES)[number]) =>
  render(
    <ThemeProvider scheme={scheme}>
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={GRANTED}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

// Six entries: one per tab, plus the Insights OVERLAY body (not a tab). Fill each
// render() by copying the props object out of the file named beside it.
const SCREENS: Array<{ name: string; render: () => React.ReactElement }> = [
  // Portfolio Home  <- tests/render/v2/portfolio-home.render.test.tsx
  // Live grid       <- tests/render/v2/live-grid.render.test.tsx
  // Alerts list     <- tests/render/v2/alerts-list.render.test.tsx
  // Plates list     <- tests/render/v2/lnpr.render.test.tsx
  // More hub        <- NO existing fixture. Mount MoreNavigator in a NavigationContainer;
  //                    more-components.render.test.tsx covers only the row components.
  // Insights body   <- tests/render/v2/insights-home.render.test.tsx ({ siteId, state, onRetry })
];

describe('v2 responsive and font scaling', () => {
  for (const size of SIZES) {
    for (const fontScale of FONT_SCALES) {
      for (const scheme of SCHEMES) {
        for (const screen of SCREENS) {
          it(`renders ${screen.name} at ${size.width}x${size.height} scale ${fontScale} ${scheme}`, () => {
            (useWindowDimensions as jest.Mock).mockReturnValue({
              width: size.width,
              height: size.height,
              scale: 2,
              fontScale,
            });
            jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(fontScale);

            // The assertion is that rendering completes without throwing and produces
            // content. Overlap and clipping are judged on device in Task 3.
            expect(wrap(screen.render(), scheme).toJSON()).toBeTruthy();
          });
        }
      }
    }
  }
});
```

- [ ] **Step 2: Run the harness and fix what it breaks**

  Run: `cd apps/mobile && pnpm run test:render -- tests/render/v2/responsive.render.test.tsx`
  Expected: 144 tests pass (3 sizes × 4 scales × 6 screens × 2 schemes).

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

`pnpm run android` will not build from this worktree — the repo path plus pnpm's virtual store
produces CMake paths of ~390 chars against a Windows limit of 260. Build from the short-path
workspace instead, per `context/CURRENT_TASK.md` ("How to run it"): sync to `E:/vz`,
`./gradlew assembleDebug`, `adb install -r`, then start Metro on a free port 8081 carrying **both**
`EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2` and `EXPO_PUBLIC_API_BASE_URL`. A stale bundler is why the
phone showed v1 with no network twice in one session.

On the Galaxy F22 (360 dp class), walk every primary screen and every sheet. Confirm no text
overlaps, no action is clipped or pushed off screen, and nothing scrolls horizontally. Repeat on a
393 dp device or emulator, and on an 800 dp tablet emulator, confirming the Live grid moves from
two columns to three.

- [ ] **Step 2: Sweep each font scale**

  In Android **Settings > Display**, set display size and font size to each of 1.0, 1.3, 1.5 and
  2.0. Do **not** use `adb shell settings put system font_scale` — Samsung One UI ignores it, which
  is why font scale 2.0 is listed as _not verified_ in `context/CURRENT_TASK.md`. At each scale,
  re-walk Portfolio Home, Alerts list, Alert detail, Live grid, **Plates list**, the **Insights
  overlay** (top-bar button, not a tab) and Settings. Confirm no overlap and no clipped action.
  360 dp at scale 2.0 is the hardest case; treat any failure there as a defect, not an acceptable
  limit.

  Read the screen text back with `uiautomator dump` before recording a pass. A screenshot can look
  right while the strings are wrong — that is how `cam-03` survived on the Alerts row.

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

  Switch the theme **in the app** — Settings > Appearance > Theme. The app no longer follows the
  phone: `useColorScheme()` was removed and `design-system/theme.ts` defaults to **light**, which
  is what the design's own `defaultTheme` prop declares (`Veyviz Mobile v2.dc.html:1071`).
  Confirm the choice survives a force-stop and relaunch, that both themes are legible, that body
  text meets AA against its surface, and that no text sits on live video without a contrast scrim.
  `node apps/mobile/tools/checkV2Contrast.mjs` is the automated half of this and already passes.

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
  Portfolio Home · Business overview · Site overview · Attention centre · Workspace switcher ·
  Live grid · Fullscreen live · Camera detail · Alerts list · Alert detail · Evidence viewer ·
  **Insights overlay** (opened from the top-bar button — it is not a tab) · Plates list ·
  Vehicle visit detail · More hub · Recordings · Recording player · Notifications · Reports ·
  Settings · Privacy & data · Help.

  Capture each in **both** themes, or state which theme was captured. Light is the default and is
  what a customer sees first.

- [ ] **Step 2: Store them**

  Save under `docs/design/mobile-v2/screenshots/device/<width>/<screen>.png`. `docs/mobile-design-v2/`
  does not exist and must not be created — the design package already lives at
  `docs/design/mobile-v2/`, and its `screenshots/` folder holds the ten _designer_ renders. Device
  captures go in a `device/` subfolder so the two are never confused: the designer renders are the
  target, the device captures are the evidence.

  **Before committing, check every screenshot for real customer data.** These images will live in
  git history. Blur or re-capture against a demo tenant anything showing real plates, faces,
  personal names, or site addresses.

- [ ] **Step 3: Commit**

```bash
git add docs/design/mobile-v2/screenshots/device/
git commit -m "docs(mobile): add v2 device screenshots at 360, 393 and 800 widths"
```

---

## Task 5: Design documentation

The brief requires seven documents. **Five are already in the repository** and two do not exist yet.

- [x] **Step 1: Import the five existing documents — DONE**

  All five landed with the design package at
  `docs/design/mobile-v2/docs/mobile-design-v2/`: `PRODUCT_CONTEXT.md`,
  `INFORMATION_ARCHITECTURE.md`, `DESIGN_SYSTEM.md`, `SCREEN_INVENTORY.md`, `BIOMETRIC_FLOW.md`.
  Nothing needs importing. Write the two new documents beside them, in that same folder.

- [ ] **Step 1b: Correct the five where the build deviated**

  So the documentation describes what was actually built rather than what was originally imagined:
  - `INFORMATION_ARCHITECTURE.md` — the scope hierarchy has no Region layer, and Portfolio Home is
    scoped to one tenant. Replace the business-cards description with site cards. **Also correct
    the tab bar if it names Insights**: the tabs are Home, Live, Alerts, Plates, More, and Insights
    is a top-bar overlay reachable from four of the five.
  - `SCREEN_INVENTORY.md` — mark recording export, send-a-report and the alert **filter sheet
    (D4)** as not built, with reasons. Mark the Insights entry as an overlay, not a tab.
  - Both — state that watchlist activity is a people-match feed with no person registry.

- [ ] **Step 2: Write `ACCESSIBILITY_CHECKLIST.md`**

  Record, as a checklist with the result of each Task 3 sweep: tap target floor, icon labelling,
  status conveyed by icon and text as well as colour, font scale 1.0–2.0 results per screen,
  screen-reader order, reduced motion, contrast in both themes, and hardware Back behaviour.

- [ ] **Step 3: Write `DESIGN_REVIEW.md`**

  A frank assessment against the brief's quality gates in spec §12, stating for each gate whether it
  passed, and naming what did not. Include the missing contracts listed at the end of this plan, the
  two deliberate omissions from the More plan, the H.265 verdict from the Live plan, and the four
  Settings fidelity departures recorded in Task 1's table (theme value placement, the missing
  "Password stays your backup" subtitle, "Require unlock after" hidden until fingerprint is on, and
  four stacked radio rows where the design has one segmented row).

  **It must also carry the conformance record.** `docs/design/mobile-v2/CONFORMANCE-GAPS.md` lists
  seven verified departures from the design; five are fixed and two are open (item 3, Material
  Icons instead of the design's own SVG paths — needs `react-native-svg`, a dependency add and a
  native rebuild; item 6, Portfolio Home versus its screenshot, six sub-items). Plus the unnumbered
  one found later: Alerts has no search field and no Filter icon, and the filter sheet (D4) is
  unbuilt. A design review that does not name these is not a review.

  State plainly what was **not** verified, rather than omitting it: font scale 2.0, TalkBack, and
  live video (needs a camera actually streaming) are all unproven as of 2026-07-27.

  Write what is actually true. A review that claims every gate passed is worth nothing.

- [ ] **Step 4: Commit**

```bash
git add docs/design/mobile-v2/docs/mobile-design-v2/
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
dependency this programme adds is installed with `pnpm` pinned to the version in
`node_modules/expo/bundledNativeModules.json` and `--virtual-store-dir E:/tmp/veyviz-mobile-brainstorm-pnpm-vstore`
(**not** `npx expo install`, which breaks in this workspace — `context/CURRENT_TASK.md`). That
writes the lockfile by design; reverting it would leave the manifest and the installed tree
disagreeing. Confirm the change is confined to the packages the plans actually add —
`@react-navigation/native`, `@react-navigation/bottom-tabs`, `@react-navigation/native-stack`,
`react-native-screens`, `react-native-gesture-handler`, `expo-local-authentication`,
`@expo-google-fonts/inter`, and `expo-clipboard` _only if_ the optional Task 1 step was taken —
plus their transitive dependencies, and nothing else:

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
cd apps/mobile && node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs
```

Expected: exit 0 from both, proving no raw colour crept into any v2 screen and that every
token pair still meets AA. Both passed at the last full run.

- [ ] **Step 6: Commit any fixes**

```bash
git add -A apps/mobile
git commit -m "chore(mobile): complete v2 verification pass"
```

---

## Task 7: Cutover proposal

v1 is not deleted here and the flag default is not flipped. Both are the product owner's call.

- [ ] **Step 1: Write the proposal**

  Create `docs/design/mobile-v2/docs/mobile-design-v2/CUTOVER_PROPOSAL.md` stating:
  - **What v2 does that v1 does not** — the five-tab portfolio IA (**Home, Live, Alerts, Plates,
    More**, with Insights as a top-bar overlay above all of them), light theme by default with an
    owner-chosen override, fingerprint unlock, and a substream-only grid that removes up to six
    WebRTC peers and six transcode leases per viewer.
  - **What v1 does that v2 does not** — recording export, and anything else the parity check in
    Step 2 finds.
  - **What is not built at all**, with reasons: Region layer, send-a-report, watchlist person
    registry, the alert filter sheet (D4), the design's own SVG icon set, and Notification
    preferences as a distinct editor.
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
git add docs/design/mobile-v2/docs/mobile-design-v2/CUTOVER_PROPOSAL.md
git commit -m "docs(mobile): propose v2 cutover sequence for product owner decision"
```

- [ ] **Step 4: Hand over**

  Report to the product owner: what was built, what was verified on device, what is missing and why,
  and the recommended sequence. Ask for a decision on enabling v2 for internal testers. Do not
  proceed past that point without it.

---

## Backend wiring

Added 2026-07-27. Every route and permission below was read out of
`services/api-gateway/src/api/mobile/` and `apps/mobile/src/services/veyvizPorts.ts` on that date.
A wrong citation here becomes wrong code, so each carries `file:line`.

**The headline is that this plan's own screens make almost no network calls.** Settings, Privacy
and Help are device-local. That is not an oversight — it is why they are the cheap part of release
readiness, and why the expensive part is the sweeps.

### Settings (`more/SettingsScreen.tsx`)

| Row                                                                                                                                                                   | Source                                                                                                                                                                                                  | Permission                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Appearance → Theme                                                                                                                                                    | Local only. `design-system/theme.ts` holds the scheme; the choice is persisted through `auth/protectedStorage.ts` `createBiometricFlagStorage()` under `THEME_KEY` (`more/settingsModel.ts`).           | none                                                                                                                        |
| Security → Fingerprint unlock                                                                                                                                         | Local only. `services.biometric` (`auth/biometricStore.ts`), backed by `expo-local-authentication` + `expo-secure-store`. Disabling calls `services.onRequestReauth()` first (`SettingsScreen.tsx:57`). | none                                                                                                                        |
| Security → Require unlock after                                                                                                                                       | Local only, `UNLOCK_DELAY_KEY` in the same flag storage.                                                                                                                                                | none                                                                                                                        |
| General → Notification preferences                                                                                                                                    | `GET /api/mobile/v1/preferences` → `veyvizPorts.ts:540-541`; `POST /api/mobile/v1/preferences` → `veyvizPorts.ts:542-549`. Controller `mobile-read.controller.ts:84` and `:93`.                         | **none** — neither carries `@RequirePermission`; only `MobileAvailabilityGuard` (`:68`) and the authenticated session apply |
| General → Clear private cache                                                                                                                                         | Local only, three runtimes. See Task 1 Step 3.                                                                                                                                                          | none                                                                                                                        |
| General → Privacy & data                                                                                                                                              | Local only, static copy.                                                                                                                                                                                | none                                                                                                                        |
| General → Help & support                                                                                                                                              | `more/supportReference.ts`, an in-memory `requestId` written by `useNotifications.ts:16,36,44` and `useRecordings.ts:19` when a call fails. Not an endpoint.                                            | none                                                                                                                        |
| _(Sign out — **not a Settings row**; it is on the More hub, `MoreHubScreen.tsx:152-171`, matching `dc.html:475`. Listed here only so the sweeps know where it goes.)_ | `services.onSignOut` → `POST /api/mobile/v1/auth/logout` (`mobile-auth.controller.ts:102`, `@Controller('api/mobile/v1/auth')` at `:54`) + `sessions.clearLocalState()`.                                | none                                                                                                                        |

**Preferences projection.** `CanonicalPreferences` is `{ selectedSiteId?, selectedFloorId?,
notificationPrefs? }` (`apps/mobile/src/services/canonicalModels.ts:115-119`) — `notificationPrefs`
is typed `Record<string, unknown>`, so the screen cannot learn the shape from the type. The write
path is where the real contract lives: `preferenceNotificationPatch()`
(`veyvizPorts.ts:1214-1230`) accepts exactly five booleans — `criticalAlerts`, `systemUpdates`,
`lnprHits`, `backgroundPush`, `autoStartLive` — plus `defaultCameraQuality: 'sd'`, drops everything
else, and **throws** if the patch ends up empty. It also stamps a `mutationId` and, when the input
carries an integer `revision`, an `expectedRevision` for optimistic concurrency
(`veyvizPorts.ts:1203-1212`). A preferences UI must therefore round-trip `revision` from the read
or it will clobber a change made on the web.

Those five booleans are the whole preference vocabulary, and each answers one question: _does my
phone buzz for a critical alert / for a plate hit / at all in the background_, _do I get told when
Veyviz itself changes_, and _does a camera start playing the moment I open it_. Any row that does
not map to one of them has no backing and must not be drawn.

### Capability gating that decides what the sweeps can even see

`GET /api/mobile/v1/me` (`mobile-read.controller.ts:75`, no permission required) returns
`CanonicalAccess`. `state/accessResolution.ts:74-82` turns its `permissions` /
`scopedPermissions` rows into the seven capability flags in `state/capability.ts:3-10`, and
`MoreNavigator.tsx:37-39` uses them to decide whether Recordings, Notifications and Reports exist
at all. **A tester whose account lacks a permission will see fewer rows and must not log that as a
defect.** Record the signed-in account's granted capability list alongside every sweep result.

### Endpoints the sweeps will exercise on other plans' screens

Cited so a sweep failure can be attributed to the right layer. All are on
`@Controller('api/mobile/v1')` (`mobile-read.controller.ts:67`) unless noted.

`GET dashboard` `dashboard.snapshots.read` (:299) · `GET sites` `topology.sites.read` (:135) ·
`GET cameras` `camera.registry.read` (:341) · `GET alerts` / `alerts/aggregate` / `alerts/:id`
`alerts.alerts.read` (:361, :381, :403) · `POST alerts/:id/acknowledge` `alerts.alerts.write`
(:424) · `GET analytics` `analytics.kpis.read` (:319, the Insights **overlay**) ·
`GET lpr/visits`, `lpr/visits/:id` `analytics.lnpr.read` (:571, :677, the **Plates** tab) ·
`POST lpr/hits/:id/triage` `lpr.visits.annotate` (:654) · `GET recordings`, `recordings/:id`
`recording.files.read` (:445, :465) · `POST recordings/:id/exports` and the two
`recording-exports/:id` routes `recording.signed_urls.export` (:486, :510, :531) ·
`GET notifications` and the three `notifications/*` writes `alerts.alerts.read` (:146-:214) ·
`GET/POST/POST devices*` `alerts.alerts.read` (:234, :256, :278) ·
`GET alerts/:alertId/preview|clip|download` `alerts.alerts.read`
(`mobile-media.controller.ts:71, :84, :97`) · `GET live/cameras`, `POST live/sessions`,
`POST live/preview-tickets` `camera.streams.read` (`mobile-live.controller.ts:89, :110, :131`,
on `@Controller('api/mobile/v1/live')` `:80`).

---

## Missing contracts

Values the design displays that nothing sends today. Each names the endpoint or accessor that
would have to be added.

1. **Private cache size — "48 MB"** (`Veyviz Mobile v2.dc.html:988`). Purely local; no endpoint
   involved. `ExpoAlertEvidenceRuntime` records `bytesWritten` per in-flight file
   (`mobileAlertEvidenceRuntime.ts:26-34`) but exposes no total, and the metadata cache exposes
   none. Add a `bytesOnDisk(): Promise<number>` accessor to the evidence runtime that sums the
   private directory, and format with a `formatBytes` helper. **Additive-safe, mobile-only, no web
   impact.** Until it exists, draw the row without a size — a fabricated number here is exactly the
   "Last seen — unknown rather than a fabricated zero" rule applied to storage.
2. **Notification preference labels and defaults.** The five keys in
   `veyvizPorts.ts:1214-1230` are the client's private allowlist, not a contract the server
   publishes. Nothing tells the phone which are on by default, which the tenant has disabled, or
   what to call them. Would need `GET /api/mobile/v1/preferences` to return a
   `notificationPrefsSchema` (key, label, default, editable) beside the values. **Touches shared
   web state** — see below.
3. **Preferences `revision`.** `preferenceRevision()` reads `input.revision`
   (`veyvizPorts.ts:1207-1212`) but `CanonicalPreferences` (`canonicalModels.ts:115-119`) has no
   `revision` field, so the phone can never populate it and every write is last-writer-wins against
   the web. Adding `revision` to the read response is additive to the type but changes concurrency
   behaviour for anyone already writing.
4. **App version string.** The footer "Veyviz Mobile v2 · 2.0.0 (preview build)" must come from
   `expo-constants` `expoConfig.version`, not from the API and not from a literal. No contract
   change; noted because hard-coding it is the tempting shortcut and it makes support reports lie.
5. **Alert filter facets (D4).** The design's Filter overlay (prototype 514-547) needs the set of
   sites, cameras and types that _have_ alerts in range. `GET alerts/aggregate`
   (`mobile-read.controller.ts:381`) is the closest thing and is a count aggregation, not a facet
   list. Out of scope for this plan; recorded so the design review can name it.

---

## Web application impact

`api-gateway` serves both this phone app and `app.veyviz.com`. **The decision already taken: every
change here is built and proven LOCALLY only. Nothing in this plan is deployed.** Production
changes go through Cloud Build, Terraform and Helm, and only on a separate explicit instruction.

- **Items 1 and 4 (cache size, version string) touch no server code at all.** They are mobile-local
  and carry zero web risk. Do these first; they are most of the visible gap.
- **Item 2 (`notificationPrefsSchema`)** is additive to the `GET /api/mobile/v1/preferences`
  response body. The mobile route is its own controller
  (`services/api-gateway/src/api/mobile/mobile-read.controller.ts`), so adding a field there does
  not alter any `/api/v1/*` route the web calls. The risk is _underneath_: if the schema is derived
  by widening the shared preferences store or its validation, a stricter schema could start
  rejecting preference payloads the web already writes. Avoid it by adding the schema as a
  **read-only, computed** field on the mobile response and leaving `MobileV1PreferencesUpdateSchema`
  untouched. Verify with the existing `mobile-read.controller.spec.ts` and
  `mobile-read.security.spec.ts` plus the web's own preferences tests before claiming safety.
- **Item 3 (`revision`)** is the one with real web-breaking potential. Returning `revision` is
  additive. _Enforcing_ `expectedRevision` is not: the web writes preferences without one today, so
  a server that starts rejecting revision-less writes would break the website's settings page.
  Enforce only when `expectedRevision` is present, never when it is absent.
- **Item 5 (filter facets)** would be a new mobile-only route. Additive by construction, but it is
  new query load against the alerts store; profile it locally before proposing it.
- **Nothing in this plan requires a Keycloak, permission-catalogue or tenant-config change.** Every
  permission the mobile screens need already exists and is already enforced. If a proposed change
  starts needing a new permission string, stop — that crosses into `libs/` and the web's
  authorisation model, and is a separate decision.

---

## Open decisions

Nothing in the repository answers these. A human must.

1. **Notification preferences: build the editor, or drop the row?** The row is in the design, the
   five backing keys exist, but no screen does. Building it is a new screen; dropping the row is a
   documented departure. Do not point it at the notifications _feed_
   (`more/NotificationsScreen.tsx`) — that answers "what happened?", not "what should reach me?".
2. **Does the version footer read "preview build" at cutover, or something else?** Release status
   is `NO_GO`; the string is a product statement, not an engineering one. `APP_BUILD_LABEL` is one
   constant feeding both footers, so this is one word in one place.

_(Removed 2026-07-28: "Sign out: More hub or Settings?" was not an open decision. The build already
places it on the More hub only, exactly as the design does. Verified at `MoreHubScreen.tsx:152-171`
and `SettingsScreen.tsx:177-179`.)_

---

## Definition of done

- Every task in every v2 plan is complete and its tests pass.
- `tests/render/v2/alerts-list.render.test.tsx` and `portfolio-home.render.test.tsx` have been
  brought back in line with the screens they mount (found stale 2026-07-28: they pass
  `severityCounts` and `onOpenAttentionCentre`, neither of which exists). Until they are, any claim
  that "247/247 render tests are green" is not evidence of anything about those two screens.
- `pnpm --filter @veyviz/mobile run test:all` passes, including all pre-existing v1 tests.
- No file outside `apps/mobile/src/redesign-v2/`, `apps/mobile/App.tsx`,
  `apps/mobile/package.json`, `apps/mobile/src/env.d.ts`, `apps/mobile/tools/`,
  `apps/mobile/tests/render/v2/`, `apps/mobile/jest.config.cjs`, `apps/mobile/jest.setup.ts`,
  `apps/mobile/index.js`, `apps/mobile/babel.config.js`, the repo-root `pnpm-lock.yaml` and
  `services/mobile-experience/src/` has been modified. The four `apps/mobile` config files are
  required by R8 — the `@react-navigation` transform whitelist and gesture-handler wiring — the
  lockfile is written by the dependency installs (`pnpm add …@<pinned> --virtual-store-dir …`,
  **not** `npx expo install`, which breaks in this workspace — see Task 1) and contains additions
  only, and
  `services/mobile-experience/src/` is the watchlist alert contract exception authorised on
  2026-07-27 and landed as `a6403641`. None of them are boundary violations. Documentation written
  by Tasks 4, 5 and 7 lands under `docs/design/mobile-v2/` and `context/`, which are outside the
  code boundary by design and are not counted here.
- The eslint gap on `services/mobile-experience` (no `tsconfig.json` in the `.eslintrc.cjs` project
  list, so its files are committed with `--no-verify`) is recorded as a known issue in
  `DESIGN_REVIEW.md` and left unfixed.
- Every primary screen works at 360×800 and font scale 2.0, **set in Android Settings > Display**,
  not via `adb settings put` — Samsung One UI ignores that, so an adb-only result is not a result.
- The accessibility checklist and design review are written and honest, and the design review names
  the two still-open items in `docs/design/mobile-v2/CONFORMANCE-GAPS.md` (Material Icons instead of
  the design's SVG paths; Portfolio Home versus its screenshot) plus the missing Alerts search and
  filter row.
- Settings shows the design's three groups — Appearance, Security, **General** — and its existing
  footer now carries a real version string. Sign out is still on the More hub only, and was not
  added to Settings. No screen anywhere names an "Insights tab".
- Every claim in the "Backend wiring" section still cites a line that exists. Re-check it if
  `mobile-read.controller.ts` or `veyvizPorts.ts` moved.
- No contract change was deployed. Anything added under `services/api-gateway/` was proven locally
  with `pnpm run release:docker:verify` and left undeployed.
- The cutover proposal is with the product owner, and v1 still runs by default.
