# Where the build departs from the design

Found 2026-07-27 by reading the prototype source and screenshots directly, after the
product owner said the app "is not how it was designed". Every item below is verified
against `Veyviz Mobile v2.dc.html`, not inferred from the plans or the copy spec.

**Why these were missed.** The nine implementation plans, the extracted copy spec, and
every agent brief were built from _words_ — the strings the prototype renders. Nobody
opened the prototype's own markup or the ten screenshots in `screenshots/`. Copy
matching says nothing about structure, hierarchy, or navigation, so all of this passed
every test and every review.

## Status, 2026-07-28

Items 1–5 and 7 are **fixed**. Item 6 is **open**. Items 8–12 were added on
2026-07-28 after reading the whole design bundle rather than two files of it —
see "What the rest of the bundle said" below.

| #   | Item                                         | State                                            |
| --- | -------------------------------------------- | ------------------------------------------------ |
| 1   | Bottom navigation                            | Fixed — Plates is the fourth tab                 |
| 2   | Insights is a top-bar overlay                | Fixed — one overlay, four top-bar buttons        |
| 3   | Icons are Material, not the design's paths   | **Half done** — see item 3 below                 |
| 4   | Settings has no Appearance                   | Fixed — Appearance section, Theme row            |
| 5   | Theme follows the system                     | Fixed — defaults light, owner chooses, persisted |
| 6   | Portfolio Home vs its screenshot             | **Open** — six sub-items below, plus item 8      |
| 7   | Alerts leaks identifiers                     | Fixed — registry names win, keys become words    |
| 8   | Home is missing 3 of its 8 required sections | **Open**                                         |
| 9   | No list anywhere pulls to refresh            | **Open**                                         |
| 10  | Reduced motion is dead wiring                | **Open**                                         |
| 11  | Alerts has no search field                   | **Open**                                         |
| 12  | `BusinessCard` was never built               | **Open**                                         |

Not listed originally, found while fixing item 2 and left open: the design's
Alerts screen carries a search field and a Filter icon beside the Insights
button (prototype line 322), the same row Plates and Live have. Alerts still has
a `Filter` text button in the body and no search. Filter itself is screen D4,
which no plan has built.

## 1. The bottom navigation is wrong — structural

`Veyviz Mobile v2.dc.html` line 1315 defines the tab bar once, explicitly:

```js
const tabDef = [
  ['home',   'Home',   ...],
  ['live',   'Live',   ...],
  ['alerts', 'Alerts', ...],
  ['plates', 'Plates', ...],   // <- NOT Insights
  ['more',   'More',   ...],
];
```

There is no `tabInsights` anywhere in the prototype. `tabPlates: s.tab==='plates'`
(line 1410) is the fourth tab, and `goPlates` (line 1431) is how it is reached.

The build has an **Insights** tab in that slot and no Plates tab. This is wired into
`navigation/AppTabs.tsx`, `navigation/tabs/InsightsTab.tsx`, `navigation/linking.ts`
(`lnpr: { tab: 'Insights', ... }`), `state/capability.ts`, and the plan set. All of it
assumes a tab the design does not have.

## 2. Insights is a top-bar overlay, not a tab

It is a 42x42 button with a 12px radius, on `--surface` with a `--border` hairline,
carrying `aria-label="Insights"` and this icon:

```
M4 20V10M10 20V4M16 20v-7M22 20H2
```

It calls `openAnalytics`, which opens an **overlay** (`overlayAnalytics`). The button
appears in the top bar of Home (line 217), Alerts (322), Live (383), and Plates (437),
usually beside a Filter button using `M3 5h18M6 12h12M10 19h4`.

## 3. Icons are the design's own SVG paths, not Material Icons — half done

Every tab and action icon is a hand-drawn path in the prototype - the plate icon is a
rect with three vertical strokes, More is three filled circles, Alerts is a bell drawn
as `M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z`. The build substitutes
`@expo/vector-icons/MaterialIcons` throughout, which is a different icon set with
different weights and shapes.

