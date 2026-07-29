# auth — 26 findings (pre-verification)

## [blocker] The tenant slug is still the business name on all three sign-in screens, so the owner's first three screens read "kgf-studio"

**Where:** `apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:205`

**Owner sees:** Signing in, the owner types their email and gets a card reading "kgf-studio" with a "K" avatar. The password screen is titled "kgf-studio". Every time they come back to the phone, the lock screen greets them with "kgf-studio" in the biggest type on the page. The commit removed that string from Home and the More hub and left it on the three screens the owner sees most often.

This commit added `humanWorkspaceLabel` (useAuthController.ts:58-62) precisely because discovery sends the tenant id as the label, and applied it in exactly one place: the `workspaces` state (useAuthController.ts:272-274 and :309-313). The value the auth screens actually render travels a different path and is never filtered. `discover` returns the unfiltered list — `return { ...result, data: { tenants } };` (useAuthController.ts:275) — AccountDiscoveryScreen renders `{tenant.displayLabel}` (:205) and `<Avatar name={tenant.displayLabel} />` (:194), then passes `tenantLabel: tenant.displayLabel` into `onSelectTenant` (:180), which `selectAccount` stores verbatim as `SelectedAccount.tenantLabel` (useAuthController.ts:465-481, no filter). AuthNavigator then feeds that stored label to `PasswordLoginScreen tenantLabel=` (AuthNavigator.tsx:37 → PasswordLoginScreen.tsx:73,84) and to `FingerprintUnlockScreen workspaceName=` (AuthNavigator.tsx:81 → FingerprintUnlockScreen.tsx:192,202), where it is the largest text on the screen. The commit also added a `displayName` prop and a `SelectedAccount.displayName` field to demote the workspace to a supporting line — but nothing ever populates either: `selectAccount` is only ever called with `{tenantId, tenantLabel, email}` (useAuthController.ts:465-470, AuthNavigator.tsx:24-28), and AuthNavigator.tsx:79-85 never passes `displayName`. So `displayName ?? workspaceName` is always `workspaceName`. This is not speculation about the wire: services/api-gateway/src/api/mobile/mobile-auth.service.ts:83-86 maps `displayLabel: candidate.displayName`, and mobile-auth.service.spec.ts:140-161 pins the production case — "the api-gateway pod is not given TENANT_DISCOVERY_CONFIG_JSON" — asserting `displayLabel === tenantId`.

**Suggested fix:** Filter at the boundary, not at one consumer: run `humanWorkspaceLabel` inside `discover` before the list leaves the controller (and inside `createSelectedAccount`), so `tenantLabel` can never hold the slug. Screens then fall back to their existing no-name behaviour — the password screen leads with the email, the unlock screen greets no one.

---

## [blocker] A screen-reader owner cannot reach anything inside the site picker, the account sheet, or the business switcher — all three read as one button called "Close"

**Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:129-132 (also RedesignV2App.tsx:139-142 and auth/WorkspaceSwitcherSheet.tsx:96-99)`

**Owner sees:** An owner using TalkBack or VoiceOver opens the site switcher and hears one thing: "Close scope selection, button". There is no way to hear or choose a site. Same for the account sheet — they cannot hear who is signed in, cannot switch business, and cannot sign out. The only thing the gesture does is shut the sheet again.

In all three sheets the dimmed backdrop is a `<Pressable accessibilityLabel="Close scope selection" style={{flex:1 …}}>` that WRAPS the sheet body, rather than sitting beside it. React Native 0.81.5's Pressable defaults `accessible: accessible !== false` (verified in node_modules/react-native/Libraries/Components/Pressable/Pressable.js:245), and an accessible view groups its whole subtree into a single accessibility element carrying the parent's label. So the site rows in ScopeSelector, the "Switch business" rows and the two-step Sign out in AccountSheet, and every row of WorkspaceSwitcherSheet are all swallowed into one node announced as "Close scope selection" / "Close account" / "Close account switcher". The repo already has the correct shape in two other sheets: alerts/components/AlertFilterSheet.tsx:132-137 and live/components/LiveFilterSheet.tsx:75-80 both render the scrim as a SIBLING `<Pressable style={{flex:1}}/>` above the sheet View, so their contents stay individually focusable.

**Suggested fix:** Move the scrim out from around the content, exactly as AlertFilterSheet already does: render `<Pressable accessibilityLabel="Close …" style={{flex:1, backgroundColor: scrim}}/>` as a sibling followed by the sheet `<View>`, instead of nesting the sheet inside the scrim Pressable. Drop the inner tap-swallowing Pressable at the same time — with the scrim no longer wrapping it there is nothing to swallow.

---

## [major] New session-renewal and reauth logic shipped with zero test coverage

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:338-1358`

