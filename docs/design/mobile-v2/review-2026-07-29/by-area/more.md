# more — 21 findings (pre-verification)

## [major] Sign out from the More tab is still one tap, no confirmation, and still takes the fingerprint with it

**Where:** `apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx:163`

**Owner sees:** The blocker is only half fixed. The account circle in the top bar is now safe, but the big red "Sign out" at the bottom of the More tab — and the one inside the switcher sheet the More tab opens — still end the session on the first touch, forget the fingerprint, and drop the owner at email entry with nothing asked and nothing to undo.

The audit blocker this commit cites asks for a confirmation on both entry points: "Give the sheet's Sign out and MoreHubScreen.tsx:163's Sign out a confirmation" (AUDIT-2026-07-28.md, blocker "One tap on the account icon…"). Only the new top-bar sheet got one (RedesignV2App.tsx:234-260, `confirmingSignOut`). MoreHubScreen.tsx:160-183 is still `onPress={services.onSignOut}` on a full-width red button, and WorkspaceSwitcherSheet.tsx:172-192 is still `onPress={signOut}` where `signOut()` is `onClose(); onSignOut();` (:68-71). Both land in `controller.signOut`, which runs `runtime.biometric.disable()` and `clearSelectedAccount(...)` (useAuthController.ts:513-517) — the enrolment and the stored account are gone, and per this repo's own notes a failed/removed enrolment costs a full re-login to restore.

**Suggested fix:** Route both through the same confirmation the new sheet uses — lift the confirm step out of `AccountSheet` into a tiny shared component (or just have MoreHubScreen open `AccountSheet`) rather than leaving two unconfirmed doors to the same destructive action.

---

## [major] The new Notifications settings group can render a heading, a caveat, and no controls at all

**Where:** `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:303-309`

**Owner sees:** If the account's saved preferences come back without those exact four names, the owner opens Settings, sees the word "Notifications", a sentence saying nothing will be delivered yet, and then nothing — no switches, no error, nothing to press. It reads as a broken screen.

`rows` keeps only preferences the server sent as real booleans, then `if (rows.length === 0) return null;`. `usePreferences.ts:32` calls `useResource` with no `isEmpty`, and `resourceState.ts:76` only produces the 'empty' status when `isEmpty` says so — an object with none of the four keys resolves as 'ready'. So `ResourceBoundary`'s `emptyTitle`/`emptyBody` ("No notification choices yet") can never fire for this hook, and the success branch renders nothing. What is left on screen is the `SectionHeader title="Notifications"` (line 276) and the delivery note (lines 282-291) over blank space, with no retry and no explanation. This is not hypothetical for this repo: the four key names (`criticalAlerts`, `systemUpdates`, `lnprHits`, `backgroundPush`, settingsModel.ts:64-89) are asserted against a fixture, and the standing rule here is that fixtures have repeatedly encoded shapes the server never sends.

**Suggested fix:** Pass `isEmpty: (values) => Object.keys(values).length === 0` to `useResource` in `usePreferences`, so the boundary shows its already-written empty copy and its retry instead of a silent null.

---

## [major] "Immediately" does not fit its chip — the fingerprint grace setting truncates, and worse at large font

**Where:** `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:254-266`

**Owner sees:** The security setting that decides how soon the phone re-asks for a fingerprint shows its first option as a squeezed or cut-off word — and it is worst exactly when it is the one selected. An older owner running large text cannot read which grace period is active.

Four chips share the row with `flex: 1` (line 234) inside `padding: theme.spacing.md` (line 214) within a screen already padded by `md` (line 154), so on a 360dp phone each chip gets roughly (360 − 32 − 32 − 24 gaps) / 4 ≈ 68dp. The selected chip additionally renders a 14dp check icon plus a 4dp gap (line 253), leaving ~50dp of text room. "Immediately" is 11 characters at `fontSize.label` (13) — about 77dp — and `minimumFontScale={0.85}` (line 256) floors the shrink at ~65dp, so `numberOfLines={1}` truncates. With the system font at 200% the same word needs ~150dp in a 68dp chip. `minimumFontScale` is also an iOS-only prop, so the Android result is a different failure, not a better one.

