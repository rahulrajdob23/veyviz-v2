# Opus review of the Codex triage — 2026-07-29

Codex refuted and merged the 242 raw findings into 43 packets. Opus then re-checked every
verdict, area by area, against the source. **All nine areas were judged sound overall, and in
all nine Opus disagreed with at least one call.** Eleven findings were killed that should not
have been. Each disagreement below cites the line that settles it.

## Findings Codex killed that are real (11)

### [major, shell] The screen title got 30% bigger but is still capped at two lines, so at large font sizes a record's name is cut off — and it appears nowhere else

`apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx`

Codex refuted one CALLER and declared the shared component clean. Its evidence is correct for AlertDetailScreen only: line 325 is now `<AppShell title="Alert detail">` and line 426 repeats `{model.title}` in the body. But the finding's stated location is TopBar.tsx:29,36, and that code is unchanged — `numberOfLines={2}` at `fontSize: theme.fontSize.title` (22) with `flexShrink: 1`, and the pushed-screen branch at TopBar.tsx:48-62 renders only `titleRow`. Two other pushed screens still put a record name in that slot as its SOLE carrier: `live/CameraDetailScreen.tsx:53` — `<AppShell title={state.data?.name ?? 'Camera'} onBack={onBack}>`, and the body is just `<CameraDetailBody model={model} .../>` which never repeats the name; and `home/SiteOverviewScreen.tsx:118` — `<AppShell title={site.name} onBack={onBack}>`, whose body (lines 119-150) goes straight to MetricCards and a 'Cameras' SectionHeader and never restates the site. A long camera or site name at a large system text setting truncates to '…' with nothing else on screen identifying what the owner is looking at. Compounding it: TopBar.tsx appears in NO packet, so nothing in Codex's worklist will ever revisit this.

### [major, shell] One missing environment variable still silently gives the owner the entire old v1 app, with nothing on screen saying so

`apps/mobile/App.tsx (with src/redesign-v2/designVersion.ts, eas.json)`

Codex's reason is 'misread the code' plus two citations that are the finding's OWN evidence, quoted back as a refutation. The reporter explicitly wrote that eas.json:17,36,55 already carry v2 in all three profiles and argued the residual risk is everything that does NOT go through those profiles. Codex never engaged that argument. The second half of the reason is circular: `designVersion.contract.test.mjs:8-20` pins `isRedesignV2Enabled({}) === false` — a test asserting the current default is not evidence the default is right, and the finding proposed changing that test as part of the fix. What the code actually says is unchanged: `designVersion.ts:6` returns true only for the exact token 'v2', and `App.tsx:103-107,119-122,145-149` then silently mounts `NativeApp` with no banner, no version marker, nothing. The paths that bypass eas.json are live right now: `context/CURRENT_TASK.md`'s own device runbook sets EXPO_PUBLIC_MOBILE_DESIGN_VERSION by hand on the Metro command line, and a local `expo run:android` release build reads no eas.json env at all. Codex is also internally inconsistent — it rates the v1 shell's nav bar a BLOCKER in its own packet 3 ('The supported v1 shell keeps its tabs and dashboard entry button tappable'), i.e. it treats v1 as a live reachable owner surface there while dismissing the mechanism that puts owners on it here. Either v1 is reachable (then this is real) or it is not (then packet 3 is not a blocker); it cannot be both.

### [major, alerts] Picking "All sites" in the alert Filter sheet no longer widens the queue when the header is set to one site

`apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx`

Codex's kill reason ("the header's global site scope correctly remains active rather than being escaped by a child filter") describes a design that the code does not implement, and it contradicts a finding Codex kept. AlertsNavigator.tsx:62 is `const scopedSiteId = filters.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);` — the header is the FALLBACK, not the authority: whenever the sheet's siteId is non-null the sheet wins. Codex kept exactly that half ("The Alerts header can name one site while the list shows another's alerts") inside packet 1 and wrote the fix as "Make the global header site authoritative". So Codex simultaneously killed one half of a two-sided defect on the grounds that the header is already authoritative, and kept the other half on the grounds that it is not. The owner-visible half it killed is real and verified: AlertFilterSheet.tsx:210-216 renders a chip literally labelled "All sites" whose id is `null` (ChipGroup builds `{ id: null, label: allLabel }` at :53), and `clear()` at :129 sets `siteId: null`. `null` is the same value `??` reads as "nothing chosen", so with the top bar on one site, tapping "All sites" then Apply changes nothing, and reopening the sheet shows "All sites" highlighted while the queue is still one site's. TopBar.tsx:87 does draw ScopeSelector on this screen (AlertsListScreen.tsx:160 is `<AppShell title="Alerts">` with no onBack), so the conflicting pair is live on the tab root. "Clear" and "Clear all" appear dead for the same reason. This also matters for packet quality: packet 1 has to edit that exact line anyway, so killing it drops a requirement from the packet that owns the file.

