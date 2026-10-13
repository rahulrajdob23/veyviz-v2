// apps/mobile/src/redesign-v2/navigation/tabs/LiveTab.tsx
//
// The design's second tab (Veyviz Mobile v2.dc.html line 1315). LiveGrid,
// Camera detail and the fullscreen overlay all existed and passed their tests
// while nothing mounted them; this line is what puts them in front of a user.
//
// LiveNavigator must stay a DEFAULT export taking no props - it reads
// useServices() itself. A named-export-only navigator makes this re-export
// `undefined` and the tab silently renders nothing with every test still green.
export { default } from '../../live/LiveNavigator';
