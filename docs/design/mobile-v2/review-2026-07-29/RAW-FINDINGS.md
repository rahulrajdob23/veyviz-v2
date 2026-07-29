# Mobile V2 — raw review findings, 2026-07-29

Auto-generated from workflow journals. **PRE-VERIFICATION** — the adversarial refute pass had not
finished when this was captured, so a share of these will be knocked down. Do not treat as a worklist
until verified. Full agent payloads: artifacts/mobile-v2-2026-07-29/workflow-agent-results.json

Raw: 242 findings, 242 unique by (file,title).

## BLOCKER (11)

### Every token renewal throws the owner out of whatever screen they were on and blanks the app to a loading skeleton

- **Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:305 (with :359 and :361)`
- **Owner sees:** About every quarter of an hour of continuous use, the app goes blank to a grey skeleton for a second and then reopens on Home. An owner reading an alert, watching a camera, or halfway through a plate search loses the screen and has to navigate back. It looks like the app crashed and restarted.
- **Fix:** Only show the skeleton when there is nothing to show yet: guard line 305 with something like `if (loaded.status !== 'ready') setLoaded({ status: 'loading' })`, so a renewal silently re-fetches under the already-rendered app instead of tearing it down.

The commit introduces a renewal timer (useAuthController.ts:445) that replaces `session` with a new object roughly a minute before expiry. `AuthenticatedApp`'s bootstrap effect lists `session` in its dependency array (line 359) and its very first statement is unconditional: `setLoaded({ status: 'loading' })` (line 305). Line 361 then returns `<View><LoadingSkeleton lines={4} /></View>` _instead of_ the `<ServicesProvider>/<RootNavigator>` subtree returned at line 428. That unmounts `NavigationContainer` entirely, so the whole navigation state — which tab, which detail screen, any open live stream — is destroyed and rebuilt at Home. Before this commit `session` never changed after sign-in, so the effect never re-ran and this path was unreachable; the renewal timer is what makes it fire on a schedule. The same thing happens on the foreground path (useAuthController.ts:424) whenever `bootstrapForForeground` returns a refreshed session.

### A failed refresh on an empty list now shows a green "all clear" instead of the failure — the error is swallowed

- **Where:** `apps/mobile/src/redesign-v2/state/resourceState.ts:76 (with apps/mobile/src/redesign-v2/state/useResource.ts:32-34)`
- **Owner sees:** The owner's Alerts tab has been quiet (zero alerts). The phone drops off Wi-Fi, or the API returns a 500. The tab keeps showing a green tick and "No alerts right now — nothing needs reviewing for the places you can see." There is no "you're offline", no "could not load", nothing to press. Before this commit the same failure showed an error with a Try again button. A security app is now saying all-clear at the exact moment it cannot see anything.
- **Fix:** Move the empty check after the stale check, or carry the flag through it: `if (input.isEmpty?.(data)) return { ...base, status: 'empty', data, stale: Boolean(input.isStale) };` and have ResourceBoundary render the stale banner (or an offline/error state) above the empty panel rather than a bare all-clear. Add the empty+stale contract case.

`keepLastGood` holds the last good payload and marks it stale: `return statusForError(next.error) === 'error' ? { ...previous, stale: true } : next;` (useResource.ts:34). A dropped connection produces `requestFailed` with code `request_failed`, which `statusForError` maps to `'error'`, so the held result is returned. `resolveResourceState` then runs `if (input.isEmpty?.(data)) return { ...base, status: 'empty', data };` (resourceState.ts:76) — the empty branch comes BEFORE the truncation and stale branches and drops the `stale` flag entirely. It also never reaches the `isOffline` branch, because that only fires on `!input.result.ok`. Result: `ResourceBoundary` renders `<EmptyState icon="check" …/>` — the healthy-green check — with no stale banner, no offline notice and no retry. The three new contract tests cover partial+stale and stale, and none covers empty+stale, so the gate stays green.

### The tenant slug is still the business name on all three sign-in screens, so the owner's first three screens read "kgf-studio"

- **Where:** `apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:205`
- **Owner sees:** Signing in, the owner types their email and gets a card reading "kgf-studio" with a "K" avatar. The password screen is titled "kgf-studio". Every time they come back to the phone, the lock screen greets them with "kgf-studio" in the biggest type on the page. The commit removed that string from Home and the More hub and left it on the three screens the owner sees most often.
- **Fix:** Filter at the boundary, not at one consumer: run `humanWorkspaceLabel` inside `discover` before the list leaves the controller (and inside `createSelectedAccount`), so `tenantLabel` can never hold the slug. Screens then fall back to their existing no-name behaviour — the password screen leads with the email, the unlock screen greets no one.

This commit added `humanWorkspaceLabel` (useAuthController.ts:58-62) precisely because discovery sends the tenant id as the label, and applied it in exactly one place: the `workspaces` state (useAuthController.ts:272-274 and :309-313). The value the auth screens actually render travels a different path and is never filtered. `discover` returns the unfiltered list — `return { ...result, data: { tenants } };` (useAuthController.ts:275) — AccountDiscoveryScreen renders `{tenant.displayLabel}` (:205) and `<Avatar name={tenant.displayLabel} />` (:194), then passes `tenantLabel: tenant.displayLabel` into `onSelectTenant` (:180), which `selectAccount` stores verbatim as `SelectedAccount.tenantLabel` (useAuthController.ts:465-481, no filter). AuthNavigator then feeds that stored label to `PasswordLoginScreen tenantLabel=` (AuthNavigator.tsx:37 → PasswordLoginScreen.tsx:73,84) and to `FingerprintUnlockScreen workspaceName=` (AuthNavigator.tsx:81 → FingerprintUnlockScreen.tsx:192,202), where it is the largest text on the screen. The commit also added a `displayName` prop and a `SelectedAccount.displayName` field to demote the workspace to a supporting line — but nothing ever populates either: `selectAccount` is only ever called with `{tenantId, tenantLabel, email}` (useAuthController.ts:465-470, AuthNavigator.tsx:24-28), and AuthNavigator.tsx:79-85 never passes `displayName`. So `displayName ?? workspaceName` is always `workspaceName`. This is not speculation about the wire: services/api-gateway/src/api/mobile/mobile-auth.service.ts:83-86 maps `displayLabel: candidate.displayName`, and mobile-auth.service.spec.ts:140-161 pins the production case — "the api-gateway pod is not given TENANT_DISCOVERY_CONFIG_JSON" — asserting `displayLabel === tenantId`.

### Camera availability tells the owner that broken (or unreadable) cameras are "paused, not down" — and Home calls the same cameras "Not working properly"

- **Where:** `apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:624 (with apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:322-324,350)`
- **Owner sees:** Open Insights on a tenant whose camera health the backend cannot read and the card says, at the same time, that no cameras are available (big red 0%) and that every one of them was deliberately paused and is fine. Home says those cameras need attention. Two screens of one app give the owner opposite stories about the same five cameras, and the Insights one invents an owner action ('you paused these') that the product has no concept of.
- **Fix:** Drop the invented 'paused' state. Rename the field to what the wire means — cameras whose health is degraded or unreadable — and say so: "N not reporting normally", tone warning, matching SiteOverviewScreen.tsx:31. If a genuine paused state is wanted, it needs a wire field first.

`projectCameraAvailability` maps the wire's `degraded` status onto a field it names `paused` (analyticsProjection.ts:350 `paused: count('degraded')`), and the screen prints it as a reassurance: "Offline is not the same as paused — ${cameras.paused} are paused, not down." Nothing on the wire carries a paused state. `MobileAnalyticsCamera['status']` is only `'online' | 'offline' | 'degraded'` (services/veyvizPorts.ts:102), and the server produces `degraded` as its catch-all: services/mobile-experience/src/projection.ts:70-74 is `rawStatus.includes('offline') ? 'offline' : rawStatus.includes('online')||rawStatus.includes('healthy') ? 'online' : 'degraded'` — so a missing status field, or a literal 'unknown', becomes `degraded`. The same app already reads that value the opposite way: apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:31 renders `degraded: { tone: 'warning', icon: 'attention', label: 'Not working properly' }`, and home/homeProjection.ts:159-163 and home/attentionRanking.ts:162 both count degraded as a fault worth putting on the attention list. The card also excludes those cameras from `available` (only `count('online')` counts), so the same block prints "0 of 5 cameras available" in a red 0% ring (cameraRingColor, line 438: `percentage < 60 → danger`) directly above "5 are paused, not down".

### New spec test asserts an aggregate value the shipped code still refuses to produce — this test cannot pass

- **Where:** `services/mobile-experience/src/mobile-experience.service.spec.ts:908-914 (paired with services/mobile-experience/src/mobile-experience.service.ts:1053-1090)`
- **Owner sees:** Nothing changes for the app owner today — the alerts screen for a principal with no resolved camera scope will still silently claim 'we counted everything, the answer is zero' instead of telling them the count could not be determined, which is exactly the false-precision bug this work was meant to fix. Separately, whoever runs the test suite next will hit a red test with no code change of their own to blame — the failure was checked in by this commit's author, not caused by them.
- **Fix:** Either delete/skip this test until the schema widening lands (and track it in the remaining-work list instead), or scope the fix down to only what CAN ship now: keep emptyAlertsList returning 'complete' and remove the aspirational test, so the committed diff is internally consistent between test and code.

The new test reads:

```
it('marks the alert aggregate unavailable instead of claiming zero when no camera scope resolves', async () => {
  const { service, send } = createService();
  const result = await service.alerts(listRequest(principal({ allowedCameraIds: [] })));
  expect(send).not.toHaveBeenCalled();
  const aggregate = (result.meta as { aggregate?: { completeness?: string } }).aggregate;
  expect(aggregate?.completeness).toBe('unavailable');
});
```

But `alerts()` still routes an empty camera scope through `alertsForCameraIds` -> `emptyAlertsList(request.query)` (service.ts:141-148), and `emptyAlertsList` still hard-codes `completeness: 'complete' as const` at line 1088. The author's own added comment directly above that line admits this: "KNOWN LIE, deliberately left in place for now... it cannot land alone: MobileV1AlertAggregateSchema... types this as z.literal('complete')... Emitting 'unavailable' therefore turns GET /api/mobile/v1/alerts/aggregate into a 500". So the code intentionally still returns 'complete', while the test that was just added asserts 'unavailable'. This is not a passing regression test for a fix — it is a test written for a fix that was explicitly not shipped in this diff, sitting in the suite as a guaranteed failure until the contract schema, the two mobile-app widenings, and a gateway spec (all named in the comment) land together.

### Picking one site on Live makes the Business page report the whole business as having one site

- **Where:** `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:232`
- **Owner sees:** An owner with six sites picks "Reception" on the Live tab, then later opens Home and taps the business name. The page headed with their business name and logo tells them they have 1 site, lists one site card, and calculates "All clear" for the entire business from that one site — while five other sites, their cameras and their alerts are simply not counted and nothing says so.
- **Fix:** Keep the scope out of the business-wide facts: pass the full `sitesResult.data` into `projectHome` for `siteCount`/site list purposes and carry the scoped site separately, or stop routing the scoped model into BusinessOverviewScreen and give it its own unscoped load.

The loader now narrows the site list to the stored scope: `const sites = siteId ? sitesResult.data.filter((site) => site.id === siteId) : sitesResult.data;` and passes that narrowed array into `projectHome({ ..., sites, ... })` (HomeNavigator.tsx:252). `projectHome` derives the portfolio-wide site count from exactly that array — `const siteCount = !capped.sites && sites.length > 0 ? sites.length : null;` (homeProjection.ts:264) — and that single number is what the Business page prints: `<MetricCard label="Sites" value={model.siteCount} />` (BusinessOverviewScreen.tsx:129). The same narrowed array also drives the business-wide status pill, `const tone = toneForBusiness(model.sites);` (BusinessOverviewScreen.tsx:100), and the "Sites" list beneath it (BusinessOverviewScreen.tsx:147). The comment sitting directly above the tile still asserts the opposite — "Every site the business has, not just the ones listed below" — which was true before this commit and is false after it. The scope is global and persisted across launches (state/ScopeContext.tsx:37-66), so this is the steady state for anyone who has ever picked a site, not a transient.

### Picking one site anywhere in the app turns Home and the Business screen into a one-site view that still speaks for the whole business

- **Where:** `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:232`
- **Owner sees:** An owner filters Live to "Reception", goes back to Home, and Home now describes only Reception while looking exactly like the whole-business screen. Tapping the business badge opens a screen headed with the business name that says "Sites 1" for a business with six, lists one site card, and can show a green "All clear" badge for a business whose other five sites were never looked at. The filter survives closing the app, so it reads as permanent truth rather than a filter.
- **Fix:** Keep `sitesResult.data` as the site list and `siteCount`, and pass the scope down as a separate field so the screens can either say "Showing Reception only" or ignore it (Business overview should always answer for the business). At minimum `siteCount`, `toneForBusiness` and the `Sites in {business}` header must be computed from the unfiltered list.

`const sites = siteId ? sitesResult.data.filter((site) => site.id === siteId) : sitesResult.data;` — the narrowed array is what is handed to `projectHome({ sites })`. `homeProjection.ts:264` then computes `const siteCount = !capped.sites && sites.length > 0 ? sites.length : null`, so `siteCount` becomes 1. `BusinessOverviewScreen.tsx:129` renders `<MetricCard label="Sites" value={model.siteCount} />` and `BusinessOverviewScreen.tsx:100` computes `toneForBusiness(model.sites)`, whose rule is `sites.length > 0 && sites.every(site => site.tone === 'healthy')` → the "All clear" pill. Neither has any idea a filter was applied. Nothing on either screen names the scope: `HomeHeader.tsx` renders only the business name and the switcher action, and `PortfolioHomeScreen.tsx` still titles the tiles "Portfolio status" and the list `Sites in {businessName}`. The scope is persisted per workspace (`state/ScopeContext.tsx`, `veyviz.mobile.v2.scope.<tenant>`) and restored on relaunch, so once the owner picks a site on Live, Plates or Recordings, Home stays narrowed indefinitely. `summariseAttention` also drops to `Your site looks normal.` because `siteCount === 1`.

### The v1 app's own bottom tab bar and the "Enter dashboard" button now sit behind the Android system navigation bar

- **Where:** `apps/mobile/App.tsx:120`
- **Owner sees:** On a build without the v2 flag, the row of tabs at the bottom of the app is now partly underneath the phone's own navigation bar or gesture pill. Taps meant for a tab land on the system bar instead, and on the site-picker screen the "Enter dashboard" button - the only way forward - is the thing sitting under it.
- **Fix:** Keep the fix but move the inset to the two places that lost it: add paddingBottom: insets.bottom (via design-system/safeArea.ts useScreenInsets) to BottomNavigation's container and to SiteSelectionScreen's footer. Or gate the edge list on isRedesignV2Enabled() so v1 keeps 'bottom'.

The commit removed 'bottom' from the app shell's SafeAreaView: `edges={['top', 'right', 'left']}`. The justification holds only for React Navigation's BottomTabBar, which is the v2 interface. But App.tsx renders `<NativeApp />` whenever `isRedesignV2Enabled()` is false, and that is the default - designVersion.ts returns true only when EXPO_PUBLIC_MOBILE_DESIGN_VERSION is exactly 'v2'. The v1 interface draws its own bottom bar, OperationalNavigation.tsx:199 -> BottomNavigation.tsx:60-69, whose container style has `paddingVertical: spacing.unit` and no safe-area padding at all. Same for SiteSelectionScreen.tsx:335 -> the `footer:` style at line 593 (`flexShrink: 0, paddingHorizontal: 15, paddingVertical: 15`), which carries the primary "Enter dashboard" action. Both relied entirely on the SafeAreaView bottom edge this commit deleted. Expo SDK 54 (@expo/metro-runtime ~6.1.2) forces Android edge-to-edge, so insets.bottom is ~24dp on gesture nav and ~48dp on three-button nav - roughly the height of the v1 tab bar itself.

### A screen-reader owner cannot reach anything inside the site picker, the account sheet, or the business switcher — all three read as one button called "Close"

- **Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:129-132 (also RedesignV2App.tsx:139-142 and auth/WorkspaceSwitcherSheet.tsx:96-99)`
- **Owner sees:** An owner using TalkBack or VoiceOver opens the site switcher and hears one thing: "Close scope selection, button". There is no way to hear or choose a site. Same for the account sheet — they cannot hear who is signed in, cannot switch business, and cannot sign out. The only thing the gesture does is shut the sheet again.
- **Fix:** Move the scrim out from around the content, exactly as AlertFilterSheet already does: render `<Pressable accessibilityLabel="Close …" style={{flex:1, backgroundColor: scrim}}/>` as a sibling followed by the sheet `<View>`, instead of nesting the sheet inside the scrim Pressable. Drop the inner tap-swallowing Pressable at the same time — with the scrim no longer wrapping it there is nothing to swallow.

In all three sheets the dimmed backdrop is a `<Pressable accessibilityLabel="Close scope selection" style={{flex:1 …}}>` that WRAPS the sheet body, rather than sitting beside it. React Native 0.81.5's Pressable defaults `accessible: accessible !== false` (verified in node_modules/react-native/Libraries/Components/Pressable/Pressable.js:245), and an accessible view groups its whole subtree into a single accessibility element carrying the parent's label. So the site rows in ScopeSelector, the "Switch business" rows and the two-step Sign out in AccountSheet, and every row of WorkspaceSwitcherSheet are all swallowed into one node announced as "Close scope selection" / "Close account" / "Close account switcher". The repo already has the correct shape in two other sheets: alerts/components/AlertFilterSheet.tsx:132-137 and live/components/LiveFilterSheet.tsx:75-80 both render the scrim as a SIBLING `<Pressable style={{flex:1}}/>` above the sheet View, so their contents stay individually focusable.

### Dropping the app's bottom safe-area edge put every sign-in screen's bottom controls into the phone's gesture/nav bar

- **Where:** `apps/mobile/App.tsx:119`
- **Owner sees:** On a phone with the three-button navigation bar, the "Not now" button on the fingerprint offer, the "Switch account" link on the unlock screen and the "Protected by end-to-end encryption" line all sit behind the system bar. On a gesture-bar phone they sit in the swipe strip, so reaching for them swipes the app away instead. This is the very first screen a new owner meets, and it regressed in the same commit that fixed the tab bar.
- **Fix:** Add `paddingBottom: theme.spacing.X + useScreenInsets().bottom` to the three auth screens' scroll content (the same one-line change ScopeSelector and LiveFilterSheet already carry), or put a `bottom`-edge SafeAreaView around the AuthNavigator only.

0d7da7ff changed the app-wide frame from `edges={['top','right','bottom','left']}` to `edges={['top','right','left']}`. The comment at App.tsx:110-118 justifies it (React Navigation's BottomTabBar already adds insets.bottom) and names the compensating path: "Screens that render outside the tab bar (auth screens, full-screen sheets) add their own paddingBottom: insets.bottom where they need it instead." No auth screen does. `git grep useScreenInsets` at 0d7da7ff returns exactly four files: WorkspaceSwitcherSheet, ScopeSelector, FullscreenLiveScreen, LiveFilterSheet. The three screens that own the sign-in flow use fixed padding only — BiometricEnrollmentScreen.tsx contentContainerStyle `paddingVertical: theme.spacing.xl` (32), FingerprintUnlockScreen.tsx `paddingBottom: theme.spacing.lg` (24), PasswordLoginScreen.tsx `padding: theme.spacing.md` (16) — and the first two use a `flex: 1` spacer that deliberately pushes their buttons to the very bottom. Expo SDK 54 (package.json: expo ~54.0.35) is edge-to-edge on Android, so insets.bottom is real: ~24dp with gesture nav, 48dp with three-button nav. Before this commit the SafeAreaView bottom edge covered all of them.

### Home silently answers for one site — a 6-site business reads "Your site looks normal."

- **Where:** `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:146-147, 232 (with home/homeProjection.ts:264, home/attentionRanking.ts:246-248, home/components/HomeHeader.tsx:39)`
- **Owner sees:** The owner taps "Reception" on the Live tab once, maybe weeks ago. From then on, every time they open the app the first screen says "Your site looks normal", shows one site card, and reports a handful of alerts and cameras — while five other sites and seventy-odd alerts sit outside what the screen is counting. Nothing anywhere on Home says it is only talking about Reception, and the Business page they tap through to says the business has 1 site.
- **Fix:** Either put the same scope control every other tab root has into HomeHeader, or render the one-line disclosure the Insights overlay and Plates card already use ("Showing Reception — these numbers cover one site") whenever `scope.kind === 'site'`. `summariseAttention` should not say "Your site" / "All N sites" from a scoped site list at all.

0d22b5bb made Home obey the app-wide site scope: `const scopedSiteId = scope.kind === 'site' ? scope.siteId : undefined;` (HomeNavigator.tsx:147) is fed to getCameras / getAlerts / getAlertAggregate, and `const sites = siteId ? sitesResult.data.filter((site) => site.id === siteId) : sitesResult.data;` (line 232) narrows the site list too. The commit's own comment names the old defect as "with nothing on the screen saying it was answering a wider question than the one just asked" — but no disclosure was added. Home is the one tab root that does not render TopBar/ScopeSelector: PortfolioHomeScreen draws `HomeHeader`, which contains only the business badge, Insights and the notification bell (HomeHeader.tsx:39 onward). Downstream, `siteCount = !capped.sites && sites.length > 0 ? sites.length : null` (homeProjection.ts:264) becomes 1, and `summariseAttention` prints `if (siteCount === 1) return 'Your site looks normal.';` (attentionRanking.ts:247). Business overview, reached from that same header, then renders `<MetricCard label="Sites" value={model.siteCount} />` = 1. The scope is persisted to device storage per workspace (state/ScopeContext.tsx, `veyviz.mobile.v2.scope.<workspace>`), so a site picked once on the Live tab survives app restarts. Two other surfaces changed in this same session do disclose the identical narrowing — InsightsOverlay.tsx:73-77 (`Showing ${site.siteName} — insights cover one site at a time`) and PlatesNavigator.tsx:117-120 — so Home is the outlier, not the pattern.

## MAJOR (133)

### New session-renewal and reauth logic shipped with zero test coverage

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:338-1358`
- **Owner sees:** The bug this commit fixes (screens dying about 15 minutes after sign-in, fingerprint unlock reviving an already-dead session) is real and the fix looks right by reading, but nothing in the repo would catch a future regression: a change that flips the offline-vs-rejected branching could start signing the owner out on a bad Wi-Fi signal instead of only on a real token refusal, or the promise Settings waits on before it will let the owner turn off fingerprint unlock could silently stop resolving. All of the gates recorded as green in context/CURRENT_TASK.md still pass, because none of them exercise this code.
- **Fix:** Add a contract test for useAuthController covering refreshSession dedup via sameSession, revalidateSession offline-vs-rejected branching, and the requestReauth and settleReauth pending-promise contract Settings relies on.

This commit adds and rewrites significant session logic: refreshSession, revalidateSession (an offline-vs-rejected split that decides whether the owner is signed out), sameSession (identity dedup on published session state), a rewritten requestReauth that now returns a promise resolved later by settleReauth (Settings depends on this to gate turning fingerprint unlock off), switchWorkspace, and new push registration wiring in apps/mobile/src/redesign-v2/push/registerDeviceForPush.ts (82 new lines). The commit changes zero test files (git show 631b911c stat lists 9 files, none test or spec). The one auth test file that exists, apps/mobile/src/redesign-v2/auth/authFlow.contract.test.mjs, was read in full and only exercises the pure resolveLaunchDestination routing function, asserting nothing about any of the above. A repo-wide grep for refreshSession, revalidateSession, switchWorkspace, sameSession, requestReauth and registerDeviceForPush across every test and spec file in redesign-v2 returns nothing.

### This commit checks in a test that fails against the code it ships with — the light-appearance assertion has nothing behind it for five more commits

- **Where:** `apps/mobile/src/native/NativeApp.contract.test.mjs:329 (new assertion), apps/mobile/app.json:9 (unchanged by this commit)`
- **Owner sees:** Not user-visible by itself, but it means the project's own gate ("Contract 677/677") could not have been green immediately after this commit landed — running the test suite at this exact commit reports a failure the commit message never mentions. Anyone bisecting a later regression to this commit, or trusting a per-commit green gate as the standing rules require, is misled: the test was red here and stayed red for four more commits before the app.json fix caught up.

The test was rewritten from `assert.equal(config.expo.userInterfaceStyle, 'dark')` to `assert.equal(config.expo.userInterfaceStyle, 'light')`, reading the value straight out of the committed `app.json`. But this commit's diff never touches `app.json` — `git diff 8b5a74ca~1 8b5a74ca -- apps/mobile/app.json` is empty, and the blob at 8b5a74ca still has `"userInterfaceStyle": "dark"` on line 9. So at this exact commit, running this test file fails: the code says dark, the test demands light. Walking the history, `app.json` isn't actually flipped to `"light"` until commit c4f8387f, five commits later (f2d038a7, 631b911c, 9b074caf, cdd30e52 sit in between, none of which touch app.json). This is also unrelated to the commit's own stated scope (video player + cross-tab nav) — it reads like a test edit from a different in-flight track that got swept into this commit's staging.

### The headline fix — a working sign-in button on every dead-end screen — ships with zero tests

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:47-53`
- **Owner sees:** If `useOptionalServices()` ever returns null for one of those nine screens (e.g. a screen mounted outside the ServicesContext provider, or the provider value shape drifts), the retry button silently disappears again and the owner is back to the exact dead end this commit claims to have closed — and nothing in CI would catch it.

The whole point of this commit, per its own message, is the nine screens that showed 'Sign in again' with no button. The fix is: `const reauthenticate = onReauthenticate ?? (services ? () => void services.onRequestReauth() : undefined);` — falling back to a services-context call when a screen didn't wire its own handler. No test file exists for ResourceBoundary.tsx (checked `git ls-files` — only a doc audit file references it, no `.test.`/`.spec.` file). Neither branch of the fallback (services present vs. `useOptionalServices()` returning null, i.e. rendered outside the provider) is exercised anywhere in the diff. The two contract tests this commit adds (`freshness.contract.test.mjs`, `resourceState.contract.test.mjs`) test unrelated pure helpers, not this component or this behaviour.

### 'Keep the list on a failed refresh' is untested at the only place it lives — the hook itself

- **Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:31-41`
- **Owner sees:** A screen whose loader isn't memoized correctly (or is re-created with new deps on every render) would defeat `previous.loader === loader`, silently reverting to 'always trust the newest failed result' — the owner's list would blank out on a network hiccup again, exactly the bug this commit says it fixed, with no test that would ever catch the regression.

`keepLastGood` and the loader-identity tracking (`previous?.loader === loader`) are the actual mechanism for the second half of the commit's title. There is no test file for `useResource.ts` (confirmed via `git ls-files`) — none existed before this commit and none was added. The commit instead adds tests for `resolveResourceState`'s new `stale` flag and the newly-exported `statusForError` classifier in `resourceState.contract.test.mjs` — real tests, but they only prove the _labelling_ function works, not that `useResource` actually retains the previous payload across a failed poll, or that its loader-identity check (`previous.loader === loader`) behaves correctly across the reload()/attempt-change path. The code comment even flags the load-bearing assumption this leaves unverified: '`loader` is the dependency; every call site already wraps it in useCallback with the correct inputs' — an assumption about ~9+ call sites that no test checks.

### The whole account sheet collapses into one "Close account" button for a screen-reader user — Sign out and Switch business cannot be reached

- **Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:139`
- **Owner sees:** An owner using TalkBack or VoiceOver opens the account circle and hears only "Close account". They cannot hear who is signed in, cannot switch to their other business, and cannot sign out — the sheet the commit added specifically to make sign-out deliberate is the one thing they can no longer do.
- **Fix:** Put `accessible={false}` (and `importantForAccessibility="no"`) on the inner swallow Pressable, and give the scrim `accessibilityRole="button"` while making the sheet a sibling of the scrim rather than its child.

The new AccountSheet wraps its entire body in two React Native `Pressable`s. The outer scrim at line 139 carries `accessibilityLabel="Close account"` and contains the sheet; the inner tap-swallow at line 145 is `<Pressable onPress={() => undefined}>` with no label and no role. RN's `Pressable` defaults to `accessible={true}` — it is never set to false here. On iOS an `accessible` view is a leaf: its descendants stop being individually focusable, so VoiceOver sees one element labelled "Close account, button" covering the screen and never reaches the identity row, the Switch business rows (line 202), or the Sign out / Yes, sign out / Stay signed in controls (lines 246-259). The inner Pressable is additionally an unlabelled focusable button. The author already knew the fix — `accessible={false}` is used correctly three lines' worth away in this same commit (FingerprintUnlockScreen.tsx:176) and in Avatar.tsx:23. WorkspaceSwitcherSheet.tsx:75 carries the identical shape, so the same guard fixes both.

### "Sign out" sits inside the Android gesture-bar strip at the very bottom of the screen

- **Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:146`
- **Owner sees:** On any modern Android phone with gesture navigation, aiming at "Sign out" or "Stay signed in" near the bottom of the sheet swipes the app home instead of pressing the button. An older user with a less precise thumb gets bounced out of the app rather than answering the confirmation they were asked.
- **Fix:** Add the bottom safe-area inset to the sheet's bottom padding (`paddingBottom: spacing.md + insets.bottom`, later via `useScreenInsets`).

The sheet body is `justifyContent: 'flex-end'` (line 142) with `padding: theme.spacing.md` — 16dp — and nothing else (lines 146-153). No bottom safe-area inset is applied anywhere in this component. apps/mobile/package.json pins `expo ~54.0.35` / `react-native 0.81.5`, where Android edge-to-edge is always on, so the app window extends under the gesture bar; the system gesture handle occupies roughly 24-48dp. The last control in the sheet — `Sign out`, or `Stay signed in` when the confirmation is showing (line 253) — therefore has its lower portion inside the gesture strip. The sibling sheet AlertFilterSheet.tsx:144 at least uses `paddingBottom: theme.spacing.lg`; this one does not. (`design-system/safeArea.ts` does not exist yet at this commit, so the correct inset source has to be added or the padding raised.)

### At a large system font the top of the account sheet scrolls off the screen with no way to reach it

- **Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:146`
- **Owner sees:** An owner who has raised their phone's font size, has more than one business, and taps Sign out, loses the top of the sheet — their own name, their business, and their other businesses — off the top edge with no way to scroll back to them. They can still sign out; they just cannot see or reach the switch that would have been the better answer.
- **Fix:** Wrap the sheet body in a `ScrollView` with a `maxHeight` and `flexGrow: 1` content container, as the two existing sheets already do.

The sheet body is a plain `View` (line 146) inside a container with `justifyContent: 'flex-end'` (line 142). There is no `ScrollView` — unlike WorkspaceSwitcherSheet.tsx and AlertFilterSheet.tsx:205, both of which wrap their lists. All the text scales with the system font (no `allowFontScaling={false}` anywhere), and the content is unbounded: identity row, a `Switch business` list of one row per workspace at `minHeight: theme.touch.minimum` (line 214), a two-sentence confirmation paragraph (lines 243-244), and two buttons. Because the container is bottom-anchored, any overflow goes off the _top_ of the screen, and with no scroll view it is unreachable.

### The "Try again" link after a failed lookup is an 18px tap target where every other link in this commit is 44px

- **Where:** `apps/mobile/src/redesign-v2/AccountDiscoveryScreen.tsx:133`
- **Owner sees:** The one person this control exists for — someone on a weak connection whose lookup just failed — has to hit a target less than half the minimum size to retry. An older user or anyone with unsteady hands misses it, assumes nothing is there, and goes back to retyping an email address that was never wrong.
- **Fix:** Reuse the same shape as the other links: `hitSlop={12}` and `style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}`.

`<Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={discover}>` has no `minHeight`, no `hitSlop` and no padding. Its only child is a `Text` at `theme.fontSize.label` = 13 (tokens.ts:16), so the pressable is about 18dp tall against `theme.touch.minimum` = 44 (tokens.ts:14). The same commit gets this right everywhere else: FingerprintUnlockScreen.tsx:61-66 (`hitSlop={12}` + `minHeight: theme.touch.minimum`), PasswordLoginScreen.tsx:127-131, the tenant rows at AccountDiscoveryScreen.tsx:188, and TextField.tsx:73.

### The unlock screen's logo and the top of the person's name now sit under the status bar and camera cutout

- **Where:** `apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:164`
- **Owner sees:** On a phone with a camera cutout, the owner returning to the app sees the Veyviz mark clipped by the status bar clock, and on a tall system font the top of their own name goes with it. "Switch account" at the bottom competes with the home-swipe gesture.
- **Fix:** Add the top and bottom window insets to the content container's padding rather than using fixed spacing tokens against the screen edge.

The parent version laid this screen out as `{ flex: 1, justifyContent: 'center', padding: theme.spacing.md }` — vertically centred, so nothing touched the top edge. This commit replaces that with a `ScrollView` whose content container is `{ flexGrow: 1, paddingTop: theme.spacing.xl }` (lines 164-171), putting the 40dp logo (line 175, `LOGO_SIZE = 40`) 32dp from the physical top of the window. No safe-area inset is applied and the root `KeyboardAvoidingView` (line 160) is plain `flex: 1`. With `expo ~54.0.35` / `react-native 0.81.5` Android edge-to-edge is always on, and the top inset on a punch-hole or notched device commonly exceeds 32dp. `paddingBottom: theme.spacing.lg` (24dp) has the mirror problem at the bottom, where the "Your fingerprint stays on this device" caption and the lower half of the "Switch account" link land in the gesture strip.

### Fullscreen live view puts the only Exit button under the notch and the action bar under the gesture bar

- **Where:** `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:262-273, 305`
- **Owner sees:** On a phone with a notch or a punch-hole, the back arrow that leaves fullscreen — and the camera name next to it — sit behind the status bar and the cutout. The Recordings / Alerts / Details row along the bottom sits in the home-indicator / gesture-swipe strip, so the bottom third of those buttons is either covered by the indicator or eats the swipe. The owner's only visible way out of a live feed is the hardest thing on the screen to hit.
- **Fix:** Take the insets once at the top of FullscreenLiveScreen and add them: `top: 14 + insets.top` on topRow and badgeRow, `paddingBottom: 16 + insets.bottom` on actionBar. Since no inset helper exists in redesign-v2 at this commit, add one (the later `design-system/safeArea.ts` / `useScreenInsets`) rather than reaching for react-native-safe-area-context's raw hook, whose EdgeInsets type resolves to {} under this tsconfig.

The screen's root is a bare `root: { flex: 1 }` and its chrome is positioned against raw screen edges: `topRow: { position: 'absolute', top: 14, left: 14, right: 14 }` and `actionBar: { flexDirection: 'row', gap: 10, padding: 16 }`. It is mounted in a plain `<Modal animationType="fade">` (LiveNavigator.tsx:284) which covers the whole display including the status bar / notch region on iOS and the gesture area on both platforms. No inset is subtracted anywhere. I checked the whole of `apps/mobile/src/redesign-v2` at this commit for `useSafeAreaInsets`, `SafeAreaView`, or `useScreenInsets` — there are zero hits, and `design-system/safeArea.ts` does not exist yet, so nothing upstream supplies the padding either. `AppShell` (design-system/components/AppShell.tsx:21) is also a bare `View flex:1`, so even the screens that use it get no inset.

### The camera name in the fullscreen live view is drawn underneath the centred LIVE badge

- **Where:** `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:265-283`
- **Owner sees:** Open a camera fullscreen and the camera's own name has a grey LIVE badge sitting on top of the middle of it. The owner cannot read which camera they are watching — which is the one thing that overlay has to get right.
- **Fix:** Put the badge in the same flex row as the name instead of a second absolute layer, or give `identity` a right-hand column that stops short of the badge (`maxWidth` / `marginLeft` past the centred pill) so `numberOfLines={1}` truncates before the collision rather than after it.

`topRow` and `badgeRow` are two absolutely-positioned siblings both anchored at `top: 14`. `topRow` gives the name box `identity: { flex: 1, alignItems: 'flex-end' }`, so the camera name is right-aligned across everything from x = 68 to the right margin. `badgeRow: { position: 'absolute', top: 14, left: 0, right: 0, alignItems: 'center' }` centres the LIVE pill (or the StatusPill when not live) in the middle of that same band, and because it comes later in the tree it paints on top. `numberOfLines={1}` truncates at the identity box's own edge, not at the badge, so nothing stops the name running under it. On a 360dp phone the pill occupies roughly x=142..218; any name wider than ~128dp at `fontSize.section` (17, bold) — about fourteen characters, e.g. "Loading Bay Camera 2" — crosses into it. At the phone's largest text setting the name is ~34dp tall and even "Front Door" collides. The location line underneath sits at the same height as the pill's lower half and collides too.

### At large system text the fullscreen Recordings / Alerts / Details labels are cut off

- **Where:** `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:305-314`
- **Owner sees:** An owner who has turned the phone's text size up sees three buttons at the bottom of the live view with their words spilling out of them or sliced in half — they can no longer tell which one opens recordings and which one opens alerts.
- **Fix:** `minHeight: 48` instead of `height: 48`, and let the row grow; or drop to `flexDirection: 'column'` and `numberOfLines={1}` with a shortened label when `useWindowDimensions().fontScale` is high, the same trick CameraPreviewCard already uses at 1.3.

`action: { flex: 1, height: 48, flexDirection: 'row', gap: 8 }` — a fixed height, not a minimum — holding an 18dp icon plus a `Text` at `fontSize.label` (13) with no `numberOfLines` and no `maxFontSizeMultiplier`. Three of these share a 360dp width minus `padding: 16` and two `gap: 10`, so each button is ~104dp wide and the label has ~78dp after the icon and gap. "Recordings" fits at 13dp. At the phone's 200% text setting the glyphs are ~26dp, the word needs roughly 136dp, so it wraps to two lines of ~31dp = 62dp inside a box pinned to 48dp.

### Bottom tab labels are pinned to a 16dp line box while their glyphs grow with the phone's text setting

- **Where:** `apps/mobile/src/redesign-v2/navigation/AppTabs.tsx:50-54`
- **Owner sees:** For an owner using large text, the five words along the bottom of every screen — Home, Live, Alerts, Plates, More — have their tops and bottoms shaved off, or overlap the icon above them. This is the app's primary navigation and it is on every screen.
- **Fix:** Either drop the explicit `lineHeight` from `tabBarLabelStyle` and let the platform lay the line out, or multiply it: `lineHeight: theme.lineHeight.caption * PixelRatio.getFontScale()`.

This commit adds `tabBarLabelStyle: { fontFamily: semibold, fontSize: theme.fontSize.caption, lineHeight: theme.lineHeight.caption }` — 11dp text in a 16dp line box (tokens.ts:17, 26). React Native scales `fontSize` by the OS font scale but does not scale `lineHeight`, which stays at a fixed 16dp. At the phone's larger text settings the glyphs grow to roughly 22-24dp inside a line box that never moves. The bar itself is only `minHeight: theme.touch.minimum + theme.spacing.md` = 60dp (line 44), which also has to hold the icon.

### A live filter can now be switched on with nothing on the grid saying the list is narrowed

- **Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:525-531`
- **Owner sees:** The owner picks one site in the filter sheet, taps Apply, comes back the next day and sees most of their cameras missing while the header still says "12 of 14 online". Nothing anywhere on the screen tells them a filter is on. A screen-reader user is told, a sighted user is not — which is the inversion of the usual bug.
- **Fix:** Give IconButton an `active` prop that swaps the fill to `primarySoft`/`primary` (both already tokens), and/or render a small "Filtered — clear" row under the search field when `filterActive`, carrying the word as well as the colour.

The filter icon is `IconButton`, which takes only `icon`, `accessibilityLabel` and `onPress` (design-system/components/IconButton.tsx:8-16) and renders one fixed appearance — `<Icon color={theme.color.text2} name={icon} size={22} />`. The active state exists only inside the accessibility label string (`filterActive ? 'Filter cameras. Filter is active' : 'Filter cameras'`). Before this commit `filterActive` was always false because no sheet existed to set it; this commit ships LiveFilterSheet and makes the state reachable. Meanwhile the header line above still reads `${online} of ${total} online` computed from all cameras (lines 442-443, 510) and each site heading still reports its full camera count by design (comment at line 462), so the numbers on screen describe a list the owner is no longer being shown.

### The evidence viewer's Close button sits under the status bar / notch

- **Where:** `apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:128-138`
- **Owner sees:** Opening the picture behind an alert puts the X button up in the clock-and-battery strip. On a notched phone part of it is behind the cutout; taps near the very top get eaten by the system. The way out of a full-screen picture is the one control that is hardest to hit.
- **Fix:** Add the top inset from design-system/safeArea.ts (`useScreenInsets`) to the header row's paddingTop, the same way FullscreenLiveScreen already does. The same gap exists in TopBar.tsx, so fixing it once in TopBar plus this one headerless screen covers the app.

This commit is what mounts the viewer (AlertsNavigator.tsx:189) and the stack is `screenOptions={{ headerShown: false }}` (AlertsNavigator.tsx:184). The viewer's own root is `<View style={{ flex: 1, backgroundColor: theme.color.bg }}>` and its header row adds only `paddingTop: theme.spacing.md` (16). Nothing in the route applies a top inset — there is no `useScreenInsets` here (design-system/safeArea.ts did not exist at this commit, and at HEAD the viewer still does not import it; only WorkspaceSwitcherSheet, ScopeSelector, LiveFilterSheet and FullscreenLiveScreen do). apps/mobile/package.json pins `expo ~54.0.35` / `react-native 0.81.5`, where Android edge-to-edge is enforced, and app.json sets no status-bar compensation; on iOS a headerless native-stack screen is full-bleed by definition. So the `IconButton accessibilityLabel="Close evidence viewer"` at line 138 and the 'Evidence' heading are drawn in the status-bar / notch strip.

### Acknowledging an alert says nothing out loud, and the button vanishes from under the user's finger

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:521-557`
- **Owner sees:** A blind owner presses Acknowledge, confirms the dialog, and then hears nothing. The control they were on disappears, so the reader's cursor is thrown back to the top of the screen, and the sentence that says whether it actually went through — including 'sent but not confirmed yet' — is never spoken. They cannot tell an acknowledged alert from a failed one without hunting down the page.
- **Fix:** Put `accessibilityLiveRegion="polite"` on the notice and error Text (and `assertive` on the error), and keep the acknowledged state as a disabled button rather than swapping the node out, so the reader's focus survives.

On success the `SecondaryButton label="Acknowledge"` (line 525) is unmounted and replaced by `<StatusPill icon="check-circle" label="Acknowledged" tone="healthy" />` (line 522). The outcome text is rendered as plain `<Text>` at lines 537-546 (`actionNotice`) and 548-557 (`actionError`) with no `accessibilityLiveRegion` and no focus management. The same file's sibling screen already knows the pattern — EvidenceViewerScreen.tsx:371 and :417 pass `liveRegion` to MediaPlaceholder for exactly this. The wording that matters most is line 261, 'Acknowledgement sent. It is not confirmed yet.', which is the case where the owner must not assume it worked.

### One failed 'Show older' tap empties the alert queue the owner was reading

- **Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:98-104`
- **Owner sees:** Working the queue in a basement or a lift: tap 'Show older', the connection drops, and the fifty alerts already on screen are replaced by 'Could not load'. Pressing Retry brings back page one, so the older alerts they were reaching for are gone again and their place in the list is lost.
- **Fix:** Keep the last good data on the state when a refetch fails (carry `data` through the error branch of resolveResourceState, or hold the previous result in useResource) and show the failure as an inline message under the list instead of replacing it.

`loadMore` bumps the cursor, which changes the loader identity, so useResource refetches. useResource keeps the old data only while the new call succeeds — on failure it calls `setResult(next)` with the error (state/useResource.ts:47-51), and resolveResourceState returns `{status:'error', data:null}` before ever looking at the previous data (state/resourceState.ts:60-69). ResourceBoundary then renders the 'Could not load' ErrorState instead of `children(state.data)` (design-system/components/ResourceBoundary.tsx:61-70). Its Retry is wired to `state.reload` (AlertsNavigator.tsx:117), which useAlerts.ts:106-110 deliberately resets to page 1. The API client retries a GET up to `maxGetRetries` with a per-attempt timeout (services/mobileApiClient.ts:113-126), so the wipe lands after a long silent wait.

### Every site card shows a green 'signal good' icon beside its camera count, even when no camera is online

- **Where:** `apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:119`
- **Owner sees:** On the Home list of sites, a site with every camera down still shows a green reception symbol on the same line as the count. Someone scanning the page by colour — which is exactly what the tile and pill above are designed for — reads the site as fine when it is not.
- **Fix:** Drive the footer icon and colour from the same data the text states: healthy only when camerasOnline equals camerasTotal, warning/danger when some are down, and the neutral 'help' glyph in text2 when the count is unknown.

The new footer row hardcodes `<Icon color={theme.color.healthy} name="online" size={15} />` next to the text built at line 50: `${formatCountLabel(site.camerasOnline)} of ${formatCountLabel(site.camerasTotal)} cameras online`. `camerasOnline` is null whenever the camera page was capped, and formatCountLabel renders null as an em dash (state/resourceState.ts:82). The `online` glyph is the broadcast-arcs 'cameras are reaching us' mark (design-system/icons.ts:122). So '0 of 5 cameras online' and '— of — cameras online' both get a green good-signal icon.

### At 200% font the camera list shows the status but chops off the camera's name

- **Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:66-74`
- **Owner sees:** An older owner with the phone's text turned up opens a site and sees a list of rows reading 'Load…' and 'Not working properly'. They can see something is wrong but not which camera it is — the one piece of information the row exists to give.
- **Fix:** Stack the name and the pill vertically once the row cannot fit (or give the pill's label numberOfLines and a shorter form), so the name keeps its width at large text sizes.

CameraRow is `flexDirection: 'row'` with the name `<Text numberOfLines={1} style={{ ..., flexShrink: 1 }}>` and a `<StatusPill ... label={presentation.label} />` beside it. StatusPill has no flexShrink and its own label does not truncate (design-system/components/StatusPill.tsx:43-53), and the labels are long: 'Not working properly' and 'Status unknown' (SiteOverviewScreen.tsx:20-24). Font sizes are plain numbers (design-system/tokens.ts:16-23) so they scale with the OS setting. At a large scale the pill takes the width it needs and the only shrinkable element is the camera name.

### Pinch to zoom the evidence photo, and the edges of the picture can never be reached

- **Where:** `apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:522-560`
- **Owner sees:** A low-vision owner zooms into the still to read a face or a plate. Whatever is near the centre grows; anything toward an edge slides off screen with no way to drag it back, so the corners of the evidence can never be examined at all. Zoom is the accommodation, and it only half works.
- **Fix:** Add translate to the same transform, driven by a one-finger drag while scale > 1, clamped to the image bounds — the responder already has the touch stream.

PinchZoomStill applies scale only — `style={[StyleSheet.absoluteFillObject, { transform: [{ scale }] }]}` at line 556 — with no translate and no pan handling; the file's own ponytail note at 513-516 records this. Zoom goes to 4x around the image centre. This code was already written but nothing mounted it; this commit is what makes it reachable (AlertsNavigator.tsx:189).

### One dropped renewal is never retried, so the session dies exactly the way this commit set out to prevent

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:445-453`
- **Owner sees:** A single momentary network blip at the wrong second and the login quietly stops renewing. Fifteen minutes later every screen fails at once and the owner is asked for their password — the precise symptom the commit message says it fixes.
- **Fix:** On a `false` return, schedule a short retry (a ref-held backoff counter, or a `retryTick` state the effect also depends on) rather than leaving the session with no timer at all.

The renewal effect schedules a single `setTimeout` and its only reschedule trigger is a change to `session`: `}, [now, refreshSession, session]);`. When `refreshSession()` fails it returns `false` and — by design of the new `setSession` guard at line 164 — publishes no state change. So the effect does not re-run, `clearTimeout` fires on nothing, and no further renewal is ever attempted for the life of that session. A phone in a lift, on a weak signal, or on a tunnel gap at the one moment the timer fires (60s before expiry) permanently forfeits renewal. The only remaining recovery is the 401 handler in RedesignV2App.tsx:315, and that only runs for the four bootstrap requests on a session/revision change — not for the ordinary per-screen requests the owner is actually making.

### A phone whose clock is ahead of the server renews its login every five seconds, forever

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:448-451`
- **Owner sees:** On a handset with a wrong date/time — which owners do set by hand — the app flashes back to a loading skeleton every five seconds and hammers the sign-in server. It is unusable and looks like a crash loop.
- **Fix:** Stop renewing on the same expiry twice: keep a ref of the last `expiresAt` a timer already fired for, and if the renewal returns a session that is no further out, stop and surface a re-auth rather than rescheduling.