**Owner sees:** The bug this commit fixes (screens dying about 15 minutes after sign-in, fingerprint unlock reviving an already-dead session) is real and the fix looks right by reading, but nothing in the repo would catch a future regression: a change that flips the offline-vs-rejected branching could start signing the owner out on a bad Wi-Fi signal instead of only on a real token refusal, or the promise Settings waits on before it will let the owner turn off fingerprint unlock could silently stop resolving. All of the gates recorded as green in context/CURRENT_TASK.md still pass, because none of them exercise this code.

This commit adds and rewrites significant session logic: refreshSession, revalidateSession (an offline-vs-rejected split that decides whether the owner is signed out), sameSession (identity dedup on published session state), a rewritten requestReauth that now returns a promise resolved later by settleReauth (Settings depends on this to gate turning fingerprint unlock off), switchWorkspace, and new push registration wiring in apps/mobile/src/redesign-v2/push/registerDeviceForPush.ts (82 new lines). The commit changes zero test files (git show 631b911c stat lists 9 files, none test or spec). The one auth test file that exists, apps/mobile/src/redesign-v2/auth/authFlow.contract.test.mjs, was read in full and only exercises the pure resolveLaunchDestination routing function, asserting nothing about any of the above. A repo-wide grep for refreshSession, revalidateSession, switchWorkspace, sameSession, requestReauth and registerDeviceForPush across every test and spec file in redesign-v2 returns nothing.

**Suggested fix:** Add a contract test for useAuthController covering refreshSession dedup via sameSession, revalidateSession offline-vs-rejected branching, and the requestReauth and settleReauth pending-promise contract Settings relies on.

---

## [major] The "Try again" link after a failed lookup is an 18px tap target where every other link in this commit is 44px

**Where:** `apps/mobile/src/redesign-v2/AccountDiscoveryScreen.tsx:133`

**Owner sees:** The one person this control exists for — someone on a weak connection whose lookup just failed — has to hit a target less than half the minimum size to retry. An older user or anyone with unsteady hands misses it, assumes nothing is there, and goes back to retyping an email address that was never wrong.

`<Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={discover}>` has no `minHeight`, no `hitSlop` and no padding. Its only child is a `Text` at `theme.fontSize.label` = 13 (tokens.ts:16), so the pressable is about 18dp tall against `theme.touch.minimum` = 44 (tokens.ts:14). The same commit gets this right everywhere else: FingerprintUnlockScreen.tsx:61-66 (`hitSlop={12}` + `minHeight: theme.touch.minimum`), PasswordLoginScreen.tsx:127-131, the tenant rows at AccountDiscoveryScreen.tsx:188, and TextField.tsx:73.

**Suggested fix:** Reuse the same shape as the other links: `hitSlop={12}` and `style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}`.

---

## [major] The unlock screen's logo and the top of the person's name now sit under the status bar and camera cutout

**Where:** `apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:164`

**Owner sees:** On a phone with a camera cutout, the owner returning to the app sees the Veyviz mark clipped by the status bar clock, and on a tall system font the top of their own name goes with it. "Switch account" at the bottom competes with the home-swipe gesture.

The parent version laid this screen out as `{ flex: 1, justifyContent: 'center', padding: theme.spacing.md }` — vertically centred, so nothing touched the top edge. This commit replaces that with a `ScrollView` whose content container is `{ flexGrow: 1, paddingTop: theme.spacing.xl }` (lines 164-171), putting the 40dp logo (line 175, `LOGO_SIZE = 40`) 32dp from the physical top of the window. No safe-area inset is applied and the root `KeyboardAvoidingView` (line 160) is plain `flex: 1`. With `expo ~54.0.35` / `react-native 0.81.5` Android edge-to-edge is always on, and the top inset on a punch-hole or notched device commonly exceeds 32dp. `paddingBottom: theme.spacing.lg` (24dp) has the mirror problem at the bottom, where the "Your fingerprint stays on this device" caption and the lower half of the "Switch account" link land in the gesture strip.

**Suggested fix:** Add the top and bottom window insets to the content container's padding rather than using fixed spacing tokens against the screen edge.

