# UX findings for src/redesign-v2/home/BusinessOverviewScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] Business overview's third tile puts "/ 5 online" in the label slot, so the tile never says what is online and the row of three tiles has two different grammars

- area: home lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx:132 (helper at :47-50)
- what the owner experiences: The word "Cameras" appears nowhere on the tile. The owner sees "4" over "/ 5 online" and has to guess what four of five things are. When the total is unknown the tile reads "—" over "— online", two dashes for one unknown.
- suggested fix: Restore the normal grammar: `<MetricCard label="Cameras online" caption={model.camerasTotal === null ? undefined : `of ${model.camerasTotal}${model.camerasPartial ? '+' : ''}`} value={model.camerasOnline} />`, matching PortfolioHomeScreen.tsx:251-259 and SiteOverviewScreen.tsx:108-112, and delete `camerasOnlineLabel`.
