# UX Bug Register - 2026-04-14

## Purpose

This document is a working remediation register for the live UX audit of `https://app.veyviz.com`.

Use it to fix the issues. Each entry explains:

- what the issue was
- where it happened
- when it happened or what triggered it
- who it affected most
- why it likely happened
- where to start looking in code
- how to fix it
- how to verify the fix

## Audit Setup

- Audit date: 2026-04-14
- Audit target: live `https://app.veyviz.com`
- Auth model used during audit:
  - live public login flow
  - authenticated seeded local-E2E/demo-style sessions against the live host
- Persona count used: 12
- Countries represented: India, Germany, Brazil, Japan, UAE, UK, Singapore, South Africa, USA, Australia, France, Nigeria
- Generations represented: Gen Z, Millennial, Gen X, Boomer
- Device cohorts:
  - Mobile phone
  - Tablet portrait
  - Tablet landscape
  - Desktop
  - Large-screen desktop
- Core routes exercised:
  - `/en/login`
  - `/en`
  - `/en/alerts`
  - `/en/analytics`
  - `/en/live`
  - `/en/inventory`
  - `/en/settings`
  - `/en/iam`

## Persona Coverage

- India, 23, Gen Z, junior SOC analyst, impatient
- Germany, 46, Gen X, operations manager, structure-seeking
- Brazil, 62, Boomer, mall supervisor, cautious
- Japan, 34, Millennial, night-shift operator, detail-focused
- UAE, 41, Gen X, regional security lead, decisive
- UK, 31, Millennial, compliance manager, careful reader
- Singapore, 26, Gen Z, analytics associate, fast scanner
- South Africa, 58, Boomer, facility head, clutter-averse
- USA, 24, Gen Z, power user, keyboard-first
- Australia, 49, Gen X, control-room operator, speed-focused
- France, 36, Millennial, support analyst, feedback-sensitive
- Nigeria, 67, Boomer, executive reviewer, high-level and minimal

## Severity Legend

- `P1`: Blocks or materially degrades core task completion
- `P2`: Significant friction or clarity issue
- `P3`: Lower-severity confusion or trust issue

## Confidence Legend

- `High`: repeated across devices/personas and supported by screenshot or code evidence
- `Medium`: clearly plausible and observed, but may vary by role/session/environment

## How To Use This Register

1. Fix shell-level `P1` issues first because they affect every route.
2. Fix mobile/tablet behavior before polishing desktop visuals.
3. Fix shared components before patching route-level symptoms.
4. Run the validation checklist under each issue after every change.
5. Do not redesign the UI unless the fix explicitly calls for it. Most issues here are responsiveness, density, clarity, or recovery-state problems.

## Quick Triage Matrix