---

## [major] One dropped renewal is never retried, so the session dies exactly the way this commit set out to prevent

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:445-453`

**Owner sees:** A single momentary network blip at the wrong second and the login quietly stops renewing. Fifteen minutes later every screen fails at once and the owner is asked for their password — the precise symptom the commit message says it fixes.

The renewal effect schedules a single `setTimeout` and its only reschedule trigger is a change to `session`: `}, [now, refreshSession, session]);`. When `refreshSession()` fails it returns `false` and — by design of the new `setSession` guard at line 164 — publishes no state change. So the effect does not re-run, `clearTimeout` fires on nothing, and no further renewal is ever attempted for the life of that session. A phone in a lift, on a weak signal, or on a tunnel gap at the one moment the timer fires (60s before expiry) permanently forfeits renewal. The only remaining recovery is the 401 handler in RedesignV2App.tsx:315, and that only runs for the four bootstrap requests on a session/revision change — not for the ordinary per-screen requests the owner is actually making.

**Suggested fix:** On a `false` return, schedule a short retry (a ref-held backoff counter, or a `retryTick` state the effect also depends on) rather than leaving the session with no timer at all.

---

## [major] A phone whose clock is ahead of the server renews its login every five seconds, forever

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:448-451`

**Owner sees:** On a handset with a wrong date/time — which owners do set by hand — the app flashes back to a loading skeleton every five seconds and hammers the sign-in server. It is unusable and looks like a crash loop.

`Math.max(MIN_REFRESH_DELAY_MS, expiresAt - REFRESH_LEAD_MS - now())`. The 5-second floor does not break a loop, it only paces it. If the phone's clock runs ahead of the server by more than a token lifetime, every freshly-issued session already looks expired, so the delay is always clamped to 5000ms. Each fire produces a new access token, `sameSession` is false, `session` state changes, the effect re-runs, and another 5-second timer is armed. Combined with finding 1 the app also re-issues `me`/`listSites`/`getCameras`/`listZones` and re-renders the skeleton on the same 5-second cadence. The comment above `MIN_REFRESH_DELAY_MS` claims it prevents 'a tight loop'; it converts an unbounded loop into a 5-second one.

**Suggested fix:** Stop renewing on the same expiry twice: keep a ref of the last `expiresAt` a timer already fired for, and if the renewal returns a session that is no further out, stop and surface a re-auth rather than rescheduling.

---

## [major] After the session is refused mid-use, the fingerprint keeps a dead login sealed inside it, so the next unlock still demands the password

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:367-386 (against :541)`

**Owner sees:** The owner's session expires while they are using the app, they type their password and carry on. The next morning the fingerprint appears to work and then asks for the password anyway — one wasted gesture and one extra password every time this happens.

`completePasswordFallback` re-seals the fresh session into the protected key only when `protectedSessionStale.current` is true (line 541: `if (!protectedSessionStale.current) { setDestination({ route: 'Tabs' }); return true; }`). That flag is set in exactly one place — the `unlock` rejection branch at line 602. `requestReauth` never sets it, even though every one of its automatic callers reaches it _because the server refused the session_: RedesignV2App.tsx:326 after a 401, and useAuthController.ts:429 after `revalidateSession` returned `rejected`. So the owner signs in with their password, gets back into the app, and the keystore is still holding the token the server just rejected. The next fingerprint unlock reads that dead session, `revalidateSession` rejects it, and they are pushed to the password screen again.

**Suggested fix:** Set `protectedSessionStale.current = true` in `requestReauth` before returning the pending promise, so the newly-minted session gets re-sealed on the way back in.

---

## [major] Signing out can leave the phone still on the account's notification list

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:623-628`

**Owner sees:** Once push is switched on, a phone that has been signed out can keep receiving that business's alert notifications — including a handed-over or resold handset.

The comment says 'Take the handset off the notification list before the session goes', but the code does not await it: `if (current) void unregisterDeviceForPush(pushPorts, current);` is fired and then `runtime.sessions.logoutCurrentSession()` starts immediately on the next line, inside `Promise.allSettled`. The two requests race on the same access token. `logoutCurrentSession` revokes the session server-side; if that lands first, the unregister call comes back 401 and is swallowed by the empty `catch` in registerDeviceForPush.ts:79. Latent today because `pushRegistrationEnabled()` (registerDeviceForPush.ts:36) is false without EXPO_PUBLIC_MOBILE_PUSH_ENABLED, so it will only start biting on the day push credentials land — the exact day nobody will be looking at this code.

