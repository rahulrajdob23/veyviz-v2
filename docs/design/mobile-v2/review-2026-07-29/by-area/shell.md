# shell — 50 findings (pre-verification)

## [blocker] Every token renewal throws the owner out of whatever screen they were on and blanks the app to a loading skeleton

**Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:305 (with :359 and :361)`

**Owner sees:** About every quarter of an hour of continuous use, the app goes blank to a grey skeleton for a second and then reopens on Home. An owner reading an alert, watching a camera, or halfway through a plate search loses the screen and has to navigate back. It looks like the app crashed and restarted.

The commit introduces a renewal timer (useAuthController.ts:445) that replaces `session` with a new object roughly a minute before expiry. `AuthenticatedApp`'s bootstrap effect lists `session` in its dependency array (line 359) and its very first statement is unconditional: `setLoaded({ status: 'loading' })` (line 305). Line 361 then returns `<View><LoadingSkeleton lines={4} /></View>` _instead of_ the `<ServicesProvider>/<RootNavigator>` subtree returned at line 428. That unmounts `NavigationContainer` entirely, so the whole navigation state — which tab, which detail screen, any open live stream — is destroyed and rebuilt at Home. Before this commit `session` never changed after sign-in, so the effect never re-ran and this path was unreachable; the renewal timer is what makes it fire on a schedule. The same thing happens on the foreground path (useAuthController.ts:424) whenever `bootstrapForForeground` returns a refreshed session.

**Suggested fix:** Only show the skeleton when there is nothing to show yet: guard line 305 with something like `if (loaded.status !== 'ready') setLoaded({ status: 'loading' })`, so a renewal silently re-fetches under the already-rendered app instead of tearing it down.

---

## [blocker] The v1 app's own bottom tab bar and the "Enter dashboard" button now sit behind the Android system navigation bar

**Where:** `apps/mobile/App.tsx:120`

**Owner sees:** On a build without the v2 flag, the row of tabs at the bottom of the app is now partly underneath the phone's own navigation bar or gesture pill. Taps meant for a tab land on the system bar instead, and on the site-picker screen the "Enter dashboard" button - the only way forward - is the thing sitting under it.

The commit removed 'bottom' from the app shell's SafeAreaView: `edges={['top', 'right', 'left']}`. The justification holds only for React Navigation's BottomTabBar, which is the v2 interface. But App.tsx renders `<NativeApp />` whenever `isRedesignV2Enabled()` is false, and that is the default - designVersion.ts returns true only when EXPO_PUBLIC_MOBILE_DESIGN_VERSION is exactly 'v2'. The v1 interface draws its own bottom bar, OperationalNavigation.tsx:199 -> BottomNavigation.tsx:60-69, whose container style has `paddingVertical: spacing.unit` and no safe-area padding at all. Same for SiteSelectionScreen.tsx:335 -> the `footer:` style at line 593 (`flexShrink: 0, paddingHorizontal: 15, paddingVertical: 15`), which carries the primary "Enter dashboard" action. Both relied entirely on the SafeAreaView bottom edge this commit deleted. Expo SDK 54 (@expo/metro-runtime ~6.1.2) forces Android edge-to-edge, so insets.bottom is ~24dp on gesture nav and ~48dp on three-button nav - roughly the height of the v1 tab bar itself.

**Suggested fix:** Keep the fix but move the inset to the two places that lost it: add paddingBottom: insets.bottom (via design-system/safeArea.ts useScreenInsets) to BottomNavigation's container and to SiteSelectionScreen's footer. Or gate the edge list on isRedesignV2Enabled() so v1 keeps 'bottom'.

---

## [blocker] Dropping the app's bottom safe-area edge put every sign-in screen's bottom controls into the phone's gesture/nav bar

**Where:** `apps/mobile/App.tsx:119`

**Owner sees:** On a phone with the three-button navigation bar, the "Not now" button on the fingerprint offer, the "Switch account" link on the unlock screen and the "Protected by end-to-end encryption" line all sit behind the system bar. On a gesture-bar phone they sit in the swipe strip, so reaching for them swipes the app away instead. This is the very first screen a new owner meets, and it regressed in the same commit that fixed the tab bar.

0d7da7ff changed the app-wide frame from `edges={['top','right','bottom','left']}` to `edges={['top','right','left']}`. The comment at App.tsx:110-118 justifies it (React Navigation's BottomTabBar already adds insets.bottom) and names the compensating path: "Screens that render outside the tab bar (auth screens, full-screen sheets) add their own paddingBottom: insets.bottom where they need it instead." No auth screen does. `git grep useScreenInsets` at 0d7da7ff returns exactly four files: WorkspaceSwitcherSheet, ScopeSelector, FullscreenLiveScreen, LiveFilterSheet. The three screens that own the sign-in flow use fixed padding only — BiometricEnrollmentScreen.tsx contentContainerStyle `paddingVertical: theme.spacing.xl` (32), FingerprintUnlockScreen.tsx `paddingBottom: theme.spacing.lg` (24), PasswordLoginScreen.tsx `padding: theme.spacing.md` (16) — and the first two use a `flex: 1` spacer that deliberately pushes their buttons to the very bottom. Expo SDK 54 (package.json: expo ~54.0.35) is edge-to-edge on Android, so insets.bottom is real: ~24dp with gesture nav, 48dp with three-button nav. Before this commit the SafeAreaView bottom edge covered all of them.

**Suggested fix:** Add `paddingBottom: theme.spacing.X + useScreenInsets().bottom` to the three auth screens' scroll content (the same one-line change ScopeSelector and LiveFilterSheet already carry), or put a `bottom`-edge SafeAreaView around the AuthNavigator only.

---

## [major] This commit checks in a test that fails against the code it ships with — the light-appearance assertion has nothing behind it for five more commits

**Where:** `apps/mobile/src/native/NativeApp.contract.test.mjs:329 (new assertion), apps/mobile/app.json:9 (unchanged by this commit)`

**Owner sees:** Not user-visible by itself, but it means the project's own gate ("Contract 677/677") could not have been green immediately after this commit landed — running the test suite at this exact commit reports a failure the commit message never mentions. Anyone bisecting a later regression to this commit, or trusting a per-commit green gate as the standing rules require, is misled: the test was red here and stayed red for four more commits before the app.json fix caught up.

The test was rewritten from `assert.equal(config.expo.userInterfaceStyle, 'dark')` to `assert.equal(config.expo.userInterfaceStyle, 'light')`, reading the value straight out of the committed `app.json`. But this commit's diff never touches `app.json` — `git diff 8b5a74ca~1 8b5a74ca -- apps/mobile/app.json` is empty, and the blob at 8b5a74ca still has `"userInterfaceStyle": "dark"` on line 9. So at this exact commit, running this test file fails: the code says dark, the test demands light. Walking the history, `app.json` isn't actually flipped to `"light"` until commit c4f8387f, five commits later (f2d038a7, 631b911c, 9b074caf, cdd30e52 sit in between, none of which touch app.json). This is also unrelated to the commit's own stated scope (video player + cross-tab nav) — it reads like a test edit from a different in-flight track that got swept into this commit's staging.

---

## [major] The headline fix — a working sign-in button on every dead-end screen — ships with zero tests

**Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:47-53`

**Owner sees:** If `useOptionalServices()` ever returns null for one of those nine screens (e.g. a screen mounted outside the ServicesContext provider, or the provider value shape drifts), the retry button silently disappears again and the owner is back to the exact dead end this commit claims to have closed — and nothing in CI would catch it.

The whole point of this commit, per its own message, is the nine screens that showed 'Sign in again' with no button. The fix is: `const reauthenticate = onReauthenticate ?? (services ? () => void services.onRequestReauth() : undefined);` — falling back to a services-context call when a screen didn't wire its own handler. No test file exists for ResourceBoundary.tsx (checked `git ls-files` — only a doc audit file references it, no `.test.`/`.spec.` file). Neither branch of the fallback (services present vs. `useOptionalServices()` returning null, i.e. rendered outside the provider) is exercised anywhere in the diff. The two contract tests this commit adds (`freshness.contract.test.mjs`, `resourceState.contract.test.mjs`) test unrelated pure helpers, not this component or this behaviour.

---

## [major] The whole account sheet collapses into one "Close account" button for a screen-reader user — Sign out and Switch business cannot be reached

**Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:139`

**Owner sees:** An owner using TalkBack or VoiceOver opens the account circle and hears only "Close account". They cannot hear who is signed in, cannot switch to their other business, and cannot sign out — the sheet the commit added specifically to make sign-out deliberate is the one thing they can no longer do.

The new AccountSheet wraps its entire body in two React Native `Pressable`s. The outer scrim at line 139 carries `accessibilityLabel="Close account"` and contains the sheet; the inner tap-swallow at line 145 is `<Pressable onPress={() => undefined}>` with no label and no role. RN's `Pressable` defaults to `accessible={true}` — it is never set to false here. On iOS an `accessible` view is a leaf: its descendants stop being individually focusable, so VoiceOver sees one element labelled "Close account, button" covering the screen and never reaches the identity row, the Switch business rows (line 202), or the Sign out / Yes, sign out / Stay signed in controls (lines 246-259). The inner Pressable is additionally an unlabelled focusable button. The author already knew the fix — `accessible={false}` is used correctly three lines' worth away in this same commit (FingerprintUnlockScreen.tsx:176) and in Avatar.tsx:23. WorkspaceSwitcherSheet.tsx:75 carries the identical shape, so the same guard fixes both.

**Suggested fix:** Put `accessible={false}` (and `importantForAccessibility="no"`) on the inner swallow Pressable, and give the scrim `accessibilityRole="button"` while making the sheet a sibling of the scrim rather than its child.

---

## [major] "Sign out" sits inside the Android gesture-bar strip at the very bottom of the screen

**Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:146`

**Owner sees:** On any modern Android phone with gesture navigation, aiming at "Sign out" or "Stay signed in" near the bottom of the sheet swipes the app home instead of pressing the button. An older user with a less precise thumb gets bounced out of the app rather than answering the confirmation they were asked.

The sheet body is `justifyContent: 'flex-end'` (line 142) with `padding: theme.spacing.md` — 16dp — and nothing else (lines 146-153). No bottom safe-area inset is applied anywhere in this component. apps/mobile/package.json pins `expo ~54.0.35` / `react-native 0.81.5`, where Android edge-to-edge is always on, so the app window extends under the gesture bar; the system gesture handle occupies roughly 24-48dp. The last control in the sheet — `Sign out`, or `Stay signed in` when the confirmation is showing (line 253) — therefore has its lower portion inside the gesture strip. The sibling sheet AlertFilterSheet.tsx:144 at least uses `paddingBottom: theme.spacing.lg`; this one does not. (`design-system/safeArea.ts` does not exist yet at this commit, so the correct inset source has to be added or the padding raised.)

**Suggested fix:** Add the bottom safe-area inset to the sheet's bottom padding (`paddingBottom: spacing.md + insets.bottom`, later via `useScreenInsets`).

---

## [major] At a large system font the top of the account sheet scrolls off the screen with no way to reach it

**Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:146`

**Owner sees:** An owner who has raised their phone's font size, has more than one business, and taps Sign out, loses the top of the sheet — their own name, their business, and their other businesses — off the top edge with no way to scroll back to them. They can still sign out; they just cannot see or reach the switch that would have been the better answer.

The sheet body is a plain `View` (line 146) inside a container with `justifyContent: 'flex-end'` (line 142). There is no `ScrollView` — unlike WorkspaceSwitcherSheet.tsx and AlertFilterSheet.tsx:205, both of which wrap their lists. All the text scales with the system font (no `allowFontScaling={false}` anywhere), and the content is unbounded: identity row, a `Switch business` list of one row per workspace at `minHeight: theme.touch.minimum` (line 214), a two-sentence confirmation paragraph (lines 243-244), and two buttons. Because the container is bottom-anchored, any overflow goes off the _top_ of the screen, and with no scroll view it is unreachable.

**Suggested fix:** Wrap the sheet body in a `ScrollView` with a `maxHeight` and `flexGrow: 1` content container, as the two existing sheets already do.

---

## [major] Bottom tab labels are pinned to a 16dp line box while their glyphs grow with the phone's text setting

**Where:** `apps/mobile/src/redesign-v2/navigation/AppTabs.tsx:50-54`

**Owner sees:** For an owner using large text, the five words along the bottom of every screen — Home, Live, Alerts, Plates, More — have their tops and bottoms shaved off, or overlap the icon above them. This is the app's primary navigation and it is on every screen.

This commit adds `tabBarLabelStyle: { fontFamily: semibold, fontSize: theme.fontSize.caption, lineHeight: theme.lineHeight.caption }` — 11dp text in a 16dp line box (tokens.ts:17, 26). React Native scales `fontSize` by the OS font scale but does not scale `lineHeight`, which stays at a fixed 16dp. At the phone's larger text settings the glyphs grow to roughly 22-24dp inside a line box that never moves. The bar itself is only `minHeight: theme.touch.minimum + theme.spacing.md` = 60dp (line 44), which also has to hold the icon.

**Suggested fix:** Either drop the explicit `lineHeight` from `tabBarLabelStyle` and let the platform lay the line out, or multiply it: `lineHeight: theme.lineHeight.caption * PixelRatio.getFontScale()`.

---

## [major] "Could not load — something went wrong on our side" with no button on it, for every non-retryable failure (including "you must accept the terms")

**Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:105-113`

**Owner sees:** On a screen whose request is rejected for a reason the owner could actually fix, the app blames itself and gives them nothing to press. The tab is stuck until they force-quit — the exact failure this commit's title claims to have eliminated.

The `error` case renders `onRetry={state.error?.retryable ? onRetry : undefined}` (line 112). `retryable` comes from `mobileApiClient.normalizeError`, where `retryable: nestedError?.retryable === true || isRetryableHttpStatus(status)` and `isRetryableHttpStatus` is `status === 429 || status >= 500` (mobileApiClient.ts:312, 348). So every 400/422 lands here with no button at all. Worse, HTTP 428 is explicitly minted as `LEGAL_ACCEPTANCE_REQUIRED, retryable: false` (mobileApiClient.ts:213-219); `statusForError` has no branch for it, so it falls through to `'error'` and the screen states a cause that is false — the server said "accept the terms", the app says "something went wrong on our side" and offers nothing. This commit rewrote this file specifically to remove dead ends and left this class of dead end in place.

**Suggested fix:** Always offer the retry button in the `error` case (a retry that fails again is cheaper than a dead screen), and give `LEGAL_ACCEPTANCE_REQUIRED`/428 its own branch in `statusForError` with copy naming the real cause and an action.

---

## [major] Plates and Recordings still say "more not loaded" with nothing to press — the new load-more control is wired to no screen

**Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:36-38, 161-168`

**Owner sees:** On the Plates tab and the Recordings list the owner still reads "Showing 50 · more not loaded" with no button anywhere, exactly as before. The fix exists in the shared component and reaches neither screen.

The commit adds `hasMore` / `onLoadMore` / `loadingMore` to `ResourceBoundary` and documents them as fixing "three screens [that] said it with no way to reach the rest". No caller passes any of the three — `git grep -n "onLoadMore\|hasMore" 9b074caf -- apps/mobile/src/redesign-v2` returns only ResourceBoundary itself, useAlerts, and AlertsListScreen/AlertsNavigator, and AlertsListScreen renders its own button inline at AlertsListScreen.tsx:187-196, not through the boundary. Meanwhile `insights/PlatesNavigator.tsx:39-40` sets `truncation: { shown, capped: true }` whenever a full page comes back, and `more/useRecordings.ts:26` does the same — both render the `'partial'` banner at ResourceBoundary.tsx:144-156 and neither passes a load-more handler. Separately, if a caller ever did pass them, the button renders at line 161 _before_ `children(state.data)` at line 169, i.e. above the rows rather than at the foot of the list.

**Suggested fix:** Pass `hasMore`/`onLoadMore` from PlatesNavigator and the recordings screen (both need a page cursor first, like useAlerts has), and move the button below `{children(state.data)}` so it reads as a list footer.

---

## [major] "Add another account" now opens a panel about the account you are already in, so there is no way to add a second login

**Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:422`

**Owner sees:** The owner taps "Add another account", the panel closes, and a different panel opens showing the account they are already signed in as. The control does not do what its label says, and adding a second login now requires signing out first.

`onOpenAccount` changed from `() => void controller.switchAccount()` to `() => setAccountSheetOpen(true)` (RedesignV2App.tsx:422). MoreHubScreen still wires the workspace switcher's "add another account" control to that same callback — `onSwitchAccount={services.onOpenAccount}` (MoreHubScreen.tsx:200) — and WorkspaceSwitcherSheet's `addAnotherAccount()` is `onClose(); onSwitchAccount();` (WorkspaceSwitcherSheet.tsx:63-66), reached from the "Add another account" row at :142-169. Previously that callback was `switchAccount` = `signOut` (useAuthController.ts:539), which at least landed the owner on the email-entry screen where a different login could be typed. Now it closes one sheet and opens the new AccountSheet, which shows the current account's email, no other businesses (the list is empty, see the finding above) and a Sign out button. The sheet's own `onSelectWorkspace` path (`switchWorkspace`, :541-561) only moves between already-discovered tenants for the same email, so no path in the signed-in app reaches a second login.

