# UX findings for src/redesign-v2/home/components/SiteCard.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 1

## [major] Three cards render their title in the phone's system font instead of Inter

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:52
- what the owner experiences: The site name on Home, the notification title, and the camera name on each recording render in the phone's default typeface (Roboto on Android) while every other title on the same screens is Inter. Two typefaces on one screen looks like a rendering bug even to someone who cannot name what is wrong.
- suggested fix: Add `fontFamily: theme.fontFamily.bold` at SiteCard.tsx:52, `fontFamily: notification.read ? theme.fontFamily.regular : theme.fontFamily.semibold` at NotificationRow.tsx:68, and `fontFamily: theme.fontFamily.semibold` at RecordingCard.tsx:51.

## [major] The site card puts its status pill last, after the camera count, so the one thing that matters is read third

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:48-66
- what the owner experiences: Scanning a list of sites for the one in trouble, the owner has to read to the bottom of each card. The design lets them scan a single column of coloured pills down the right edge. This is the exact "tell one thing from another at a glance" the owner named as a priority.
- suggested fix: Restructure the card: a first row with `justifyContent: 'space-between'` holding a 40x40 tinted icon tile and the StatusPill; then the name; then a footer `View` with `borderTopWidth: 1, borderTopColor: theme.color.divider, paddingTop: theme.spacing.sm` carrying the camera count.

## [major] Eight Text nodes on Home set a token size but no fontFamily, so they render in Roboto beside Inter on the same card

- area: home lens: legibility
- where: apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:48-57 (and 7 more, listed in evidence)
- what the owner experiences: On an attention card the headline ("Person detected after hours") is drawn in one typeface and the line under it ("Apex Warehouse · Loading Dock") in another. On a site card the site's own name is in Roboto while its status pill is in Inter. The letters do not line up in width or shape, so the card reads as two pieces of text pasted together rather than one thing.
- suggested fix: Add `fontFamily: theme.fontFamily.regular` to the five plain-body lines and `fontFamily: theme.fontFamily.bold` to SiteCard.tsx:48-56. The design also gives four of these weight 500, not 400 — `font:500 15px Inter` for the summary (markup line 233) and `font:500 13px Inter` for the attention detail (markup line 246) and site sub-line — so use `theme.fontFamily.medium` + `fontWeight: theme.fontWeight.medium` there.

## [minor] Home mixes Inter and the platform system font line by line — the site name and the summary sentence are not Inter

- area: home lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:48-57 and PortfolioHomeScreen.tsx:134-141
- what the owner experiences: On the same card, the heading is one typeface and the line under it is another. Digits differ in width and shape between the two, so "4 of 5 cameras online" and "78 things need your attention" do not line up with the numbers in the tiles beside them. It reads as an unfinished screen.
- suggested fix: Add the matching family everywhere a weight is set: SiteCard.tsx:52 `fontFamily: theme.fontFamily.bold`, SiteCard.tsx:57 and PortfolioHomeScreen.tsx:136 `fontFamily: theme.fontFamily.regular`. Same omission at PortfolioHomeScreen.tsx:160, AttentionCard.tsx:122, BusinessOverviewScreen.tsx:110 and SiteOverviewScreen.tsx:70.