**Suggested fix:** Let the chips wrap (`flexWrap: 'wrap'` with a minimum chip width) or stack them one per line above a font scale threshold, the way `CameraPreviewCard.tsx:55-56` already does with `useWindowDimensions().fontScale`.

---

## [major] Tapping "Show older" on a bad connection wipes the whole notifications (and reports) list off the screen

**Where:** `apps/mobile/src/redesign-v2/more/useNotifications.ts:52`

**Owner sees:** The owner has scrolled through 50 or 75 notifications, presses "Show older" in a lift or on patchy signal, and everything they were reading vanishes, replaced by a full-screen "Could not load". The same happens on the Reports screen with "Look further back".

`loader` is `useCallback(..., [services, cursor])`, so pressing "Show older" (which does `setCursor(next)`, line 73) creates a NEW loader identity. In `useResource`, the held payload is only preserved across a failure when the loader is the same object: `keepLastGood(previous?.loader === loader ? previous.value : null, next)` (state/useResource.ts:66) — with a changed loader the previous value is passed as `null`, and `keepLastGood` then returns the error unchanged (`if (next.ok || !previous?.ok) return next;`, useResource.ts:33). Status becomes 'error'/'offline', and `ResourceBoundary` renders `ErrorState` INSTEAD of children (design-system/components/ResourceBoundary.tsx, `case 'error'`), so `state.data` is never reached. The commit's own comments claim the opposite: NotificationsScreen.tsx:74-76 and useNotifications.ts:114-116 say a failed page "keeps its place" and does not "throw away every older page the owner pulled in". The pages do survive in `pagesRef`, so a successful "Try again" restores them — but between the failed press and a successful retry the list is gone from the screen.

**Suggested fix:** Keep the cursor out of the loader identity (read it from a ref, and use `attempt`/an explicit page-request counter as the effect trigger), or let `keepLastGood` hold the previous payload across a loader change when the caller says the new request extends the old one.

---

## [major] Pull-to-refresh while a page is still loading leaves a stale page of notifications cached and makes the next "Show older" skip a page

**Where:** `apps/mobile/src/redesign-v2/more/useNotifications.ts:29`

**Owner sees:** After a pull-to-refresh that interrupts a load, part of the list is quietly a snapshot from before the refresh — notifications shown in their old read/unread state — and one page of history is never re-read from the server.

`useResource` gives its loader an `AbortSignal` (`loader: (signal: AbortSignal) => ...`, useResource.ts:44, called as `loader(controller.signal)` at line 70) and aborts it on cleanup. `useNotifications`'s loader takes no argument (`useCallback(async () => {`) and never passes a signal to `services.api.listNotifications`. So when the effect is torn down, only `settle` is suppressed (`if (cancelled) return`, useResource.ts:63) — the request keeps running and its body still executes the two ref writes: `pagesRef.current.set(cursor ?? FIRST_PAGE, ...)` (line 41) and `nextCursorRef.current = ...` (line 43). Concretely: press "Show older" (cursor='c1'), pull to refresh before it lands. The refresh clears the map and installs a fresh page 1; the abandoned page-2 response then lands and writes `pagesRef['c1'] = <pre-refresh page 2>` and `nextCursorRef = 'c2'`. The next "Show older" reads 'c2', so page 2 is never re-fetched and the pre-refresh copy is spliced back into the list from cache.

**Suggested fix:** Accept the signal in the loader, pass it to `listNotifications`, and bail out of the `pagesRef`/`nextCursorRef` writes when `signal.aborted` is true.

---

## [major] A recording that is not ready yet becomes unreadable, not just untappable

**Where:** `apps/mobile/src/redesign-v2/more/components/RecordingCard.tsx:47 (with :27 and :30-32)`

**Owner sees:** Half the recordings list can end up as pale grey rows an older owner cannot read at arm's length outdoors, and the words that would have explained why ("Not ready") are the faintest thing on the row. A blind owner is told the row is disabled and never told why.

