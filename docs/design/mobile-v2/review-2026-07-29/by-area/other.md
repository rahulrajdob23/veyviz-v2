# other — 19 findings (pre-verification)

## [blocker] New spec test asserts an aggregate value the shipped code still refuses to produce — this test cannot pass

**Where:** `services/mobile-experience/src/mobile-experience.service.spec.ts:908-914 (paired with services/mobile-experience/src/mobile-experience.service.ts:1053-1090)`

**Owner sees:** Nothing changes for the app owner today — the alerts screen for a principal with no resolved camera scope will still silently claim 'we counted everything, the answer is zero' instead of telling them the count could not be determined, which is exactly the false-precision bug this work was meant to fix. Separately, whoever runs the test suite next will hit a red test with no code change of their own to blame — the failure was checked in by this commit's author, not caused by them.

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

**Suggested fix:** Either delete/skip this test until the schema widening lands (and track it in the remaining-work list instead), or scope the fix down to only what CAN ship now: keep emptyAlertsList returning 'complete' and remove the aspirational test, so the committed diff is internally consistent between test and code.

---

## [major] The commit rewrote a shipping-config test to assert a light launch it did not actually ship

**Where:** `apps/mobile/src/native/NativeApp.contract.test.mjs:333`

**Owner sees:** At this commit the phone still draws a dark splash and dark system bars and then hands over to the light v2 interface, exactly the flash the test claims was fixed. The contract suite is red, so "all gates green" cannot be claimed here.

The test was renamed to "mobile shell is adaptive and matches the light appearance the app launches into" and now asserts `assert.equal(config.expo.userInterfaceStyle, 'light')`, with a comment explaining that a dark shell caused "a flash of the wrong colour" at launch. `apps/mobile/app.json:9` at this commit still reads `"userInterfaceStyle": "dark"`. The test therefore fails at 8b5a74ca and the launch flash it describes is still shipping. (app.json was flipped to light later, at c4f8387f — so this is a broken intermediate, not an open defect at HEAD.)

**Suggested fix:** Config and its test change in the same commit. Nothing else.

---

## [major] The test titled 'renews the session behind the scenes' passes whether or not the session is renewed

**Where:** `apps/mobile/tests/render/v2/auth-controller.render.test.tsx:337-346`

**Owner sees:** The blocker was 'about fifteen minutes after signing in every screen starts failing at once'. This commit's evidence that it is fixed is a test that cannot tell the difference. If mid-session renewal breaks again, the suite stays green and nobody finds out until a phone is in someone's hand.

The whole test is: `environment.api.getCameras.mockResolvedValueOnce(REFUSED)` (one 401, second call succeeds), render, then `expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy()` and `expect(view.queryByText('Welcome back')).toBeNull()`. The Home greeting is built from `api.me`, which is not refused here, so the header renders regardless. Nothing asserts `api.refreshSession` was called, nothing asserts the stored token changed, nothing asserts the refused request was retried and its data reached the screen. Delete the entire renewal path from the controller and this test still goes green. The one test that does prove renewal is 'renews a stale session on the way in' (:~450, asserts accessToken becomes 'access-secret'), and it only covers the unlock path, not the mid-session 401 this test claims to cover.

**Suggested fix:** Assert the observable outcome: `expect(environment.api.refreshSession).toHaveBeenCalled()` plus that the camera list actually rendered after the retry, and that the persisted session's accessToken is the renewed one.

---

## [major] The shared auth harness feeds Home an alert-status bucket the gateway cannot send, so the calm Home these suites prove is not the calm Home the server produces

**Where:** `apps/mobile/tests/render/v2/authControllerHarness.ts:124 (also apps/mobile/tests/render/v2/home-navigator.render.test.tsx:47 and :108)`

**Owner sees:** The quiet-day Home screen that these tests certify — clean numbers, all clear — is rendered from a payload the server never sends. Whatever a real quiet day actually produces on a phone has not been rendered by anything in this suite.

