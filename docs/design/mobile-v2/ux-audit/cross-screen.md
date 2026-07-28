# UX audit — cross-screen

Confirmed findings only. Each survived an adversarial verifier that was told to refute it.
Severity counts: blocker 0, major 12, minor 2

## [major] One instant is written six different ways, and "we don't know when" is written four different ways

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/state/freshness.ts:9-21 (plus home/attentionRanking.ts:79-90, alerts/alertProjection.ts:137-141 and :156-168, insights/lnprProjection.ts:82-86, more/recordingProjection.ts:69)
- what the owner experiences: The same event, opened three ways, is dated three ways. On Home it says '4 min ago'; tap it and the Alerts card says '4m'; open it and the detail screen says 'Last seen 4 minutes ago'; a plate or a recording from the same minute says '28/07/2026, 21:04:37'. Nothing on screen tells the owner these are the same moment, and the app never sounds like one product.
- fix: Keep two forms and no more, in one module (state/freshness.ts): a compact `age()` — 'now', '4m', '2h', '3d' — for every list row and card, and a `whenExact()` — 'Today · 21:04', 'Yesterday · 21:04', '26 Jul · 21:04', never seconds — for detail headers and screen-reader labels. One missing-value word, 'Time unknown', for both. Then delete formatIncidentAge, formatAlertAge, formatOccurredAt, formatFreshness's phrasing, and the three `toLocaleString()` calls, and point all six call sites at the pair. Keep the words 'Last seen' ONLY where the subject is a camera's liveness.

## [major] The same camera's health is written by three separate lookup tables that disagree

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:25-33 (plus home/attentionRanking.ts:170 and :183-185, live/cameraDetailProjection.ts:126-137, live/previewPolicy.ts:47-69)
- what the owner experiences: One camera has four names for the same condition depending on which screen you are standing on. A healthy camera is 'Online' on the site page, 'Live · healthy' on its own page and 'Live' on the wall. A camera the app cannot read is 'Status unknown' on the site page and a bare dash on its own page — the dash reads as broken. It sounds like four products describing one camera.
- fix: Move the health vocabulary into one exported table beside the health type (live/records.ts, which already owns `readCameraHealth`) with one label and one tone per state — online 'Online', offline 'Camera unavailable', degraded 'Camera not working properly', unknown 'Status not reported'. Delete HEALTH_PRESENTATION in SiteOverviewScreen.tsx:25-33 and cameraHealthLabel in cameraDetailProjection.ts:124-129 and import it. Leave previewPolicy.ts alone — its strings describe this phone's own video connection, which is a different subject, but it must never reuse the camera-health words except at :67.

## [major] "Where did this happen" is assembled in four different orders across four screens

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/home/attentionRanking.ts:120-122 (plus more/notificationProjection.ts:44-52, alerts/components/AlertCard.tsx:163-176, design-system/components/HumanLocationLabel.tsx:17)
- what the owner experiences: The one line that answers 'where do I walk to' is reversed between Home and Notifications for the same alert, and split across two identical grey lines on the Alerts card. The design writes it as one line, 'Apex Warehouse · Loading Dock' — site then zone, no camera name. Scanning a list, the owner cannot lock onto a fixed position for the place, so every row has to be read rather than glanced at.
- fix: One exported builder next to HumanLocationLabel: site · zone · camera, always in that order, dropping any level with no human name, never substituting an id. Point attentionRanking.ts:120-122, notificationProjection.ts:44-52 and AlertCard.tsx at it, and delete the three duplicate `resolveLocation` copies in home/, insights/ and live/records.ts in favour of the one in alerts/records.ts. On AlertCard, render the result as ONE line at fontSize.label so the card has one 'where', not two.

## [major] The app ships three different page headers, and the one shape the design uses on every pushed screen is implemented nowhere

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/more/MoreNavigator.tsx:42-47 (plus design-system/components/TopBar.tsx:32-54 and home/components/HomeHeader.tsx:61-72)
- what the owner experiences: Going from Alerts into an alert, then to More and into Settings, the top of the screen changes shape, colour, height and back-button style twice. Two of the three headers carry a business/site switcher and an account button; the third carries neither, so on the whole More tab there is no way to see or change which site you are looking at. It reads as three apps stitched together.
- fix: Build the design's one overlay header as a variant of TopBar — when `onBack` is supplied, render only the 40x40 filled back tile, a 16-17px bold title and an optional trailing text action, and skip the scope/account row entirely (TopBar.tsx:32-48). Then set `headerShown: false` in MoreNavigator.tsx:43 and wrap its seven screens in AppShell so they get the same shape. Leave HomeHeader as it is — it matches the design's Home.