New in this commit: `disabled={!recording.hasClip}` plus `opacity: recording.hasClip ? 1 : 0.5` on the whole row. The row already explained itself — a StatusPill reading "Not ready" with an hourglass, and a second line `Today · 09:41 · 0:32`. Halving the opacity of the entire Pressable dims that explanation too. In the light palette the second line is `text2` #5A6472 on `surface` #FFFFFF; composited at 0.5 alpha it lands near #ACB1B8, roughly 2.2:1, and the camera name (`text` #151A23) lands near 3.0:1. Both are under the 4.5:1 floor this repo's own tokens.contract test enforces everywhere else. Separately, the Pressable's `accessibilityLabel` is `${cameraName}, ${formatStartedAt(...)}` only, so the StatusPill's "Not ready" is merged away and never announced; with `accessibilityState={{ disabled: true }}` and no `accessibilityHint`, a screen reader says the camera, the time, and "disabled" — with no reason.

**Suggested fix:** Drop the blanket `opacity: 0.5` — the row is already marked "Not ready" by the pill and the videocam-off glyph; if a dimming cue is wanted, dim only the play glyph. Add `accessibilityHint="Clip is not ready yet"` (or include `availability.label` in the accessibilityLabel).

---

## [major] Recordings still stop at the newest 50 with no way to see older ones — the pager built here is not connected to the screen

**Where:** `apps/mobile/src/redesign-v2/more/useRecordings.ts:53,82,83 (consumer: apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:33-49)`

**Owner sees:** The owner opens Recordings, scrolls to the bottom of fifty clips, and that is the end of the list — no button, no explanation of what happened to yesterday's footage. Same as before the commit, despite the commit removing the note that said so.

The hook gained `page` state, a page map, `loadMore`, `hasMore` and `retry`, and the old `ponytail:` comment saying "recordings has no 'load more' control yet" was deleted. `RecordingsScreen` is the only consumer (grep for useRecordings at bb85d09b returns just that one screen) and it destructures nothing new: it renders a FlatList with `refreshControl`, `data`, `keyExtractor`, `renderItem` and no `ListFooterComponent`. Compare the sibling the hook's own comment points at — NotificationsScreen.tsx:87-97 does wire the identical hook shape to a `ListFooterComponent` with a "Show older" SecondaryButton. Because nothing ever calls `loadMore`, `page` never leaves 1, and every branch added here (the map keyed by page, the scope-change reset at line 24, the `page !== 1` arm of `reload` at line 71) is unreachable. Note for whoever wires the button: the loader ignores the AbortSignal `useResource` hands it and writes into `pagesRef` from inside the promise, so a cancelled page-3 fetch that still resolves will insert its rows into the map after a scope switch or pull-to-refresh cleared it — pages 1 and 3 concatenated with 2 missing. That path is dormant only because the button does not exist.

---

## [major] Recordings still says "more not loaded" with nothing to press — the paging this commit built is not connected to the screen

**Where:** `apps/mobile/src/redesign-v2/more/useRecordings.ts:75-84 (consumer: apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:26-30)`

**Owner sees:** An owner looking for footage sees fifty recordings and a grey line telling them there are more, with no button, no infinite scroll and no way to reach them. Everything older than the newest fifty is unreachable from the phone.

`useRecordings` gains a full pager: page state, a keyed `pagesRef`, `loadMore` (line 53), `retry` (line 81) and `hasMore` (line 83). `RecordingsScreen.tsx:26-30` renders `<ResourceBoundary emptyBody=... emptyTitle=... onRetry={state.reload} state={state}>` and passes neither `hasMore` nor `onLoadMore`. `ResourceBoundary.tsx:161` only renders the "Show older" button when both are present, so it does not appear; but line 143 still renders `Showing ${state.truncated.shown} · more not loaded` whenever the page came back full (`resourceState.ts:77-82` sets `partial` on `capped`). `ResourceBoundary`'s own comment at lines 31-35 says the button exists so a screen "physically cannot say 'more not loaded' without also offering a way to load it - the failure mode this replaces was the same words with nothing pressable underneath." Recordings is that failure mode, still.