`getAlertAggregate` returns `byStatus: [{ status: 'open', count: 0 }]`. The vocabulary is new | ack | closed — this commit's own fixtures say so out loud three times (alerts-list-paging.render.test.tsx:26, alerts-acknowledge.render.test.tsx:33, nav-cross-tab.render.test.tsx:41). homeProjection.ts:142 computes `openBuckets = byStatus.filter(entry => entry.status !== CLOSED_STATUS)`, so the invented 'open' bucket survives the filter and `openAlerts` resolves to 0 (a claim: 'none'). With an empty array the same code resolves to null (unknown), which is the branch the source comment at homeProjection.ts:140-141 says exists precisely because 'no bucket to sum is not a rollup that counted zero'. Every suite that mounts the app through this harness — auth-controller, nav-cross-tab, typography — therefore exercises the 'zero' branch on a payload shape that cannot occur, and the 'unknown' branch is never reached by any full-app render.

**Suggested fix:** Make the harness send a bucket name from the real vocabulary (`[{ status: 'new', count: 0 }]`) and add one case with `byStatus: []` so the unknown branch is covered by a full-app render.

---

## [major] The Plates cross-tab test looks for a plate number the screen deliberately masks, so the guard on "tap a vehicle, reach its alert" could never pass

**Where:** `apps/mobile/tests/render/v2/nav-cross-tab.render.test.tsx:168 (commit d1b4cb46)`

**Owner sees:** Nothing on the phone changes — this is a broken safety net, not a broken screen. It means the one automated check that a vehicle row opens its related alert was red the moment it was written, so if that tap ever stopped working nobody would have been told.

The fixture supplies `plateText: 'TEST 0001'` (line 75) and the test then does `fireEvent.press(await view.findByRole('button', { name: /TEST 0001/ }))`. The row it is looking for is `LnprRow`, whose accessible name is built from the _masked_ plate: `const plate = visit.plateText ? maskPlateForList(visit.plateText) : '—'` and `accessibilityLabel={[plate, where, direction, time].join('. ')}` (apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:366, :370). `maskPlateForList('TEST 0001')` (same file, :83-100) splits on the space, keeps the first group whole and blanks all but the last two characters of the last group, producing `TEST ••01`. `/TEST 0001/` cannot match that, and no visible Text carries the raw value either. The commit shipped a test that fails on its own fixture. HEAD has since corrected it to `/TEST ••01/` with a comment naming the masking rule, so the defect is confined to this commit.

**Suggested fix:** Match the masked accessible name (`/TEST ••01/`), which is what the owner's screen reader actually announces.

---

## [major] The paging test asserts alert 77 is on screen, but a virtualized queue only mounts the first screenful, so the headline "you can now reach alert 78" proof does not hold

**Where:** `apps/mobile/tests/render/v2/alerts-list-paging.render.test.tsx:109,116,121,142 (commit d1b4cb46)`

**Owner sees:** Again a broken net rather than a broken screen: this is the file that is supposed to prove the tenant's 28 oldest alerts are reachable and that the row straddling the page boundary is not shown twice. As committed it proves neither, so a regression that re-hides the older alerts, or that starts repeating rows the owner has already dismissed, would ship green.

The test drives 78 rows through `useAlerts` and then reads them straight back: `await waitFor(() => expect(view.getByText('Alert 50')).toBeTruthy())`, later `expect(view.getByText('Alert 77'))` and `expect(view.getAllByText('Alert 50')).toHaveLength(1)`. That only works if every one of the 78 cards is mounted. `AlertsListScreen` renders the queue through a virtualized list whose viewport is 0 under jest, so `VirtualizedList._adjustCellsAroundViewport` keeps the initial window and rows past the first handful are never mounted — `getByText('Alert 77')` throws regardless of whether paging works. The de-dupe assertion is worse: `getAllByText('Alert 50')` returning 1 is satisfied both by correct de-duplication and by row 50 simply never being mounted. HEAD rewrote the whole file to narrow with the search box instead, which is the only way to interrogate rows that are loaded but not mounted.

**Suggested fix:** Interrogate the loaded list the way HEAD does — type the alert title into the search box and assert the row reads back, rather than assuming the card is mounted.