**Suggested fix:** Await the unregister before revoking, or move `logoutCurrentSession()` to run after it: `if (current) await unregisterDeviceForPush(pushPorts, current);`.

---

## [major] The sign-in and lock screens still print the tenant slug as the business name

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:275 (with AccountDiscoveryScreen.tsx:205 and AuthNavigator.tsx:82)`

**Owner sees:** Signing in, the owner picks their business from a list that says 'kgf-studio', then types their password under a heading that says 'kgf-studio', and every fingerprint unlock afterwards greets them with 'kgf-studio'. That is the internal key the product rule forbids showing.

`humanWorkspaceLabel` (line 54) correctly refuses a `displayLabel` that is just the tenant id, but it is applied only to the `workspaces` state fed to Home and the account sheet. The value returned to the caller is deliberately unfiltered: `return { ...result, data: { tenants } };` (line 275). AccountDiscoveryScreen.tsx:205 renders `{tenant.displayLabel}` straight from that list, AuthNavigator.tsx passes the chosen one through `selectAccount` into `tenantLabel`, and PasswordLoginScreen and FingerprintUnlockScreen (`workspaceName={account.tenantLabel}`, AuthNavigator.tsx:82) then draw it as the largest text on the screen. For the live tenant the commit itself names in the comment — kgf-studio — that is the slug. Relatedly, the `displayName` field added to `SelectedAccount` (authAccount.ts:13) and the `displayName` prop added to FingerprintUnlockScreen are never written and never passed by any caller in this commit, so the person's real name never replaces the slug either.

**Suggested fix:** Apply `humanWorkspaceLabel` to the picker list too and fall back to the email or a neutral heading when it returns null; and actually store/pass `displayName` from the `me` response so the lock screen has a person to greet.

---

## [major] Tapping "Switch" on the More hub opens a business chooser with nothing in it

**Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:106`

**Owner sees:** On the More tab the owner sees their account card with a blue "Switch" on it, taps it, and gets a panel headed "Switch tenant" listing zero businesses — including the one they are currently in. If they had a second business it would be missing from the list entirely, with no way to reach it short of signing out.

`setWorkspaces` is now filtered to labelled tenants only — `tenants.filter((tenant) => humanWorkspaceLabel(tenant.tenantId, tenant.displayLabel))` (useAuthController.ts:272-274) and the launch path `storedAccount && storedLabel ? [...] : []` (useAuthController.ts:309-313). Against the production gateway (displayLabel === tenantId, pinned by mobile-auth.service.spec.ts:159-161) that filter empties the list. `services.workspaces` flows to MoreHubScreen.tsx:202 → WorkspaceSwitcherSheet, which maps it at :106-140 with no empty branch and no fallback, so the sheet renders its heading "Switch tenant" (:99), the line "Each business is a separate tenant with its own login." (:101-103), and then nothing — not even the business the owner is signed into, whose check-circle marker at :131-138 now has no row to sit on. The new top-bar AccountSheet guards for this (`others.length > 0`, RedesignV2App.tsx:190); the older sheet was not touched. A second real business would be equally invisible and therefore unreachable.

**Suggested fix:** Keep every reachable workspace in `workspaces` and carry the human label as a separate nullable field, so a business with no name still has a row (rendered as "Your business" or the email) instead of vanishing. At minimum, give WorkspaceSwitcherSheet an empty-state line rather than a silent blank list.

---

## [major] One failed renewal is the last one — the phone never tries again, and fifteen minutes later every screen fails exactly as before

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:445`

**Owner sees:** If the phone is on a bad connection for the few seconds when the renewal falls due — a lift, a tunnel, a Wi-Fi handover — the app quietly gives up. A minute later the login dies and Home, Alerts, Live and Plates all say the session ended, which is the exact failure this commit says it fixed. Worse, the owner is in the app watching it happen, and Home and Alerts have no button to sign back in.

The renewal timer is `useEffect(... setTimeout(() => void refreshSession(), ...), [now, refreshSession, session])` (:445-453). It re-arms only when `session` changes identity. `refreshSession` on failure returns `false` and changes no state: `const result = await runtime.sessions.refreshStoredSession(); if (!result.ok) return false;` (:208-209), and `catch { return false; }` (:217). `setSession` is additionally content-guarded (`if (sameSession(sessionRef.current, next)) return;`, :158-163), so nothing publishes. There is therefore exactly one renewal attempt per session for the lifetime of that session. A retryable failure is the common case the runtime itself expects — `localSessionError('MOBILE_UPSTREAM_UNAVAILABLE', ..., true)` (mobileSessionRuntime.ts:190-194) leaves the stored session intact and simply reports failure. Nothing anywhere schedules a second try: the only other caller of `refreshSession` is RedesignV2App.tsx:322, inside an effect that re-runs only when `session` or `revision` changes.

**Suggested fix:** On a failed renewal, schedule one retry (a short backoff, capped) instead of returning silently — e.g. keep a `retryAt` state the timer effect depends on, so the effect re-arms. The refresh token stays valid for hours; giving up after one attempt throws that away.

---

## [major] Two overlapping resume checks make the app tell the owner they were refused, and demand a password, when nothing was wrong

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:242`

