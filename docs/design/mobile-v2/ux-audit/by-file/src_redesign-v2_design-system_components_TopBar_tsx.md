# UX findings for src/redesign-v2/design-system/components/TopBar.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 4, minor 1

## [major] On every screen the scope picker is drawn above the title, so the eye lands on the control before the page name

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:32-67
- what the owner experiences: Opening Live, Alerts or Plates, the first thing the eye meets is a small grey "All sites" and a person icon, and the actual screen name sits below them. The page announces its plumbing before it announces itself.
- suggested fix: Reorder TopBar: title row first (back arrow + title), scope + trailing actions as a second, smaller row beneath — matching the design's title-then-subtitle rhythm. Same file, swap the two `<View>` blocks and drop `fontSize.section` to `fontSize.title` for the title.

## [major] A screen's title and a section heading inside it are the same size and the same weight

- area: design-system lens: legibility
- where: apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:61-63 vs components/SectionHeader.tsx:21-23
- what the owner experiences: On any pushed screen the title at the top and the first heading below it are typographically identical, so the page reads as two headings of equal rank rather than a screen with sections in it. The owner loses the one cue that says "this is where I am" versus "this is a part of it".
- suggested fix: Change TopBar.tsx:61 to `fontSize: theme.fontSize.title` with `lineHeight: theme.lineHeight.title` (22/28). SectionHeader keeps `section` (17). That restores the design's two-step gap without touching any caller.

## [major] Every screen's own name is drawn at the same size as a section inside it, so there is no top of the hierarchy

- area: design-system lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:55-67
- what the owner experiences: On every screen, the word "Live" or "Alerts" is exactly as loud as "Needs your attention" further down the same page. Scrolling back up, there is no visual cue for which line is the screen you are on and which is just a heading inside it — the owner has to read to find out.
- suggested fix: In TopBar.tsx:61 use `theme.fontSize.title` with `lineHeight: theme.lineHeight.title`, leaving SectionHeader on `section`. That restores the design's 22/17 step everywhere at once.

## [major] Detail screens inherit the scope switcher and account button, pushing the back control onto a second row beneath chrome the screen cannot use

- area: design-system lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:32-54
- what the owner experiences: Open one alert and the top of the phone is still offering to change which site you are looking at and to switch business — neither of which applies to the single alert now on screen. The way back out is the smallest, lowest thing in the header, below both of them.
- suggested fix: In TopBar.tsx, branch on `onBack`: when it is supplied render only the back control and the title in a single row and skip the scope/account row entirely. Tab roots keep the current two-row shape.

## [minor] The screen title and every card title are the same size and weight, so nothing is the top of the page

- area: alerts lens: legibility
- where: apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:61 and apps/mobile/src/redesign-v2/alerts/components/AlertCard.tsx:145
- what the owner experiences: Scrolling a queue of 78 alerts, the page heading is indistinguishable from row 1's headline. There is no typographic anchor — the eye has nothing to return to when the list moves, which is exactly the "tell one thing from another at a glance" the owner named.
- suggested fix: Draw the Alerts title at `theme.fontSize.title` (22) per the design, and drop AlertCard's title to `theme.fontSize.body` (15) so title > summary > card headline is a real three-step ladder.
