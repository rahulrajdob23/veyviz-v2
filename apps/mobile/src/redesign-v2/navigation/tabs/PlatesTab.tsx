// apps/mobile/src/redesign-v2/navigation/tabs/PlatesTab.tsx
//
// The design's fourth tab (Veyviz Mobile v2.dc.html line 1315). It replaced an
// Insights tab the prototype never had; Insights is now the app-wide overlay in
// insights/InsightsOverlay.tsx.
//
// PlatesNavigator must stay a DEFAULT export taking no props - it reads
// useServices() itself. A named-export-only navigator makes this re-export
// `undefined` and the tab silently renders nothing with every test still green.
export { default } from '../../insights/PlatesNavigator';