**Owner sees:** The owner picks the phone up, the app flickers, and instead of their alerts they get the lock screen asking for their password. Nothing was actually wrong with their login — the app raced itself and read its own bookkeeping as "the server refused you".

`revalidateSession` infers refusal from a null session: `return result.session ? { status: 'offline' } : { status: 'rejected' };` (:242), and the foreground handler turns 'rejected' into `void requestReauth()` (:429). But the runtime returns `session: null` for a case that is not a refusal at all: `if (epoch !== this.stateEpoch) { return { status: 'error', session: null, error: contextChangedError().error }; }` (mobileSessionRuntime.ts:319-320) — and `contextChangedError()` is explicitly `retryable: true` (mobileSessionRuntime.ts:599-605). Every `revalidateSession` call bumps that epoch as its very first act (`await runtime.sessions.saveSession(candidate)`, :237; `saveSession` does `this.stateEpoch += 1`, mobileSessionRuntime.ts:75). So if two 'active' events overlap — which AppState routinely produces (notification shade, a system permission dialog, iOS inactive→active→inactive→active) — the first check's in-flight `me()` returns to a bumped epoch, reports session:null, is classified 'rejected', and calls `requestReauth`, which clears the session (`await runtime.sessions.clearLocalState(); setSession(null);`, :375-376) and routes to the password screen.

**Suggested fix:** Do not infer refusal from a null session. Classify on the error: treat `error.retryable === true` or code `MOBILE_SESSION_CONTEXT_CHANGED` as 'offline'/'ignore', and reserve 'rejected' for 401/403 and the explicit expiry codes. Also drop the redundant `saveSession` at :237 when the candidate is already the stored session — it is what creates the race.

---

## [major] The new sign-out confirmation in the workspace sheet appears silently, and is the one part of the sheet that cannot scroll

**Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:262-300 (sheet cap at :110)`

**Owner sees:** A blind owner taps "Sign out", hears nothing, and has no way to know a confirmation is now waiting. On a small phone with the text size turned up, the "Yes, sign out" and "Stay signed in" buttons can end up below the bottom of the sheet with no way to scroll to them — the owner is stuck in a confirmation they can neither answer nor see, and has to tap the dimmed area to escape.

Tapping "Sign out" flips `confirmingSignOut` and swaps the button for a paragraph plus "Yes, sign out" / "Stay signed in" in place. Nothing carries `accessibilityLiveRegion`, nothing moves accessibility focus, and the button that was focused unmounts — so a screen reader gets no announcement that a question was asked. The very same destructive action in this commit's other call site uses `Alert.alert` (AuthNavigator.tsx:37-50), which the platform announces. Second mechanism: the sheet is capped at `maxHeight: '70%'` and only the workspace `ScrollView` has `flexShrink: 1`. The handle, heading, subtitle, "Add another account", the confirmation paragraph and both confirmation buttons are all fixed height. Once the list has shrunk to nothing, further growth has nowhere to go, and the confirmation buttons are the last children in the column.

**Suggested fix:** Use the same `Alert.alert` the lock screen path already uses, or wrap the whole sheet body (not just the workspace list) in the ScrollView so every control stays reachable, and put `accessibilityLiveRegion="polite"` on the confirmation text.

---

## [major] Two businesses the server has not named both read "Your business" in the sign-in list, and the one you are actually in can be missing from the switcher entirely

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:280-282 and 289-293`

**Owner sees:** Signing in with a login that reaches two unnamed businesses shows two identical "Your business" rows and no way to tell which is which — a coin flip, and the wrong pick means signing out and back in. Later, opening "Switch business" from More, the owner sees a list where nothing is marked as the one they are currently in.