`Math.max(MIN_REFRESH_DELAY_MS, expiresAt - REFRESH_LEAD_MS - now())`. The 5-second floor does not break a loop, it only paces it. If the phone's clock runs ahead of the server by more than a token lifetime, every freshly-issued session already looks expired, so the delay is always clamped to 5000ms. Each fire produces a new access token, `sameSession` is false, `session` state changes, the effect re-runs, and another 5-second timer is armed. Combined with finding 1 the app also re-issues `me`/`listSites`/`getCameras`/`listZones` and re-renders the skeleton on the same 5-second cadence. The comment above `MIN_REFRESH_DELAY_MS` claims it prevents 'a tight loop'; it converts an unbounded loop into a 5-second one.

### After the session is refused mid-use, the fingerprint keeps a dead login sealed inside it, so the next unlock still demands the password

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:367-386 (against :541)`
- **Owner sees:** The owner's session expires while they are using the app, they type their password and carry on. The next morning the fingerprint appears to work and then asks for the password anyway — one wasted gesture and one extra password every time this happens.
- **Fix:** Set `protectedSessionStale.current = true` in `requestReauth` before returning the pending promise, so the newly-minted session gets re-sealed on the way back in.

`completePasswordFallback` re-seals the fresh session into the protected key only when `protectedSessionStale.current` is true (line 541: `if (!protectedSessionStale.current) { setDestination({ route: 'Tabs' }); return true; }`). That flag is set in exactly one place — the `unlock` rejection branch at line 602. `requestReauth` never sets it, even though every one of its automatic callers reaches it _because the server refused the session_: RedesignV2App.tsx:326 after a 401, and useAuthController.ts:429 after `revalidateSession` returned `rejected`. So the owner signs in with their password, gets back into the app, and the keystore is still holding the token the server just rejected. The next fingerprint unlock reads that dead session, `revalidateSession` rejects it, and they are pushed to the password screen again.

### Signing out can leave the phone still on the account's notification list

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:623-628`
- **Owner sees:** Once push is switched on, a phone that has been signed out can keep receiving that business's alert notifications — including a handed-over or resold handset.
- **Fix:** Await the unregister before revoking, or move `logoutCurrentSession()` to run after it: `if (current) await unregisterDeviceForPush(pushPorts, current);`.

The comment says 'Take the handset off the notification list before the session goes', but the code does not await it: `if (current) void unregisterDeviceForPush(pushPorts, current);` is fired and then `runtime.sessions.logoutCurrentSession()` starts immediately on the next line, inside `Promise.allSettled`. The two requests race on the same access token. `logoutCurrentSession` revokes the session server-side; if that lands first, the unregister call comes back 401 and is swallowed by the empty `catch` in registerDeviceForPush.ts:79. Latent today because `pushRegistrationEnabled()` (registerDeviceForPush.ts:36) is false without EXPO_PUBLIC_MOBILE_PUSH_ENABLED, so it will only start biting on the day push credentials land — the exact day nobody will be looking at this code.

### The sign-in and lock screens still print the tenant slug as the business name

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:275 (with AccountDiscoveryScreen.tsx:205 and AuthNavigator.tsx:82)`
- **Owner sees:** Signing in, the owner picks their business from a list that says 'kgf-studio', then types their password under a heading that says 'kgf-studio', and every fingerprint unlock afterwards greets them with 'kgf-studio'. That is the internal key the product rule forbids showing.
- **Fix:** Apply `humanWorkspaceLabel` to the picker list too and fall back to the email or a neutral heading when it returns null; and actually store/pass `displayName` from the `me` response so the lock screen has a person to greet.

`humanWorkspaceLabel` (line 54) correctly refuses a `displayLabel` that is just the tenant id, but it is applied only to the `workspaces` state fed to Home and the account sheet. The value returned to the caller is deliberately unfiltered: `return { ...result, data: { tenants } };` (line 275). AccountDiscoveryScreen.tsx:205 renders `{tenant.displayLabel}` straight from that list, AuthNavigator.tsx passes the chosen one through `selectAccount` into `tenantLabel`, and PasswordLoginScreen and FingerprintUnlockScreen (`workspaceName={account.tenantLabel}`, AuthNavigator.tsx:82) then draw it as the largest text on the screen. For the live tenant the commit itself names in the comment — kgf-studio — that is the slug. Relatedly, the `displayName` field added to `SelectedAccount` (authAccount.ts:13) and the `displayName` prop added to FingerprintUnlockScreen are never written and never passed by any caller in this commit, so the person's real name never replaces the slug either.

### "Could not load — something went wrong on our side" with no button on it, for every non-retryable failure (including "you must accept the terms")

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:105-113`
- **Owner sees:** On a screen whose request is rejected for a reason the owner could actually fix, the app blames itself and gives them nothing to press. The tab is stuck until they force-quit — the exact failure this commit's title claims to have eliminated.
- **Fix:** Always offer the retry button in the `error` case (a retry that fails again is cheaper than a dead screen), and give `LEGAL_ACCEPTANCE_REQUIRED`/428 its own branch in `statusForError` with copy naming the real cause and an action.

The `error` case renders `onRetry={state.error?.retryable ? onRetry : undefined}` (line 112). `retryable` comes from `mobileApiClient.normalizeError`, where `retryable: nestedError?.retryable === true || isRetryableHttpStatus(status)` and `isRetryableHttpStatus` is `status === 429 || status >= 500` (mobileApiClient.ts:312, 348). So every 400/422 lands here with no button at all. Worse, HTTP 428 is explicitly minted as `LEGAL_ACCEPTANCE_REQUIRED, retryable: false` (mobileApiClient.ts:213-219); `statusForError` has no branch for it, so it falls through to `'error'` and the screen states a cause that is false — the server said "accept the terms", the app says "something went wrong on our side" and offers nothing. This commit rewrote this file specifically to remove dead ends and left this class of dead end in place.

### The site filter is restored from device storage and its name is painted straight into the top bar, so a renamed or removed site shows an out-of-date name and silently filters every screen to nothing

- **Where:** `apps/mobile/src/redesign-v2/state/ScopeContext.tsx:52-64 and :90`
- **Owner sees:** A site renamed last week in the web console still shows its old name at the top of Home, Live, Alerts and Plates on the phone, forever, because the name is remembered rather than looked up. If the site was deleted or access to it was withdrawn, the header names it anyway and every tab filters to it — the owner sees empty screens for a tenant that has data, with a site name in the header that is no longer offered in the picker.
- **Fix:** Persist only `siteId`. On restore, resolve the name from `services.sites` by id; if the id is not in that list, fall back to ALL_SITES rather than restoring a filter that cannot be named.

`storedScope` reconstructs `{ kind: 'site', siteId, siteName }` from disk on mount and `setScopeState` applies it with no check against `useOptionalServices().sites` — the live, server-sourced list the picker itself renders (ScopeSelector.tsx uses `const { sites } = useServices()`). `scopeLabel` at line 90 then returns that persisted `scope.siteName` verbatim, and every loader keys on the persisted `siteId`. Validation is limited to `typeof … === 'string'`; a site that has been renamed, deleted, or moved out of the account's grants passes it unchanged. Nothing ever reconciles the two.

### Going offline no longer shows the offline screen — the owner keeps reading last hour's alert counts as if they were live

- **Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:32-35 (with apps/mobile/src/redesign-v2/state/resourceState.ts:63-72)`
- **Owner sees:** Owner walks into a basement or loses signal. Home still shows its big alert numbers, Live still lists cameras, Alerts still lists rows — all frozen at whatever they were before the signal dropped, with only a small caption above them. Nothing says "you are offline". They can act on a count that is hours old believing it is current.
- **Fix:** Pass connectivity into the decision: in `keepLastGood`, or at the `settle` call site, only keep the last-good payload when the device is not reporting offline; otherwise let the error through so `resolveResourceState` reaches its `'offline'` branch. `useConnectivity()` is already called in the same hook (useResource.ts:50).

`keepLastGood` converts a failed refetch back into a successful one when `statusForError(next.error) === 'error'`. A network failure produces `requestFailed(...)` (useResource.ts:14-23) with `code: 'request_failed'` and no HTTP status, which `statusForError` classifies as `'error'`. So once a screen has any previous `ok` payload, the held value becomes `{ ...previous, stale: true }` — an `ok: true` result. `resolveResourceState` only consults `input.isOffline` inside `if (!input.result.ok)` (resourceState.ts:63-66), so that branch is now unreachable for any resource that has loaded once. The app's own offline copy in ResourceBoundary.tsx:84-85 — "Showing nothing rather than something out of date" — is now a promise the code cannot keep. Tab screens stay mounted under react-navigation, so within a session the offline state effectively never appears again after first load.

### Pressing "Show older" on a bad connection wipes the fifty alerts already on screen

- **Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:64-67`
- **Owner sees:** Owner has paged through to 100 alerts, taps "Show older" once more on a weak signal. The whole list disappears and is replaced by "Could not load". Same thing if they pull-to-refresh after paging, or tap a severity chip while the connection is flaky — the rows they were reading vanish instead of staying put with a staleness note, which is the exact behaviour this commit set out to build.
- **Fix:** Key the held payload on something coarser than function identity — e.g. a caller-supplied `key` string (useAlerts already computes `scope`), or keep the previous value whenever the _data shape_ is the same request extended (page > 1). At minimum, treat a page increase as a continuation of the same question rather than a new one.

`settle` only offers the previous payload to `keepLastGood` when the loader identity is unchanged: `keepLastGood(previous?.loader === loader ? previous.value : null, next)`. The effect is keyed on `[loader, attempt]` (line 85), so the held value is preserved **only** for `reload()` (which bumps `attempt`, leaving `loader` identical). Every other refetch creates a new loader and therefore discards the held payload before the failure is classified. Concretely: `useAlerts.ts:98-104` `loadMore` calls `setCursor({ scope, page: page + 1 })`, `page` is a dependency of the loader `useCallback` (useAlerts.ts:94), so the page-2 loader is a new function — a failed page-2 fetch resolves to `keepLastGood(null, error)` → the plain error → ResourceBoundary renders `ErrorState`. The same applies to a filter/chip change, a scope change, and to any re-render of `RedesignV2App` (the `services` object at RedesignV2App.tsx:406 is a fresh literal on every render and is a dependency of every v2 loader, e.g. useAlerts.ts:94, PlatesNavigator.tsx:42, useRecordings.ts:28). Pull-to-refresh on Alerts is also affected, because `useAlerts.reload` (useAlerts.ts:106-111) calls `setCursor` rather than `state.reload` whenever `page !== 1`.

### After paging, the alert list can settle at 77 rows out of 78 and present itself as complete

- **Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:85`
- **Owner sees:** On kgf-studio (78 alerts, 50 to a page) the owner pages once, gets what looks like the complete queue with no banner and no button, and one alert they never dismissed is simply absent. There is no indication anything is missing and no gesture that reaches it.
- **Fix:** Compare against what is actually held: `const hasMore = total === null ? result.data.length >= PAGE_LIMIT : items.length < total;`. That both keeps the banner up and keeps "Show older" reachable until the loaded rows account for the server's own total.

`const hasMore = total === null ? result.data.length >= PAGE_LIMIT : page * PAGE_LIMIT < total;` compares what _should_ have been fetched (`page * PAGE_LIMIT`) against the server total, not what was actually kept. The rows kept are `flattenPages(...)` (line 78), which de-duplicates by id (lines 26-37). Offset paging over a moving result set guarantees the two diverge: if any alert leaves the filtered set between the page-1 and page-2 fetches, page 2 starts one row later and the alert that sat on the boundary is never fetched by any request; if one arrives, page 2 repeats a row and the dedup silently drops it. Either way `items.length < total`, but `hasMore` computes `100 < 78 → false`. `truncation.capped` (line 92) then goes false, so `resolveResourceState` returns `'ready'` instead of `'partial'`, the "more not loaded" banner disappears, and `hasMore: state.truncated !== null` (line 116) hides the "Show older" button. The code comment at lines 23-25 acknowledges the duplicate but not the row it displaces.

### Plates and Recordings still say "more not loaded" with nothing to press — the new load-more control is wired to no screen

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:36-38, 161-168`
- **Owner sees:** On the Plates tab and the Recordings list the owner still reads "Showing 50 · more not loaded" with no button anywhere, exactly as before. The fix exists in the shared component and reaches neither screen.
- **Fix:** Pass `hasMore`/`onLoadMore` from PlatesNavigator and the recordings screen (both need a page cursor first, like useAlerts has), and move the button below `{children(state.data)}` so it reads as a list footer.

The commit adds `hasMore` / `onLoadMore` / `loadingMore` to `ResourceBoundary` and documents them as fixing "three screens [that] said it with no way to reach the rest". No caller passes any of the three — `git grep -n "onLoadMore\|hasMore" 9b074caf -- apps/mobile/src/redesign-v2` returns only ResourceBoundary itself, useAlerts, and AlertsListScreen/AlertsNavigator, and AlertsListScreen renders its own button inline at AlertsListScreen.tsx:187-196, not through the boundary. Meanwhile `insights/PlatesNavigator.tsx:39-40` sets `truncation: { shown, capped: true }` whenever a full page comes back, and `more/useRecordings.ts:26` does the same — both render the `'partial'` banner at ResourceBoundary.tsx:144-156 and neither passes a load-more handler. Separately, if a caller ever did pass them, the button renders at line 161 _before_ `children(state.data)` at line 169, i.e. above the rows rather than at the foot of the list.

### "Remove animations" is still ignored — every sheet slides, and the new hook that would stop it is called by nothing

- **Where:** `apps/mobile/src/redesign-v2/state/ReduceMotionContext.tsx:41`
- **Owner sees:** An owner who turns on "Remove animations" in Android accessibility settings sees every sheet slide up exactly as before. The gate is green and the audit item reads as fixed, while the phone behaves identically.
- **Fix:** Either wire the seven Modals to `animationType={useModalAnimationType()}` (and `('fade')` for the live fullscreen overlay) and adopt `age`/`whenExact` on the screens the UX audit named, or drop the unused exports so the test suite stops certifying behaviour the app does not have.

`useModalAnimationType` is exported and has two passing contract tests (design-system/reduceMotion.contract.test.mjs:163, :188), but every `Modal` in the v2 tree still hard-codes its animation: RedesignV2App.tsx:138, alerts/components/AlertFilterSheet.tsx:131, auth/WorkspaceSwitcherSheet.tsx:74, design-system/components/ScopeSelector.tsx:51, insights/InsightsOverlay.tsx:77, live/LiveNavigator.tsx:284, live/components/LiveFilterSheet.tsx:68. The hook's own comment (lines 33-40) names those seven call sites as the ones that need to change; none were changed. The same pattern applies to `state/freshness.ts:45` (`age`) and `:63` (`whenExact`) — both exported, both fully tested, both called by zero screens.

### A site that was renamed or removed comes back as the active filter on next launch and blanks every tab

- **Where:** `apps/mobile/src/redesign-v2/state/ScopeContext.tsx:49-66`
- **Owner sees:** Owner opens the app and the header says they are looking at a site by a name that no longer exists in the business. Every tab is empty. For a tenant with live cameras and 78 alerts that reads as "the product is broken", and nothing on screen explains why or offers a way out except finding the scope selector.
- **Fix:** Accept a stored site scope only if `services.sites` contains that id, and take the name from `services.sites` rather than from storage: fall back to ALL_SITES otherwise. One condition, at the point `storedScope` returns.

The restore path parses `{ kind: 'site', siteId, siteName }` out of device storage (`storedScope`, lines 16-32) and installs it as the scope with no check against the tenant's current sites, even though `useOptionalServices()` is already called two lines above (line 42) and carries `services.sites` (ServicesContext.tsx:31). Two consequences: (a) a site deleted from the tenant, or one the owner's permissions no longer cover, is restored as the scope and every screen (Home, Live, Alerts, Plates) queries a siteId the server will not honour; (b) the stored `siteName` is rendered verbatim by `scopeLabel`/`ScopeSelector`, so a site renamed in the web console shows its old name on the phone indefinitely — the app never refreshes the label from the server copy it already holds.

### A filter can hide most of the owner's cameras with nothing on screen saying a filter is on

- **Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:458-460, 525-530`
- **Owner sees:** An owner narrows Live to one zone, switches to Alerts, comes back a day later, and sees one camera where they have five. The card above it still says five. Nothing on the screen says a filter is applied, so the honest reading is "four of my cameras have vanished".
- **Fix:** Give the filter control a visible on state (filled/primary tint, or a small count badge), and/or show a dismissable "Showing 1 of 5 cameras · Clear filter" line under the search row. Sighted users need the same signal the screen reader already gets.

The new filter state lives in `LiveGridScreen` (`const [filter, setFilter] = useState<LiveFilter>(NO_LIVE_FILTER)`), and the only thing that changes when it is set is the accessibility label on the control: `accessibilityLabel={filterActive ? 'Filter cameras. Filter is active' : 'Filter cameras'}`. `IconButton` (design-system/components/IconButton.tsx:29) always draws `Icon color={theme.color.text2}` — there is no selected/active styling, no chip, no count. Meanwhile the site cards keep counting every camera on purpose (`sites = useMemo(() => buildLiveTree(cameras), [cameras])`, LiveGridScreen.tsx:456), so a site card reads "5 cameras · 1 offline" while exactly one tile is drawn beneath it. `LiveGrid` is the first screen of the Live stack and stays mounted, so the filter survives leaving and re-entering the tab. The search box does not have this problem — the typed text is visible in the TextField.

### Healthy cameras beyond the sixth visible tile are labelled as a failed connection, and the label never clears

- **Where:** `apps/mobile/src/redesign-v2/live/useLiveVideoSession.ts:78`
- **Owner sees:** Opening a zone with eight cameras shows six pictures and two tiles reading "Unable to connect right now" — about cameras that are online and were never dialled. The owner scrolls, comes back, and they still say it.
- **Fix:** Either raise `maxSessions` to at least the largest visible tile count, or have `LiveGridScreen` hand the first N visible tiles in reading order the `active` flag and leave the rest reading "Live view paused" (a state the app chose) instead of a connection failure. A budget refusal is our decision, not the camera's fault, so it must not reuse the transport-failure copy.

`NativeLiveGridPlaybackPool` is constructed with `maxSessions: 6` (RedesignV2App.tsx:98-102) and returns `gridError('The visible live preview budget is full.')` once six sessions are active. `useLiveVideoSession` maps that to `if (!started.ok) setSession({ status: 'unavailable' })`, and with `cameraKnownOffline` false `previewStatusLabel` (previewPolicy.ts:66-69) renders "Unable to connect right now" in the warning tone. Two square tiles per phone row at ~160dp puts roughly eight tiles inside FlatList's default viewability window, and a tablet's four columns guarantees more. Nothing retries: the effect deps are `[active, agentId, attempt, cameraId, livePool, resourceId]`, none of which change when a slot frees, so a losing tile keeps the failure copy for as long as it stays on screen. The commit's own `ponytail:` note at LiveGridScreen.tsx:236-241 acknowledges the race but the shipped state still makes a false claim about the camera.

### The commit rewrote a shipping-config test to assert a light launch it did not actually ship

- **Where:** `apps/mobile/src/native/NativeApp.contract.test.mjs:333`
- **Owner sees:** At this commit the phone still draws a dark splash and dark system bars and then hands over to the light v2 interface, exactly the flash the test claims was fixed. The contract suite is red, so "all gates green" cannot be claimed here.
- **Fix:** Config and its test change in the same commit. Nothing else.

The test was renamed to "mobile shell is adaptive and matches the light appearance the app launches into" and now asserts `assert.equal(config.expo.userInterfaceStyle, 'light')`, with a comment explaining that a dark shell caused "a flash of the wrong colour" at launch. `apps/mobile/app.json:9` at this commit still reads `"userInterfaceStyle": "dark"`. The test therefore fails at 8b5a74ca and the launch flash it describes is still shipping. (app.json was flipped to light later, at c4f8387f — so this is a broken intermediate, not an open defect at HEAD.)

### Pressing play on a camera the live list does not know does nothing at all — no spinner, no message

- **Where:** `apps/mobile/src/redesign-v2/live/LiveNavigator.tsx:202-230`
- **Owner sees:** Tapping the play button on a camera reached from a notification or a deep link can sit dead for several seconds and then simply do nothing — no error, no "could not open". The owner presses it again, and again.
- **Fix:** Track a pending flag around `openLive` and disable/spin the play control while it runs; on both failure branches surface the same honest copy the overlay already has ("Live view not available") rather than returning silently.

`openLive` now does two sequential network round-trips (`getLiveGroups`, then `getCameraDetail`) with no pending state anywhere. The final line is `if (result.ok) setFullscreen(projectLiveCameras([result.data], services.names)[0] ?? null);`. Three outcomes end in no state change and no feedback: `!live.ok` followed by `!result.ok`; `result.ok` but `projectLiveCameras` returning `[]` because the detail row carries no `cameraId`/`id` (`?? null` then sets fullscreen to null, i.e. nothing opens); and the whole path while the two requests are in flight. The Camera Detail hero's play button (CameraDetailScreen.tsx, `accessibilityLabel="Play live view"`) is the entry point, so the owner presses a large primary control and the screen does not react.

### Tapping "Switch" on the More hub opens a business chooser with nothing in it

- **Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:106`
- **Owner sees:** On the More tab the owner sees their account card with a blue "Switch" on it, taps it, and gets a panel headed "Switch tenant" listing zero businesses — including the one they are currently in. If they had a second business it would be missing from the list entirely, with no way to reach it short of signing out.
- **Fix:** Keep every reachable workspace in `workspaces` and carry the human label as a separate nullable field, so a business with no name still has a row (rendered as "Your business" or the email) instead of vanishing. At minimum, give WorkspaceSwitcherSheet an empty-state line rather than a silent blank list.

`setWorkspaces` is now filtered to labelled tenants only — `tenants.filter((tenant) => humanWorkspaceLabel(tenant.tenantId, tenant.displayLabel))` (useAuthController.ts:272-274) and the launch path `storedAccount && storedLabel ? [...] : []` (useAuthController.ts:309-313). Against the production gateway (displayLabel === tenantId, pinned by mobile-auth.service.spec.ts:159-161) that filter empties the list. `services.workspaces` flows to MoreHubScreen.tsx:202 → WorkspaceSwitcherSheet, which maps it at :106-140 with no empty branch and no fallback, so the sheet renders its heading "Switch tenant" (:99), the line "Each business is a separate tenant with its own login." (:101-103), and then nothing — not even the business the owner is signed into, whose check-circle marker at :131-138 now has no row to sit on. The new top-bar AccountSheet guards for this (`others.length > 0`, RedesignV2App.tsx:190); the older sheet was not touched. A second real business would be equally invisible and therefore unreachable.

### One failed renewal is the last one — the phone never tries again, and fifteen minutes later every screen fails exactly as before

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:445`
- **Owner sees:** If the phone is on a bad connection for the few seconds when the renewal falls due — a lift, a tunnel, a Wi-Fi handover — the app quietly gives up. A minute later the login dies and Home, Alerts, Live and Plates all say the session ended, which is the exact failure this commit says it fixed. Worse, the owner is in the app watching it happen, and Home and Alerts have no button to sign back in.
- **Fix:** On a failed renewal, schedule one retry (a short backoff, capped) instead of returning silently — e.g. keep a `retryAt` state the timer effect depends on, so the effect re-arms. The refresh token stays valid for hours; giving up after one attempt throws that away.

The renewal timer is `useEffect(... setTimeout(() => void refreshSession(), ...), [now, refreshSession, session])` (:445-453). It re-arms only when `session` changes identity. `refreshSession` on failure returns `false` and changes no state: `const result = await runtime.sessions.refreshStoredSession(); if (!result.ok) return false;` (:208-209), and `catch { return false; }` (:217). `setSession` is additionally content-guarded (`if (sameSession(sessionRef.current, next)) return;`, :158-163), so nothing publishes. There is therefore exactly one renewal attempt per session for the lifetime of that session. A retryable failure is the common case the runtime itself expects — `localSessionError('MOBILE_UPSTREAM_UNAVAILABLE', ..., true)` (mobileSessionRuntime.ts:190-194) leaves the stored session intact and simply reports failure. Nothing anywhere schedules a second try: the only other caller of `refreshSession` is RedesignV2App.tsx:322, inside an effect that re-runs only when `session` or `revision` changes.

### Two overlapping resume checks make the app tell the owner they were refused, and demand a password, when nothing was wrong

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:242`
- **Owner sees:** The owner picks the phone up, the app flickers, and instead of their alerts they get the lock screen asking for their password. Nothing was actually wrong with their login — the app raced itself and read its own bookkeeping as "the server refused you".
- **Fix:** Do not infer refusal from a null session. Classify on the error: treat `error.retryable === true` or code `MOBILE_SESSION_CONTEXT_CHANGED` as 'offline'/'ignore', and reserve 'rejected' for 401/403 and the explicit expiry codes. Also drop the redundant `saveSession` at :237 when the candidate is already the stored session — it is what creates the race.

`revalidateSession` infers refusal from a null session: `return result.session ? { status: 'offline' } : { status: 'rejected' };` (:242), and the foreground handler turns 'rejected' into `void requestReauth()` (:429). But the runtime returns `session: null` for a case that is not a refusal at all: `if (epoch !== this.stateEpoch) { return { status: 'error', session: null, error: contextChangedError().error }; }` (mobileSessionRuntime.ts:319-320) — and `contextChangedError()` is explicitly `retryable: true` (mobileSessionRuntime.ts:599-605). Every `revalidateSession` call bumps that epoch as its very first act (`await runtime.sessions.saveSession(candidate)`, :237; `saveSession` does `this.stateEpoch += 1`, mobileSessionRuntime.ts:75). So if two 'active' events overlap — which AppState routinely produces (notification shade, a system permission dialog, iOS inactive→active→inactive→active) — the first check's in-flight `me()` returns to a bumped epoch, reports session:null, is classified 'rejected', and calls `requestReauth`, which clears the session (`await runtime.sessions.clearLocalState(); setSession(null);`, :375-376) and routes to the password screen.

### "Add another account" now opens a panel about the account you are already in, so there is no way to add a second login

- **Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:422`
- **Owner sees:** The owner taps "Add another account", the panel closes, and a different panel opens showing the account they are already signed in as. The control does not do what its label says, and adding a second login now requires signing out first.
- **Fix:** Point the switcher's "Add another account" at `controller.signOut` (or a dedicated "sign in as someone else" path that keeps the current account cached), not at the account sheet. Or delete the row until there is a real multi-account flow behind it.

`onOpenAccount` changed from `() => void controller.switchAccount()` to `() => setAccountSheetOpen(true)` (RedesignV2App.tsx:422). MoreHubScreen still wires the workspace switcher's "add another account" control to that same callback — `onSwitchAccount={services.onOpenAccount}` (MoreHubScreen.tsx:200) — and WorkspaceSwitcherSheet's `addAnotherAccount()` is `onClose(); onSwitchAccount();` (WorkspaceSwitcherSheet.tsx:63-66), reached from the "Add another account" row at :142-169. Previously that callback was `switchAccount` = `signOut` (useAuthController.ts:539), which at least landed the owner on the email-entry screen where a different login could be typed. Now it closes one sheet and opens the new AccountSheet, which shows the current account's email, no other businesses (the list is empty, see the finding above) and a Sign out button. The sheet's own `onSelectWorkspace` path (`switchWorkspace`, :541-561) only moves between already-discovered tenants for the same email, so no path in the signed-in app reaches a second login.

### Sign out from the More tab is still one tap, no confirmation, and still takes the fingerprint with it

- **Where:** `apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx:163`
- **Owner sees:** The blocker is only half fixed. The account circle in the top bar is now safe, but the big red "Sign out" at the bottom of the More tab — and the one inside the switcher sheet the More tab opens — still end the session on the first touch, forget the fingerprint, and drop the owner at email entry with nothing asked and nothing to undo.
- **Fix:** Route both through the same confirmation the new sheet uses — lift the confirm step out of `AccountSheet` into a tiny shared component (or just have MoreHubScreen open `AccountSheet`) rather than leaving two unconfirmed doors to the same destructive action.

The audit blocker this commit cites asks for a confirmation on both entry points: "Give the sheet's Sign out and MoreHubScreen.tsx:163's Sign out a confirmation" (AUDIT-2026-07-28.md, blocker "One tap on the account icon…"). Only the new top-bar sheet got one (RedesignV2App.tsx:234-260, `confirmingSignOut`). MoreHubScreen.tsx:160-183 is still `onPress={services.onSignOut}` on a full-width red button, and WorkspaceSwitcherSheet.tsx:172-192 is still `onPress={signOut}` where `signOut()` is `onClose(); onSignOut();` (:68-71). Both land in `controller.signOut`, which runs `runtime.biometric.disable()` and `clearSelectedAccount(...)` (useAuthController.ts:513-517) — the enrolment and the stored account are gone, and per this repo's own notes a failed/removed enrolment costs a full re-login to restore.

### A failed pull-to-refresh now looks identical to a successful one — the owner is never told the numbers are old

- **Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:32-35 and apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:131-143`
- **Owner sees:** On a train with one bar, the owner pulls down on the Alerts list to check whether anything new came in. The spinner spins and disappears, the list looks exactly the same, and they conclude nothing new has happened — when in fact the refresh failed and they are reading a count from ten minutes ago. The warning that says so is scrolled off the top of the screen.
- **Fix:** Put the stale notice where the failure happened: either render it as a sticky header above the scroll viewport, or have the screens surface it next to the RefreshControl. A one-off announcement plus a visible inline banner that survives scrolling — not a caption pinned to the top of the content.

`keepLastGood` now swallows every retryable failure: `return statusForError(next.error) === 'error' ? { ...previous, stale: true } : next;`. Before this commit a failed refresh replaced the screen with a full-width ErrorState. Now the only signal is one 11sp caption (`theme.fontSize.caption`) rendered as the FIRST child of the boundary container — `Showing saved information · may be out of date` at ResourceBoundary.tsx:141. The seven list screens attach `useRefreshControl(state.refreshing, onRetry)` (e.g. AlertsListScreen.tsx:90), and that control's only failure behaviour is `refreshing` flipping back to false — useRefreshControl.tsx:45 has no failure path at all. So on a list the owner has scrolled down, the pull spinner retracts, the rows do not change, and the new caption sits off-screen above them.