**Suggested fix:** Pass `hasMore={state.hasMore}` and `onLoadMore={state.loadMore}` to the `ResourceBoundary` in `RecordingsScreen.tsx`, the same three-prop wiring Reports and Notifications already use.

---

## [major] Notification rows read out their headline only — no camera, no place, no time, no unread state

**Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:33`

**Owner sees:** A screen-reader owner scrolling the notification list hears "Motion detected" ten times over. Which camera, where, how long ago, and whether they have already dealt with it are all invisible to them — they have to open each one to find out.

The row is a Pressable (accessible by default) with `accessibilityLabel={notification.title}`, which replaces everything the row draws. The second line — the file's own comment calls it "the second line answers 'which camera do I go and look at'" — is never spoken, nor is the `age(notification.occurredAt)` stamp. Read/unread is carried purely visually (`borderLeftWidth: notification.read ? 1 : 3`, dot fill, and font weight, lines 46-63) with no `accessibilityState` and nothing in the label. Every sibling row component in the same session composes a full label instead: home/components/AttentionCard.tsx:56 joins tone, age, title, detail and evidence; alerts/components/AlertCard.tsx joins severity, title, camera, location, time and status; more/components/RecordingCard.tsx:27 joins camera and start time.

**Suggested fix:** Build the label the way AlertCard does: `[notification.read ? null : 'Unread', notification.title, secondLine, age(notification.occurredAt)].filter(Boolean).join('. ')`.

---

## [major] A screen reader hears only a notification's title — not whether it is unread, which camera it came from, or how old it is

**Where:** `apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:33`

**Owner sees:** A blind or low-vision owner opening Notifications hears a list of titles with no way to tell what is new, what is urgent, or which camera each one is about. Every other item on the list sounds identical.

The row is a Pressable with `accessibilityLabel={notification.title}`. Setting a label on an accessible container replaces the children's announcement, so the second line (`secondLine = notification.where ?? notification.message` — the camera to go and look at), the age stamp, and the read/unread signal are all silenced. Unread is carried entirely visually: a 3px coloured left bar (`borderLeftWidth: notification.read ? 1 : 3`, line 53), a filled-vs-hollow 10px dot, and a semibold-vs-regular title. None of the three reaches `accessibilityState` or the label. The severity tone (danger/warning/neutral) is likewise hue-only in `dotColor`. Sibling components in the same commit pass do this correctly — MetricCard.tsx:55 composes label+value+caption, AttentionCard.tsx:53 composes tone+age+title+detail.

**Suggested fix:** Build the label the way AttentionCard does — `${read ? '' : 'Unread. '}${title}. ${secondLine}. ${age(occurredAt)}` — and add `accessibilityState={{ selected: !notification.read }}`.

---

## [major] The recordings paging fix cannot reach the owner — nothing in the app ever calls the function it repairs, so recordings past the first fifty are still unreachable

**Where:** `apps/mobile/src/redesign-v2/more/useRecordings.ts:53-72 (and its only consumer, apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:21-46)`

**Owner sees:** A site with more than fifty recordings still shows only the newest fifty, with no button, gesture or scroll that brings the older ones in. The commit changes nothing the owner can see on that screen.

The commit rewrites `loadMore` in useRecordings.ts (`if (state.refreshing || state.status === 'loading') return; if (pagesRef.current.has(page)) { if (state.truncated === null) return; setPage(...) } ... state.reload();`) to fix a retry deadlock. But `useRecordings` has exactly one importer — RecordingsScreen.tsx:21 — and that screen destructures nothing but `state`, `state.reload` and `recordings`. Its FlatList (lines 33-45) has no `onEndReached`, no footer, and it never passes `hasMore`/`onLoadMore` into ResourceBoundary the way NotificationsScreen.tsx:88 and ReportsScreen.tsx:109 do for the identical shape. `loadMore` and the sibling export `retry` (line 88, commented "a failed page keeps its place") have no caller at all: RecordingsScreen passes `onRetry={state.reload}` (line 29), which clears `pagesRef` and goes back to page 1. So the repaired code path can never execute on a phone, and the underlying defect — page 1 is the only page the Recordings list will ever hold — is untouched.

**Suggested fix:** Either wire it (pass `hasMore={state.hasMore}` / `onLoadMore={state.loadMore}` / `loadingMore={state.refreshing}` into ResourceBoundary in RecordingsScreen.tsx, which already renders the 'Show older' button for exactly this case, and switch `onRetry` to `state.retry`), or drop `loadMore`/`retry` from useRecordings so the file stops documenting behaviour the product does not have.

---

## [minor] The notification list's new pagination/dedup logic (cursor tracking, retry-vs-refetch, cross-page read-marking) ships with no test at all

**Where:** `apps/mobile/src/redesign-v2/more/useNotifications.ts (loadMore, reload, markRead, markAllRead)`

**Owner sees:** If 'Show older' silently stops working again after a failed fetch, or a page arrives twice and duplicate rows appear in the alerts/notifications list, nothing in the test suite would catch it before it reaches the owner's phone.

This file grew from 49 to 134 lines, replacing a simple reload-on-mark pattern with page-keyed-by-cursor storage, a same-cursor-vs-different-cursor branch in loadMore to distinguish 'press again after a failed fetch' from 'go to a genuinely new page', and a markAllRead that marks every currently-loaded item across all pages read locally. None of this has a unit test - the commit's only new/changed tests are settingsModel.contract.test.mjs and analyticsProjection.contract.test.mjs. The subtlest branch (if next !== cursor: setCursor and return, else state.reload()) exists specifically to fix a repro'd bug (retry after a failed page load silently no-op'd), but that exact fix has no regression test guarding it.

---

## [minor] Tapping a notification row does nothing — only the small switch itself responds, and its name is announced twice

**Where:** `apps/mobile/src/redesign-v2/more/components/SettingRow.tsx:44-52`

**Owner sees:** An owner with less steady hands has to hit the small switch precisely; pressing the row's text, which is what most people try first, does nothing at all. A screen-reader user hears the setting's name repeated and never hears the one-line explanation under it.

For a toggle row the wrapper is `disabled={disabled || isToggle}` (line 52) with `accessibilityLabel={undefined}` (line 50), so the 52dp-tall row is inert and the only target is the native `Switch` at lines 135-143, whose own height is well under the repo's `touch.minimum` of 44 (tokens.ts:14). The wrapper is still an accessible element — `Pressable` defaults `accessible` to true — carrying the same words as the switch's `accessibilityLabel={label}`, so the label is presented twice, and the `detail` line ("The ones worth interrupting you for") is not part of the switch's spoken name at all.

**Suggested fix:** Make the row press-to-toggle (`onPress={() => onValueChange(!value)}`, drop the `disabled || isToggle`), give the wrapper `accessibilityRole="switch"` with `accessibilityState={{ checked: value }}` and the detail in `accessibilityHint`, and leave the Switch as the visual indicator only.

---

## [minor] If the server ever sends no notification preferences, the Settings screen shows the heading and then nothing at all

**Where:** `apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:309`

**Owner sees:** If the gateway ever reshapes or omits `notificationPrefs`, the owner opens Settings, sees "Notifications", sees the note saying choices are saved to their account, and then a blank gap — no switches, no error, no explanation.

`useNotificationPreferences` calls `useResource<NotificationPreferences>(loader)` with no options (more/usePreferences.ts:32), so `isEmpty` is undefined and `resolveResourceState` can never return status 'empty' (state/resourceState.ts:74). That makes the `emptyTitle`/`emptyBody` passed at SettingsScreen.tsx:298-299 ("No notification choices yet") unreachable dead props. The render path instead falls through to `if (rows.length === 0) return null;` (line 309). `readNotificationPreferences` is explicitly built to return `{}` for a missing payload — its own test asserts `readNotificationPreferences(undefined)` deep-equals `{}` (settingsModel.contract.test.mjs) — so the empty case is a designed-for input with no rendering for it. I confirmed the current server always projects all six booleans (services/mobile-experience/src/services/mobile-preferences.service.ts, `defaults()` + `project()`), so this is latent rather than firing today; per this repo's own rule, a shape check that only holds because of today's server is not proof.

**Suggested fix:** Pass `isEmpty: (data) => Object.keys(data).length === 0` to `useResource` in usePreferences.ts so the empty copy already written on the screen actually renders.

---

## [minor] A switch the owner has touched can never be corrected by a reload — it keeps showing the phone's value, not the account's

**Where:** `apps/mobile/src/redesign-v2/more/usePreferences.ts:34`

**Owner sees:** The owner turns critical alerts off on the phone; someone changes it back on the account elsewhere; the phone refetches and still shows the switch off. They believe a setting is one way when the account says the other.

`const values = { ...(state.data ?? {}), ...changed };` — `changed` is the local overlay, and it is only ever cleared for a key whose save FAILED (the `delete rest[key]` in the catch). After a successful save the key stays in `changed` for the life of the screen. When the resource refetches — `loader` depends on `[services]`, and `services` is rebuilt as a fresh object literal on every render of `AuthenticatedApp` (RedesignV2App.tsx:406), e.g. whenever the account sheet opens or closes — fresh server data lands in `state.data` but `changed` still wins the spread. `prefs.reload` (wired to the boundary's retry at SettingsScreen.tsx:300) has the same problem.

**Suggested fix:** Clear `changed` when a load settles — e.g. reset it in the loader before returning, or key the overlay to the loaded payload.

---

## [minor] Flipping one notification switch greys out and locks all four for the whole round trip

**Where:** `apps/mobile/src/redesign-v2/more/usePreferences.ts:39`

**Owner sees:** The owner turns on plate-match alerts and the entire notifications card goes grey and dead for several seconds. On a slow connection it reads as the screen having crashed, and they cannot flip the second switch they came to flip.

`saving` is a single boolean for the whole hook (`setSaving(true)` at line 39, cleared in `finally`), and SettingsScreen passes it to every row: `disabled={prefs.saving}` (SettingsScreen.tsx:315). `SettingRow` renders `disabled` as `opacity: 0.5` on the whole row plus `disabled` on the `Switch` (more/components/SettingRow.tsx). `updatePreferences` is sent with `retry: false` (services/veyvizPorts.ts:547-553), so on a stalled connection the card stays dimmed and untappable until the client timeout fires.

**Suggested fix:** Track saving per key (`Set<NotificationPrefKey>`) and disable only the row being saved.

---

## [minor] The new "Show older" button sits at the bottom of a list that ResourceBoundary's own contract says will not scroll

**Where:** `apps/mobile/src/redesign-v2/more/NotificationsScreen.tsx:71`

**Owner sees:** With more than a screenful of notifications, the owner may not be able to scroll down to the "Show older" button at all — the one control that reaches an older report.

`ResourceBoundary` documents that its ready-state wrapper `View` has no `flex`, so "a FlatList placed inside it then believes it already fits everything, so it never scrolls and it mounts every row up front - the caller opts in with `{ flex: 1 }`" (design-system/components/ResourceBoundary.tsx, the `style` prop comment). Neither NotificationsScreen.tsx:71-79 nor ReportsScreen.tsx:44-50 passes `style`. This commit puts a required control — the `ListFooterComponent` "Show older" / "Look further back" button (NotificationsScreen.tsx:87-98, ReportsScreen.tsx:100-116) — at the very bottom of those lists, and grows them by 25 rows per press. Caveat, stated plainly: I could not run the app, and RecordingsScreen.tsx:26-31 omits `style` the same way, so this may be a pre-existing repo-wide condition rather than something this commit introduced. What this commit does change is the consequence: a control that must be reachable is now the last thing in that container.

**Suggested fix:** Pass `style={{ flex: 1 }}` to both boundaries, as the component's own comment instructs for list screens, and confirm with a render test that asserts the footer is reachable.

---

## [minor] Notification rows say only their title out loud, and "unread" is now carried by two pixels of border

**Where:** `apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:33 and :53-54`

**Owner sees:** A blind owner hears the alert title and nothing else — not which camera, not how long ago, not whether they have already read it. A low-vision owner now has to spot a 2-pixel difference on the left edge of a row where a whole changed background used to do the job (the font weight still helps).

`accessibilityLabel={notification.title}` on a Pressable (which defaults to `accessible`) collapses the row, so the second line (which camera / where), the age stamp this commit introduced (`age(notification.occurredAt)`, :100-104), and the read/unread state are all merged away and never spoken. This commit also replaced the unread signal: the whole-row `surface2` fill became `borderLeftWidth: notification.read ? 1 : 3` with a severity-coloured left edge. That leaves unread carried by a 2px width difference, a hue, the dot's fill, and the title's font weight — with no `accessibilityState` or label text for it at all.

**Suggested fix:** Build the label from the same parts the row draws: `${title}. ${secondLine}. ${age}.` plus "unread" when `!notification.read`.

---

## [minor] Recordings paging was built but nothing on the Recordings screen can reach it

**Where:** `apps/mobile/src/redesign-v2/more/useRecordings.ts:53-83 (consumer: apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:21-51)`

**Owner sees:** An owner on Recordings still stops at the first fifty clips exactly as before, with no way to ask for older ones. Nothing about the screen changed for them.

`useRecordings` gains page accumulation, `loadMore`, and `hasMore`, with a comment describing "Show older" as "the same control every paged sibling screen already has". RecordingsScreen destructures only `state` and uses `state.reload`, `state.refreshing` and the rows — it renders no "Show older" button, no `onEndReached`, and no footer. Nothing in the commit calls `loadMore` or reads `hasMore`.

**Suggested fix:** Render a "Show older" footer in RecordingsScreen gated on `hasMore` and calling `loadMore`, or hold the hook change back until the control lands.

---

## [minor] A notification with no timestamp squeezes its own title down to make room for the words "Time unknown"

**Where:** `apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:99-110`

**Owner sees:** In a list of notifications, the one that arrived without a timestamp is the one whose title gets cut short — the row carrying the least information is the row that shows the least of it.

The commit replaces `FreshnessLabel` with a compact stamp column: a `Text` with `numberOfLines={1}`, `minWidth: 28`, `textAlign: 'right'` and no `flexShrink`, holding `age(notification.occurredAt)`. `occurredAt` is `string | null` (`notificationProjection.ts:25,74`), and `freshness.ts` returns the shared `TIME_UNKNOWN` = `'Time unknown'` for a null input — eleven characters, not the two or three the 28px column and the comment ("A fixed minWidth keeps the column from reflowing") are sized for. React Native defaults `flexShrink` to 0, so this Text takes its full intrinsic width and the `flex: 1` title block beside it (line 69) gives up the space instead.

**Suggested fix:** Give the stamp `flexShrink: 1` and a `maxWidth`, or render an em dash rather than the full "Time unknown" sentence in this compact column (the full wording still belongs in the row's accessibility label).

---

## [minor] A recording that is not ready yet dims to half opacity and never says why

**Where:** `apps/mobile/src/redesign-v2/more/components/RecordingCard.tsx:47`

**Owner sees:** An older owner, or anyone outdoors, sees a greyed-out recording that will not open and cannot read the small "Not ready" chip that explains it. A screen-reader owner hears "Camera A, Today 21:04, dimmed" and is told nothing about why.

`opacity: recording.hasClip ? 1 : 0.5` dims the entire row, including the StatusPill that carries the only explanation (`recordingAvailability` returns `{ tone: 'neutral', icon: 'hourglass-empty', label: 'Not ready' }`, recordingProjection.ts:56). Halving the opacity of `theme.color.text2` (#5A6472) on white puts the date/duration line near 2.6:1, well under AA, and the pill label with it. The row is also `accessible` with `accessibilityLabel={`${cameraName}, ${formatStartedAt(...)}`}` (line 27), which suppresses the pill's own text, so `accessibilityState={{ disabled: true }}` is announced with no reason attached.

**Suggested fix:** Drop the blanket 0.5 and keep the row's own colours, letting the greyed play icon plus the "Not ready" pill carry the state; and put the availability label into the accessibilityLabel.

---