`discover` now applies two different label policies to the same list. The returned data maps every workspace whose only label is its own identifier to a shared constant:

displayLabel: humanWorkspaceLabel(tenant.tenantId, tenant.displayLabel) ?? UNNAMED_WORKSPACE

while `setWorkspaces` on the line above keeps only the ones that survive `humanWorkspaceLabel` (i.e. drops the unnamed ones). The constant's own comment at line 64-69 says "a switcher offering two rows both reading 'Your business' would be worse than one offering none" — but that is precisely what the returned list produces: AccountDiscoveryScreen renders `tenant.displayLabel` verbatim (line 205) with an `Avatar name={tenant.displayLabel}` (line 194) and `key={tenant.tenantId}`, so two unnamed workspaces become two rows with identical text and identical avatar initials. The mismatch bites the other way in the switcher: `workspaces` excludes unnamed workspaces, so if the signed-in workspace is one of them, `WorkspaceSwitcherSheet`'s `workspace.tenantId === activeTenantId` (line 158) is false for every row — no row gets the tick, the filled border or the "Current workspace" label.

**Suggested fix:** Pick one policy for the whole list. Either feed the switcher the same stand-in labels the discovery list gets, or leave both unnamed and disambiguate rows by something human the server does send.

---

## [major] A business whose name the server sends blank disappears from the sign-in list altogether — there is no way to sign into it

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:272-274`

**Owner sees:** An owner with two businesses is told "1 business found for this login" and has no route into the second one from the phone at all — and no message saying why.

Pre-existing line, but it is the line this commit rewrote around and it defeats the fallback added three lines below it:

const tenants = result.data.tenants.filter(
(tenant) => tenant.tenantId.trim() && tenant.displayLabel.trim(),
);

A blank `displayLabel` removes the workspace from `tenants` before the new `UNNAMED_WORKSPACE` map ever sees it, so the stand-in only rescues workspaces whose label equals their identifier, not the ones with no label at all. Dropping on empty `tenantId` is correct — there is nothing to sign into. Dropping on empty `displayLabel` throws away a workspace that is perfectly signable, on the strength of a cosmetic field. The screen then prints a count off the filtered array (AccountDiscoveryScreen.tsx:170, "N businesses found for this login"), so the number agrees with the short list and nothing hints anything was removed.

**Suggested fix:** Filter on `tenantId` only, and let the same `UNNAMED_WORKSPACE` stand-in cover the blank label.

---

## [major] Tapping "Switch business" can open a sheet that lists no businesses at all

**Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:159-226 (list source: apps/mobile/src/redesign-v2/auth/useAuthController.ts:279-281, 335-340)`

**Owner sees:** On a tenant whose server sends the id as the business name, the owner taps their account card, the sheet slides up saying "Switch tenant / Each business is a separate tenant with its own login", and underneath it there is nothing. It reads as "you belong to no business" on a phone that is signed in and showing that business's cameras.

`humanWorkspaceLabel` (useAuthController.ts:58-62) returns null when the discovery label equals the tenant id — its own comment names the real case: "When it carries the tenant's own identifier instead - 'kgf-studio'". `setWorkspaces(tenants.filter((tenant) => humanWorkspaceLabel(...)))` at line 279 then drops those rows entirely, and the restore path at 335-340 does the same. `RedesignV2App.tsx:419` puts that list on `services.workspaces`, and `MoreHubScreen.tsx:218` hands it straight to this sheet, whose body is `{workspaces.map((workspace) => {...})}` (line 164) with no empty branch. The same commit adds a `'Your business'` stand-in for the sign-in picker (useAuthController.ts:69, 292) and deliberately withholds it here. The rewritten sheet also grew a heading, a subtitle, a drag handle, an "Add another account" button and a two-step sign-out — every part except the list itself.

**Suggested fix:** Render one row for the active workspace using the same `'Your business'` stand-in the sign-in picker already uses, or show an explicit line ("Only this business is signed in on this phone") instead of an empty column.

---

## [minor] A failed sign-in lookup is announced to nobody — the error and the new "Try again" button are silent for a screen-reader user

**Where:** `apps/mobile/src/redesign-v2/AccountDiscoveryScreen.tsx:118`