### Retrying a failed load gives no sign anything happened, and tapping twice cancels the request that was about to succeed

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:112 and apps/mobile/src/redesign-v2/state/useResource.ts:79,87,101`
- **Owner sees:** On a weak connection the owner taps "Try again". Nothing moves, nothing is spoken, the button does not even dim. After three seconds they tap again — and each tap kills the request already in flight, so the slower the connection the less likely the retry ever completes. A screen-reader user gets total silence and has no way to know the app is doing anything.
- **Fix:** Feed `refreshing` into ResourceBoundary and pass `disabled={refreshing}` with `disabledHint="Still loading"` to the ErrorState button, the same treatment already given to "Show older".

`onRetry={state.error?.retryable ? onRetry : undefined}` reaches SecondaryButton via ErrorState.tsx:55. `reload` is `setAttempt((value) => value + 1)` (useResource.ts:87); the effect's cleanup runs `controller.abort()` (line 79) and refetches. `refreshing` is returned at line 101 but ResourceBoundary never reads it and never passes a `disabled`/`loadingMore` state to the retry button, unlike the `Show older` button it does gate at line 163. Nothing in the ErrorState subtree changes on press, so the `accessibilityLiveRegion="assertive"` added at ErrorState.tsx:28 re-announces nothing either.

### The screen title got 30% bigger but is still capped at two lines, so at large font sizes an alert's name is cut off — and it appears nowhere else

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:29,36`
- **Owner sees:** An older owner running the phone at 200% text size opens an alert from a notification. The header reads "Person detected at Main…" and the rest of the sentence is gone. Nothing further down the screen tells them which alert they are looking at.
- **Fix:** Either let the title wrap freely on pushed screens (drop `numberOfLines`, the header is not fixed-height), or repeat the alert name as a heading inside AlertDetailScreen's body so the header is not the sole carrier.

The title moved from `fontSize: theme.fontSize.section` (17) to `fontSize: theme.fontSize.title` (22) while `numberOfLines={2}` was carried over unchanged. Two lines at 22sp hold roughly a third fewer characters than two lines at 17sp, and both scale with the accessibility font setting. AlertDetailScreen.tsx:319 deliberately puts the alert's own name in that slot — `<AppShell title={resource.data?.title ?? 'Alert detail'} onBack={navigation.goBack}>` — and the body that follows (AlertDetailScreen.tsx:329 onward) leads with the evidence image and a StatusPill; it never repeats the title. The header is the only place the alert's name is rendered.

### A slow response from the previous filter makes "Show older" swap the whole list to the wrong filter's alerts and hide that more exist

