# Veyviz Mobile v2 — Screen Inventory

Full screen set (designed from zero). ✅ = built in the batch-1 prototype; ▫ = specified, later batch.

## A — Access & onboarding

- ✅ A1 Splash / secure bootstrap
- ✅ A2 Account discovery
- ✅ A3 Password login
- ✅ A4 Fingerprint enrollment prompt
- ✅ A5 Fingerprint unlock (+ password fallback)
- ✅ A6 Account / workspace switcher
- ▫ A7 Site / scope setup (first-use)

## B — Home & portfolio

- ✅ B1 **Portfolio Home** (scope header · greeting/summary · Needs your attention · portfolio status · live favorites · recent incidents · business cards · quick access)
- ✅ B2 Business / property overview (status · sites · online · responsible contact)
- ✅ B3 Site overview (live hero · quick actions · incidents · cameras · recent events)
- ✅ B4 Attention center (as Alerts tab + Home priority section)

## C — Live

- ✅ C1 Live grid (adaptive 2-col phone / 3-col tablet, truthful states)
- ✅ C2 Fullscreen live (state, retry, camera name/location)
- ✅ C3 Camera detail (human location chain · health · recent alerts · recordings · open live)

## D — Alerts & evidence

- ✅ D1 Alerts list (severity summary, cards with evidence thumb, filter)
- ✅ D2 Alert detail (large still auto-visible, Open Live / View Video)
- ✅ D3 Evidence viewer · ▫ D4 Alert action sheet

## E — Recordings

- ✅ E1 Recordings list (thumbnails · duration · Ready/Preparing/Expired · time windows) · ▫ E2 Recording player

## F — Insights

- ✅ F1 Insights home (alerts trend · camera availability · vehicle activity · watchlist)
- ▫ F2 Alert insights · ▫ F3 Camera insights · ▫ F4 Occupancy · ▫ F5 LNPR list · ▫ F6 Vehicle visit detail · ▫ F7 Watchlist activity

## G — More, reports & settings

- ✅ G1 More hub
- ✅ G2 Notifications (unread/read · human summary · deep-link) · ✅ G3 Reports (queued→delivered statuses · Send a report) · ✅ G4 Settings (appearance · fingerprint unlock toggle · require-unlock-after) · ▫ G5 Help & support

Data states implemented across screens: `loading · empty · ready · partial · stale · offline ·
denied · unavailable · error · success` (shown truthfully where applicable — e.g. paused live,
camera unavailable, evidence being prepared, cameras offline).

---

# Feature-definition contract — Home & portfolio group (batch 1)

| Feature                   | Purpose                                       | Screen / component     | UX inputs                                     | UX outputs                                        | Constraints                           | Edge cases / states                                      | Visibility                          | Success criterion                                     |
| ------------------------- | --------------------------------------------- | ---------------------- | --------------------------------------------- | ------------------------------------------------- | ------------------------------------- | -------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------- |
| Scope header              | Show current portfolio scope, let user narrow | TopBar + ScopeSelector | tap, current scope                            | scope label; opens scope sheet                    | human names only, no IDs              | all-businesses·business·region·site·stale                | Always                              | User always knows the scope in view                   |
| Greeting & summary        | One-line reassurance / status                 | Home header            | account, time, portfolio roll-up              | "3 sites need attention" plain summary            | ≤4 sizes, value>label                 | all-clear·attention·offline·stale                        | Always                              | Reads status in one glance                            |
| Needs your attention      | Surface what to act on first                  | AttentionCard list     | alerts, offline, watchlist, anomalies         | ranked cards → Alert detail / Live                | thumb zone, icon+text+color           | urgent·attention·watchlist·empty(all clear)·stale        | Always (empty = reassuring)         | User identifies top issue + opens evidence in one tap |
| Portfolio status          | At-a-glance health                            | MetricCard row         | online/total, open alerts, sites needing attn | 3 metrics, values dominant                        | tabular nums, no dead stats grid      | unknown≠0·partial·stale                                  | Always                              | Health understood in ~1s                              |
| Live favorites            | Fast live verification                        | CameraPreviewCard      | favorite cameras, connectivity                | previews w/ live/paused/recovering/unavailable    | no blank black cards; scrim on labels | live·connecting·paused(offscreen)·recovering·unavailable | Visible when live capability exists | Opens fullscreen live in one tap                      |
| Recent incidents          | What changed recently                         | Home list rows         | recent events                                 | compact time-stamped rows → detail                | freshness label, human copy           | empty·stale·partial                                      | Always                              | User sees what changed since last check               |
| Business / property cards | Portfolio breakdown & entry                   | BusinessCard           | businesses, per-business roll-up              | cards w/ online + open + tone → business overview | 60/30/10, capability-aware            | all-clear·attention·urgent·watchlist                     | Always                              | Spots the business needing attention & drills in      |
| Quick access              | Jump to Insights / Reports                    | SectionHeader actions  | tap                                           | navigates to Insights / More                      | no duplicated actions                 | —                                                        | Visible when capability exists      | Reaches deeper tools without hunting                  |
| Five-tab navigation       | Move between primary areas                    | BottomNavigation       | tab tap                                       | active tab screen; scope preserved                | 44px, one-handed, ≤5 tabs             | active·badge(unread)·disabled-hidden                     | Always                              | Any primary area reachable in one tap                 |
| Account/workspace switch  | Change portfolio scope/account                | AccountSwitcher sheet  | tap account                                   | active workspace; sign out                        | human names, thumb-zone sheet         | single·multi·sign-out                                    | Always                              | Switches account without IDs or confusion             |