**Status 2026-07-28 — the foundation is in, the migration is not finished.**
`react-native-svg@15.12.1` is a dependency, `design-system/icons.ts` carries the
prototype's geometry verbatim on a 24x24 viewBox stroked in `currentColor`, and
`design-system/components/Icon.tsx` renders it through `SvgXml`.

But `Icon.tsx:29-32` still falls back to `MaterialIcons` for any name not in
`iconDocument`, and the component's own comment declares this deliberate migration
scaffolding so adoption can happen a screen at a time rather than as one atomic
repo-wide edit. **Eight files still import `MaterialIcons` directly and never reach
`Icon` at all:**

    alerts/components/AlertCard.tsx
    alerts/EvidenceViewerScreen.tsx
    auth/screens/BiometricEnrollmentScreen.tsx
    auth/screens/FingerprintUnlockScreen.tsx
    auth/WorkspaceSwitcherSheet.tsx
    home/components/AttentionCard.tsx
    home/components/HomeHeader.tsx
    more/MoreHubScreen.tsx

Until each of those switches to a design icon name, those screens keep Material
shapes. Done means: no `@expo/vector-icons` import anywhere under `redesign-v2/`, the
`Icon.tsx` fallback deleted, and its `name` prop narrowed from
`IconName | (string & {})` to `IconName` so a wrong name becomes a compile error
rather than a silent Material glyph. Nothing here is proven on a phone until the next
native rebuild, because `react-native-svg` is a native module.

## 4. Settings has no Appearance control

The prototype has an "Appearance" section (line 961) and a `toggleTheme` action
(line 1375) whose label reads `s.theme==='dark' ? 'Light' : 'Dark'`. The build's
`more/SettingsScreen.tsx` has no theme control at all.

## 5. The theme follows the system instead of the design's default

`RedesignV2App.tsx:236` uses `useColorScheme()`, so the app is dark whenever the phone
is. The prototype's own brand prop declares `defaultTheme: 'light'`, and the user
changes it in Settings - not by changing their phone.

## 6. Portfolio Home does not match its screenshot

Compare `screenshots/01-batch1.png` and `03-batch1.png` against the built screen.
The design has, and the build lacks:

- an avatar badge ("MG") beside the business name, with "All businesses" and a chevron
  underneath as the scope control - the build renders a bare "All sites" string
- a notification bell button at the top right
- a greeting using a person's name ("Good evening, Rajan"). The build shows the raw
  email, which also breaks the design system's own "human, owner-first" language rule
- the full summary line: "3 sites need your attention - everything else is running
  normally." The build truncates to "5 things need your attention."
- "2 urgent" in the danger colour, right-aligned in the section header. The build has
  "See all" there
- attention cards with a coloured left bar, a soft icon tile, an uppercase severity
  label ("URGENT" / "ATTENTION") with a relative time ("4 min ago"), a bold title, and
  an evidence footer ("Video + still evidence" / "No live feed available")

## 7. Alerts leaks identifiers and raw keys

Observed on the device: an alert row renders `cam-03` and `crowd_threshold_exceeded`.
DESIGN_SYSTEM.md forbids both - "Never: WHEP/SDP/ICE/SMTP, upstream service, camera
resource ID, agent ID, raw exceptions". Home resolves camera names correctly
("Corridor", "Gate Camera"), so Alerts is resolving names by a different path.

## Order to fix

1. ~~The tab bar.~~ Done. `navigation/routes.ts` defines Home, Live, Alerts,
   Plates, More; `navigation/tabs/PlatesTab.tsx` mounts the new
   `insights/PlatesNavigator.tsx`, which finally mounts `LnprListScreen` and
   `VehicleVisitDetailScreen` - both were written and tested with nothing
   rendering them. `InsightsTab.tsx` is deleted. Insights is
   `insights/InsightsOverlay.tsx`: one Modal above the tab navigator, opened by
   an `<InsightsButton />` in the top bar of Home, Alerts, Live and Plates.
   Notification and deep-link routes point at Plates.
2. ~~Alerts identifier leakage.~~ Done in `alerts/alertProjection.ts`, which the
   detail projection now reads through too. The camera registry names the
   camera and the row's own `cameraName` is only a fallback - never when it is
   the identifier repeated back. A title that is really a type key becomes
   words: `crowd_threshold_exceeded` reads "Crowd threshold exceeded".