- **Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:57-74`
- **Owner sees:** Tap a severity chip, wait a moment, then tap "Show older": the list can silently fill with alerts the filter was meant to exclude, and the app then acts as if that is the complete set — no banner, no button, nothing to say the rest of the queue is still unreached.
- **Fix:** Take the `AbortSignal` `useResource` already passes and bail before touching `pagesRef` (`if (signal.aborted) return result;`), or stamp each loader run with a token and only write the cache when the token is still current.

`useResource` calls `loader(controller.signal)` and aborts the controller when the loader identity changes, but `useAlerts`'s loader ignores the signal entirely (`const loader = useCallback(async () => {` — no parameter, and `services.api.getAlerts` takes none). The in-flight request therefore runs to completion and its body still mutates the shared `pagesRef` cache, unguarded by any cancellation check:

```
if (page === 1) {
  cache.scope = scope;
  cache.pages.clear();
}
```

Sequence: page 1 of filter A is in flight; the owner taps a severity chip, so scope becomes B and a page-1 request for B starts. If A's response lands after B's, A's loader body — cancelled, so its return value is discarded — nevertheless clears the cache, writes `cache.scope = 'A'` and stores A's fifty rows. The screen correctly shows B (from B's `setResult`), but the cache now says A. The next press of "Show older" runs the loader with `page = 2`, `scope = 'B'`, hits `else if (cache.scope !== scope)` at line 72 and returns `flattenPages(cache.pages)` — filter A's fifty rows — with **no** `truncation` field. That result is not cancelled, so it reaches the screen: the list is replaced by the previous filter's alerts, and because `truncation` is absent, `state.truncated` becomes null, `hasMore` goes false, and both the "more not loaded" banner and the "Show older" button disappear.

### Opening an alert and coming back throws away the pages the owner just loaded — the queue jumps back to the first fifty every time

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:61-69`
- **Owner sees:** Working the queue is the whole point of this change, and it undoes itself: page down to alert 60, open it, acknowledge it, press back — and you are staring at the first fifty again, with the alert you just handled nowhere in sight. Every single alert past the first page costs another "Show older". The same thing happens if you glance at the Live tab and come back.
- **Fix:** Give `useAlerts` a separate `refresh()` that re-fetches the pages already held (bump `attempt` without touching the cursor) and point the focus effect at that; keep the page-1 reset for pull-to-refresh and for the error retry.

The focus effect holds `state.reload` in a ref and calls it on every refocus:

```
const reloadRef = useRef(state.reload);
reloadRef.current = state.reload;
...
if (focusedOnce.current) reloadRef.current();
```

`state` comes from `useAlerts`, which overrides `reload` (`useAlerts.ts:116` returns `{ ...state, reload, loadMore, hasMore }`), and that custom reload resets paging:

```
if (page !== 1) setCursor({ scope, page: 1 });
else state.reload();
```

So the refocus that exists to show an acknowledgement also collapses the accumulated pages back to page one. It fires on every pop back from AlertDetail and on every tab switch away and back. The header comment reasons about the callback's _identity_ (correctly — a fresh identity would loop), but the function it stabilises is the one that resets the cursor, so the outcome it was trying to avoid happens anyway, just on focus instead of on every page change.

### If loading the next page fails, every alert already on screen vanishes and is replaced by a full-screen error

- **Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:63`
- **Owner sees:** On a patchy connection, one tap on "Show older" can wipe the hundred alerts you were part-way through triaging and leave "Could not load" on the screen. Pressing Retry does not put them back — it starts you over at the top of the queue.
- **Fix:** On a failed page > 1, keep the pages already held: return `{ ok: true, data: flattenPages(cache.pages), truncation: { shown, capped: true } }` and surface the failure as an inline message on the footer button rather than replacing the list.

`if (!result.ok) return result;` hands the failure straight to `useResource`, which does `setResult(next)`, discarding the previous successful result. `resolveResourceState` then returns `{ status: 'error', data: null, ... }` (`state/resourceState.ts:60-68`), and `ResourceBoundary` renders `<ErrorState title="Could not load" ...>` instead of `children(state.data)` (`design-system/components/ResourceBoundary.tsx:60-67`). The accumulated pages survive in `pagesRef` but nothing can show them. Recovery is worse: `onRetry` is `state.reload` (`AlertsNavigator.tsx:114`), which — because `page !== 1` — resets the cursor to page 1, so retrying restarts from the first fifty rather than retrying the page that failed.

Before this commit there was no way for a user gesture to trigger a second fetch, so a mid-session failure could not blank a populated list.

### Opening a site on the Live tab leaves the card with a chopped-off, unclosed bottom edge

- **Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:116`
- **Owner sees:** Tapping a site on the Live tab makes its card look broken: the box loses its bottom line and its rounded bottom corners, and the floors, zones and camera tiles spill out below it with no box around them at all. Collapsed sites still look right, so it only goes wrong at the moment the owner opens one.
- **Fix:** Wrap the floor, zone and tiles branches of `renderItem` in a `View` whose style is `childBoxStyle(theme, INDENT_FLOOR|INDENT_ZONE|INDENT_TILES, FLOOR_TOP_GAP|ZONE_TOP_GAP|TILES_TOP_GAP, item.last)` — the row types already carry `last`. If the layered card is not wanted, delete `childBoxStyle`, the seven constants and the `last` field, and restore the unconditional site radius/border.

This commit rewrote the site card to be drawn in two halves. `TreeRowButton` now strips the site header's bottom border and bottom radius the moment it is open (`:320  borderBottomWidth: site ? (open ? 0 : 1) : 0`, and the matching `borderBottomLeftRadius/RightRadius: site ? (open ? 0 : theme.radius.lg) : ...` at :318-319), on the stated assumption that the rows underneath re-draw the card's left/right edges and close its bottom. The function that does that, `childBoxStyle(theme, indent, topGap, last)` at :116-131, is never called. Neither are the seven constants written for it — `INDENT_FLOOR`, `INDENT_ZONE`, `INDENT_TILES`, `SITE_GAP`, `FLOOR_TOP_GAP`, `ZONE_TOP_GAP`, `TILES_TOP_GAP` (:48-58) — nor the `last` flag that `flattenTree` computes and mutates onto the closing row at :196. `renderItem` returns the floor row (:577-590), the zone row (:591-604) and the tile run (:605-628) as bare, unwrapped elements; none of them reads `item.last` and none applies a border. Grep over the committed file finds `childBoxStyle` only at its own definition and inside a comment. The parent revision had no open/closed distinction at all (`borderRadius: site ? theme.radius.lg : theme.radius.md, borderWidth: site ? 1 : 0`), so this is a regression introduced here, not a pre-existing gap.

### Searching or filtering the Live tab shows site headings and no cameras at all

- **Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:177`
- **Owner sees:** An owner types a camera name into the Live search box and the screen answers by deleting sites, not by finding the camera. The camera they searched for is not on screen; they still have to guess which of the remaining site cards to open, then the floor, then the zone. Picking a zone chip in the new filter sheet behaves the same way — the sheet closes onto a list of collapsed headings.
- **Fix:** When `shown !== null`, treat every site/floor/zone that has a surviving camera as expanded — e.g. pass an `expandAll` flag into `flattenTree` and short-circuit the three `expanded.has(...)` checks at :177, :185 and :189 while a search or filter is narrowing.

`shown` (:465-472) is the set of cameras that survived the search box and the filter sheet, and `flattenTree` uses it only to decide which sites are worth listing (`if (floors.length === 0) continue;` at :175). Immediately after pushing the site row it does `if (!expanded.has(site.key)) continue;` (:177) — so nothing below a collapsed site is emitted, matches included. `expanded` starts empty (`:447  useState(() => new Set())`) and the only thing that ever writes it is the `toggle` callback bound to a heading tap (:448-454); no code path expands a site because a search or a filter matched inside it. Every camera in the tenant is therefore hidden behind at least one manual tap, and behind two or three where floor and zone headings resolve to names.

### More than six live tiles on screen makes healthy cameras read "Unable to connect right now", and they never recover

- **Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:245`
- **Owner sees:** Open a zone with eight cameras and the bottom two tiles say "Unable to connect right now" even though those cameras are perfectly healthy and the server never refused anything. Scrolling slightly does not clear it. In a product whose job is telling the owner what they cannot see, this is a false alarm about their own equipment.
- **Fix:** Pick the sessions deterministically instead of letting the tiles race: give `flattenTree`/`LiveTile` the tile's index among currently-viewable tiles and only set `active` for the first six in reading order, so the rest read "Live view paused" (a pause the app chose, which is the truth) rather than a connection failure.

Every visible tile calls `useLiveVideoSession({ camera, active: decision.active && !offline && measured })` (:245-248). The pool is built with `maxSessions: 6` (RedesignV2App.tsx:101) and `start()` refuses beyond that: `if (this.active.size >= maxSessions) return gridError('The visible live preview budget is full.')` (nativeLiveGridPlaybackPool.ts:46-47). The hook turns any non-ok start into a hard failure — `if (!started.ok) setSession({ status: 'unavailable' })` (useLiveVideoSession.ts:78) — and `previewStatusLabel` renders an `unavailable` session on a camera that is not itself offline as `'Unable to connect right now'` (previewPolicy.ts:69). Two columns of square tiles put roughly eight rows-worth of cameras inside the viewport on a normal phone, and the `FlatList` sets no `viewabilityConfig` (:551-560), so RN's default counts a row as viewable the moment any part of it enters the viewport. The losers of that race are the bottom tiles. Worse, nothing retries: the hook's effect deps are `[active, agentId, attempt, cameraId, livePool, resourceId]` (:91) and the grid passes no `attempt`, so once slots free up (the owner scrolls the top tiles away without moving the failed ones off screen) the failed tiles keep their failure state until they leave the viewport entirely. The commit's own `ponytail:` note at :238-241 acknowledges the race but describes it as a tablet-only problem; on a two-column phone it is reachable in any zone with more than six cameras.

### Press play on a camera's detail screen and nothing happens at all, with no message

- **Where:** `apps/mobile/src/redesign-v2/live/LiveNavigator.tsx:202`
- **Owner sees:** An owner opens a camera from an alert or a notification, presses the big play button, and the phone does nothing — no picture, no spinner, no "couldn't connect". Pressing it again does nothing again. They cannot tell whether the app is working, the network is down, or the camera is broken.
- **Fix:** Track a pending/failed state around `openLive` and surface it on `CameraHero`: disable the control and show progress while the lookups run, and on failure open the overlay anyway (its status copy is already honest) or show an inline "Couldn't open live view" with a retry. Add a `.catch` so a thrown request cannot vanish.

`openLive` (:202-231) has three paths. If the camera is not already in the loaded list it awaits `services.api.getLiveGroups(...)` (:215) and then `services.api.getCameraDetail(...)` (:227), and the last line is `if (result.ok) setFullscreen(...)` (:228) with no `else`. When both calls fail — offline, 401, a 5xx — the function returns having changed no state: no modal, no error, no toast, no spinner. It is also invoked as a floating promise: `CameraDetailScreen`'s new play control does `onPress={() => onOpenLive(model.cameraId)}` against a prop typed `(cameraId: string) => void`, so a rejection anywhere in the two awaits is an unhandled rejection rather than anything the screen shows. The same silence covers the whole latency window: on a notification or deep-link arrival `cameras` is empty, so the happy path is still two sequential network round-trips during which the button gives no feedback at all.

### The alert-analytics 'still needs someone' count uses a status spelling ('acknowledged') that doesn't match the confirmed wire vocabulary ('ack'), and no test ever exercises the real token

- **Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts (RESOLVED_STATUSES, in projectAlertAnalytics) and apps/mobile/src/redesign-v2/insights/analyticsProjection.contract.test.mjs`
- **Owner sees:** If the Insights alerts card's status breakdown reuses the same status vocabulary as the alerts list (very likely, same domain), every alert the owner has already acknowledged still gets counted in the 'still needs someone' figure on the card - an owner who has cleared their queue sees a number claiming work is outstanding when it isn't. The test suite stays green even though this is wrong, because it never checks the one status value that matters.

RESOLVED_STATUSES = new Set(['resolved', 'closed', 'acknowledged', 'dismissed', 'cleared']). CURRENT_TASK.md's own captured wire truth for this tenant is 'alert vocab is new|ack|closed (NO "open")' - the real token is 'ack', not 'acknowledged'. Every test added for this function only exercises 'new', 'closed', and a made-up 'escalated_to_guard' key - never 'ack', the one real status value this set is supposed to match but doesn't. Searching the test file for the literal 'ack' status token returns nothing.

### The new plate-masking function fully unmasks any plate of 4 characters or fewer, contradicting the standing 'masking is default, last 2 chars only' rule, and it has zero test coverage

- **Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:83-99 (maskPlateForList)`
- **Owner sees:** For a short plate (a real format in several regions, and just as real is a partial/garbled OCR read that happens to land at 4 characters), the Plates screen shows the complete, unredacted plate number instead of masking it - exactly the personal-data exposure the masking rule exists to prevent, and nothing in this commit's tests would flag it if it regresses further or is copied elsewhere.

'if (trimmed.length <= 4) return trimmed; // too short to mask without hiding all of it' - for any plate 4 characters long or shorter, the full, unmasked plate is returned instead of the last-2-characters mask CURRENT_TASK.md states as the standing default. This commit adds no test file or test case for maskPlateForList at all - no assertion anywhere covers the short-plate branch, so a real personal-data-masking rule violation ships with no test that could ever have caught it.

### Screenshot-guard tests read a gitignored, un-generated MainActivity.kt - they crash on a fresh checkout/CI instead of proving the fix

- **Where:** `apps/mobile/plugins/withAndroidSecurity.contract.test.mjs:9`
- **Owner sees:** The team believes this test now proves every build ships with screenshot protection on camera feeds and number plates. On a clean checkout or CI machine - the exact place that should catch a regression before a store build goes out - the test does not fail with a clear 'screen-capture protection was not applied' message; it fails, or silently does not run depending on the harness, with an unrelated missing-file error. That is the same 'looks green, protects nothing' failure mode the commit was written to fix, just moved one layer up: from 'the regex never matched' to 'the file the regex runs against was never there.'
- **Fix:** Either commit a minimal fixture MainActivity.kt (both Kotlin and Java forms) under a test-fixtures path the test reads instead of the gitignored android/ output, or add a real pretest step that runs expo prebuild --platform android before this test file executes, and guard the readFileSync with a clear skip/fail message naming that requirement if the file is absent.

The commit's own message frames the previous test as dishonest: it only grepped withAndroidSecurity.js's own source for the string FLAG_SECURE, so it passed for months while the real insertion never fired. The fix reads the actual generated MainActivity.kt from disk instead of a fixture - the right instinct. But apps/mobile/android/ is listed in the repo-root .gitignore and has zero tracked files at this commit (confirmed: git ls-files apps/mobile/android is empty, and git show c4f8387f:apps/mobile/android/.../MainActivity.kt reports the path exists on disk but not in the commit). That directory is only produced by expo prebuild (package.json prebuild:android script), and pnpm test - node --test ... plugins/\*.contract.test.mjs ... - never runs prebuild first. The fs.readFileSync call sits at module top level, outside any test(), so on a fresh git clone or a CI runner that has not separately run Android prebuild, the whole test file throws ENOENT before any of the three tests that depend on it (screen capture is blocked in the MainActivity this repo actually generates; a second prebuild does not set the flag twice; a MainActivity the plugin cannot patch fails the build instead of shipping unprotected) get to make an assertion.

### The 7-bar trend chart always overflows its own box — the tallest bar pushes out of the chart area, and at large font the day labels get eaten

- **Where:** `apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:178-224`
- **Owner sees:** On the Insights panel, the tallest bar in the little week chart either sticks up into the big numbers above it or is chopped off at the top. An owner who has made their phone text large sees the day labels and bars collide into an unreadable strip.
- **Fix:** Give the bar its own flex-1 track above the label instead of sizing it against the whole 72dp box (wrap the bar in a `flex: 1` view and let the percentage apply inside that), so the label always has its own room and the chart scales with the font.

The row is `height: 72` (line 187). Each column is `height: '100%'` with `justifyContent: 'flex-end'` (lines 194-199) and contains a bar whose height is a percentage of that same 72 (`height: `${...}%`` line 208) PLUS a caption label under it (lines 213-222) plus a 4dp gap. The tallest point always renders at 100%, so its column needs 72 + 4 + ~14 = ~90dp inside a 72dp box. Neither child can shrink (a percentage height and an auto-height Text, both flexShrink 0), so with flex-end packing the excess spills out of the top of the chart. At a 200% font scale the caption grows to ~28dp, so the box overflows by ~32dp and even a 60%-tall bar no longer fits. Depending on which ancestor clips, the bar either draws over the figures above it or is cut off — a cut-off tallest bar also breaks the only thing the chart is for, relative height.

### The new Notifications settings group can render a heading, a caveat, and no controls at all

- **Where:** `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:303-309`
- **Owner sees:** If the account's saved preferences come back without those exact four names, the owner opens Settings, sees the word "Notifications", a sentence saying nothing will be delivered yet, and then nothing — no switches, no error, nothing to press. It reads as a broken screen.
- **Fix:** Pass `isEmpty: (values) => Object.keys(values).length === 0` to `useResource` in `usePreferences`, so the boundary shows its already-written empty copy and its retry instead of a silent null.

`rows` keeps only preferences the server sent as real booleans, then `if (rows.length === 0) return null;`. `usePreferences.ts:32` calls `useResource` with no `isEmpty`, and `resourceState.ts:76` only produces the 'empty' status when `isEmpty` says so — an object with none of the four keys resolves as 'ready'. So `ResourceBoundary`'s `emptyTitle`/`emptyBody` ("No notification choices yet") can never fire for this hook, and the success branch renders nothing. What is left on screen is the `SectionHeader title="Notifications"` (line 276) and the delivery note (lines 282-291) over blank space, with no retry and no explanation. This is not hypothetical for this repo: the four key names (`criticalAlerts`, `systemUpdates`, `lnprHits`, `backgroundPush`, settingsModel.ts:64-89) are asserted against a fixture, and the standing rule here is that fixtures have repeatedly encoded shapes the server never sends.

### A screen reader reads plate rows as a string of "bullet bullet bullet", and never says the vehicle is on a watchlist

- **Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:366`
- **Owner sees:** A blind owner swiping the plate list hears "bullet bullet bullet bullet A B, Main Gate, in, 10:32" for every row, and is never told which of those vehicles is on the watchlist — the one fact the list exists to surface.
- **Fix:** Build the row's accessible name from the unmasked-but-spoken-safe parts: say "Plate ending A B" instead of the bullet string, and append the disposition label (`disposition.label`) so the watchlist/restricted state is spoken as well as coloured.

`const plate = visit.plateText ? maskPlateForList(visit.plateText) : '—'` now feeds the masked string straight into the row's accessible name at line 370: `accessibilityLabel={[plate, where, direction, time].join('. ')}`. `maskPlateForList` (lines 96-112) replaces every hidden character with '•', so the spoken name of each row begins with four to eight "bullet" announcements before the two readable characters. Separately, the `Pressable` carries its own `accessibilityLabel`, which replaces its children for assistive tech — so the `StatusPill` at line 397 that marks a visit as watchlist/restricted (the only reason to look at the row) is never spoken, while a sighted user gets it as a coloured pill.

### The plate search box lost its name: nothing on screen or spoken says what to type once you start typing

- **Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:187-192`
- **Owner sees:** A screen-reader user lands on an edit box that announces no purpose. Any user who types one character and gets interrupted comes back to a box with a stray letter in it and nothing anywhere saying it is the plate search.
- **Fix:** Give `TextField` an `accessibilityLabel` fallback to `placeholder` when `label` is empty, and skip rendering the label `<Text>` when the string is empty.

The visible label was replaced with `label=""` plus `placeholder="Search a plate number"`. `TextField.tsx:56` sets `accessibilityLabel={error ? ... : label}`, i.e. the field's accessible name is now the empty string — an explicit empty content description rather than an absent one, which suppresses the fallback a screen reader would otherwise build from the hint. `TextField.tsx:31-39` also still renders an empty `<Text>` above the box. The placeholder is the only remaining description, and a placeholder disappears the moment the first character is typed.

### "Immediately" does not fit its chip — the fingerprint grace setting truncates, and worse at large font

- **Where:** `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:254-266`
- **Owner sees:** The security setting that decides how soon the phone re-asks for a fingerprint shows its first option as a squeezed or cut-off word — and it is worst exactly when it is the one selected. An older owner running large text cannot read which grace period is active.
- **Fix:** Let the chips wrap (`flexWrap: 'wrap'` with a minimum chip width) or stack them one per line above a font scale threshold, the way `CameraPreviewCard.tsx:55-56` already does with `useWindowDimensions().fontScale`.

Four chips share the row with `flex: 1` (line 234) inside `padding: theme.spacing.md` (line 214) within a screen already padded by `md` (line 154), so on a 360dp phone each chip gets roughly (360 − 32 − 32 − 24 gaps) / 4 ≈ 68dp. The selected chip additionally renders a 14dp check icon plus a 4dp gap (line 253), leaving ~50dp of text room. "Immediately" is 11 characters at `fontSize.label` (13) — about 77dp — and `minimumFontScale={0.85}` (line 256) floors the shrink at ~65dp, so `numberOfLines={1}` truncates. With the system font at 200% the same word needs ~150dp in a 68dp chip. `minimumFontScale` is also an iOS-only prop, so the Android result is a different failure, not a better one.

### The launch screen is now blank: the Veyviz logo is white on a near-white background

- **Where:** `apps/mobile/app.json:1 (expo.splash — "image": "./assets/branding/splash-dark.png", "backgroundColor": "#F3F5F9")`
- **Owner sees:** Every launch, on every phone, the owner sees a plain off-white screen with a small blue fragment floating in it instead of the Veyviz logo. On a slow start that blank screen is indistinguishable from the app hanging — the same symptom the error boundary in this commit was added to prevent.
- **Fix:** Ship a light-background splash asset (a dark or coloured mark) and point `splash.image` at it, or keep the dark artwork and set `splash.backgroundColor` to the dark surface. `assets/branding/source/veyviz-logo-dark-transparent.png` already exists and is the obvious source for the light-background variant.

The commit flipped the splash backgroundColor from #0B0E11 to #F3F5F9 but kept the same artwork, `assets/branding/splash-dark.png` — the only splash asset in the tree (`git ls-tree c4f8387f -- apps/mobile/assets/branding` lists no light variant). I decoded the committed PNG: it is 512x512 32bpp ARGB, fully transparent outside the mark, and the mark itself is overwhelmingly pure #FFFFFF (3893 of ~4200 sampled opaque pixels) with a small #1063FF accent. Average opaque colour is RGB(238,244,255). White #FFFFFF against #F3F5F9 is a contrast ratio of 1.05:1; the mark's own average is 1.01:1. `resizeMode: "contain"` means the transparent area is filled with backgroundColor, so nothing composites behind the white. The blue accent is the only thing that clears any contrast floor at all (4.5:1). The old dark background is exactly what made this asset legible.

### With Dark theme selected, the strips behind the notch and home indicator stay bright white on every screen

- **Where:** `apps/mobile/App.tsx:125`
- **Owner sees:** An owner who turns on Dark (often the reason they turned it on is glare or light sensitivity) gets a glowing white bar across the top and bottom of every single screen, and the privacy card in the app switcher gets a white outline.
- **Fix:** Move the SafeAreaView inside the theme (or read the stored scheme once at the App level) and set the container background from `theme.color.bg` instead of a frozen hex.

`container: { flex: 1, backgroundColor: '#F3F5F9' }` is a hardcoded literal on the `SafeAreaView` that wraps the whole app, and it sits above `ThemeProvider` (which lives inside `RedesignV2App`), so it can never react to the theme. Dark is a real, persisted, owner-selectable setting: `more/SettingsScreen.tsx:138-145` writes `THEME_KEY` and `RedesignV2App.tsx` reads it back through `useStoredScheme()`. The dark palette background is `#0E1218` (`design-system/tokens.ts:114`). `SafeAreaView edges={['top','right','bottom','left']}` applies the insets as padding, and that padding region paints the container colour, so the inset bands are #F3F5F9 while the app body is #0E1218. The comment at App.tsx:121-124 states the reasoning as "otherwise the owner sees a dark frame around a light app" — the fix inverts the same defect for anyone who picks Dark. Same literal also breaks the privacy shield: `privacyShield` is #07111f (App.tsx:155) and is absolutely positioned inside the padding box, so in the app switcher the dark protection panel is now framed by a light border it used to match.

### At large font sizes the error screen's only escape button is clipped off-screen

- **Where:** `apps/mobile/App.tsx:127-149`
- **Owner sees:** An older user running large text who hits a crash sees a wall of text with the "Try again" button chopped off the bottom and no way to scroll to it. Their only remaining option is to force-quit the app, which is precisely the thing the screen was written to avoid.

The recovery screen is a plain `View` with `flex: 1, justifyContent: 'center'` and no `ScrollView`. Its content is a 20sp title, a ~180-character body at 15sp, and the "Try again" `Pressable`. React Native scales `fontSize` (and `lineHeight`) by the system font scale, but a centred flex column cannot scroll and Views clip on Android by default. At the 200% accessibility font scale on a 360x640dp phone the body alone runs roughly eleven 44dp lines; title + body + margins + button comes to well over the ~590dp of usable height, and because the column is centred the overflow is cut from both ends — the button at the bottom goes first.

### Every cold launch now opens on a blank light screen — the splash logo is white artwork on a white background

- **Where:** `apps/mobile/app.json:11-15`
- **Owner sees:** The first thing the owner sees every time they open the app is a plain off-white screen with no Veyviz logo on it, for the whole launch. It looks like the app failed to start.
- **Fix:** Point `splash.image` at a light-background asset built from `assets/branding/source/veyviz-icon-light-512.png` (dark ink, avgLum 20.2), which is already in the tree — or revert `splash.backgroundColor` to a dark value. The two must be chosen together.

The commit changed `splash.backgroundColor` from `#0B0E11` to `#F3F5F9` but left `"image": "./assets/branding/splash-dark.png"` untouched. I decoded that PNG from the commit: 512x512 RGBA, 78,656 opaque pixels, average luminance of the opaque (visible) pixels = 243.5/255 — near-white ink on transparency. The new background `#F3F5F9` has luminance ~244.6. Contrast ratio is effectively 1.0, so the mark disappears. The repo's own naming confirms the direction: `assets/branding/source/veyviz-icon-dark-512.png` is the same size/opaque-pixel count with avgLum 243.5 (identical to splash-dark.png), while `veyviz-icon-light-512.png` has avgLum 20.2 and `veyviz-logo-light-transparent.png` has avgLum 18.7. `-dark` here means 'artwork for a dark background'. The commit swapped the background to light and kept the dark-background artwork.

### The screenshot-protection check the commit exists to add cannot run on any machine that has not already prebuilt — including CI

- **Where:** `apps/mobile/plugins/withAndroidSecurity.contract.test.mjs:12-15`
- **Owner sees:** The safeguard that is supposed to stop a build shipping camera feeds and number plates that any screenshot can capture is not enforced anywhere except a developer machine that happens to have prebuilt. On CI or a fresh clone the whole mobile test command fails for an unrelated-looking file-not-found, which is exactly the kind of failure someone skips.
- **Fix:** Commit a small pinned copy of the generated `MainActivity.kt` as a fixture next to the test and assert against that, and keep a separate optional assertion against `../android/...` guarded by `fs.existsSync` so it strengthens the check locally without breaking a clean checkout. Bump the fixture when the Expo template changes.

The test does a top-level `fs.readFileSync(new URL('../android/app/src/main/java/ai/veyviz/mobile/v1/MainActivity.kt', import.meta.url), 'utf8')`. `.gitignore:136` is `apps/mobile/android/` — that directory is not tracked; it only exists after `expo prebuild`. `apps/mobile/package.json:14` runs `node --test "plugins/*.contract.test.mjs"` as part of `pnpm test`, so on a clean checkout the read throws ENOENT at module load and the entire file fails before a single assertion runs. It is also broken mid-flight by the repo's own `prebuild:android` script (`expo prebuild --platform android --clean`), which deletes `android/` before regenerating it. The commit message argues the old test 'only grepped this file's own source... which passed happily while the insertion never fired'; the replacement swaps a test that always passes for one that only runs on one laptop and hard-fails everywhere else.

### If the owner turns on dark mode, the frame around the app and the crash screen stay white

- **Where:** `apps/mobile/App.tsx:125,127-149`
- **Owner sees:** An owner who switches the app to dark in Settings gets a dark app sitting inside a white strip behind the notch and above the home bar, a white keyboard, and — if anything crashes — a bright white error screen at night.
- **Fix:** Move the shell inside the theme: read the active scheme (the same `useThemeControl`/`useTheme` the rest of v2 uses) and drive `container` from `theme.color.bg`. For the error boundary, which sits above the provider, pass the persisted scheme in or read the stored `THEME_KEY` value. Drop `userInterfaceStyle` to `"automatic"` unless a native reason requires pinning it.

`styles.container` was changed from `#07111f` to `#F3F5F9`, and the new recovery screen hardcodes `#F3F5F9`/`#151A23`/`#5A6472`/`#2856FF`. Those are verbatim light-palette values from `src/redesign-v2/design-system/tokens.ts:94,98,99,101` (`bg`, `text`, `text2`, `primary`). But dark is a real, persisted owner setting: `src/redesign-v2/more/SettingsScreen.tsx:76` reads `useThemeControl()` and line 140 does `setScheme(next)` with the choice written to storage. `theme.ts:47` only makes light the _default_, not the only option. The comment added at App.tsx:121-124 justifies the change by citing `DEFAULT_SCHEME` — it fixes the default case and breaks the chosen-dark case, so the shell is hardcoded to one scheme either way. Compounding it: `tools/checkV2Tokens.mjs:94` roots its scan at `src/redesign-v2`, so App.tsx is outside the token gate entirely — these five literals can drift from tokens.ts forever without the gate noticing. `app.json:9` `"userInterfaceStyle": "light"` additionally pins the native chrome (keyboard, system dialogs) to light regardless of the in-app choice.

### Tapping "Show older" on a bad connection wipes the whole notifications (and reports) list off the screen

- **Where:** `apps/mobile/src/redesign-v2/more/useNotifications.ts:52`
- **Owner sees:** The owner has scrolled through 50 or 75 notifications, presses "Show older" in a lift or on patchy signal, and everything they were reading vanishes, replaced by a full-screen "Could not load". The same happens on the Reports screen with "Look further back".
- **Fix:** Keep the cursor out of the loader identity (read it from a ref, and use `attempt`/an explicit page-request counter as the effect trigger), or let `keepLastGood` hold the previous payload across a loader change when the caller says the new request extends the old one.

`loader` is `useCallback(..., [services, cursor])`, so pressing "Show older" (which does `setCursor(next)`, line 73) creates a NEW loader identity. In `useResource`, the held payload is only preserved across a failure when the loader is the same object: `keepLastGood(previous?.loader === loader ? previous.value : null, next)` (state/useResource.ts:66) — with a changed loader the previous value is passed as `null`, and `keepLastGood` then returns the error unchanged (`if (next.ok || !previous?.ok) return next;`, useResource.ts:33). Status becomes 'error'/'offline', and `ResourceBoundary` renders `ErrorState` INSTEAD of children (design-system/components/ResourceBoundary.tsx, `case 'error'`), so `state.data` is never reached. The commit's own comments claim the opposite: NotificationsScreen.tsx:74-76 and useNotifications.ts:114-116 say a failed page "keeps its place" and does not "throw away every older page the owner pulled in". The pages do survive in `pagesRef`, so a successful "Try again" restores them — but between the failed press and a successful retry the list is gone from the screen.

### Pull-to-refresh while a page is still loading leaves a stale page of notifications cached and makes the next "Show older" skip a page

- **Where:** `apps/mobile/src/redesign-v2/more/useNotifications.ts:29`
- **Owner sees:** After a pull-to-refresh that interrupts a load, part of the list is quietly a snapshot from before the refresh — notifications shown in their old read/unread state — and one page of history is never re-read from the server.
- **Fix:** Accept the signal in the loader, pass it to `listNotifications`, and bail out of the `pagesRef`/`nextCursorRef` writes when `signal.aborted` is true.

`useResource` gives its loader an `AbortSignal` (`loader: (signal: AbortSignal) => ...`, useResource.ts:44, called as `loader(controller.signal)` at line 70) and aborts it on cleanup. `useNotifications`'s loader takes no argument (`useCallback(async () => {`) and never passes a signal to `services.api.listNotifications`. So when the effect is torn down, only `settle` is suppressed (`if (cancelled) return`, useResource.ts:63) — the request keeps running and its body still executes the two ref writes: `pagesRef.current.set(cursor ?? FIRST_PAGE, ...)` (line 41) and `nextCursorRef.current = ...` (line 43). Concretely: press "Show older" (cursor='c1'), pull to refresh before it lands. The refresh clears the map and installs a fresh page 1; the abandoned page-2 response then lands and writes `pagesRef['c1'] = <pre-refresh page 2>` and `nextCursorRef = 'c2'`. The next "Show older" reads 'c2', so page 2 is never re-fetched and the pre-refresh copy is spliced back into the list from cache.

### Coming back from an alert throws the owner back to the first fifty, undoing "Show older" every single time

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:64-69 (with apps/mobile/src/redesign-v2/alerts/useAlerts.ts:106-111)`
- **Owner sees:** The owner presses "Show older" to reach the 28 alerts beyond the first page, taps one, acknowledges it, presses back — and the list is back to 50 rows, scrolled to the top, with the older alerts gone again. Working the tail of the queue means pressing "Show older" and re-scrolling after every single alert, which is the exact problem this commit says it fixed.
- **Fix:** On focus, re-fetch the pages already loaded instead of resetting the cursor — e.g. give useAlerts a `refresh()` that bumps `state.reload()` while leaving `cursor` alone, and have the loader refill `cache.pages` for the current page only (or loop pages 1..page). Reserve the page-1 reset for pull-to-refresh and filter changes.

The new focus effect fires `reloadRef.current()` on every focus after the first. `reloadRef.current` is `useAlerts`'s new `reload`, which is not a refetch when more than one page is loaded — it is a reset: `if (page !== 1) setCursor({ scope, page: 1 }); else state.reload();`. Setting the cursor to page 1 changes the loader identity, and the page-1 branch of the loader does `cache.scope = scope; cache.pages.clear();`, discarding every accumulated page. The comment above the effect says the stable callback identity stops "'Show older' straight back to page one" — but stable identity only stops the effect re-running; the action it runs still resets the cursor. So the very thing the comment guards against is what the effect does on purpose, once per return.

### A site page tells the owner "Nothing has happened here recently" using one capped, tenant-wide page of alerts

- **Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:157-166`
- **Owner sees:** For kgf-studio (78 unresolved alerts, 50 fit on a page), a site whose alerts are all older than the newest fifty shows a Home card saying "Needs attention" or "Status unknown", and then the site's own page says "Nothing has happened here recently." A confident all-clear over a site that has alerts the app simply did not load.
- **Fix:** Pass the capped fact into this screen (it is already on the model as `camerasPartial`-style state) and, when the alerts page was capped, word the empty state as "No recent incidents were loaded for this site" — or withhold the section — rather than claiming nothing happened.

`const incidents = model.attention.filter((item) => item.siteId === site.id);` and then `incidents.length === 0` renders `title="Nothing has happened here recently."`. `model.attention` is built in homeProjection.ts:206-212 from the single 50-row alerts page HomeNavigator fetches (HomeNavigator.tsx:126, `getAlerts(session, undefined, 1, { status: 'new,ack' })`). This commit added `capped.alerts` precisely because that page is a floor, and homeProjection's own test asserts "a capped alerts page cannot call a quiet site all clear" — but the rule was applied only to `SiteSummary.openAlerts` and `tone`, not to this screen's empty state, which sits one tap below the card the rule fixed.

### Home's headline sentence can still print "50 things need your attention" — the page limit stated as the portfolio total

- **Where:** `apps/mobile/src/redesign-v2/home/attentionRanking.ts:222 (reached from apps/mobile/src/redesign-v2/home/homeProjection.ts:235 and :260)`
- **Owner sees:** On the first screen the owner checks, the sentence under the greeting reads a hard "50 things need your attention" when the truth is 78 — and when the only reason is a large camera list, nothing on the screen warns that the number is a floor.
- **Fix:** Do not fall back to `items.length` when the list it came from was capped. Pass the capped flag into `summariseAttention` (or make `knownTotal` mandatory) and, when no total can be established, say "Several things need your attention" / omit the number rather than printing the page size.

`summariseAttention` does `const count = knownTotal ?? items.length;`. `knownTotal` is `attentionTotal`, computed at homeProjection.ts:235 as `openAlerts !== null && !capped.cameras ? openAlerts + cameraFaults : null`. So it is null in two reachable cases: the alert-aggregate fetch failed (HomeNavigator.tsx:135-137 pushes 'alert totals' into `failed` and passes `alertAggregate: null`, making `openAlerts` null), or the camera page came back at the 50 cap. In both, the sentence falls back to `items.length` — the length of the capped 50-row alerts page plus camera faults. homeProjection.ts:229-233 states in its own comment that "Home announced '50 things need your attention'... the alerts page limit, exactly" was the bug being fixed; the fallback that produced it is untouched. With `capped.cameras` alone there is no caveat text either, because `unavailable` stays empty.

### The alerts queue quietly stops one alert short of the 78 the app itself advertises, and says nothing

- **Where:** `apps/mobile/tests/render/v2/alerts-list-paging.render.test.tsx:106 and :123 (mechanism in apps/mobile/src/redesign-v2/alerts/useAlerts.ts:31, :85, :92)`
- **Owner sees:** Home says 78 things need your attention. The owner opens Alerts, presses 'Show older' until the button disappears, and has read 77. The 78th alert exists, is counted, and cannot be reached from anywhere in the app. Nothing on screen admits it.
- **Fix:** Compare unique rows assembled against the server total before withdrawing the offer: keep 'Show older' (or keep truncation.capped true) while `items.length < total`. Assert that reconciliation in the test instead of asserting the button vanishes at 77.

The new test builds exactly the kgf-studio shape: page 1 = rows 1-50, page 2 = rows 50-77 (the boundary row repeats because a newer alert landed between fetches), server total = 78. flattenPages de-duplicates by id, so 77 unique rows reach the screen. hasMore is `page * PAGE_LIMIT < total` -> 2\*50=100 < 78 is false, so `truncation` is null and `capped` is false. The test then asserts `expect(view.queryByLabelText('Show older')).toBeNull()` and calls that correct — but 77 != 78. The de-dup fixes the visible repeat and leaves the alert that was pushed off page 2 unreachable, with no 'Show older' button and no 'more not loaded' banner (capped:false suppresses it too). The source comment at useAlerts.ts:22-24 claims the de-dup stops the app 'silently hiding the one it pushed off'; it does not — it hides it silently in a different place.

### The test titled 'renews the session behind the scenes' passes whether or not the session is renewed

- **Where:** `apps/mobile/tests/render/v2/auth-controller.render.test.tsx:337-346`
- **Owner sees:** The blocker was 'about fifteen minutes after signing in every screen starts failing at once'. This commit's evidence that it is fixed is a test that cannot tell the difference. If mid-session renewal breaks again, the suite stays green and nobody finds out until a phone is in someone's hand.
- **Fix:** Assert the observable outcome: `expect(environment.api.refreshSession).toHaveBeenCalled()` plus that the camera list actually rendered after the retry, and that the persisted session's accessToken is the renewed one.

The whole test is: `environment.api.getCameras.mockResolvedValueOnce(REFUSED)` (one 401, second call succeeds), render, then `expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy()` and `expect(view.queryByText('Welcome back')).toBeNull()`. The Home greeting is built from `api.me`, which is not refused here, so the header renders regardless. Nothing asserts `api.refreshSession` was called, nothing asserts the stored token changed, nothing asserts the refused request was retried and its data reached the screen. Delete the entire renewal path from the controller and this test still goes green. The one test that does prove renewal is 'renews a stale session on the way in' (:~450, asserts accessToken becomes 'access-secret'), and it only covers the unlock path, not the mid-session 401 this test claims to cover.

### The shared auth harness feeds Home an alert-status bucket the gateway cannot send, so the calm Home these suites prove is not the calm Home the server produces

- **Where:** `apps/mobile/tests/render/v2/authControllerHarness.ts:124 (also apps/mobile/tests/render/v2/home-navigator.render.test.tsx:47 and :108)`
- **Owner sees:** The quiet-day Home screen that these tests certify — clean numbers, all clear — is rendered from a payload the server never sends. Whatever a real quiet day actually produces on a phone has not been rendered by anything in this suite.
- **Fix:** Make the harness send a bucket name from the real vocabulary (`[{ status: 'new', count: 0 }]`) and add one case with `byStatus: []` so the unknown branch is covered by a full-app render.

`getAlertAggregate` returns `byStatus: [{ status: 'open', count: 0 }]`. The vocabulary is new | ack | closed — this commit's own fixtures say so out loud three times (alerts-list-paging.render.test.tsx:26, alerts-acknowledge.render.test.tsx:33, nav-cross-tab.render.test.tsx:41). homeProjection.ts:142 computes `openBuckets = byStatus.filter(entry => entry.status !== CLOSED_STATUS)`, so the invented 'open' bucket survives the filter and `openAlerts` resolves to 0 (a claim: 'none'). With an empty array the same code resolves to null (unknown), which is the branch the source comment at homeProjection.ts:140-141 says exists precisely because 'no bucket to sum is not a rollup that counted zero'. Every suite that mounts the app through this harness — auth-controller, nav-cross-tab, typography — therefore exercises the 'zero' branch on a payload shape that cannot occur, and the 'unknown' branch is never reached by any full-app render.

### The Business page prints 'Sites 3' above a list of two, and the third site is invisible everywhere else in the app too

- **Where:** `apps/mobile/tests/render/v2/business-overview.render.test.tsx:20 and :82 (mechanism in apps/mobile/src/redesign-v2/home/homeProjection.ts:153, :257)`
- **Owner sees:** An owner with three sites reads 'Sites 3', scrolls, and counts two. There is no third card to tap, no explanation, and the alerts and cameras belonging to that third site are simply absent from every screen. It reads as a bug in the app rather than as 'we could not get a name for that one'.
- **Fix:** Render one line beside the count when `siteCount > sites.length` — e.g. '1 site could not be named and is not listed' — and assert it in this test alongside the '3'.

The fixture sets `siteCount: 3` with two entries in `sites`, and the test asserts `expect(view.getByText('3')).toBeTruthy()` with the comment '3, not the 2 sites listed below it - the unnamed site still counts'. The count is honest (homeProjection.ts:257 counts the raw array), but homeProjection.ts:153 (`if (!id || !name) continue;`) drops the unnamed site from `siteSummaries` entirely, so it never appears as a card, its cameras never roll into any site card, and it is not reachable from Home or Business. Nothing on the screen says why the number and the list disagree — and the test adds no assertion requiring a disclosure. The app discloses this class of gap everywhere else it occurs ('Showing Gate House — plate counts cover one site at a time', 'Showing 1 · more not loaded'); here it does not.

### Camera-detail health fallback test proves a code path the running app never executes

- **Where:** `apps/mobile/src/redesign-v2/live/cameraDetailProjection.contract.test.mjs:33-48`
- **Owner sees:** Opening a camera's detail screen when the detail endpoint's own row has no status still shows 'Status not reported', the exact contradiction with the Live tree (which already knows the camera's health) that the commit message and the code's own comments claim to have fixed. The two tests pass and look like proof the fix works end to end, but they only prove the fallback arithmetic inside the pure function is correct when someone remembers to pass `liveHealth` — which nothing in the app currently does.
- **Fix:** Have useCameraDetail.ts read the camera's health from the already-fetched live-groups data (or accept it as a param from the navigator/route) and pass it as liveHealth, then add a test at the useCameraDetail/screen level (not just the pure projection) that fails if the wiring is ever removed.

The two new tests 'projectCameraDetail falls back to the live row health when the detail row has none' and '...prefers the detail row health over the live row when both are present' call `m.projectCameraDetail(baseInput({ liveHealth: 'online' }))` directly. But `liveHealth` is never populated by production code: `apps/mobile/src/redesign-v2/live/useCameraDetail.ts` (unchanged by this commit) invokes `projectCameraDetail({ cameraId, camera, names, business, alerts, alertsCapped, recordings, recordingsCapped, unavailable })` with no `liveHealth` field, and neither `LiveNavigator.tsx` nor `CameraDetailScreen.tsx` threads a live-tree health value through. A repo-wide `git grep liveHealth` at this commit shows the identifier appears only inside `cameraDetailProjection.ts` and this new test file — no real caller ever supplies it.

### The app now launches to a blank grey screen — the splash mark is white on a near-white background

- **Where:** `apps/mobile/app.json:12`
- **Owner sees:** Every cold start shows an empty pale-grey screen with a faint blue sliver where the Veyviz mark should be. On a slow launch that reads as "the app didn't open", not "the app is loading" — the exact impression the commit was trying to remove.
- **Fix:** Point `splash.image` at a dark-ink splash rendered from `assets/branding/source/veyviz-logo-light-transparent.png`, or revert `splash.backgroundColor` to `#0B0E11` and keep `splash-dark.png`. Either way, add one assertion to `tools/buildProfiles.contract.test.mjs` that the splash image's dominant opaque colour clears 3:1 against `splash.backgroundColor` — the next pairing mistake then fails the build instead of shipping.

The commit changed `splash.backgroundColor` from `#0B0E11` to `#F3F5F9` (app.json:14) but left `splash.image` pointing at `./assets/branding/splash-dark.png` (app.json:12). I decoded that PNG straight out of the commit (`git show c4f8387f:apps/mobile/assets/branding/splash-dark.png`): 512x512 RGBA, transparent background, and of its 64,817 opaque pixels 59,963 — 92.5% — are pure `#FFFFFF`, the remaining ~6% `#1063FF`. White on `#F3F5F9` is 1.09:1. The repo's own naming proves the convention and proves the pairing is backwards: `adaptive-icon-light.png`, which app.json:39-40 pairs with the light `#F5F7FA` adaptive-icon background, decodes to a dark-ink mark (`#00122B`). So `-light` means "for a light background" and `-dark` means "for a dark background". A correct light-background source is already in the repo: `assets/branding/source/veyviz-logo-light-transparent.png` and `veyviz-icon-light-512.png`, both `#00122B` ink. There is no `splash-light.png`.

### An owner who picks Dark in Settings gets a dark app framed by two bright grey bars

- **Where:** `apps/mobile/App.tsx:125`
- **Owner sees:** Turn on Dark in Settings and the app body goes near-black while the strip at the top (behind the clock and battery) and the strip at the bottom stay near-white. It looks like the app has been pasted onto the wrong background.
- **Fix:** Lift `ThemeProvider` above the `SafeAreaView` (or let `RedesignV2App` own the safe-area padding, it already has `design-system/safeArea.ts`) and set the frame from `theme.color.bg`. Drop `userInterfaceStyle` from app.json, or set it from the stored appearance choice.

`container: { flex: 1, backgroundColor: '#F3F5F9' }` is the style on the SafeAreaView at App.tsx:83, which pads all four edges — so it is what paints the strip behind the status bar and behind the home indicator. `#F3F5F9` is `palette.light.bg` copied in as a literal. Dark mode is not hypothetical here: `SettingsScreen.tsx:76` calls `useThemeControl()` and flips the scheme, and `palette.dark.bg` is `#0E1218` (design-system/tokens.ts). The in-file comment at App.tsx:121-124 justifies the literal with "the interface defaults to the light theme" — true of the default, false of the setting the owner can change. The commit swapped one hardcode (`#07111f`) for the opposite hardcode rather than reading the theme, so it fixed the light case and created the dark one. Same literals repeat on the new crash screen (App.tsx:132, 134, 136, 149), so a crash in dark mode is a full-screen white flash. app.json:9 compounds it: `userInterfaceStyle` is pinned to `"light"`, so the system keyboard and native dialogs also stay light for a dark-mode owner. Nothing catches this: `checkV2Tokens.mjs:94` scans only `src/redesign-v2`, and App.tsx sits outside it.

### The screenshot-protection proof reads a file that is not in the repo, so `pnpm test` fails on any clean checkout and CI never proves the guard

- **Where:** `apps/mobile/plugins/withAndroidSecurity.contract.test.mjs:12`
- **Owner sees:** The commit's headline claim — that a screenshot guard which did nothing now "fails the build loudly" — only holds on a developer machine that already ran prebuild. Nothing in an automated build proves that a surveillance app showing live camera feeds and number plates actually ships with FLAG_SECURE set.
- **Fix:** Run `pnpm run prebuild:android` in CI before `pnpm test`, and in the test replace the bare read with an existence check that throws a message naming that command — so a missing android/ reads as "you have not prebuilt", not as an unexplained ENOENT. Keep reading the real generated file; do not swap it for a fixture.

The test does a top-level `fs.readFileSync(new URL('../android/app/src/main/java/ai/veyviz/mobile/v1/MainActivity.kt', import.meta.url), 'utf8')` — no existence check, module scope, so it throws before any test runs. `apps/mobile/android/` is gitignored (`.gitignore:136`, confirmed with `git check-ignore`) and is regenerated by `pnpm run prebuild:android` (`expo prebuild --clean`, package.json:9). `pnpm test` globs `plugins/*.contract.test.mjs` (package.json:14), so on CI or a fresh clone this file dies with ENOENT and the whole gate goes red for a missing generated artefact rather than a real defect. It passes on this machine only because `android/` happens to exist locally (`git status --ignored` lists it). The path also hardcodes the package `ai/veyviz/mobile/v1`, so changing `android.package` in app.json breaks it silently too. The plugin fix itself is sound — the `SUPER_ON_CREATE` regex matches both `super.onCreate(null)` and `super.onCreate(savedInstanceState)`, the idempotence guard works, and the throw is at prebuild time where it belongs.

### An outage, an empty camera scope, or a missing permission all render as a green tick and "Once activity is recorded at this site, insights appear here" — the two causes the commit says it fixed are the two it cannot reach

- **Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:473-491 (rendered at InsightsHomeScreen.tsx:470-473)`
- **Owner sees:** An owner whose account has no camera permission on a site, or whose analytics backend is down, opens Insights and sees a green check mark and "Nothing to show yet — once activity is recorded at this site, insights appear here." They go and wait for activity that is already happening, instead of calling their administrator or reporting an outage. For kgf-studio, which has data behind every feature, this is the reading the owner would get from any scope or backend hiccup.
- **Fix:** Branch on the reasons the server actually emits: `camera_scope_empty` → "No cameras are assigned to you here"; `owner_unavailable` on every section → "These figures could not be loaded" with the retry action, not an empty state; keep `forbidden` for the alerts/lpr sections individually. And never use `check-circle` for a state that is not 'all clear'.

`analyticsEmptyReason` has three branches. Branch 1 fires only when `sections.every((section) => section.reason === 'forbidden')`. The server never produces that: only the alerts and lpr sections are ever given `'forbidden'` (mobile-experience.service.ts:762, :766); overview/cameras/occupancy go through `analyticsSectionFromSettled`, which sets `'owner_unavailable'` (line 1229). So "Not available to you" is unreachable. Branch 2 fires only when `cameras.status !== 'unavailable' && cameras.cameras.length === 0` — but the actual no-cameras-in-scope path is mobile-experience.service.ts:676-682, which returns `unavailableAnalyticsSection('camera_scope_empty')` for all five sections, so the cameras section IS 'unavailable' and branch 2 is skipped too. Both real causes fall to branch 3. InsightsHomeScreen.tsx:470-473 then renders it with `icon="check-circle"` — a tick. A total backend outage (all six upstream calls rejected → every section 'owner_unavailable') lands in exactly the same place. The commit message claims "empty state blamed lack activity when real cause no cameras in scope or no permission"; the branches added resolve the symptom shape but not either named cause.

### The availability ring states a percentage computed from only the first 100 cameras

- **Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:351-352 (rendered at InsightsHomeScreen.tsx:573, 592, 665)`
- **Owner sees:** An owner with more than 100 cameras reads a single confident availability figure — the biggest, most coloured thing on the card — that was worked out from a third of their estate. If the truncated 100 happen to be the healthy ones the ring goes green while sites they cannot see are dark, and the per-site rows under it under-count every site.
- **Fix:** When `capped` is true, withhold the ring percentage and the per-site totals rather than hedging only the sentence — show the counts as floors ("at least N of at least M") or drop the ring, and colour it neutral.

`percentage: Math.round((available / cameras.length) * 100)` is computed over `section.cameras`, which the server truncates with `.slice(0, 100)` (mobile-experience.service.ts:756) and the client contract caps at 100 (veyvizPorts.ts parseAnalyticsSection). The code knows this — `capped: cameras.length >= CAMERA_PAGE_CAP` — and hedges exactly one of the four things it prints: the sentence becomes "N of at least 100 cameras available" (InsightsHomeScreen.tsx:608). The ring itself still prints a bare `${cameras.percentage}%` (line 592), the accessibility label still says `${cameras.percentage} percent available` (line 573), the ring colour is chosen from it (line 438), and every "By site" row still prints an unhedged `${site.online} of ${site.total}` (line 665) built from the same truncated array (projectCameraSites).

### The camera denominator ("of 42") disappeared for screen-reader users on Business Overview

- **Where:** `apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx:138 (with design-system/components/MetricCard.tsx:20)`
- **Owner sees:** A blind owner hears "Cameras online: 40" and has no way to know whether that is 40 out of 40 or 40 out of 84. A sighted owner sees the answer directly under the number. The one screen that is supposed to say how much of the business is dark says it only in ink.
- **Fix:** Append the caption to MetricCard's own label when present — `accessibilityLabel={[`${label}: ${formatCountLabel(value)}`, caption].filter(Boolean).join(', ')}` — and do the same in MetricDoor's label so the wrapped tile does not lose it again.

MetricCard builds its whole announcement from two of its three text props: `accessibilityLabel={`${label}: ${formatCountLabel(value)}`}` (MetricCard.tsx:20), and the View carrying it is `accessible`, so the `caption` Text at MetricCard.tsx:52-62 is never spoken. Before this commit BusinessOverviewScreen passed the total inside `label` — `camerasOnlineLabel()` returned `"/ 42+ online"` — so the announcement was "/ 42 online: 40". The commit replaced that with `label="Cameras online"` + `caption={camerasOnlineCaption(model)}` (`of 42+`), which reads better on screen and now announces only "Cameras online: 40". The `+` that marks a capped page as a floor rather than a total goes with it. Same hole on the other two tiles built this way: PortfolioHomeScreen.tsx:66 (`MetricDoor`'s own `accessible` label is `label: value. destination` — no caption) and SiteOverviewScreen.tsx:123-127.

### Longer camera-status wording squeezes the camera's own name off the row

- **Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:40-42 (rendered at :78-89)`
- **Owner sees:** An older owner reading at a large font opens a site and sees a list of rows that all say 'Camera not working properly' next to names truncated to 'Rece…', 'Load…', 'Gate…'. They can see something is wrong and cannot tell which camera it is — which is the only thing the row exists to say.
- **Fix:** Give the pill `flexShrink: 1` and its Text `numberOfLines={1}`, or drop the redundant 'Camera' prefix ('Unavailable' / 'Not working properly' / 'Status not reported') — the row is already a camera row and the pill already carries an icon.

The commit lengthened every non-healthy label: `offline` 'Offline' → 'Camera unavailable', `degraded` 'Not working properly' → 'Camera not working properly', `unknown` 'Status unknown' → 'Status not reported'. These are rendered by `StatusPill` (SiteOverviewScreen.tsx:89) inside a `flexDirection: 'row'` Pressable (line 65). StatusPill has no `flexShrink` and its Text has no `numberOfLines` (StatusPill.tsx:36-53), so it claims its intrinsic width first. The only element that gives way is the camera name — `numberOfLines={1}` plus `flexShrink: 1` (SiteOverviewScreen.tsx:79-86). 'Camera not working properly' at the label size is roughly 170dp of text plus icon, gap and 16dp of pill padding inside a ~337dp row; at the Android 'Largest' font setting that pill is wider than the row on its own.

### The large-font metric fix landed on Home only; Business Overview still crams three tiles across

- **Where:** `apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx:124`
- **Owner sees:** An owner who turned the font up taps the business badge on Home, lands on Business Overview, and gets three squashed columns where the words under the numbers are chopped — 'Camer…', 'Sites' — while the identical row on the screen they just left rearranges itself correctly.
- **Fix:** Lift `stackMetrics` out of PortfolioHomeScreen into a tiny shared hook and use it here (and on SiteOverviewScreen.tsx:120, which has two tiles and the same failure at the top font sizes).

PortfolioHomeScreen.tsx:30-37 and :110-111 add `METRIC_STACK_FONT_SCALE` and switch its three-tile row to a column above it, with a comment explaining that past that font setting a one-word label like 'attention' cannot wrap and is simply cut off. BusinessOverviewScreen renders the same shape one screen away — `<View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>` at line 124 holding `MetricCard label="Sites"` (129), `label="Urgent"` (137) and `label="Cameras online"` (138) — with no `fontScale` read anywhere in the file. This commit also made that third tile worse for the case, replacing the short '/ 42 online' label with 'Cameras online' plus an extra caption line.

### Number-plate rows never tell a screen reader that a vehicle is on the watchlist

- **Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:401`
- **Owner sees:** A blind owner swiping down the plate list hears "bullet bullet 34. Main Gate. In. 29/07/2026, 21:10" for a flagged vehicle and exactly the same shape of sentence for a routine one. The flag that says "this car should not be here" exists only as a coloured pill.
- **Fix:** Put it first, where the eye reads it: `[disposition.label, plate, where, direction, time].join('. ')`.

`LnprRow`'s Pressable carries `accessibilityLabel={[plate, where, direction, time].join('. ')}`. Pressable is `accessible` by default, so it is one accessibility node and its children are not announced separately — including the `StatusPill` at line 428 that carries `disposition.label` ('Watchlist' / 'Unknown' / 'Known' / '—'). The disposition is the only reason to look at this list, it is computed right above at line 393, and it is the one field omitted from the label.

### The Plates cross-tab test looks for a plate number the screen deliberately masks, so the guard on "tap a vehicle, reach its alert" could never pass

- **Where:** `apps/mobile/tests/render/v2/nav-cross-tab.render.test.tsx:168 (commit d1b4cb46)`
- **Owner sees:** Nothing on the phone changes — this is a broken safety net, not a broken screen. It means the one automated check that a vehicle row opens its related alert was red the moment it was written, so if that tap ever stopped working nobody would have been told.
- **Fix:** Match the masked accessible name (`/TEST ••01/`), which is what the owner's screen reader actually announces.

The fixture supplies `plateText: 'TEST 0001'` (line 75) and the test then does `fireEvent.press(await view.findByRole('button', { name: /TEST 0001/ }))`. The row it is looking for is `LnprRow`, whose accessible name is built from the _masked_ plate: `const plate = visit.plateText ? maskPlateForList(visit.plateText) : '—'` and `accessibilityLabel={[plate, where, direction, time].join('. ')}` (apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:366, :370). `maskPlateForList('TEST 0001')` (same file, :83-100) splits on the space, keeps the first group whole and blanks all but the last two characters of the last group, producing `TEST ••01`. `/TEST 0001/` cannot match that, and no visible Text carries the raw value either. The commit shipped a test that fails on its own fixture. HEAD has since corrected it to `/TEST ••01/` with a comment naming the masking rule, so the defect is confined to this commit.

### The paging test asserts alert 77 is on screen, but a virtualized queue only mounts the first screenful, so the headline "you can now reach alert 78" proof does not hold

- **Where:** `apps/mobile/tests/render/v2/alerts-list-paging.render.test.tsx:109,116,121,142 (commit d1b4cb46)`
- **Owner sees:** Again a broken net rather than a broken screen: this is the file that is supposed to prove the tenant's 28 oldest alerts are reachable and that the row straddling the page boundary is not shown twice. As committed it proves neither, so a regression that re-hides the older alerts, or that starts repeating rows the owner has already dismissed, would ship green.
- **Fix:** Interrogate the loaded list the way HEAD does — type the alert title into the search box and assert the row reads back, rather than assuming the card is mounted.

The test drives 78 rows through `useAlerts` and then reads them straight back: `await waitFor(() => expect(view.getByText('Alert 50')).toBeTruthy())`, later `expect(view.getByText('Alert 77'))` and `expect(view.getAllByText('Alert 50')).toHaveLength(1)`. That only works if every one of the 78 cards is mounted. `AlertsListScreen` renders the queue through a virtualized list whose viewport is 0 under jest, so `VirtualizedList._adjustCellsAroundViewport` keeps the initial window and rows past the first handful are never mounted — `getByText('Alert 77')` throws regardless of whether paging works. The de-dupe assertion is worse: `getAllByText('Alert 50')` returning 1 is satisfied both by correct de-duplication and by row 50 simply never being mounted. HEAD rewrote the whole file to narrow with the search box instead, which is the only way to interrogate rows that are loaded but not mounted.

### The refresh stub hands back the very token the server just refused, so every session-renewal test in this commit runs against a response no refresh endpoint produces

- **Where:** `apps/mobile/tests/render/v2/authControllerHarness.ts:94 (commit d1b4cb46)`
- **Owner sees:** This is the exact thing the commit set out to prove — that the owner is not thrown back to a password box a quarter of an hour after signing in. As committed, the test passed whether the renewal produced a working token or handed back the dead one, so it could not tell a working renewal from a broken one.
- **Fix:** Already fixed at HEAD. Separately worth a look in the app: `mobileSessionRuntime.refreshCurrentSession` accepts and persists a refreshed session whose `expiresAt` is already in the past — an expiry check there would fail loudly instead of quietly.

`refreshSession: jest.fn(async () => ({ ok: true as const, data: SESSION, meta: {} }))`. `SESSION` is the same object every 401 in these tests is renewing _away_ from — same `accessToken: 'access-secret'`, same `expiresAt`. A real refresh returns a new access token and a later expiry. `NativeMobileSessionRuntime.refreshCurrentSession` only checks tenant/device/principal authority (`refreshSessionMatchesAuthority`, apps/mobile/src/services/mobileSessionRuntime.ts:167) and never checks that the returned `expiresAt` is in the future, so it persists the dead token and reports success. This commit adds `EXPIRED_SESSION` (harness:30) and four new tests on top of that stub — 'renews the session behind the scenes' (auth-controller.render.test.tsx:337) and 'renews a stale session on the way in' (:471) — so the app's renewal path was exercised against a renewal that renews nothing. HEAD replaced the stub with `RENEWED_SESSION` ('renewed-access-secret', a later expiry) and tightened the assertion accordingly.

### A new test demands that a screen reader speak the whole number plate the list deliberately hides

- **Where:** `apps/mobile/tests/render/v2/nav-cross-tab.render.test.tsx:168`
- **Owner sees:** A blind or low-vision owner using TalkBack on a bus would have the app read a complete number plate out loud for every row, while the same rows are deliberately blurred to two characters for everyone looking at the screen. The masking would exist only for people who can see.
- **Fix:** Assert the masked accessible name (`/TEST ••01/`) as HEAD now does, and add a positive assertion that the full `plateText` never appears anywhere in the tree of the list screen — not as text and not as an accessibility label.

The fixture supplies `plateText: 'TEST 0001'` (line 75) and the test presses `await view.findByRole('button', { name: /TEST 0001/ })`. The row it presses is `LnprRow` in apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:437, whose accessible name is built from the _masked_ value: `accessibilityLabel={[plate, where, direction, time].join('. ')}` where `plate = maskPlateForList(visit.plateText)`. `maskPlateForList('TEST 0001')` returns `'TEST ••01'`, so nothing in the rendered tree can ever carry the name `TEST 0001`. Two things follow. First, the assertion as committed cannot match — this test could not have passed at d1b4cb46 (it was later rewritten to `/TEST ••01/`, and the corrected line survives at HEAD:176 with a comment explaining the mask). Second, and worse for the review: the assertion states the wrong expectation. It says the correct accessible name for a masked row is the full registration. If anyone had 'fixed' the component to make the test green, TalkBack would read out every plate in full while the screen shows bullets.

### Tab-bar labels get cut in half once the phone's font size is turned up

- **Where:** `apps/mobile/tests/render/v2/app-tabs.render.test.tsx:130`
- **Owner sees:** An older owner who has turned the phone's text size up to its largest setting sees the five bottom tab names sliced off top and bottom — the one piece of permanent navigation in the app becomes guesswork.
- **Fix:** Either drop `lineHeight` from `tabBarLabelStyle` and let RN size the line box, or scale it with `PixelRatio.getFontScale()`. Add one render test at `fontScale: 2` asserting the label's line box is at least its scaled font size.

The new test pins the tab label to `fontSize` 11 and `lineHeight` 16 and calls that the correct outcome. Those come from apps/mobile/src/redesign-v2/navigation/AppTabs.tsx:50-54 (`fontSize: theme.fontSize.caption`, `lineHeight: theme.lineHeight.caption`) and design-system/tokens.ts:17,26 (11 and 16). React Native multiplies `fontSize` by the OS font scale but leaves `lineHeight` as a fixed dp value, and react-navigation's BottomTabItem renders the label with `numberOfLines={1}`. At the Android/iOS 2.0x accessibility font scale the glyphs are ~22dp tall inside a 16dp line box, so ascenders and descenders are clipped. `tabBarStyle.minHeight` (44+16) lets the bar grow, but the label's own line box does not. Nothing in the test exercises a non-default font scale, so the suite will stay green while the labels are unreadable.

### The crash-recovery screen's own text overlaps and its Try again button falls off the bottom at large text sizes

- **Where:** `apps/mobile/App.tsx:127`
- **Owner sees:** After a crash, an owner at a large text size gets a wall of overlapping words and no visible way to restart — the exact blank-phone dead end this boundary was added to prevent, just with text on it.
- **Fix:** Wrap the recovery content in a `ScrollView` with `contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}` and remove the hard-coded `lineHeight` (or scale it). Add a render at fontScale 2 asserting `Try again` is still laid out.

The new app-error-boundary.render.test.tsx certifies this screen as the safety net for any crash. The screen is a fixed `View` — `recovery: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }` (App.tsx:127-133) — with no ScrollView. Its body is `recoveryBody: { fontSize: 15, lineHeight: 22 }` (App.tsx:135-141). Same RN behaviour as the tab bar: at a 2.0x font scale the body renders at ~30dp inside a fixed 22dp line box, so the three sentences overlap each other; and because the column is centred with no scroll, the extra height pushes the `Try again` Pressable (App.tsx:41-47) past the bottom edge with no gesture that can bring it back. The test only ever renders at the default scale, so it proves the button exists, not that it can be reached.

### Pressing Sign out changes the sheet silently — a screen-reader user is never told a confirmation appeared

- **Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:234`
- **Owner sees:** A TalkBack user taps Sign out, hears nothing change, taps what they believe is the same button again — and lands on 'Yes, sign out', losing the account and their fingerprint enrolment without ever hearing the warning.
- **Fix:** Give the confirmation block `accessible`, `accessibilityLiveRegion="assertive"` and an explicit `AccessibilityInfo.setAccessibilityFocus` onto it, and assert the live region in the test that already walks this flow.

The commit's new auth-controller case ('the account control opens a sheet instead of signing the owner out on one tap', auth-controller.render.test.tsx) presses `Sign out` then `Yes, sign out` and certifies the two-step guard. In the component, pressing `Sign out` (RedesignV2App.tsx:259) flips `confirmingSignOut` and swaps the single SecondaryButton for a block containing the warning text (line 243), `Yes, sign out` (247) and `Stay signed in` (254). That block carries no `accessibilityLiveRegion`, no `accessible` grouping and no focus move. On Android, TalkBack focus was on the button that just unmounted, so focus is dropped to the top of the window and the warning sentence — 'Signing out removes this account from the phone. You will need your password to come back in.' — is never spoken. The v1 native app does this properly (src/native/components/ConfirmationDialog.tsx:78 uses `accessibilityLiveRegion="assertive"`); the v2 redesign has live regions in only five files, none of them this one. The same pattern is repeated at auth/WorkspaceSwitcherSheet.tsx:272.

### A request that hangs instead of failing leaves the screen on a loading skeleton forever, with nothing to press

- **Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:53`
- **Owner sees:** An owner on a patchy connection opens Alerts and gets a shimmering grey placeholder that never resolves and offers nothing to tap. The only way out is to kill the app — and on this app, killing it costs a full sign-in.
- **Fix:** Abort the controller on a timer (30s) inside the effect and let the existing `requestFailed` path turn it into a retryable error, so the boundary shows 'Could not load' with a working Try again. Add the hanging-loader case to state-use-resource-stale.render.test.tsx with fake timers.

state-use-resource-stale.render.test.tsx is the new test for what `useResource` does when a load goes wrong, and it covers exactly three cases: a rejected refresh, a 401, and a changed question. It never covers a request that simply never answers. `useResource` creates an `AbortController` (useResource.ts:54) but only aborts it on unmount or when the loader identity changes (line 76-79); no timer ever fires it, and `git grep timeout` across `src/redesign-v2` returns only a contract test filename. So a first load that stalls leaves `held === null`, `state.status === 'loading'` forever, and ResourceBoundary (design-system/components/ResourceBoundary.tsx:79) renders `LoadingSkeleton` with no retry, no error, no Try again. The offline copy never appears either, because NetInfo reports the phone as connected — which is precisely the weak-signal / captive-portal case.

### Home's "of 27" denominator is added to the spoken label but never actually spoken

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:55 (with apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:64-66)`
- **Owner sees:** A blind owner on the Home screen hears "Cameras online: 4. Opens live cameras" and stops there. They never learn it is 4 out of 27 — the number that decides whether the site is fine or mostly dark. A sighted owner reads both.
- **Fix:** Pass the caption into MetricDoor and append it to MetricDoor's accessibilityLabel (or drop `accessible`/`accessibilityLabel` from MetricDoor and let the merged children speak), rather than labelling the inner card.

The commit rewrites MetricCard's label to `[label, value, caption].filter(Boolean).join('. ')` specifically so a screen reader hears the caption that scopes the number. But on Home every MetricCard is wrapped in `MetricDoor`, which is a `Pressable` carrying `accessible` and its own explicit `accessibilityLabel={`${label}: ${formatCountLabel(value)}. ${destination}`}` (PortfolioHomeScreen.tsx:64-66). A parent that is `accessible` with its own label collapses the subtree into a single node and its label wins — the child View's label is never read. `destination` is passed but `caption` is not, so the one screen where `camerasTotal` can also carry the `+` suffix (`of 50+`) is the one screen where the fix does nothing. The same label works on SiteOverviewScreen and BusinessOverviewScreen, where MetricCard is rendered bare.

### A recording that is not ready yet becomes unreadable, not just untappable

- **Where:** `apps/mobile/src/redesign-v2/more/components/RecordingCard.tsx:47 (with :27 and :30-32)`
- **Owner sees:** Half the recordings list can end up as pale grey rows an older owner cannot read at arm's length outdoors, and the words that would have explained why ("Not ready") are the faintest thing on the row. A blind owner is told the row is disabled and never told why.
- **Fix:** Drop the blanket `opacity: 0.5` — the row is already marked "Not ready" by the pill and the videocam-off glyph; if a dimming cue is wanted, dim only the play glyph. Add `accessibilityHint="Clip is not ready yet"` (or include `availability.label` in the accessibilityLabel).

New in this commit: `disabled={!recording.hasClip}` plus `opacity: recording.hasClip ? 1 : 0.5` on the whole row. The row already explained itself — a StatusPill reading "Not ready" with an hourglass, and a second line `Today · 09:41 · 0:32`. Halving the opacity of the entire Pressable dims that explanation too. In the light palette the second line is `text2` #5A6472 on `surface` #FFFFFF; composited at 0.5 alpha it lands near #ACB1B8, roughly 2.2:1, and the camera name (`text` #151A23) lands near 3.0:1. Both are under the 4.5:1 floor this repo's own tokens.contract test enforces everywhere else. Separately, the Pressable's `accessibilityLabel` is `${cameraName}, ${formatStartedAt(...)}` only, so the StatusPill's "Not ready" is merged away and never announced; with `accessibilityState={{ disabled: true }}` and no `accessibilityHint`, a screen reader says the camera, the time, and "disabled" — with no reason.

### The camera count's denominator can be pushed off its card once the owner turns the text size up

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:77 and :118 (with home/BusinessOverviewScreen.tsx:124, home/SiteOverviewScreen.tsx:120)`
- **Owner sees:** The owner who turned the phone's text up — usually the older one — sees "4" on the business overview with the "of 27" clipped or gone. Four cameras online reads as four cameras, not four out of twenty-seven, which is the exact opposite of what that tile is for.
- **Fix:** Give the caption `flexShrink: 1` and `numberOfLines={1}`, or apply the same `fontScale > METRIC_STACK_FONT_SCALE` stacking rule Home already has to BusinessOverviewScreen and SiteOverviewScreen.

This commit moves the caption out of its own stacked line and into `valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 }` beside the value. Neither Text in that row carries `flexShrink`, `numberOfLines`, or `maxFontSizeMultiplier`, and the value is set at `fontSize.display` = 34 / `lineHeight.display` = 40. PortfolioHomeScreen guards this by stacking the tiles one per row above `METRIC_STACK_FONT_SCALE = 1.3` (PortfolioHomeScreen.tsx:37, :111). BusinessOverviewScreen.tsx:124 and SiteOverviewScreen.tsx:120 have no such guard — they are a bare `flexDirection: 'row'` holding three and two `flex: 1` cards respectively, at every font scale. On Business overview a card is roughly a third of the phone; a 34pt number scaled to Android's Large/Larger settings plus "of 27" beside it exceeds that width, and with no shrink the caption either spills past the card border or is squeezed to nothing. Before this commit the caption was a separate line and had the full card width to wrap into.

### The new sign-out confirmation in the workspace sheet appears silently, and is the one part of the sheet that cannot scroll

- **Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:262-300 (sheet cap at :110)`
- **Owner sees:** A blind owner taps "Sign out", hears nothing, and has no way to know a confirmation is now waiting. On a small phone with the text size turned up, the "Yes, sign out" and "Stay signed in" buttons can end up below the bottom of the sheet with no way to scroll to them — the owner is stuck in a confirmation they can neither answer nor see, and has to tap the dimmed area to escape.
- **Fix:** Use the same `Alert.alert` the lock screen path already uses, or wrap the whole sheet body (not just the workspace list) in the ScrollView so every control stays reachable, and put `accessibilityLiveRegion="polite"` on the confirmation text.

Tapping "Sign out" flips `confirmingSignOut` and swaps the button for a paragraph plus "Yes, sign out" / "Stay signed in" in place. Nothing carries `accessibilityLiveRegion`, nothing moves accessibility focus, and the button that was focused unmounts — so a screen reader gets no announcement that a question was asked. The very same destructive action in this commit's other call site uses `Alert.alert` (AuthNavigator.tsx:37-50), which the platform announces. Second mechanism: the sheet is capped at `maxHeight: '70%'` and only the workspace `ScrollView` has `flexShrink: 1`. The handle, heading, subtitle, "Add another account", the confirmation paragraph and both confirmation buttons are all fixed height. Once the list has shrunk to nothing, further growth has nowhere to go, and the confirmation buttons are the last children in the column.

### The camera detail screen still says "Status not reported" while the Live tree says the camera is online — the fix added here is never fed any data

- **Where:** `apps/mobile/src/redesign-v2/live/cameraDetailProjection.ts:93,115 (caller: apps/mobile/src/redesign-v2/live/useCameraDetail.ts:52-69)`
- **Owner sees:** Open a camera from the Live tree where the tile says it is online, and the detail screen underneath says "Status not reported". Two screens about the same camera, one minute apart, disagreeing — which is the exact complaint this commit's comment claims to have closed.
- **Fix:** Pass the health the Live list already resolved into `projectCameraDetail` from `useCameraDetail`, or drop the parameter and the test until a caller exists.

The projection gained a new optional input and a fallback:

liveHealth?: CameraHealth | null;
...
health: readCameraHealth(camera) ?? liveHealth ?? null,

with a comment saying it "stops the detail screen from contradicting the tree it was opened from". `useCameraDetail` is the only caller of `projectCameraDetail` in the app (grep over the whole tree at bb85d09b finds exactly one call site, useCameraDetail.ts:52) and its argument object does not include `liveHealth` — it passes cameraId, camera, names, business, alerts, alertsCapped, recordings, recordingsCapped, unavailable and nothing else. So `liveHealth` is always `undefined` and `health` still resolves to `null` exactly as before. The only place `liveHealth` is ever set is the new contract test (cameraDetailProjection.contract.test.mjs:35,45), which calls the projection directly — so the test is green while the app behaves identically to its parent commit. The change from `'—'` to `'Status not reported'` did land; the fallback that would have made that string rare did not. The session's own captured wire truth says `/cameras` comes back flat with status "unknown" for every row on kgf-studio, so this is the normal case, not an edge one.

### Recordings still stop at the newest 50 with no way to see older ones — the pager built here is not connected to the screen

- **Where:** `apps/mobile/src/redesign-v2/more/useRecordings.ts:53,82,83 (consumer: apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:33-49)`
- **Owner sees:** The owner opens Recordings, scrolls to the bottom of fifty clips, and that is the end of the list — no button, no explanation of what happened to yesterday's footage. Same as before the commit, despite the commit removing the note that said so.

The hook gained `page` state, a page map, `loadMore`, `hasMore` and `retry`, and the old `ponytail:` comment saying "recordings has no 'load more' control yet" was deleted. `RecordingsScreen` is the only consumer (grep for useRecordings at bb85d09b returns just that one screen) and it destructures nothing new: it renders a FlatList with `refreshControl`, `data`, `keyExtractor`, `renderItem` and no `ListFooterComponent`. Compare the sibling the hook's own comment points at — NotificationsScreen.tsx:87-97 does wire the identical hook shape to a `ListFooterComponent` with a "Show older" SecondaryButton. Because nothing ever calls `loadMore`, `page` never leaves 1, and every branch added here (the map keyed by page, the scope-change reset at line 24, the `page !== 1` arm of `reload` at line 71) is unreachable. Note for whoever wires the button: the loader ignores the AbortSignal `useResource` hands it and writes into `pagesRef` from inside the promise, so a cancelled page-3 fetch that still resolves will insert its rows into the map after a scope switch or pull-to-refresh cleared it — pages 1 and 3 concatenated with 2 missing. That path is dormant only because the button does not exist.

### Two businesses the server has not named both read "Your business" in the sign-in list, and the one you are actually in can be missing from the switcher entirely

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:280-282 and 289-293`
- **Owner sees:** Signing in with a login that reaches two unnamed businesses shows two identical "Your business" rows and no way to tell which is which — a coin flip, and the wrong pick means signing out and back in. Later, opening "Switch business" from More, the owner sees a list where nothing is marked as the one they are currently in.
- **Fix:** Pick one policy for the whole list. Either feed the switcher the same stand-in labels the discovery list gets, or leave both unnamed and disambiguate rows by something human the server does send.

`discover` now applies two different label policies to the same list. The returned data maps every workspace whose only label is its own identifier to a shared constant:

displayLabel: humanWorkspaceLabel(tenant.tenantId, tenant.displayLabel) ?? UNNAMED_WORKSPACE

while `setWorkspaces` on the line above keeps only the ones that survive `humanWorkspaceLabel` (i.e. drops the unnamed ones). The constant's own comment at line 64-69 says "a switcher offering two rows both reading 'Your business' would be worse than one offering none" — but that is precisely what the returned list produces: AccountDiscoveryScreen renders `tenant.displayLabel` verbatim (line 205) with an `Avatar name={tenant.displayLabel}` (line 194) and `key={tenant.tenantId}`, so two unnamed workspaces become two rows with identical text and identical avatar initials. The mismatch bites the other way in the switcher: `workspaces` excludes unnamed workspaces, so if the signed-in workspace is one of them, `WorkspaceSwitcherSheet`'s `workspace.tenantId === activeTenantId` (line 158) is false for every row — no row gets the tick, the filled border or the "Current workspace" label.

### A business whose name the server sends blank disappears from the sign-in list altogether — there is no way to sign into it

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:272-274`
- **Owner sees:** An owner with two businesses is told "1 business found for this login" and has no route into the second one from the phone at all — and no message saying why.
- **Fix:** Filter on `tenantId` only, and let the same `UNNAMED_WORKSPACE` stand-in cover the blank label.

Pre-existing line, but it is the line this commit rewrote around and it defeats the fallback added three lines below it:

const tenants = result.data.tenants.filter(
(tenant) => tenant.tenantId.trim() && tenant.displayLabel.trim(),
);

A blank `displayLabel` removes the workspace from `tenants` before the new `UNNAMED_WORKSPACE` map ever sees it, so the stand-in only rescues workspaces whose label equals their identifier, not the ones with no label at all. Dropping on empty `tenantId` is correct — there is nothing to sign into. Dropping on empty `displayLabel` throws away a workspace that is perfectly signable, on the strength of a cosmetic field. The screen then prints a count off the filtered array (AccountDiscoveryScreen.tsx:170, "N businesses found for this login"), so the number agrees with the short list and nothing hints anything was removed.

### Home silently answers for one site, with nothing on the screen naming the filter and no way to clear it from Home

- **Where:** `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:146`
- **Owner sees:** Weeks after picking one site on Live, the owner opens Home and sees "Sites in Mehta Group" with one site under it, one site's camera numbers, and one site's alerts. It reads as a business that shrank. There is no label saying a filter is on and no control on Home to switch back to all sites.
- **Fix:** Either show the active scope on Home (a scope line/selector in HomeHeader, matching the other tabs) or leave Home portfolio-wide. A filter the owner cannot see and cannot clear from the screen it changes is worse than either.

`const { scope } = useScope(); const scopedSiteId = scope.kind === 'site' ? scope.siteId : undefined;` now narrows cameras, alerts and the alert rollup (HomeNavigator.tsx:152-158) and the site list (line 232). Nothing renders the scope: PortfolioHomeScreen draws `<HomeHeader .../>` (PortfolioHomeScreen.tsx:122), which shows only the business name and two icon buttons (components/HomeHeader.tsx:39-192) — it is not the shared `TopBar`, and `ScopeSelector` is only mounted inside `TopBar` (design-system/components/TopBar.tsx:87). The two pushed screens in this stack pass `onBack`, and `TopBar` drops the scope row entirely when `onBack` is set (TopBar.tsx:50-64). So no screen in the Home stack shows the active scope or offers a control to change it. Meanwhile the section header still reads `Sites in ${businessName}` (PortfolioHomeScreen.tsx:338) above the single filtered card. The code comment at HomeNavigator.tsx:141-145 states the goal as removing a screen that answered "a wider question than the one just asked" — the same defect now exists in the narrow direction, and the owner cannot see or undo it from here.

### Home says 78 open alerts, Insights says 77 still open, for the same tenant at the same moment

- **Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:272`
- **Owner sees:** The owner reads "Open alerts 78" on Home, opens Insights from the same header, and is told 77 are still open. Neither screen explains the difference, and an acknowledged-but-unresolved alert vanishes from one count while staying in the other.
- **Fix:** Pick one definition of "needs the owner" and share it. If 'ack' is still open (which is what the Alerts queue and Home assume), drop 'ack' from RESOLVED_STATUSES; if it is not, Home's OPEN_ALERT_STATUSES and isOpen have to change with it.

This commit moved 'ack' into the resolved set: `const RESOLVED_STATUSES = new Set(['closed', 'ack', 'resolved', 'dismissed', 'cleared']);`, and `activeNow` sums every status bucket not in that set (analyticsProjection.ts:311-313), rendered as "Still open" (InsightsHomeScreen.tsx:543). The same commit defines open the opposite way on Home: `const OPEN_ALERT_STATUSES = { status: 'new,ack' };` (HomeNavigator.tsx:125) and `function isOpen(alert) { const status = readString(alert, 'status'); return status !== null && status !== CLOSED_STATUS; }` with `CLOSED_STATUS = 'closed'` (homeProjection.ts:75, 82-86). Home's headline sums every rollup bucket except 'closed' (homeProjection.ts:142-145), so 'ack' counts as open there. The commit's own test fixtures pin both: `assert.equal(projected.activeNow, 77)` for a new:77/ack:1 account (analyticsProjection.contract.test.mjs:224) against Home's rollup fixture of new:77 + ack:1 (homeProjection.contract.test.mjs:206-208). Both are green; they contradict each other.

### Attention Centre blanks to an all-clear whenever no site can be named — and the new scope filter makes one unnamed site enough

- **Where:** `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:279`
- **Owner sees:** With a site picked and that site's name missing from the server's answer, Home goes blank and the attention screen actively reassures the owner that nothing needs them, while their alerts sit unread behind it.
- **Fix:** Base `isEmpty` on whether the model has anything to show at all — no sites AND no attention items AND no counts — rather than on the named-site list alone.

`useResource<HomeModel>(loader, { isEmpty: (data) => data.sites.length === 0 })` gates the whole Home stack, and `ResourceBoundary` returns the empty state without ever calling its children when `state.status === 'empty'` (design-system/components/ResourceBoundary.tsx:79-80). `HomeModel.sites` is `siteSummaries`, which drops any site the app cannot put a name to (`if (!id || !name) continue;`, homeProjection.ts:149-153). This pre-existed, but the scope filter added here (HomeNavigator.tsx:232) shrinks the input to a single site, so one unnamed site is now the whole population: numbers, attention list and all three doors disappear on Portfolio Home ("Nothing to show yet"), and Attention Centre prints "Everything looks normal. Nothing needs your attention right now." (AttentionCentreScreen.tsx:65-66) over a tenant holding 78 open alerts. Before this commit any one named site in the business kept the screen alive.

### Insights now reads "77 still open" where Home reads "78 open alerts", and acknowledging an alert makes it vanish from the still-open figure

- **Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:272`
- **Owner sees:** The owner acknowledges an alert — meaning "I have seen this, I am dealing with it" — and the Insights card immediately counts it as no longer open, while Home still counts it. Two screens give two different answers to "how many alerts still need me", and the smaller number is the one that decides whether the owner stops looking.
- **Fix:** Drop 'ack' from `RESOLVED_STATUSES` so 'closed' is the only status that clears an alert, matching `homeProjection.ts`'s `CLOSED_STATUS` and `HomeNavigator`'s `status: 'new,ack'`. If the product genuinely wants an unacknowledged figure, it needs its own caption ("not yet acknowledged"), not the caption "still open".

`const RESOLVED_STATUSES = new Set(['closed', 'ack', 'resolved', 'dismissed', 'cleared']);` — 'ack' was added to the resolved set. `activeNow` (lines 311-316) is the sum of every status bucket NOT in that set, and it is rendered at `InsightsHomeScreen.tsx:553` under the caption `still open` (line 555) with `accessibilityLabel={`Still open: ${alerts.activeNow}`}`. Everywhere else in the app 'ack' is open: `homeProjection.ts` defines `const CLOSED_STATUS = 'closed'` and `isOpen(alert) => status !== 'closed'`, and `HomeNavigator.tsx:141` asks the server `const OPEN_ALERT_STATUSES = { status: 'new,ack' }` for exactly the population it calls open. On the captured tenant (new: 77, ack: 1) Home's "Open alerts" tile and the Home headline read 78 while the Insights alert card reads 77 for the same alerts at the same moment. The three extra strings kept in the set ('resolved', 'dismissed', 'cleared') are not in the wire vocabulary at all.

### Home's camera tile still reads a dash for five cameras Live reports online — only the unused half of that fix shipped

- **Where:** `apps/mobile/src/redesign-v2/home/records.ts:71`
- **Owner sees:** Home still shows "— of 5" under "Cameras online", and every camera row on the Site overview still says "Status not reported", for a tenant whose Live tab shows all five cameras online. The owner cannot tell from Home whether their cameras are working, and the test suite now reports the problem as solved.
- **Fix:** Either merge the `/live/cameras` answer onto the `/cameras` rows in `HomeNavigator`'s loader before `projectHome`, or read camera health from the live endpoint directly. Until one of those lands, the `sourceStatus` preference and its test should not be described as the fix.

`const status = readString(row, 'sourceStatus', 'status');` and the new `records.contract.test.mjs` calls this "the fix for 'Home's cameras tile reads dash while Live reports all five online'". But `sourceStatus` only exists on `/live/cameras` rows — `liveProjection.ts:146` is the only place that maps it (`status: record.sourceStatus`). `HomeNavigator.tsx` was rewritten in this same commit and still loads cameras with `services.api.getCameras(services.session, siteId)` alone; no live row is ever merged in, and `CanonicalCamera` has no `sourceStatus`. So `readCameraHealth` still sees only `status: "unknown"`, returns null for all five, `countOnline` (homeProjection.ts) returns null, and the tile renders a dash. The green test asserts against `{ status: 'unknown', sourceStatus: 'online' }` — an object the app never constructs.

### Switching to dark mode leaves a light strip behind the notch until the app is fully closed and reopened

- **Where:** `apps/mobile/App.tsx:70`
- **Owner sees:** The owner turns on dark mode in Settings. The app goes black instantly, but the band behind the notch and status bar stays light grey, so it reads as a rendering fault. It only corrects itself after the app is killed and relaunched - which is exactly the symptom the commit message claims to have fixed.
- **Fix:** Have App.tsx own the scheme and pass it down (RedesignV2App already accepts a `scheme` prop), or expose the ThemeControlContext scheme upward through one small shared store that the Settings toggle also writes to, so the frame and the app read the same value.

`useFrameScheme` reads THEME_KEY once, in a useEffect with an empty dependency array (`}, []);` at line 83), and stores the answer in local state. Nothing ever re-reads it. The Settings toggle (more/SettingsScreen.tsx:145-149) calls setScheme(next) on the ThemeProvider - repainting the whole interface immediately - and only then writes THEME_KEY to storage. App.tsx sits above ThemeProvider and subscribes to nothing, so frameColor (line 96) stays on whatever storage said at launch. The new render test only exercises the mount-time read, so it passes while the live toggle stays broken.

### The sign-in and fingerprint screens now run their content under the gesture bar - the comment justifying the change claims otherwise

- **Where:** `apps/mobile/App.tsx:117`
- **Owner sees:** On the sign-in and fingerprint screens the bottom of the content - including the "Sign in" button on a small phone or with a large system font - now runs into the gesture pill. A swipe aimed at the button can be taken by the system instead. This is the one screen a locked-out owner cannot navigate away from.
- **Fix:** Add paddingBottom: theme.spacing.lg + useScreenInsets().bottom to the three auth screens' scroll content containers, or wrap AuthNavigator in a SafeAreaView with edges={['bottom']}.

The new comment states: "Screens that render outside the tab bar (auth screens, full-screen sheets) add their own paddingBottom: insets.bottom where they need it instead." The sheets do (WorkspaceSwitcherSheet.tsx:116, ScopeSelector.tsx:152, LiveFilterSheet.tsx:89, FullscreenLiveScreen.tsx:274). The auth screens do not - none of them imports useScreenInsets: PasswordLoginScreen.tsx:52 ends at `padding: theme.spacing.md`, FingerprintUnlockScreen.tsx:170 at `paddingBottom: theme.spacing.lg`, AccountDiscoveryScreen.tsx:167 at `paddingBottom: theme.spacing.sm`. These render under AuthNavigator, outside AppTabs, so nothing reserves the inset for them any more.

### The contract test that guarded the bottom inset was relaxed, and it now actively forbids the obvious fix

- **Where:** `apps/mobile/src/native/screens/SiteSelectionScreen.contract.test.mjs:62`
- **Owner sees:** No direct user impact, but it means the regression above will not be caught: the suite is green while the button the test is named after sits under the gesture bar, and the next person who tries to fix it is told by the test that they are wrong.
- **Fix:** Rewrite the assertion to check what actually keeps the action reachable now - a bottom inset on the footer - instead of deleting the guard while keeping the prohibition.

The test is named 'site selection keeps the dashboard action inside the dynamic viewport'. Its only mechanism for that guarantee was the SafeAreaView bottom edge, which line 58 was changed to assert is gone. No replacement guard was added - the test still checks only `footer: { flexShrink: 0,` and `scroll: { flex: 1, flexShrink: 1 }`, neither of which has anything to do with the system nav bar. Worse, line 62 keeps `assert.doesNotMatch(source, /navigationBarHeight|bottomInset:\s*\d+/)`, so the natural repair for finding 1 (giving the footer its own bottom inset) is blocked by this assertion. The identical edit was made in services/mobileScreenState.contract.test.mjs.

### Switching to dark mode leaves a light strip across the top of the screen until the app is force-closed

- **Where:** `apps/mobile/App.tsx:70-85 (read), :96 (used), :134-137 (applied)`
- **Owner sees:** Owner turns on dark mode in Settings. The whole app goes black, but the band behind the phone's clock and battery icons stays light grey. It looks like the screen failed to draw. It only corrects itself after the app is fully closed and reopened. This is exactly the fault the code alongside it claims to have fixed — it fixed it for app launch, not for the moment the owner actually flips the switch.
- **Fix:** The frame already has a live source of truth one level down. Either lift `ThemeProvider` above the `SafeAreaView` in App.tsx and read `useTheme().color.bg` for the frame, or have `SettingsScreen.toggleTheme` publish through the same store App.tsx subscribes to. Reading storage once at mount cannot track an in-session change by construction.

`useFrameScheme()` reads the stored theme exactly once, in a `useEffect(..., [])` that fires on mount: `createBiometricFlagStorage().getItemAsync(THEME_KEY).then(...)`. Its result feeds `frameColor = palette[frameScheme].bg`, which is the `backgroundColor` of the `SafeAreaView` that paints the `top/right/left` insets (App.tsx:134-137). The app body underneath does NOT go through this path — `ThemeProvider` (src/redesign-v2/design-system/theme.ts:67-73) keeps the live scheme in `useState` and hands `setScheme` out via `useThemeControl`, and `SettingsScreen.toggleTheme` (src/redesign-v2/more/SettingsScreen.tsx:142-149) calls `setScheme(next)` and only then writes storage. So the toggle repaints every screen instantly while App.tsx's frame keeps the value it read at launch. There is no listener, no polling, and no shared context between the two. Same mechanism causes a second, smaller artefact on every cold start in dark mode: `useState<'light'|'dark'>('light')` at line 71 means the strip paints light for one frame before storage answers.

### Picking "All sites" in the alert Filter sheet no longer widens the queue when the header is set to one site

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:62`
- **Owner sees:** The owner has the top bar on "Reception". They open Filter, tap "All sites", tap Apply — and the queue does not change; it is still only Reception's alerts. Reopening the sheet shows "All sites" highlighted, so the app is telling them the filter is off while it is still on. The same happens with the "Clear all" and "Clear" buttons: they appear to do nothing.
- **Fix:** Give the sheet a third state, or drop the site group from the sheet entirely on a tab root and let the header's ScopeSelector be the only place a site is chosen (the sheet then only offers Zone). Two controls editing one value with only one of them able to say "all" cannot be made honest.

The commit adds `const scopedSiteId = filters.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);` and feeds it to `useAlerts` (line 64), `useAlertFacets` (line 91) and the severity facet call (line 98). `AlertFilterSheet` renders its site group with an "All sites" chip whose id is `null` (AlertFilterSheet.tsx:44, allLabel at :212), and both "Clear" and "Clear all" set `siteId: null` (AlertFilterSheet.tsx:128). `null` is exactly the value the new `??` treats as "nothing chosen", so it falls straight through to the header's site. There is no way for the sheet to express "ignore the header" — the sheet's widest setting and its unset setting are the same value.

### The "try again keeps your place" fix added here is never wired up, so a failed "Show older" still throws the owner back to the newest fifty

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:124`
- **Owner sees:** The owner presses "Show older" twice to reach the oldest of the tenant's 78 alerts. The third fetch hiccups, the list disappears behind an error page, they press "Try again" — and they land back on the newest fifty with everything they had paged through gone. The code reads as if this was fixed in this commit; it was not.
- **Fix:** Either pass a real `onRefresh` from AlertsNavigator (a reload that goes to page 1) and change `onRetry` to a retry that keeps `page` — `useRecordings.ts:88` already exposes exactly that as `retry: state.reload` — or delete the unused `onRefresh` prop and the comment that promises behaviour the app does not have.

This commit adds an optional `onRefresh` prop (declared at :124, destructured at :97) and uses it at :129: `const refreshControl = useRefreshControl(state.refreshing, onRefresh ?? onRetry);`. The comment at :116-121 states that `onRetry` "must not" go back to the newest page "or every older page the owner pressed 'Show older' to reach is thrown away". But no caller anywhere passes `onRefresh` — `AlertsNavigator.tsx:132` passes only `onRetry={state.reload}`, and grepping the committed tree for `onRefresh` finds it nowhere else in `redesign-v2`. So the fallback always wins and both gestures run `state.reload`, which in `useAlerts.ts:118-123` is `if (page !== 1) setCursor({ scope, page: 1 })`. The page-1 branch of the loader then clears the whole page cache (`useAlerts.ts:74-79`). On top of that, a failed page-2/3 fetch has a different loader identity from the held page-1 result, so `keepLastGood` (useResource.ts:32-35) cannot mark it stale — `state.data` goes null, the cards vanish, and the only control left is the boundary's "Try again", which is `onRetry`.

### One missing environment variable still silently gives the owner the entire old v1 app, with nothing on screen saying so

- **Where:** `apps/mobile/App.tsx:103-107`
- **Owner sees:** A tester or the owner opens the app on a dev client or a locally built APK where that one variable was forgotten, and gets the whole old interface — different Home, different Alerts, different everything — with no banner, no version marker, nothing telling them they are not looking at the product. They report bugs against an app nobody is shipping.
- **Fix:** Take the audit's second fix: default to v2 unless the variable explicitly says 'v1', so an absent variable can never downgrade the interface. Update designVersion.contract.test.mjs to match.

`isRedesignV2Enabled()` (419280e1:apps/mobile/src/redesign-v2/designVersion.ts:6) returns true only when `EXPO_PUBLIC_MOBILE_DESIGN_VERSION` is exactly 'v2'. Anything else — unset, misspelt, 'V2 ' with a stray character that trims fine but 'v-2' that does not — makes `RedesignV2App` undefined, and App.tsx:119-122 then requires and App.tsx:147-148 renders the v1 `NativeApp` instead. Silently. The audit blocker that raised this (docs/design/mobile-v2/AUDIT-2026-07-28.md, "An EAS production build would ship the OLD v1 interface") proposed two fixes: patch eas.json, and — "Better" — invert the default in designVersion.ts so no missing variable can downgrade the shipped UI. Only the first was taken. eas.json now carries `"EXPO_PUBLIC_MOBILE_DESIGN_VERSION": "v2"` in all three profiles (419280e1:apps/mobile/eas.json:17,36,55), which is why this commit's comment says "which is now every build profile" — but that is only true of builds that go through those three profiles. The device runbook in context/CURRENT_TASK.md still sets the variable by hand on the Metro command line, and a local `expo run:android` release build reads no eas.json env at all. This commit rewrote exactly these lines and left the silent fallback in place.

### Evidence viewer's "Sign in again" / "Try again" panel is drawn inside a fixed 16:9 box that clips it, so the button can be cut off the screen

- **Where:** `apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:315-325 (frame) and :527-572 (MediaErrorPanel)`
- **Owner sees:** An owner whose session expires while looking at an alert's photo sees the "Sign in again" message with its top and bottom sliced off, and on a small phone or at an enlarged text size the "Sign in" button itself is outside the visible box. There is nothing to scroll and no other way back in from that screen — they have to back out of the evidence viewer and guess what happened.
- **Fix:** Let the error branch escape the frame: render MediaErrorPanel outside the aspect-ratio box (in the flex:1 band at line 182), or drop `overflow: 'hidden'` / add a ScrollView for the non-media states. Failing that, apply the same `maxFontSizeMultiplier` to ErrorState's text when it is used inside the frame.

MediaFrame is `{ aspectRatio: 16/9, width: '100%', overflow: 'hidden', maxHeight: '100%' }` (lines 316-323). Every error branch of MediaErrorPanel renders `<View style={{ flex: 1, justifyContent: 'center' }}><ErrorState .../></View>` into `StyleSheet.absoluteFillObject` inside that box, so the panel is centred in the frame and anything taller than the frame is clipped on both edges — there is no scroll view anywhere inside. ErrorState (design-system/components/ErrorState.tsx:27-56) is padding `lg` (24) top and bottom + a 32px icon + a 17px title + a 15px body + a `touch.minimum` 44px SecondaryButton + three 8px gaps: about 194px at the default text size. On a 360dp-wide phone the frame is (360 − 32) × 9/16 ≈ 184px. The commit's own font-scale pass capped the caption (line 374), the location line (387), the media tab labels (273) and the placeholder sentence (510) at `EVIDENCE_MAX_FONT_SCALE`, but left this panel — the only one carrying a button — uncapped and unscrollable, and the newly added `maxHeight: '100%'` can only make the box shorter in landscape.

### The Critical filter chip is the only one with a red tint and a warning triangle even when it counts zero, so the loudest thing on the Alerts tab is the empty bucket

- **Where:** `apps/mobile/src/redesign-v2/alerts/components/AlertChipRail.tsx:24, :68, :75, :97-104`
- **Owner sees:** Opening the Alerts tab, the owner's eye is pulled to a red, triangle-marked "Critical 0" chip while the chip that actually holds all 77 of tonight's alerts looks like an ordinary button. The one visual alarm on the screen is attached to the thing that isn't happening.
- **Fix:** Mark on content, not on name: `const marked = chip.tone === MARKED_TONE && (chip.count ?? 0) > 0;`. With no criticals, Critical and High simply read as two plain chips (correct — there is nothing to tell apart); the moment a real Critical lands, the triangle and tint appear and separate it from High without relying on hue.

`const MARKED_TONE: ChipTone = 'danger'` (line 24) and `const marked = chip.tone === MARKED_TONE` (line 68) key the emphasis off the severity name alone, never off the chip's count. `buildSeverityChips` in alertFilters.ts:136-140 always emits all five of `ALERT_SEVERITY_KEYS`, and `severityCount` (alertFilters.ts:128-134) returns a real `0` for a bucket the aggregate omits. On tenant kgf-studio the captured aggregate is 77 high / 1 medium / 0 critical (the commit's own new fixture, alertFilters.contract.test.mjs:10-16). So the Critical chip renders with `backgroundColor: dangerSoft` (line 75) plus an `attention` triangle (lines 97-104) and the number 0, while the chip holding all 77 real alerts — High, whose `dangerHigh` tone resolves straight back to `theme.color.danger` on line 53 — renders plain on white with no mark.

### Alert detail's only heading now reads "Alert detail" for every alert; the alert's own name is no longer marked as a heading anywhere

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:319 and :412-421`
- **Owner sees:** A TalkBack or VoiceOver user who navigates by headings — the normal way to find your place on a screen — hears only "Alert detail", the same words on every alert they ever open. Arriving straight from a push notification, the heading tells them nothing about which alert they just opened; they have to swipe past the photograph before anything names it.
- **Fix:** Add `accessibilityRole="header"` to the title Text at AlertDetailScreen.tsx:412. Sighted layout is unchanged; the bar keeps the design's fixed words and the record regains a heading.

Line 319 changes the bar to `<AppShell title="Alert detail" onBack={navigation.goBack}>`. AppShell → TopBar renders that string in the one element on the screen carrying `accessibilityRole="header"` (design-system/components/TopBar.tsx:27-43). The surviving copy of the alert's own title, at AlertDetailScreen.tsx:412-421, is a bare `<Text>` with a title font size and bold weight but no `accessibilityRole="header"`. The parent commit had the record name in the bar (and therefore in the heading role); this commit removed it from there without promoting the body title.

### Camera detail still contradicts the Live tree: the health fallback this commit added is never passed in

- **Where:** `apps/mobile/src/redesign-v2/live/cameraDetailProjection.ts:115 (caller: apps/mobile/src/redesign-v2/live/useCameraDetail.ts:52-64)`
- **Owner sees:** The owner sees a camera marked as working in the Live list, taps it, and the detail screen says "Status not reported" for the same camera. The commit claims that contradiction is fixed; on the phone it is unchanged.
- **Fix:** Pass the already-resolved live-row health into the call in `useCameraDetail.ts` (or delete the parameter and the three tests rather than leave a fix that only exists in the test file).

The commit adds `liveHealth` to `projectCameraDetail`'s input and reads it at line 115: `health: readCameraHealth(camera) ?? liveHealth ?? null,`. The comment above it says this stops the detail screen "from contradicting the tree it was opened from - see the ux-audit finding for this file". But `useCameraDetail` is the only caller, and its `projectCameraDetail({...})` call at lines 52-64 passes `cameraId, camera, names, business, alerts, alertsCapped, recordings, recordingsCapped, unavailable` — and no `liveHealth`. The parameter is optional, so it silently stays `undefined` and the expression collapses back to `readCameraHealth(camera) ?? null`, exactly what it was before. The three new tests in `cameraDetailProjection.contract.test.mjs:34-56` all hand-build `baseInput({ liveHealth: 'online' })`, so they pass against a shape the app never constructs — the fixture trap this repo has hit repeatedly. Concretely for kgf-studio: the captured wire has `/cameras` flat with `status: "unknown"` ×5, and `readCameraHealth({status:'unknown'})` returns null (proved by `home/records.contract.test.mjs:29`), while the Live tree reads the nested `sourceStatus` and shows a real state.

### "Last frame" is really the record's last-edited time, and this commit promotes it to the biggest number on the screen

- **Where:** `apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx:229-243 (value source: apps/mobile/src/redesign-v2/live/cameraDetailProjection.ts:116-119)`
- **Owner sees:** Under a heading that says "Last frame", the owner reads a bold "Last seen 4 minutes ago" and concludes the camera was producing pictures four minutes ago. It may have been dark for a day and someone merely renamed it four minutes ago. This is the one number on the screen a person would act on.
- **Fix:** Either relabel the row to what the field is ("Last updated") or drop the row until the detail endpoint carries a real frame timestamp. Do not raise the emphasis on a value the endpoint cannot back.

`cameraDetailProjection.ts:116-119` is explicit: "updatedAt is the only timestamp projectedCameraSchema carries - there is no lastSeenAt/observedAt on this row", then `lastFrameAt: readString(camera, 'updatedAt')`. `updatedAt` is when the camera _record_ changed (rename, re-zone, config edit), not when a video frame arrived. Before this commit the screen drew it through the small shared `FreshnessLabel`. The commit replaces that with an inline `Text` at `theme.fontSize.section` / `fontFamily.bold` (lines 233-243) and justifies it in its own comment: "here it is the answer to 'when did we last see a picture'". It is not that answer, and the field the projection reads cannot become that answer. Two secondary mismatches ride along: `formatFreshness` renders "Last seen 22 minutes ago" under a label that reads "Last frame", and "Last seen — unknown" when the field is absent.

### Recordings still says "more not loaded" with nothing to press — the paging this commit built is not connected to the screen

- **Where:** `apps/mobile/src/redesign-v2/more/useRecordings.ts:75-84 (consumer: apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:26-30)`
- **Owner sees:** An owner looking for footage sees fifty recordings and a grey line telling them there are more, with no button, no infinite scroll and no way to reach them. Everything older than the newest fifty is unreachable from the phone.
- **Fix:** Pass `hasMore={state.hasMore}` and `onLoadMore={state.loadMore}` to the `ResourceBoundary` in `RecordingsScreen.tsx`, the same three-prop wiring Reports and Notifications already use.

`useRecordings` gains a full pager: page state, a keyed `pagesRef`, `loadMore` (line 53), `retry` (line 81) and `hasMore` (line 83). `RecordingsScreen.tsx:26-30` renders `<ResourceBoundary emptyBody=... emptyTitle=... onRetry={state.reload} state={state}>` and passes neither `hasMore` nor `onLoadMore`. `ResourceBoundary.tsx:161` only renders the "Show older" button when both are present, so it does not appear; but line 143 still renders `Showing ${state.truncated.shown} · more not loaded` whenever the page came back full (`resourceState.ts:77-82` sets `partial` on `capped`). `ResourceBoundary`'s own comment at lines 31-35 says the button exists so a screen "physically cannot say 'more not loaded' without also offering a way to load it - the failure mode this replaces was the same words with nothing pressable underneath." Recordings is that failure mode, still.

### Tapping "Switch business" can open a sheet that lists no businesses at all

- **Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:159-226 (list source: apps/mobile/src/redesign-v2/auth/useAuthController.ts:279-281, 335-340)`
- **Owner sees:** On a tenant whose server sends the id as the business name, the owner taps their account card, the sheet slides up saying "Switch tenant / Each business is a separate tenant with its own login", and underneath it there is nothing. It reads as "you belong to no business" on a phone that is signed in and showing that business's cameras.
- **Fix:** Render one row for the active workspace using the same `'Your business'` stand-in the sign-in picker already uses, or show an explicit line ("Only this business is signed in on this phone") instead of an empty column.

`humanWorkspaceLabel` (useAuthController.ts:58-62) returns null when the discovery label equals the tenant id — its own comment names the real case: "When it carries the tenant's own identifier instead - 'kgf-studio'". `setWorkspaces(tenants.filter((tenant) => humanWorkspaceLabel(...)))` at line 279 then drops those rows entirely, and the restore path at 335-340 does the same. `RedesignV2App.tsx:419` puts that list on `services.workspaces`, and `MoreHubScreen.tsx:218` hands it straight to this sheet, whose body is `{workspaces.map((workspace) => {...})}` (line 164) with no empty branch. The same commit adds a `'Your business'` stand-in for the sign-in picker (useAuthController.ts:69, 292) and deliberately withholds it here. The rewritten sheet also grew a heading, a subtitle, a drag handle, an "Add another account" button and a two-step sign-out — every part except the list itself.

### The Insights overlay draws under the status bar at the top and under the gesture bar at the bottom

- **Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/insights/InsightsOverlay.tsx:106`
- **Owner sees:** Tapping the chart button anywhere in the app opens Insights with the back arrow and the word "Insights" tucked up behind the clock and the notch, and the bottom of the last card sitting in the swipe-up strip. Reaching for the bottom of the page swipes the owner out of the app instead.
- **Fix:** Read `useScreenInsets()` in InsightsHomeScreen and add `insets.top` to the AppShell header padding and `insets.bottom` to the ScrollView contentContainerStyle, the same way FullscreenLiveScreen already does for its own Modal.

`<Modal animationType="slide" onRequestClose={close} visible={open}>` is a full-screen, non-transparent Modal, so it draws in its own native window outside the `SafeAreaView edges={['top','right','left']}` in App.tsx:130. The body it renders, InsightsHomeScreen, goes straight to `AppShell onBack={onClose} title="Insights"` (InsightsHomeScreen.tsx:761), and AppShell/TopBar apply only `paddingVertical: theme.spacing.xs` (design-system/components/TopBar.tsx:60-66) — no top inset. Its ScrollView ends at `padding: theme.spacing.md` (InsightsHomeScreen.tsx:803) — no bottom inset. Nothing in this file or its children calls `useScreenInsets`. Every other full-screen Modal in the app does handle it: live/FullscreenLiveScreen.tsx:148 reads `useScreenInsets()` and adds it to both the top row and the action bar.

### "Sign out" and "Apply filters" sit in the phone's swipe-up strip — the two sheets that were not converted to the shared inset hook

- **Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/RedesignV2App.tsx:151 and apps/mobile/src/redesign-v2/alerts/components/AlertFilterSheet.tsx:144`
- **Owner sees:** The exact case the fix was written for is still broken: pressing Sign out in the account sheet is a coin flip between signing out and Android swiping the app away. Same on the alerts Filter sheet — the owner picks a site, reaches for "Apply filters", and the phone goes home with the filter unapplied.
- **Fix:** Add `const bottomInset = useScreenInsets().bottom;` to both and use `paddingBottom: theme.spacing.md + bottomInset` — the identical line LiveFilterSheet.tsx:90 already has.

design-system/safeArea.ts:8-12 states its own purpose: "the last row - the last site in the scope list, the sign-out row in the account sheet - lands under the phone's gesture bar". But `useScreenInsets` has only five callers (WorkspaceSwitcherSheet, ScopeSelector, FullscreenLiveScreen, LiveFilterSheet, and the hook itself). AccountSheet in RedesignV2App.tsx ends at a flat `padding: theme.spacing.md` (16) with the Sign out / "Yes, sign out" button as its bottom-most element, and RedesignV2App.tsx imports no safeArea at all. AlertFilterSheet.tsx:144 ends at `paddingBottom: theme.spacing.lg` (24) with the Clear / Apply filters row below that. On a gesture-navigation Android phone the bottom inset alone is ~24-48dp, so both controls overlap the system gesture zone.

### Notification rows read out their headline only — no camera, no place, no time, no unread state

- **Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:33`
- **Owner sees:** A screen-reader owner scrolling the notification list hears "Motion detected" ten times over. Which camera, where, how long ago, and whether they have already dealt with it are all invisible to them — they have to open each one to find out.
- **Fix:** Build the label the way AlertCard does: `[notification.read ? null : 'Unread', notification.title, secondLine, age(notification.occurredAt)].filter(Boolean).join('. ')`.

The row is a Pressable (accessible by default) with `accessibilityLabel={notification.title}`, which replaces everything the row draws. The second line — the file's own comment calls it "the second line answers 'which camera do I go and look at'" — is never spoken, nor is the `age(notification.occurredAt)` stamp. Read/unread is carried purely visually (`borderLeftWidth: notification.read ? 1 : 3`, dot fill, and font weight, lines 46-63) with no `accessibilityState` and nothing in the label. Every sibling row component in the same session composes a full label instead: home/components/AttentionCard.tsx:56 joins tone, age, title, detail and evidence; alerts/components/AlertCard.tsx joins severity, title, camera, location, time and status; more/components/RecordingCard.tsx:27 joins camera and start time.

### If a font asset fails to load the app sits on "Starting Veyviz" forever, with no error and no way out

- **Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/RedesignV2App.tsx:516-522`
- **Owner sees:** On the run of phones where the font load fails (low memory, a dev/OTA build fetching assets over a weak connection), the owner sees the Veyviz mark and a spinner and nothing else, however long they wait. Force-quitting and reopening does the same thing. Nothing tells them what went wrong or that they could try again.
- **Fix:** Take the error: `const [fontsLoaded, fontError] = useFonts({…})` and render `{fontsLoaded || fontError ? <ResolvedApp …/> : <SplashScreen />}`. The app in the system typeface beats an app that never opens.

`const [fontsLoaded] = useFonts({ Inter_400Regular, … })` discards the second element of the tuple, which is expo-font's error. The render below is `{fontsLoaded ? <ResolvedApp …/> : <SplashScreen />}`. On failure `fontsLoaded` stays false permanently, so the app renders auth/SplashScreen.tsx forever — an `ActivityIndicator accessibilityLabel="Starting Veyviz"` with no timeout, no retry, no message. Every network path in the app does have a deadline (services/mobileApiClient.ts:119-170 wires an AbortController to a setTimeout); this one gate in front of the whole app has none. The AppErrorBoundary in App.tsx does not help either — nothing throws, the promise simply never resolves happily.

### The account sheet's Sign out button still lands under the gesture bar — the exact case the new safe-area helper was written for

- **Where:** `apps/mobile/src/redesign-v2/RedesignV2App.tsx:151`
- **Owner sees:** Tapping the account circle and reaching for "Sign out" — or, worse, for "Stay signed in" after being asked to confirm — either misses or triggers the phone's own swipe-up. The owner is left unsure whether they just cancelled or just signed out of a security app.
- **Fix:** `const bottomInset = useScreenInsets().bottom;` and `paddingBottom: theme.spacing.md + bottomInset` on the sheet panel, matching ScopeSelector.tsx:37 and WorkspaceSwitcherSheet.tsx:71.

safeArea.ts's own docstring names the motivating bug: "Without the inset a sheet's last row - the last site in the scope list, the sign-out row in the account sheet - lands under the phone's gesture bar, where a press either misses or triggers a system swipe instead." The scope list was fixed (ScopeSelector.tsx:37, `paddingBottom: theme.spacing.md + bottomInset`). The account sheet was not: AccountSheet's panel View is `padding: theme.spacing.md` flat, inside a Modal pinned with `justifyContent: 'flex-end'` (line 142). AccountSheet is a Modal, so it draws in its own native window and never got App.tsx's SafeAreaView padding either before or after 0d7da7ff. Its last row is `<SecondaryButton label="Sign out">`, and in the confirm state it is `<SecondaryButton label="Stay signed in">` — the safe option is the one closest to the gesture bar.

### The LIVE badge covers most of the Exit-fullscreen button, so tapping back out of a camera often does nothing

- **Where:** `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:202`
- **Owner sees:** An owner watching a camera full screen taps the back arrow and nothing happens; only a press on the bottom quarter of the arrow registers. On a longer camera name the LIVE badge is drawn straight over the name, so the two words run together.
- **Fix:** Add `pointerEvents="none"` to the badgeRow View, and give the identity block a right margin (or move the badge below the top row) so the name and the pill do not share the same band.

`styles.badgeRow` (line 358) is `{ position: 'absolute', top: 14, left: 0, right: 0, alignItems: 'center' }` — a full-width overlay — and it is rendered after `styles.topRow` at the identical `top: 14 + insets.top` (line 159 vs 202), so it paints and hit-tests on top. It carries no `pointerEvents="none"`. Its height is the pill's (paddingVertical 6 + a 13px label ≈ 30dp), which covers the top ~30dp of the 42x42 "Exit fullscreen" Pressable underneath (`styles.iconButton`, line 348). React Native does not fall through to an underlapping sibling: the topmost view at the touch point wins, and with no responder on it the touch is dropped. The same file already uses the correct pattern one block above — the scrim at line 155 is `pointerEvents="none"` — and LiveGridScreen.tsx:656 does the same for its filter dot. The overlay also sits on top of the right-aligned camera name (`identity: { flex: 1, alignItems: 'flex-end' }`), so a medium-length name renders under the centred pill.

### A screen reader hears only a notification's title — not whether it is unread, which camera it came from, or how old it is

- **Where:** `apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:33`
- **Owner sees:** A blind or low-vision owner opening Notifications hears a list of titles with no way to tell what is new, what is urgent, or which camera each one is about. Every other item on the list sounds identical.
- **Fix:** Build the label the way AttentionCard does — `${read ? '' : 'Unread. '}${title}. ${secondLine}. ${age(occurredAt)}` — and add `accessibilityState={{ selected: !notification.read }}`.

The row is a Pressable with `accessibilityLabel={notification.title}`. Setting a label on an accessible container replaces the children's announcement, so the second line (`secondLine = notification.where ?? notification.message` — the camera to go and look at), the age stamp, and the read/unread signal are all silenced. Unread is carried entirely visually: a 3px coloured left bar (`borderLeftWidth: notification.read ? 1 : 3`, line 53), a filled-vs-hollow 10px dot, and a semibold-vs-regular title. None of the three reaches `accessibilityState` or the label. The severity tone (danger/warning/neutral) is likewise hue-only in `dotColor`. Sibling components in the same commit pass do this correctly — MetricCard.tsx:55 composes label+value+caption, AttentionCard.tsx:53 composes tone+age+title+detail.

### Home's tappable metric tiles speak the count without the total, so a screen reader hears "Cameras online: 198" and never "of 210"

- **Where:** `apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:66`
- **Owner sees:** A screen-reader owner hears "Cameras online: 198" and reasonably concludes 198 is all the cameras they have, when 12 are actually offline. When the server capped the page the sighted owner sees "of 50+" and the listening owner hears nothing at all about the cap.
- **Fix:** Thread the caption into MetricDoor's own label: `${label}: ${formatCountLabel(value)}${caption ? ', ' + caption : ''}. ${destination}`.

MetricCard was changed in this same pass specifically to fix this — MetricCard.tsx:49-57 now composes `[label, value, caption]` and its comment says "Without the caption a reader hears an unscoped count". But PortfolioHomeScreen wraps every tile in `MetricDoor`, whose Pressable is `accessible` (line 64) with its own `accessibilityLabel={`${label}: ${formatCountLabel(value)}. ${destination}`}` (line 66). An accessible ancestor with a label suppresses the descendant's, so MetricCard's caption-bearing label never reaches the screen reader. The one tile that has a caption is "Cameras online", whose caption is the total (`of ${model.camerasTotal}${model.camerasPartial ? '+' : ''}`, line 299-302) — including the `+` that marks the figure as a page floor rather than a true count.

### The camera total is pushed outside its tile, so the number reads as a standalone count again

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:118`
- **Owner sees:** On a normal phone the owner sees "198" with "of 210" cut off at the tile edge or spilling into the tile beside it — which is exactly the misreading (198 is all my cameras, nothing is wrong) the change was made to prevent. It gets worse, not better, as the font is enlarged, until the 1.3 threshold flips the row.
- **Fix:** Give the caption Text `flexShrink: 1` and `numberOfLines={1}`, or let the value shrink (`adjustsFontSizeToFit`, `minimumFontScale`) the way CameraPreviewCard's TileCaption already does.

`valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 }` puts the 34px display value and the 11px caption side by side, and neither Text has `flexShrink`, `numberOfLines` or `adjustsFontSizeToFit`. React Native defaults flexShrink to 0, so the pair keeps its intrinsic width and overflows the tile. PortfolioHomeScreen.tsx:29-35 states its own measurement for the three-across row: "At 393dp each tile keeps roughly 83dp of label width". A three-digit value at 34px heavy is roughly 60dp on its own, leaving under 25dp for a caption like "of 210" that needs about 33dp. The screen only escapes the row layout above fontScale 1.3 (`METRIC_STACK_FONT_SCALE`), so at every normal and mildly enlarged setting the tile is still three across. The comment at MetricCard.tsx:73-76 says the caption was moved onto the value's baseline precisely because the old ordering "let '4' get read as a standalone total".

### The recordings paging fix cannot reach the owner — nothing in the app ever calls the function it repairs, so recordings past the first fifty are still unreachable

- **Where:** `apps/mobile/src/redesign-v2/more/useRecordings.ts:53-72 (and its only consumer, apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:21-46)`
- **Owner sees:** A site with more than fifty recordings still shows only the newest fifty, with no button, gesture or scroll that brings the older ones in. The commit changes nothing the owner can see on that screen.
- **Fix:** Either wire it (pass `hasMore={state.hasMore}` / `onLoadMore={state.loadMore}` / `loadingMore={state.refreshing}` into ResourceBoundary in RecordingsScreen.tsx, which already renders the 'Show older' button for exactly this case, and switch `onRetry` to `state.retry`), or drop `loadMore`/`retry` from useRecordings so the file stops documenting behaviour the product does not have.

The commit rewrites `loadMore` in useRecordings.ts (`if (state.refreshing || state.status === 'loading') return; if (pagesRef.current.has(page)) { if (state.truncated === null) return; setPage(...) } ... state.reload();`) to fix a retry deadlock. But `useRecordings` has exactly one importer — RecordingsScreen.tsx:21 — and that screen destructures nothing but `state`, `state.reload` and `recordings`. Its FlatList (lines 33-45) has no `onEndReached`, no footer, and it never passes `hasMore`/`onLoadMore` into ResourceBoundary the way NotificationsScreen.tsx:88 and ReportsScreen.tsx:109 do for the identical shape. `loadMore` and the sibling export `retry` (line 88, commented "a failed page keeps its place") have no caller at all: RecordingsScreen passes `onRetry={state.reload}` (line 29), which clears `pagesRef` and goes back to page 1. So the repaired code path can never execute on a phone, and the underlying defect — page 1 is the only page the Recordings list will ever hold — is untouched.

### A failed "Show older" wipes the alert queue and "Try again" restarts at the newest fifty — the retry/refresh split this commit introduces is never wired up

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:119-129 (prop never supplied at apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:124-139)`
- **Owner sees:** The owner scrolls past the first fifty alerts, presses "Show older", the network hiccups — the whole queue vanishes and is replaced by "Could not load". Pressing "Try again" drops them back at the newest fifty, and everything they had already paged through is gone.
- **Fix:** Pass `onRefresh={state.reload}` and make `onRetry` re-ask the failed page (an equivalent of the `retry: state.reload` useRecordings already exports), so the two controls actually differ; or delete the `onRefresh` prop and the comment that promises a distinction the app does not make.

The commit adds an `onRefresh` prop with the comment: "The pull-down gesture... deliberately goes back to the newest page. 'Try again' (onRetry) must not do that: it re-asks for the page that failed, or every older page the owner pressed 'Show older' to reach is thrown away." `AlertsNavigator` — the only production caller (grep across `apps/mobile/src/redesign-v2` and `apps/mobile/tests` finds no other) — never passes `onRefresh`, so `useRefreshControl(state.refreshing, onRefresh ?? onRetry)` collapses to `onRetry`, which is `state.reload` (AlertsNavigator.tsx:132). `useAlerts.reload` (useAlerts.ts:118-123) does exactly the thing the comment says retry must not do: `if (page !== 1) setCursor({ scope, page: 1 })`. Compounding it: `useResource.keepLastGood` only keeps the previous rows when `previous.loader === loader` (useResource.ts:66), and the loader identity changes with `page` (useAlerts.ts:106), so a page-2 failure is _not_ held as stale — `resolveResourceState` returns `status: 'error', data: null` (resourceState.ts:63-72). The new comment at AlertsListScreen.tsx:237-243 asserts the opposite ("useResource keeps the last good rows under a stale status"); that is only true for a retry of the same page.

### Site overview says "Nothing has happened here recently." when the alerts fetch failed

- **Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:167-186`
- **Owner sees:** A site whose alerts could not be read shows a green tick and the words "Nothing has happened here recently", with no warning line anywhere on the screen. In a security app that is the one wrong answer that costs something: the owner closes the phone believing the site is quiet.
- **Fix:** Copy AttentionCentreScreen's guard — only draw the all-clear when `model.unavailable.length === 0` — and render the same "… could not be loaded." lines the other two Home-stack screens already draw.

`const incidents = model.attention.filter((item) => item.siteId === site.id);` then `{incidents.length === 0 ? <EmptyState icon="check-circle" title="Nothing has happened here recently." ... />`. There is no guard on `model.unavailable`. When getAlerts fails, HomeNavigator pushes 'alerts' onto `failed` and returns an otherwise-ok model with an empty alert set (HomeNavigator.tsx:212, 224-228), so `state.status` is 'ready', the boundary hands the model through, `incidents` is empty, and a green check-circle all-clear is drawn. This screen is also the only one in the Home stack that never renders `model.unavailable` — PortfolioHomeScreen.tsx:174-196 and BusinessOverviewScreen.tsx:107-122 both print "Alerts could not be loaded." AttentionCentreScreen.tsx:113 gates its own identical all-clear on `model.unavailable.length === 0`; this screen does not. The same hole opens when >200 open alerts make `capped.alerts` true and `model.attention` is only a prefix.

### The Alerts tab's "N critical now" and its chip counts include alerts that were closed months ago

- **Where:** `apps/mobile/src/redesign-v2/alerts/alertFilters.ts:182, 197-216 (with alerts/AlertsNavigator.tsx:91, 107 and services/veyvizPorts.ts:604-611)`
- **Owner sees:** Once the business starts closing alerts, the two screens stop agreeing across a single tap: Home's "Open alerts" tile says 12, the owner taps it, and the Alerts header says "78 critical now" with severity chips counting every alert ever raised — including ones they closed themselves last month. The word "now" is the part that is untrue.
- **Fix:** Send the same `status: 'new,ack'` Home sends, on both the list query and the two facet queries, or change the header wording so it does not claim "now" over an all-time population.

`formatAlertsSubtitle` builds `const tail = `${formatCountLabel(criticalCount)} critical now`;` (alertFilters.ts:182). `criticalCount` and every severity-chip count come from `useAlertFacets(toCategoryFacetQuery(filters), scopedSiteId)` (AlertsNavigator.tsx:91, 107). Neither `toAlertQuery` (line 197) nor `toCategoryFacetQuery` (line 214) nor `toSeverityFacetQuery` (line 210) ever sets `status`, and `getAlertAggregate` pins `from` to `ALL_TIME_FROM` (veyvizPorts.ts:604-611). The gateway accepts and forwards `status` (libs/contracts/src/mobile-v1.ts:29, services/mobile-experience/src/mobile-experience.service.ts:154,175) and applies no default, so the rollup counts every alert ever raised at that site regardless of state. HomeNavigator.tsx:124 was fixed in this same session to ask `const OPEN_ALERT_STATUSES = { status: 'new,ack' };`, with a comment stating exactly this: "an unfiltered rollup's '77 high' silently included alerts already closed". Alerts never got that fix. The list itself is unfiltered too, so the queue mixes closed alerts in with new ones. Today's tenant has 0 closed alerts, which is why the gates are green.

## MINOR (98)

### New per-workspace scope persistence has no test at all

- **Where:** `apps/mobile/src/redesign-v2/state/ScopeContext.tsx:20-72`
- **Owner sees:** Not directly observed failing, but the exact case the code comments call out as the risk being guarded against (a leftover site scope from a previous business appearing in a new one) has no regression test, so a future edit that silently breaks the per-workspace key would only be caught by a person noticing the wrong site name on screen.

`storedScope()` (validates/rejects malformed JSON from storage) and the per-workspace storage key (`${SCOPE_KEY}.${workspaceId ?? 'default'}`) are new, non-trivial logic — including a tenant-isolation-adjacent guarantee (a site scope from one business must not leak into another after a workspace switch) — and ship with zero unit coverage in this commit.

### A failed sign-in lookup is announced to nobody — the error and the new "Try again" button are silent for a screen-reader user

- **Where:** `apps/mobile/src/redesign-v2/AccountDiscoveryScreen.tsx:118`
- **Owner sees:** A screen-reader user taps Continue on a shaky connection, the keyboard closes, and nothing is spoken. They have no idea the lookup failed or that a "Try again" button just appeared under the field. A sighted user gets the network error pinned under their email address and starts editing an address that was correct.
- **Fix:** Give the error text `accessibilityLiveRegion="polite"` in `TextField`, and render transport failures as a screen-level message with the retry, not as the email field's validation error.

`discover()` calls `Keyboard.dismiss()` (line 48) and on failure sets `error`, which is rendered two ways: as red helper text inside `TextField` (line 120 → TextField.tsx:84-94) and as the newly added "Try again" Pressable (line 132). Neither is announced. `TextField` has no `accessibilityLiveRegion`, no `accessibilityErrorMessage`, and the `TextInput`'s `accessibilityLabel` is only the field label (TextField.tsx:53). Focus is left wherever the tap landed, and both new elements appear silently. A second problem sits on top of it: a transport failure message is now piped into the _field's_ error slot, so a network problem is presented as though the email address were at fault.

### The filter sheet's Apply button sits on the gesture bar

- **Where:** `apps/mobile/src/redesign-v2/live/components/LiveFilterSheet.tsx:75-84, 179-227`
- **Owner sees:** Pressing Apply on the filter sheet risks sending the owner to the home screen instead, and the home indicator is drawn across the bottom of the button.
- **Fix:** `paddingBottom: theme.spacing.md + insets.bottom` on the sheet body, from the same inset helper the fullscreen overlay needs.

The sheet body is `<View style={{ ... borderTopLeftRadius, maxHeight: '80%', padding: theme.spacing.md }}>` inside a `<Modal transparent>`, with the Clear / Apply filters row as its last child. `padding: theme.spacing.md` is 16dp on all four sides and no bottom inset is added — same absence as the fullscreen overlay, and there is no inset helper in redesign-v2 at this commit to add one from. On a gesture-nav Android phone or any iPhone since the X, the bottom ~34dp of the screen is the home-indicator strip, so the 48dp "Apply filters" button ends 16dp from the physical bottom edge and half of it lands inside it.

### Filter chips are 40dp tall — below the 44dp minimum this app's own tokens define

- **Where:** `apps/mobile/src/redesign-v2/live/components/LiveFilterSheet.tsx:152-160`
- **Owner sees:** An older owner, or anyone tapping one-handed while walking, misses the chip they aimed at and selects the neighbouring site instead — and because the chip toggles rather than radio-selects, a mis-tap silently narrows the camera list to the wrong place.
- **Fix:** `minHeight: theme.touch.minimum` on the chip, matching the rest of the file.

Every site/floor/zone chip is a `Pressable` with `minHeight: 40` hardcoded, while `tokens.ts:14` declares `touch = { minimum: 44 }` and the very same file uses `theme.touch.minimum` for its Clear-all link (line 102) and `theme.touch.minimum + 4` for the two footer buttons (lines 191, 214). 40dp is also below the 44/48dp platform floors. The chips are laid out `flexWrap: 'wrap'` with `gap: theme.spacing.xs` (small), so adjacent chips are only a few dp apart in both axes.

### "Try again" over a failed live feed is a ~34dp target

- **Where:** `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:177-199, 294-304`
- **Owner sees:** The person whose stream keeps dropping is handed the smallest button on the screen as their way to recover, floating over moving video.
- **Fix:** Give it `minHeight: theme.touch.minimum` and horizontal padding to match, or use the same `action`-sized treatment as the buttons in the bar below.

`retry: { position: 'absolute', bottom: 16, alignSelf: 'center', flexDirection: 'row', paddingHorizontal: 14, paddingVertical: 8 }` around an 18dp icon and a `fontSize.label` (13dp) text — total height about 34dp, against `touch.minimum` 44. It is also positioned at `bottom: 16` inside `videoArea` with no bottom inset (same root cause as the first finding), so on a gesture-nav phone it sits just above the action bar in the region the system also watches for swipes. It is offered only when `feedStatus` is `'unavailable'` or `'stale'` (line 91-94) — precisely the states a user on a weak connection lives in.

### 'Show older' gives no sign anything is happening on a slow connection

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:187-196`
- **Owner sees:** On a weak signal the owner taps 'Show older', the button fades slightly, and nothing else happens for a long time. They tap again (ignored), decide the app is stuck, and back out — losing the page that was on its way.
- **Fix:** Swap the label to 'Loading older alerts…' while `state.refreshing`, and mark it `accessibilityLiveRegion="polite"` so a reader hears the state change too.

The footer control is `<SecondaryButton disabled={state.refreshing} disabledHint="Still loading" label="Show older" onPress={onLoadMore} />`. The only visible change while page two is in flight is SecondaryButton's `opacity: disabled ? 0.5 : 1` (design-system/components/SecondaryButton.tsx:35) — no spinner, no text change, and no live region. The API client retries reads up to `maxGetRetries`, each with its own timeout (services/mobileApiClient.ts:113-126), so that silent stretch can run to tens of seconds.

### The site card reads out 'Needs attention' to a screen reader while the screen shows '12 need attention'

- **Where:** `apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:55`
- **Owner sees:** A blind owner scanning Home hears that a site needs attention but never how many alerts are waiting there, so two sites — one with 1, one with 40 — sound identical. Sighted users see the number.
- **Fix:** Build the accessibility label from the same expression the pill renders, so the two can never disagree.

The Pressable's label is `${site.name}. ${presentation.label}. ${cameras}` — `presentation.label` is the static 'Needs attention'/'All clear' from TONE_PRESENTATION (lines 13-18). The visible pill at lines 83-90 uses a different string, `${site.openAlerts} need attention`, whenever openAlerts is a real number. Because the parent Pressable is accessible, the nested StatusPill (which is itself `accessible` with its own label) is not read separately, so the number never reaches the reader.

### The renewal timer writes the login back into the storage the fingerprint lock deliberately emptied

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:207 (with :393)`
- **Owner sees:** Not visible on screen. It weakens the promise the fingerprint lock makes: while the app is locked, the login is once again sitting in storage that no gesture protects.
- **Fix:** Skip or defer the renewal while the app is backgrounded and biometric unlock is on — track the last AppState status in a ref and have the timer bail out on it.

On background, the app clears the plain session store when fingerprint unlock is on: `if (biometricEnabledRef.current) void runtime.sessions.clearLocalState();` (line 393). The renewal timer keeps running while the app is backgrounded, and `refreshSession` starts with `await runtime.sessions.saveSession(current);` (line 207) — putting the access and refresh tokens straight back into the unprotected store, then persisting the renewed pair there too. From that moment until the next cold launch (which clears it again at line 341) the session sits outside the keystore key that the fingerprint gesture is supposed to guard.

### A push registration that fails is never retried for that sign-in

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:458-463`
- **Owner sees:** Once push is live, a phone that happened to have no signal at the moment of sign-in silently never receives alert notifications, with nothing on screen suggesting anything is wrong.
- **Fix:** Only record `registeredSessionId.current = sessionId` after the call resolves successfully; have `registerDeviceForPush` return a boolean instead of `void`.

`registeredSessionId.current = sessionId;` is written on line 461, before the fire-and-forget `registerDeviceForPush(...)` on line 462, and `registerDeviceForPush` swallows every failure (registerDeviceForPush.ts:65). Because the guard on line 460 is keyed on `sessionId` and a token renewal keeps the same session id, a registration that failed — no network at sign-in, the notification permission dialog still open, a gateway hiccup — is never attempted again for the whole life of that login. The owner would have to sign out and back in.

### The "Show older" button this commit added to the shared boundary is wired to nothing, and would render above the list if it were

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:161-169`
- **Owner sees:** The commit message says three capped screens now get a working button. They do not — Home's "Showing 50 · more not loaded" caption still has nothing pressable under it, and only Alerts has paging, via its own code. The next screen to adopt these props will put "Show older" above the newest row, where nobody scrolling a queue will look for it.
- **Fix:** Either wire the capped screens to the new props and move the block below `{children(state.data)}`, or drop the four props and leave paging to the screens that own their cursor.

`hasMore`, `onLoadMore`, `loadingMore`, `emptyIcon` and `style` are all added as props and no redesign-v2 caller passes any of them (`git grep hasMore\|onLoadMore\|emptyIcon -- apps/mobile/src/redesign-v2` returns only this file and the v1 `native/` tree). AlertsListScreen.tsx:186-196 still hand-rolls its own "Show older" — the very duplication the new prop's comment says it replaces. Separately, the block sits before `{children(state.data)}`, so whenever it is eventually used the button renders at the TOP of the list, not under the rows it extends, despite the comment claiming it "sits under the sentence that raised it" (true only of the caption, which is also above the list).

### A detail screen's trailing header control is now silently discarded

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:50-63`
- **Owner sees:** No visible effect today. The first detail screen that puts a control in its header — a share, an acknowledge, an "unavailable" badge — will find it vanishes with no error and no warning.
- **Fix:** Render `{trailing}` beside the title in the pushed-screen branch, or remove `trailing` from `TopBar`/`AppShell`'s prop types so a caller cannot pass something that is thrown away.

The new early return for pushed screens renders `{titleRow}` only. `trailing` — still accepted at line 17 and still forwarded by `AppShell.tsx:24` — is dropped on the floor whenever `onBack` is set. The parent version rendered `trailing` on every screen. No redesign-v2 screen passes `trailing` today (only v1 `native/screens/*` do), so nothing is broken right now; the prop is simply a lie on any pushed screen.

### Three new helpers ship with passing contract tests and zero call sites, so the green gate proves nothing about the app

- **Where:** `apps/mobile/src/redesign-v2/state/ReduceMotionContext.tsx:41 and apps/mobile/src/redesign-v2/state/freshness.ts (age, whenExact)`
- **Owner sees:** The phone's "remove animations" accessibility setting is still ignored by every sheet in the app, and every timestamp still uses whatever wording its own screen chose — while the test suite reports both as covered.
- **Fix:** Either wire the call sites in the same commit, or leave the helpers out until the screens land. A contract test over an uncalled function is a green light with nothing behind it.

`useModalAnimationType`, `age` and `whenExact` are referenced only from `reduceMotion.contract.test.mjs` and `freshness.contract.test.mjs`. No `<Modal>` in redesign-v2 calls the hook — every sheet still hard-codes `animationType="slide"` (e.g. ScopeSelector.tsx's Modal). The hook's own comment states in the present tense that the seven call sites "share this one hook", which is not true at this commit.

### Picking a site in the first moment after launch can be silently undone

- **Where:** `apps/mobile/src/redesign-v2/state/ScopeContext.tsx:60`
- **Owner sees:** On a cold start the owner taps the scope selector, picks their site, and a fraction of a second later the header snaps back to "All sites". Rare, but it looks like the app ignored them.
- **Fix:** Set a `hasChosen` ref in `setScope` and have the read's reducer return `current` untouched when it is set.

`setScopeState((current) => stored ?? (current === ALL_SITES ? current : ALL_SITES))` runs when the SecureStore read resolves. The only guard is `cancelled`, which covers unmount and a `storageKey` change — not "the owner has already chosen since this read started". If nothing is stored yet (first launch for that workspace) and the owner picks a site inside the read window, `stored` is null and the reducer forces the scope back to ALL_SITES, discarding the choice. `setScope` (lines 68-78) does not record that a write has happened, so the read has no way to know it is stale.

### Rapid chip/filter taps fire one full request each — the AbortSignal is passed but no v2 loader uses it

- **Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:70 (loaders at apps/mobile/src/redesign-v2/alerts/useAlerts.ts:57, insights/PlatesNavigator.tsx:30, more/useRecordings.ts:16)`
- **Owner sees:** Tapping through the severity chips on a slow connection fires and completes a request per tap instead of one, which is visible as a long spinner and real mobile data. In the refresh-racing-paging case, alerts acknowledged just before the pull can reappear.
- **Fix:** Give the loaders the signal (`async (signal) => services.api.getAlerts(..., { signal })`) and thread it through the API client, or at minimum check the signal before the `cache.pages.set` in useAlerts so a cancelled request cannot write into the shared cache.

`useResource` creates an `AbortController` and calls `loader(controller.signal)`, and the cleanup calls `controller.abort()` (lines 54, 70, 79). Every v2 loader is declared as `useCallback(async () => ...)` with no parameter and never forwards a signal into `services.api.*`, so `abort()` is a no-op — only the `cancelled` flag stops the result reaching state. Beyond the wasted requests, `useAlerts`' loader mutates the shared page cache after the effect that started it has been torn down: `cache.pages.set(page, ...)` at useAlerts.ts:76 runs on a request that was supposed to be cancelled. The `cache.scope !== scope` guard (line 72) catches a filter change, but a pull-to-refresh racing an in-flight "Show older" leaves the pre-refresh page 2 sitting in the cache under the same scope, so a later flatten can re-show rows from before the refresh.

### A site with both offline and degraded cameras reports only the offline ones, so the rest read as fine

- **Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:85-96`
- **Owner sees:** The owner reads "5 cameras · 2 offline" and believes three cameras are covering the site. All five are in trouble.
- **Fix:** Compose rather than short-circuit: build the fault clauses that apply (`2 offline`, `3 not working properly`, `1 status unknown`) and join them, taking the strongest tone present.

`siteVerdict` is an if-chain: `if (site.offlineCount > 0)` returns `"5 cameras · 2 offline"` and stops. `degradedCount` and `healthKnown` are only consulted when `offlineCount` is zero. So a site with 2 offline and 3 degraded says "5 cameras · 2 offline", and a site with 1 degraded plus 2 cameras whose status could not be read says "5 cameras · 1 not working properly" — in both cases the phrasing invites the reading that everything not named is watching. The commit fixed the all-degraded case it cites; the mixed case is the same defect.

### An expanded site card loses its bottom edge and the tree loses its indentation

- **Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:48-58, 116-131`
- **Owner sees:** At this commit, opening a site on Live gives a card with no bottom edge that bleeds into the rows under it, and floor/zone/camera rows all sit at the same left margin, so the place hierarchy reads as one flat column.
- **Fix:** Nothing to do at HEAD; noted so the intermediate is not mistaken for a working state if anyone builds from this SHA.

`childBoxStyle`, `INDENT_FLOOR`, `INDENT_ZONE`, `INDENT_TILES`, `SITE_GAP`, `FLOOR_TOP_GAP`, `ZONE_TOP_GAP`, `TILES_TOP_GAP` are all declared and never referenced anywhere in the file at this commit (only in comments). At the same time `TreeRowButton` was changed to drop the site row's bottom border and radius when open (`borderBottomWidth: site ? (open ? 0 : 1) : 0`, line ~309) on the strength of a `childBoxStyle` row that is never rendered, and the parent's `marginLeft: level === 'zone' ? theme.spacing.md : 0` indent was removed with nothing replacing it. (Resolved two commits later at bb85d09b, which actually applies `childBoxStyle`.)

### A hiccup from the account endpoint on resume is read as "the server refused you" and costs a password

- **Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:238`
- **Owner sees:** A gateway route blip or a malformed response on the account check turns into "sign in again" the moment the owner picks their phone up, rather than the honest "we could not reach the server" the same code path shows for a flat network.
- **Fix:** Reserve the sign-out classification for 401/403 and the explicit expiry/revocation codes; treat everything else, including non-retryable transport and parse failures, as offline.

`revalidateSession` now runs on every foreground (:409-429) and maps any null-session error to 'rejected' (:242) → `requestReauth` (:429). The runtime nulls the session whenever `refreshFailureRequiresSignOut(access.error)` is true (mobileSessionRuntime.ts:325-333), and that predicate's first clause is `!error.retryable` (mobileSessionRuntime.ts:561-575). `retryable` is only set for 429 and 5xx (mobileApiClient.ts:312, :348-350). So a 404 or 400 from `/me`, or a body the client cannot parse (`MOBILE_INVALID_RESPONSE`, retryable:false, mobileApiClient.ts:264-275), is classified as an outright refusal and the local session is cleared. Before this commit nothing revalidated on resume, so this classification never faced the owner; the commit's own comment at :227-229 states the intended contract — "Only a server that actually refused the session justifies asking for a password" — and the code does not implement it.

### The sign-in screen now prints whatever error text the server or the network hands back

- **Where:** `apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:60`
- **Owner sees:** On a bad connection or a server hiccup, the first screen of the app can show the owner a raw technical string — a Java exception line or the word "Request failed." — instead of plain words telling them whether the address was wrong or the phone could not reach us.
- **Fix:** Branch on `result.error.retryable`/status instead of printing the payload: retryable or transport → "We could not reach the server. Check your connection and try again."; 404/empty → the existing DISCOVERY_FAILURE. Keep the new "Try again" link either way.

`setError(result.error.message)` replaced the fixed `DISCOVERY_FAILURE` string. `message` is not curated: `normalizeError` takes it straight from the response body (`readErrorMessage`: `error.message` ?? `message` ?? `detail` ?? `title`, mobileApiClient.ts:318-328) and falls back to the bare string 'Request failed.' (:310); a transport failure yields the raw JS error text (`error instanceof Error && error.message.trim() ? error.message : 'Network request failed.'`, :336-346), which on Android includes TLS/DNS exception strings. Discovery is the one unauthenticated endpoint, so its error body is whatever the gateway or an intermediary proxy emits.

### "This alert could not be found" is presented with a green all-clear tick

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:22 and apps/mobile/src/redesign-v2/design-system/components/EmptyState.tsx:21`
- **Owner sees:** An owner taps a push notification, lands on a screen with a big green tick, and reads that the alert cannot be found. The picture says all-clear while the words say something went missing — for a colour-blind user the tick shape is the loudest signal on the screen and it is the wrong one.
- **Fix:** Either default `emptyIcon` to a neutral shape and let genuinely-calm screens opt into `check`, or pass a non-reassuring icon from the not-found call sites (AlertDetailScreen, VehicleVisitDetailScreen).

`emptyIcon = 'check'` is the default, and EmptyState draws it as `<Icon color={theme.color.healthy} name={icon} size={32} />`. The commit added the `emptyIcon` prop precisely so "a screen where nothing there is not good news" could pass a different shape, but `git grep emptyIcon` at this commit returns only the three lines inside ResourceBoundary itself — no screen passes it. AlertDetailScreen.tsx:325-326 therefore renders "This alert could not be found. / It may have been resolved or is outside your current scope." under a green healthy checkmark.

### Every announcement added by this commit is Android-only; on an iPhone VoiceOver is still silent

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:71,133,146 · EmptyState.tsx:17 · ErrorState.tsx:28 · TextField.tsx:88`
- **Owner sees:** The commit message says a screen reader is no longer silent on load, failure and empty. On an iPhone it still is: the tab loads, fails, or comes back empty and VoiceOver says nothing at all. On Android the fix works.
- **Fix:** Add a small shared hook that fires `AccessibilityInfo.announceForAccessibility` on the same state transitions when `Platform.OS === 'ios'`, and keep the live regions for Android.

Every new announcement is `accessibilityLiveRegion`, which React Native documents as Android-only. iOS has no equivalent prop; VoiceOver needs `AccessibilityInfo.announceForAccessibility` (or focus management) to speak a change that did not move focus. `accessibilityRole="alert"` on ErrorState.tsx:29 likewise has no iOS trait behind it.

### The "Show older" button renders above the rows, so a paging control sits where nobody looks for it

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:161-169`
- **Owner sees:** When this is adopted, an owner scrolls to the bottom of fifty alerts, finds nothing there, and has to scroll all the way back to the top to load the next fifty. At a large font size that is a lot of scrolling — and most people will conclude fifty is all there is.
- **Fix:** Move the button below `{children(state.data)}`, or delete it until a screen actually passes the three props.

The block is placed before `{children(state.data)}` at line 169, so it renders at the top of the container, above every row. The comment at 157-160 says it "sits under the sentence that raised it" — true, but that sentence is itself at the top. No screen passes `hasMore`/`onLoadMore` to ResourceBoundary at this commit (AlertsListScreen.tsx:187 still hand-rolls its own), so this is currently unreachable code that will misbehave the first time it is wired up.

### On every launch the owner sees all-sites data before it snaps back to the site they had chosen

- **Where:** `apps/mobile/src/redesign-v2/state/ScopeContext.tsx:38,49-66`
- **Owner sees:** The owner opens the app and, for a beat, sees counts and rows for every site — including ones they deliberately filtered out — before the header flips to "Main Gate" and the numbers change under them. On a slow connection they also pay for two rounds of requests instead of one, and may read and act on the wrong number in between.
- **Fix:** Hold the children behind the first storage read (render the existing loading skeleton until the stored scope resolves) rather than painting a scope the owner did not pick.

`useState<Scope>(ALL_SITES)` is the initial value and the stored choice only arrives later, in the `useEffect` at line 49 via an async `getItemAsync(storageKey)`. Every screen keyed on scope therefore mounts, fetches, and paints against all-sites, then re-fetches when `setScopeState` lands at line 60. Nothing announces the change either, so a screen reader reads the all-sites header and only a stale value.

### The server does still send 'open', so the status word that was just deleted can reach the card — and Home's new filter drops those alerts entirely

- **Where:** `apps/mobile/src/redesign-v2/alerts/alertProjection.ts:197`
- **Owner sees:** For a tenant whose alerts carry any workflow state other than new, acknowledged or closed, Home says "N need attention" and then shows a list that can never account for all of them, and an alert card can label itself "Open" — a word the rest of the app never uses.
- **Fix:** Either keep the `open` label entry (it is one line and costs nothing when the value never arrives), or make Home's request the negation it claims to want — filter out `closed` server-side rather than enumerating the two statuses this build happens to know.

The commit removes `{ open: 'New' }` from `STATUS_LABEL` on the stated grounds that "there is no `open`". But the mobile projection that serves `/api/mobile/v1/alerts` defaults a missing status to exactly that value: `services/mobile-experience/src/projection.ts:99` — `status: (stringField(row, 'status', 'state') ?? 'open').toLowerCase()`, used by `mobile-experience.service.ts:186` for the list. An alert row stored without a status therefore arrives as `'open'`, and line 214 now falls through to `humanizeKey`, printing "Open" — a word the design's vocabulary (New / Acknowledged / Monitoring) does not contain.

The same assumption drives `HomeNavigator.tsx:126`, which now asks for `{ status: 'new,ack' }`. That filter is applied by the alerts service against the raw documents (`services/alerts/src/app.service.ts:84-93`, `$in`), i.e. _before_ the projection supplies the `'open'` default, so such rows are excluded from the fetch. Meanwhile `homeProjection.ts` deliberately defines open as "any status that is not `closed`", and the headline `openAlerts` sums every non-closed bucket of the unfiltered rollup. The request and the projection now disagree by construction: any status outside `new`/`ack`/`closed` is counted in the headline but can never appear as a card beneath it.

Not reproducible against the captured kgf-studio rollup (new:77, ack:1, no other bucket), so this is a latent contradiction rather than a live defect for that tenant.

### A site with every camera offline still shows a green dot beside the camera count

- **Where:** `apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:119`
- **Owner sees:** On the Home site list, the line saying nothing is working paints a green tick next to itself. Scanning down the page for the site in trouble, the eye is told everything is fine on exactly the row that is not.
- **Fix:** Use the same `accent` already computed above, or drive the footer icon from `site.camerasOnline` vs `site.camerasTotal`.

The new card footer hard-codes the accent: `<Icon color={theme.color.healthy} name="online" size={15} />`. The text beside it is `${formatCountLabel(site.camerasOnline)} of ${formatCountLabel(site.camerasTotal)} cameras online`, which can read "0 of 12" or, when the count is withheld, "— of —". The tile and pill above it compute `accent`/`soft` from `presentation.tone` (lines 30-49) precisely so the card's colours agree; the footer does not participate.

### The site page's camera list and numbers are a snapshot taken when the site was tapped, and never update

- **Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:130-142`
- **Owner sees:** Sit on a site's page while a camera drops offline, or acknowledge an alert and come back: the camera list and the two numbers at the top keep showing what was true when you tapped in. You have to go back to Home and re-enter to see the truth.
- **Fix:** Look the site up out of `state.data.sites` by id and fall back to the route param only while the model is still loading.

`SiteOverviewScreen` reads its camera rows and both metric tiles from the `site` prop, which `HomeNavigator.tsx:265` supplies as `route.params.site` — the `SiteSummary` object captured at navigation time (`onOpenSite={(site) => navigation.navigate('SiteOverview', { site })}`). Only the "Recent incidents" section reads the live `state`/`HomeModel`. So `model.reload()` (wired to this screen's `onRetry`) refreshes incidents while `site.cameras`, `site.camerasOnline`, `site.camerasTotal` and `site.openAlerts` stay frozen. The camera list is new in this commit; the frozen metrics pre-date it.

### A closed alert is labelled "Acknowledged" on the detail screen

- **Where:** `apps/mobile/src/redesign-v2/alerts/alertDetailProjection.ts:139`
- **Owner sees:** Open an alert someone has already closed and the app says "Acknowledged", not "Closed" — a weaker statement than what actually happened, and it disagrees with the word on the row you tapped.
- **Fix:** Return the settled _state_ rather than a boolean, and label the pill from it ("Closed" / "Acknowledged").

`SETTLED = new Set(['ack', 'acknowledged', 'closed', 'resolved'])` and `isAlertAcknowledged` returns true for any of them. `AlertDetailScreen.tsx:521-522` uses that single boolean to choose what to render, and the only thing it renders is `<StatusPill icon="check-circle" label="Acknowledged" tone="healthy" />`. Hiding the Acknowledge button on a closed alert is right; asserting that it was acknowledged is a different claim, and the alerts list's own `STATUS_LABEL`/`humanizeKey` path correctly prints "Closed" for the same record — so the row and the screen it opens describe the same alert with different words.

### Under a search or filter, a zone heading claims more cameras than it is showing

- **Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:591`
- **Owner sees:** Search for one camera, open the zone that matched, and the heading reads "5 cams" above a single tile. The owner is left unsure whether four cameras are missing, hidden, or broken.
- **Fix:** While `shown !== null`, either show the surviving count on floor and zone headings (the site verdict line can keep the whole-site numbers), or drop the count from those two headings entirely — withheld beats a number that contradicts what is on screen.

`flattenTree` narrows the drawn tiles through `surviving(zone)` (:158-159) but the zone heading's detail text still comes from the unfiltered projection: `detail={plural(item.zone.cameraCount, 'camera', 'cams')}` (:596), and `zone.cameraCount` is set in `buildLiveTree` from `zoneCameras.length` over every camera (liveProjection.ts:248). The floor heading has the same shape at :580 (`item.floor.zoneCount`). The comment at :148-152 justifies keeping unfiltered counts so the _site_ verdict keeps describing the site, which is right — but a zone heading sits directly on top of the tiles it is counting, so the mismatch is visible in one glance rather than being a stable fact about the place.

### The notification list's new pagination/dedup logic (cursor tracking, retry-vs-refetch, cross-page read-marking) ships with no test at all

- **Where:** `apps/mobile/src/redesign-v2/more/useNotifications.ts (loadMore, reload, markRead, markAllRead)`
- **Owner sees:** If 'Show older' silently stops working again after a failed fetch, or a page arrives twice and duplicate rows appear in the alerts/notifications list, nothing in the test suite would catch it before it reaches the owner's phone.

This file grew from 49 to 134 lines, replacing a simple reload-on-mark pattern with page-keyed-by-cursor storage, a same-cursor-vs-different-cursor branch in loadMore to distinguish 'press again after a failed fetch' from 'go to a genuinely new page', and a markAllRead that marks every currently-loaded item across all pages read locally. None of this has a unit test - the commit's only new/changed tests are settingsModel.contract.test.mjs and analyticsProjection.contract.test.mjs. The subtlest branch (if next !== cursor: setCursor and return, else state.reload()) exists specifically to fix a repro'd bug (retry after a failed page load silently no-op'd), but that exact fix has no regression test guarding it.

### The camera-availability percentage is clipped inside a fixed 58dp circle at large font

- **Where:** `apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:571-594`
- **Owner sees:** An owner with large system text sees a coloured circle with a broken or half-hidden number in it on the Camera availability card. The sentence beside it still reads "4 of 5 cameras available", so nothing is lost outright — it just looks broken.
- **Fix:** Size the ring from the text (padding plus `aspectRatio: 1`) instead of a hard 58dp, or add `numberOfLines={1}` with `adjustsFontSizeToFit`.

The ring is `height: 58, width: 58` with a 3dp border, and the text inside is plain `fontSize: theme.fontSize.label` with no `numberOfLines`, no `adjustsFontSizeToFit` and no scale cap. Text scales with the system font setting by default; "100%" at a 200% scale needs roughly 60dp of width against ~52dp of interior, so it wraps to a second line and is then clipped by the fixed height.

### The vehicle photo loads with no indication and no time limit

- **Where:** `apps/mobile/src/redesign-v2/insights/VehicleVisitDetailScreen.tsx:130-156`
- **Owner sees:** On a bad connection the visit screen simply has no picture and says nothing about it — identical to a visit that has no photo at all. The owner has no way to tell whether to wait, retry, or accept that no image exists.
- **Fix:** Add a pending state that renders the existing `LoadingSkeleton` in the photo's place, and settle to `failed` after a bounded wait so the "could not be loaded" line (which already exists) actually appears.

`useVisitPhoto` starts with `uri = null, failed = false` (lines 40-41) and the render is `photo.uri ? <Image/> : photo.failed ? <Text>could not be loaded</Text> : null`. There is no third state for "fetching", and `loadPreview` is awaited with no timeout — only `.catch` sets `failed`. A request that hangs on a weak connection never resolves and never rejects, so the branch stays `null` forever.

### Tapping a notification row does nothing — only the small switch itself responds, and its name is announced twice

- **Where:** `apps/mobile/src/redesign-v2/more/components/SettingRow.tsx:44-52`
- **Owner sees:** An owner with less steady hands has to hit the small switch precisely; pressing the row's text, which is what most people try first, does nothing at all. A screen-reader user hears the setting's name repeated and never hears the one-line explanation under it.
- **Fix:** Make the row press-to-toggle (`onPress={() => onValueChange(!value)}`, drop the `disabled || isToggle`), give the wrapper `accessibilityRole="switch"` with `accessibilityState={{ checked: value }}` and the detail in `accessibilityHint`, and leave the Switch as the visual indicator only.

For a toggle row the wrapper is `disabled={disabled || isToggle}` (line 52) with `accessibilityLabel={undefined}` (line 50), so the 52dp-tall row is inert and the only target is the native `Switch` at lines 135-143, whose own height is well under the repo's `touch.minimum` of 44 (tokens.ts:14). The wrapper is still an accessible element — `Pressable` defaults `accessible` to true — carrying the same words as the switch's `accessibilityLabel={label}`, so the label is presented twice, and the `detail` line ("The ones worth interrupting you for") is not part of the switch's spoken name at all.

### A screen reader announces nothing when the app collapses into the error screen

- **Where:** `apps/mobile/App.tsx:35`
- **Owner sees:** A blind owner is mid-way through checking an alert, the app falls over, and their phone goes silent. Nothing tells them the screen changed or that a "Try again" button now exists — they have to swipe blindly to discover it.
- **Fix:** Give the recovery container the same treatment the privacy shield already has: `accessible`, `accessibilityLiveRegion="assertive"`, and an `accessibilityLabel` carrying the title and body text.

When the boundary trips, the entire mounted tree is replaced by `<View style={styles.recovery}>`. That View has no `accessibilityLiveRegion`, no `accessible` grouping, and nothing moves accessibility focus onto it. TalkBack/VoiceOver focus was sitting on a node that has just been unmounted, so nothing is spoken and focus falls back to the top of an unfamiliar screen. Compare the privacy shield ten lines below, which does this correctly: `accessible`, `accessibilityLiveRegion="polite"`, `accessibilityRole="summary"`, `accessibilityViewIsModal` (App.tsx:98-104).

### "Try again" can be a dead button that changes nothing no matter how many times it is tapped

- **Where:** `apps/mobile/App.tsx:43`
- **Owner sees:** The owner taps "Try again", the screen flickers and comes straight back, unchanged. They tap it again. Nothing they can do from inside the app will ever move past it, and the screen gives them no other route.
- **Fix:** Count retries and after the second one swap the button copy for the real instruction ("close the app fully and reopen it"), so the owner is not left tapping a control that cannot work.

`onPress={() => this.setState({ failed: false })}` re-renders the identical children with no state reset, no remount key, and no attempt counter. The comment at App.tsx:8-12 says the boundary exists specifically to catch throws from the `require()`d interface modules during `VeyvizApp`'s render — those are deterministic. A module that throws on load throws again on the very next render, so the boundary re-trips instantly and the same screen repaints. There is no retry limit and no second affordance on the screen.

### The crash screen is hardcoded light, so a dark-theme owner gets a full-screen white flash

- **Where:** `apps/mobile/App.tsx:127-149`
- **Owner sees:** An owner using the app in the dark hits a crash and gets a full-brightness white screen in the face. Same when a native alert or the keyboard appears over the dark interface.
- **Fix:** Read the stored theme key once at App level (it is already read at boot in RedesignV2App) and pick the recovery palette from it; drop `userInterfaceStyle` to `"automatic"` or drive it from the stored choice.

`recovery`, `recoveryTitle`, `recoveryBody`, `recoveryButton` and `recoveryButtonLabel` are all frozen hex literals (#F3F5F9, #151A23, #5A6472, #2856FF, #FFFFFF). The boundary sits above `ThemeProvider` by design, so it genuinely cannot read the theme — but it also never reads the stored `THEME_KEY` that `RedesignV2App.tsx` reads at boot, so there is no path by which this screen can ever be dark. Colour contrast itself is fine (body 5.5:1, button label 5.4:1) — the problem is only the scheme. `apps/mobile/app.json` compounds it by pinning `userInterfaceStyle` to `"light"`, which also keeps native keyboards and `Alert.alert` dialogs light for a dark-theme owner (SettingsScreen.tsx uses `Alert.alert` for the fingerprint errors).

### The privacy cover shown when the app is inactive no longer reaches the edges of the screen

- **Where:** `apps/mobile/App.tsx:150-156`
- **Owner sees:** When the owner swipes to the app switcher, the 'Protected while the application is inactive' card is a dark rectangle framed by white bars at the top and bottom instead of covering the screen. It looks broken rather than deliberate.
- **Fix:** Either move the shield outside `SafeAreaView` (still inside `SafeAreaProvider`) so it genuinely covers the screen, or theme it with the same background as `container`.

`privacyShield` is `StyleSheet.absoluteFillObject` on a `#07111f` dark background, but it is rendered _inside_ `SafeAreaView` (line 83, `edges={['top','right','bottom','left']}`), so it only fills the inset area. Previously `container` was also `#07111f`, so the inset strips matched and the cover read as full-bleed. This commit changed `container` to `#F3F5F9` (line 125) without touching the shield, so the dark cover now sits inside a light border.

### 'Try again' on the crash screen does nothing for the exact crash the boundary was written to catch

- **Where:** `apps/mobile/App.tsx:43`
- **Owner sees:** The owner taps the only button on the error screen and the screen redraws unchanged, with no indication anything happened. The body text does tell them to close and reopen the app, but the button invites a tap that is a dead end.
- **Fix:** Either make the button a real restart (`expo-updates` `reloadAsync()`, already an available path in an Expo app) or remove it and leave the 'close the app fully and reopen it' instruction as the single action.

`onPress={() => this.setState({ failed: false })}` re-renders the identical `<VeyvizApp />` element. The failure the boundary's own comment at lines 8-12 names is a module that throws on load during `VeyvizApp`'s render (the `require('./src/redesign-v2/RedesignV2App')` at lines 75-79). That throw is deterministic: the remount re-runs the same `require`, throws again, `getDerivedStateFromError` fires again, and the owner lands back on the same screen. No state is cleared, no bundle is reloaded, nothing changes between attempts.

### Every production build reports the same version string, so support cannot tell two store builds apart

- **Where:** `apps/mobile/eas.json:5,48,56`
- **Owner sees:** When an owner reports a problem, the version the app tells support is `0.1.0` for the tenth store build just as it was for the first, so nobody can tell which build they are on.
- **Fix:** Report the build number too, not just the marketing version — read it at runtime from `expo-constants` (`nativeBuildVersion`) rather than baking a static env string, since under `appVersionSource: "remote"` the build number does not exist in the repo at all.

`cli.appVersionSource` is `"remote"` and the production profile sets `"autoIncrement": true`, so EAS owns the build number on the server and increments it per build. The commit adds a hardcoded `"EXPO_PUBLIC_MOBILE_APP_VERSION": "0.1.0"` to all three profiles, and `tools/buildProfiles.contract.test.mjs:40-47` pins it to `app.json`'s `version`. That is the marketing version, which stays `0.1.0` across every auto-incremented build. The test's own name — 'the version the phone reports to us is the version it actually is' — is not what it enforces: it enforces that the phone reports the one number that does not change.

### If the server ever sends no notification preferences, the Settings screen shows the heading and then nothing at all

- **Where:** `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:309`
- **Owner sees:** If the gateway ever reshapes or omits `notificationPrefs`, the owner opens Settings, sees "Notifications", sees the note saying choices are saved to their account, and then a blank gap — no switches, no error, no explanation.
- **Fix:** Pass `isEmpty: (data) => Object.keys(data).length === 0` to `useResource` in usePreferences.ts so the empty copy already written on the screen actually renders.

`useNotificationPreferences` calls `useResource<NotificationPreferences>(loader)` with no options (more/usePreferences.ts:32), so `isEmpty` is undefined and `resolveResourceState` can never return status 'empty' (state/resourceState.ts:74). That makes the `emptyTitle`/`emptyBody` passed at SettingsScreen.tsx:298-299 ("No notification choices yet") unreachable dead props. The render path instead falls through to `if (rows.length === 0) return null;` (line 309). `readNotificationPreferences` is explicitly built to return `{}` for a missing payload — its own test asserts `readNotificationPreferences(undefined)` deep-equals `{}` (settingsModel.contract.test.mjs) — so the empty case is a designed-for input with no rendering for it. I confirmed the current server always projects all six booleans (services/mobile-experience/src/services/mobile-preferences.service.ts, `defaults()` + `project()`), so this is latent rather than firing today; per this repo's own rule, a shape check that only holds because of today's server is not proof.

### A switch the owner has touched can never be corrected by a reload — it keeps showing the phone's value, not the account's

- **Where:** `apps/mobile/src/redesign-v2/more/usePreferences.ts:34`
- **Owner sees:** The owner turns critical alerts off on the phone; someone changes it back on the account elsewhere; the phone refetches and still shows the switch off. They believe a setting is one way when the account says the other.
- **Fix:** Clear `changed` when a load settles — e.g. reset it in the loader before returning, or key the overlay to the loaded payload.

`const values = { ...(state.data ?? {}), ...changed };` — `changed` is the local overlay, and it is only ever cleared for a key whose save FAILED (the `delete rest[key]` in the catch). After a successful save the key stays in `changed` for the life of the screen. When the resource refetches — `loader` depends on `[services]`, and `services` is rebuilt as a fresh object literal on every render of `AuthenticatedApp` (RedesignV2App.tsx:406), e.g. whenever the account sheet opens or closes — fresh server data lands in `state.data` but `changed` still wins the spread. `prefs.reload` (wired to the boundary's retry at SettingsScreen.tsx:300) has the same problem.

### Flipping one notification switch greys out and locks all four for the whole round trip

- **Where:** `apps/mobile/src/redesign-v2/more/usePreferences.ts:39`
- **Owner sees:** The owner turns on plate-match alerts and the entire notifications card goes grey and dead for several seconds. On a slow connection it reads as the screen having crashed, and they cannot flip the second switch they came to flip.
- **Fix:** Track saving per key (`Set<NotificationPrefKey>`) and disable only the row being saved.

`saving` is a single boolean for the whole hook (`setSaving(true)` at line 39, cleared in `finally`), and SettingsScreen passes it to every row: `disabled={prefs.saving}` (SettingsScreen.tsx:315). `SettingRow` renders `disabled` as `opacity: 0.5` on the whole row plus `disabled` on the `Switch` (more/components/SettingRow.tsx). `updatePreferences` is sent with `retry: false` (services/veyvizPorts.ts:547-553), so on a stalled connection the card stays dimmed and untappable until the client timeout fires.

### The new "Show older" button sits at the bottom of a list that ResourceBoundary's own contract says will not scroll

- **Where:** `apps/mobile/src/redesign-v2/more/NotificationsScreen.tsx:71`
- **Owner sees:** With more than a screenful of notifications, the owner may not be able to scroll down to the "Show older" button at all — the one control that reaches an older report.
- **Fix:** Pass `style={{ flex: 1 }}` to both boundaries, as the component's own comment instructs for list screens, and confirm with a render test that asserts the footer is reachable.

`ResourceBoundary` documents that its ready-state wrapper `View` has no `flex`, so "a FlatList placed inside it then believes it already fits everything, so it never scrolls and it mounts every row up front - the caller opts in with `{ flex: 1 }`" (design-system/components/ResourceBoundary.tsx, the `style` prop comment). Neither NotificationsScreen.tsx:71-79 nor ReportsScreen.tsx:44-50 passes `style`. This commit puts a required control — the `ListFooterComponent` "Show older" / "Look further back" button (NotificationsScreen.tsx:87-98, ReportsScreen.tsx:100-116) — at the very bottom of those lists, and grows them by 25 rows per press. Caveat, stated plainly: I could not run the app, and RecordingsScreen.tsx:26-31 omits `style` the same way, so this may be a pre-existing repo-wide condition rather than something this commit introduced. What this commit does change is the consequence: a control that must be reachable is now the last thing in that container.

### An alert the server has already recorded as acknowledged can be reported to the owner as "No alert change was sent"

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:288-293`
- **Owner sees:** In the case where the phone's protected storage misbehaves after a successful acknowledge, the owner is told nothing was sent when the alert has in fact been acknowledged on the server — so they press it again, or escalate an alert someone else already cleared.
- **Fix:** Distinguish the post-send storage failure from the pre-send one — e.g. add a distinct reason (`receipt-not-cleared`) in the runtime, and in the screen word it as "Acknowledged, but this device could not record it locally" and still call `reload()`.

The `local-error` branch prints "Protected acknowledgement state is unavailable on this device. No alert change was sent." for every reason except `namespace-full`. But the runtime returns `{ status: 'local-error', reason: 'secure-storage' }` from `perform` _after_ the acknowledge call succeeded, when it fails to clear its local intent (mobileAlertAcknowledgementRuntime.ts:150-154: `if (!(await this.removeIntent(authority, alertId))) return { status: 'local-error', alertId, reason: 'secure-storage' }`). On that path the server did receive and apply the acknowledgement. The screen also sets `setAcknowledgedLocally(false)` (line 266) and never calls `reload()`, so the button stays offering "Acknowledge".

### The Business overview's alert tile goes permanently blank the moment the tenant closes a single alert

- **Where:** `apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx:131 (with apps/mobile/src/redesign-v2/home/homeProjection.ts:241-248)`
- **Owner sees:** As soon as anyone closes one alert, the Business overview's alert tile reads "—" forever, even though the app knows and can stand behind "78 unresolved". The screen goes from a mislabelled number to no number at all.
- **Fix:** Keep an "Unresolved" tile fed by `model.openAlerts` (which the rollup always supports) and show "Urgent" only as an extra when `urgentCount` is non-null.

The tile was changed from `model.openAlerts` to `model.urgentCount`. `urgentCount` is only computed when `closedAlerts === 0`: `const urgentBuckets = alertAggregate && closedAlerts === 0 ? alertAggregate.bySeverity?.filter(...) : undefined`. It is today non-null for kgf-studio only because that rollup happens to carry no `closed` bucket. `MetricCard` renders null through `formatCountLabel`, i.e. an em dash. Meanwhile `model.openAlerts` — a truthful, server-rollup total of every unresolved alert — is now shown nowhere on this screen.

### An alert row the server could not read a status for now prints "Open" — a workflow state this product says does not exist

- **Where:** `apps/mobile/src/redesign-v2/alerts/alertProjection.ts:197 and :214`
- **Owner sees:** An alert whose workflow state the server could not read shows the owner "Open" — a word the product has ruled out of the vocabulary, sitting on the card exactly where "New", "Acknowledged" or "Closed" belongs, and reading as a real state rather than as missing information.
- **Fix:** Either keep a mapping for `open` (to "New", matching the gateway default's intent) or, better, stop the gateway defaulting to `open` at projection.ts:99 and have the card show "Status unknown" when no status arrives.

`STATUS_LABEL` was reduced to `{ ack: 'Acknowledged' }` on the grounds that `open` "never arrives". It can: services/mobile-experience/src/projection.ts:99 projects `status: (stringField(row, 'status', 'state') ?? 'open').toLowerCase()`, so any owner-service row missing both `status` and `state` reaches the phone as `open`. Line 214 then does `STATUS_LABEL[alert.status] ?? humanizeKey(alert.status)`, which now renders the literal word "Open". The deliberate humanize-anything policy is right for a genuine unmet workflow state, but `open` here is the gateway's placeholder for "no status readable", not a state the alert is in.

### Acknowledging an alert never moves the number Home shows, so clearing the queue looks like it did nothing

- **Where:** `apps/mobile/tests/render/v2/home-navigator.render.test.tsx:158-182 (mechanism in apps/mobile/src/redesign-v2/home/homeProjection.ts:142)`
- **Owner sees:** The owner acknowledges an alert. The detail screen says it is dealt with. They go back to Home and the headline still reads 78. Work the whole queue and the number only ever drops when someone closes alerts somewhere else — the acknowledging felt like it changed nothing.
- **Fix:** Decide one definition and hold it in both places: either exclude 'ack' from the attention count, or stop describing acknowledged alerts as dealt with. If 'ack' stays in the count, the tile needs different words than 'need your attention'.

The test feeds the captured kgf-studio rollup — `total: 78`, `byStatus: [{ status: 'new', count: 77 }, { status: 'ack', count: 1 }]` — and asserts `expect(view.getByText('78 things need your attention.')).toBeTruthy()`. homeProjection.ts:142 sums every bucket that is not 'closed', so the one acknowledged alert is counted as needing attention. The same commit's alerts-acknowledge.render.test.tsx:178-186 asserts the opposite on the detail screen: an alert with `status: 'ack'` reads 'Acknowledged' and the Acknowledge action is withdrawn because it 'has already been dealt with'.

### A report-delivery notification with a severity the phone does not recognise is announced as accepted by the mail provider

- **Where:** `apps/mobile/tests/render/v2/more-reports-paging.render.test.tsx:28 and :75 (mechanism in apps/mobile/src/services/mobileReportDeliveryPresentation.ts:8-13, :29-34)`
- **Owner sees:** If the gateway ever labels a failed delivery with a severity word this phone has not been taught, the owner is told their report was accepted by the mail provider. They stop chasing it. The report never went out.
- **Fix:** Match the accepted branch explicitly ('info'/'low') and fall through to a non-claiming line — keep the server's own title and say the delivery state is not known — for anything else.

The mapper branches on severity: 'critical'|'high' -> failed, 'warning'|'medium' -> retrying, **everything else** -> `title: 'Report accepted by mail provider'`. Anything unrecognised, and a missing severity, lands on the good-news branch, and that derived title replaces whatever title the server sent (the fixture's own title is 'Weekly report'; the screen shows the acceptance line). The new test asserts `getByText('Report accepted by mail provider')` from a fixture whose severity is 'low', which locks the fallthrough in as intended behaviour rather than pinning only the values the mapper actually understands.

### The cross-tab test for Plates could never have passed as committed; the commit's own claim was landed unverified

- **Where:** `apps/mobile/tests/render/v2/nav-cross-tab.render.test.tsx:168`
- **Owner sees:** No direct user impact (the product path was fine, the assertion was wrong, and it is already fixed). The impact is on trust in this commit's evidence: 3,062 lines of new assertions landed with at least one that cannot execute.
- **Fix:** Nothing to fix in code — already corrected at 6f9ae82d. Run the suite before committing a test-only commit.

`fireEvent.press(await view.findByRole('button', { name: /TEST 0001/ }))` against a fixture plate of 'TEST 0001'. LnprListScreen.tsx:366-370 builds the row's accessibilityLabel from `maskPlateForList(visit.plateText)`, which turns 'TEST 0001' into 'TEST ••01', so the regex can never match and the test throws. Repaired two commits later at 6f9ae82d, which changed the matcher to /TEST ••01/ and added the explanatory comment. Reported because it shows the commit message's 'cross-tab navigation actually arriving' was written for a suite that had not been run green — the same class of gap as claiming live video works.

### The new crash screen's "Try again" — and its written advice — cannot work for the crash the boundary was built to catch

- **Where:** `apps/mobile/App.tsx:43`
- **Owner sees:** If the app crashes on launch, the owner taps "Try again", nothing changes; they force-close and reopen as told, nothing changes; and we never find out it happened. They have a phone that cannot open the app and no next step.
- **Fix:** Keep the button, but count retries — after the second identical failure swap the copy for something honest ("this is not clearing on its own") and surface the app version plus a support contact. If the empty `componentDidCatch` must stay for PII reasons, at minimum record a counter and the version, which carry no camera name or plate.

The comment at App.tsx:10-12 says the boundary sits above `VeyvizApp` specifically so it can catch a module that throws while being `require()`d during that component's render (App.tsx:73 and 77). For exactly that class of fault, `onPress={() => this.setState({ failed: false })}` re-renders `VeyvizApp`, which re-runs the same `require`, which throws again — Metro clears a module's `isInitialized` when its factory throws, so the failure is reproduced, not cached away. The screen reappears instantly. The body copy's fallback, "close the app fully and reopen it" (App.tsx:39), reloads the same bundle and fails the same way. `componentDidCatch` is deliberately empty (App.tsx:23-28), so nothing is recorded, and the screen shows no app version, no build number, and no way to reach support. The copy is also slightly off in another way: it says "The app stopped part way through opening this screen", but this is the top-level boundary — when it trips there is no other screen left to go back to. The button does work for a transient fault, so this is not useless, just narrower than the two instructions on screen promise.

### Seventeen screens still drew in the phone's own font at this commit — the rule that catches it landed before the fixes did

- **Where:** `apps/mobile/tools/checkV2Tokens.mjs:68`
- **Owner sees:** At this commit, rows in Settings, text in the alert list, the Home cards and the More rows rendered in the phone's system font next to Inter everywhere else — a visibly mixed typeface. Already resolved downstream; flagged only so the owner knows the gate landed red and does not go chasing it now.
- **Fix:** None needed — it is green at 419280e1. Worth remembering as sequencing: land the fixes, then the gate, so the tree is never red in between.

I extracted the committed tree with `git archive c4f8387f` into scratch (working tree untouched) and ran the commit's own `tools/checkV2Tokens.mjs` against it: exit 1, 22 sites in 17 files — `alerts/AlertsListScreen.tsx:115`, `more/SettingsScreen.tsx:174/218/285/335`, `home/PortfolioHomeScreen.tsx:136/160`, `more/MoreHubScreen.tsx:114/188`, `more/components/NotificationRow.tsx:67/75`, and others. So the documented gate command `node tools/checkV2Tokens.mjs` was red as of this commit. The same run against 419280e1 exits 0, so it was cleaned up later in the same session.

### The Number plates card prints a 16-digit average dwell time in display-size type

- **Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:204-211 (fallback in `namedMetrics`), with VEHICLE_METRIC_LABELS at :392-397`
- **Owner sees:** The Number plates card shows something like "7.333333333333333" as one of its headline figures next to "842 visits". It reads as a broken screen, and it undermines the numbers beside it that are correct.
- **Fix:** Add `{ key: 'averageDwellMinutes', label: 'minutes on site, on average' }` to VEHICLE_METRIC_LABELS and round non-integer metric values in `formatMetricValue` (one decimal place).

The server's LPR section sends five metrics — `numericMetrics(row, ['totalVisits','uniqueVehicles','monitoredHits','restrictedHits','averageDwellMinutes'])` (mobile-experience.service.ts:1327-1333). `VEHICLE_METRIC_LABELS` names only the first four, so `averageDwellMinutes` falls into the `rest` branch, which passes the raw value through `formatMetricValue` (`return `${value}${unit ?? ''}``, line 49) with no rounding and no unit, and labels it `humanizeKey(...).toLowerCase()`→ "average dwell minutes". It is then rendered by`Figure`at`fontSize.display` in heavy weight. A JavaScript float average such as 7.333333333333333 prints in full. (At HEAD the same fallback was fenced off for the Overview card via OVERVIEW_EXCLUDED_KEYS; the LPR card was not.)

### A short plate is printed in full in the list, and the leading group of a spaced plate is never masked

- **Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:83-101`
- **Owner sees:** Someone glancing over the owner's shoulder at the Plates list can read a short or partially-read registration in full, and can read the region code of every longer one. The screen is a glance-past surface where the masking is supposed to be doing the work.
- **Fix:** Strip spaces before deciding, and apply one rule: everything but the last two characters becomes bullets, whatever the length. If the plate is two characters or fewer, show nothing rather than all of it.

The standing constraint is that the list shows the last two characters only. `maskPlateForList` does two other things: `if (trimmed.length <= 4) return trimmed;` (line 85) returns the whole value unmasked, and in the multi-group branch `if (index === 0) return group;` (line 93) leaves the first space-separated group legible — so "KA 01 AB 1234" becomes "KA •• •• ••34", i.e. the region code plus the last two. `plateText` is read straight from `plateText | plate | licensePlate` (lnprProjection.ts:61) with no normalisation, so whether spaces arrive is up to the LPR service, and a partial OCR read of four characters or fewer is printed whole.

### The large-font metric row never rearranges on phones whose biggest font setting is exactly 1.3

- **Where:** `apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:37 and :111`
- **Owner sees:** The person the change was written for — an older owner who has already dragged the font slider to its maximum — opens Home on a Pixel or Galaxy running Android 13 and still sees three squeezed tiles with the words under the numbers cut off.
- **Fix:** Use `>=` (or set the constant to 1.2). It costs one character and covers the whole top step of the Android slider.

`const METRIC_STACK_FONT_SCALE = 1.3;` and `const stackMetrics = fontScale > METRIC_STACK_FONT_SCALE;`. Android's font-size slider tops out at fontScale 1.30 on Android 13 and earlier (and on many current Samsung builds); only Android 14's newer scale reaches 1.5/1.8/2.0. `1.3 > 1.3` is false, so on those phones the maximum setting never triggers the fix. The file's own arithmetic puts the failure at 'the label grows past about 17dp' and `fontSize.label` is 13 (tokens.ts:18) — 13 × 1.3 = 16.9, i.e. the threshold was placed 0.1dp inside the failure it guards against.

### "Open the Alerts tab for the rest" is a dead-end sentence — nothing wires the tap

- **Where:** `apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx:121-135 (caller: HomeNavigator.tsx:373-382)`
- **Owner sees:** An owner reaches the bottom of "Needs your attention", is told 66 alerts are not on this list, and there is nothing to press — the sentence is the app's own "a screen must never say 'more not loaded' with nothing pressable underneath" rule broken in the one place it is most likely to be read. Someone using a screen reader gets it as plain prose with no button role at all.
- **Fix:** Pass `onOpenAlerts={() => openCrossTab(navigation, 'Alerts', 'AlertsList', {})}` at HomeNavigator.tsx:373.

The footer renders a pressable only when `onOpenAlerts` is supplied, otherwise it falls back to a bare `<Text>` (line 132). `HomeNavigator` mounts `AttentionCentreScreen` with `onBack`, `onOpenAttention`, `onRetry` and `state` only, so the fallback is always what ships. The helper it needs already exists twelve lines up in the same file — `openCrossTab(navigation, 'Alerts', 'AlertsList', {})` at HomeNavigator.tsx:327.

### A masked plate is announced as a run of bullet characters

- **Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:397 and :401`
- **Owner sees:** A blind owner scanning plate activity hears rows that all begin with the same noise, and cannot tell a plate that was read but hidden from one the cameras never got.
- **Fix:** Speak the masking in words rather than in glyphs: `visit.plateText ? `Plate ending ${visit.plateText.trim().slice(-2)}` : 'Plate not read'` for the accessibility label, keeping the bullet form for what is drawn.

`maskPlateForList` (lines 83-100) produces strings like `KA •••• ••34`, and that exact string is both painted (line 426) and pushed into the row's `accessibilityLabel` (line 401). A row whose plate could not be read at all uses `'—'` (line 397), which speaks as nothing or as "dash". So the two states — masked-for-privacy and not-known — are indistinguishable by ear, and every masked row starts with either a stream of "bullet, bullet, bullet" or silence depending on the reader's punctuation verbosity.

### The "owner backs out of the confirmation" test never backs out of anything

- **Where:** `apps/mobile/tests/render/v2/alerts-acknowledge.render.test.tsx:136-145 (commit d1b4cb46; unchanged at HEAD)`
- **Owner sees:** No wrong behaviour on the phone. The risk is that the guard against the worst outcome here — the owner declining to acknowledge and the app recording it anyway, permanently and unudoably — is not actually armed.
- **Fix:** Pull the Cancel button out of `alertSpy.mock.calls[0][2]` and invoke its `onPress` (or assert it has none) before asserting nothing was sent.

`Alert.alert` is spied with `mockImplementation(() => undefined)`, so nothing in the dialog is pressed unless the test reaches into `alertSpy.mock.calls` and calls a button's `onPress` — which the sibling helper `confirmDialog` does and this test does not. The body is: press Acknowledge (which only opens the dialog), then `expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled()` and `expect(view.getByLabelText('Acknowledge')).toBeTruthy()`. That is byte-for-byte the first half of the test above it. The Cancel button exists and is inert by construction (`{ text: 'Cancel', style: 'cancel' }`, apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:308), so the behaviour is correct today — but if someone ever wires Cancel to `runAcknowledge`, this test still passes.

### Home's queue test fixture declares an alert status the server never sends

- **Where:** `apps/mobile/tests/render/v2/home-navigator.render.test.tsx:47 and :108 (commit d1b4cb46; unchanged at HEAD)`
- **Owner sees:** Nothing visible yet. It matters because the next person to copy this fixture with a non-zero count will be writing a test against a bucket the app is right to ignore, and will then "fix" Home to read a status that does not exist.
- **Fix:** Use `[{ status: 'new', count: 0 }]` so the default fixture matches the captured wire vocabulary.

The default `getAlertAggregate` stub — the one every test in the file inherits, and the one restored in `afterEach` — returns `byStatus: [{ status: 'open', count: 0 }]`. The captured vocabulary for this tenant is `new | ack | closed`; there is no `open` bucket, and the file's own alert-row fixtures on the very next lines get it right (`status: 'new'` at :89, `status: 'closed'` at :99). The same string is in `authControllerHarness.ts:124`. It is harmless today only because the count is 0.

### "Show older" disappears while the queue is holding fewer alerts than the server said exist, and the new test blesses that

- **Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:85, asserted by apps/mobile/tests/render/v2/alerts-list-paging.render.test.tsx:121-123 (commit d1b4cb46)`
- **Owner sees:** When a new alert lands while the owner is paging back, the list quietly ends up one row short of what the tenant's own counter says exists, and the "Show older" button vanishes — the app tells the owner they have reached the bottom of the queue when it knows it is holding fewer alerts than the server counted.
- **Fix:** Compare what is actually held against the server's total (`items.length < total`) rather than `page * PAGE_LIMIT < total`, so the offer survives a de-duplicated page.

`const hasMore = total === null ? result.data.length >= PAGE_LIMIT : page * PAGE_LIMIT < total;` — page arithmetic, not a count of what is actually held. `flattenPages` de-duplicates by id, so the list can hold fewer rows than the pages contained. The new test's own fixture is exactly that case: page 1 = alerts 1..50, page 2 = alerts 50..77 (the boundary row repeated, which is what the file's comment says happens on a live queue), `meta.total = 78`. After both pages the list holds 77 distinct rows against a stated total of 78, and `hasMore` is `100 < 78` = false, so the test asserts `queryByLabelText('Show older')` is null. The truncation banner is driven off the same flag, so nothing says the queue is short.

### The "renews the session behind the scenes" test only checks that Home is still on screen, never that a renewal happened

- **Where:** `apps/mobile/tests/render/v2/auth-controller.render.test.tsx:337-346 (commit d1b4cb46; unchanged at HEAD)`
- **Owner sees:** Nothing wrong on screen. It means the check behind "the owner never finds out the session lapsed" cannot distinguish a genuine renewal from the app happening to survive one refused request.
- **Fix:** Add `expect(environment.api.refreshSession).toHaveBeenCalledTimes(1)` and assert the stored `accessToken` is the renewed one, the way the sibling test at :471 now does at HEAD.

The body mocks `getCameras` to return a 401 once and then asserts `view.findByRole('header', { name: HOME_HEADER_NAME })` and `queryByText('Welcome back')` is null. It does discriminate a failed renewal (RedesignV2App.tsx:315-327 falls through to `requestReauth()` and the Password screen), so it is not vacuous — but it never asserts `environment.api.refreshSession` was called, nor that the stored access token changed. Together with the stub in finding 3 (which returned the refused token unchanged at this commit), the test passed on a renewal that produced nothing new.

### The Live filter chips are smaller than the app's own minimum touch target

- **Where:** `apps/mobile/src/redesign-v2/live/components/LiveFilterSheet.tsx:158`
- **Owner sees:** Someone with a tremor or thick fingers repeatedly misses the site and zone chips in the Live filter sheet and ends up dismissing it by hitting the dimmed area instead.
- **Fix:** Change `minHeight: 40` to `minHeight: theme.touch.minimum` (or add `hitSlop={4}`), matching the sibling controls in the same file.

The new live-grid case ('the Filter control opens the sheet the design draws, and narrows to the place chosen', live-grid.render.test.tsx) presses `getByRole('button', { name: 'Entrance' })` and certifies the sheet as correct. Those chips are styled `minHeight: 40` with no `hitSlop`, while the design system defines `touch.minimum = 44` (design-system/tokens.ts:14) and every other control in the same file honours it — 'Clear all' at line 102, Clear and Apply at 191 and 214. The equivalent chip row on the Plates screen uses `minHeight: theme.touch.minimum` (insights/LnprListScreen.tsx). Still 40 at HEAD (line 166).

### The same account control has two different names depending on which screen you reached it from

- **Where:** `apps/mobile/src/redesign-v2/home/components/HomeHeader.tsx:59`
- **Owner sees:** A TalkBack user learns the button by its name, then cannot find it on the next screen because it now announces itself as something else — and the word they hear ('workspace') is not a word the app shows anyone else.
- **Fix:** Pick one accessible name for the control that opens the account sheet — 'Account and business' — and use it in HomeHeader, TopBar and AppShell. Assert the single name in the tests that already press both.

This commit's typography test presses `view.getByLabelText(/Business · switch/)` and its own comment says this reaches 'the same AccountSheet the shared TopBar opens elsewhere'; the auth-controller test presses the same destination as `getByRole('button', { name: 'Account and workspace' })` (design-system/components/TopBar.tsx:91, also AppShell.tsx:34 at HEAD). So the identical control is announced as 'Business · switch' on Home and 'Account and workspace' everywhere else. It is also the vocabulary this commit just decided against: auth-screens.render.test.tsx was changed in this same diff to require 'business' rather than 'tenant' because 'the app's own voice says businesses everywhere else' — but 'workspace' survived in the label only a screen reader hears.

### Notification rows say only their title out loud, and "unread" is now carried by two pixels of border

- **Where:** `apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:33 and :53-54`
- **Owner sees:** A blind owner hears the alert title and nothing else — not which camera, not how long ago, not whether they have already read it. A low-vision owner now has to spot a 2-pixel difference on the left edge of a row where a whole changed background used to do the job (the font weight still helps).
- **Fix:** Build the label from the same parts the row draws: `${title}. ${secondLine}. ${age}.` plus "unread" when `!notification.read`.

`accessibilityLabel={notification.title}` on a Pressable (which defaults to `accessible`) collapses the row, so the second line (which camera / where), the age stamp this commit introduced (`age(notification.occurredAt)`, :100-104), and the read/unread state are all merged away and never spoken. This commit also replaced the unread signal: the whole-row `surface2` fill became `borderLeftWidth: notification.read ? 1 : 3` with a severity-coloured left edge. That leaves unread carried by a 2px width difference, a hue, the dot's fill, and the title's font weight — with no `accessibilityState` or label text for it at all.

### The tap-swallowing panel inside each bottom sheet is itself an unlabelled button to a screen reader

- **Where:** `apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:143-145`
- **Owner sees:** A screen-reader owner opening the site switcher meets an unnamed tappable region the size of the sheet before reaching the sites, and on iOS a subtree under an `accessible` parent is collapsed, which would put the site list out of reach entirely.
- **Fix:** `accessible={false}` on the tap-swallowing Pressable in both sheets — it exists only to absorb touches.

New in this commit: `<Pressable onPress={() => undefined} testID="scope-sheet" style={{...}}>` wraps the whole sheet body so a near-miss tap does not close it — a good fix for a real problem. But `Pressable` sets `accessible` true unless told otherwise, so this inert wrapper becomes an accessibility element covering the entire panel, with no `accessibilityRole` and no `accessibilityLabel`. The same shape now exists in WorkspaceSwitcherSheet.tsx:104-116.

### The account sheet still calls a business a "tenant" in both its heading and its explanation

- **Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:142 and :154`
- **Owner sees:** A shop owner opening the account switcher is asked to "Switch tenant" and told their business is a "tenant". It is the app's own internal word for a customer account, and it is the first heading they read on that panel.
- **Fix:** "Switch business" and "Each business signs in separately."

The commit message states that "tenant" is now "business" everywhere, and useAuthController.ts:64-68 does replace an identifier-only label with "Your business". But this sheet's own heading still reads `Switch tenant` (:142) and its subtitle still reads `Each business is a separate tenant with its own login.` (:154) — the latter defines a plain word in terms of the jargon word.

### Recordings paging was built but nothing on the Recordings screen can reach it

- **Where:** `apps/mobile/src/redesign-v2/more/useRecordings.ts:53-83 (consumer: apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:21-51)`
- **Owner sees:** An owner on Recordings still stops at the first fifty clips exactly as before, with no way to ask for older ones. Nothing about the screen changed for them.
- **Fix:** Render a "Show older" footer in RecordingsScreen gated on `hasMore` and calling `loadMore`, or hold the hook change back until the control lands.

`useRecordings` gains page accumulation, `loadMore`, and `hasMore`, with a comment describing "Show older" as "the same control every paged sibling screen already has". RecordingsScreen destructures only `state` and uses `state.reload`, `state.refreshing` and the rows — it renders no "Show older" button, no `onEndReached`, and no footer. Nothing in the commit calls `loadMore` or reads `hasMore`.

### The account switcher still says "Switch tenant", the internal word the commit message says was replaced everywhere

- **Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:142 and 154`
- **Owner sees:** The owner taps "Switch business" on the More hub and lands on a sheet headed "Switch tenant" — a word from the server's vocabulary, not theirs, on the one screen that is supposed to explain what a business is.
- **Fix:** "Switch business" and "Each business has its own login."

The commit subject states '"tenant" is now "business" everywhere'. The sheet's heading is still `Switch tenant` (line 142) and its supporting line is still `Each business is a separate tenant with its own login.` (line 154). The diff for this file confirms both strings were re-emitted unchanged — the hunk shows them removed and re-added at new positions, not edited. Everything the audit calls the "found businesses" language elsewhere in the flow does say business, so the two vocabularies now sit one tap apart.

### Recording timestamps lost the year, so a clip from last July reads the same as one from this July

- **Where:** `apps/mobile/src/redesign-v2/more/recordingProjection.ts:71 (formatter: apps/mobile/src/redesign-v2/state/freshness.ts:79)`
- **Owner sees:** Scrolling back through footage, two clips a year apart both read "26 Jul · 21:04" and there is nothing on the row to tell them apart.
- **Fix:** Add the year in `whenExact` once the date falls outside the current year, or keep the long form for the recordings row specifically.

`formatStartedAt` was `parsed.toLocaleString()`, which includes the year, and is now `whenExact(value, now)`. `whenExact`'s fallback branch is:

return `${parsed.getDate()} ${MONTH_ABBR[parsed.getMonth()]} · ${time}`;

No year, at any age. It is the right call for alerts, which are hours old; it is a loss for recordings, which are the one list an owner scrolls back through. The same string is also the row's spoken accessibility label (RecordingCard.tsx, `accessibilityLabel={`${cameraName}, ${formatStartedAt(...)}`}`), so a screen-reader owner loses it too.

### Plate rows still print a full date on every line; the compact age token added here is wired to nothing

- **Where:** `apps/mobile/src/redesign-v2/insights/lnprProjection.ts:100`
- **Owner sees:** Scanning the Number plates list, every row still ends in a full local date and time like "28/07/2026, 3:00:12 pm" — twenty characters differing in a few digits, row after row — instead of "34m" / "2h". Same on a visit's entry/exit history.
- **Fix:** Use `formatLnprVisitAge(visit.occurredAt)` in LnprRow (LnprListScreen.tsx:394) and in the history rows (VehicleVisitDetailScreen.tsx:248), leaving `formatLnprOccurredAt` for the detail header only — or delete the helper and correct the comment.

The commit adds `export const formatLnprVisitAge = formatAlertAge;` with a comment (lnprProjection.ts:83-90) stating as fact that "F5's list and F6's history use `formatLnprVisitAge` instead" of the full date. No screen imports it — the only references in the tree are the export itself and its own tests (lnprProjection.contract.test.mjs:22-34). The list row still calls `const time = formatLnprOccurredAt(visit.occurredAt);` (LnprListScreen.tsx:394) and prints it in the row caption (line 446), and the detail screen's entry/exit history rows still call `{formatLnprOccurredAt(entry.occurredAt)}` (VehicleVisitDetailScreen.tsx:248) — `formatLnprOccurredAt` is `parsed.toLocaleString()` (lnprProjection.ts:93). The passing test and the assertive comment make the fix look shipped when nothing on screen changed.

### The new camera-status preference picks the first key present, not the first answer that means anything

- **Where:** `apps/mobile/src/redesign-v2/home/records.ts:71`
- **Owner sees:** Nothing visible yet. Once the live camera answer is merged into Home's rows as intended, a camera whose live field says "unknown" but whose registry status says "online" will read as "Status not reported" — the exact five-cameras-reading-as-a-dash symptom this change was meant to remove.
- **Fix:** Resolve each candidate through the enum rather than through key presence: try `sourceStatus`, and fall through to `status` when the first value is not one of online/offline/degraded.

`const status = readString(row, 'sourceStatus', 'status');` — `readString` returns the first key whose value is any non-empty string (records.ts:25-33). It does not check whether the value is one of the three names the enum defines. So a merged row carrying `sourceStatus: 'unknown'` alongside `status: 'online'` returns 'unknown', and `readCameraHealth` returns null without ever consulting `status`. The comment above it claims the opposite intent — "the fresher field must win over the stale one rather than the first key present" (records.ts:63-65). The new test only covers the favourable direction, `{ status: 'unknown', sourceStatus: 'online' }` (records.contract.test.mjs:16). This is dormant today because nothing merges the live row in — the commit's own test comment says so (records.contract.test.mjs:20-21) and `getCameras` hits `/api/mobile/v1/cameras`, which sends `status` only (services/veyvizPorts.ts:465-475). It will fire the moment the merge this change was written for lands.

### Every plates row still prints a full local date; the compact age helper added for it is wired to nothing

- **Where:** `apps/mobile/src/redesign-v2/insights/lnprProjection.ts:100`
- **Owner sees:** The plates list and the visit history still repeat a twenty-character date-and-time on every single row, which is the finding this change cites. Nothing on screen changed.
- **Fix:** Point `LnprListScreen`'s row and `VehicleVisitDetailScreen`'s history rows at `formatLnprVisitAge` (keeping `formatLnprOccurredAt` for the detail header), or delete the alias and its comment so the source stops claiming a change that is not there.

`export const formatLnprVisitAge = formatAlertAge;` was added with three contract tests, and the comment eight lines above it states "F5's list and F6's history use `formatLnprVisitAge`". They do not. `LnprListScreen.tsx:394` still reads `const time = formatLnprOccurredAt(visit.occurredAt);` and `VehicleVisitDetailScreen.tsx:248` still renders `{formatLnprOccurredAt(entry.occurredAt)}` on every entry/exit history row. `git grep formatLnprVisitAge` at this commit returns only the definition, its comment, and its own test file.

### Pull-to-refresh reaches one of the three screens under Home, not three

- **Where:** `apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx:76`
- **Owner sees:** On the Business overview and on a site's own page the owner pulls down, nothing happens, and the numbers stay as stale as when the screen was opened. They have to go back to Home and pull there.
- **Fix:** Add `useRefreshControl(state.refreshing, onRetry)` to both ScrollViews, as `AttentionCentreScreen` now does, and widen their `state` prop to `ResourceState<HomeModel> & { refreshing?: boolean }`.

The commit message says "pull-to-refresh works on the three screens under Home and not just Home itself". Only `AttentionCentreScreen` gained it. `BusinessOverviewScreen.tsx:76` is still `<ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>` with no `refreshControl`, and `SiteOverviewScreen.tsx:119` is the same. `git grep useRefreshControl` at this commit lists AlertsList, AttentionCentre, PortfolioHome, InsightsHome, LnprList, LiveGrid, Notifications, Recordings, Reports — neither Business overview nor Site overview.

### Two new occupancy figures are projected and contract-tested but never drawn on the card the test names

- **Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:453`
- **Owner sees:** Nothing on screen changed for dwell time or active zones. The risk is the next reader: a green test whose name asserts a screen behaviour that does not exist is the same trap the repo has been bitten by before.
- **Fix:** Either render the two figures beside "people here now" on the Occupancy card, or drop them from `ProjectedOccupancy` and rename the test to what it actually checks (the projection reads them).

`ProjectedOccupancy` gained `avgDwellMinutes: string | null` and `activeZones: string | null`, and the new test is named "avg dwell time and active zones surface in the Occupancy card when the wire sends them". The Occupancy card at `InsightsHomeScreen.tsx:689-711` renders `occupancy.peopleNow` and the caption "people here now" and nothing else; `git grep avgDwellMinutes` in `redesign-v2` finds no reader. The load-bearing half of the same change — `OVERVIEW_EXCLUDED_KEYS` at analyticsProjection.ts:229, which stops the same occupancy number being printed a second time under a different name in the Overview card — is correct and does reach the screen (verified against `mobile-experience.service.ts:742-783`, where one `kpiMetrics` set is packed into both sections).

### A short registration is printed in full in the plates list

- **Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:85`
- **Owner sees:** A vehicle with a short registration appears on the plates list with its whole number readable to anyone glancing at the phone, on a screen whose stated rule is that only the last two characters are ever legible.
- **Fix:** Mask down to the last two characters regardless of length (a 3-character plate becomes one bullet plus two characters), or state the exception in the helper's contract test so it is a decision rather than a gap.

`if (trimmed.length <= 4) return trimmed; // too short to mask without hiding all of it` — `maskPlateForList` returns any registration of four characters or fewer completely unmasked, and for a space-grouped plate it also returns the first group verbatim (`if (index === 0) return group;`). The commit message states "the plates list masks every plate to its last two characters". This helper is unchanged by this commit, but the commit's own privacy reasoning at LnprListScreen.tsx:280-285 ("every plate this screen prints is masked") rests on it.

### The protected recording plays with light-grey bars instead of black, and on the v1 path always will

- **Where:** `apps/mobile/src/native/media/NativeRecordingVideoSurface.tsx:151`
- **Owner sees:** A portrait or non-16:9 recording plays inside pale grey bars instead of black, which makes the footage look washed out and the player look unfinished.
- **Fix:** Keep #000000 (or add a dedicated videoLetterbox token) for playerFrame and video - the area behind video is not a themed surface.

`playerFrame` and `video` were `backgroundColor: '#000000'`; they are now `theme.color.bg`, which is `#F3F5F9` in the light palette (tokens.ts). The component is still rendered by the legacy native/NativeApp.tsx, which never mounts a ThemeProvider - useTheme() (theme.ts) falls back to `createContext(buildTheme(DEFAULT_SCHEME))` with DEFAULT_SCHEME = 'light'. So on the v1 path the letterbox is permanently light grey; on v2 it is light grey unless dark mode is on.

### The plate list still shows the state/RTO group in full, and this commit pinned that as the expected output

- **Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:83`
- **Owner sees:** Anyone glancing at the owner's phone over their shoulder reads the region code of every vehicle on the list, and a short registration in full - on the screen whose whole point is that plates stay masked until you open a visit.
- **Fix:** Mask every group except the final two characters, and drop the <=4 early return in favour of masking whatever is left. Tighten the render test in the same change.

maskPlateForList returns the first space-separated group untouched (`if (index === 0) return group;`), so 'KA05 MH 2231' renders as 'KA05 •• ••31'. The standing rule is that the list shows the last 2 characters only. This commit's test change (tests/render/v2/lnpr.render.test.tsx) now asserts 'KA05 •• ••31' as correct, which locks the leak in. Separately, the early return `if (trimmed.length <= 4) return trimmed;` prints a short registration completely unmasked. The masking function itself was not touched by this commit - the finding is that the commit blessed it.

### A mistyped proof-screen name in a dev build shows the crash screen instead of the app

- **Where:** `apps/mobile/App.tsx:98-102 and :112`
- **Owner sees:** Dev-only, no shipped build affected. An engineer who sets the proof screen variable to a name that is not in the registry gets "Something went wrong" on launch with no hint that a typo in an environment variable caused it.
- **Fix:** Gate the require on the same predicate that gates the render: hoist `rawScreenId in SCREENS` into a plain check (or import `NATIVE_STITCH_PROOF_SCREEN_IDS` type-only and test membership) before requiring the harness module.

`proofRequested = __DEV__ && Boolean(proofScreen)` (line 99) decides whether to `require` the harness module, but `isNativeStitchProofRequested` (src/native/proof/NativeStitchProofHarness.tsx:36-41) additionally requires `rawScreenId in SCREENS`. So any non-empty value loads the harness module, and the harness imports `../screens` and `../media/NativeLiveVideoSurface` — the same v1 barrel that reaches expo-video/react-native-webrtc and is the very thing this commit moved off the eager path. If that import throws, `AppErrorBoundary` catches it and the recovery screen is all the developer sees, even though `proofShowing` would have been false and the app was meant to fall through to the normal interface. The new comment at lines 108-111 reasons correctly about the _render_ fallback but the _module load_ still happens one line earlier.

### The commit message describes about a fifth of what the commit changes

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:161`
- **Owner sees:** No direct user impact, but if any of these lands a defect on a phone, nobody bisecting or reading the log will look in a commit titled "stop screens saying the same thing twice". The two genuinely user-affecting defects above are both in code this message does not admit to touching.
- **Fix:** Split, or at minimum name the FlatList rewrite and the scope wiring in the message — they are the two changes most likely to need reverting.

The message covers the AlertDetail title, the Plates header line and four test repairs. The diff also contains: a full ScrollView-to-FlatList rewrite of AlertsListScreen (+180/-96, including a new memoised `AlertRow`, `initialNumToRender`, `windowSize`, keyboard handling and a new search-missed footer state); the ScopeContext wiring in AlertsNavigator; a new `dangerHigh` member on the `ChipTone` union plus the marked-Critical chip treatment in AlertChipRail; a landscape layout rework of EvidenceViewerScreen including replacing `HumanLocationLabel` with a raw `Text`; a paging-guard change in `useRecordings.loadMore`; and a new `total`/`readTotal` surface on `useAlerts`. None of these are mentioned.

### `useAlerts` now hands back a `total` nobody reads, and it goes stale the moment the filter changes

- **Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:57`
- **Owner sees:** Nothing on a phone today. But the first screen to wire up the intended "Showing 50 of 78" banner will, for the moment between changing the severity chip and the new page landing, print the old filter's denominator — "Showing 12 of 78" when 78 was the count for a filter the owner has already left. Which is precisely the fabricated-total failure the rest of this file is written to avoid.
- **Fix:** Reset `totalRef.current = null` whenever the derived `scope` changes (same place `page` is derived, :63), or drop `total`/`readTotal`/the new test file until the shared truncation shape actually carries a slot for it.

`totalRef` (:57) is written only inside the loader: `if (total !== null) totalRef.current = total; else if (page === 1) totalRef.current = null;` (:90-91), and read at render time in the return (:133). Nothing clears it when `scope` changes — `scope` is derived at :49 from siteId/severity/category/zoneId, and a scope change resets `page` to 1 (:63) but leaves the ref holding the previous filter's number until the new page-1 response lands. A ref write also does not schedule a render, so the value is only ever observed on whatever render some other state change happens to cause. Grepping the committed tree, no caller reads `total` — `AlertsListScreen` does not, and nothing else consumes the hook. The new `useAlerts.contract.test.mjs` proves `readTotal` alone by regex-extracting the function out of the source file and re-transpiling it, which will silently stop matching the moment the function is reformatted (`source.match(/export function readTotal[\s\S]*?\n}\n/)`).

### The new High-versus-Critical distinction is a name only — both still paint the identical red

- **Where:** `apps/mobile/src/redesign-v2/alerts/alertFilters.ts:81`
- **Owner sees:** On this tenant the rail now shows one marked "Critical 0" chip and an unmarked "High 77" chip in the same red — which is a real improvement — but scrolling one row down, all 77 High alert cards still carry the identical red "High" pill with the identical error icon that a genuine Critical would carry. The owner still cannot tell at a glance whether anything grave has arrived.
- **Fix:** Nothing to change in this commit's files; it needs the `dangerHigh`/`dangerHighSoft` token pair in design-system/tokens.ts and a matching member on AlertCard's own `StatusTone` union. Already tracked as open in context/CURRENT_TASK.md — worth confirming this commit did not close it.

`SEVERITY_TONE.high` moves from `'danger'` to `'dangerHigh'` (:81) and the union gains the member (:76), but `AlertChipRail.tsx:53` resolves it with `dangerHigh: theme.color.danger` — the same value as `danger` on the line above. The only real difference is that `MARKED_TONE = 'danger'` (AlertChipRail.tsx:24) gives the Critical chip a triangle glyph and a `dangerSoft` fill. Separately, `AlertCard.tsx:19-20` still maps both `critical` and `high` to `{ tone: 'danger', icon: 'error' }`, so every one of the 77 High rows below the rail is still pixel-identical to a Critical row. alertFilters.ts:73-75 says so itself.

### The Plates test that was supposed to prove the scope line renders now proves nothing

- **Where:** `apps/mobile/tests/render/v2/plates-list.render.test.tsx:64`
- **Owner sees:** No user impact. It means the guarantee that this screen never prints a site slug in that slot is no longer held by any test, so a future change could reintroduce it and the suite would stay green.
- **Fix:** Either delete the `scopeLabel` prop from LnprListScreen and its three test call sites, or change the assertion to read the ScopeSelector button by role so it is testing the control that actually carries the text.

`LnprListScreen` no longer renders `scopeLabel` (the prop is still destructured at LnprListScreen.tsx:116 and simply unused). The test at plates-list.render.test.tsx:64 — `expect(view.getByText('All sites')).toBeTruthy();`, commented "The design's subtitle slot, in words - never a tenant slug or a site id" — still passes, but only because `wrap` mounts a `ScopeProvider` whose default is `ALL_SITES` and TopBar's `ScopeSelector` prints "All sites" itself (ScopeSelector.tsx:31). It would pass with `scopeLabel` deleted from the component's props entirely. The two sibling tests that pass `scopeLabel="Skyline Towers"` (:72, :88) now exercise a prop that does nothing at all.

### The commit claims 200KB of the old v1 app is no longer shipped; it still is, in every store build

- **Where:** `apps/mobile/App.tsx:116-118`
- **Owner sees:** Nobody's download gets smaller. The old v1 app is still inside the app the owner installs from the store — it is just not run. Anyone reading this comment later will believe the old interface was removed from the shipped build and plan on that, and they will be wrong.
- **Fix:** Correct the comment to say the module is no longer evaluated at launch, not that it is out of the bundle. If the 200KB is actually meant to stop shipping, v1 has to be deleted or moved behind a real bundle split — a deferred require will never do it.

The comment states the lazy require "keeps 200KB of the v1 interface out of the graph entirely whenever v2 is the interface being shown, which is now every build profile", and the commit message repeats it. That is not what a deferred `require()` does under Metro. `metro.config.js` (419280e1:apps/mobile/metro.config.js:41-78) is the Expo default plus resolver/watchFolder tweaks — no custom serializer, no tree shaking. Metro collects every `require('<literal>')` it finds while walking the AST, including calls inside a function body and inside a conditional, and serialises that module into the bundle regardless. `apps/mobile/src/native/NativeApp.tsx` is 208,108 bytes and its whole import graph is still in the shipped JS. What actually changed is that the module is no longer _evaluated_ at launch. That is a real win (faster start, and it is what unblocked the seven tests), but it is not the win the comment claims.

### If the interface fails to load, 'Try again' can never work, but the screen tells the owner to try again

- **Where:** `apps/mobile/App.tsx:44-50`
- **Owner sees:** On a phone whose dev client is missing a native module, the owner sees a polite error card and a Try again button. Tapping it does nothing visible. Force-closing and reopening does nothing either, contrary to what the card just told them. They are stuck with no working next step.
- **Fix:** Track a retry counter in the boundary state; after the first failed retry, change the body copy to say the app cannot open on this build and stop offering the button, rather than repeating advice that is known not to work.

This commit moved the last eager interface import into the render body (App.tsx:119-122), so all three interface modules are now required during `VeyvizApp`'s render. A module that throws on load therefore lands on `AppErrorBoundary`, which shows "The app stopped part way through opening this screen. Nothing you have saved is affected. Try again, and if it keeps happening, close the app fully and reopen it." (App.tsx:40-43). `Try again` is `onPress={() => this.setState({ failed: false })}` — it re-renders the same component, which re-runs the same `require`, which throws again. Metro's module registry marks a factory that threw with `hasError` and rethrows on every subsequent require, so the retry cannot succeed even in principle, and closing and reopening the app re-runs the identical import. This is the exact failure the commit is written around (expo-video throwing where the native module is absent — the un-rebuilt dev client described in context/CURRENT_TASK.md). It is strictly better than the pre-commit behaviour, where the same failure took down the module before any boundary was mounted; but the copy now promises a recovery the code cannot deliver.

### The interface-selection branch this commit rewrote is not covered by any test

- **Where:** `apps/mobile/App.tsx:143-149`
- **Owner sees:** Green render suites do not prove which interface the app opens with. If a later edit gets that branch wrong, the first person to find out is whoever launches the app on a phone.
- **Fix:** One small suite that renders the default `App` export with the three env permutations (proof screen set, v2 set, neither) and asserts which interface mounts. It also tells you whether the `: null` arm is reachable, and if it is not, delete it and narrow the type instead.

The two suites the commit unblocked import named exports only — `import { AppErrorBoundary } from '../../../App'` (tests/render/v2/app-error-boundary.render.test.tsx:6) and `import { useFrameScheme } from '../../../App'` (tests/render/v2/app-frame-scheme.render.test.tsx:14). Grepping the committed tree for any import of App's default export or of `VeyvizApp` returns nothing else. So the three-way branch, the new `proofShowing` variable, the lazy `require`, and the new `: null` arm all have zero coverage. The commit's own reasoning — that the harness can load and still decline to render, so the branch must key off `isNativeStitchProofRequested` and not the module's presence — is a correct and non-obvious argument, and nothing proves it holds. Separately, the `: null` arm at line 149 is unreachable as written, because `NativeApp` is undefined on exactly the conditions (`proofShowing || RedesignV2App`) that the two arms above it already consume; it exists only to satisfy the `| undefined` type.

### Typing a search that matches nothing is never announced — a screen-reader user gets silence and an empty list

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:157 and :263-273`
- **Owner sees:** A blind owner types a plate or a name into the alerts search box. The rows silently disappear and nothing is spoken; they have to swipe forward past the chip rails to discover the sentence that explains why the queue went blank.
- **Fix:** Put `accessibilityLiveRegion="polite"` on the Text at line 264 (or on the wrapping View at 262).

This commit adds `searchMissed` (line 157) and renders `No loaded alerts match "…"` as a plain `<Text>` in `ListFooterComponent` (lines 263-273) with no `accessibilityLiveRegion`. The app already uses the pattern where it matters — ErrorState sets `accessibilityLiveRegion="assertive"` (design-system/components/ErrorState.tsx:28) and MediaPlaceholder sets `"polite"` for its preparing state (EvidenceViewerScreen.tsx:499) — so the omission is inconsistent with the codebase's own convention, not with an outside standard.

### The new pull-to-refresh behaviour is documented but never wired, so after "Show older" a pull or a retry still throws the owner back to the newest fifty

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:118-129; apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:124-139`
- **Owner sees:** An owner who has tapped "Show older" twice to reach last week's alerts, then pulls down to refresh (or hits "Try again" after a dropped connection), loses every older page and lands back on the newest fifty with no indication that their place was discarded.
- **Fix:** Either delete the unused `onRefresh` prop and correct the comment to describe what `state.reload` actually does, or pass a real page-1 refresh from AlertsNavigator and give `onRetry` a same-page retry so the two stop being the same function.

Lines 118-124 add an optional `onRefresh` prop with a comment stating that `onRetry` "re-asks for the page that failed, or every older page the owner pressed 'Show older' to reach is thrown away", and line 129 wires `useRefreshControl(state.refreshing, onRefresh ?? onRetry)`. No caller passes `onRefresh`: AlertsNavigator.tsx:124-139 passes only `onRetry={state.reload}`. And `state.reload` in useAlerts.ts:118-123 does exactly the thing the comment says onRetry must not do — `if (page !== 1) setCursor({ scope, page: 1 })`, after which the loader clears the page cache (useAlerts.ts:74-79). The prop is dead and the invariant it describes does not hold in the shipped wiring.

### Every word in the evidence viewer stops growing at 1.5x, so the owner who enlarged their phone's text gets smaller captions here than anywhere else in the app

- **Where:** `apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:33, :273, :374, :387, :510`
- **Owner sees:** An older owner running their phone at the largest text size reads every other empty-state sentence in the app at full size, then opens an alert's evidence and finds the one sentence telling them there is no photo rendered noticeably smaller than the rest of the interface.
- **Fix:** Drop `maxFontSizeMultiplier` from the MediaPlaceholder Text (line 510) and keep the cap on the two overlay captions and the two buttons, where it is earning its keep.

`EVIDENCE_MAX_FONT_SCALE = 1.5` (line 33) is applied to the media tab labels (273), the camera-name caption (374), the location caption (387) and the MediaPlaceholder sentence (510). The cap is well reasoned for the two captions painted over the picture and for the side-by-side buttons. It is harder to justify at line 510: MediaPlaceholder is the sole content of the frame in the "No still image was captured for this alert." / "No video was captured for this alert." states, it is centred, it wraps freely, and there is no picture underneath for it to cover.

### The commit message reports three changes that are not in the commit

- **Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:142,154`
- **Owner sees:** Whoever reads the handoff ticks off four fixes that were not made and stops looking for them. The jargon and the two unchanged screens go to on-device testing unexamined.
- **Fix:** Trim the message to what the diff does, or make the copy change in `WorkspaceSwitcherSheet.tsx` if "business" was actually intended over the design's wording.

The message states '"tenant" is now "business" everywhere'. The rewritten sheet still reads `Switch tenant` (line 142) and `Each business is a separate tenant with its own login.` (line 154) — the word survives in the very file the commit rewrote. (The design does title this sheet "Switch tenant" — AUDIT-2026-07-28.md:840 — so the copy may well be right; the claim is what is wrong.) Two more: "the lock screen leads with the person instead of their email address" and "the found businesses list appears where the owner is looking" name `FingerprintUnlockScreen` and `AccountDiscoveryScreen`, and neither file is in the 33 the commit touched. "The password box no longer hides under the keyboard" is also already true at the parent — `PasswordLoginScreen.tsx:47-51` had `KeyboardAvoidingView` + `ScrollView` before this commit, which only changed two font sizes there.

### A notification with no timestamp squeezes its own title down to make room for the words "Time unknown"

- **Where:** `apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:99-110`
- **Owner sees:** In a list of notifications, the one that arrived without a timestamp is the one whose title gets cut short — the row carrying the least information is the row that shows the least of it.
- **Fix:** Give the stamp `flexShrink: 1` and a `maxWidth`, or render an em dash rather than the full "Time unknown" sentence in this compact column (the full wording still belongs in the row's accessibility label).

The commit replaces `FreshnessLabel` with a compact stamp column: a `Text` with `numberOfLines={1}`, `minWidth: 28`, `textAlign: 'right'` and no `flexShrink`, holding `age(notification.occurredAt)`. `occurredAt` is `string | null` (`notificationProjection.ts:25,74`), and `freshness.ts` returns the shared `TIME_UNKNOWN` = `'Time unknown'` for a null input — eleven characters, not the two or three the 28px column and the comment ("A fixed minWidth keeps the column from reflowing") are sized for. React Native defaults `flexShrink` to 0, so this Text takes its full intrinsic width and the `flex: 1` title block beside it (line 69) gives up the space instead.

### Disabled "Show older" and every other secondary button fade to unreadable — the same defect the primary button was fixed for

- **Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/design-system/components/SecondaryButton.tsx:36`
- **Owner sees:** An owner paging past the first fifty alerts taps "Show older"; while the next page loads the button washes out to barely-visible grey. Outdoors, or for an older user, it looks like the button vanished rather than that it is working.
- **Fix:** Mirror PrimaryButton: drop the wrapper opacity and set solid disabled colours — `borderColor: theme.color.border, color: theme.color.text3` — keeping opacity for the momentary pressed feedback only.

`opacity: disabled ? 0.5 : pressed ? 0.9 : 1` applies to the whole button including its label. design-system/components/PrimaryButton.tsx:38-42 carries the reasoning for why this is wrong and fixes it there: "A translucent disabled state (opacity 0.5 over the blue fill) blends with whatever sits behind the button and drops to ~2.25:1 - unreadable outdoors" — it swaps to solid inert colours (`theme.color.surface2` fill, `theme.color.text3` text). SecondaryButton never got the same treatment, and it is the component behind AlertsListScreen.tsx's `disabled={state.refreshing}` "Show older" control.

### Insights clips its own chart labels and availability figure at large text sizes

- **Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:188 and :580`
- **Owner sees:** An owner who has turned their phone's text size up opens Insights and finds the seven-day chart's day labels crushed into the bars, and the big availability ring showing a number spilling over its own edge.
- **Fix:** Either cap these two with `maxFontSizeMultiplier={1.5}` like the tiles and the evidence viewer, or let the containers size themselves (drop the fixed 72 / 58 in favour of minHeight plus padding).

TrendBars pins its row to `height: 72` while each column stacks a percentage-height bar and a `numberOfLines={1}` caption inside `height: '100%'`; at 200% system text the caption grows but the 72 does not, so the labels are squeezed into (or over) the bars. The camera-availability ring at line 580 is a fixed `height: 58, width: 58` circle containing `{cameras.percentage}%` at `fontSize.label` (13) — at 200% that text is ~26px and "100%" no longer fits inside the ring. Neither carries the `maxFontSizeMultiplier` guard that live/components/CameraPreviewCard.tsx:25 and alerts/EvidenceViewerScreen.tsx:33 both apply for exactly this reason.

### The two controls over live video are below the minimum touch size the design system sets

- **Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:350-355 and :369-380`
- **Owner sees:** On a fullscreen camera, an older user or anyone with unsteady hands misses the back arrow and the "Try again" pill and taps the video instead. The retry pill is the one control offered when a feed has dropped, so a missed tap reads as "the app is not responding".
- **Fix:** Take iconButton to 44x44 and add `hitSlop={8}` to the retry Pressable, or give it `minHeight: 44`.

`tokens.ts:14` sets `touch = { minimum: 44 }` and every other control in v2 honours it. In this file the exit-fullscreen button is `styles.iconButton` at `width: 42, height: 42`, and the "Try again" pill is `styles.retry` with `paddingVertical: 8` around a 13px label — roughly 34px tall — with no hitSlop on either. Both are Pressables over full-bleed video, i.e. targets with no surrounding chrome to aim at.

### A recording that is not ready yet dims to half opacity and never says why

- **Where:** `apps/mobile/src/redesign-v2/more/components/RecordingCard.tsx:47`
- **Owner sees:** An older owner, or anyone outdoors, sees a greyed-out recording that will not open and cannot read the small "Not ready" chip that explains it. A screen-reader owner hears "Camera A, Today 21:04, dimmed" and is told nothing about why.
- **Fix:** Drop the blanket 0.5 and keep the row's own colours, letting the greyed play icon plus the "Not ready" pill carry the state; and put the availability label into the accessibilityLabel.

`opacity: recording.hasClip ? 1 : 0.5` dims the entire row, including the StatusPill that carries the only explanation (`recordingAvailability` returns `{ tone: 'neutral', icon: 'hourglass-empty', label: 'Not ready' }`, recordingProjection.ts:56). Halving the opacity of `theme.color.text2` (#5A6472) on white puts the date/duration line near 2.6:1, well under AA, and the pill label with it. The row is also `accessible` with `accessibilityLabel={`${cameraName}, ${formatStartedAt(...)}`}` (line 27), which suppresses the pill's own text, so `accessibilityState={{ disabled: true }}` is announced with no reason attached.

### The business switcher on the More tab calls a business a "tenant"

- **Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:142`
- **Owner sees:** An owner who runs three businesses opens More, sees "Switch tenant", and has to work out from the names underneath that this is the list of their businesses. The word means nothing to them and does not match what the account sheet called it a moment earlier.
- **Fix:** "Switch business" and "Each business signs in separately.", matching AccountSheet.

The sheet's heading is `Switch tenant` (line 142) and its supporting line is `Each business is a separate tenant with its own login.` (line 154). It is reachable from the More hub (MoreHubScreen.tsx:211). The other sheet that lists the same thing, AccountSheet in RedesignV2App.tsx, heads its list "Switch business". Two sheets the owner can reach within two taps use two different words for the same object, one of which is the system's internal word.

### The Alerts header can name one site while the list shows another's alerts

- **Where:** `apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:62`
- **Owner sees:** On the Alerts tab the site name at the top of the screen can name a place whose alerts are not the ones listed underneath it, with nothing but a 7px dot to say so.
- **Fix:** Either let the header scope win and clear `filters.siteId` when the scope changes, or show the sheet's chosen site by name on the screen (not only as a dot) so the two are never read as one.

`const scopedSiteId = filters.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);` makes the top-bar scope a _fallback_: the Filter sheet's site always wins. But the top bar keeps drawing `ScopeSelector` (TopBar.tsx:87 — AlertsListScreen calls `AppShell title="Alerts"` with no `onBack`, so it is a tab root), and ScopeSelector.tsx:117 renders `scopeLabel(scope)` unconditionally. Pick "Warehouse" in the Filter sheet, then switch the top bar to "Reception": the header reads Reception, every other tab switches to Reception, and Alerts keeps serving Warehouse. The only signal is the small dot on the Filter pill (AlertChipRail.tsx:175).

### The test that guards "never print a second dash next to the camera total" no longer detects that regression

- **Where:** `apps/mobile/tests/render/v2/business-overview.render.test.tsx:105-123`
- **Owner sees:** No impact today — the screen is correct. But the guard that stops "Cameras online — of —" from shipping is gone, so that regression would pass CI.
- **Fix:** Assert the caption's absence directly: `expect(view.queryByText(/^of /)).toBeNull()` alongside the existing single-dash check.

The assertion `expect(view.queryByText(/online$/)).toBeNull()` was replaced by `expect(view.getAllByText('—').length).toBe(1)`, with a comment claiming "A second dash next to it would mean the caption rendered anyway ('of —')". It would not. `camerasOnlineCaption` (BusinessOverviewScreen.tsx:49-52) returns the single string `` `of ${model.camerasTotal}` `` — if it regressed to emitting a caption for a null total, the rendered node's text would be "of —", and `getAllByText('—')` matches whole strings, so the count would still be 1 and the test would stay green. The old assertion was genuinely broken (it also matched the two site cards' "12 of 14 cameras online"), but the replacement guards nothing the test's own name claims.

### The Critical chip carries a warning triangle and a red fill even when the count inside it is zero

- **Where:** `apps/mobile/src/redesign-v2/alerts/components/AlertChipRail.tsx:68-104`
- **Owner sees:** Glancing at the Alerts tab, the eye lands on a red warning-triangle chip that, read closely, says zero — while the 77 alerts that actually exist sit in the plain chip next to it.
- **Fix:** Gate the mark on there being something to mark: `const marked = chip.tone === MARKED_TONE && (chip.count ?? 0) > 0;` — an unknown count (null) then stays unmarked too, which is the honest default.

`const marked = chip.tone === MARKED_TONE;` with `MARKED_TONE = 'danger'` (line 24) and `SEVERITY_TONE.critical = 'danger'` (alertFilters.ts:80). The mark is keyed to the tone, never to `chip.count`, so `backdrop = theme.color.dangerSoft` and the `attention` triangle (lines 97-104) are painted on the Critical chip permanently. On tenant kgf-studio the captured rollup is critical 0, high 77 (pinned in the new alertFilters.contract.test.mjs:17-23): the rail draws a red-tinted, triangle-marked "Critical 0" beside a plain outlined "High 77". The commit's stated aim was to stop 77 High chips reading as a critical storm; the result puts the alarm styling on the one bucket that is empty.

### Number plates of four characters or fewer are printed unmasked in the list

- **Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:85`
- **Owner sees:** Most plates in the list read as ••••34, but a short one is printed in full where anyone glancing at the phone can read it — the one row in the list that is not protected.
- **Fix:** Mask down to the last two characters for any plate longer than two: `trimmed.length <= 2 ? trimmed : bullets + trimmed.slice(-2)`.

`if (trimmed.length <= 4) return trimmed; // too short to mask without hiding all of it` — the early return in `maskPlateForList` hands the full registration straight to the row's monospace `<Text>` (line 392, 403-414). The standing rule is that masking is the default and the list shows the last two characters only; here the rule is inverted for exactly the plates that are shortest and most memorable (vanity and some non-Indian formats).

### The first group of a spaced plate is shown in full, not just the last two characters

- **Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:88-97`
- **Owner sees:** Plates on the list are less hidden than the rule says: the region code stays readable on every row, so a plate is identifiable to a much smaller set than "last two characters" implies.
- **Fix:** Mask the leading group like the middle groups, or drop the grouping entirely and mask the whole string to its last two characters.

`if (index === 0) return group;` inside `maskPlateForList`'s group map. An Indian plate "KA 01 AB 1234" renders as "KA •• •• ••34" — four legible characters, not two. The file's own comment defends this as keeping "the shape" readable, but the standing constraint is stated as last two characters only, and a state/region code is a real narrowing of who the vehicle could belong to.

### Site overview and Business overview show numbers that never refresh and cannot be pulled to refresh

- **Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:119-129 and home/BusinessOverviewScreen.tsx:76`
- **Owner sees:** On a site's own page the owner pulls down to get fresh numbers and nothing happens — the only way to update is to go back and re-enter. And the two counts at the top can end up disagreeing with the incident cards directly beneath them, because the counts are stale and the cards are not.
- **Fix:** Add `useRefreshControl(state.refreshing, onRetry)` to both ScrollViews, and read the site's counts out of `state.data.sites` by id rather than from the frozen route param.

Neither ScrollView takes a `refreshControl` — grepping the four Home-stack screens at HEAD, only PortfolioHomeScreen.tsx:129 and AttentionCentreScreen.tsx:155 have one. 0d22b5bb's commit message claims "pull-to-refresh works on the three screens under Home and not just Home itself"; one of the three got it. Compounding this on Site overview, the two MetricCards read `site.camerasOnline` / `site.openAlerts` from `route.params.site` (HomeNavigator.tsx passes `site` at navigate time), a snapshot frozen when the card was tapped, while the "Recent incidents" list underneath reads the live `state`. When the model reloads behind the screen the two halves diverge.