**Owner sees:** A screen-reader user taps Continue on a shaky connection, the keyboard closes, and nothing is spoken. They have no idea the lookup failed or that a "Try again" button just appeared under the field. A sighted user gets the network error pinned under their email address and starts editing an address that was correct.

`discover()` calls `Keyboard.dismiss()` (line 48) and on failure sets `error`, which is rendered two ways: as red helper text inside `TextField` (line 120 → TextField.tsx:84-94) and as the newly added "Try again" Pressable (line 132). Neither is announced. `TextField` has no `accessibilityLiveRegion`, no `accessibilityErrorMessage`, and the `TextInput`'s `accessibilityLabel` is only the field label (TextField.tsx:53). Focus is left wherever the tap landed, and both new elements appear silently. A second problem sits on top of it: a transport failure message is now piped into the _field's_ error slot, so a network problem is presented as though the email address were at fault.

**Suggested fix:** Give the error text `accessibilityLiveRegion="polite"` in `TextField`, and render transport failures as a screen-level message with the retry, not as the email field's validation error.

---

## [minor] The renewal timer writes the login back into the storage the fingerprint lock deliberately emptied

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:207 (with :393)`

**Owner sees:** Not visible on screen. It weakens the promise the fingerprint lock makes: while the app is locked, the login is once again sitting in storage that no gesture protects.

On background, the app clears the plain session store when fingerprint unlock is on: `if (biometricEnabledRef.current) void runtime.sessions.clearLocalState();` (line 393). The renewal timer keeps running while the app is backgrounded, and `refreshSession` starts with `await runtime.sessions.saveSession(current);` (line 207) — putting the access and refresh tokens straight back into the unprotected store, then persisting the renewed pair there too. From that moment until the next cold launch (which clears it again at line 341) the session sits outside the keystore key that the fingerprint gesture is supposed to guard.

**Suggested fix:** Skip or defer the renewal while the app is backgrounded and biometric unlock is on — track the last AppState status in a ref and have the timer bail out on it.

---

## [minor] A push registration that fails is never retried for that sign-in

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:458-463`

**Owner sees:** Once push is live, a phone that happened to have no signal at the moment of sign-in silently never receives alert notifications, with nothing on screen suggesting anything is wrong.

`registeredSessionId.current = sessionId;` is written on line 461, before the fire-and-forget `registerDeviceForPush(...)` on line 462, and `registerDeviceForPush` swallows every failure (registerDeviceForPush.ts:65). Because the guard on line 460 is keyed on `sessionId` and a token renewal keeps the same session id, a registration that failed — no network at sign-in, the notification permission dialog still open, a gateway hiccup — is never attempted again for the whole life of that login. The owner would have to sign out and back in.

**Suggested fix:** Only record `registeredSessionId.current = sessionId` after the call resolves successfully; have `registerDeviceForPush` return a boolean instead of `void`.

---

## [minor] A hiccup from the account endpoint on resume is read as "the server refused you" and costs a password

**Where:** `apps/mobile/src/redesign-v2/auth/useAuthController.ts:238`

**Owner sees:** A gateway route blip or a malformed response on the account check turns into "sign in again" the moment the owner picks their phone up, rather than the honest "we could not reach the server" the same code path shows for a flat network.

`revalidateSession` now runs on every foreground (:409-429) and maps any null-session error to 'rejected' (:242) → `requestReauth` (:429). The runtime nulls the session whenever `refreshFailureRequiresSignOut(access.error)` is true (mobileSessionRuntime.ts:325-333), and that predicate's first clause is `!error.retryable` (mobileSessionRuntime.ts:561-575). `retryable` is only set for 429 and 5xx (mobileApiClient.ts:312, :348-350). So a 404 or 400 from `/me`, or a body the client cannot parse (`MOBILE_INVALID_RESPONSE`, retryable:false, mobileApiClient.ts:264-275), is classified as an outright refusal and the local session is cleared. Before this commit nothing revalidated on resume, so this classification never faced the owner; the commit's own comment at :227-229 states the intended contract — "Only a server that actually refused the session justifies asking for a password" — and the code does not implement it.

**Suggested fix:** Reserve the sign-out classification for 401/403 and the explicit expiry/revocation codes; treat everything else, including non-retryable transport and parse failures, as offline.

---

## [minor] The sign-in screen now prints whatever error text the server or the network hands back

**Where:** `apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:60`

**Owner sees:** On a bad connection or a server hiccup, the first screen of the app can show the owner a raw technical string — a Java exception line or the word "Request failed." — instead of plain words telling them whether the address was wrong or the phone could not reach us.