### [minor, home] The new camera-status preference picks the first key present, not the first answer that means anything

`apps/mobile/src/redesign-v2/home/records.ts`

Codex killed it as "no reachable code path" while its own packet 3 is the change that makes it reachable. records.ts:71 is `readString(row, 'sourceStatus', 'status')` and readString (records.ts:25-33) returns the first key whose value is any non-empty string - it never checks the value against the three-name enum. Packet 3 instructs the implementer to copy live `sourceStatus` onto every registry row; from that moment a camera whose live row says sourceStatus:'unknown' while the registry says status:'online' resolves to null and the owner reads "Status not reported" - the exact symptom packet 3 exists to remove. The file's own comment (records.ts:61-69) claims the opposite behaviour: "the fresher field must win over the stale one rather than the first key present". Codex's second reason ("withholding on a fresher unknown value is intentional and safer") contradicts that comment. This is not a separate packet - it is a missing step inside packet 3.

### [minor, home] The same account control has two different names depending on which screen you reached it from

`apps/mobile/src/redesign-v2/home/components/HomeHeader.tsx`

Codex's reason says HomeHeader "conditionally opens Business overview for one business or the business switcher for multiple businesses; the general AppShell account control has broader behavior". For the single-business case that is right. For the multi-business case it is not: HomeHeader.tsx:76 is `onPress={canSwitch ? onOpenAccount : onOpenBusiness}` and onOpenAccount is literally the same handler TopBar.tsx:93 and AppShell.tsx:36 call (RedesignV2App.tsx:422, setAccountSheetOpen(true)). So an owner with two businesses gets one destination announced as "Business · switch" on Home and "Account and workspace" everywhere else. The word "workspace" is also vocabulary the app decided against for sighted users this same session. Minor, but the kill reason does not hold in the case the finding named.

### [major, auth] Signing out can leave the phone still on the account's notification list

`apps/mobile/src/redesign-v2/auth/useAuthController.ts`

The kill reason is literally true today but it refutes the wrong claim. I confirmed pushRegistrationEnabled() at registerDeviceForPush.ts:36-41 requires EXPO_PUBLIC_MOBILE_PUSH_ENABLED='true' plus EXPO_PUBLIC_EAS_PROJECT_ID, and no eas.json profile (development-simulator/preview/production) sets either — so nothing fires now. But the defect is in committed code and is unconditional once the flag flips: signOut at useAuthController.ts:646-673 does `if (current) void unregisterDeviceForPush(pushPorts, current);` on line 651 and then starts `runtime.sessions.logoutCurrentSession()` inside Promise.allSettled on line 653-657. Both use the same access token; if the logout lands first the unregister returns 401 and is swallowed by the empty catch at registerDeviceForPush.ts:79-81. The original finding already said 'latent today' — Codex restated the finding's own caveat as a refutation. The correct disposition is defer-with-a-trigger, not kill: the fix is one keyword (`await`), and 'killed' means it is gone from the record on the day push credentials land, which is exactly when nobody re-reads this file. Same objection applies, at lower cost, to the killed minor 'A push registration that fails is never retried' (useAuthController.ts:484-489, registeredSessionId written before the call, keyed on sessionId that survives token renewal).

### [major, live] "Last frame" is really the record's last-edited time, and this commit promotes it to the biggest number on the screen

`apps/mobile/src/redesign-v2/live/cameraDetailProjection.ts:125 (rendered at apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx:229-244)`

Codex killed this as "no reachable code path", arguing the mobile app reads topology registry rows and that services/topology/src/services/cameras.service.ts:346-396 emits no top-level updatedAt, so lastFrameAt is always null. The mobile app never reads topology directly. apps/mobile/src/services/veyvizPorts.ts:635-641 routes getCameraDetail to GET /api/mobile/v1/cameras?page=1&limit=1&cameraId=..., which is served by mobile-experience. That service projects every camera row through projectCamera (mobile-experience.service.ts:1147 via paginateProjectedCameras), and services/mobile-experience/src/projection.ts:82 sets `updatedAt: stringField(health, 'updatedAt') ?? stringField(row, 'updatedAt')` — i.e. it is populated from the camera HEALTH sub-record, exactly the nested field Codex's grep for a top-level field missed. contracts.ts:296 carries updatedAt on projectedCameraSchema. The repo already knows this: apps/mobile/src/redesign-v2/home/attentionRanking.ts:179-183 says in its own comment that `updatedAt` "is the only time a camera row carries (projectedCameraSchema, filled from the health record's own updatedAt)... it was on the wire the whole time", and attentionRanking.contract.test.mjs:152-163 pins it. So the value is present, it is a health-record timestamp (not a frame timestamp), and CameraDetailScreen.tsx:236-244 prints it in bold fontSize.section under the heading "Last frame" as "Last seen N minutes ago". The owner reads it as "a picture arrived N minutes ago". Even under Codex's own (wrong) premise the finding still stands, because a null value renders "Last seen — unknown" in the same bold treatment under "Last frame" — Codex's reason addressed neither the label mismatch nor the raised emphasis, only the reachability of the value.