## [major] The site switcher governs three tabs, is ignored outright by Home, and is applied invisibly on Recordings

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:114,126 (plus more/RecordingsScreen.tsx:19-21 and design-system/components/TopBar.tsx:39)
- what the owner experiences: Pick one site on Live, then go to Home: Home quietly reports every site as if nothing was picked. Go to Recordings: the list is silently cut down to that one site, with nothing anywhere on the More tab saying so — so a site with footage looks like a site with none. The control the owner used says one thing and two tabs do something else.
- fix: Decide the scope is app-wide and honour it: pass `scope.kind === 'site' ? scope.siteId : undefined` into HomeNavigator.tsx:114 and :126 (both ports already take the argument), and give Home the design's 'All businesses ⌄' control in HomeHeader's sub-line so the scope is visible there too. For the More tab, either add the shared header from the finding above so the scope is visible on Recordings, or drop the scope filter at RecordingsScreen.tsx:19-21 and show everything. Silent filtering under an invisible control is the one option to remove. Also delete `scopeLabel(scope, ...)` from LiveGridScreen.tsx:419 once the top bar keeps it.

## [major] Forty-seven lines of text set a size and no typeface — five audits each found their own slice of one defect with one place to stop it

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/tools/checkV2Tokens.mjs:17 (defects across 19 files under apps/mobile/src/redesign-v2)
- what the owner experiences: Roughly a quarter of the text in the app renders in the phone's own font instead of the brand font, and it changes line by line inside the same card — the site name in one face, the sentence under it in another. It does not look broken; it looks cheap, and it is the first thing a person notices before they can say why.
- fix: Add one rule to checkV2Tokens.mjs beside findRawColours: fail any style object that sets `fontSize:` without a sibling `fontFamily:`. Run it, take the list, and add the matching `theme.fontFamily.*` to each site. That closes all 47 at once and stops the 48th, which is cheaper than the five separate per-area sweeps currently proposed.

