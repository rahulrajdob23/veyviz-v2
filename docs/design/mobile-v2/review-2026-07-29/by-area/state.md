# state — 16 findings (pre-verification)

## [blocker] A failed refresh on an empty list now shows a green "all clear" instead of the failure — the error is swallowed

**Where:** `apps/mobile/src/redesign-v2/state/resourceState.ts:76 (with apps/mobile/src/redesign-v2/state/useResource.ts:32-34)`

**Owner sees:** The owner's Alerts tab has been quiet (zero alerts). The phone drops off Wi-Fi, or the API returns a 500. The tab keeps showing a green tick and "No alerts right now — nothing needs reviewing for the places you can see." There is no "you're offline", no "could not load", nothing to press. Before this commit the same failure showed an error with a Try again button. A security app is now saying all-clear at the exact moment it cannot see anything.

`keepLastGood` holds the last good payload and marks it stale: `return statusForError(next.error) === 'error' ? { ...previous, stale: true } : next;` (useResource.ts:34). A dropped connection produces `requestFailed` with code `request_failed`, which `statusForError` maps to `'error'`, so the held result is returned. `resolveResourceState` then runs `if (input.isEmpty?.(data)) return { ...base, status: 'empty', data };` (resourceState.ts:76) — the empty branch comes BEFORE the truncation and stale branches and drops the `stale` flag entirely. It also never reaches the `isOffline` branch, because that only fires on `!input.result.ok`. Result: `ResourceBoundary` renders `<EmptyState icon="check" …/>` — the healthy-green check — with no stale banner, no offline notice and no retry. The three new contract tests cover partial+stale and stale, and none covers empty+stale, so the gate stays green.

**Suggested fix:** Move the empty check after the stale check, or carry the flag through it: `if (input.isEmpty?.(data)) return { ...base, status: 'empty', data, stale: Boolean(input.isStale) };` and have ResourceBoundary render the stale banner (or an offline/error state) above the empty panel rather than a bare all-clear. Add the empty+stale contract case.

---

## [major] 'Keep the list on a failed refresh' is untested at the only place it lives — the hook itself

**Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:31-41`

**Owner sees:** A screen whose loader isn't memoized correctly (or is re-created with new deps on every render) would defeat `previous.loader === loader`, silently reverting to 'always trust the newest failed result' — the owner's list would blank out on a network hiccup again, exactly the bug this commit says it fixed, with no test that would ever catch the regression.

`keepLastGood` and the loader-identity tracking (`previous?.loader === loader`) are the actual mechanism for the second half of the commit's title. There is no test file for `useResource.ts` (confirmed via `git ls-files`) — none existed before this commit and none was added. The commit instead adds tests for `resolveResourceState`'s new `stale` flag and the newly-exported `statusForError` classifier in `resourceState.contract.test.mjs` — real tests, but they only prove the _labelling_ function works, not that `useResource` actually retains the previous payload across a failed poll, or that its loader-identity check (`previous.loader === loader`) behaves correctly across the reload()/attempt-change path. The code comment even flags the load-bearing assumption this leaves unverified: '`loader` is the dependency; every call site already wraps it in useCallback with the correct inputs' — an assumption about ~9+ call sites that no test checks.

---

## [major] The site filter is restored from device storage and its name is painted straight into the top bar, so a renamed or removed site shows an out-of-date name and silently filters every screen to nothing

**Where:** `apps/mobile/src/redesign-v2/state/ScopeContext.tsx:52-64 and :90`

**Owner sees:** A site renamed last week in the web console still shows its old name at the top of Home, Live, Alerts and Plates on the phone, forever, because the name is remembered rather than looked up. If the site was deleted or access to it was withdrawn, the header names it anyway and every tab filters to it — the owner sees empty screens for a tenant that has data, with a site name in the header that is no longer offered in the picker.

`storedScope` reconstructs `{ kind: 'site', siteId, siteName }` from disk on mount and `setScopeState` applies it with no check against `useOptionalServices().sites` — the live, server-sourced list the picker itself renders (ScopeSelector.tsx uses `const { sites } = useServices()`). `scopeLabel` at line 90 then returns that persisted `scope.siteName` verbatim, and every loader keys on the persisted `siteId`. Validation is limited to `typeof … === 'string'`; a site that has been renamed, deleted, or moved out of the account's grants passes it unchanged. Nothing ever reconciles the two.

**Suggested fix:** Persist only `siteId`. On restore, resolve the name from `services.sites` by id; if the id is not in that list, fall back to ALL_SITES rather than restoring a filter that cannot be named.

---

## [major] Going offline no longer shows the offline screen — the owner keeps reading last hour's alert counts as if they were live

**Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:32-35 (with apps/mobile/src/redesign-v2/state/resourceState.ts:63-72)`

