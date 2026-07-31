# Render suite: 8 failures / 364 (356 pass), 6 suites — captured 2026-07-28

Diagnosis notes are read-only observations, not conclusions. Each repair agent must decide for
itself whether the PRODUCT is wrong or the TEST is wrong, and say which, with evidence.

## 1. tests/render/v2/nav-cross-tab.render.test.tsx — 2 failures

- `opens Alerts list from Open alerts tile on Home` — cannot find accessibility label /Opens alerts/
- `opens Live tab from Cameras online tile on Home` — cannot find accessibility label /Opens live cameras/

Observed: `home/PortfolioHomeScreen.tsx:246` and `:262` still pass
`destination="Opens live cameras"` / `destination="Opens alerts"`, and `:54` builds the label as
`` `${label}: ${formatCountLabel(value)}. ${destination}` ``. So the strings exist in source.
Therefore the tiles are probably NOT RENDERING under this test's fixture — check whether the
tile is now conditional on a count that is null (Home deliberately returns null counts when the
alerts page is capped). If a tile silently disappears when its number is unknown, that is a
PRODUCT defect, not a test defect: the owner loses the way into Live and Alerts exactly when
something is wrong.

## 2. tests/render/v2/auth-controller.render.test.tsx — 1 failure

- `renews session behind the scenes when the server stops accepting it` — cannot find header
  matching /^(Good morning|Good afternoon|Good evening), Rajan$/

The silent-renewal path is a new blocker fix. Either the greeting changed shape (Home now
resolves the person differently) or renewal does not actually land the owner back on Home.
Distinguish those two — the second is a real failure of the headline fix.

## 3. tests/render/v2/services.render.test.tsx — 1 failure

- `routes 401 to reauthentication instead of rendering denied` — cannot find text "Welcome back"

Same class: either the reauth copy changed, or the 401 path no longer reaches that screen.

## 4. tests/render/v2/home-navigator.render.test.tsx — 1 failure

- `never prints one page of alerts as a site's own total` — "Found multiple elements with text: Warehouse"

The site name now appears more than once on Home. If the design shows it once, that is a real
separability/redundancy defect — the product owner has named separability a priority.

## 5. tests/render/v2/plates-navigator.render.test.tsx + plates-list.render.test.tsx — 2 failures

- both: "Found multiple elements with text: All sites"

`design-system/components/ScopeSelector.tsx:79,90` renders "All sites" as both an accessibility
label and visible text; the Plates header stat card appears to render it again. Decide whether
the screen genuinely says the same thing twice.

## 6. tests/render/v2/camera-preview-card.render.test.tsx — 1 failure

- `shows the camera name and human location whatever the state` — cannot find text
  "Apex Warehouse · Loading bay"

Observed: `live/components/CameraPreviewCard.tsx:139` renders
`<ScrimLabel name={name} location={crowded ? '' : location} />` — the location is DROPPED when
`crowded` is true. The rendered tree in the failure shows only the camera name, while the
accessibility label still contains the full location, so `crowded` evaluated true at the DEFAULT
font scale. If that is right, every camera tile has silently lost its site/zone caption for
every owner, which is a legibility and separability regression introduced while fixing the
font-scale-2.0 overflow. Fix the crowding heuristic rather than deleting the assertion.