---

## [major] The refresh stub hands back the very token the server just refused, so every session-renewal test in this commit runs against a response no refresh endpoint produces

**Where:** `apps/mobile/tests/render/v2/authControllerHarness.ts:94 (commit d1b4cb46)`

**Owner sees:** This is the exact thing the commit set out to prove — that the owner is not thrown back to a password box a quarter of an hour after signing in. As committed, the test passed whether the renewal produced a working token or handed back the dead one, so it could not tell a working renewal from a broken one.

`refreshSession: jest.fn(async () => ({ ok: true as const, data: SESSION, meta: {} }))`. `SESSION` is the same object every 401 in these tests is renewing _away_ from — same `accessToken: 'access-secret'`, same `expiresAt`. A real refresh returns a new access token and a later expiry. `NativeMobileSessionRuntime.refreshCurrentSession` only checks tenant/device/principal authority (`refreshSessionMatchesAuthority`, apps/mobile/src/services/mobileSessionRuntime.ts:167) and never checks that the returned `expiresAt` is in the future, so it persists the dead token and reports success. This commit adds `EXPIRED_SESSION` (harness:30) and four new tests on top of that stub — 'renews the session behind the scenes' (auth-controller.render.test.tsx:337) and 'renews a stale session on the way in' (:471) — so the app's renewal path was exercised against a renewal that renews nothing. HEAD replaced the stub with `RENEWED_SESSION` ('renewed-access-secret', a later expiry) and tightened the assertion accordingly.

**Suggested fix:** Already fixed at HEAD. Separately worth a look in the app: `mobileSessionRuntime.refreshCurrentSession` accepts and persists a refreshed session whose `expiresAt` is already in the past — an expiry check there would fail loudly instead of quietly.

---

## [major] A new test demands that a screen reader speak the whole number plate the list deliberately hides

**Where:** `apps/mobile/tests/render/v2/nav-cross-tab.render.test.tsx:168`

**Owner sees:** A blind or low-vision owner using TalkBack on a bus would have the app read a complete number plate out loud for every row, while the same rows are deliberately blurred to two characters for everyone looking at the screen. The masking would exist only for people who can see.

The fixture supplies `plateText: 'TEST 0001'` (line 75) and the test presses `await view.findByRole('button', { name: /TEST 0001/ })`. The row it presses is `LnprRow` in apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:437, whose accessible name is built from the _masked_ value: `accessibilityLabel={[plate, where, direction, time].join('. ')}` where `plate = maskPlateForList(visit.plateText)`. `maskPlateForList('TEST 0001')` returns `'TEST ••01'`, so nothing in the rendered tree can ever carry the name `TEST 0001`. Two things follow. First, the assertion as committed cannot match — this test could not have passed at d1b4cb46 (it was later rewritten to `/TEST ••01/`, and the corrected line survives at HEAD:176 with a comment explaining the mask). Second, and worse for the review: the assertion states the wrong expectation. It says the correct accessible name for a masked row is the full registration. If anyone had 'fixed' the component to make the test green, TalkBack would read out every plate in full while the screen shows bullets.

**Suggested fix:** Assert the masked accessible name (`/TEST ••01/`) as HEAD now does, and add a positive assertion that the full `plateText` never appears anywhere in the tree of the list screen — not as text and not as an accessibility label.

---

## [major] Tab-bar labels get cut in half once the phone's font size is turned up

**Where:** `apps/mobile/tests/render/v2/app-tabs.render.test.tsx:130`

**Owner sees:** An older owner who has turned the phone's text size up to its largest setting sees the five bottom tab names sliced off top and bottom — the one piece of permanent navigation in the app becomes guesswork.