| ID | Severity | Main Surface | Main Devices | Most Affected Users | Likely Starting Areas |
| --- | --- | --- | --- | --- | --- |
| UX-001 | P1 | Mobile navigation sheet | Mobile | Older operators, low-confidence users | `apps/web/components/layout/top-bar.tsx`, `apps/web/components/layout/sidebar.tsx`, `apps/web/components/providers/effective-access-provider.tsx` |
| UX-002 | P1 | Top header overload | Mobile | Fast operators, thumb-first users | `apps/web/components/layout/top-bar.tsx` |
| UX-003 | P1 | Tap target sizing | Mobile, small tablet | Older users, tired users | `apps/web/components/layout/top-bar.tsx`, `apps/web/app/[locale]/alerts/page.tsx`, `keycloak/themes/veyviz/login/login.ftl` |
| UX-004 | P1 | Analytics density | Mobile | Analysts, reviewers, support staff | `apps/web/app/[locale]/analytics/page.tsx`, `apps/web/components/analytics/*` |
| UX-005 | P1 | Tablet portrait nav model | Tablet portrait | Managers, compliance, facility heads | `apps/web/components/layout/top-bar.tsx`, `apps/web/components/layout/app-shell.tsx` |
| UX-006 | P1 | Tablet page density | Tablet | Compliance, analytics, operations | `apps/web/app/[locale]/alerts/page.tsx`, `apps/web/app/[locale]/analytics/page.tsx`, `apps/web/app/[locale]/settings/page.tsx`, `apps/web/app/[locale]/iam/page.tsx`, `apps/web/app/[locale]/inventory/page.tsx` |
| UX-007 | P2 | Technical error copy | All | Non-technical operators | `apps/web/components/providers/effective-access-provider.tsx`, route fetchers |
| UX-008 | P2 | Live unavailable state | All | Control room, site managers | `apps/web/components/live/live-grid.tsx`, `apps/web/app/[locale]/live/page.tsx` |
| UX-009 | P2 | Access denied recovery | All | Viewer roles, cautious supervisors | `apps/web/components/access-denied-state.tsx`, route gates |
| UX-010 | P2 | Sparse-data desktop layouts | Desktop, large screen | Executives, operators, power users | `apps/web/components/dashboard/hub-dashboard.tsx`, `apps/web/components/live/live-grid.tsx` |
| UX-011 | P2 | Empty options panel | Tablet, desktop | Support analysts, leads | `apps/web/components/layout/context-panel.tsx`, route context registration |
| UX-012 | P3 | Login handoff clarity | All | First-time users | `apps/web/app/[locale]/login/login-redirect-client.tsx`, `keycloak/themes/veyviz/login/login.ftl` |
| UX-013 | P3 | Locale continuity after auth | Mobile | English mobile users | `apps/web/lib/i18n.ts`, auth redirect handling |
| UX-014 | P3 | Weak denied-state CTA prominence | Mobile | Viewer roles, low-confidence users | `apps/web/components/access-denied-state.tsx` |

## Detailed Remediation Notes

### UX-001 - Mobile navigation sheet can open without the primary route list

- Severity: `P1`
- Confidence: `High`
- Status: Open
- Where this happened:
  - Surface: authenticated shell mobile navigation drawer
  - Routes: any authenticated route with the hamburger menu
  - Devices: mobile widths
  - Evidence: `../../artifacts/usability-mobile-interactions-20260414/mobile-nav-open.png`
- Who was affected most:
  - Brazil 62, Boomer, mall supervisor
  - Germany 46, Gen X, operations manager
  - South Africa 58, Boomer, facility head
- When it happened:
  - immediately after entering the authenticated shell on mobile
  - especially when the drawer was opened early, before the shell fully settled
- What the issue was:
  - the drawer showed branding and sign-out
  - the primary route list was missing
  - the app felt broken or incomplete
- Why it likely happened:
  - `Sidebar` hides nav items while `accessLoading` is true
  - sign-out still renders even if the main route list is empty
  - mobile can open the nav sheet before access/menu state resolves
- Likely implementation areas:
  - `apps/web/components/layout/sidebar.tsx`
  - `apps/web/components/layout/top-bar.tsx`
  - `apps/web/components/providers/effective-access-provider.tsx`
- Suggestion on how to fix:
  - do not render an empty nav shell during access loading
  - show either a loading skeleton, a short loading state, or cached previous items
  - if zero primary items remain after loading, show an explicit explanation instead of a blank drawer
  - consider disabling the nav trigger until menu/access state is known
- Validation after fix:
  - mobile widths `360x800`, `390x844`, `412x915`
  - open nav immediately after login, after hard refresh, and under slow network
  - confirm the first viewport always contains route links or a deliberate loading/empty state

### UX-002 - Mobile header chrome is overcrowded

- Severity: `P1`
- Confidence: `High`
- Status: Open
- Where this happened:
  - Surface: global top bar
  - Routes: dashboard, alerts, analytics, live, settings
  - Devices: mobile
  - Evidence: `../../artifacts/usability-baseline-20260414/mobile-dashboard.png`
- Who was affected most:
  - USA 24, Gen Z, power user
  - Australia 49, Gen X, control-room operator
  - Nigeria 67, Boomer, executive reviewer
- When it happened:
  - on first authenticated view
  - on task-focused pages where users expected content immediately