`setError(result.error.message)` replaced the fixed `DISCOVERY_FAILURE` string. `message` is not curated: `normalizeError` takes it straight from the response body (`readErrorMessage`: `error.message` ?? `message` ?? `detail` ?? `title`, mobileApiClient.ts:318-328) and falls back to the bare string 'Request failed.' (:310); a transport failure yields the raw JS error text (`error instanceof Error && error.message.trim() ? error.message : 'Network request failed.'`, :336-346), which on Android includes TLS/DNS exception strings. Discovery is the one unauthenticated endpoint, so its error body is whatever the gateway or an intermediary proxy emits.

**Suggested fix:** Branch on `result.error.retryable`/status instead of printing the payload: retryable or transport → "We could not reach the server. Check your connection and try again."; 404/empty → the existing DISCOVERY_FAILURE. Keep the new "Try again" link either way.

---

## [minor] The account sheet still calls a business a "tenant" in both its heading and its explanation

**Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:142 and :154`

**Owner sees:** A shop owner opening the account switcher is asked to "Switch tenant" and told their business is a "tenant". It is the app's own internal word for a customer account, and it is the first heading they read on that panel.

The commit message states that "tenant" is now "business" everywhere, and useAuthController.ts:64-68 does replace an identifier-only label with "Your business". But this sheet's own heading still reads `Switch tenant` (:142) and its subtitle still reads `Each business is a separate tenant with its own login.` (:154) — the latter defines a plain word in terms of the jargon word.

**Suggested fix:** "Switch business" and "Each business signs in separately."

---

## [minor] The account switcher still says "Switch tenant", the internal word the commit message says was replaced everywhere

**Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:142 and 154`

**Owner sees:** The owner taps "Switch business" on the More hub and lands on a sheet headed "Switch tenant" — a word from the server's vocabulary, not theirs, on the one screen that is supposed to explain what a business is.

The commit subject states '"tenant" is now "business" everywhere'. The sheet's heading is still `Switch tenant` (line 142) and its supporting line is still `Each business is a separate tenant with its own login.` (line 154). The diff for this file confirms both strings were re-emitted unchanged — the hunk shows them removed and re-added at new positions, not edited. Everything the audit calls the "found businesses" language elsewhere in the flow does say business, so the two vocabularies now sit one tap apart.

**Suggested fix:** "Switch business" and "Each business has its own login."

---

## [minor] The commit message reports three changes that are not in the commit

**Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:142,154`

**Owner sees:** Whoever reads the handoff ticks off four fixes that were not made and stops looking for them. The jargon and the two unchanged screens go to on-device testing unexamined.

The message states '"tenant" is now "business" everywhere'. The rewritten sheet still reads `Switch tenant` (line 142) and `Each business is a separate tenant with its own login.` (line 154) — the word survives in the very file the commit rewrote. (The design does title this sheet "Switch tenant" — AUDIT-2026-07-28.md:840 — so the copy may well be right; the claim is what is wrong.) Two more: "the lock screen leads with the person instead of their email address" and "the found businesses list appears where the owner is looking" name `FingerprintUnlockScreen` and `AccountDiscoveryScreen`, and neither file is in the 33 the commit touched. "The password box no longer hides under the keyboard" is also already true at the parent — `PasswordLoginScreen.tsx:47-51` had `KeyboardAvoidingView` + `ScrollView` before this commit, which only changed two font sizes there.

**Suggested fix:** Trim the message to what the diff does, or make the copy change in `WorkspaceSwitcherSheet.tsx` if "business" was actually intended over the design's wording.

---

## [minor] The business switcher on the More tab calls a business a "tenant"

**Where:** `apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:142`

**Owner sees:** An owner who runs three businesses opens More, sees "Switch tenant", and has to work out from the names underneath that this is the list of their businesses. The word means nothing to them and does not match what the account sheet called it a moment earlier.

The sheet's heading is `Switch tenant` (line 142) and its supporting line is `Each business is a separate tenant with its own login.` (line 154). It is reachable from the More hub (MoreHubScreen.tsx:211). The other sheet that lists the same thing, AccountSheet in RedesignV2App.tsx, heads its list "Switch business". Two sheets the owner can reach within two taps use two different words for the same object, one of which is the system's internal word.

**Suggested fix:** "Switch business" and "Each business signs in separately.", matching AccountSheet.

---