**Owner sees:** Owner walks into a basement or loses signal. Home still shows its big alert numbers, Live still lists cameras, Alerts still lists rows — all frozen at whatever they were before the signal dropped, with only a small caption above them. Nothing says "you are offline". They can act on a count that is hours old believing it is current.

`keepLastGood` converts a failed refetch back into a successful one when `statusForError(next.error) === 'error'`. A network failure produces `requestFailed(...)` (useResource.ts:14-23) with `code: 'request_failed'` and no HTTP status, which `statusForError` classifies as `'error'`. So once a screen has any previous `ok` payload, the held value becomes `{ ...previous, stale: true }` — an `ok: true` result. `resolveResourceState` only consults `input.isOffline` inside `if (!input.result.ok)` (resourceState.ts:63-66), so that branch is now unreachable for any resource that has loaded once. The app's own offline copy in ResourceBoundary.tsx:84-85 — "Showing nothing rather than something out of date" — is now a promise the code cannot keep. Tab screens stay mounted under react-navigation, so within a session the offline state effectively never appears again after first load.

**Suggested fix:** Pass connectivity into the decision: in `keepLastGood`, or at the `settle` call site, only keep the last-good payload when the device is not reporting offline; otherwise let the error through so `resolveResourceState` reaches its `'offline'` branch. `useConnectivity()` is already called in the same hook (useResource.ts:50).

---

## [major] Pressing "Show older" on a bad connection wipes the fifty alerts already on screen

**Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:64-67`

**Owner sees:** Owner has paged through to 100 alerts, taps "Show older" once more on a weak signal. The whole list disappears and is replaced by "Could not load". Same thing if they pull-to-refresh after paging, or tap a severity chip while the connection is flaky — the rows they were reading vanish instead of staying put with a staleness note, which is the exact behaviour this commit set out to build.

`settle` only offers the previous payload to `keepLastGood` when the loader identity is unchanged: `keepLastGood(previous?.loader === loader ? previous.value : null, next)`. The effect is keyed on `[loader, attempt]` (line 85), so the held value is preserved **only** for `reload()` (which bumps `attempt`, leaving `loader` identical). Every other refetch creates a new loader and therefore discards the held payload before the failure is classified. Concretely: `useAlerts.ts:98-104` `loadMore` calls `setCursor({ scope, page: page + 1 })`, `page` is a dependency of the loader `useCallback` (useAlerts.ts:94), so the page-2 loader is a new function — a failed page-2 fetch resolves to `keepLastGood(null, error)` → the plain error → ResourceBoundary renders `ErrorState`. The same applies to a filter/chip change, a scope change, and to any re-render of `RedesignV2App` (the `services` object at RedesignV2App.tsx:406 is a fresh literal on every render and is a dependency of every v2 loader, e.g. useAlerts.ts:94, PlatesNavigator.tsx:42, useRecordings.ts:28). Pull-to-refresh on Alerts is also affected, because `useAlerts.reload` (useAlerts.ts:106-111) calls `setCursor` rather than `state.reload` whenever `page !== 1`.

**Suggested fix:** Key the held payload on something coarser than function identity — e.g. a caller-supplied `key` string (useAlerts already computes `scope`), or keep the previous value whenever the _data shape_ is the same request extended (page > 1). At minimum, treat a page increase as a continuation of the same question rather than a new one.

---

## [major] "Remove animations" is still ignored — every sheet slides, and the new hook that would stop it is called by nothing

**Where:** `apps/mobile/src/redesign-v2/state/ReduceMotionContext.tsx:41`

**Owner sees:** An owner who turns on "Remove animations" in Android accessibility settings sees every sheet slide up exactly as before. The gate is green and the audit item reads as fixed, while the phone behaves identically.

`useModalAnimationType` is exported and has two passing contract tests (design-system/reduceMotion.contract.test.mjs:163, :188), but every `Modal` in the v2 tree still hard-codes its animation: RedesignV2App.tsx:138, alerts/components/AlertFilterSheet.tsx:131, auth/WorkspaceSwitcherSheet.tsx:74, design-system/components/ScopeSelector.tsx:51, insights/InsightsOverlay.tsx:77, live/LiveNavigator.tsx:284, live/components/LiveFilterSheet.tsx:68. The hook's own comment (lines 33-40) names those seven call sites as the ones that need to change; none were changed. The same pattern applies to `state/freshness.ts:45` (`age`) and `:63` (`whenExact`) — both exported, both fully tested, both called by zero screens.

**Suggested fix:** Either wire the seven Modals to `animationType={useModalAnimationType()}` (and `('fade')` for the live fullscreen overlay) and adopt `age`/`whenExact` on the screens the UX audit named, or drop the unused exports so the test suite stops certifying behaviour the app does not have.

---

## [major] A site that was renamed or removed comes back as the active filter on next launch and blanks every tab

**Where:** `apps/mobile/src/redesign-v2/state/ScopeContext.tsx:49-66`

**Owner sees:** Owner opens the app and the header says they are looking at a site by a name that no longer exists in the business. Every tab is empty. For a tenant with live cameras and 78 alerts that reads as "the product is broken", and nothing on screen explains why or offers a way out except finding the scope selector.

The restore path parses `{ kind: 'site', siteId, siteName }` out of device storage (`storedScope`, lines 16-32) and installs it as the scope with no check against the tenant's current sites, even though `useOptionalServices()` is already called two lines above (line 42) and carries `services.sites` (ServicesContext.tsx:31). Two consequences: (a) a site deleted from the tenant, or one the owner's permissions no longer cover, is restored as the scope and every screen (Home, Live, Alerts, Plates) queries a siteId the server will not honour; (b) the stored `siteName` is rendered verbatim by `scopeLabel`/`ScopeSelector`, so a site renamed in the web console shows its old name on the phone indefinitely — the app never refreshes the label from the server copy it already holds.

**Suggested fix:** Accept a stored site scope only if `services.sites` contains that id, and take the name from `services.sites` rather than from storage: fall back to ALL_SITES otherwise. One condition, at the point `storedScope` returns.

---

## [major] A failed pull-to-refresh now looks identical to a successful one — the owner is never told the numbers are old

**Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:32-35 and apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:131-143`

**Owner sees:** On a train with one bar, the owner pulls down on the Alerts list to check whether anything new came in. The spinner spins and disappears, the list looks exactly the same, and they conclude nothing new has happened — when in fact the refresh failed and they are reading a count from ten minutes ago. The warning that says so is scrolled off the top of the screen.

`keepLastGood` now swallows every retryable failure: `return statusForError(next.error) === 'error' ? { ...previous, stale: true } : next;`. Before this commit a failed refresh replaced the screen with a full-width ErrorState. Now the only signal is one 11sp caption (`theme.fontSize.caption`) rendered as the FIRST child of the boundary container — `Showing saved information · may be out of date` at ResourceBoundary.tsx:141. The seven list screens attach `useRefreshControl(state.refreshing, onRetry)` (e.g. AlertsListScreen.tsx:90), and that control's only failure behaviour is `refreshing` flipping back to false — useRefreshControl.tsx:45 has no failure path at all. So on a list the owner has scrolled down, the pull spinner retracts, the rows do not change, and the new caption sits off-screen above them.

**Suggested fix:** Put the stale notice where the failure happened: either render it as a sticky header above the scroll viewport, or have the screens surface it next to the RefreshControl. A one-off announcement plus a visible inline banner that survives scrolling — not a caption pinned to the top of the content.

---

## [major] Retrying a failed load gives no sign anything happened, and tapping twice cancels the request that was about to succeed

**Where:** `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:112 and apps/mobile/src/redesign-v2/state/useResource.ts:79,87,101`

**Owner sees:** On a weak connection the owner taps "Try again". Nothing moves, nothing is spoken, the button does not even dim. After three seconds they tap again — and each tap kills the request already in flight, so the slower the connection the less likely the retry ever completes. A screen-reader user gets total silence and has no way to know the app is doing anything.