- What the issue was:
  - menu, site selector, locale, theme, options, profile, and PWA feedback all competed at once
  - users had to parse controls before seeing the page itself
- Why it likely happened:
  - the mobile header keeps too many desktop-era controls visible
  - most controls have equal visual weight
  - the site selector takes a full-width row while the rest still crowd the top cluster
- Likely implementation areas:
  - `apps/web/components/layout/top-bar.tsx`
- Suggestion on how to fix:
  - define a mobile-specific priority order
  - keep only navigation, site selector, and profile visible by default
  - move locale, theme, PWA, and contextual options into one overflow pattern
  - reduce repeated rounded-button chrome on phone
- Validation after fix:
  - verify no cramped wrapping or control collisions on `360x800`, `390x844`, `412x915`
  - confirm the first meaningful page content appears higher in the viewport

### UX-003 - Several touch targets are too small for mobile and small-tablet use

- Severity: `P1`
- Confidence: `High`
- Status: Open
- Where this happened:
  - Surface: login, alerts filters, top bar, small utility actions
  - Routes:
    - `/en/login`
    - `/en/alerts`
    - authenticated shell header
  - Devices: mobile and small tablet
  - Evidence:
    - `../../artifacts/usability-baseline-20260414/mobile-login.png`
    - `../../artifacts/usability-baseline-20260414/mobile-alerts.png`
- Who was affected most:
  - Brazil 62, Boomer, mall supervisor
  - South Africa 58, Boomer, facility head
  - Japan 34, Millennial, night-shift operator
- When it happened:
  - while using the app one-handed
  - while tapping small inline controls under fatigue or speed
- What the issue was:
  - missed taps and low-confidence tapping on eye-toggle, forgot-password, chips, and compact icon actions
- Why it likely happened:
  - several controls are rendered around `32px` to `40px` instead of thumb-friendly sizes
  - compact desktop sizing is reused on mobile
  - inline links do not get padded hit areas
- Likely implementation areas:
  - `apps/web/components/layout/top-bar.tsx`
  - `apps/web/app/[locale]/alerts/page.tsx`
  - `keycloak/themes/veyviz/login/login.ftl`
  - `keycloak/themes/veyviz/login/resources/css/login-v20260414b.css`
- Suggestion on how to fix:
  - enforce a minimum `44x44` tap target for mobile and tablet
  - enlarge small header controls, the forgot-password area, the password eye toggle, and compact filter chips
  - add spacing between adjacent targets
- Validation after fix:
  - verify all tappable controls meet at least `44x44`
  - test with touch emulation and, if possible, a real touch device

### UX-004 - Analytics is too dense on mobile

- Severity: `P1`
- Confidence: `High`
- Status: Open
- Where this happened:
  - Surface: analytics page
  - Route: `/en/analytics`
  - Devices: mobile
  - Evidence: `../../artifacts/usability-baseline-20260414/mobile-analytics.png`
- Who was affected most:
  - Singapore 26, Gen Z, analytics associate
  - UK 31, Millennial, compliance manager
  - Nigeria 67, Boomer, executive reviewer
- When it happened:
  - on first load of analytics on phone
  - during normal scroll through the full stack of charts and panels
- What the issue was:
  - too much information at once
  - weak prioritization of what matters first
  - small text and long vertical scroll depth
- Why it likely happened:
  - analytics defaults most sections to visible
  - a desktop information model is being reused on mobile
  - there is not enough progressive disclosure
- Likely implementation areas:
  - `apps/web/app/[locale]/analytics/page.tsx`
  - `apps/web/components/analytics/*`
- Suggestion on how to fix:
  - create a mobile summary mode
  - first viewport should show only the highest-value summary blocks
  - move secondary sections behind accordions, tabs, or explicit "View more" actions
  - keep heavy charts and directory-style data off the initial mobile render path
- Validation after fix:
  - mobile widths `360x800`, `390x844`
  - confirm first viewport shows a digestible summary, not a full analytics wall
  - confirm key labels remain legible without zoom

