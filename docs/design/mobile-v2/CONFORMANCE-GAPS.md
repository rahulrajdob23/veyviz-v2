# Where the build departs from the design

Found 2026-07-27 by reading the prototype source and screenshots directly, after the
product owner said the app "is not how it was designed". Every item below is verified
against `Veyviz Mobile v2.dc.html`, not inferred from the plans or the copy spec.

**Why these were missed.** The nine implementation plans, the extracted copy spec, and
every agent brief were built from _words_ — the strings the prototype renders. Nobody
opened the prototype's own markup or the ten screenshots in `screenshots/`. Copy
matching says nothing about structure, hierarchy, or navigation, so all of this passed
every test and every review.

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

## 3. Icons are the design's own SVG paths, not Material Icons

Every tab and action icon is a hand-drawn path in the prototype - the plate icon is a
rect with three vertical strokes, More is three filled circles, Alerts is a bell drawn
as `M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z`. The build substitutes
`@expo/vector-icons/MaterialIcons` throughout, which is a different icon set with
different weights and shapes.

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

1. The tab bar. Everything else is cosmetic beside shipping a navigation the design
   does not have. Plates replaces Insights; Insights becomes a top-bar overlay.
2. Alerts identifier leakage - it is visible to a user right now and it is a rule
   violation, not a preference.
3. Settings Appearance, and default to light rather than the system scheme.
4. Portfolio Home structure against the screenshot.
5. Icons.

**Read `screenshots/` before implementing any screen.** That is the whole lesson here.