3. ~~Settings Appearance, and default to light.~~ Done.
   `design-system/theme.ts` holds the scheme, defaults to `light`, and exposes
   `useThemeControl()`. Settings has an Appearance section whose Theme row names
   the theme it switches to. The choice is stored and read at boot.
   `useColorScheme()` is gone.
4. Portfolio Home structure against the screenshot. **Open.**
5. Icons. **Open** - the design's own SVG paths need `react-native-svg`, which
   this app does not depend on yet, so it is a dependency add and a native
   rebuild, not a swap of icon names.

**Read `screenshots/` before implementing any screen.** That is the whole lesson here.

---

# What the rest of the bundle said (read 2026-07-28)

Items 1–7 above were found by reading two sources: the prototype markup and
`DESIGN_SYSTEM.md`. The bundle has eleven. On 2026-07-28 the other nine were
read: `SCREEN_INVENTORY.md`, `INFORMATION_ARCHITECTURE.md`, `PRODUCT_CONTEXT.md`,
`BIOMETRIC_FLOW.md`, `github.md`, `uploads/SKILL.md`, the 30 KB redesign brief at
`uploads/veyviz_claude_android_mobile_redesign_prompt_v2_final.md`, and the three
`_ds/` design systems.

## Sources that turn out not to bind

- **`_ds/industry-*`, `_ds/modernist-*`, `_ds/nocturne-*`** are stock starter
  kits Claude Design ships with every project. `Veyviz Mobile v2.dc.html` links
  none of them — it loads Inter and JetBrains Mono and styles inline. Nothing to
  conform to. Do not "fix" the app toward Barlow, Archivo, or Phosphor icons.
- **`uploads/SKILL.md`** is the generic mobile-design skill, not Veyviz guidance.
- **`PRODUCT_CONTEXT.md:47` and the brief §12** put the code at
  `apps/mobile-next/src/redesign-v2/`. It lives at `apps/mobile/src/redesign-v2/`.
  Settled; not a gap.

## The conflict that matters: Insights tab vs Plates tab

`INFORMATION_ARCHITECTURE.md` lines 3–11, 34 and 53, and the brief §5.1, all name
the five tabs as **Home · Live · Alerts · Insights · More**. That is what the nine
plans were originally written from, and it is what item 1 above corrected _away_
from.

`github.md` — the design project's own sync note — is later and governs:

> ### Updated in this project
>
> - App-wide Analytics/Insights entry (chart icon by Filter) opening a global
>   **Insights overlay**.
> - Alerts taxonomy (Operational/Suspicious + severity), **LNPR "Plates" tab**,
>   tenant/site model.

The prototype markup agrees (`tabDef` at line 1315). **The build is right and
`INFORMATION_ARCHITECTURE.md` is stale.** Anyone reading that document alone will
"correct" the tab bar back to a shape the design abandoned. It has now done this
once.

## The conflict that must not be resolved in the design's favour

`SCREEN_INVENTORY.md` F7 and brief §F7 both ask the Watchlist screen to show a
**match score**. The repo's standing security position is that the score is
withheld end to end — never displayed, inferred, or approximated — and
`alerts/alertProjection.contract.test.mjs` asserts the field is absent
(`assert.equal('matchScore' in alert, false)`).

**Security governs. Do not add the score.** The design brief predates the
decision.

## 8. Portfolio Home stops at five of eight sections

Brief §B1 and the `SCREEN_INVENTORY.md` Home contract both require eight, in
order. `home/PortfolioHomeScreen.tsx` renders five:

| #   | Section                              | Built              |
| --- | ------------------------------------ | ------------------ |
| 1   | Scope header                         | yes — `HomeHeader` |
| 2   | Greeting and current summary         | yes                |
| 3   | `Needs your attention`               | yes                |
| 4   | Portfolio status metrics             | yes                |
| 5   | Live preview / favourite cameras     | **no**             |
| 6   | Recent incidents                     | **no**             |
| 7   | Business / property cards            | **no**             |
| 8   | Quick access to Insights and Reports | **no**             |