The new test pins the tab label to `fontSize` 11 and `lineHeight` 16 and calls that the correct outcome. Those come from apps/mobile/src/redesign-v2/navigation/AppTabs.tsx:50-54 (`fontSize: theme.fontSize.caption`, `lineHeight: theme.lineHeight.caption`) and design-system/tokens.ts:17,26 (11 and 16). React Native multiplies `fontSize` by the OS font scale but leaves `lineHeight` as a fixed dp value, and react-navigation's BottomTabItem renders the label with `numberOfLines={1}`. At the Android/iOS 2.0x accessibility font scale the glyphs are ~22dp tall inside a 16dp line box, so ascenders and descenders are clipped. `tabBarStyle.minHeight` (44+16) lets the bar grow, but the label's own line box does not. Nothing in the test exercises a non-default font scale, so the suite will stay green while the labels are unreadable.

**Suggested fix:** Either drop `lineHeight` from `tabBarLabelStyle` and let RN size the line box, or scale it with `PixelRatio.getFontScale()`. Add one render test at `fontScale: 2` asserting the label's line box is at least its scaled font size.

---

## [major] The contract test that guarded the bottom inset was relaxed, and it now actively forbids the obvious fix

**Where:** `apps/mobile/src/native/screens/SiteSelectionScreen.contract.test.mjs:62`

**Owner sees:** No direct user impact, but it means the regression above will not be caught: the suite is green while the button the test is named after sits under the gesture bar, and the next person who tries to fix it is told by the test that they are wrong.

The test is named 'site selection keeps the dashboard action inside the dynamic viewport'. Its only mechanism for that guarantee was the SafeAreaView bottom edge, which line 58 was changed to assert is gone. No replacement guard was added - the test still checks only `footer: { flexShrink: 0,` and `scroll: { flex: 1, flexShrink: 1 }`, neither of which has anything to do with the system nav bar. Worse, line 62 keeps `assert.doesNotMatch(source, /navigationBarHeight|bottomInset:\s*\d+/)`, so the natural repair for finding 1 (giving the footer its own bottom inset) is blocked by this assertion. The identical edit was made in services/mobileScreenState.contract.test.mjs.

**Suggested fix:** Rewrite the assertion to check what actually keeps the action reachable now - a bottom inset on the footer - instead of deleting the guard while keeping the prohibition.

---

## [minor] Every production build reports the same version string, so support cannot tell two store builds apart

**Where:** `apps/mobile/eas.json:5,48,56`

**Owner sees:** When an owner reports a problem, the version the app tells support is `0.1.0` for the tenth store build just as it was for the first, so nobody can tell which build they are on.

`cli.appVersionSource` is `"remote"` and the production profile sets `"autoIncrement": true`, so EAS owns the build number on the server and increments it per build. The commit adds a hardcoded `"EXPO_PUBLIC_MOBILE_APP_VERSION": "0.1.0"` to all three profiles, and `tools/buildProfiles.contract.test.mjs:40-47` pins it to `app.json`'s `version`. That is the marketing version, which stays `0.1.0` across every auto-incremented build. The test's own name — 'the version the phone reports to us is the version it actually is' — is not what it enforces: it enforces that the phone reports the one number that does not change.

**Suggested fix:** Report the build number too, not just the marketing version — read it at runtime from `expo-constants` (`nativeBuildVersion`) rather than baking a static env string, since under `appVersionSource: "remote"` the build number does not exist in the repo at all.

---

## [minor] A report-delivery notification with a severity the phone does not recognise is announced as accepted by the mail provider

**Where:** `apps/mobile/tests/render/v2/more-reports-paging.render.test.tsx:28 and :75 (mechanism in apps/mobile/src/services/mobileReportDeliveryPresentation.ts:8-13, :29-34)`

**Owner sees:** If the gateway ever labels a failed delivery with a severity word this phone has not been taught, the owner is told their report was accepted by the mail provider. They stop chasing it. The report never went out.