**Suggested fix:** Point the switcher's "Add another account" at `controller.signOut` (or a dedicated "sign in as someone else" path that keeps the current account cached), not at the account sheet. Or delete the row until there is a real multi-account flow behind it.

---

## [major] The screen title got 30% bigger but is still capped at two lines, so at large font sizes an alert's name is cut off — and it appears nowhere else

**Where:** `apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:29,36`

**Owner sees:** An older owner running the phone at 200% text size opens an alert from a notification. The header reads "Person detected at Main…" and the rest of the sentence is gone. Nothing further down the screen tells them which alert they are looking at.

The title moved from `fontSize: theme.fontSize.section` (17) to `fontSize: theme.fontSize.title` (22) while `numberOfLines={2}` was carried over unchanged. Two lines at 22sp hold roughly a third fewer characters than two lines at 17sp, and both scale with the accessibility font setting. AlertDetailScreen.tsx:319 deliberately puts the alert's own name in that slot — `<AppShell title={resource.data?.title ?? 'Alert detail'} onBack={navigation.goBack}>` — and the body that follows (AlertDetailScreen.tsx:329 onward) leads with the evidence image and a StatusPill; it never repeats the title. The header is the only place the alert's name is rendered.

**Suggested fix:** Either let the title wrap freely on pushed screens (drop `numberOfLines`, the header is not fixed-height), or repeat the alert name as a heading inside AlertDetailScreen's body so the header is not the sole carrier.

---

## [major] Screenshot-guard tests read a gitignored, un-generated MainActivity.kt - they crash on a fresh checkout/CI instead of proving the fix

**Where:** `apps/mobile/plugins/withAndroidSecurity.contract.test.mjs:9`

**Owner sees:** The team believes this test now proves every build ships with screenshot protection on camera feeds and number plates. On a clean checkout or CI machine - the exact place that should catch a regression before a store build goes out - the test does not fail with a clear 'screen-capture protection was not applied' message; it fails, or silently does not run depending on the harness, with an unrelated missing-file error. That is the same 'looks green, protects nothing' failure mode the commit was written to fix, just moved one layer up: from 'the regex never matched' to 'the file the regex runs against was never there.'

The commit's own message frames the previous test as dishonest: it only grepped withAndroidSecurity.js's own source for the string FLAG_SECURE, so it passed for months while the real insertion never fired. The fix reads the actual generated MainActivity.kt from disk instead of a fixture - the right instinct. But apps/mobile/android/ is listed in the repo-root .gitignore and has zero tracked files at this commit (confirmed: git ls-files apps/mobile/android is empty, and git show c4f8387f:apps/mobile/android/.../MainActivity.kt reports the path exists on disk but not in the commit). That directory is only produced by expo prebuild (package.json prebuild:android script), and pnpm test - node --test ... plugins/\*.contract.test.mjs ... - never runs prebuild first. The fs.readFileSync call sits at module top level, outside any test(), so on a fresh git clone or a CI runner that has not separately run Android prebuild, the whole test file throws ENOENT before any of the three tests that depend on it (screen capture is blocked in the MainActivity this repo actually generates; a second prebuild does not set the flag twice; a MainActivity the plugin cannot patch fails the build instead of shipping unprotected) get to make an assertion.

**Suggested fix:** Either commit a minimal fixture MainActivity.kt (both Kotlin and Java forms) under a test-fixtures path the test reads instead of the gitignored android/ output, or add a real pretest step that runs expo prebuild --platform android before this test file executes, and guard the readFileSync with a clear skip/fail message naming that requirement if the file is absent.

---

## [major] The launch screen is now blank: the Veyviz logo is white on a near-white background

**Where:** `apps/mobile/app.json:1 (expo.splash — "image": "./assets/branding/splash-dark.png", "backgroundColor": "#F3F5F9")`

**Owner sees:** Every launch, on every phone, the owner sees a plain off-white screen with a small blue fragment floating in it instead of the Veyviz logo. On a slow start that blank screen is indistinguishable from the app hanging — the same symptom the error boundary in this commit was added to prevent.

The commit flipped the splash backgroundColor from #0B0E11 to #F3F5F9 but kept the same artwork, `assets/branding/splash-dark.png` — the only splash asset in the tree (`git ls-tree c4f8387f -- apps/mobile/assets/branding` lists no light variant). I decoded the committed PNG: it is 512x512 32bpp ARGB, fully transparent outside the mark, and the mark itself is overwhelmingly pure #FFFFFF (3893 of ~4200 sampled opaque pixels) with a small #1063FF accent. Average opaque colour is RGB(238,244,255). White #FFFFFF against #F3F5F9 is a contrast ratio of 1.05:1; the mark's own average is 1.01:1. `resizeMode: "contain"` means the transparent area is filled with backgroundColor, so nothing composites behind the white. The blue accent is the only thing that clears any contrast floor at all (4.5:1). The old dark background is exactly what made this asset legible.

**Suggested fix:** Ship a light-background splash asset (a dark or coloured mark) and point `splash.image` at it, or keep the dark artwork and set `splash.backgroundColor` to the dark surface. `assets/branding/source/veyviz-logo-dark-transparent.png` already exists and is the obvious source for the light-background variant.

---

## [major] With Dark theme selected, the strips behind the notch and home indicator stay bright white on every screen

**Where:** `apps/mobile/App.tsx:125`

**Owner sees:** An owner who turns on Dark (often the reason they turned it on is glare or light sensitivity) gets a glowing white bar across the top and bottom of every single screen, and the privacy card in the app switcher gets a white outline.

`container: { flex: 1, backgroundColor: '#F3F5F9' }` is a hardcoded literal on the `SafeAreaView` that wraps the whole app, and it sits above `ThemeProvider` (which lives inside `RedesignV2App`), so it can never react to the theme. Dark is a real, persisted, owner-selectable setting: `more/SettingsScreen.tsx:138-145` writes `THEME_KEY` and `RedesignV2App.tsx` reads it back through `useStoredScheme()`. The dark palette background is `#0E1218` (`design-system/tokens.ts:114`). `SafeAreaView edges={['top','right','bottom','left']}` applies the insets as padding, and that padding region paints the container colour, so the inset bands are #F3F5F9 while the app body is #0E1218. The comment at App.tsx:121-124 states the reasoning as "otherwise the owner sees a dark frame around a light app" — the fix inverts the same defect for anyone who picks Dark. Same literal also breaks the privacy shield: `privacyShield` is #07111f (App.tsx:155) and is absolutely positioned inside the padding box, so in the app switcher the dark protection panel is now framed by a light border it used to match.

**Suggested fix:** Move the SafeAreaView inside the theme (or read the stored scheme once at the App level) and set the container background from `theme.color.bg` instead of a frozen hex.

---

## [major] At large font sizes the error screen's only escape button is clipped off-screen

**Where:** `apps/mobile/App.tsx:127-149`

**Owner sees:** An older user running large text who hits a crash sees a wall of text with the "Try again" button chopped off the bottom and no way to scroll to it. Their only remaining option is to force-quit the app, which is precisely the thing the screen was written to avoid.

The recovery screen is a plain `View` with `flex: 1, justifyContent: 'center'` and no `ScrollView`. Its content is a 20sp title, a ~180-character body at 15sp, and the "Try again" `Pressable`. React Native scales `fontSize` (and `lineHeight`) by the system font scale, but a centred flex column cannot scroll and Views clip on Android by default. At the 200% accessibility font scale on a 360x640dp phone the body alone runs roughly eleven 44dp lines; title + body + margins + button comes to well over the ~590dp of usable height, and because the column is centred the overflow is cut from both ends — the button at the bottom goes first.

---

## [major] Every cold launch now opens on a blank light screen — the splash logo is white artwork on a white background

**Where:** `apps/mobile/app.json:11-15`

**Owner sees:** The first thing the owner sees every time they open the app is a plain off-white screen with no Veyviz logo on it, for the whole launch. It looks like the app failed to start.

The commit changed `splash.backgroundColor` from `#0B0E11` to `#F3F5F9` but left `"image": "./assets/branding/splash-dark.png"` untouched. I decoded that PNG from the commit: 512x512 RGBA, 78,656 opaque pixels, average luminance of the opaque (visible) pixels = 243.5/255 — near-white ink on transparency. The new background `#F3F5F9` has luminance ~244.6. Contrast ratio is effectively 1.0, so the mark disappears. The repo's own naming confirms the direction: `assets/branding/source/veyviz-icon-dark-512.png` is the same size/opaque-pixel count with avgLum 243.5 (identical to splash-dark.png), while `veyviz-icon-light-512.png` has avgLum 20.2 and `veyviz-logo-light-transparent.png` has avgLum 18.7. `-dark` here means 'artwork for a dark background'. The commit swapped the background to light and kept the dark-background artwork.