### UX-005 - Tablet portrait still behaves like a mobile overlay model

- Severity: `P1`
- Confidence: `High`
- Status: Open
- Where this happened:
  - Surface: authenticated shell navigation on tablet portrait
  - Routes: all authenticated routes
  - Devices: tablet portrait
  - Evidence: `../../artifacts/tablet-dashboard-portrait.png`
- Who was affected most:
  - UK 31, Millennial, compliance manager
  - UAE 41, Gen X, regional lead
  - South Africa 58, Boomer, facility head
- When it happened:
  - while switching pages repeatedly in portrait orientation
- What the issue was:
  - a blocking navigation sheet instead of a tablet-appropriate navigation model
  - context loss every time the user switched sections
- Why it likely happened:
  - persistent sidebar only appears at `xl`
  - portrait tablets fall into the mobile drawer pattern instead of a distinct tablet model
- Likely implementation areas:
  - `apps/web/components/layout/app-shell.tsx`
  - `apps/web/components/layout/top-bar.tsx`
- Suggestion on how to fix:
  - create a tablet-specific nav mode between mobile and desktop
  - good options: compact persistent rail, partially docked drawer, or anchored sheet that preserves page context
- Validation after fix:
  - test `768x1024` and `820x1180`
  - switch across dashboard, alerts, analytics, live, and settings
  - confirm page changes do not require a full blocking overlay every time

### UX-006 - Tablet pages still feel like compressed desktop instead of tablet-native UI

- Severity: `P1`
- Confidence: `High`
- Status: Open
- Where this happened:
  - Surfaces: alerts, analytics, settings, IAM, inventory
  - Devices: tablet portrait and tablet landscape
  - Evidence:
    - `../../artifacts/tablet-alerts.png`
    - `../../artifacts/tablet-dashboard-landscape.png`
    - `../../artifacts/usability-baseline-20260414/tablet-settings.png`
    - `../../artifacts/usability-baseline-20260414/tablet-analytics.png`
- Who was affected most:
  - compliance-heavy users
  - analytics reviewers
  - operations leads
- When it happened:
  - during ordinary browsing on tablet
  - especially on pages with many filters, chips, tables, or dialogs
- What the issue was:
  - dense controls and metadata
  - too many desktop-like elements packed into tablet layouts
  - dialogs and content areas felt either cramped or oversized
- Why it likely happened:
  - most route layouts mainly distinguish between phone and large desktop
  - tablet-specific layout rules are limited
  - desktop tables, headers, and dialogs survive into tablet view with little simplification
- Likely implementation areas:
  - `apps/web/app/[locale]/alerts/page.tsx`
  - `apps/web/app/[locale]/analytics/page.tsx`
  - `apps/web/app/[locale]/settings/page.tsx`
  - `apps/web/app/[locale]/iam/page.tsx`
  - `apps/web/app/[locale]/inventory/page.tsx`
- Suggestion on how to fix:
  - define a deliberate tablet layout strategy instead of "smaller desktop"
  - reduce simultaneous controls in headers
  - convert dense tables into stacked summary rows where possible
  - move secondary actions into menus
  - widen interactive controls and reduce control clutter
- Validation after fix:
  - test `768x1024`, `834x1112`, and `1024x768`
  - verify routing, filtering, editing, and dialog use without visual crowding

### UX-007 - Technical error messaging leaks implementation detail to end users

- Severity: `P2`
- Confidence: `High`
- Status: Open
- Where this happened:
  - Surface: shared access loading and route-level fetch failures
  - Devices: all
  - Evidence:
    - `../../artifacts/usability-baseline-20260414/mobile-dashboard.png`
    - `../../artifacts/usability-baseline-20260414/desktop-dashboard.png`
- Who was affected most:
  - non-technical operators
  - support staff triaging issues without engineering context
  - executives reviewing from phone
- When it happened:
  - when shared access or route data returned `401`, `403`, or another non-OK response
  - during session drift, permission failures, or data fetch problems