### [minor, live] A site with both offline and degraded cameras reports only the offline ones, so the rest read as fine

`apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:93-103`

Codex's reason is labelled "misread the code", but the code reads exactly as the finding describes: siteVerdict is a short-circuiting if-chain — `if (site.offlineCount > 0) return ...offline...` returns before degradedCount or healthKnown is ever consulted. Codex's actual argument ("states the truthful total and strongest fault class; it never says remaining cameras are online") is a defensible product judgement, not a misreading, and it silently changes the kill basis from fact to opinion. Low stakes (minor), but the kill reason as written is not true.

### [minor, live] Under a search or filter, a zone heading claims more cameras than it is showing

`apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:569 (zone) and :549 (floor)`

Codex cites LiveGridScreen.tsx:478-490 as deliberate design. That comment block (lines 478-479, and the flattenTree header at 156-160) justifies keeping unfiltered counts for the SITE verdict — "a site's '5 cameras · 1 offline' keeps describing the site". It says nothing about floor/zone headings, and the finding explicitly conceded the site case and distinguished the zone case, where the heading sits directly on top of the tiles it is counting. Codex reused a rationale that does not cover the cited lines. Minor, but the kill reason is borrowed, not verified.

### [minor, other] The refresh stub hands back the very token the server just refused (residual app-side half)

`E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/mobileSessionRuntime.ts`

The test half of this kill is correct - authControllerHarness.ts:104 does return RENEWED_SESSION. But Codex's stated reason, 'mobileSessionRuntime.ts:174-190 validates server authority before persistence', describes a check that does not exist for the thing the finding raised. refreshSessionMatchesAuthority (lines 577-585) compares tenantId/deviceId/sessionId/principalId and calls isPersistableSession; isPersistableSession (532-546) only requires expiresAt to be a parseable date string - it never requires it to be in the future. So performStoredSessionRefresh still persists an already-expired refreshed session at line 190 and returns ok. Requires a misbehaving refresh endpoint to trigger, so I agree it is not a blocker, but the kill reason asserts a guard the code does not have.

### [minor, other] The protected recording plays with light-grey bars instead of black

`E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/native/media/NativeRecordingVideoSurface.tsx`

Codex killed this as 'misread the code: line 151-152 colors only the unused contain-mode frame, not the footage'. That is itself a misread. Line 152 is `video: { width: '100%', height: '100%', backgroundColor: theme.color.bg }` and that style is applied to the actual player at line 84, which is rendered with `contentFit="contain"` (line 80). Under contain, the letterbox bars are painted by the VideoView's own backgroundColor - so the bars really are theme bg (#F3F5F9 in light), exactly as the finding said. The second half of Codex's reason ('themed letterboxing is intentional, no product rule requires black') is a defensible judgement call and is why I am not calling this a wrongly-killed defect outright - but the mechanism it cites to justify the kill is wrong.

## Per-area verdicts

| area     | confirmed | killed | packets | Codex sound? | Opus agrees with every call? |
| -------- | --------- | ------ | ------- | ------------ | ---------------------------- |
| shell    | 41        | 9      | 9       | yes          | no                           |
| alerts   | 25        | 7      | 5       | yes          | no                           |
| home     | 22        | 7      | 8       | yes          | no                           |
| auth     | 18        | 8      | 4       | yes          | no                           |
| insights | 10        | 4      | 3       | yes          | no                           |
| live     | 5         | 10     | 5       | yes          | no                           |
| more     | 18        | 3      | 6       | yes          | no                           |
| other    | 3         | 16     | 2       | yes          | no                           |
| state    | 14        | 0      | 8       | yes          | no                           |

## What to do with this

The eleven above go back on the worklist. Two of them are not new packets at all but missing
requirements inside packets Codex already wrote, and must be folded in rather than tracked
separately: the alerts "All sites" chip belongs to the packet that already edits
`AlertsNavigator.tsx:62`, and the camera-status preference belongs to the packet that copies
`sourceStatus` onto registry rows.

`TopBar.tsx` appears in no packet at all, so nothing in the worklist would have revisited it.

The `state` area was triaged in the final run — 14 confirmed, 0 killed, 8 packets — but the
merge step hit a session limit before writing `triage/state.json`. Its verdicts are in the
workflow journal (`wf_70b58a19-b2c`) and were not lost; the file still needs writing.