**Suggested fix:** Point `splash.image` at a light-background asset built from `assets/branding/source/veyviz-icon-light-512.png` (dark ink, avgLum 20.2), which is already in the tree — or revert `splash.backgroundColor` to a dark value. The two must be chosen together.

---

## [major] The screenshot-protection check the commit exists to add cannot run on any machine that has not already prebuilt — including CI

**Where:** `apps/mobile/plugins/withAndroidSecurity.contract.test.mjs:12-15`

**Owner sees:** The safeguard that is supposed to stop a build shipping camera feeds and number plates that any screenshot can capture is not enforced anywhere except a developer machine that happens to have prebuilt. On CI or a fresh clone the whole mobile test command fails for an unrelated-looking file-not-found, which is exactly the kind of failure someone skips.

The test does a top-level `fs.readFileSync(new URL('../android/app/src/main/java/ai/veyviz/mobile/v1/MainActivity.kt', import.meta.url), 'utf8')`. `.gitignore:136` is `apps/mobile/android/` — that directory is not tracked; it only exists after `expo prebuild`. `apps/mobile/package.json:14` runs `node --test "plugins/*.contract.test.mjs"` as part of `pnpm test`, so on a clean checkout the read throws ENOENT at module load and the entire file fails before a single assertion runs. It is also broken mid-flight by the repo's own `prebuild:android` script (`expo prebuild --platform android --clean`), which deletes `android/` before regenerating it. The commit message argues the old test 'only grepped this file's own source... which passed happily while the insertion never fired'; the replacement swaps a test that always passes for one that only runs on one laptop and hard-fails everywhere else.

**Suggested fix:** Commit a small pinned copy of the generated `MainActivity.kt` as a fixture next to the test and assert against that, and keep a separate optional assertion against `../android/...` guarded by `fs.existsSync` so it strengthens the check locally without breaking a clean checkout. Bump the fixture when the Expo template changes.

---

## [major] If the owner turns on dark mode, the frame around the app and the crash screen stay white

**Where:** `apps/mobile/App.tsx:125,127-149`

**Owner sees:** An owner who switches the app to dark in Settings gets a dark app sitting inside a white strip behind the notch and above the home bar, a white keyboard, and — if anything crashes — a bright white error screen at night.

`styles.container` was changed from `#07111f` to `#F3F5F9`, and the new recovery screen hardcodes `#F3F5F9`/`#151A23`/`#5A6472`/`#2856FF`. Those are verbatim light-palette values from `src/redesign-v2/design-system/tokens.ts:94,98,99,101` (`bg`, `text`, `text2`, `primary`). But dark is a real, persisted owner setting: `src/redesign-v2/more/SettingsScreen.tsx:76` reads `useThemeControl()` and line 140 does `setScheme(next)` with the choice written to storage. `theme.ts:47` only makes light the _default_, not the only option. The comment added at App.tsx:121-124 justifies the change by citing `DEFAULT_SCHEME` — it fixes the default case and breaks the chosen-dark case, so the shell is hardcoded to one scheme either way. Compounding it: `tools/checkV2Tokens.mjs:94` roots its scan at `src/redesign-v2`, so App.tsx is outside the token gate entirely — these five literals can drift from tokens.ts forever without the gate noticing. `app.json:9` `"userInterfaceStyle": "light"` additionally pins the native chrome (keyboard, system dialogs) to light regardless of the in-app choice.

**Suggested fix:** Move the shell inside the theme: read the active scheme (the same `useThemeControl`/`useTheme` the rest of v2 uses) and drive `container` from `theme.color.bg`. For the error boundary, which sits above the provider, pass the persisted scheme in or read the stored `THEME_KEY` value. Drop `userInterfaceStyle` to `"automatic"` unless a native reason requires pinning it.

---

## [major] The app now launches to a blank grey screen — the splash mark is white on a near-white background

**Where:** `apps/mobile/app.json:12`

**Owner sees:** Every cold start shows an empty pale-grey screen with a faint blue sliver where the Veyviz mark should be. On a slow launch that reads as "the app didn't open", not "the app is loading" — the exact impression the commit was trying to remove.

The commit changed `splash.backgroundColor` from `#0B0E11` to `#F3F5F9` (app.json:14) but left `splash.image` pointing at `./assets/branding/splash-dark.png` (app.json:12). I decoded that PNG straight out of the commit (`git show c4f8387f:apps/mobile/assets/branding/splash-dark.png`): 512x512 RGBA, transparent background, and of its 64,817 opaque pixels 59,963 — 92.5% — are pure `#FFFFFF`, the remaining ~6% `#1063FF`. White on `#F3F5F9` is 1.09:1. The repo's own naming proves the convention and proves the pairing is backwards: `adaptive-icon-light.png`, which app.json:39-40 pairs with the light `#F5F7FA` adaptive-icon background, decodes to a dark-ink mark (`#00122B`). So `-light` means "for a light background" and `-dark` means "for a dark background". A correct light-background source is already in the repo: `assets/branding/source/veyviz-logo-light-transparent.png` and `veyviz-icon-light-512.png`, both `#00122B` ink. There is no `splash-light.png`.

**Suggested fix:** Point `splash.image` at a dark-ink splash rendered from `assets/branding/source/veyviz-logo-light-transparent.png`, or revert `splash.backgroundColor` to `#0B0E11` and keep `splash-dark.png`. Either way, add one assertion to `tools/buildProfiles.contract.test.mjs` that the splash image's dominant opaque colour clears 3:1 against `splash.backgroundColor` — the next pairing mistake then fails the build instead of shipping.

---

## [major] An owner who picks Dark in Settings gets a dark app framed by two bright grey bars

**Where:** `apps/mobile/App.tsx:125`

**Owner sees:** Turn on Dark in Settings and the app body goes near-black while the strip at the top (behind the clock and battery) and the strip at the bottom stay near-white. It looks like the app has been pasted onto the wrong background.

`container: { flex: 1, backgroundColor: '#F3F5F9' }` is the style on the SafeAreaView at App.tsx:83, which pads all four edges — so it is what paints the strip behind the status bar and behind the home indicator. `#F3F5F9` is `palette.light.bg` copied in as a literal. Dark mode is not hypothetical here: `SettingsScreen.tsx:76` calls `useThemeControl()` and flips the scheme, and `palette.dark.bg` is `#0E1218` (design-system/tokens.ts). The in-file comment at App.tsx:121-124 justifies the literal with "the interface defaults to the light theme" — true of the default, false of the setting the owner can change. The commit swapped one hardcode (`#07111f`) for the opposite hardcode rather than reading the theme, so it fixed the light case and created the dark one. Same literals repeat on the new crash screen (App.tsx:132, 134, 136, 149), so a crash in dark mode is a full-screen white flash. app.json:9 compounds it: `userInterfaceStyle` is pinned to `"light"`, so the system keyboard and native dialogs also stay light for a dark-mode owner. Nothing catches this: `checkV2Tokens.mjs:94` scans only `src/redesign-v2`, and App.tsx sits outside it.

**Suggested fix:** Lift `ThemeProvider` above the `SafeAreaView` (or let `RedesignV2App` own the safe-area padding, it already has `design-system/safeArea.ts`) and set the frame from `theme.color.bg`. Drop `userInterfaceStyle` from app.json, or set it from the stored appearance choice.

---

## [major] The screenshot-protection proof reads a file that is not in the repo, so `pnpm test` fails on any clean checkout and CI never proves the guard

**Where:** `apps/mobile/plugins/withAndroidSecurity.contract.test.mjs:12`

**Owner sees:** The commit's headline claim — that a screenshot guard which did nothing now "fails the build loudly" — only holds on a developer machine that already ran prebuild. Nothing in an automated build proves that a surveillance app showing live camera feeds and number plates actually ships with FLAG_SECURE set.

The test does a top-level `fs.readFileSync(new URL('../android/app/src/main/java/ai/veyviz/mobile/v1/MainActivity.kt', import.meta.url), 'utf8')` — no existence check, module scope, so it throws before any test runs. `apps/mobile/android/` is gitignored (`.gitignore:136`, confirmed with `git check-ignore`) and is regenerated by `pnpm run prebuild:android` (`expo prebuild --clean`, package.json:9). `pnpm test` globs `plugins/*.contract.test.mjs` (package.json:14), so on CI or a fresh clone this file dies with ENOENT and the whole gate goes red for a missing generated artefact rather than a real defect. It passes on this machine only because `android/` happens to exist locally (`git status --ignored` lists it). The path also hardcodes the package `ai/veyviz/mobile/v1`, so changing `android.package` in app.json breaks it silently too. The plugin fix itself is sound — the `SUPER_ON_CREATE` regex matches both `super.onCreate(null)` and `super.onCreate(savedInstanceState)`, the idempotence guard works, and the throw is at prebuild time where it belongs.