- What the issue was:
  - raw messages such as `Request failed with status 401`
  - no explanation of user impact
  - no clear next action
- Why it likely happened:
  - shared error handling passes raw exception messages through to the UI
  - status codes are exposed without user-friendly translation
- Likely implementation areas:
  - `apps/web/components/providers/effective-access-provider.tsx`
  - route-specific fetchers such as forensics/watchlist and other page loaders
- Suggestion on how to fix:
  - map technical failures to user-facing error states
  - recommended pattern:
    - what happened
    - what is affected
    - what the user can do now
  - keep raw status codes in logs or telemetry, not in user-facing copy
- Validation after fix:
  - simulate `401`, `403`, and network failures
  - confirm the UI shows human guidance without raw status strings

### UX-008 - Live view error state is only partially actionable

- Severity: `P2`
- Confidence: `High`
- Status: Open
- Where this happened:
  - Surface: live monitoring page
  - Route: `/en/live`
  - Devices: mobile, tablet, desktop
  - Evidence:
    - `../../artifacts/usability-baseline-20260414/mobile-live.png`
    - `../../artifacts/usability-baseline-20260414/desktop-live.png`
- Who was affected most:
  - Australia 49, control-room operator
  - UAE 41, regional lead
  - Nigeria 67, executive reviewer
- When it happened:
  - when live data or streams were unavailable
  - when the page had an error but still looked partly interactive
- What the issue was:
  - the page showed a banner plus the normal filters and shell
  - users could not easily tell whether to wait, retry, change filters, or escalate
- Why it likely happened:
  - `LiveGrid` keeps standard filters and containers visible even when data fetches fail
  - the unavailable state is presented as a banner, not a full recovery state
- Likely implementation areas:
  - `apps/web/components/live/live-grid.tsx`
  - `apps/web/app/[locale]/live/page.tsx`
- Suggestion on how to fix:
  - switch from "normal page with banner" to a proper recovery state when live data is unavailable
  - include clear title, impact summary, retry action, and optional fallback action
  - only keep filters visible if they are genuinely useful during failure
- Validation after fix:
  - simulate unavailable live data
  - confirm the page offers at least one obvious recovery action
  - confirm users are not left with a broken-feeling half-interactive view

### UX-009 - Access denied states are visually clean but operationally weak

- Severity: `P2`
- Confidence: `High`
- Status: Open
- Where this happened:
  - Surfaces: IAM, settings, inventory, and other protected routes depending on role
  - Devices: all
  - Evidence:
    - `../../artifacts/usability-baseline-20260414/mobile-settings.png`
    - `../../artifacts/usability-baseline-20260414/desktop-settings.png`
- Who was affected most:
  - viewer roles
  - cautious supervisors
  - support staff trying to recover from permission issues
- When it happened:
  - when the authenticated user lacked permission for the target route
- What the issue was:
  - the denied screen offered only a basic way back
  - it did not explain whether the issue was expected, temporary, or misconfigured
  - it did not offer a good next step
- Why it likely happened:
  - `AccessDeniedState` is intentionally minimal and generic
  - route pages mostly pass a title, message, and return link only
- Likely implementation areas:
  - `apps/web/components/access-denied-state.tsx`
  - `apps/web/components/layout/menu-route-gate.tsx`
  - protected routes such as `iam`, `settings`, and `inventory`
- Suggestion on how to fix:
  - add contextual recovery actions such as:
    - `Request access`
    - `Open allowed section`
    - `Contact administrator`
    - `Go back`
  - include a short explanation of whether the role allows the page
- Validation after fix:
  - test with limited-permission sessions
  - confirm the page offers a clear next step on both mobile and desktop

### UX-010 - Sparse-data desktop layouts waste too much space

- Severity: `P2`
- Confidence: `High`
- Status: Open
- Where this happened:
  - Surfaces: dashboard and live
  - Devices: desktop and large-screen desktop
  - Evidence:
    - `../../artifacts/usability-baseline-20260414/desktop-dashboard.png`
    - `../../artifacts/usability-baseline-20260414/desktop-live.png`