`onRetry={state.error?.retryable ? onRetry : undefined}` reaches SecondaryButton via ErrorState.tsx:55. `reload` is `setAttempt((value) => value + 1)` (useResource.ts:87); the effect's cleanup runs `controller.abort()` (line 79) and refetches. `refreshing` is returned at line 101 but ResourceBoundary never reads it and never passes a `disabled`/`loadingMore` state to the retry button, unlike the `Show older` button it does gate at line 163. Nothing in the ErrorState subtree changes on press, so the `accessibilityLiveRegion="assertive"` added at ErrorState.tsx:28 re-announces nothing either.

**Suggested fix:** Feed `refreshing` into ResourceBoundary and pass `disabled={refreshing}` with `disabledHint="Still loading"` to the ErrorState button, the same treatment already given to "Show older".

---

## [major] A request that hangs instead of failing leaves the screen on a loading skeleton forever, with nothing to press

**Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:53`

**Owner sees:** An owner on a patchy connection opens Alerts and gets a shimmering grey placeholder that never resolves and offers nothing to tap. The only way out is to kill the app — and on this app, killing it costs a full sign-in.

state-use-resource-stale.render.test.tsx is the new test for what `useResource` does when a load goes wrong, and it covers exactly three cases: a rejected refresh, a 401, and a changed question. It never covers a request that simply never answers. `useResource` creates an `AbortController` (useResource.ts:54) but only aborts it on unmount or when the loader identity changes (line 76-79); no timer ever fires it, and `git grep timeout` across `src/redesign-v2` returns only a contract test filename. So a first load that stalls leaves `held === null`, `state.status === 'loading'` forever, and ResourceBoundary (design-system/components/ResourceBoundary.tsx:79) renders `LoadingSkeleton` with no retry, no error, no Try again. The offline copy never appears either, because NetInfo reports the phone as connected — which is precisely the weak-signal / captive-portal case.

**Suggested fix:** Abort the controller on a timer (30s) inside the effect and let the existing `requestFailed` path turn it into a retryable error, so the boundary shows 'Could not load' with a working Try again. Add the hanging-loader case to state-use-resource-stale.render.test.tsx with fake timers.

---

## [minor] New per-workspace scope persistence has no test at all

**Where:** `apps/mobile/src/redesign-v2/state/ScopeContext.tsx:20-72`

**Owner sees:** Not directly observed failing, but the exact case the code comments call out as the risk being guarded against (a leftover site scope from a previous business appearing in a new one) has no regression test, so a future edit that silently breaks the per-workspace key would only be caught by a person noticing the wrong site name on screen.

`storedScope()` (validates/rejects malformed JSON from storage) and the per-workspace storage key (`${SCOPE_KEY}.${workspaceId ?? 'default'}`) are new, non-trivial logic — including a tenant-isolation-adjacent guarantee (a site scope from one business must not leak into another after a workspace switch) — and ship with zero unit coverage in this commit.

---

## [minor] Three new helpers ship with passing contract tests and zero call sites, so the green gate proves nothing about the app

**Where:** `apps/mobile/src/redesign-v2/state/ReduceMotionContext.tsx:41 and apps/mobile/src/redesign-v2/state/freshness.ts (age, whenExact)`

**Owner sees:** The phone's "remove animations" accessibility setting is still ignored by every sheet in the app, and every timestamp still uses whatever wording its own screen chose — while the test suite reports both as covered.

`useModalAnimationType`, `age` and `whenExact` are referenced only from `reduceMotion.contract.test.mjs` and `freshness.contract.test.mjs`. No `<Modal>` in redesign-v2 calls the hook — every sheet still hard-codes `animationType="slide"` (e.g. ScopeSelector.tsx's Modal). The hook's own comment states in the present tense that the seven call sites "share this one hook", which is not true at this commit.

**Suggested fix:** Either wire the call sites in the same commit, or leave the helpers out until the screens land. A contract test over an uncalled function is a green light with nothing behind it.

---

## [minor] Picking a site in the first moment after launch can be silently undone

**Where:** `apps/mobile/src/redesign-v2/state/ScopeContext.tsx:60`

**Owner sees:** On a cold start the owner taps the scope selector, picks their site, and a fraction of a second later the header snaps back to "All sites". Rare, but it looks like the app ignored them.

`setScopeState((current) => stored ?? (current === ALL_SITES ? current : ALL_SITES))` runs when the SecureStore read resolves. The only guard is `cancelled`, which covers unmount and a `storageKey` change — not "the owner has already chosen since this read started". If nothing is stored yet (first launch for that workspace) and the owner picks a site inside the read window, `stored` is null and the reducer forces the scope back to ALL_SITES, discarding the choice. `setScope` (lines 68-78) does not record that a write has happened, so the read has no way to know it is stale.

**Suggested fix:** Set a `hasChosen` ref in `setScope` and have the read's reducer return `current` untouched when it is set.

---

## [minor] Rapid chip/filter taps fire one full request each — the AbortSignal is passed but no v2 loader uses it

**Where:** `apps/mobile/src/redesign-v2/state/useResource.ts:70 (loaders at apps/mobile/src/redesign-v2/alerts/useAlerts.ts:57, insights/PlatesNavigator.tsx:30, more/useRecordings.ts:16)`

**Owner sees:** Tapping through the severity chips on a slow connection fires and completes a request per tap instead of one, which is visible as a long spinner and real mobile data. In the refresh-racing-paging case, alerts acknowledged just before the pull can reappear.

`useResource` creates an `AbortController` and calls `loader(controller.signal)`, and the cleanup calls `controller.abort()` (lines 54, 70, 79). Every v2 loader is declared as `useCallback(async () => ...)` with no parameter and never forwards a signal into `services.api.*`, so `abort()` is a no-op — only the `cancelled` flag stops the result reaching state. Beyond the wasted requests, `useAlerts`' loader mutates the shared page cache after the effect that started it has been torn down: `cache.pages.set(page, ...)` at useAlerts.ts:76 runs on a request that was supposed to be cancelled. The `cache.scope !== scope` guard (line 72) catches a filter change, but a pull-to-refresh racing an in-flight "Show older" leaves the pre-refresh page 2 sitting in the cache under the same scope, so a later flatten can re-show rows from before the refresh.

**Suggested fix:** Give the loaders the signal (`async (signal) => services.api.getAlerts(..., { signal })`) and thread it through the API client, or at minimum check the signal before the `cache.pages.set` in useAlerts so a cancelled request cannot write into the shared cache.

---

## [minor] On every launch the owner sees all-sites data before it snaps back to the site they had chosen

**Where:** `apps/mobile/src/redesign-v2/state/ScopeContext.tsx:38,49-66`

**Owner sees:** The owner opens the app and, for a beat, sees counts and rows for every site — including ones they deliberately filtered out — before the header flips to "Main Gate" and the numbers change under them. On a slow connection they also pay for two rounds of requests instead of one, and may read and act on the wrong number in between.

`useState<Scope>(ALL_SITES)` is the initial value and the stored choice only arrives later, in the `useEffect` at line 49 via an async `getItemAsync(storageKey)`. Every screen keyed on scope therefore mounts, fetches, and paints against all-sites, then re-fetches when `setScopeState` lands at line 60. Nothing announces the change either, so a screen reader reads the all-sites header and only a stale value.

**Suggested fix:** Hold the children behind the first storage read (render the existing loading skeleton until the stored scope resolves) rather than painting a scope the owner did not pick.

---

## [minor] Recording timestamps lost the year, so a clip from last July reads the same as one from this July

**Where:** `apps/mobile/src/redesign-v2/more/recordingProjection.ts:71 (formatter: apps/mobile/src/redesign-v2/state/freshness.ts:79)`

**Owner sees:** Scrolling back through footage, two clips a year apart both read "26 Jul · 21:04" and there is nothing on the row to tell them apart.

`formatStartedAt` was `parsed.toLocaleString()`, which includes the year, and is now `whenExact(value, now)`. `whenExact`'s fallback branch is:

return `${parsed.getDate()} ${MONTH_ABBR[parsed.getMonth()]} · ${time}`;

No year, at any age. It is the right call for alerts, which are hours old; it is a loss for recordings, which are the one list an owner scrolls back through. The same string is also the row's spoken accessibility label (RecordingCard.tsx, `accessibilityLabel={`${cameraName}, ${formatStartedAt(...)}`}`), so a screen-reader owner loses it too.

**Suggested fix:** Add the year in `whenExact` once the date falls outside the current year, or keep the long form for the recordings row specifically.

---