**Suggested fix:** Run `pnpm run prebuild:android` in CI before `pnpm test`, and in the test replace the bare read with an existence check that throws a message naming that command — so a missing android/ reads as "you have not prebuilt", not as an unexplained ENOENT. Keep reading the real generated file; do not swap it for a fixture.

---

## [major] The crash-recovery screen's own text overlaps and its Try again button falls off the bottom at large text sizes

**Where:** `apps/mobile/App.tsx:127`

**Owner sees:** After a crash, an owner at a large text size gets a wall of overlapping words and no visible way to restart — the exact blank-phone dead end this boundary was added to prevent, just with text on it.

The new app-error-boundary.render.test.tsx certifies this screen as the safety net for any crash. The screen is a fixed `View` — `recovery: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }` (App.tsx:127-133) — with no ScrollView. Its body is `recoveryBody: { fontSize: 15, lineHeight: 22 }` (App.tsx:135-141). Same RN behaviour as the tab bar: at a 2.0x font scale the body renders at ~30dp inside a fixed 22dp line box, so the three sentences overlap each other; and because the column is centred with no scroll, the extra height pushes the `Try again` Pressable (App.tsx:41-47) past the bottom edge with no gesture that can bring it back. The test only ever renders at the default scale, so it proves the button exists, not that it can be reached.

**Suggested fix:** Wrap the recovery content in a `ScrollView` with `contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}` and remove the hard-coded `lineHeight` (or scale it). Add a render at fontScale 2 asserting `Try again` is still laid out.

---

## [major] Pressing Sign out changes the sheet silently — a screen-reader user is never told a confirmation appeared

**Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:234`

**Owner sees:** A TalkBack user taps Sign out, hears nothing change, taps what they believe is the same button again — and lands on 'Yes, sign out', losing the account and their fingerprint enrolment without ever hearing the warning.

The commit's new auth-controller case ('the account control opens a sheet instead of signing the owner out on one tap', auth-controller.render.test.tsx) presses `Sign out` then `Yes, sign out` and certifies the two-step guard. In the component, pressing `Sign out` (RedesignV2App.tsx:259) flips `confirmingSignOut` and swaps the single SecondaryButton for a block containing the warning text (line 243), `Yes, sign out` (247) and `Stay signed in` (254). That block carries no `accessibilityLiveRegion`, no `accessible` grouping and no focus move. On Android, TalkBack focus was on the button that just unmounted, so focus is dropped to the top of the window and the warning sentence — 'Signing out removes this account from the phone. You will need your password to come back in.' — is never spoken. The v1 native app does this properly (src/native/components/ConfirmationDialog.tsx:78 uses `accessibilityLiveRegion="assertive"`); the v2 redesign has live regions in only five files, none of them this one. The same pattern is repeated at auth/WorkspaceSwitcherSheet.tsx:272.

**Suggested fix:** Give the confirmation block `accessible`, `accessibilityLiveRegion="assertive"` and an explicit `AccessibilityInfo.setAccessibilityFocus` onto it, and assert the live region in the test that already walks this flow.

---

## [major] Switching to dark mode leaves a light strip behind the notch until the app is fully closed and reopened

**Where:** `apps/mobile/App.tsx:70`

**Owner sees:** The owner turns on dark mode in Settings. The app goes black instantly, but the band behind the notch and status bar stays light grey, so it reads as a rendering fault. It only corrects itself after the app is killed and relaunched - which is exactly the symptom the commit message claims to have fixed.

`useFrameScheme` reads THEME_KEY once, in a useEffect with an empty dependency array (`}, []);` at line 83), and stores the answer in local state. Nothing ever re-reads it. The Settings toggle (more/SettingsScreen.tsx:145-149) calls setScheme(next) on the ThemeProvider - repainting the whole interface immediately - and only then writes THEME_KEY to storage. App.tsx sits above ThemeProvider and subscribes to nothing, so frameColor (line 96) stays on whatever storage said at launch. The new render test only exercises the mount-time read, so it passes while the live toggle stays broken.

**Suggested fix:** Have App.tsx own the scheme and pass it down (RedesignV2App already accepts a `scheme` prop), or expose the ThemeControlContext scheme upward through one small shared store that the Settings toggle also writes to, so the frame and the app read the same value.

---

## [major] The sign-in and fingerprint screens now run their content under the gesture bar - the comment justifying the change claims otherwise

**Where:** `apps/mobile/App.tsx:117`

**Owner sees:** On the sign-in and fingerprint screens the bottom of the content - including the "Sign in" button on a small phone or with a large system font - now runs into the gesture pill. A swipe aimed at the button can be taken by the system instead. This is the one screen a locked-out owner cannot navigate away from.

The new comment states: "Screens that render outside the tab bar (auth screens, full-screen sheets) add their own paddingBottom: insets.bottom where they need it instead." The sheets do (WorkspaceSwitcherSheet.tsx:116, ScopeSelector.tsx:152, LiveFilterSheet.tsx:89, FullscreenLiveScreen.tsx:274). The auth screens do not - none of them imports useScreenInsets: PasswordLoginScreen.tsx:52 ends at `padding: theme.spacing.md`, FingerprintUnlockScreen.tsx:170 at `paddingBottom: theme.spacing.lg`, AccountDiscoveryScreen.tsx:167 at `paddingBottom: theme.spacing.sm`. These render under AuthNavigator, outside AppTabs, so nothing reserves the inset for them any more.

**Suggested fix:** Add paddingBottom: theme.spacing.lg + useScreenInsets().bottom to the three auth screens' scroll content containers, or wrap AuthNavigator in a SafeAreaView with edges={['bottom']}.

---

## [major] Switching to dark mode leaves a light strip across the top of the screen until the app is force-closed

**Where:** `apps/mobile/App.tsx:70-85 (read), :96 (used), :134-137 (applied)`

**Owner sees:** Owner turns on dark mode in Settings. The whole app goes black, but the band behind the phone's clock and battery icons stays light grey. It looks like the screen failed to draw. It only corrects itself after the app is fully closed and reopened. This is exactly the fault the code alongside it claims to have fixed — it fixed it for app launch, not for the moment the owner actually flips the switch.

`useFrameScheme()` reads the stored theme exactly once, in a `useEffect(..., [])` that fires on mount: `createBiometricFlagStorage().getItemAsync(THEME_KEY).then(...)`. Its result feeds `frameColor = palette[frameScheme].bg`, which is the `backgroundColor` of the `SafeAreaView` that paints the `top/right/left` insets (App.tsx:134-137). The app body underneath does NOT go through this path — `ThemeProvider` (src/redesign-v2/design-system/theme.ts:67-73) keeps the live scheme in `useState` and hands `setScheme` out via `useThemeControl`, and `SettingsScreen.toggleTheme` (src/redesign-v2/more/SettingsScreen.tsx:142-149) calls `setScheme(next)` and only then writes storage. So the toggle repaints every screen instantly while App.tsx's frame keeps the value it read at launch. There is no listener, no polling, and no shared context between the two. Same mechanism causes a second, smaller artefact on every cold start in dark mode: `useState<'light'|'dark'>('light')` at line 71 means the strip paints light for one frame before storage answers.

**Suggested fix:** The frame already has a live source of truth one level down. Either lift `ThemeProvider` above the `SafeAreaView` in App.tsx and read `useTheme().color.bg` for the frame, or have `SettingsScreen.toggleTheme` publish through the same store App.tsx subscribes to. Reading storage once at mount cannot track an in-session change by construction.

---

## [major] One missing environment variable still silently gives the owner the entire old v1 app, with nothing on screen saying so

**Where:** `apps/mobile/App.tsx:103-107`

**Owner sees:** A tester or the owner opens the app on a dev client or a locally built APK where that one variable was forgotten, and gets the whole old interface — different Home, different Alerts, different everything — with no banner, no version marker, nothing telling them they are not looking at the product. They report bugs against an app nobody is shipping.

`isRedesignV2Enabled()` (419280e1:apps/mobile/src/redesign-v2/designVersion.ts:6) returns true only when `EXPO_PUBLIC_MOBILE_DESIGN_VERSION` is exactly 'v2'. Anything else — unset, misspelt, 'V2 ' with a stray character that trims fine but 'v-2' that does not — makes `RedesignV2App` undefined, and App.tsx:119-122 then requires and App.tsx:147-148 renders the v1 `NativeApp` instead. Silently. The audit blocker that raised this (docs/design/mobile-v2/AUDIT-2026-07-28.md, "An EAS production build would ship the OLD v1 interface") proposed two fixes: patch eas.json, and — "Better" — invert the default in designVersion.ts so no missing variable can downgrade the shipped UI. Only the first was taken. eas.json now carries `"EXPO_PUBLIC_MOBILE_DESIGN_VERSION": "v2"` in all three profiles (419280e1:apps/mobile/eas.json:17,36,55), which is why this commit's comment says "which is now every build profile" — but that is only true of builds that go through those three profiles. The device runbook in context/CURRENT_TASK.md still sets the variable by hand on the Metro command line, and a local `expo run:android` release build reads no eas.json env at all. This commit rewrote exactly these lines and left the silent fallback in place.

**Suggested fix:** Take the audit's second fix: default to v2 unless the variable explicitly says 'v1', so an absent variable can never downgrade the interface. Update designVersion.contract.test.mjs to match.

---

## [major] If a font asset fails to load the app sits on "Starting Veyviz" forever, with no error and no way out

**Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/RedesignV2App.tsx:516-522`