- Who was affected most:
  - executives
  - control-room operators
  - desktop power users
- When it happened:
  - when content or data volume was low
  - on large screens where the layout still reserved large empty areas
- What the issue was:
  - unused space made the app feel incomplete rather than intentionally minimal
  - primary content did not expand to use available room
- Why it likely happened:
  - layout regions appear fixed around an ideal "full data" state
  - sparse states do not rebalance or expand primary content
- Likely implementation areas:
  - `apps/web/components/dashboard/hub-dashboard.tsx`
  - `apps/web/components/live/live-grid.tsx`
- Suggestion on how to fix:
  - make sparse-data states adaptive
  - collapse empty rails or low-value placeholders
  - let the main content area expand when data volume is low
- Validation after fix:
  - test desktop widths `1366`, `1440`, and `1920`
  - confirm layouts remain balanced when there is little data

### UX-011 - Empty contextual options panel feels like dead UI

- Severity: `P2`
- Confidence: `Medium`
- Status: Open
- Where this happened:
  - Surface: context/options panel
  - Routes: especially `/en/live`
  - Devices: tablet and desktop
  - Evidence:
    - live route audit notes
    - current code path renders `No options for this page.`
- Who was affected most:
  - France 36, support analyst
  - UAE 41, regional lead
  - UK 31, compliance manager
- When it happened:
  - when the options trigger was available but no meaningful page options existed
- What the issue was:
  - users opened a panel and got `No options for this page.`
  - the trigger felt like dead UI or a placeholder
- Why it likely happened:
  - the shell exposes the options panel pattern even when a route has no useful registered panel content
  - the shared component falls back to a generic empty message
- Likely implementation areas:
  - `apps/web/components/layout/context-panel.tsx`
  - route-level `useRegisterContextPanel(...)` usage
- Suggestion on how to fix:
  - hide or disable the options trigger when no panel content exists
  - or replace the empty message with useful help/status content
  - do not invite users into a panel that has no job
- Validation after fix:
  - on routes with no options, confirm the trigger is absent or intentionally explained
  - on routes with options, confirm the trigger always leads to meaningful content

### UX-012 - The login handoff is still conceptually opaque to first-time users

- Severity: `P3`
- Confidence: `Medium`
- Status: Open
- Where this happened:
  - Surface: login entry and redirect into the IdP
  - Routes:
    - `/en/login`
    - Keycloak login route
  - Devices: all
  - Evidence: `../../artifacts/usability-baseline-20260414/desktop-login.png`
- Who was affected most:
  - first-time users
  - low-confidence users
  - executives who are not interested in auth architecture
- When it happened:
  - during first sign-in or after session expiry
- What the issue was:
  - users could sign in, but it was not always obvious whether Veyviz itself was authenticating them or handing them to corporate identity
- Why it likely happened:
  - the flow is technically clean but conceptually silent
  - the redirect page and IdP page do not explicitly explain the relationship in plain language
- Likely implementation areas:
  - `apps/web/app/[locale]/login/login-redirect-client.tsx`
  - `keycloak/themes/veyviz/login/login.ftl`
- Suggestion on how to fix:
  - add one short plain-language explanation such as:
    - `You are being redirected to your organization's secure sign-in provider.`
  - do not redesign the page
  - keep the explanation short and near the redirect state or login intro
- Validation after fix:
  - ask a first-time user to describe what is happening during sign-in
  - confirm they understand that organization credentials are handled by the identity provider

### UX-013 - Locale continuity across auth needs verification and possible hardening

- Severity: `P3`
- Confidence: `Medium`
- Status: Open
- Where this happened:
  - Surface: locale persistence from login through authenticated landing
  - Devices: mobile
  - Evidence:
    - one cohort report of English entry leading to Arabic post-login state
- Who was affected most:
  - English-speaking mobile users
  - anyone relying on deterministic language continuity
- When it happened:
  - after login redirect completion in at least one mobile cohort
