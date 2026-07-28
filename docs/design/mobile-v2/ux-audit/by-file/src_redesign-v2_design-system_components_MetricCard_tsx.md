# UX findings for src/redesign-v2/design-system/components/MetricCard.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 0

## [major] The portfolio metric tiles have no icon and no colour, so the three of them are indistinguishable at a glance

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:18-67
- what the owner experiences: Three identical grey boxes sit side by side on Home. Telling "cameras" from "alerts" from "sites" requires reading the small print in each one — and on a 360dp phone "Sites needing attention" wraps to three lines inside a 74dp-wide tile. The design's coloured icon lets you find the one you want without reading anything.
- suggested fix: Add `icon: string` and `tone: StatusTone` props; render a 30x30 `View` with `backgroundColor: soft, borderRadius: theme.radius.sm` containing `<Icon color={accent} .../>` above the value; and move `caption` into the same row as the value with `alignItems: 'baseline'`. PortfolioHomeScreen.tsx:245-279 then passes `online`/`alerts`/`attention` icons with healthy/danger/warning tones.

## [major] MetricCard hides its own caption from a screen reader and speaks a missing number as an em dash

- area: design-system lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:19-20
- what the owner experiences: A screen-reader user hears "Alerts today: 12" and never hears the caption that says what period the 12 covers — the number arrives with no scope. When the figure is unknown they hear the label followed by nothing at all, which sounds like a value of zero.
- suggested fix: Build the label from all three parts and name the gap: `accessibilityLabel={[label, value === null ? 'not available' : String(value), caption].filter(Boolean).join('. ')}`.

## [major] MetricCard prints the denominator two lines below its own number, with the label wedged between them

- area: home lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:31-63
- what the owner experiences: The most important number on Home is a fraction, and its two halves are 40 pixels apart with a different sentence between them. At a glance the owner reads "4" as a standalone total — the exact thing the code's own comment says the denominator exists to prevent ("'26' alone says nothing, '26 of 27' says the site is fine", SiteOverviewScreen.tsx:106-107).
- suggested fix: Put the caption on the value's baseline: wrap value and caption in `<View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>` and keep the label below both.