**Owner sees:** On the run of phones where the font load fails (low memory, a dev/OTA build fetching assets over a weak connection), the owner sees the Veyviz mark and a spinner and nothing else, however long they wait. Force-quitting and reopening does the same thing. Nothing tells them what went wrong or that they could try again.

`const [fontsLoaded] = useFonts({ Inter_400Regular, … })` discards the second element of the tuple, which is expo-font's error. The render below is `{fontsLoaded ? <ResolvedApp …/> : <SplashScreen />}`. On failure `fontsLoaded` stays false permanently, so the app renders auth/SplashScreen.tsx forever — an `ActivityIndicator accessibilityLabel="Starting Veyviz"` with no timeout, no retry, no message. Every network path in the app does have a deadline (services/mobileApiClient.ts:119-170 wires an AbortController to a setTimeout); this one gate in front of the whole app has none. The AppErrorBoundary in App.tsx does not help either — nothing throws, the promise simply never resolves happily.

**Suggested fix:** Take the error: `const [fontsLoaded, fontError] = useFonts({…})` and render `{fontsLoaded || fontError ? <ResolvedApp …/> : <SplashScreen />}`. The app in the system typeface beats an app that never opens.

---

## [major] The account sheet's Sign out button still lands under the gesture bar — the exact case the new safe-area helper was written for

**Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:151`

**Owner sees:** Tapping the account circle and reaching for "Sign out" — or, worse, for "Stay signed in" after being asked to confirm — either misses or triggers the phone's own swipe-up. The owner is left unsure whether they just cancelled or just signed out of a security app.

safeArea.ts's own docstring names the motivating bug: "Without the inset a sheet's last row - the last site in the scope list, the sign-out row in the account sheet - lands under the phone's gesture bar, where a press either misses or triggers a system swipe instead." The scope list was fixed (ScopeSelector.tsx:37, `paddingBottom: theme.spacing.md + bottomInset`). The account sheet was not: AccountSheet's panel View is `padding: theme.spacing.md` flat, inside a Modal pinned with `justifyContent: 'flex-end'` (line 142). AccountSheet is a Modal, so it draws in its own native window and never got App.tsx's SafeAreaView padding either before or after 0d7da7ff. Its last row is `<SecondaryButton label="Sign out">`, and in the confirm state it is `<SecondaryButton label="Stay signed in">` — the safe option is the one closest to the gesture bar.

**Suggested fix:** `const bottomInset = useScreenInsets().bottom;` and `paddingBottom: theme.spacing.md + bottomInset` on the sheet panel, matching ScopeSelector.tsx:37 and WorkspaceSwitcherSheet.tsx:71.

---

## [major] The camera total is pushed outside its tile, so the number reads as a standalone count again

**Where:** `apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:118`

**Owner sees:** On a normal phone the owner sees "198" with "of 210" cut off at the tile edge or spilling into the tile beside it — which is exactly the misreading (198 is all my cameras, nothing is wrong) the change was made to prevent. It gets worse, not better, as the font is enlarged, until the 1.3 threshold flips the row.

`valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 }` puts the 34px display value and the 11px caption side by side, and neither Text has `flexShrink`, `numberOfLines` or `adjustsFontSizeToFit`. React Native defaults flexShrink to 0, so the pair keeps its intrinsic width and overflows the tile. PortfolioHomeScreen.tsx:29-35 states its own measurement for the three-across row: "At 393dp each tile keeps roughly 83dp of label width". A three-digit value at 34px heavy is roughly 60dp on its own, leaving under 25dp for a caption like "of 210" that needs about 33dp. The screen only escapes the row layout above fontScale 1.3 (`METRIC_STACK_FONT_SCALE`), so at every normal and mildly enlarged setting the tile is still three across. The comment at MetricCard.tsx:73-76 says the caption was moved onto the value's baseline precisely because the old ordering "let '4' get read as a standalone total".

**Suggested fix:** Give the caption Text `flexShrink: 1` and `numberOfLines={1}`, or let the value shrink (`adjustsFontSizeToFit`, `minimumFontScale`) the way CameraPreviewCard's TileCaption already does.

---

## [minor] The "Show older" button this commit added to the shared boundary is wired to nothing, and would render above the list if it were

**Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:161-169`

**Owner sees:** The commit message says three capped screens now get a working button. They do not — Home's "Showing 50 · more not loaded" caption still has nothing pressable under it, and only Alerts has paging, via its own code. The next screen to adopt these props will put "Show older" above the newest row, where nobody scrolling a queue will look for it.

`hasMore`, `onLoadMore`, `loadingMore`, `emptyIcon` and `style` are all added as props and no redesign-v2 caller passes any of them (`git grep hasMore\|onLoadMore\|emptyIcon -- apps/mobile/src/redesign-v2` returns only this file and the v1 `native/` tree). AlertsListScreen.tsx:186-196 still hand-rolls its own "Show older" — the very duplication the new prop's comment says it replaces. Separately, the block sits before `{children(state.data)}`, so whenever it is eventually used the button renders at the TOP of the list, not under the rows it extends, despite the comment claiming it "sits under the sentence that raised it" (true only of the caption, which is also above the list).

**Suggested fix:** Either wire the capped screens to the new props and move the block below `{children(state.data)}`, or drop the four props and leave paging to the screens that own their cursor.

---

## [minor] A detail screen's trailing header control is now silently discarded

**Where:** `apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:50-63`

**Owner sees:** No visible effect today. The first detail screen that puts a control in its header — a share, an acknowledge, an "unavailable" badge — will find it vanishes with no error and no warning.

The new early return for pushed screens renders `{titleRow}` only. `trailing` — still accepted at line 17 and still forwarded by `AppShell.tsx:24` — is dropped on the floor whenever `onBack` is set. The parent version rendered `trailing` on every screen. No redesign-v2 screen passes `trailing` today (only v1 `native/screens/*` do), so nothing is broken right now; the prop is simply a lie on any pushed screen.

**Suggested fix:** Render `{trailing}` beside the title in the pushed-screen branch, or remove `trailing` from `TopBar`/`AppShell`'s prop types so a caller cannot pass something that is thrown away.

---

## [minor] "This alert could not be found" is presented with a green all-clear tick

**Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:22 and apps/mobile/src/redesign-v2/design-system/components/EmptyState.tsx:21`

**Owner sees:** An owner taps a push notification, lands on a screen with a big green tick, and reads that the alert cannot be found. The picture says all-clear while the words say something went missing — for a colour-blind user the tick shape is the loudest signal on the screen and it is the wrong one.

`emptyIcon = 'check'` is the default, and EmptyState draws it as `<Icon color={theme.color.healthy} name={icon} size={32} />`. The commit added the `emptyIcon` prop precisely so "a screen where nothing there is not good news" could pass a different shape, but `git grep emptyIcon` at this commit returns only the three lines inside ResourceBoundary itself — no screen passes it. AlertDetailScreen.tsx:325-326 therefore renders "This alert could not be found. / It may have been resolved or is outside your current scope." under a green healthy checkmark.

**Suggested fix:** Either default `emptyIcon` to a neutral shape and let genuinely-calm screens opt into `check`, or pass a non-reassuring icon from the not-found call sites (AlertDetailScreen, VehicleVisitDetailScreen).

---

## [minor] Every announcement added by this commit is Android-only; on an iPhone VoiceOver is still silent

**Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:71,133,146 · EmptyState.tsx:17 · ErrorState.tsx:28 · TextField.tsx:88`