- What the issue was:
  - the app appeared to change language unexpectedly after sign-in
- Why it likely happened:
  - locale resolution has several inputs:
    - route locale
    - locale cookie
    - tenant default locale
    - claims-derived locale
  - auth redirect and post-login routing may not preserve the originally intended locale strongly enough
- Likely implementation areas:
  - `apps/web/lib/i18n.ts`
  - `apps/web/app/[locale]/login/login-redirect-client.tsx`
  - auth callback and locale cookie persistence logic
- Suggestion on how to fix:
  - make locale precedence explicit for auth flows
  - preserve the route locale through login and callback
  - only fall back to tenant or claims defaults when the route and user choice are absent
  - add automated verification for locale persistence across login redirects
- Validation after fix:
  - test `/en/login` and `/ar/login`
  - confirm post-login landing respects the original route locale
  - test with locale cookie absent, present, and conflicting

### UX-014 - Recovery CTAs inside denied states are not prominent enough on mobile

- Severity: `P3`
- Confidence: `Medium`
- Status: Open
- Where this happened:
  - Surface: access denied and permission-blocked states on smaller screens
  - Devices: mobile
  - Evidence: `../../artifacts/mobile-audit/japan-millennial-night-inventory.png`
- Who was affected most:
  - viewer roles
  - low-confidence users
- When it happened:
  - when the user hit a denied route on phone
- What the issue was:
  - the state technically offered a way out
  - the CTA did not visually dominate enough to act as a recovery path
- Why it likely happened:
  - `AccessDeniedState` is balanced for desktop
  - on mobile, the recovery action does not gain enough visual priority relative to the rest of the layout
- Likely implementation areas:
  - `apps/web/components/access-denied-state.tsx`
- Suggestion on how to fix:
  - keep the same state design, but strengthen the mobile CTA
  - make the button larger, earlier in the viewport, and slightly more explanatory
  - ensure the first recovery action is visible without scroll on common phone heights
- Validation after fix:
  - test phone heights around `667`, `740`, and `844`
  - confirm the main recovery action is visible in the first viewport

## Prioritized Implementation Order

1. Fix mobile navigation rendering and mobile header overload.
2. Raise tap-target sizing on login, chips, header controls, and compact actions.
3. Introduce tablet-native shell behavior and tablet-specific layout density rules.
4. Create a mobile summary mode for analytics.
5. Replace technical failure copy with guided recovery states.
6. Improve live unavailable states and access-denied recovery paths.
7. Clean up desktop sparse-data balancing.
8. Harden locale continuity across auth.
9. Add brief login handoff clarification copy.

## Suggested Acceptance Checks

- Mobile navigation always exposes primary routes or a deliberate loading state.
- Mobile header prioritizes task content over secondary chrome.
- All phone/tablet tappable controls meet a `44x44` minimum.
- Analytics first mobile viewport shows a digestible summary instead of a full dashboard wall.
- Tablet portrait no longer relies on a fully blocking mobile nav pattern for routine switching.
- Tablet layouts feel intentionally simplified, not just scaled down.
- Raw HTTP status strings are not shown to normal users.
- Live unavailable state offers a clear recovery path.
- Access denied states include at least one useful next step.
- Locale remains stable from login entry route through first authenticated landing.

## Notes For Engineering

- Start with shared shell components before page-specific rewrites:
  - `apps/web/components/layout/top-bar.tsx`
  - `apps/web/components/layout/sidebar.tsx`
  - `apps/web/components/layout/app-shell.tsx`
  - `apps/web/components/layout/context-panel.tsx`
  - `apps/web/components/access-denied-state.tsx`
- Then move to the heaviest route surfaces:
  - `apps/web/app/[locale]/analytics/page.tsx`
  - `apps/web/app/[locale]/alerts/page.tsx`
  - `apps/web/app/[locale]/settings/page.tsx`
  - `apps/web/components/live/live-grid.tsx`
- Do not redesign the login visual identity while fixing login responsiveness or touch ergonomics. The issue set here is mostly behavior, density, and clarity.