## [major] Every empty state in the app wears a green tick, including the ones that are failures

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:54 (with design-system/components/EmptyState.tsx:21)
- what the owner experiences: For this account there are five cameras and 78 alerts, so 'No cameras yet' is a fault — and the app draws a green tick over it, the same mark it draws over 'Everything looks normal.' A screen that has failed and a screen that is genuinely calm are indistinguishable at a glance, in a product whose whole job is telling those two apart.
- fix: Give ResourceBoundary an `emptyIcon`/`emptyTone` pair defaulting to the green `check` (icons.ts:146 — the design shape, not Material's check-circle) and pass a neutral shape and `theme.color.text3` from the callers where nothing being there is not good news: LiveGridScreen.tsx:455, RecordingsScreen.tsx:28, LnprListScreen.tsx:203, AlertDetailScreen.tsx:278. Reserve the green tick for the true all-clear (AttentionCentreScreen.tsx:29, AlertsListScreen.tsx:157). While there, settle one grammar for the titles: noun phrase, no full stop.

## [major] The same status pill draws Veyviz's own shapes on one screen and Google's Material glyphs on the next

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/design-system/components/Icon.tsx:29-32
- what the owner experiences: Two different sets of drawings for the same things, sometimes in the same row. The camera pill on the site page and the camera pill on the camera page are different pictures of the same state, with different stroke weights and different fills, so they do not read as the same badge — and the marks the app was designed around are sitting in the repo unused.
- fix: Do the swap at the source tables, not screen by screen: cameraDetailProjection.ts:134-137 → 'live'/'camera-unavailable'/'attention'/'help'; previewPolicy.ts:47-69 → 'camera-unavailable'/'play'/'attention'; ResourceBoundary.tsx:54 → 'check'; TopBar.tsx:44,53 → 'person'/'back'; routes.ts:51-57 → the five design names, and change AppTabs.tsx:47 to `<Icon>`. Every one of those keys already exists in icons.ts and react-native-svg is already imported by Icon.tsx:3, so no native rebuild is needed. Then delete the Material fallback at Icon.tsx:29-32 so the split cannot return.

## [major] Three tabs build the design's search box out of a form field, so the app has no search affordance anywhere

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/design-system/components/TextField.tsx:30-38 (used at live/LiveGridScreen.tsx:427-432, alerts/AlertsListScreen.tsx:135-137, insights/LnprListScreen.tsx:158-163)
- what the owner experiences: On three tabs the owner meets a grey caption floating above an empty rectangle, which reads as a form to fill in rather than a box to type into. The magnifying glass that says 'search here' is absent from the entire app. And Alerts has a search box the design never gave it, sitting where the design put a wider Filter button.
- fix: Add one `SearchField` to design-system/components — `surface2` fill, radius 12, height 42, the design's 'search' glyph (icons.ts:39) leading, the words as `placeholder` not `label` — and use it at LiveGridScreen.tsx:428, LnprListScreen.tsx:159. On Alerts, drop the search field (AlertsListScreen.tsx:135-137) and restore the design's header: title + sub-line on the left, Insights tile + labelled 'Filter' pill on the right. Leave TextField alone; it is a form field and the sign-in screens need it as it is.

## [major] Nobody audited the recording player: it is a v1 screen inside the v2 app and it names an internal service on screen

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/native/media/NativeRecordingVideoSurface.tsx:58-61 (mounted by redesign-v2/more/RecordingPlayerScreen.tsx:90-91)
- what the owner experiences: Tapping a recording drops the owner into a screen from a different product: different colours, different typeface, an all-caps green label, two ways back stacked on each other, and a sentence at the bottom that names an internal piece of Veyviz plumbing. It also never says which camera or which moment they are watching.
- fix: Delete the footer sentence at lines 58-61 outright — 'media proxy' is an internal service name and the house rule forbids it; nothing about the transport belongs on the owner's screen. Replace the hard-coded hexes with theme tokens and set fontFamily on the four text styles. Replace 'SECURE RECORDING / Protected playback' with the recording's own camera name and time (RecordingPlayerScreen already has the recordingId and RecordingCard already projects both). Drop the local Close button and let the shared back-header from finding 4 carry the exit.

## [major] Every list says "there is more" the same way, but only three of six offer a way to reach it

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:113-125
- what the owner experiences: The app tells the owner, in identical words, that it is holding something back — and on half the screens that sentence is a dead end with no button under it. Learning that 'more not loaded' means 'press Show older' on Alerts makes it worse on Recordings, where the same sentence means 'you cannot get there'.
- fix: Move the button next to the sentence that raises it: give ResourceBoundary optional `hasMore`/`onLoadMore`/`loadingMore` props and render the 'Show older' SecondaryButton immediately under the banner at ResourceBoundary.tsx:125. Then delete the three hand-rolled footers, and give useRecordings.ts and the Attention Centre the page cursor useNotifications.ts:69 already implements. One shape, one place, and a screen physically cannot ship the sentence without the button again.

## [major] Number plates render in full on both screens that show them, while the app withholds far less sensitive things

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:334 (and insights/VehicleVisitDetailScreen.tsx:125)
- what the owner experiences: Anyone glancing at the phone reads complete, identifiable vehicle registrations off the list without a tap. On the same screen the app refuses to show a watchlist confidence figure — so its privacy posture is stricter about a number nobody can act on than about the one piece of personal data on the page.
- fix: Mask by default in the projection and reveal on demand: in lnprProjection.ts return both the masked form ('KA05 •• ••31') and the full text, render the masked form at LnprListScreen.tsx:334, and put a `reveal`/`conceal` press target on the detail screen only (VehicleVisitDetailScreen.tsx:125) using the icons already at icons.ts:75,78. Because the design draws them in full, get this confirmed as a product decision before building — but do not ship a search result list of full registrations by default.

## [minor] The app's one analytics door is a bordered tile on Home, a bare glyph on three tabs, and missing on the fifth

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/design-system/components/IconButton.tsx:23-32 (call sites home/components/HomeHeader.tsx:159-161 vs live/LiveGridScreen.tsx:434, alerts/AlertsListScreen.tsx:138, insights/LnprListScreen.tsx:162)
- what the owner experiences: The button that opens the whole numbers view looks like a real button on Home and like faint grey decoration on Live, Alerts and Plates — and disappears entirely on More. The owner learns it as a button in one place and then cannot see it in the three places they would most use it.
- fix: Give IconButton an optional `filled` prop applying `backgroundColor: theme.color.surface`, `borderWidth: 1`, `borderColor: theme.color.border`, `borderRadius: theme.radius.md` and `color: theme.color.text`, pass it from InsightsButton (InsightsOverlay.tsx:39) so all four call sites get the design's tile at once, and delete ChromeButton from HomeHeader.tsx:22-36. Use the same `filled` for the Live/Plates filter buttons, which the design draws the same way.

## [minor] Pushed screens cannot agree whether their title names the record or names the screen

- lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:274 (versus live/CameraDetailScreen.tsx:47, home/SiteOverviewScreen.tsx:103, insights/VehicleVisitDetailScreen.tsx:89)
- what the owner experiences: Arriving at a camera, the top of the screen says which camera. Arriving at an alert — often straight from a notification, with no memory of what was tapped — the top of the screen says 'Alert detail', and the owner has to read down the page to find out which alert they are looking at.
- fix: Settle on naming the record. At AlertDetailScreen.tsx:274 pass the alert's own title (`model.title`, already humanised by alertProjection) and at VehicleVisitDetailScreen.tsx:89 pass the plate. The design's overlay header carries a small grey eyebrow above the title for the category (dc.html:1006, 'Vehicles · LNPR' over 'Plate activity') — add that as an optional `eyebrow` prop on the shared back-header from finding 4 so the kind and the record both fit.