**Owner sees:** The commit message says a screen reader is no longer silent on load, failure and empty. On an iPhone it still is: the tab loads, fails, or comes back empty and VoiceOver says nothing at all. On Android the fix works.

Every new announcement is `accessibilityLiveRegion`, which React Native documents as Android-only. iOS has no equivalent prop; VoiceOver needs `AccessibilityInfo.announceForAccessibility` (or focus management) to speak a change that did not move focus. `accessibilityRole="alert"` on ErrorState.tsx:29 likewise has no iOS trait behind it.

**Suggested fix:** Add a small shared hook that fires `AccessibilityInfo.announceForAccessibility` on the same state transitions when `Platform.OS === 'ios'`, and keep the live regions for Android.

---

## [minor] The "Show older" button renders above the rows, so a paging control sits where nobody looks for it

**Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:161-169`

**Owner sees:** When this is adopted, an owner scrolls to the bottom of fifty alerts, finds nothing there, and has to scroll all the way back to the top to load the next fifty. At a large font size that is a lot of scrolling — and most people will conclude fifty is all there is.

The block is placed before `{children(state.data)}` at line 169, so it renders at the top of the container, above every row. The comment at 157-160 says it "sits under the sentence that raised it" — true, but that sentence is itself at the top. No screen passes `hasMore`/`onLoadMore` to ResourceBoundary at this commit (AlertsListScreen.tsx:187 still hand-rolls its own), so this is currently unreachable code that will misbehave the first time it is wired up.

**Suggested fix:** Move the button below `{children(state.data)}`, or delete it until a screen actually passes the three props.

---

## [minor] A screen reader announces nothing when the app collapses into the error screen

**Where:** `apps/mobile/App.tsx:35`

**Owner sees:** A blind owner is mid-way through checking an alert, the app falls over, and their phone goes silent. Nothing tells them the screen changed or that a "Try again" button now exists — they have to swipe blindly to discover it.

When the boundary trips, the entire mounted tree is replaced by `<View style={styles.recovery}>`. That View has no `accessibilityLiveRegion`, no `accessible` grouping, and nothing moves accessibility focus onto it. TalkBack/VoiceOver focus was sitting on a node that has just been unmounted, so nothing is spoken and focus falls back to the top of an unfamiliar screen. Compare the privacy shield ten lines below, which does this correctly: `accessible`, `accessibilityLiveRegion="polite"`, `accessibilityRole="summary"`, `accessibilityViewIsModal` (App.tsx:98-104).

**Suggested fix:** Give the recovery container the same treatment the privacy shield already has: `accessible`, `accessibilityLiveRegion="assertive"`, and an `accessibilityLabel` carrying the title and body text.

---

## [minor] "Try again" can be a dead button that changes nothing no matter how many times it is tapped

**Where:** `apps/mobile/App.tsx:43`

**Owner sees:** The owner taps "Try again", the screen flickers and comes straight back, unchanged. They tap it again. Nothing they can do from inside the app will ever move past it, and the screen gives them no other route.

`onPress={() => this.setState({ failed: false })}` re-renders the identical children with no state reset, no remount key, and no attempt counter. The comment at App.tsx:8-12 says the boundary exists specifically to catch throws from the `require()`d interface modules during `VeyvizApp`'s render — those are deterministic. A module that throws on load throws again on the very next render, so the boundary re-trips instantly and the same screen repaints. There is no retry limit and no second affordance on the screen.

**Suggested fix:** Count retries and after the second one swap the button copy for the real instruction ("close the app fully and reopen it"), so the owner is not left tapping a control that cannot work.

---

## [minor] The crash screen is hardcoded light, so a dark-theme owner gets a full-screen white flash

**Where:** `apps/mobile/App.tsx:127-149`

**Owner sees:** An owner using the app in the dark hits a crash and gets a full-brightness white screen in the face. Same when a native alert or the keyboard appears over the dark interface.

`recovery`, `recoveryTitle`, `recoveryBody`, `recoveryButton` and `recoveryButtonLabel` are all frozen hex literals (#F3F5F9, #151A23, #5A6472, #2856FF, #FFFFFF). The boundary sits above `ThemeProvider` by design, so it genuinely cannot read the theme — but it also never reads the stored `THEME_KEY` that `RedesignV2App.tsx` reads at boot, so there is no path by which this screen can ever be dark. Colour contrast itself is fine (body 5.5:1, button label 5.4:1) — the problem is only the scheme. `apps/mobile/app.json` compounds it by pinning `userInterfaceStyle` to `"light"`, which also keeps native keyboards and `Alert.alert` dialogs light for a dark-theme owner (SettingsScreen.tsx uses `Alert.alert` for the fingerprint errors).

**Suggested fix:** Read the stored theme key once at App level (it is already read at boot in RedesignV2App) and pick the recovery palette from it; drop `userInterfaceStyle` to `"automatic"` or drive it from the stored choice.

---

## [minor] The privacy cover shown when the app is inactive no longer reaches the edges of the screen

**Where:** `apps/mobile/App.tsx:150-156`

**Owner sees:** When the owner swipes to the app switcher, the 'Protected while the application is inactive' card is a dark rectangle framed by white bars at the top and bottom instead of covering the screen. It looks broken rather than deliberate.

`privacyShield` is `StyleSheet.absoluteFillObject` on a `#07111f` dark background, but it is rendered _inside_ `SafeAreaView` (line 83, `edges={['top','right','bottom','left']}`), so it only fills the inset area. Previously `container` was also `#07111f`, so the inset strips matched and the cover read as full-bleed. This commit changed `container` to `#F3F5F9` (line 125) without touching the shield, so the dark cover now sits inside a light border.

**Suggested fix:** Either move the shield outside `SafeAreaView` (still inside `SafeAreaProvider`) so it genuinely covers the screen, or theme it with the same background as `container`.

---

## [minor] 'Try again' on the crash screen does nothing for the exact crash the boundary was written to catch

**Where:** `apps/mobile/App.tsx:43`

**Owner sees:** The owner taps the only button on the error screen and the screen redraws unchanged, with no indication anything happened. The body text does tell them to close and reopen the app, but the button invites a tap that is a dead end.

`onPress={() => this.setState({ failed: false })}` re-renders the identical `<VeyvizApp />` element. The failure the boundary's own comment at lines 8-12 names is a module that throws on load during `VeyvizApp`'s render (the `require('./src/redesign-v2/RedesignV2App')` at lines 75-79). That throw is deterministic: the remount re-runs the same `require`, throws again, `getDerivedStateFromError` fires again, and the owner lands back on the same screen. No state is cleared, no bundle is reloaded, nothing changes between attempts.

**Suggested fix:** Either make the button a real restart (`expo-updates` `reloadAsync()`, already an available path in an Expo app) or remove it and leave the 'close the app fully and reopen it' instruction as the single action.

---

## [minor] The new crash screen's "Try again" — and its written advice — cannot work for the crash the boundary was built to catch

**Where:** `apps/mobile/App.tsx:43`

**Owner sees:** If the app crashes on launch, the owner taps "Try again", nothing changes; they force-close and reopen as told, nothing changes; and we never find out it happened. They have a phone that cannot open the app and no next step.

The comment at App.tsx:10-12 says the boundary sits above `VeyvizApp` specifically so it can catch a module that throws while being `require()`d during that component's render (App.tsx:73 and 77). For exactly that class of fault, `onPress={() => this.setState({ failed: false })}` re-renders `VeyvizApp`, which re-runs the same `require`, which throws again — Metro clears a module's `isInitialized` when its factory throws, so the failure is reproduced, not cached away. The screen reappears instantly. The body copy's fallback, "close the app fully and reopen it" (App.tsx:39), reloads the same bundle and fails the same way. `componentDidCatch` is deliberately empty (App.tsx:23-28), so nothing is recorded, and the screen shows no app version, no build number, and no way to reach support. The copy is also slightly off in another way: it says "The app stopped part way through opening this screen", but this is the top-level boundary — when it trips there is no other screen left to go back to. The button does work for a transient fault, so this is not useless, just narrower than the two instructions on screen promise.

**Suggested fix:** Keep the button, but count retries — after the second identical failure swap the copy for something honest ("this is not clearing on its own") and surface the app version plus a support contact. If the empty `componentDidCatch` must stay for PII reasons, at minimum record a counter and the version, which carry no camera name or plate.

---

## [minor] Seventeen screens still drew in the phone's own font at this commit — the rule that catches it landed before the fixes did

**Where:** `apps/mobile/tools/checkV2Tokens.mjs:68`