The mapper branches on severity: 'critical'|'high' -> failed, 'warning'|'medium' -> retrying, **everything else** -> `title: 'Report accepted by mail provider'`. Anything unrecognised, and a missing severity, lands on the good-news branch, and that derived title replaces whatever title the server sent (the fixture's own title is 'Weekly report'; the screen shows the acceptance line). The new test asserts `getByText('Report accepted by mail provider')` from a fixture whose severity is 'low', which locks the fallthrough in as intended behaviour rather than pinning only the values the mapper actually understands.

**Suggested fix:** Match the accepted branch explicitly ('info'/'low') and fall through to a non-claiming line — keep the server's own title and say the delivery state is not known — for anything else.

---

## [minor] The cross-tab test for Plates could never have passed as committed; the commit's own claim was landed unverified

**Where:** `apps/mobile/tests/render/v2/nav-cross-tab.render.test.tsx:168`

**Owner sees:** No direct user impact (the product path was fine, the assertion was wrong, and it is already fixed). The impact is on trust in this commit's evidence: 3,062 lines of new assertions landed with at least one that cannot execute.

`fireEvent.press(await view.findByRole('button', { name: /TEST 0001/ }))` against a fixture plate of 'TEST 0001'. LnprListScreen.tsx:366-370 builds the row's accessibilityLabel from `maskPlateForList(visit.plateText)`, which turns 'TEST 0001' into 'TEST ••01', so the regex can never match and the test throws. Repaired two commits later at 6f9ae82d, which changed the matcher to /TEST ••01/ and added the explanatory comment. Reported because it shows the commit message's 'cross-tab navigation actually arriving' was written for a suite that had not been run green — the same class of gap as claiming live video works.

**Suggested fix:** Nothing to fix in code — already corrected at 6f9ae82d. Run the suite before committing a test-only commit.

---

## [minor] The "owner backs out of the confirmation" test never backs out of anything

**Where:** `apps/mobile/tests/render/v2/alerts-acknowledge.render.test.tsx:136-145 (commit d1b4cb46; unchanged at HEAD)`

**Owner sees:** No wrong behaviour on the phone. The risk is that the guard against the worst outcome here — the owner declining to acknowledge and the app recording it anyway, permanently and unudoably — is not actually armed.

`Alert.alert` is spied with `mockImplementation(() => undefined)`, so nothing in the dialog is pressed unless the test reaches into `alertSpy.mock.calls` and calls a button's `onPress` — which the sibling helper `confirmDialog` does and this test does not. The body is: press Acknowledge (which only opens the dialog), then `expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled()` and `expect(view.getByLabelText('Acknowledge')).toBeTruthy()`. That is byte-for-byte the first half of the test above it. The Cancel button exists and is inert by construction (`{ text: 'Cancel', style: 'cancel' }`, apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:308), so the behaviour is correct today — but if someone ever wires Cancel to `runAcknowledge`, this test still passes.

**Suggested fix:** Pull the Cancel button out of `alertSpy.mock.calls[0][2]` and invoke its `onPress` (or assert it has none) before asserting nothing was sent.

---

## [minor] Home's queue test fixture declares an alert status the server never sends

**Where:** `apps/mobile/tests/render/v2/home-navigator.render.test.tsx:47 and :108 (commit d1b4cb46; unchanged at HEAD)`

**Owner sees:** Nothing visible yet. It matters because the next person to copy this fixture with a non-zero count will be writing a test against a bucket the app is right to ignore, and will then "fix" Home to read a status that does not exist.

The default `getAlertAggregate` stub — the one every test in the file inherits, and the one restored in `afterEach` — returns `byStatus: [{ status: 'open', count: 0 }]`. The captured vocabulary for this tenant is `new | ack | closed`; there is no `open` bucket, and the file's own alert-row fixtures on the very next lines get it right (`status: 'new'` at :89, `status: 'closed'` at :99). The same string is in `authControllerHarness.ts:124`. It is harmless today only because the count is 0.

**Suggested fix:** Use `[{ status: 'new', count: 0 }]` so the default fixture matches the captured wire vocabulary.

---

## [minor] The "renews the session behind the scenes" test only checks that Home is still on screen, never that a renewal happened

**Where:** `apps/mobile/tests/render/v2/auth-controller.render.test.tsx:337-346 (commit d1b4cb46; unchanged at HEAD)`

**Owner sees:** Nothing wrong on screen. It means the check behind "the owner never finds out the session lapsed" cannot distinguish a genuine renewal from the app happening to survive one refused request.

The body mocks `getCameras` to return a 401 once and then asserts `view.findByRole('header', { name: HOME_HEADER_NAME })` and `queryByText('Welcome back')` is null. It does discriminate a failed renewal (RedesignV2App.tsx:315-327 falls through to `requestReauth()` and the Password screen), so it is not vacuous — but it never asserts `environment.api.refreshSession` was called, nor that the stored access token changed. Together with the stub in finding 3 (which returned the refused token unchanged at this commit), the test passed on a renewal that produced nothing new.

**Suggested fix:** Add `expect(environment.api.refreshSession).toHaveBeenCalledTimes(1)` and assert the stored `accessToken` is the renewed one, the way the sibling test at :471 now does at HEAD.

---

## [minor] The protected recording plays with light-grey bars instead of black, and on the v1 path always will

**Where:** `apps/mobile/src/native/media/NativeRecordingVideoSurface.tsx:151`

**Owner sees:** A portrait or non-16:9 recording plays inside pale grey bars instead of black, which makes the footage look washed out and the player look unfinished.

`playerFrame` and `video` were `backgroundColor: '#000000'`; they are now `theme.color.bg`, which is `#F3F5F9` in the light palette (tokens.ts). The component is still rendered by the legacy native/NativeApp.tsx, which never mounts a ThemeProvider - useTheme() (theme.ts) falls back to `createContext(buildTheme(DEFAULT_SCHEME))` with DEFAULT_SCHEME = 'light'. So on the v1 path the letterbox is permanently light grey; on v2 it is light grey unless dark mode is on.

**Suggested fix:** Keep #000000 (or add a dedicated videoLetterbox token) for playerFrame and video - the area behind video is not a themed surface.

---

## [minor] The Plates test that was supposed to prove the scope line renders now proves nothing

**Where:** `apps/mobile/tests/render/v2/plates-list.render.test.tsx:64`

**Owner sees:** No user impact. It means the guarantee that this screen never prints a site slug in that slot is no longer held by any test, so a future change could reintroduce it and the suite would stay green.

`LnprListScreen` no longer renders `scopeLabel` (the prop is still destructured at LnprListScreen.tsx:116 and simply unused). The test at plates-list.render.test.tsx:64 — `expect(view.getByText('All sites')).toBeTruthy();`, commented "The design's subtitle slot, in words - never a tenant slug or a site id" — still passes, but only because `wrap` mounts a `ScopeProvider` whose default is `ALL_SITES` and TopBar's `ScopeSelector` prints "All sites" itself (ScopeSelector.tsx:31). It would pass with `scopeLabel` deleted from the component's props entirely. The two sibling tests that pass `scopeLabel="Skyline Towers"` (:72, :88) now exercise a prop that does nothing at all.

**Suggested fix:** Either delete the `scopeLabel` prop from LnprListScreen and its three test call sites, or change the assertion to read the ScopeSelector button by role so it is testing the control that actually carries the text.

---

## [minor] The test that guards "never print a second dash next to the camera total" no longer detects that regression

**Where:** `apps/mobile/tests/render/v2/business-overview.render.test.tsx:105-123`

**Owner sees:** No impact today — the screen is correct. But the guard that stops "Cameras online — of —" from shipping is gone, so that regression would pass CI.

The assertion `expect(view.queryByText(/online$/)).toBeNull()` was replaced by `expect(view.getAllByText('—').length).toBe(1)`, with a comment claiming "A second dash next to it would mean the caption rendered anyway ('of —')". It would not. `camerasOnlineCaption` (BusinessOverviewScreen.tsx:49-52) returns the single string `` `of ${model.camerasTotal}` `` — if it regressed to emitting a caption for a null total, the rendered node's text would be "of —", and `getAllByText('—')` matches whole strings, so the count would still be 1 and the test would stay green. The old assertion was genuinely broken (it also matched the two site cards' "12 of 14 cameras online"), but the replacement guards nothing the test's own name claims.

**Suggested fix:** Assert the caption's absence directly: `expect(view.queryByText(/^of /)).toBeNull()` alongside the existing single-dash check.

---