The Home plan is not at fault — `2026-07-26-veyviz-mobile-v2-home.md` specifies
sections 5 and 6 as H11 and H12, with the right copy and the right ordering
(`Needs your attention → Portfolio status → Live favorites → Recent activity`),
and records that `live/components/CameraPreviewCard.tsx` "exists uncommitted and
not wired here". The component was built; nothing ever mounted it on Home.

Section 7 needs `BusinessCard`, which is item 12.

## 9. Pull-to-refresh was missing from the lists that most need it — FIXED

Brief §D1 names pull-to-refresh explicitly for the Alerts list, and the words
"pull-to-refresh" / "RefreshControl" appear in **none of the nine plans**.

**Correction to the first version of this entry:** it claimed no list had it.
Wrong — Recordings, Notifications and Reports already did. The four that did not
were Alerts (the one the brief actually names), the Live grid, Plates, and Home.

**Fixed 2026-07-28.** `state/useRefreshControl.tsx` is the one implementation, and
all seven scrolling surfaces use it. Two things it corrected beyond the four
missing cases:

- the three that already had it built `RefreshControl` inline with no colours, so
  the spinner was platform-default grey rather than the product's blue. It is now
  themed from tokens like everything else.
- `useResource` has returned `{ reload, refreshing }` since it was written
  (`state/useResource.ts:78`) and **no screen ever read either**. `refreshing` is
  deliberately distinct from the loading state so a refresh never blanks the list
  the owner is reading.

Not yet proven on a device — it needs a signed-in session to pull against.

## 10. Reduced motion is wiring with nothing attached

Brief §3.8 requires honouring the OS reduce-motion setting.
`design-system/motion.ts` exports `resolveDuration(ms, reduceMotion)` — a correct
helper, hard-zeroing rather than shortening — and
`2026-07-26-veyviz-mobile-v2-foundation.md:550` has a test asserting it.

`resolveDuration` has **zero callers**, and nothing anywhere calls
`AccessibilityInfo.isReduceMotionEnabled()`. A phone set to reduce animation is
ignored. The helper and its test both pass while the feature does not exist —
the same shape of failure as the tab bar.

## 11. Alerts has no search field

Brief §D1 lists `search` alongside `Filter button`. Live, Plates and Recordings
each got a search field; `alerts/AlertsListScreen.tsx` has none. Already noted
above under item 2's follow-on; restated here because it is its own gap.

## 12. `BusinessCard` was never built

Brief §8 names 26 required component families. All exist except `BusinessCard`,
`VehicleVisitCard`, `EvidenceViewer`, `FilterSheet`, `ActionSheet` and
`BiometricPromptCard` as _named_ components — of those, evidence viewing, alert
filtering and biometric enrolment do exist as screens rather than as the named
component, which is a naming difference and not a gap. `BusinessCard` is a real
gap: it has no implementation anywhere, and Home section 7 needs it. The string
`BusinessCard` appears in none of the nine plans either.

## Not a gap: `cameraResourceId`

`github.md:22` says recordings should key on `cameraResourceId` rather than
`cameraId`. That identifier appears **nowhere** in `libs/`. The mobile recordings
contract only ever carries `cameraId`, so there is nothing to change on the
mobile side. If the distinction is real it lives in the gateway, not here.

## Coverage against the designed screen set

26 of the design's 32 screens exist. The six that do not — A7 site/scope setup,
D4 alert action sheet, F2 alert insights, F3 camera insights, F4 occupancy, F7
watchlist activity — are **all** marked `▫ specified, later batch` in
`SCREEN_INVENTORY.md`. Every `✅` batch-1 screen is built. E2, F5, F6 and G5 were
built ahead of their batch.

## The lesson, restated

Item 1 was missed because the plans were written from extracted copy instead of
the markup. Items 9 and 10 were missed for a different reason: nothing was ever
checked against the brief's §3.8 accessibility rules or §D1 interaction
requirements. 1.3 MB of planning and a green test suite did not catch either,
because neither had an assertion pointed at those sections.

**Before calling a screen done, open `SCREEN_INVENTORY.md` and check its row's
Constraints, Edge cases / states, Visibility and Success criterion columns.**
That table is the acceptance test the plans never encoded.