**Owner sees:** At this commit, rows in Settings, text in the alert list, the Home cards and the More rows rendered in the phone's system font next to Inter everywhere else — a visibly mixed typeface. Already resolved downstream; flagged only so the owner knows the gate landed red and does not go chasing it now.

I extracted the committed tree with `git archive c4f8387f` into scratch (working tree untouched) and ran the commit's own `tools/checkV2Tokens.mjs` against it: exit 1, 22 sites in 17 files — `alerts/AlertsListScreen.tsx:115`, `more/SettingsScreen.tsx:174/218/285/335`, `home/PortfolioHomeScreen.tsx:136/160`, `more/MoreHubScreen.tsx:114/188`, `more/components/NotificationRow.tsx:67/75`, and others. So the documented gate command `node tools/checkV2Tokens.mjs` was red as of this commit. The same run against 419280e1 exits 0, so it was cleaned up later in the same session.

**Suggested fix:** None needed — it is green at 419280e1. Worth remembering as sequencing: land the fixes, then the gate, so the tree is never red in between.

---

## [minor] The tap-swallowing panel inside each bottom sheet is itself an unlabelled button to a screen reader

**Where:** `apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:143-145`

**Owner sees:** A screen-reader owner opening the site switcher meets an unnamed tappable region the size of the sheet before reaching the sites, and on iOS a subtree under an `accessible` parent is collapsed, which would put the site list out of reach entirely.

New in this commit: `<Pressable onPress={() => undefined} testID="scope-sheet" style={{...}}>` wraps the whole sheet body so a near-miss tap does not close it — a good fix for a real problem. But `Pressable` sets `accessible` true unless told otherwise, so this inert wrapper becomes an accessibility element covering the entire panel, with no `accessibilityRole` and no `accessibilityLabel`. The same shape now exists in WorkspaceSwitcherSheet.tsx:104-116.

**Suggested fix:** `accessible={false}` on the tap-swallowing Pressable in both sheets — it exists only to absorb touches.

---

## [minor] A mistyped proof-screen name in a dev build shows the crash screen instead of the app

**Where:** `apps/mobile/App.tsx:98-102 and :112`

**Owner sees:** Dev-only, no shipped build affected. An engineer who sets the proof screen variable to a name that is not in the registry gets "Something went wrong" on launch with no hint that a typo in an environment variable caused it.

`proofRequested = __DEV__ && Boolean(proofScreen)` (line 99) decides whether to `require` the harness module, but `isNativeStitchProofRequested` (src/native/proof/NativeStitchProofHarness.tsx:36-41) additionally requires `rawScreenId in SCREENS`. So any non-empty value loads the harness module, and the harness imports `../screens` and `../media/NativeLiveVideoSurface` — the same v1 barrel that reaches expo-video/react-native-webrtc and is the very thing this commit moved off the eager path. If that import throws, `AppErrorBoundary` catches it and the recovery screen is all the developer sees, even though `proofShowing` would have been false and the app was meant to fall through to the normal interface. The new comment at lines 108-111 reasons correctly about the _render_ fallback but the _module load_ still happens one line earlier.

**Suggested fix:** Gate the require on the same predicate that gates the render: hoist `rawScreenId in SCREENS` into a plain check (or import `NATIVE_STITCH_PROOF_SCREEN_IDS` type-only and test membership) before requiring the harness module.

---

## [minor] The commit claims 200KB of the old v1 app is no longer shipped; it still is, in every store build

**Where:** `apps/mobile/App.tsx:116-118`

**Owner sees:** Nobody's download gets smaller. The old v1 app is still inside the app the owner installs from the store — it is just not run. Anyone reading this comment later will believe the old interface was removed from the shipped build and plan on that, and they will be wrong.

The comment states the lazy require "keeps 200KB of the v1 interface out of the graph entirely whenever v2 is the interface being shown, which is now every build profile", and the commit message repeats it. That is not what a deferred `require()` does under Metro. `metro.config.js` (419280e1:apps/mobile/metro.config.js:41-78) is the Expo default plus resolver/watchFolder tweaks — no custom serializer, no tree shaking. Metro collects every `require('<literal>')` it finds while walking the AST, including calls inside a function body and inside a conditional, and serialises that module into the bundle regardless. `apps/mobile/src/native/NativeApp.tsx` is 208,108 bytes and its whole import graph is still in the shipped JS. What actually changed is that the module is no longer _evaluated_ at launch. That is a real win (faster start, and it is what unblocked the seven tests), but it is not the win the comment claims.

**Suggested fix:** Correct the comment to say the module is no longer evaluated at launch, not that it is out of the bundle. If the 200KB is actually meant to stop shipping, v1 has to be deleted or moved behind a real bundle split — a deferred require will never do it.

---

## [minor] If the interface fails to load, 'Try again' can never work, but the screen tells the owner to try again

**Where:** `apps/mobile/App.tsx:44-50`

**Owner sees:** On a phone whose dev client is missing a native module, the owner sees a polite error card and a Try again button. Tapping it does nothing visible. Force-closing and reopening does nothing either, contrary to what the card just told them. They are stuck with no working next step.

This commit moved the last eager interface import into the render body (App.tsx:119-122), so all three interface modules are now required during `VeyvizApp`'s render. A module that throws on load therefore lands on `AppErrorBoundary`, which shows "The app stopped part way through opening this screen. Nothing you have saved is affected. Try again, and if it keeps happening, close the app fully and reopen it." (App.tsx:40-43). `Try again` is `onPress={() => this.setState({ failed: false })}` — it re-renders the same component, which re-runs the same `require`, which throws again. Metro's module registry marks a factory that threw with `hasError` and rethrows on every subsequent require, so the retry cannot succeed even in principle, and closing and reopening the app re-runs the identical import. This is the exact failure the commit is written around (expo-video throwing where the native module is absent — the un-rebuilt dev client described in context/CURRENT_TASK.md). It is strictly better than the pre-commit behaviour, where the same failure took down the module before any boundary was mounted; but the copy now promises a recovery the code cannot deliver.

**Suggested fix:** Track a retry counter in the boundary state; after the first failed retry, change the body copy to say the app cannot open on this build and stop offering the button, rather than repeating advice that is known not to work.

---

## [minor] The interface-selection branch this commit rewrote is not covered by any test

**Where:** `apps/mobile/App.tsx:143-149`

**Owner sees:** Green render suites do not prove which interface the app opens with. If a later edit gets that branch wrong, the first person to find out is whoever launches the app on a phone.

The two suites the commit unblocked import named exports only — `import { AppErrorBoundary } from '../../../App'` (tests/render/v2/app-error-boundary.render.test.tsx:6) and `import { useFrameScheme } from '../../../App'` (tests/render/v2/app-frame-scheme.render.test.tsx:14). Grepping the committed tree for any import of App's default export or of `VeyvizApp` returns nothing else. So the three-way branch, the new `proofShowing` variable, the lazy `require`, and the new `: null` arm all have zero coverage. The commit's own reasoning — that the harness can load and still decline to render, so the branch must key off `isNativeStitchProofRequested` and not the module's presence — is a correct and non-obvious argument, and nothing proves it holds. Separately, the `: null` arm at line 149 is unreachable as written, because `NativeApp` is undefined on exactly the conditions (`proofShowing || RedesignV2App`) that the two arms above it already consume; it exists only to satisfy the `| undefined` type.

**Suggested fix:** One small suite that renders the default `App` export with the three env permutations (proof screen set, v2 set, neither) and asserts which interface mounts. It also tells you whether the `: null` arm is reachable, and if it is not, delete it and narrow the type instead.

---

## [minor] Disabled "Show older" and every other secondary button fade to unreadable — the same defect the primary button was fixed for

**Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/design-system/components/SecondaryButton.tsx:36`

**Owner sees:** An owner paging past the first fifty alerts taps "Show older"; while the next page loads the button washes out to barely-visible grey. Outdoors, or for an older user, it looks like the button vanished rather than that it is working.

`opacity: disabled ? 0.5 : pressed ? 0.9 : 1` applies to the whole button including its label. design-system/components/PrimaryButton.tsx:38-42 carries the reasoning for why this is wrong and fixes it there: "A translucent disabled state (opacity 0.5 over the blue fill) blends with whatever sits behind the button and drops to ~2.25:1 - unreadable outdoors" — it swaps to solid inert colours (`theme.color.surface2` fill, `theme.color.text3` text). SecondaryButton never got the same treatment, and it is the component behind AlertsListScreen.tsx's `disabled={state.refreshing}` "Show older" control.

**Suggested fix:** Mirror PrimaryButton: drop the wrapper opacity and set solid disabled colours — `borderColor: theme.color.border, color: theme.color.text3` — keeping opacity for the momentary pressed feedback only.

---
